import {
  type CField,
  CodeAddress,
  type CodeArtifact,
  type CodeEquate,
  CodeFunction,
  CodeInstruction,
  type CSite,
  type CSpan,
  type CUnreachable,
  LibraryKind,
} from "@/core/codeAnalysis/codeArtifact";
import { readJSON } from "@/core/codeAnalysis/json";
import { LibraryCode } from "@/core/codeAnalysis/libraryCode";
import type { LibraryGlobal } from "@/core/codeAnalysis/libraryGlobal";
import {
  LibraryBody,
  LibraryIndex,
  type LibraryStanding,
  standingID,
} from "@/core/codeAnalysis/libraryIndex";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
import { characters, isLetter, isNumber } from "@/core/codeAnalysis/swiftStrings";

/**
 * A library function has one description, and it is the registry's: its name, its signature, its
 * C with the comments in it. A module holds a link: the entry's number and the code, at its own
 * addresses. This is how a reader gets the function: the link, with everything that describes it
 * taken from the entry.
 *
 * What stays the module's is what is the module's: where the function is, who calls it, its
 * instructions. In the entry's C, what a token names is carried over by the instruction that
 * refers to it, since the same body refers to the same things in the same places, and is printed
 * by this module's name for it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView
 */

const MASK = (1n << 64n) - 1n;

/**
 * The fields of an entry object a reader needs.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry
 */
