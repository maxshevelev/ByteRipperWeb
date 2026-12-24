import type { LibraryKind } from "@/core/codeAnalysis/codeArtifact";
import { GuidName } from "@/core/codeAnalysis/guidRegistry";
import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readDictionary,
  readInt,
  readString,
} from "@/core/codeAnalysis/json";
import { LibraryGlobal } from "@/core/codeAnalysis/libraryGlobal";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { decodeUtf8, decodeUtf16le } from "@/core/text/utf";

/**
 * The library registry's index and histories as the store keeps them (`library/index.json`,
 * `library/history/<id>.json`): the shapes a mirror copies from its server and a reader reads.
 * Offering entries, taking them out and citing their sources are the server's, and stay
 * upstream.
 */

const isHash = (text: string): boolean => /^[0-9a-fA-F]{16}$/u.test(text);

/**
 * A function's body as Ghidra's Function ID hashes it: the code units, the full hash and the
 * specific hash. Two bodies with the same key are the same code.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody
 */
export interface LibraryBody {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.size */
  readonly size: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.full */
  readonly full: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.specific */
  readonly specific: string;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody */
export const LibraryBody = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.functionIDMinimum */
  functionIDMinimum: 4,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.init */
  make(size: number, full: string, specific: string): LibraryBody {
    return { size, full: full.toLowerCase(), specific: specific.toLowerCase() };
  },

  /**
   * `<size>-<full>-<specific>`, the index's key for this body.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.key
   */
  key(body: LibraryBody): string {
    return `${body.size.toString(16)}-${body.full}-${body.specific}`;
  },

  /**
   * A body under Function ID's four instructions, which it does not hash.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.isShort
   */
  isShort(body: LibraryBody): boolean {
    return body.size < LibraryBody.functionIDMinimum;
  },

  /**
   * Whether a body key is a short body's.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.isShort
   */
  isShortKey(key: string): boolean {
    const first = key.split("-")[0] ?? "";
    if (!/^[+-]?[0-9a-fA-F]+$/u.test(first)) return false;
    return Number.parseInt(first, 16) < LibraryBody.functionIDMinimum;
  },

  /**
   * `<size>-<full>`: what bodies that differ only in constants share.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.shape
   */
  shape(body: LibraryBody): string {
    return `${body.size.toString(16)}-${body.full}`;
  },

  /**
   * A body as the owner reports it: 64-bit hashes in hex, a size above 0.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.isValid
   */
  isValid(body: LibraryBody): boolean {
    return body.size > 0 && isHash(body.full) && isHash(body.specific);
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody.isHash */
  isHash,

  /**
   * `LibraryBody`'s `<`, its `Comparable` order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryBody
   */
  compare(left: LibraryBody, right: LibraryBody): number {
    const a = LibraryBody.key(left);
    const b = LibraryBody.key(right);
    return a < b ? -1 : a > b ? 1 : 0;
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      size: c.decode("size", readInt),
      full: c.decode("full", readString),
      specific: c.decode("specific", readString),
    };
  }) as Read<LibraryBody>,

  encode(body: LibraryBody): Encoded {
    return { size: body.size, full: body.full, specific: body.specific };
  },
};

/**
 * Who published a version of an entry: the module, the function's address in it, the revision
 * of the module's reading, and who published it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource.init
 */
export interface LibrarySource {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource.module */
  readonly module: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource.address */
  readonly address: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource.rev */
  readonly rev?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource.by */
  readonly by?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibrarySource */
export const LibrarySource = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      module: c.decode("module", SHA256Digest.decode),
      address: c.decode("address", readString),
      rev: c.decodeIfPresent("rev", readInt),
      by: c.decodeIfPresent("by", readString),
    };
  }) as Read<LibrarySource>,

  encode(source: LibrarySource): Encoded {
    return {
      module: source.module.encode(),
      address: source.address,
      rev: source.rev,
      by: source.by,
    };
  },
};

