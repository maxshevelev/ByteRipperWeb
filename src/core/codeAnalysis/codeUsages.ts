import {
  CodeAddress,
  type CodeArtifact,
  type CodeFunction,
} from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readDictionary,
  readInt,
  readString,
} from "@/core/codeAnalysis/json";
import {
  characters,
  isLetter,
  isNameCharacter,
  isNumber,
  splitOmittingEmpty,
  trimWhitespaces,
  unitCharacter,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * Where each thing the C names is used: a function, a global, a type, a field of a structure, a
 * named constant, a local or a parameter. Made of parts: one per function, from its C, and one
 * for the module's nodes. The store keeps the parts beside the artifact, so a reader takes them in
 * without the functions' code, and a new revision brings only the parts of the functions it
 * changed.
 *
 * What a place does with the thing is told from the C around it: a call is a call, an assignment
 * to it (`=`, `|=`, `++` …) is a write, a mention in a declaration is where it is defined,
 * anything else is a read — or a use, for a type or a constant, which are never written. `&x`
 * reads as a read: what is done through the address is not followed.
 *
 * Every place in a C is in UTF-16 units — a JS string's own — and a range is half-open,
 * `{start, end}`, where upstream's is an `NSRange`.
 */

/** A half-open stretch of a C text in UTF-16 units, [start, end). */
// @web-only upstream's `NSRange` and `Range<Int>`, written as the web's ranges are
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

const inRange = (location: number, range: TextRange) =>
  location >= range.start && location < range.end;

/**
 * What is looked for. Named by what stays when the module is analysed again — addresses and
 * names — never by a place in a list.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Subject
 */
export type CodeUsageSubject =
  | { readonly kind: "function"; readonly address: CodeAddress }
  | { readonly kind: "global"; readonly address: CodeAddress }
  | { readonly kind: "type"; readonly name: string }
  /** A field, by its structure and its offset in it. */
  | { readonly kind: "field"; readonly type: string; readonly offset: number }
  | { readonly kind: "constant"; readonly name: string }
  /** A local or a parameter, inside the function entered at `function`. */
  | { readonly kind: "local"; readonly function: CodeAddress; readonly name: string };

/**
 * What a place does with the subject, in the order usages are listed.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Kind
 */
export type CodeUsageKind = "definition" | "call" | "write" | "read" | "use";

/**
 * Where a usage is: a function's C, by its entry, or a node's C, by its place in
 * `CodeNodes.nodes`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Place
 */
export type CodeUsagePlace =
  | { readonly kind: "function"; readonly entry: CodeAddress }
  | { readonly kind: "node"; readonly index: number };

/**
 * One usage.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage
 */
export interface CodeUsage {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.kind */
  readonly kind: CodeUsageKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.place */
  readonly place: CodeUsagePlace;
  /**
   * The usage in the place's C.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.range
   */
  readonly range: TextRange;
  /**
   * The line of the C it stands on.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.lineText
   */
  readonly lineText: string;
  /**
   * Where it is in that line.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.rangeInLine
   */
  readonly rangeInLine: TextRange;
  /**
   * The line's index in the place's C.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Usage.line
   */
  readonly line: number;
}

/**
 * One usage as a part keeps it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry
 */
export interface CodeUsagePartEntry {
  /**
   * The kind, by its place in the order of kinds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.k
   */
  k: number;
  /**
   * The subject: `f` function, `g` global, `t` type, `d` field, `c` constant, `l` local.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.s
   */
  s: string;
  /**
   * An address: the function's, the global's, or the function a local belongs to.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.a
   */
  a?: CodeAddress | undefined;
  /**
   * A name: the type's, the constant's, the local's, or the structure a field is in.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.n
   */
  n?: string | undefined;
  /**
   * A field's offset.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.o
   */
  o?: number | undefined;
  /**
   * The node it is in; undefined in a function's part.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.node
   */
  node?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.at */
  at: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.len */
  len: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.line */
  line: number;
  /**
   * Where it starts in its line.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry.col
   */
  col: number;
}

/**
 * A place's usages as the store keeps them: the lines they stand on, once each, and every usage
 * by its subject and its place in the C.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part
 */
export interface CodeUsagePart {
  /**
   * The index version it was made by (`CodeIndexRecord.currentVersion`): a part of another is
   * not read, and is made again.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.version
   */
  readonly version: number;
  /**
   * The text of each line a usage stands on, by the line's index — `node:line` in the nodes'
   * part.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.lines
   */
  readonly lines: Readonly<Record<string, string>>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.usages */
  readonly usages: readonly CodeUsagePartEntry[];
}

/**
 * The module's own names a node's C may mention.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names
 */
export interface CodeUsageNames {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.functions */
  readonly functions: ReadonlyMap<string, CodeAddress>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.globals */
  readonly globals: ReadonlyMap<string, CodeAddress>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.types */
  readonly types: ReadonlySet<string>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.constants */
  readonly constants: ReadonlySet<string>;
}

const KINDS: readonly CodeUsageKind[] = ["definition", "call", "write", "read", "use"];

/** A subject as a map's key. */
// @web-only Swift hashes the enum itself
export function subjectKey(subject: CodeUsageSubject): string {
  switch (subject.kind) {
    case "function":
      return `f ${subject.address.value}`;
    case "global":
      return `g ${subject.address.value}`;
    case "type":
      return `t ${subject.name}`;
    case "constant":
      return `c ${subject.name}`;
    case "field":
      return `d ${subject.offset} ${subject.type}`;
    case "local":
      return `l ${subject.function.value} ${subject.name}`;
  }
}

/** A place as a map's key. */
// @web-only Swift hashes the enum itself
export function placeKey(place: CodeUsagePlace): string {
  return place.kind === "function" ? `f ${place.entry.value}` : `n ${place.index}`;
}

/** Whether two subjects are the same (upstream's synthesized `Equatable`). */
// @web-only Swift's synthesized `==`
export function sameSubject(a: CodeUsageSubject | undefined, b: CodeUsageSubject | undefined) {
  if (a === undefined || b === undefined) return a === b;
  return subjectKey(a) === subjectKey(b);
}

interface Found {
  readonly subject: CodeUsageSubject;
  readonly usage: CodeUsage;
  readonly node: number | undefined;
}

interface Placed {
  readonly subject: CodeUsageSubject;
  readonly usage: CodeUsage;
}

/** Whether a place is listed before another: the nodes first, by place, the functions by entry. */
function precedes(left: CodeUsagePlace, right: CodeUsagePlace): boolean {
  if (left.kind === "node" && right.kind === "node") return left.index < right.index;
  if (left.kind === "node") return true;
  if (right.kind === "node") return false;
  return left.entry.value < right.entry.value;
}

/**
 * The order usages are listed in: by kind, then by place — the nodes first, the functions by
 * entry — then where they stand in the place's C.
 */
function ordered(left: CodeUsage, right: CodeUsage): number {
  if (left.kind !== right.kind) return KINDS.indexOf(left.kind) - KINDS.indexOf(right.kind);
  if (placeKey(left.place) !== placeKey(right.place)) {
    return precedes(left.place, right.place) ? -1 : 1;
  }
  return left.range.start - right.range.start;
}

/**
 * Where each thing the C names is used.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.init
 * @upstream-differs a class whose `add` changes it in place, where upstream's is a value type
 * with mutating methods: the web's caller holds one index and does not copy it
 */
export class CodeUsages {
  private readonly byPlace = new Map<string, { place: CodeUsagePlace; found: Placed[] }>();
  private readonly bySubject = new Map<
    string,
    { subject: CodeUsageSubject; usages: CodeUsage[] }
  >();

  /**
   * Every usage of `subject`: by kind, then by place — the nodes first, the functions by entry —
   * then by where in it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.usages
   */
  usages(subject: CodeUsageSubject): CodeUsage[] {
    return [...(this.bySubject.get(subjectKey(subject))?.usages ?? [])].sort(ordered);
  }

  /**
   * The usages of several subjects as one list, in the order one subject's come in; the same
   * usage noted for two of them is listed once.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.usages
   */
  usagesOfAll(subjects: readonly CodeUsageSubject[]): CodeUsage[] {
    const seen = new Set<string>();
    return subjects
      .flatMap((subject) => this.bySubject.get(subjectKey(subject))?.usages ?? [])
      .filter((usage) => {
        const key = `${usage.kind} ${placeKey(usage.place)} ${usage.range.start} ${usage.range.end}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(ordered);
  }

  /**
   * What a place's C defines, in the order it is written: an enum's type and its members, a
   * group's variables, a peripheral's registers.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.definitions
   */
  definitions(place: CodeUsagePlace): CodeUsageSubject[] {
    const seen = new Set<string>();
    return (this.byPlace.get(placeKey(place))?.found ?? [])
      .filter((each) => each.usage.kind === "definition")
      .sort((a, b) => a.usage.range.start - b.usage.range.start)
      .map((each) => each.subject)
      .filter((subject) => {
        const key = subjectKey(subject);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  /**
   * What stands at `location` of a place's C: the narrowest usage there, a field before the
   * global it is a field of.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.subject
   */
  subject(location: number, place: CodeUsagePlace): CodeUsageSubject | undefined {
    const length = (each: Placed) => each.usage.range.end - each.usage.range.start;
    // `min(by:)`: an element replaces the one kept only when it is ordered before it.
    const less = (left: Placed, right: Placed) => {
      if (length(left) !== length(right)) return length(left) < length(right);
      return left.subject.kind === "field";
    };
    let found: Placed | undefined;
    for (const each of this.byPlace.get(placeKey(place))?.found ?? []) {
      if (!inRange(location, each.usage.range)) continue;
      if (found === undefined || less(each, found)) found = each;
    }
    return found?.subject;
  }

  /**
   * The field of `type` written as `name` in the C: the one whose usages read so, or undefined
   * when none does.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.field
   */
  field(name: string, type: string): CodeUsageSubject | undefined {
    for (const { subject, usages } of this.bySubject.values()) {
      if (subject.kind !== "field" || subject.type !== type) continue;
      const spelled = usages.some((usage) => {
        if (usage.rangeInLine.end > usage.lineText.length) return false;
        return usage.lineText.slice(usage.rangeInLine.start, usage.rangeInLine.end) === name;
      });
      if (spelled) return subject;
    }
    return undefined;
  }

  /**
   * The locals of the function entered at `entry` that have usages.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.locals
   */
  locals(entry: CodeAddress): Set<string> {
    const found = new Set<string>();
    for (const { subject } of this.bySubject.values()) {
      if (subject.kind === "local" && subject.function.equals(entry)) found.add(subject.name);
    }
    return found;
  }

  /**
   * The functions whose usages are taken in.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.functions
   */
  get functions(): CodeAddress[] {
    const found: CodeAddress[] = [];
    for (const { place } of this.byPlace.values()) {
      if (place.kind === "function") found.push(place.entry);
    }
    return found;
  }

  // MARK: - Parts

  /**
   * The usages in a function's C, as the store keeps them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.part
   */
  static partOfFunction(fn: CodeFunction): CodeUsagePart {
    return makePart(CodeUsages.foundInFunction(fn));
  }

  /**
   * The usages in the nodes' C, as the store keeps them: a node defines a type, a constant, a
   * field or a variable, and a function or a global a node names — a table's entry pointing at a
   * function — is referenced there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.part
   */
  static partOfNodes(nodes: CodeNodes, names: CodeUsageNames): CodeUsagePart {
    return makePart(CodeUsages.foundInNodes(nodes, names));
  }

  /**
   * Takes in a function's part; a part taken in before for the same function is replaced.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.add
   */
  addPart(part: CodeUsagePart, entry: CodeAddress): void {
    this.remove({ kind: "function", entry });
    this.take(part, () => ({ kind: "function", entry }));
  }

  /**
   * Takes in the nodes' part, in place of the nodes taken in before.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.add
   */
  addNodesPart(part: CodeUsagePart): void {
    for (const { place } of [...this.byPlace.values()]) {
      if (place.kind === "node") this.remove(place);
    }
    this.take(part, (entry) => ({ kind: "node", index: entry.node ?? 0 }));
  }

  /**
   * Lets a function's usages go.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.removeFunction
   */
  removeFunction(entry: CodeAddress): void {
    this.remove({ kind: "function", entry });
  }

  /**
   * Takes in a function's C at once; a function taken in before is replaced.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.add
   */
  addFunction(fn: CodeFunction): void {
    this.addPart(CodeUsages.partOfFunction(fn), fn.entry);
  }

  /**
   * Takes in the nodes at once.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.add
   */
  addNodes(nodes: CodeNodes, names: CodeUsageNames): void {
    this.addNodesPart(CodeUsages.partOfNodes(nodes, names));
  }

  private take(part: CodeUsagePart, place: (entry: CodeUsagePartEntry) => CodeUsagePlace): void {
    const found = new Map<string, { place: CodeUsagePlace; found: Placed[] }>();
    for (const entry of part.usages) {
      const kind = KINDS[entry.k];
      const subject = subjectOf(entry);
      if (kind === undefined || subject === undefined) continue;
      const at = place(entry);
      const key = lineKey(entry.node, entry.line);
      const lineText = Object.hasOwn(part.lines, key) ? (part.lines[key] ?? "") : "";
      const length = lineText.length;
      const start = Math.min(entry.col, length);
      const list = found.get(placeKey(at)) ?? { place: at, found: [] };
      list.found.push({
        subject,
        usage: {
          kind,
          place: at,
          range: { start: entry.at, end: entry.at + entry.len },
          lineText,
          rangeInLine: { start, end: Math.min(length, start + entry.len) },
          line: entry.line,
        },
      });
      found.set(placeKey(at), list);
    }
    for (const { place: at, found: usages } of found.values()) this.put(usages, at);
  }

  private remove(place: CodeUsagePlace): void {
    const key = placeKey(place);
    const old = this.byPlace.get(key);
    if (old === undefined) return;
    this.byPlace.delete(key);
    for (const { subject } of old.found) {
      const held = this.bySubject.get(subjectKey(subject));
      if (held === undefined) continue;
      held.usages = held.usages.filter((usage) => placeKey(usage.place) !== key);
      if (held.usages.length === 0) this.bySubject.delete(subjectKey(subject));
    }
  }

  private put(found: Placed[], place: CodeUsagePlace): void {
    if (found.length === 0) return;
    this.byPlace.set(placeKey(place), { place, found });
    for (const { subject, usage } of found) {
      const key = subjectKey(subject);
      const held = this.bySubject.get(key) ?? { subject, usages: [] };
      held.usages.push(usage);
      this.bySubject.set(key, held);
    }
  }

  /**
   * Two indexes with the same subjects, each with as many usages.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages
   */
  equals(other: CodeUsages): boolean {
    if (this.bySubject.size !== other.bySubject.size) return false;
    for (const [key, held] of this.bySubject) {
      if (other.bySubject.get(key)?.usages.length !== held.usages.length) return false;
    }
    return true;
  }

  // MARK: - Reading a place

  /**
   * The usages in a function's C.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.found
   */
  static foundInFunction(fn: CodeFunction): Found[] {
    const text = fn.c;
    if (text === undefined || text === "") return [];
    const place: CodeUsagePlace = { kind: "function", entry: fn.entry };
    const lines = new LineTable(text);
    // The signature ends where the body opens.
    const bodyStart = text.indexOf("{");
    const definitionEnd = bodyStart < 0 ? text.length : bodyStart;
    const fieldStarts = new Set(fn.cFields.map((field) => field.start));
    const found: Found[] = [];
    const note = (subject: CodeUsageSubject, kind: CodeUsageKind, range: TextRange) => {
      found.push({ subject, usage: lines.usage(kind, place, range), node: undefined });
    };
    for (const span of fn.cSpans) {
      const kind = span.kind;
      if (kind === undefined || span.start + span.length > text.length) continue;
      const range = { start: span.start, end: span.start + span.length };
      const name = text.slice(range.start, range.end);
      const inSignature = span.start < definitionEnd;
      switch (kind) {
        case "function": {
          const target = span.target;
          if (target === undefined) continue;
          if (inSignature && target.equals(fn.entry)) {
            note({ kind: "function", address: target }, "definition", range);
          } else if (CodeUsages.isCalled(text, range)) {
            note({ kind: "function", address: target }, "call", range);
          } else {
            note({ kind: "function", address: target }, "read", range);
          }
          break;
        }
        case "global": {
          const target = span.target;
          if (target === undefined || fieldStarts.has(span.start)) continue;
          note({ kind: "global", address: target }, CodeUsages.access(text, range), range);
          break;
        }
        case "type":
          note({ kind: "type", name }, "use", range);
          break;
        case "constant":
          if (!CodeUsages.isIdentifier(name)) continue;
          note({ kind: "constant", name }, "use", range);
          break;
        case "local":
        case "parameter": {
          const subject: CodeUsageSubject = { kind: "local", function: fn.entry, name };
          if (inSignature || CodeUsages.isDeclaration(text, range, lines)) {
            note(subject, "definition", range);
          } else {
            note(subject, CodeUsages.access(text, range), range);
          }
          break;
        }
        case "keyword":
        case "comment":
        case "pcode":
          continue;
      }
    }
    // The function's own name in its signature, when no span marked it.
    const defined = found.some(
      (each) =>
        each.usage.kind === "definition" &&
        each.subject.kind === "function" &&
        each.subject.address.equals(fn.entry)
    );
    if (!defined) {
      const own = CodeUsages.identifierRanges(text.slice(0, definitionEnd)).find(
        (range) => text.slice(range.start, range.end) === fn.name
      );
      if (own !== undefined) note({ kind: "function", address: fn.entry }, "definition", own);
    }
    for (const field of fn.cFields) {
      if (field.start + field.length > text.length) continue;
      const range = { start: field.start, end: field.start + field.length };
      note(
        { kind: "field", type: field.type, offset: field.offset },
        CodeUsages.access(text, range),
        range
      );
    }
    return found;
  }

  /**
   * The usages in the nodes' C.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.found
   */
  static foundInNodes(nodes: CodeNodes, names: CodeUsageNames): Found[] {
    const all: Found[] = [];
    nodes.nodes.forEach((node, index) => {
      const text = node.c;
      const lines = new LineTable(text);
      const place: CodeUsagePlace = { kind: "node", index };
      const found: Placed[] = [];
      const note = (subject: CodeUsageSubject, range: TextRange) => {
        found.push({ subject, usage: lines.usage("definition", place, range) });
      };
      const eachLine = (read: (lineText: string, lineStart: number) => void) => {
        for (let line = 0; line < lines.count; line++) {
          const lineRange = lines.range(line);
          read(text.slice(lineRange.start, lineRange.end), lineRange.start);
        }
      };
      switch (node.kind) {
        case "type": {
          const range = CodeUsages.declaredName(node.name, text);
          if (range !== undefined) note({ kind: "type", name: node.name }, range);
          // A field is defined on its line: `/* 0x04 */ UINT32 Delay; // …`.
          eachLine((lineText, lineStart) => {
            const field = CodeUsages.fieldDefinition(lineText);
            if (field === undefined) return;
            note(
              { kind: "field", type: node.name, offset: field.offset },
              { start: lineStart + field.name.start, end: lineStart + field.name.end }
            );
          });
          break;
        }
        case "constant": {
          // `NAME = value,` or `#define NAME value`, one a line; a table is the global its first
          // line declares: `const T Name[5] = { /* at 0x2149C */`.
          eachLine((lineText, lineStart) => {
            const declared = CodeUsages.declaredGlobal(lineText);
            if (declared !== undefined) {
              note(
                { kind: "global", address: declared.address },
                { start: lineStart + declared.name.start, end: lineStart + declared.name.end }
              );
              return;
            }
            const name = CodeUsages.constantName(lineText);
            if (name === undefined) return;
            const at = lineText.indexOf(name);
            note(
              { kind: "constant", name },
              { start: lineStart + at, end: lineStart + at + name.length }
            );
          });
          const range = CodeUsages.declaredName(node.name, text);
          if (range !== undefined) note({ kind: "type", name: node.name }, range);
          break;
        }
        case "variable":
        case "peripheral":
          // A variable carries its address: `… Name; /* at 0x80000 */`; a register is
          // `#define Name (*(volatile T *)0xF000)`.
          eachLine((lineText, lineStart) => {
            const declared = CodeUsages.declaredGlobal(lineText);
            if (declared === undefined) return;
            note(
              { kind: "global", address: declared.address },
              { start: lineStart + declared.name.start, end: lineStart + declared.name.end }
            );
          });
          break;
      }
      // The names the node's C mentions, apart from what it defines.
      const defined = new Set(found.map((each) => each.usage.range.start));
      const comments = CodeUsages.commentRanges(text);
      for (const range of CodeUsages.identifierRanges(text)) {
        if (defined.has(range.start) || comments.some((comment) => inRange(range.start, comment))) {
          continue;
        }
        const name = text.slice(range.start, range.end);
        const fn = names.functions.get(name);
        const global = names.globals.get(name);
        if (fn !== undefined) {
          found.push({
            subject: { kind: "function", address: fn },
            usage: lines.usage("read", place, range),
          });
        } else if (global !== undefined) {
          found.push({
            subject: { kind: "global", address: global },
            usage: lines.usage("read", place, range),
          });
        } else if (names.types.has(name)) {
          found.push({ subject: { kind: "type", name }, usage: lines.usage("use", place, range) });
        } else if (names.constants.has(name)) {
          found.push({
            subject: { kind: "constant", name },
            usage: lines.usage("use", place, range),
          });
        }
      }
      for (const each of found) all.push({ ...each, node: index });
    });
    return all;
  }

  /**
   * The global a node's line declares, and where its name stands: `UINT8 gFan; /* at 0x80000 *\/`,
   * `const T *gST = NULL; /* at 0x32BB0 *\/` or `#define GPIO_A (*(volatile T *)0xF000)`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.declaredGlobal
   */
  static declaredGlobal(line: string): { address: CodeAddress; name: TextRange } | undefined {
    const marker = line.indexOf("/* at ");
    if (marker >= 0) {
      const rest = line.slice(marker + 6);
      const digits = /^[^ ;]*/u.exec(rest)?.[0] ?? "";
      const address = CodeAddress.fromHex(digits);
      // Up to the `=`: a value may be a name too.
      const head = line.slice(0, marker).split("=", 1)[0] ?? "";
      const last = CodeUsages.identifierRanges(head).at(-1);
      if (address === undefined || last === undefined) return undefined;
      return { address, name: last };
    }
    const trimmed = trimWhitespaces(line);
    if (!trimmed.startsWith("#define ") || !line.includes("volatile")) return undefined;
    const names = CodeUsages.identifierRanges(line);
    const first = names[0];
    const second = names[1];
    if (
      first === undefined ||
      second === undefined ||
      line.slice(first.start, first.end) !== "define"
    ) {
      return undefined;
    }
    const close = line.lastIndexOf(")");
    if (close < 0) return undefined;
    const head = line.slice(0, close);
    const hex = head.lastIndexOf("0x");
    if (hex < 0) return undefined;
    const address = CodeAddress.fromHex(head.slice(hex));
    return address === undefined ? undefined : { address, name: second };
  }

  // MARK: - Reading the C

  /**
   * Whether the name is followed by its call's `(`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.isCalled
   */
  static isCalled(text: string, range: TextRange): boolean {
    return unitCharacter(text, skipSpaces(text, range.end)) === "(";
  }

  /**
   * A write when the expression the name heads is assigned to or stepped: past its `.field`,
   * `->field` and `[index]`, the next operator is `=` (not `==`), a compound assignment, `++` or
   * `--`; or `++`/`--` stands before it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.access
   */
  static access(text: string, range: TextRange): CodeUsageKind {
    const at = (index: number) => unitCharacter(text, index);
    let before = range.start - 1;
    while (at(before) === " ") before -= 1;
    if (before >= 1) {
      const a = at(before - 1);
      const b = at(before);
      if ((a === "+" && b === "+") || (a === "-" && b === "-")) return "write";
    }
    let index = range.end;
    for (;;) {
      index = skipSpaces(text, index);
      const c = at(index);
      if (c === undefined) return "read";
      if (c === ".") {
        index = skipIdentifier(text, index + 1);
      } else if (c === "-" && at(index + 1) === ">") {
        index = skipIdentifier(text, skipSpaces(text, index + 2));
      } else if (c === "[") {
        let depth = 0;
        for (let d = at(index); d !== undefined; d = at(index)) {
          if (d === "[") depth += 1;
          else if (d === "]") {
            depth -= 1;
            if (depth === 0) {
              index += 1;
              break;
            }
          }
          index += 1;
        }
      } else {
        break;
      }
    }
    const first = at(index);
    if (first === undefined) return "read";
    const second = at(index + 1);
    if (first === "=") return second === "=" ? "read" : "write";
    if ((first === "+" && second === "+") || (first === "-" && second === "-")) return "write";
    if ("+-*/%&|^".includes(first) && second === "=") return "write";
    if ((first === "<" || first === ">") && second === first && at(index + 2) === "=")
      return "write";
    return "read";
  }

  /**
   * A local's declaration: its line, up to the name, holds nothing but the type, and the name is
   * followed by `;`, `[` or `=` — the line ending in `;`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.isDeclaration
   */
  static isDeclaration(text: string, range: TextRange, lines: LineTable): boolean {
    const lineRange = lines.range(lines.line(range.start));
    const head = trimWhitespaces(text.slice(lineRange.start, range.start));
    if (
      head === "" ||
      !characters(head).every((c) => isNameCharacter(c) || c === " " || c === "*") ||
      ["return", "goto", "case", "else"].includes(head)
    ) {
      return false;
    }
    const tail = trimWhitespaces(text.slice(range.end, lineRange.end));
    return tail.startsWith(";") || tail.startsWith("[") || tail.startsWith("=");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.isIdentifier */
  static isIdentifier(text: string): boolean {
    const each = characters(text);
    const first = each[0];
    if (first === undefined || !(isLetter(first) || first === "_")) return false;
    return each.every(isNameCharacter);
  }

  /**
   * The identifiers of a text, a number's digits and letters being one token and no identifier.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.identifierRanges
   */
  static identifierRanges(text: string): TextRange[] {
    const found: TextRange[] = [];
    let at = 0;
    const name = (index: number) => {
      const c = unitCharacter(text, index);
      return c !== undefined && isNameCharacter(c);
    };
    while (at < text.length) {
      const c = unitCharacter(text, at);
      if (c === undefined || !(isLetter(c) || c === "_")) {
        if (c !== undefined && isNumber(c)) {
          while (name(at)) at += 1;
        } else {
          at += 1;
        }
        continue;
      }
      const start = at;
      while (name(at)) at += 1;
      found.push({ start, end: at });
    }
    return found;
  }

  /**
   * Where a type's own name stands in its node's C: the last time it is written as a whole
   * identifier, which for `typedef struct _X { … } X;` is the name the type goes by.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.declaredName
   */
  static declaredName(name: string, text: string): TextRange | undefined {
    return CodeUsages.identifierRanges(text).findLast(
      (range) => text.slice(range.start, range.end) === name
    );
  }

  /**
   * The `/* … *\/` and `// …` comments of a C text.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.commentRanges
   */
  static commentRanges(text: string): TextRange[] {
    const found: TextRange[] = [];
    let at = 0;
    while (at < text.length - 1) {
      const a = text.charCodeAt(at);
      const b = text.charCodeAt(at + 1);
      if (a === 0x2f && b === 0x2a) {
        const end = text.indexOf("*/", at + 2);
        const stop = end < 0 ? text.length : end + 2;
        found.push({ start: at, end: stop });
        at = stop;
      } else if (a === 0x2f && b === 0x2f) {
        const end = text.indexOf("\n", at);
        const stop = end < 0 ? text.length : end;
        found.push({ start: at, end: stop });
        at = stop;
      } else {
        at += 1;
      }
    }
    return found;
  }

  /**
   * A field's offset and its name's place on a type's line, as the archive writes it:
   * `/* 0x04 *\/ UINT32 Delay; // passes` or `/* 0x00 *\/ UINT8 Busy : 1;`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.fieldDefinition
   */
  static fieldDefinition(line: string): { offset: number; name: TextRange } | undefined {
    const open = line.indexOf("/* 0x");
    if (open < 0) return undefined;
    const afterOpen = open + 5;
    const close = line.indexOf("*/", afterOpen);
    if (close < 0) return undefined;
    const digits = trimWhitespaces(line.slice(afterOpen, close));
    if (!/^[+-]?[0-9A-Fa-f]+$/u.test(digits)) return undefined;
    const offset = Number.parseInt(digits, 16);
    if (!Number.isSafeInteger(offset)) return undefined;
    const afterClose = close + 2;
    let end = line.indexOf(";", afterClose);
    if (end < 0) return undefined;
    const colon = line.slice(afterClose, end).indexOf(":");
    if (colon >= 0) end = afterClose + colon;
    const bracket = line.slice(afterClose, end).indexOf("[");
    if (bracket >= 0) end = afterClose + bracket;
    const last = CodeUsages.identifierRanges(line.slice(afterClose, end)).at(-1);
    if (last === undefined) return undefined;
    return { offset, name: { start: afterClose + last.start, end: afterClose + last.end } };
  }

  /**
   * A constant's name on an enum member's or a `#define`'s line.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.constantName
   */
  static constantName(line: string): string | undefined {
    let text = trimWhitespaces(line);
    if (text.startsWith("#define ")) text = text.slice("#define ".length);
    const each = characters(text);
    const length = each.findIndex((c) => !isNameCharacter(c));
    const name = (length < 0 ? each : each.slice(0, length)).join("");
    if (!CodeUsages.isIdentifier(name)) return undefined;
    const rest = trimWhitespaces(text.slice(name.length));
    if (
      !(rest.startsWith("=") || rest.startsWith(",") || (line.includes("#define ") && rest !== ""))
    ) {
      return undefined;
    }
    return name;
  }
}

