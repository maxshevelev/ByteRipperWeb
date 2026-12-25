import {
  CodeAddress,
  type CodeArtifact,
  CodeFunction,
  type CodeInstruction,
  type CodeStringEntry,
} from "@/core/codeAnalysis/codeArtifact";
import { memoryReferences } from "@/core/codeAnalysis/codeArtifactMemoryReferences";
import {
  type CodeIndices,
  type CodeLocation,
  pendingFunctionHolding,
} from "@/core/codeAnalysis/codeLocation";
import type { CodeLink } from "@/core/codeAnalysis/codeSyntax";
import { ModuleLayout } from "@/core/codeAnalysis/moduleLayout";
import { trimWhitespacesAndNewlines } from "@/core/codeAnalysis/swiftStrings";
import { encodeUtf8 } from "@/core/text/utf";

/** A half-open stretch of the module's bytes, [start, end). */
// @web-only upstream's `Range<UInt64>`; a module is small enough for a number
export interface ModuleRange {
  readonly start: number;
  readonly end: number;
}

/** Whether a range holds an offset. */
function contains(range: ModuleRange, offset: number): boolean {
  return range.start <= offset && offset < range.end;
}

/** Whether two ranges share a byte: an empty range shares none, as Swift's `overlaps` says. */
function overlaps(a: ModuleRange, b: ModuleRange): boolean {
  if (a.start === a.end || b.start === b.end) return false;
  return a.start < b.end && b.start < a.end;
}

/** An offset as the hex view's offset column shows it. */
const offsetText = (offset: number) => `0x${offset.toString(16).toUpperCase()}`;

const MAX_U64 = 0xffff_ffff_ffff_ffffn;

/**
 * One instruction in artifact order: its place in the whole listing, the function that holds it,
 * and the instruction itself.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Line
 */
export interface CodeModelLine {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Line.global */
  readonly global: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Line.function */
  readonly function: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Line.instruction */
  readonly instruction: CodeInstruction;
}

/**
 * An instruction that refers to an address — a call, a jump, a read or a write — as the artifact
 * records it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Use
 */
export interface CodeModelUse {
  /**
   * The instruction's place in `lines`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Use.line
   */
  readonly line: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Use.function */
  readonly function: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Use.from */
  readonly from: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.Use.type */
  readonly type: string;
}

/** A reference's target in an instruction's displayed text, and where a click on it goes. */
// @web-only the tuple `(start: Int, length: Int, link: CodeLink?)` upstream's `display` returns
export interface DisplayedTarget {
  readonly start: number;
  readonly length: number;
  readonly link: CodeLink | undefined;
}

/**
 * Whether Ghidra stored the string as UTF-16 (`unicode`, `TerminatedUnicode`) rather than as
 * bytes.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeArtifact.StringEntry.isWide
 */
export function isWideString(entry: CodeStringEntry): boolean {
  const type = entry.type.toLowerCase();
  return type.includes("unicode") || type.includes("wide") || type.includes("utf16");
}

/**
 * A code artifact arranged for reading: every lookup the Code panel and an agent make, answered
 * from indices built once rather than by walking the artifact again on every click.
 *
 * The artifact is what Ghidra wrote; this is the same facts, keyed. Functions are found by entry,
 * an instruction by the module bytes it covers (a sorted table, searched by halves), and an
 * address by the instructions that refer to it. BdsDxe has 529 functions and 44 100
 * instructions.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel
 * @upstream-differs a class whose `load` changes it in place, where upstream's is a value type
 * with a mutating `load`: the web's caller holds one model and does not copy it
 */
export class CodeModel {
  private currentArtifact: CodeArtifact;
  /**
   * The original module's headers, when the module bytes were given and could be trusted.
   * Without it no address has a module offset.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.layout
   */
  readonly layout: ModuleLayout | undefined;
  /**
   * The module's bytes, when given: what a global holds in the image.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleBytes
   */
  readonly moduleBytes: Uint8Array | undefined;
  private readonly allLines: CodeModelLine[] = [];
  private readonly pending = new Set<number>();