/**
 * One body an entry covers.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.init
 */
export interface LibraryVariant {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.body */
  readonly body: LibraryBody;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.module */
  readonly module: SHA256Digest;
  /**
   * The assert codes this body holds where the entry's first body holds others.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.codes
   */
  readonly codes?: readonly string[] | undefined;
  /**
   * The digest of what this body's data references point at, as its module reported it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.referenceBytes
   */
  readonly referenceBytes?: string | undefined;
  /**
   * The body's code: the one place its instructions are kept.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.code
   */
  readonly code?: SHA256Digest | undefined;
  /**
   * What the body calls: the registry numbers of its callees, sorted.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.callees
   */
  readonly callees?: readonly string[] | undefined;
  /**
   * The module globals of a shared type the body reads.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant.globals
   */
  readonly globals?: readonly LibraryGlobal[] | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVariant */
export const LibraryVariant = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      body: c.decode("body", LibraryBody.decode),
      module: c.decode("module", SHA256Digest.decode),
      codes: c.decodeIfPresent("codes", readArray(readString)),
      referenceBytes: c.decodeIfPresent("reference_bytes", readString),
      code: c.decodeIfPresent("code", SHA256Digest.decode),
      callees: c.decodeIfPresent("callees", readArray(readString)),
      globals: c.decodeIfPresent("globals", readArray(LibraryGlobal.decode)),
    };
  }) as Read<LibraryVariant>,

  encode(variant: LibraryVariant): Encoded {
    return {
      body: LibraryBody.encode(variant.body),
      module: variant.module.encode(),
      codes: variant.codes,
      reference_bytes: variant.referenceBytes,
      code: variant.code?.encode(),
      callees: variant.callees,
      globals: variant.globals?.map(LibraryGlobal.encode),
    };
  },
};

/**
 * An entry as the index lists it: its current version and the object that holds it, the name
 * and kind a reader looks for, and its bodies.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.init
 */
export interface LibraryIndexEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.entry */
  readonly entry: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.kind */
  readonly kind: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.source */
  readonly source: LibrarySource;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.variants */
  readonly variants: readonly LibraryVariant[];
  /**
   * `assert` for an assert routine; undefined for any other function.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.role
   */
  readonly role?: string | undefined;
  /**
   * The language of the modules it came from (`LibraryIndex.languageGroup`): the same bytes in
   * another are another function. Undefined when none of them has an analysis that says it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry.language
   */
  readonly language?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndexEntry */
export const LibraryIndexEntry = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      version: c.decode("version", readInt),
      entry: c.decode("entry", SHA256Digest.decode),
      name: c.decode("name", readString),
      kind: c.decode("kind", readString),
      source: c.decode("source", LibrarySource.decode),
      variants: c.decode("variants", readArray(LibraryVariant.decode)),
      role: c.decodeIfPresent("role", readString),
      language: c.decodeIfPresent("language", readString),
    };
  }) as Read<LibraryIndexEntry>,

  encode(entry: LibraryIndexEntry): Encoded {
    return {
      version: entry.version,
      entry: entry.entry.encode(),
      name: entry.name,
      kind: entry.kind,
      source: LibrarySource.encode(entry.source),
      variants: entry.variants.map(LibraryVariant.encode),
      role: entry.role,
      language: entry.language,
    };
  },
};

/**
 * One library the registry holds, and the libraries it stands on.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryDefinition
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryDefinition.init
 */
export interface LibraryDefinition {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryDefinition.dependsOn */
  readonly dependsOn: readonly string[];
}

const readDefinition: Read<LibraryDefinition> = (value, path) => {
  const c = Keyed.of(value, path);
  return { dependsOn: c.decode("depends_on", readArray(readString)) };
};

/**
 * A body given back to its modules: what it was and why.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut
 */