/**
 * Names, built from what upstream's two initialisers take.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names
 */
export const CodeUsageNames = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.init */
  make(names: Partial<CodeUsageNames> = {}): CodeUsageNames {
    return {
      functions: names.functions ?? new Map(),
      globals: names.globals ?? new Map(),
      types: names.types ?? new Set(),
      constants: names.constants ?? new Set(),
    };
  },

  /**
   * The names of an artifact and of the nodes made of it: its functions, its named data, its
   * types, the constants its equates and its constant nodes name. The first of a repeated name
   * keeps it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Names.init
   */
  of(artifact: CodeArtifact, nodes: CodeNodes): CodeUsageNames {
    const functions = new Map<string, CodeAddress>();
    for (const fn of artifact.functions) {
      if (fn.name !== "" && !functions.has(fn.name)) functions.set(fn.name, fn.entry);
    }
    const globals = new Map<string, CodeAddress>();
    for (const symbol of artifact.symbols) {
      if (!globals.has(symbol.name)) globals.set(symbol.name, symbol.address);
    }
    const constants = new Set(artifact.equates.map((equate) => equate.name));
    for (const index of CodeNodes.nodesOf(nodes, "constant")) {
      for (const line of splitOmittingEmpty(nodes.nodes[index]?.c ?? "", "\n")) {
        const name = CodeUsages.constantName(line);
        if (name !== undefined) constants.add(name);
      }
    }
    return {
      functions,
      globals,
      types: new Set(artifact.types.map((type) => type.name)),
      constants,
    };
  },
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part */
export const CodeUsagePart = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      version: c.decode("version", readInt),
      lines: c.decode("lines", readDictionary(readString)),
      usages: c.decode("usages", readArray(readEntry)),
    };
  }) as Read<CodeUsagePart>,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part */
  encode(part: CodeUsagePart): Encoded {
    return {
      version: part.version,
      lines: { ...part.lines },
      usages: part.usages.map((entry) => ({
        k: entry.k,
        s: entry.s,
        a: entry.a?.encode(),
        n: entry.n,
        o: entry.o,
        node: entry.node,
        at: entry.at,
        len: entry.len,
        line: entry.line,
        col: entry.col,
      })),
    };
  },
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.Part.Entry */
const readEntry: Read<CodeUsagePartEntry> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    k: c.decode("k", readInt),
    s: c.decode("s", readString),
    a: c.decodeIfPresent("a", CodeAddress.decode),
    n: c.decodeIfPresent("n", readString),
    o: c.decodeIfPresent("o", readInt),
    node: c.decodeIfPresent("node", readInt),
    at: c.decode("at", readInt),
    len: c.decode("len", readInt),
    line: c.decode("line", readInt),
    col: c.decode("col", readInt),
  };
};