  private readonly imageBase: bigint | undefined;
  private readonly functionByEntry = new Map<bigint, number>();
  /** Each function's lines: instructions are appended function by function, one run each. */
  private readonly functionLines: ModuleRange[];
  /** Each line's module bytes, undefined where the address has none. */
  private readonly lineRanges: (ModuleRange | undefined)[] = [];
  /** The lines that have bytes, ordered by where those bytes start. */
  private byOffset: number[] = [];
  /** What a search matches a function against, lowered once. */
  private readonly functionText: string[];
  private readonly usesByTarget = new Map<bigint, CodeModelUse[]>();
  /** The instruction at each address. */
  private readonly lineByAddress = new Map<bigint, number>();
  /**
   * A function by its name, for the C lexer: the first of a repeated name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.functionsByName
   */
  readonly functionsByName: ReadonlyMap<string, number>;

  /**
   * A model of `artifact`, its addresses mapped through the module's layout, read from
   * `moduleBytes` when they are given and can be trusted.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.init
   */
  static withModuleBytes(artifact: CodeArtifact, moduleBytes: Uint8Array | undefined): CodeModel {
    let layout: ModuleLayout | undefined;
    if (moduleBytes !== undefined) {
      try {
        layout = new ModuleLayout(moduleBytes);
      } catch {
        layout = undefined;
      }
    }
    return new CodeModel(artifact, layout, moduleBytes);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.init */
  constructor(artifact: CodeArtifact, layout: ModuleLayout | undefined, moduleBytes?: Uint8Array) {
    this.currentArtifact = { ...artifact, functions: [...artifact.functions] };
    this.layout = layout;
    this.moduleBytes = layout === undefined ? undefined : moduleBytes;
    this.imageBase = artifact.program?.imageBase?.value;

    const byName = new Map<string, number>();
    artifact.functions.forEach((fn, index) => {
      if (fn.name !== "" && !byName.has(fn.name)) byName.set(fn.name, index);
    });
    this.functionsByName = byName;

    this.functionLines = artifact.functions.map(() => ({ start: 0, end: 0 }));
    this.functionText = artifact.functions.map(() => "");
    artifact.functions.forEach((fn, index) => {
      // The first function at an entry wins, as a list search would.
      if (!this.functionByEntry.has(fn.entry.value))
        this.functionByEntry.set(fn.entry.value, index);
      if (CodeFunction.codeIsPending(fn)) this.pending.add(index);
      this.add(fn, index);
    });
    this.sortLinesByOffset();
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.artifact */
  get artifact(): CodeArtifact {
    return this.currentArtifact;
  }

  /**
   * Every instruction read so far. A line keeps its place once it is here: a function read later
   * is added at the end, so what names a line by its index stays true. Each function's lines are
   * one run.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.lines
   */
  get lines(): readonly CodeModelLine[] {
    return this.allLines;
  }

  /**
   * The functions whose code has yet to be read: the artifact has only what the index says of
   * them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.pendingFunctions
   */
  get pendingFunctions(): ReadonlySet<number> {
    return this.pending;
  }

  /**
   * Takes in the code of functions read after the model was made. Lines already here keep their
   * places. A function no longer pending, or one this artifact does not have at its entry, is
   * left as it is.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.load
   */
  load(functions: readonly CodeFunction[]): void {
    let loaded = false;
    const all = this.currentArtifact.functions as CodeFunction[];
    for (const fn of functions) {
      if (CodeFunction.codeIsPending(fn)) continue;
      let index: number | undefined;
      for (const each of this.pending) {
        if (all[each]?.entry.equals(fn.entry)) {
          index = each;
          break;
        }
      }
      if (index === undefined) continue;
      this.pending.delete(index);
      all[index] = fn;
      this.add(fn, index);
      loaded = true;
    }
    if (loaded) this.sortLinesByOffset();
  }

  private add(fn: CodeFunction, index: number): void {
    const start = this.allLines.length;
    const text = [fn.name, fn.entry.description, fn.signature ?? ""];
    for (const instruction of fn.instructions) {
      const line = this.allLines.length;
      this.allLines.push({ global: line, function: index, instruction });
      this.lineRanges.push(
        this.layout?.fileRange(instruction.address, instruction.bytes.length, this.imageBase)
      );
      if (!this.lineByAddress.has(instruction.address.value)) {
        this.lineByAddress.set(instruction.address.value, line);
      }
      text.push(instruction.text);
      if (instruction.mnemonic !== undefined) text.push(instruction.mnemonic);
      for (const reference of memoryReferences(this.artifact, instruction)) {
        const list = this.usesByTarget.get(reference.to.value) ?? [];
        list.push({ line, function: index, from: instruction.address, type: reference.type });
        this.usesByTarget.set(reference.to.value, list);
      }
    }
    this.functionLines[index] = { start, end: this.allLines.length };
    this.functionText[index] = text.join("\n").toLowerCase();
  }

  private sortLinesByOffset(): void {
    const ranges = this.lineRanges;
    const starts: number[] = [];
    ranges.forEach((range, index) => {
      if (range !== undefined) starts.push(index);
    });
    this.byOffset = starts.sort((left, right) => {
      const leftStart = ranges[left]?.start ?? 0;
      const rightStart = ranges[right]?.start ?? 0;
      return leftStart === rightStart ? left - right : leftStart - rightStart;
    });
  }

  /**
   * Whether the function's code has yet to be read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.isPending
   */
  isPending(index: number): boolean {
    return this.pending.has(index);
  }

  /**
   * The function yet to be read that holds an address, by the size the index gives it: a read of
   * it may find the line `lineAt` lacks.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.pendingFunction
   */
  pendingFunction(holding: CodeAddress): number | undefined {
    return pendingFunctionHolding(this.currentArtifact, holding);
  }

  /**
   * The same for a place in the module's bytes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.pendingFunction
   */
  pendingFunctionForModuleRange(range: ModuleRange): number | undefined {
    for (const index of this.pending) {
      const fn = this.currentArtifact.functions[index];
      if (fn?.size === undefined || fn.size <= 0) continue;
      const bytes = this.moduleRange(fn.entry, fn.size);
      if (bytes === undefined) continue;
      if (range.start === range.end ? contains(bytes, range.start) : overlaps(bytes, range)) {
        return index;
      }
    }
    return undefined;
  }

  /**
   * Where a location is in this model: its function, and its instruction when that has been
   * read. Lines are numbered as they were read, so this and not the artifact says what the
   * model's line is.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.indices
   */
  indices(location: CodeLocation): CodeIndices {
    let fn = location.function === undefined ? undefined : this.functionAt(location.function);
    let line: number | undefined;
    const address = location.address;
    if (address !== undefined) {
      if (location.function === undefined) {
        line = this.lineAt(address);
        fn = line === undefined ? this.pendingFunction(address) : this.allLines[line]?.function;
      } else if (fn !== undefined) {
        line = this.linesOfFunction(fn).find((each) =>
          each.instruction.address.equals(address)
        )?.global;
      }
    }
    return { function: fn, line };
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.functions */
  get functions(): readonly CodeFunction[] {
    return this.currentArtifact.functions;
  }

  // MARK: - Functions

  /**
   * The function whose entry is `address`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.function
   */
  functionAt(address: CodeAddress): number | undefined {
    return this.functionByEntry.get(address.value);
  }

  /**
   * A function by its name or by its entry address, as an agent names one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.function
   */
  functionNamed(text: string): number | undefined {
    const wanted = trimWhitespacesAndNewlines(text);
    const address = CodeAddress.fromHex(wanted);
    if (address !== undefined) {
      const index = this.functionAt(address);
      if (index !== undefined) return index;
    }
    const index = this.functions.findIndex((fn) => fn.name === wanted);
    return index < 0 ? undefined : index;
  }

  /**
   * The function's lines, in address order as Ghidra listed them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.lines
   */
  linesOfFunction(index: number): readonly CodeModelLine[] {
    const run = this.functionLines[index];
    return run === undefined ? [] : this.allLines.slice(run.start, run.end);
  }

  /**
   * The functions whose name, entry, signature or instruction text contains `needle`, case
   * aside. An empty needle matches every function.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.functions
   */
  functionsMatching(needle: string): number[] {
    const wanted = trimWhitespacesAndNewlines(needle).toLowerCase();
    if (wanted === "") return this.functions.map((_, index) => index);
    const found: number[] = [];
    this.functionText.forEach((text, index) => {
      if (text.includes(wanted)) found.push(index);
    });
    return found;
  }

  /**
   * What to call an address in a list: the function there, or the address as the listing shows
   * it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.name
   */
  name(address: CodeAddress): string {
    const index = this.functionAt(address);
    const fn = index === undefined ? undefined : this.functions[index];
    if (fn !== undefined && fn.name !== "") return fn.name;
    return this.displayAddress(address);
  }

  // MARK: - Addresses and bytes

  /**
   * The module offset of an address, or undefined when the module holds no byte for it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleOffset
   */
  moduleOffset(address: CodeAddress): number | undefined {
    return this.layout?.fileOffset(address, this.imageBase);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleRange */
  moduleRange(address: CodeAddress, count: number): ModuleRange | undefined {
    return this.layout?.fileRange(address, count, this.imageBase);
  }

  /**
   * The bytes one line covers.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleRange
   */
  moduleRangeOfLine(line: number): ModuleRange | undefined {
    return this.lineRanges[line];
  }

  /**
   * The whole stored range of a function: its size from the entry when the layout maps it, or
   * else the span of its instructions' bytes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleRange
   */
  moduleRangeOfFunction(index: number): ModuleRange | undefined {
    const fn = this.functions[index];
    const run = this.functionLines[index];
    if (fn === undefined || run === undefined || this.layout === undefined) return undefined;
    if (fn.size !== undefined && fn.size > 0) {
      const range = this.moduleRange(fn.entry, fn.size);
      if (range !== undefined) return range;
    }
    let lower: number | undefined;
    let upper: number | undefined;
    for (let line = run.start; line < run.end; line++) {
      const range = this.lineRanges[line];
      if (range === undefined) continue;
      lower = lower === undefined ? range.start : Math.min(lower, range.start);
      upper = upper === undefined ? range.end : Math.max(upper, range.end);
    }
    return lower === undefined || upper === undefined ? undefined : { start: lower, end: upper };
  }

  /**
   * The bytes a string occupies: its terminator included, and two bytes per character when Ghidra
   * says it is a wide string. When the layout has no range that long the first byte is still
   * worth showing.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleRange
   */
  moduleRangeOfString(entry: CodeStringEntry): ModuleRange | undefined {
    const count = isWideString(entry)
      ? Math.max(2, (entry.value.length + 1) * 2)
      : Math.max(1, encodeUtf8(entry.value).length + 1);
    return this.moduleRange(entry.address, count) ?? this.moduleRange(entry.address, 1);
  }

  /**
   * The line that holds a module range picked in the hex view: the one whose bytes contain an
   * empty range's offset or overlap a range, or the nearest line before it when no line's bytes
   * are there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.line
   */
  lineForModuleRange(range: ModuleRange): number | undefined {
    const byOffset = this.byOffset;
    if (byOffset.length === 0) return undefined;
    const rangeOf = (position: number): ModuleRange =>
      this.lineRanges[byOffset[position] ?? -1] ?? { start: 0, end: 0 };
    // The first line starting after the range's start; every line before it starts at or before
    // the start.
    let low = 0;
    let high = byOffset.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (rangeOf(middle).start <= range.start) low = middle + 1;
      else high = middle;
    }
    const empty = range.start === range.end;
    // A line starting at or before the start holds it when its bytes reach past it. Instructions
    // do not overlap, so the nearest one decides.
    if (low > 0) {
      const bytes = rangeOf(low - 1);
      if (empty ? contains(bytes, range.start) : overlaps(bytes, range)) return byOffset[low - 1];
    }
    // A non-empty range may begin in a gap and reach a later line.
    if (!empty && low < byOffset.length && overlaps(rangeOf(low), range)) return byOffset[low];
    return low > 0 ? byOffset[low - 1] : undefined;
  }

  /**
   * The offset of an address in the module bytes — the number the hex view's offset column
   * shows. An address with no bytes (an external target, an uninitialised global) keeps Ghidra's
   * address.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.displayAddress
   */
  displayAddress(address: CodeAddress): string {
    const offset = this.moduleOffset(address);
    return offset === undefined ? address.description : offsetText(offset);
  }

  /**
   * The instruction at an address, when the listing has one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.line
   */
  lineAt(address: CodeAddress): number | undefined {
    return this.lineByAddress.get(address.value);
  }

  /**
   * The instruction's text with every address it refers to written as a module offset, the way
   * the listing's first column is. Ghidra prints a target as its own virtual address
   * (`JZ 0x000010bc`); in a TE image that is not where the bytes are. Only the instruction's
   * references are rewritten — an immediate that happens to look like an address is a value, and
   * stays as Ghidra wrote it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.displayText
   */
  displayText(instruction: CodeInstruction): string {
    return this.display(instruction).text;
  }

  /**
   * The displayed text and where in it each reference's target is, with what a click on it leads
   * to.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.display
   */
  display(instruction: CodeInstruction): { text: string; targets: DisplayedTarget[] } {
    const targets = new Set(
      memoryReferences(this.artifact, instruction).map((reference) => reference.to.value)
    );
    if (targets.size === 0) return { text: instruction.text, targets: [] };
    let result = "";
    const found: DisplayedTarget[] = [];
    const text = instruction.text;
    let rest = 0;
    for (;;) {
      const start = text.indexOf("0x", rest);
      if (start < 0) break;
      result += text.slice(rest, start);
      let end = start + 2;
      while (end < text.length && /[0-9A-Fa-f]/.test(text.charAt(end))) end++;
      const digits = text.slice(start + 2, end);
      const literal = text.slice(start, end);
      const value = digits === "" ? undefined : BigInt(`0x${digits}`);
      if (value !== undefined && value <= MAX_U64 && targets.has(value)) {
        const address = new CodeAddress(value);
        const offset = this.moduleOffset(address);
        const written = offset === undefined ? literal : offsetText(offset);
        found.push({ start: result.length, length: written.length, link: this.link(address) });
        result += written;
      } else {
        result += literal;
      }
      rest = end;
    }
    return { text: result + text.slice(rest), targets: found };
  }

  /**
   * What a reference to `address` leads to: the function that starts there, the instruction at
   * it, or the module's bytes there. An address outside the module leads nowhere.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.link
   */
  link(address: CodeAddress): CodeLink | undefined {
    const fn = this.functionAt(address);
    if (fn !== undefined) return { kind: "function", index: fn };
    const line = this.lineAt(address);
    if (line !== undefined) return { kind: "line", index: line };
    if (this.moduleOffset(address) !== undefined) return { kind: "bytes", address };
    return undefined;
  }

  // MARK: - Uses

  /**
   * The instructions that refer to `address`, in listing order: who calls a function, jumps to a
   * label, or reads and writes a global or a string.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.uses
   */
  uses(address: CodeAddress): CodeModelUse[] {
    // Functions read later lie later in `lines`; a list is in artifact order.
    return [...(this.usesByTarget.get(address.value) ?? [])].sort((a, b) =>
      a.function === b.function ? a.line - b.line : a.function - b.function
    );
  }
}