export interface LibraryTakenOut {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.kind */
  readonly kind: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.role */
  readonly role?: string | undefined;
  /**
   * The entry's language: a restore gives it back with the rest.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.language
   */
  readonly language?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.entry */
  readonly entry: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.variant */
  readonly variant: LibraryVariant;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.source */
  readonly source: LibrarySource;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.reason */
  readonly reason: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryTakenOut.at */
  readonly at: string;
}

const readTakenOut: Read<LibraryTakenOut> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    id: c.decode("id", readString),
    name: c.decode("name", readString),
    kind: c.decode("kind", readString),
    role: c.decodeIfPresent("role", readString),
    language: c.decodeIfPresent("language", readString),
    version: c.decode("version", readInt),
    entry: c.decode("entry", SHA256Digest.decode),
    variant: c.decode("variant", LibraryVariant.decode),
    source: c.decode("source", LibrarySource.decode),
    reason: c.decode("reason", readString),
    by: c.decodeIfPresent("by", readString),
    at: c.decode("at", readString),
  };
};

const encodeTakenOut = (out: LibraryTakenOut): Encoded => ({
  id: out.id,
  name: out.name,
  kind: out.kind,
  role: out.role,
  language: out.language,
  version: out.version,
  entry: out.entry.encode(),
  variant: LibraryVariant.encode(out.variant),
  source: LibrarySource.encode(out.source),
  reason: out.reason,
  by: out.by,
  at: out.at,
});

/**
 * Where a body's constant is defined in its library's own source, as an agent cites it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation
 */
export interface LibraryCitation {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.file */
  readonly file: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.line */
  readonly line: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.note */
  readonly note?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.at */
  readonly at: string;
  /**
   * The body's other citations, kept inside the first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.also
   */
  readonly also?: readonly LibraryCitation[] | undefined;
}

const readCitation: Read<LibraryCitation> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    file: c.decode("file", readString),
    line: c.decode("line", readInt),
    note: c.decodeIfPresent("note", readString),
    by: c.decodeIfPresent("by", readString),
    at: c.decode("at", readString),
    also: c.decodeIfPresent("also", readArray(readCitation)),
  };
};

const encodeCitation = (citation: LibraryCitation): Encoded => ({
  file: citation.file,
  line: citation.line,
  note: citation.note,
  by: citation.by,
  at: citation.at,
  also: citation.also?.map(encodeCitation),
});

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation */
export const LibraryCitation = {
  /**
   * This citation and the others it holds, each alone.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitation.all
   */
  all(citation: LibraryCitation): LibraryCitation[] {
    return [
      { ...citation, also: undefined },
      ...(citation.also ?? []).flatMap((each) => LibraryCitation.all(each)),
    ];
  },
  decode: readCitation,
  encode: encodeCitation,
};

/**
 * A citation a later call replaced or removed: what it said, and who changed it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitationChange
 */
export interface LibraryCitationChange {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitationChange.action */
  readonly action: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitationChange.old */
  readonly old: LibraryCitation;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitationChange.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryCitationChange.at */
  readonly at: string;
}

const readCitationChange: Read<LibraryCitationChange> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    action: c.decode("action", readString),
    old: c.decode("old", readCitation),
    by: c.decodeIfPresent("by", readString),
    at: c.decode("at", readString),
  };
};

/**
 * `library/index.json`: every entry by its id, and every body of every entry by its key.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex
 */
export interface LibraryIndex {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.schema */
  readonly schema: number;
  /**
   * The libraries and how they depend on each other; undefined only in an index from before this
   * was written down, which reads as the standard set.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.libraries
   */
  readonly libraries?: Readonly<Record<string, LibraryDefinition>> | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.entries */
  readonly entries: Readonly<Record<string, LibraryIndexEntry>>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.bodies */
  readonly bodies: Readonly<Record<string, string>>;
  /**
   * The other entries holding a body `bodies` names, each calling other functions than the first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.sameBody
   */
  readonly sameBody?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * Bodies given back to their modules, by key.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.takenOut
   */
  readonly takenOut?: Readonly<Record<string, LibraryTakenOut>> | undefined;
  /**
   * Where a body's constant is defined in its library's source, by key.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.sources
   */
  readonly sources?: Readonly<Record<string, LibraryCitation>> | undefined;
  /**
   * The citations later calls replaced or removed, by key.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.sourceChanges
   */
  readonly sourceChanges?: Readonly<Record<string, readonly LibraryCitationChange[]>> | undefined;
}