/** A line's key in `Part.lines`: its index, after its node's in the nodes' part. */
function lineKey(node: number | undefined, line: number): string {
  return node === undefined ? String(line) : `${node}:${line}`;
}

function subjectOf(entry: CodeUsagePartEntry): CodeUsageSubject | undefined {
  switch (entry.s) {
    case "f":
      return entry.a === undefined ? undefined : { kind: "function", address: entry.a };
    case "g":
      return entry.a === undefined ? undefined : { kind: "global", address: entry.a };
    case "t":
      return entry.n === undefined ? undefined : { kind: "type", name: entry.n };
    case "c":
      return entry.n === undefined ? undefined : { kind: "constant", name: entry.n };
    case "d":
      return entry.n === undefined || entry.o === undefined
        ? undefined
        : { kind: "field", type: entry.n, offset: entry.o };
    case "l":
      return entry.a === undefined || entry.n === undefined
        ? undefined
        : { kind: "local", function: entry.a, name: entry.n };
    default:
      return undefined;
  }
}

function makePart(found: readonly Found[]): CodeUsagePart {
  const lines: Record<string, string> = {};
  const usages: CodeUsagePartEntry[] = [];
  for (const { subject, usage, node } of found) {
    const entry: CodeUsagePartEntry = {
      k: KINDS.indexOf(usage.kind),
      s: "",
      node,
      at: usage.range.start,
      len: usage.range.end - usage.range.start,
      line: usage.line,
      col: usage.rangeInLine.start,
    };
    switch (subject.kind) {
      case "function":
        entry.s = "f";
        entry.a = subject.address;
        break;
      case "global":
        entry.s = "g";
        entry.a = subject.address;
        break;
      case "type":
        entry.s = "t";
        entry.n = subject.name;
        break;
      case "constant":
        entry.s = "c";
        entry.n = subject.name;
        break;
      case "field":
        entry.s = "d";
        entry.n = subject.type;
        entry.o = subject.offset;
        break;
      case "local":
        entry.s = "l";
        entry.a = subject.function;
        entry.n = subject.name;
        break;
    }
    usages.push(entry);
    lines[lineKey(node, usage.line)] = usage.lineText;
  }
  return { version: CodeIndexRecord.currentVersion, lines, usages };
}