export interface LibraryViewEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.kind */
  readonly kind: LibraryKind | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.signature */
  readonly signature: string | undefined;
  /**
   * The function as the entry's own version was published; undefined for an entry from before
   * the entries held it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.function
   */
  readonly function: CodeFunction | undefined;
  /**
   * The equates its C prints, with their places by offset from its start.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.equates
   */
  readonly equates: readonly {
    readonly equate: CodeEquate;
    readonly offsets: readonly { readonly offset: bigint; readonly operand: number }[];
  }[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `String(value, radix: 16)` of an address: lower case, unpadded. */
const hexDigits = (address: CodeAddress): string => address.value.toString(16);

/**
 * What a rendering of the entry's C gives: the text and what each token of it is, at this
 * module's addresses.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered
 */
export interface LibraryViewRendered {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.c */
  readonly c: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.spans */
  readonly spans: CSpan[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.sites */
  readonly sites: CSite[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.fields */
  readonly fields: CField[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.unreachable */
  readonly unreachable: CUnreachable | undefined;
  /**
   * Text that still carries the address of the module the entry was published from, because no
   * place for it here could be shown.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Rendered.publisherAddresses
   */
  readonly publisherAddresses: string[];
}

/** Where each address of the entry's function is in this module's, by the address's value. */
export type CarriedAddresses = ReadonlyMap<bigint, CodeAddress>;

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView */
export const LibraryView = {
  /**
   * The fields of an entry object a reader needs; undefined for an object that does not read as
   * one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.Entry.init
   */
  entry(object: Uint8Array, id: string, version: number): LibraryViewEntry | undefined {
    let fields: unknown;
    try {
      fields = readJSON(object);
    } catch {
      return undefined;
    }
    if (!isRecord(fields) || typeof fields.name !== "string") return undefined;
    const kind =
      typeof fields.kind === "string" &&
      (LibraryKind.allCases as readonly string[]).includes(fields.kind)
        ? (fields.kind as LibraryKind)
        : undefined;
    const rows = Array.isArray(fields.equates) ? fields.equates.filter(isRecord) : [];
    const equates: LibraryViewEntry["equates"][number][] = [];
    for (const row of rows) {
      const value = typeof row.value === "string" ? CodeAddress.fromHex(row.value) : undefined;
      if (typeof row.name !== "string" || value === undefined) continue;
      const uses = Array.isArray(row.uses) ? row.uses : [];
      const offsets: { offset: bigint; operand: number }[] = [];
      for (const use of uses) {
        if (!Array.isArray(use) || use.length !== 2) continue;
        const offset = typeof use[0] === "string" ? CodeAddress.fromHex(use[0]) : undefined;
        const operand = use[1];
        if (offset === undefined || typeof operand !== "number" || !Number.isInteger(operand)) {
          continue;
        }
        offsets.push({ offset: offset.value, operand });
      }
      equates.push({
        equate: {
          name: row.name,
          value: value.value,
          enumName: typeof row.enum === "string" ? row.enum : undefined,
          comment: typeof row.comment === "string" ? row.comment : undefined,
          references: [],
        },
        offsets,
      });
    }
    let fn: CodeFunction | undefined;
    if (fields.function !== undefined && fields.function !== null) {
      try {
        fn = CodeFunction.decode(fields.function, "$.function");
      } catch {
        fn = undefined;
      }
    }
    return {
      id,
      version,
      name: fields.name,
      kind,
      signature: typeof fields.signature === "string" ? fields.signature : undefined,
      function: fn,
      equates,
    };
  },

  /**
   * What a function reads from: a link, the entry or the record it names, whatever the registry
   * has learned since; a function of the module, nothing.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.standing
   */
  standing(fn: CodeFunction, index: LibraryIndex): LibraryStanding | undefined {
    return fn.registryNumber === undefined
      ? undefined
      : LibraryIndex.standing(index, fn.registryNumber, fn.body);
  },

  /**
   * The entry a function reads from, undefined also for a link to a body taken out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.entryID
   */
  entryID(fn: CodeFunction, index: LibraryIndex): string | undefined {
    const standing = LibraryView.standing(fn, index);
    return standing?.kind === "entry" ? standing.id : undefined;
  },

  /**
   * The entry a marked function is, judged from what decides it. A body whose data references point at other bytes than the
   * entry's is another function, whatever its key: the key masks the operand, so
   * `PeiServicesLocatePpi` of one GUID and of another have one. Either side not knowing its bytes
   * decides nothing. So is one whose global is not of the shared type the entry reads there
   * (`LibraryIndex.globalsDiffer`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.entryID
   */
  entryIDOf(
    of: {
      readonly body?: string | undefined;
      readonly mark?: string | undefined;
      readonly external: boolean;
      readonly thunk: boolean;
      readonly referenceBytes?: string | undefined;
      readonly globals?: readonly LibraryGlobal[] | undefined;
    },
    index: LibraryIndex
  ): string | undefined {
    const { body, mark } = of;
    if (of.external || of.thunk) return undefined;
    if (body !== undefined && index.takenOut !== undefined && Object.hasOwn(index.takenOut, body)) {
      return undefined;
    }
    // Of the entries holding the body, the one its mark names: the same bytes can be several
    // entries, told apart by what they call.
    const holders = body === undefined ? [] : LibraryIndex.holders(index, body);
    const id =
      (mark !== undefined && holders.includes(mark) ? mark : undefined) ??
      (body !== undefined && Object.hasOwn(index.bodies, body) ? index.bodies[body] : undefined) ??
      (mark !== undefined && Object.hasOwn(index.entries, mark) ? mark : undefined);
    if (id === undefined) return undefined;
    if (body !== undefined && LibraryIndex.bytesDiffer(index, id, body, of.referenceBytes)) {
      return undefined;
    }
    if (
      body !== undefined &&
      LibraryIndex.globalsDiffer(index, id, body, of.globals) !== undefined
    ) {
      return undefined;
    }
    return id;
  },

  /**
   * The globals an artifact's function row lists, undefined when it lists none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.globals
   */
  globals(value: unknown): LibraryGlobal[] | undefined {
    if (!Array.isArray(value) || !value.every(isRecord)) return undefined;
    const text = (field: unknown) => (typeof field === "string" ? field : undefined);
    const found: LibraryGlobal[] = [];
    for (const row of value as Record<string, unknown>[]) {
      if (typeof row.offset !== "string") continue;
      found.push({
        offset: row.offset,
        name: text(row.name),
        type: text(row.type),
        shared: typeof row.shared === "boolean" ? row.shared : undefined,
        address: text(row.address),
        guid: text(row.guid),
        text: text(row.text),
      });
    }
    return found;
  },

  /**
   * The function as a reader sees it. `name` is this module's name for an address, undefined
   * when it has none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.function
   */
  function(
    local: CodeFunction,
    entry: LibraryViewEntry,
    name: (address: CodeAddress) => string | undefined,
    codes: readonly string[] = [],
    string: (address: CodeAddress) => string | undefined = () => undefined
  ): CodeFunction {
    const fn: CodeFunction = {
      ...local,
      name: entry.name,
      signature: entry.function?.signature ?? entry.signature ?? local.signature,
      nameSource: "USER_DEFINED",
      nameReason: `library registry entry ${entry.id}`,
      reviewLevel: "library",
      reviewGaps: [],
      libraryKind: entry.kind,
      libraryEntry: { id: entry.id, version: entry.version, codes: [...codes] },
    };
    const source = entry.function;
    if (source === undefined || source.c === undefined || CodeFunction.codeIsPending(local)) {
      return fn;
    }
    const carried = LibraryView.carriedOver(source, local);
    const rendered = LibraryView.render(source, carried, name, string);
    fn.c = rendered.c;
    fn.cSpans = rendered.spans;
    fn.cSites = rendered.sites;
    fn.cFields = rendered.fields;
    fn.cUnreachable = rendered.unreachable;
    fn.textFromRegistry = true;
    fn.publisherAddresses = rendered.publisherAddresses;
    fn.entryEquates = entry.equates.map((row) => ({
      name: row.equate.name,
      value: row.equate.value,
      enumName: row.equate.enumName,
      comment: row.equate.comment,
      references: row.offsets.map((use) => ({
        address: new CodeAddress((local.entry.value + use.offset) & MASK),
        operand: use.operand,
      })),
    }));
    return fn;
  },

  /**
   * Where each address of the entry's function is in this module's: an instruction by its place,
   * what it refers to by the same reference of the same instruction. References pair within their
   * type, in order, and only where the instruction has as many of that type on both sides: a
   * project may hold a reference more on one side, which says nothing of the others. An address
   * that would land in two places lands in neither: a lost link is better than a wrong one.
   * Another body of the function has its own addresses: its C reads the same, and only the
   * function's own entry can be linked, rather than a place that is not it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.carriedOver
   */
  carriedOver(source: CodeFunction, local: CodeFunction): Map<bigint, CodeAddress> {
    const map = new Map<bigint, CodeAddress>([[source.entry.value, local.entry]]);
    if (source.instructions.length !== local.instructions.length) return map;
    const contested = new Set<bigint>();
    const carry = (from: CodeAddress, to: CodeAddress) => {
      const held = map.get(from.value);
      if (held !== undefined && held.value !== to.value) contested.add(from.value);
      else map.set(from.value, to);
    };
    source.instructions.forEach((theirs, at) => {
      const ours = local.instructions[at];
      if (ours === undefined) return;
      carry(theirs.address, ours.address);
      const own = groupedByType(ours.references);
      for (const [type, references] of groupedByType(theirs.references)) {
        const others = own.get(type);
        if (others === undefined || others.length !== references.length) continue;
        references.forEach((from, place) => {
          const to = others[place];
          if (to !== undefined) carry(from.to, to.to);
        });
      }
    });
    for (const address of contested) if (address !== source.entry.value) map.delete(address);
    return map;
  },

  /**
   * The hex a generated name ends in, when it is `address`: `DAT_09dffb74`, `s_Success_09dffb80`.
   * Its start in the token, undefined when it does not end so.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.addressSuffix
   */
  addressSuffix(token: string, address: CodeAddress): number | undefined {
    const hex = hexDigits(address);
    const width = Math.max(8, hex.length);
    const suffix = hex.padStart(width, "0");
    if (!token.endsWith(suffix) || token.length <= width) return undefined;
    return token.length - width;
  },

  /**
   * The address as `width` lower-case hex digits; undefined when it takes more.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.hex
   */
  hex(address: CodeAddress, width: number): string | undefined {
    const hex = hexDigits(address);
    if (hex.length > width) return undefined;
    return hex.padStart(width, "0");
  },

  /**
   * Whether a name generated for a string can be this string: Ghidra's name is the text's start
   * with its separators changed.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.name
   */
  nameReads(stem: string, text: string): boolean {
    const letters = (value: string) =>
      characters(value)
        .filter((character) => isLetter(character) || isNumber(character))
        .join("");
    let trimmed = stem;
    for (const prefix of ["s_", "u_"]) {
      if (trimmed.startsWith(prefix)) trimmed = trimmed.slice(prefix.length);
    }
    const wanted = letters(trimmed);
    return wanted.length > 0 && letters(text).startsWith(wanted);
  },

  /**
   * `LAB_09dfd43f` and `(ram,0x09dfdf33)` are the publisher's instructions in plain text: this
   * module's address is as long, so no position moves.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.rewriteCodeAddresses
   */
  rewriteCodeAddresses(text: string, carried: CarriedAddresses, unmapped: string[]): string {
    const pattern = /\bLAB_([0-9a-f]{8})\b|\(ram,0x([0-9a-f]+)\)/gu;
    let out = "";
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      const whole = match[0];
      const found = match[1] ?? match[2] ?? "";
      const at = match.index ?? 0;
      // Where the digits stand in the match: after `LAB_`, or after `(ram,0x`.
      const start = at + (match[1] !== undefined ? 4 : 7);
      const address = CodeAddress.fromHex(`0x${found}`);
      const place = address === undefined ? undefined : carried.get(address.value);
      const written = place === undefined ? undefined : LibraryView.hex(place, found.length);
      if (written !== undefined) {
        out += text.slice(cursor, start) + written;
        cursor = start + found.length;
      } else {
        unmapped.push(whole);
      }
    }
    return out + text.slice(cursor);
  },

  /**
   * The entry's C, with what a token names being this module's: its address, and its name where
   * the module has one. A target with no place here loses the link rather than lead somewhere
   * wrong.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.render
   */
  render(
    source: CodeFunction,
    carried: CarriedAddresses,
    name: (address: CodeAddress) => string | undefined,
    string: (address: CodeAddress) => string | undefined = () => undefined
  ): LibraryViewRendered {
    // JavaScript strings are UTF-16: an index is a unit, as upstream's `utf16` array counts.
    const units = source.c ?? "";
    let out = "";
    let cursor = 0;
    const spans: CSpan[] = [];
    // Source position → how far the text after it has moved.
    const moves: { at: number; by: number }[] = [];
    const moved = (position: number) => {
      let by = 0;
      for (const move of moves) if (move.at <= position) by = move.by;
      return position + by;
    };
    const unmapped: string[] = [];
    // What the entry's data is here, for a datum no instruction refers to: one reached through a
    // table has no reference of its own to carry.
    const data: { theirs: CodeAddress; ours: CodeAddress }[] = [];
    for (const span of source.cSpans) {
      if (span.kind !== "global" || span.target === undefined) continue;
      const ours = carried.get(span.target.value);
      if (ours !== undefined) data.push({ theirs: span.target, ours });
    }
    data.sort((a, b) => CodeAddress.compare(a.theirs, b.theirs));
    const sorted = [...source.cSpans].sort((a, b) => a.start - b.start);
    for (const span of sorted) {
      if (span.start < cursor || span.start + span.length > units.length) continue;
      out += units.slice(cursor, span.start);
      cursor = span.start;
      let target = span.target === undefined ? undefined : carried.get(span.target.value);
      const token = units.slice(span.start, span.start + span.length);
      let written = token;
      const own = target === undefined ? undefined : name(target);
      if (
        (span.kind === "function" || span.kind === "global") &&
        own !== undefined &&
        own.length > 0
      ) {
        written = own;
      } else if (span.kind === "global" && span.target !== undefined) {
        const theirs = span.target;
        const suffix = LibraryView.addressSuffix(token, theirs);
        if (suffix !== undefined) {
          const width = token.length - suffix;
          const stem = token.slice(0, suffix);
          // The nearest data before it, the same distance on: a table keeps its layout, an image
          // moves it. Only a string here that reads as the name makes that the place.
          if (target === undefined) {
            let before: (typeof data)[number] | undefined;
            for (const each of data) if (each.theirs.value < theirs.value) before = each;
            if (before !== undefined) {
              const offset = (theirs.value - before.theirs.value) & MASK;
              const place = new CodeAddress((before.ours.value + offset) & MASK);
              const held = string(place);
              if (held !== undefined && LibraryView.nameReads(stem, held)) target = place;
            }
          }
          const ownHex = target === undefined ? undefined : LibraryView.hex(target, width);
          if (ownHex !== undefined) {
            written = stem + ownHex;
          } else {
            unmapped.push(token);
          }
        }
      }
      const start = out.length;
      out += written;
      cursor = span.start + span.length;
      moves.push({ at: cursor, by: out.length - cursor });
      spans.push({ start, length: written.length, kind: span.kind, target });
    }
    out += units.slice(Math.min(cursor, units.length));
    const c = LibraryView.rewriteCodeAddresses(out, carried, unmapped);
    const sites: CSite[] = [];
    for (const site of source.cSites) {
      const address = carried.get(site.address.value);
      if (address !== undefined)
        sites.push({ start: moved(site.start), length: site.length, address });
    }
    const block = source.cUnreachable;
    return {
      c,
      spans,
      sites,
      // A bit field's place is not carried: upstream's rendering makes each field anew.
      fields: source.cFields.map((field) => ({
        start: moved(field.start),
        length: field.length,
        type: field.type,
        offset: field.offset,
      })),
      unreachable:
        block === undefined
          ? undefined
          : {
              start: moved(block.start),
              length: block.length,
              blocks: block.blocks
                .map((each) => carried.get(each.value))
                .filter((each): each is CodeAddress => each !== undefined),
            },
      publisherAddresses: unmapped,
    };
  },
};

/** References by their type, each type's in order: Swift's `Dictionary(grouping:by:)`. */
function groupedByType<T extends { readonly type: string }>(
  references: readonly T[]
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const reference of references) {
    const list = grouped.get(reference.type) ?? [];
    list.push(reference);
    grouped.set(reference.type, list);
  }
  return grouped;
}

// MARK: - Reading through the registry

/**
 * What reading through the registry takes of a store: its library index and its objects. A
 * content store gives both; a page in the desktop shell asks them of the main process.
 *
 * @web-only upstream's reading is an extension of `ContentStore`; the page reads the store over
 * IPC, so the reading takes whatever answers these two
 */
export interface RegistryReader {
  /** The library registry's index; rejects when it cannot be read. */
  libraryIndex(): Promise<LibraryIndex>;
  /** An object by its digest; rejects when it is not to be had. */
  object(digest: SHA256Digest): Promise<Uint8Array>;
}

/**
 * The artifact as a reader sees it: every function the registry has reads as its entry. One with
 * no registry, or an entry that cannot be read, stays as it was published.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#ContentStore.throughRegistry
 * @upstream-differs a new artifact is returned and the one given is left as it was, where
 * upstream's is a value type
 */
export async function throughRegistry(
  store: RegistryReader,
  artifact: CodeArtifact
): Promise<CodeArtifact> {
  let index: LibraryIndex;
  try {
    index = await store.libraryIndex();
  } catch {
    return artifact;
  }
  if (Object.keys(index.entries).length === 0 && Object.keys(index.takenOut ?? {}).length === 0) {
    return artifact;
  }
  const read: CodeArtifact = {
    ...artifact,
    functions: await functionsThroughRegistry(store, artifact.functions, artifact, index),
    postCodes: artifact.postCodes.map((row) => ({ ...row })),
    portWrites: artifact.portWrites.map((row) => ({ ...row })),
    statusCodeCalls: artifact.statusCodeCalls.map((row) => ({ ...row, context: [...row.context] })),
  };
  await fillInstructionText(store, read, index);
  return read;
}

/**
 * A link's instructions: the registry's code, at this module's addresses.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#ContentStore.instructions
 */
export async function registryInstructions(
  store: RegistryReader,
  fn: CodeFunction,
  id: string,
  index: LibraryIndex
): Promise<CodeInstruction[] | undefined> {
  const digest = LibraryIndex.code(index, fn.body, id);
  if (digest === undefined) return undefined;
  let code: Uint8Array;
  try {
    code = await store.object(digest);
  } catch {
    return undefined;
  }
  const targets: Record<string, string> = {};
  for (const [key, address] of Object.entries(fn.targets)) targets[key] = address.description;
  const rows = LibraryCode.instructions(code, fn.entry.value, targets);
  if (rows === undefined) return undefined;
  try {
    return rows.map((row, at) => CodeInstruction.decode(row, `$[${at}]`));
  } catch {
    return undefined;
  }
}

/**
 * The module's lists keep no text at a link's instructions: it is read here.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#ContentStore.fillInstructionText
 */
async function fillInstructionText(
  store: RegistryReader,
  artifact: CodeArtifact,
  index: LibraryIndex
): Promise<void> {
  const read = new Map<bigint, CodeInstruction[]>();
  const links = new Map<bigint, CodeFunction>();
  for (const fn of artifact.functions) {
    if (fn.registryNumber !== undefined && !links.has(fn.entry.value)) {
      links.set(fn.entry.value, fn);
    }
  }
  const held = async (owner: CodeAddress | undefined): Promise<CodeInstruction[]> => {
    const fn = owner === undefined ? undefined : links.get(owner.value);
    if (owner === undefined || fn === undefined) return [];
    const known = read.get(owner.value);
    if (known !== undefined) return known;
    let list = fn.instructions;
    const standing = LibraryView.standing(fn, index);
    const id = standing === undefined ? undefined : standingID(standing);
    if (list.length === 0 && id !== undefined) {
      list = (await registryInstructions(store, fn, id, index)) ?? [];
    }
    read.set(owner.value, list);
    return list;
  };
  for (const rows of [artifact.postCodes, artifact.portWrites]) {
    for (const row of rows) {
      if (row.text !== "") continue;
      const found = (await held(row.function)).find((each) => each.address.equals(row.address));
      if (found !== undefined) row.text = found.text;
    }
  }
  for (const row of artifact.statusCodeCalls) {
    if (row.text !== "") continue;
    const list = await held(row.function);
    const place = list.findIndex((each) => each.address.equals(row.address));
    if (place < 0) continue;
    row.text = list[place]?.text ?? "";
    row.context = list.slice(Math.max(0, place - 8), place).map((each) => each.text);
  }
}

/**
 * Functions as a reader sees them; `names` is the artifact they are from.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#ContentStore.throughRegistry
 */
export async function functionsThroughRegistry(
  store: RegistryReader,
  functions: readonly CodeFunction[],
  names: CodeArtifact,
  index: LibraryIndex
): Promise<CodeFunction[]> {
  const named = new Map<bigint, string>();
  for (const symbol of names.symbols) named.set(symbol.address.value, symbol.name);
  // A function's own name, the entry's when the registry has it, so a caller prints what the
  // callee is called wherever it is read.
  const entries = new Map<string, LibraryViewEntry>();
  const review = (
    standing: LibraryStanding
  ): { name: string; digest: SHA256Digest; version: number } | undefined => {
    if (standing.kind === "record") {
      const out = standing.record;
      return { name: out.name, digest: out.entry, version: out.version };
    }
    const row = Object.hasOwn(index.entries, standing.id) ? index.entries[standing.id] : undefined;
    return row === undefined
      ? undefined
      : { name: row.name, digest: row.entry, version: row.version };
  };
  const entry = async (standing: LibraryStanding): Promise<LibraryViewEntry | undefined> => {
    const row = review(standing);
    if (row === undefined) return undefined;
    const id = standingID(standing);
    const known = entries.get(row.digest.hex);
    if (known !== undefined && known.id === id) return known;
    let object: Uint8Array;
    try {
      object = await store.object(row.digest);
    } catch {
      return undefined;
    }
    const found = LibraryView.entry(object, id, row.version);
    if (found !== undefined) entries.set(row.digest.hex, found);
    return found;
  };
  for (const fn of names.functions) {
    const standing = LibraryView.standing(fn, index);
    named.set(
      fn.entry.value,
      (standing === undefined ? undefined : review(standing)?.name) ?? fn.name
    );
  }
  const strings = new Map<bigint, string>();
  for (const each of names.strings) strings.set(each.address.value, each.value);
  const withCode = async (fn: CodeFunction, id: string): Promise<CodeFunction | undefined> => {
    if (
      fn.registryNumber === undefined ||
      fn.instructions.length > 0 ||
      CodeFunction.codeIsPending(fn)
    ) {
      return fn;
    }
    const instructions = await registryInstructions(store, fn, id, index);
    return instructions === undefined ? undefined : { ...fn, instructions };
  };
  const unread = (fn: CodeFunction, standing: LibraryStanding): CodeFunction => ({
    ...fn,
    name: review(standing)?.name ?? fn.name,
    textUnavailable: true,
  });
  const read: CodeFunction[] = [];
  for (const original of functions) {
    const standing = LibraryView.standing(original, index);
    if (standing === undefined) {
      read.push(original);
      continue;
    }
    const id = standingID(standing);
    const fn = await withCode(original, id);
    if (fn === undefined) {
      read.push(unread(original, standing));
      continue;
    }
    // An entry that cannot be read leaves the link without text, which is how it shows.
    const found = await entry(standing);
    if (found === undefined) {
      read.push(unread(fn, standing));
      continue;
    }
    const row = Object.hasOwn(index.entries, id) ? index.entries[id] : undefined;
    const codes =
      row?.variants.find((variant) => LibraryBody.key(variant.body) === fn.body)?.codes ?? [];
    read.push(
      LibraryView.function(
        fn,
        found,
        (address) => named.get(address.value),
        codes,
        (address) => strings.get(address.value)
      )
    );
  }
  return read;
}