const mapValues = <T, U>(record: Readonly<Record<string, T>>, map: (value: T) => U) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));

/**
 * The records taken out of entry `id`, in the index's order: grouped once per index, which is
 * never changed in place, where upstream filters every record at each question.
 *
 * @web-only a reader asks it of every link of a module, and a registry keeps thousands of records
 */
const takenOutByID = new WeakMap<LibraryIndex, ReadonlyMap<string, readonly LibraryTakenOut[]>>();
const takenOutOf = (index: LibraryIndex, id: string): readonly LibraryTakenOut[] => {
  if (index.takenOut === undefined) return [];
  let grouped = takenOutByID.get(index);
  if (grouped === undefined) {
    const made = new Map<string, LibraryTakenOut[]>();
    for (const record of Object.values(index.takenOut)) {
      const list = made.get(record.id);
      if (list === undefined) made.set(record.id, [record]);
      else list.push(record);
    }
    grouped = made;
    takenOutByID.set(index, grouped);
  }
  return grouped.get(id) ?? [];
};

/** The entry of `id`, by the index's own keys alone. */
const ownEntry = (index: LibraryIndex, id: string): LibraryIndexEntry | undefined =>
  Object.hasOwn(index.entries, id) ? index.entries[id] : undefined;

const STANDARD_LIBRARIES: Readonly<Record<LibraryKind, LibraryDefinition>> = {
  edk2: { dependsOn: [] },
  amd: { dependsOn: ["edk2"] },
  intel: { dependsOn: ["edk2"] },
  // An EC module's: ITE's code may call the toolchain's runtime; neither calls EDK2.
  ite: { dependsOn: ["toolchain"] },
  toolchain: { dependsOn: [] },
};

/**
 * Where a stored link leads, whatever the registry has learned since: an entry, or a body taken
 * out, whose record keeps the text and the code.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#LibraryIndex.Standing
 */
export type LibraryStanding =
  | { readonly kind: "entry"; readonly id: string }
  | { readonly kind: "record"; readonly record: LibraryTakenOut };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#LibraryIndex.Standing.id */