function skipSpaces(text: string, from: number): number {
  let at = from;
  for (let c = unitCharacter(text, at); c === " " || c === "\t"; c = unitCharacter(text, at))
    at += 1;
  return at;
}

function skipIdentifier(text: string, from: number): number {
  let at = skipSpaces(text, from);
  for (
    let c = unitCharacter(text, at);
    c !== undefined && isNameCharacter(c);
    c = unitCharacter(text, at)
  ) {
    at += 1;
  }
  return at;
}

/**
 * The lines of a text, for the line a range stands on.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable
 */
export class LineTable {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.text */
  readonly text: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.starts */
  readonly starts: readonly number[];

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.init */
  constructor(text: string) {
    this.text = text;
    const starts = [0];
    for (let found = text.indexOf("\n"); found >= 0; found = text.indexOf("\n", found + 1)) {
      starts.push(found + 1);
    }
    this.starts = starts;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.count */
  get count(): number {
    return this.starts.length;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.line */
  line(location: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high + 1) / 2);
      if ((this.starts[mid] ?? 0) <= location) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.range */
  range(line: number): TextRange {
    const start = this.starts[line] ?? 0;
    const next = this.starts[line + 1];
    const end = Math.max(start, next === undefined ? this.text.length : next - 1);
    return { start, end };
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeUsages.swift#CodeUsages.LineTable.usage */
  usage(kind: CodeUsageKind, place: CodeUsagePlace, range: TextRange): CodeUsage {
    const line = this.line(range.start);
    const lineRange = this.range(line);
    const start = range.start - lineRange.start;
    const lineLength = lineRange.end - lineRange.start;
    return {
      kind,
      place,
      range,
      lineText: this.text.slice(lineRange.start, lineRange.end),
      rangeInLine: { start, end: Math.min(lineLength, start + (range.end - range.start)) },
      line,
    };
  }
}