export const standingID = (standing: LibraryStanding): string =>
  standing.kind === "entry" ? standing.id : standing.record.id;

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex */
export const LibraryIndex = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.standardLibraries */
  standardLibraries: STANDARD_LIBRARIES as Readonly<Record<string, LibraryDefinition>>,

  /**
   * An empty index, declaring the standard libraries.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.init
   */
  make(): LibraryIndex {
    return { schema: 1, libraries: { ...STANDARD_LIBRARIES }, entries: {}, bodies: {} };
  },

  /**
   * The declared libraries: the standard ones, and what the index wrote down beside them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.declaredLibraries
   */
  declaredLibraries(index: LibraryIndex): Record<string, LibraryDefinition> {
    return { ...index.libraries, ...STANDARD_LIBRARIES };
  },

  /**
   * Whether a function of library `caller` may call one of library `callee`: its own, or one its
   * library depends on, directly or through another.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.mayCall
   */
  mayCall(index: LibraryIndex, caller: string, callee: string): boolean {
    const declared = LibraryIndex.declaredLibraries(index);
    if (!Object.hasOwn(declared, caller)) return false;
    const seen = new Set<string>();
    const waiting = [caller];
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      if (next === callee) return true;
      waiting.push(...((Object.hasOwn(declared, next) ? declared[next]?.dependsOn : []) ?? []));
    }
    return false;
  },

  /**
   * The entry a body belongs to.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.entry
   */
  entry(
    index: LibraryIndex,
    body: LibraryBody
  ): { id: string; entry: LibraryIndexEntry } | undefined {
    const key = LibraryBody.key(body);
    const id = Object.hasOwn(index.bodies, key) ? index.bodies[key] : undefined;
    if (id === undefined || !Object.hasOwn(index.entries, id)) return undefined;
    const entry = index.entries[id];
    return entry === undefined ? undefined : { id, entry };
  },

  /**
   * Whether a body's data references point at other bytes than the entry holds for it. Either
   * side not knowing says nothing.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.bytesDiffer
   */
  bytesDiffer(
    index: LibraryIndex,
    id: string,
    body: string,
    referenceBytes: string | undefined
  ): boolean {
    // An entry that has not learned them decides nothing yet; once it has, a function that says
    // none is in doubt, and doubt stays the module's.
    const held = ownEntry(index, id)?.variants.find(
      (variant) => LibraryBody.key(variant.body) === body
    )?.referenceBytes;
    if (held === undefined) return false;
    return held !== referenceBytes;
  },

  /**
   * Why a function's globals are not the ones the entry's body reads, undefined when they are:
   * each global of a shared type the entry reads must be, in this module, a global of the same
   * type at the same instruction. An entry that records none decides nothing; once it does, a
   * function that says nothing of its globals is in doubt, and doubt stays the module's.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.globalsDiffer
   */
  globalsDiffer(
    index: LibraryIndex,
    id: string,
    body: string,
    globals: readonly LibraryGlobal[] | undefined
  ): string | undefined {
    const held = ownEntry(index, id)?.variants.find(
      (variant) => LibraryBody.key(variant.body) === body
    )?.globals;
    if (held === undefined || held.length === 0) return undefined;
    const unknown = ", and this function's globals are not known: publish its module again";
    for (const expected of held) {
      // A string an `amd` or `intel` body reads is the entry's only with the same bytes
      // (`LibraryProposal.admittingStrings`).
      if (expected.text !== undefined && expected.guid === undefined) {
        const text = expected.text;
        const reads = `the entry reads the string ${LibraryIndex.quoted(text)} at +${expected.offset}`;
        if (globals === undefined) return reads + unknown;
        const here = globals.find((global) => global.offset === expected.offset);
        if (here === undefined) return `${reads}, and this function reads no datum there`;
        if (here.text !== text) {
          return `${reads}: here it reads ${
            here.text === undefined ? "no string" : `${LibraryIndex.quoted(here.text)}, other bytes`
          }. Only the same string, byte for byte, is the entry's`;
        }
        continue;
      }
      // A GUID is the same constant only under the same registry name and value: its type says
      // nothing (issue d92d6b88).
      if (expected.guid !== undefined) {
        const guid = expected.guid;
        const name = expected.name ?? "?";
        const reads = `the entry reads GUID ${name} (${guid}) at +${expected.offset}`;
        if (globals === undefined) return reads + unknown;
        const here = globals.find((global) => global.offset === expected.offset);
        if (here === undefined) return `${reads}, and this function reads no global there`;
        const otherValue =
          here.guid === undefined
            ? false
            : GuidName.canonicalGUID(here.guid) !== GuidName.canonicalGUID(guid);
        if (here.name !== expected.name || otherValue) {
          return (
            `${reads}: here it reads ${here.name ?? "an unnamed global"}` +
            (here.guid === undefined ? ` (${here.type ?? "untyped"})` : ` (${here.guid})`) +
            ", another GUID or not the registry's name for it. Only a global of the same GUID under " +
            "the GUID registry's name is the entry's"
          );
        }
        continue;
      }
      const type = expected.type ?? "?";
      const reads =
        `the entry reads a global of type ${type} at +${expected.offset}` +
        (expected.name === undefined ? "" : ` (${expected.name} where it was reviewed)`);
      if (globals === undefined) return reads + unknown;
      const here = globals.find((global) => global.offset === expected.offset);
      if (here === undefined) return `${reads}, and this function reads no global there`;
      const named = here.name ?? "the global";
      if (here.type === undefined) {
        return `${reads}: ${named} here is untyped. Type ${named} as ${type} first`;
      }
      if (here.type !== expected.type || here.shared === false) {
        return (
          `${reads}: ${named} here is ${here.type}` +
          (here.type === expected.type ? ", not the shared archive's type of that name" : "") +
          `. Type ${named} as ${type} first`
        );
      }
    }
    return undefined;
  },

  /**
   * A string's hex bytes as a reader sees them, quoted; the hex where they are not text.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.quoted
   */
  quoted(hex: string): string {
    const bytes: number[] = [];
    // Two digits at a time; an odd last digit is left out.
    for (let at = 0; at + 2 <= hex.length; at += 2) {
      const pair = hex.slice(at, at + 2);
      if (!/^[+]?[0-9A-Fa-f]+$/u.test(pair)) return hex;
      bytes.push(Number.parseInt(pair, 16));
    }
    const wide = bytes.length >= 4 && bytes[1] === 0;
    const data = Uint8Array.from(bytes);
    // A stray last byte of wide text is left out, as upstream's pairing leaves it.
    const text = wide
      ? decodeUtf16le(data.subarray(0, 2 * Math.floor(data.length / 2)))
      : decodeUtf8(data);
    return `"${text.replace(/^\0+|\0+$/gu, "")}"`;
  },

  /**
   * Every entry holding a body: the first, then those calling other functions.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryIndex.holders
   */
  holders(index: LibraryIndex, key: string): string[] {
    const first = Object.hasOwn(index.bodies, key) ? index.bodies[key] : undefined;
    const others =
      index.sameBody !== undefined && Object.hasOwn(index.sameBody, key)
        ? (index.sameBody[key] ?? [])
        : [];
    return [...(first === undefined ? [] : [first]), ...others];
  },

  /**
   * The body of entry `id` a function with body `key` reads through, whether the entry holds it
   * or it was taken out. A short body's key keeps the entry's own identity, not the function's:
   * its shape, the bytes, says it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryIndex.variant
   */
  variant(index: LibraryIndex, id: string, key: string | undefined): LibraryVariant | undefined {
    if (key === undefined) return undefined;
    const held = [
      ...(ownEntry(index, id)?.variants ?? []),
      ...takenOutOf(index, id).map((out) => out.variant),
    ];
    const exact = held.find((variant) => LibraryBody.key(variant.body) === key);
    if (exact !== undefined) return exact;
    if (!LibraryBody.isShortKey(key)) return undefined;
    const shape = LibraryIndex.shapeOf(key);
    return held.find((variant) => LibraryBody.shape(variant.body) === shape);
  },

  /**
   * The size and bytes' hash a body key is of: its shape.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#LibraryIndex.shape
   */
  shapeOf(key: string): string {
    return key
      .split("-")
      .filter((part) => part.length > 0)
      .slice(0, 2)
      .join("-");
  },

  /**
   * The entry or the record a link of number `number` names, whatever the registry has learned
   * since: only its module's publish judges it again. A body split off to another entry is
   * followed there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#LibraryIndex.standing
   */
  standing(
    index: LibraryIndex,
    number: string,
    body: string | undefined
  ): LibraryStanding | undefined {
    const holds = (variants: readonly LibraryVariant[]): boolean => {
      if (body === undefined) return false;
      return variants.some(
        (variant) =>
          LibraryBody.key(variant.body) === body ||
          (LibraryBody.isShortKey(body) &&
            LibraryBody.shape(variant.body) === LibraryIndex.shapeOf(body))
      );
    };
    const entry = ownEntry(index, number);
    if (entry !== undefined && holds(entry.variants)) return { kind: "entry", id: number };
    const out = takenOutOf(index, number).find((record) => holds([record.variant]));
    if (out !== undefined) return { kind: "record", record: out };
    // A split makes the body an entry under its key; another entry may hold the same bytes,
    // calling something else.
    if (body !== undefined) {
      const split = ownEntry(index, body);
      if (split !== undefined && holds(split.variants)) return { kind: "entry", id: body };
      if (Object.hasOwn(index.bodies, body)) {
        const id = index.bodies[body];
        if (id !== undefined) return { kind: "entry", id };
      }
    }
    if (entry !== undefined) return { kind: "entry", id: number };
    const byKey = (key: string | undefined) =>
      key !== undefined && index.takenOut !== undefined && Object.hasOwn(index.takenOut, key)
        ? index.takenOut[key]
        : undefined;
    const record = byKey(body) ?? byKey(number);
    return record === undefined ? undefined : { kind: "record", record };
  },

  /**
   * The code the registry keeps for a body.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryIndex.code
   */
  code(index: LibraryIndex, body: string | undefined, id: string): SHA256Digest | undefined {
    return LibraryIndex.variant(index, id, body)?.code;
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      libraries: c.decodeIfPresent("libraries", readDictionary(readDefinition)),
      entries: c.decode("entries", readDictionary(LibraryIndexEntry.decode)),
      bodies: c.decode("bodies", readDictionary(readString)),
      sameBody: c.decodeIfPresent("same_body", readDictionary(readArray(readString))),
      takenOut: c.decodeIfPresent("taken_out", readDictionary(readTakenOut)),
      sources: c.decodeIfPresent("sources", readDictionary(readCitation)),
      sourceChanges: c.decodeIfPresent(
        "source_changes",
        readDictionary(readArray(readCitationChange))
      ),
    };
  }) as Read<LibraryIndex>,

  encode(index: LibraryIndex): Encoded {
    return {
      schema: index.schema,
      libraries:
        index.libraries === undefined
          ? undefined
          : mapValues(index.libraries, (each) => ({ depends_on: each.dependsOn })),
      entries: mapValues(index.entries, LibraryIndexEntry.encode),
      bodies: index.bodies,
      same_body: index.sameBody,
      taken_out:
        index.takenOut === undefined ? undefined : mapValues(index.takenOut, encodeTakenOut),
      sources: index.sources === undefined ? undefined : mapValues(index.sources, encodeCitation),
      source_changes:
        index.sourceChanges === undefined
          ? undefined
          : mapValues(index.sourceChanges, (changes) =>
              changes.map((change) => ({
                action: change.action,
                old: encodeCitation(change.old),
                by: change.by,
                at: change.at,
              }))
            ),
    };
  },
};

/**
 * One version of an entry as its history keeps it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion
 */
export interface LibraryVersion {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.entry */
  readonly entry: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.source */
  readonly source: LibrarySource;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.reason */
  readonly reason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.recordedAt */
  readonly recordedAt: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryVersion.changedFrom */
  readonly changedFrom?: SHA256Digest | undefined;
}

const readLibraryVersion: Read<LibraryVersion> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    version: c.decode("version", readInt),
    entry: c.decode("entry", SHA256Digest.decode),
    source: c.decode("source", LibrarySource.decode),
    reason: c.decodeIfPresent("reason", readString),
    recordedAt: c.decode("recorded_at", readString),
    changedFrom: c.decodeIfPresent("changed_from", SHA256Digest.decode),
  };
};

/**
 * `library/history/<id>.json`: every version of one entry, oldest first.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryHistory
 */
export interface LibraryHistory {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryHistory.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryHistory.versions */
  readonly versions: readonly LibraryVersion[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryHistory */
export const LibraryHistory = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      id: c.decode("id", readString),
      versions: c.decode("versions", readArray(readLibraryVersion)),
    };
  }) as Read<LibraryHistory>,

  encode(history: LibraryHistory): Encoded {
    return {
      id: history.id,
      versions: history.versions.map((version) => ({
        version: version.version,
        entry: version.entry.encode(),
        source: LibrarySource.encode(version.source),
        reason: version.reason,
        recorded_at: version.recordedAt,
        changed_from: version.changedFrom?.encode(),
      })),
    };
  },
};
