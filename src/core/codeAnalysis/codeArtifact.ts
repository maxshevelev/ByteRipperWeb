import { CodeArtifactError } from "@/core/codeAnalysis/errors";
import {
  DecodingError,
  Keyed,
  type Read,
  readArray,
  readBool,
  readDictionary,
  readInt,
  readJSON,
  readString,
  Unkeyed,
} from "@/core/codeAnalysis/json";
import { LibraryGlobal } from "@/core/codeAnalysis/libraryGlobal";
import {
  characters,
  splitAtWhitespace,
  trimWhitespacesAndNewlines,
} from "@/core/codeAnalysis/swiftStrings";
import { sha256 } from "@/core/crypto/sha256";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The typed form of `code.json`, the one-time result of Ghidra reading a module
 * (`Skills/ghidra-review/reference/code-artifact.md` upstream).
 *
 * Addresses are `bigint`. A Ghidra address is `imageBase + RVA`, and a PE32+ image base is any
 * 64-bit value (`0x1_4000_0000` and up), so an address does not fit the 2^53 a number keeps.
 * Sizes, counts and offsets within a module stay numbers: a module is never gigabytes.
 */

const MAX_U64 = (1n << 64n) - 1n;

/**
 * Swift's `UInt64(text, radix:)`: an optional sign, then digits of the radix and nothing else;
 * `-0` is 0 and any other negative is refused, as is a value past `max`.
 */
export function parseUnsigned(
  text: string,
  radix: 10 | 16,
  max: bigint = MAX_U64
): bigint | undefined {
  const match = /^([+-]?)(.+)$/su.exec(text);
  if (match === null) return undefined;
  const [, sign, digits = ""] = match;
  const pattern = radix === 16 ? /^[0-9A-Fa-f]+$/u : /^[0-9]+$/u;
  if (!pattern.test(digits)) return undefined;
  const value = BigInt(radix === 16 ? `0x${digits}` : digits);
  if (sign === "-" && value !== 0n) return undefined;
  return value <= max ? value : undefined;
}

/**
 * A number the artifact spells as hexadecimal, e.g. `"0x4BF"`: a type rather than a string
 * because it is compared and mapped into the module, and a malformed one must be refused at the
 * boundary, not printed in a listing as if it were an address.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress
 */
export class CodeAddress {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.value */
  readonly value: bigint;

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.init */
  constructor(value: bigint) {
    this.value = value;
    if (value < 0n || value > MAX_U64) throw new RangeError(`${value} is not a 64-bit address`);
  }

  /**
   * The address `text` spells: hex digits with or without `0x`, at most sixteen of them,
   * whitespace around them ignored. Undefined for anything else.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.init
   */
  static fromHex(text: string): CodeAddress | undefined {
    let digits = trimWhitespacesAndNewlines(text);
    if (digits.length === 0) return undefined;
    if (digits.startsWith("0x") || digits.startsWith("0X")) digits = digits.slice(2);
    if (digits.length === 0 || digits.length > 16 || !/^[0-9A-Fa-f]+$/u.test(digits)) {
      return undefined;
    }
    return new CodeAddress(BigInt(`0x${digits}`));
  }

  /**
   * The address a JSON value spells; refuses anything that is not such a string.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.init
   */
  static decode: Read<CodeAddress> = (value, path) => {
    const text = readString(value, path);
    const address = CodeAddress.fromHex(text);
    if (address === undefined) throw new DecodingError(`${text} is not a code address`, path);
    return address;
  };

  /**
   * As the exporter writes it: `0x` and the hex digits, upper case.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.description
   */
  get description(): string {
    return `0x${this.value.toString(16).toUpperCase()}`;
  }

  toString(): string {
    return this.description;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeAddress.encode */
  encode(): string {
    return this.description;
  }

  equals(other: CodeAddress | undefined): boolean {
    return other !== undefined && other.value === this.value;
  }

  /** Negative, zero or positive as `a` is below, at or above `b`. */
  static compare(a: CodeAddress, b: CodeAddress): number {
    return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  }
}

/**
 * How far a review has got with a function (v7): `full`, `partial`, `decompiled`, `library` (a
 * link to a registry entry — never stored), `no_body` (an external or a thunk), `stub` (v11).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#ReviewLevel
 */
export type ReviewLevel = "full" | "partial" | "decompiled" | "library" | "no_body" | "stub";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#ReviewLevel */
export const ReviewLevel = {
  allCases: [
    "full",
    "partial",
    "decompiled",
    "library",
    "no_body",
    "stub",
  ] as readonly ReviewLevel[],

  /** The level `raw` names; undefined for a word this reader does not know. */
  of(raw: string): ReviewLevel | undefined {
    return (ReviewLevel.allCases as readonly string[]).includes(raw)
      ? (raw as ReviewLevel)
      : undefined;
  },
};

/**
 * Whose library a registry function is: `edk2`, `amd` (AGESA), `intel` (FSP and RC), `ite` (an
 * EC's chip libraries), `toolchain` (the compiler's runtime an EC image links in).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#LibraryKind
 */
export type LibraryKind = "edk2" | "amd" | "intel" | "ite" | "toolchain";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#LibraryKind */
export const LibraryKind = {
  allCases: ["edk2", "amd", "intel", "ite", "toolchain"] as readonly LibraryKind[],

  /** The kind `raw` names; undefined for a word this reader does not know. */
  of(raw: string): LibraryKind | undefined {
    return (LibraryKind.allCases as readonly string[]).includes(raw)
      ? (raw as LibraryKind)
      : undefined;
  },
};

/**
 * What a review put together, as a source file would hold it: the group's name, what the
 * subsystem does, and its members.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.init
 */
export interface CodeGroup {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.description */
  readonly description?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.functions */
  readonly functions: readonly CodeAddress[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.variables */
  readonly variables: readonly CodeAddress[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Group.types */
  readonly types: readonly string[];
}

const addresses = readArray(CodeAddress.decode);
const strings = readArray(readString);

const readGroup: Read<CodeGroup> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decode("name", readString),
    description: c.decodeIfPresent("description", readString),
    functions: c.decodeIfPresent("functions", addresses) ?? [],
    // A group of variables alone listed them as `addresses`.
    variables:
      c.decodeIfPresent("variables", addresses) ?? c.decodeIfPresent("addresses", addresses) ?? [],
    types: c.decodeIfPresent("types", strings) ?? [],
  };
};

/**
 * What Ghidra says about the program it read. `sha256` is the hash of the converted PE the
 * loader saw, not the firmware module's.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.init
 */
export interface CodeProgram {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.name */
  readonly name?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.language */
  readonly language?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.imageBase */
  readonly imageBase?: CodeAddress | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.sha256 */
  readonly sha256?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.executable */
  readonly executable?: string | undefined;
}

const readProgram: Read<CodeProgram> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decodeIfPresent("name", readString),
    language: c.decodeIfPresent("language", readString),
    imageBase: c.decodeIfPresent("image_base", CodeAddress.decode),
    sha256: c.decodeIfPresent("sha256", readString),
    executable: c.decodeIfPresent("executable", readString),
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program */
export const CodeProgram = {
  /**
   * Whether Ghidra's language id names a 64-bit processor (`x86:LE:64:default`). An unknown
   * language is not assumed to be.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Program.is64Bit
   */
  is64Bit(program: CodeProgram): boolean {
    if (program.language === undefined) return false;
    // Swift's `split` leaves the empty pieces out.
    const parts = program.language.split(":").filter((part) => part.length > 0);
    return parts.length >= 3 && parts[2] === "64";
  },
};

/**
 * One memory block Ghidra built. `end` is Ghidra's inclusive end.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.init
 */
export interface CodeBlock {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.start */
  readonly start: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.end */
  readonly end: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.executable */
  readonly executable: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Block.initialized */
  readonly initialized: boolean;
}

const readBlock: Read<CodeBlock> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decode("name", readString),
    start: c.decode("start", CodeAddress.decode),
    end: c.decode("end", CodeAddress.decode),
    executable: c.decodeIfPresent("executable", readBool) ?? false,
    initialized: c.decodeIfPresent("initialized", readBool) ?? false,
  };
};

/**
 * A string Ghidra defined, at its address.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StringEntry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StringEntry.init
 */
export interface CodeStringEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StringEntry.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StringEntry.type */
  readonly type: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StringEntry.value */
  readonly value: string;
}

const readStringEntry: Read<CodeStringEntry> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    address: c.decode("address", CodeAddress.decode),
    type: c.decodeIfPresent("type", readString) ?? "string",
    value: c.decode("value", readString),
  };
};

/**
 * The registry entry a link reads from.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.LibraryEntry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.LibraryEntry.init
 */
export interface CodeLibraryEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.LibraryEntry.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.LibraryEntry.version */
  readonly version: number;
  /**
   * The assert codes this body holds where the entry's first body holds others.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.LibraryEntry.codes
   */
  readonly codes: readonly string[];
}

/**
 * What a token of the decompiled C is. A kind this reader does not know reads as undefined.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.Kind
 */
export type CSpanKind =
  | "keyword"
  | "comment"
  | "type"
  | "constant"
  | "parameter"
  | "local"
  | "function"
  | "global"
  | "pcode";

const cSpanKinds: readonly string[] = [
  "keyword",
  "comment",
  "type",
  "constant",
  "parameter",
  "local",
  "function",
  "global",
  "pcode",
];

/**
 * One token of the decompiled C: where it is (UTF-16 units into `c`), what it is, and — for a
 * called function or a global — the address it names. Written `[start, length, kind]` or
 * `[start, length, kind, target]`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.init
 */
export interface CSpan {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.length */
  readonly length: number;
  /**
   * Undefined for a kind this reader does not know: the span is not drawn.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.kind
   */
  readonly kind?: CSpanKind | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSpan.target */
  readonly target?: CodeAddress | undefined;
}

const readCSpan: Read<CSpan> = (value, path) => {
  const c = Unkeyed.of(value, path);
  const start = c.decode(readInt);
  const length = c.decode(readInt);
  const raw = c.decode(readString);
  const target = c.isAtEnd ? undefined : c.decodeIfPresent(CodeAddress.decode);
  if (start < 0 || length <= 0) {
    throw new DecodingError("a span must have a place and a length", path);
  }
  return { start, length, kind: cSpanKinds.includes(raw) ? (raw as CSpanKind) : undefined, target };
};

/**
 * The called name of a call in the C and the call's address, written `[start, length, address]`
 * in UTF-16 units into `c`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSite
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSite.init
 */
export interface CSite {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSite.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSite.length */
  readonly length: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CSite.address */
  readonly address: CodeAddress;
}

const readCSite: Read<CSite> = (value, path) => {
  const c = Unkeyed.of(value, path);
  const start = c.decode(readInt);
  const length = c.decode(readInt);
  const address = c.decode(CodeAddress.decode);
  if (start < 0 || length <= 0) {
    throw new DecodingError("a site must have a place and a length", path);
  }
  return { start, length, address };
};

/**
 * The blocks Ghidra's decompiler removed as unreachable and the line of the C that says so,
 * written `[start, length, [address, …]]`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CUnreachable
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CUnreachable.init
 */
export interface CUnreachable {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CUnreachable.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CUnreachable.length */
  readonly length: number;
  /**
   * The removed blocks' first addresses, in the decompiler's order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CUnreachable.blocks
   */
  readonly blocks: readonly CodeAddress[];
}

const readCUnreachable: Read<CUnreachable> = (value, path) => {
  const c = Unkeyed.of(value, path);
  const start = c.decode(readInt);
  const length = c.decode(readInt);
  const blocks = c.decode(addresses);
  if (start < 0 || length <= 0) {
    throw new DecodingError("the line must have a place and a length", path);
  }
  return { start, length, blocks };
};

/**
 * Where a bit field's bits are: `storage` is the byte its storage unit starts at in the type,
 * `first` the lowest bit counted from that unit's least significant bit, `count` how many.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.BitPlace
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.BitPlace.init
 */
export interface BitPlace {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.BitPlace.storage */
  readonly storage: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.BitPlace.first */
  readonly first: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.BitPlace.count */
  readonly count: number;
}

/**
 * A structure field named in the C, written `[start, length, type, offset]` and, for a bit field
 * (v12), `storage, first, count` after them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.init
 */
export interface CField {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.length */
  readonly length: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.type */
  readonly type: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.offset */
  readonly offset: number;
  /**
   * A bit field's bits; undefined for a field that is not one, or one an older exporter wrote.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.CField.bits
   */
  readonly bits?: BitPlace | undefined;
}

const readCField: Read<CField> = (value, path) => {
  const c = Unkeyed.of(value, path);
  const start = c.decode(readInt);
  const length = c.decode(readInt);
  const type = c.decode(readString);
  const offset = c.decode(readInt);
  if (start < 0 || length <= 0 || offset < 0) {
    throw new DecodingError("a field must have a place, a length and an offset", path);
  }
  if (c.isAtEnd) return { start, length, type, offset, bits: undefined };
  const storage = c.decode(readInt);
  const first = c.decode(readInt);
  const count = c.decode(readInt);
  if (storage < 0 || first < 0 || count <= 0) {
    throw new DecodingError("a bit field must have a storage, a first bit and a count", path);
  }
  return { start, length, type, offset, bits: { storage, first, count } };
};

/**
 * An operand that holds an equate's value, by instruction address and operand index.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.Use
 */
export interface EquateUse {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.Use.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.Use.operand */
  readonly operand: number;
}

/**
 * A name a review gave a constant: an I/O port, an MSR, a register bit.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.init
 */
export interface CodeEquate {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.value */
  readonly value: bigint;
  /**
   * The enum the name is a member of; undefined for a bare name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.enumName
   */
  readonly enumName?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.comment */
  readonly comment?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Equate.references */
  readonly references: readonly EquateUse[];
}

const readEquate: Read<CodeEquate> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decode("name", readString),
    value: c.decode("value", CodeAddress.decode).value,
    enumName: c.decodeIfPresent("enum", readString),
    comment: c.decodeIfPresent("comment", readString),
    references: c.decode(
      "references",
      readArray((pair, at) => {
        const p = Unkeyed.of(pair, at);
        return { address: p.decode(CodeAddress.decode), operand: p.decode(readInt) };
      })
    ),
  };
};

/**
 * A type the C names, as C: every field with its offset and comment.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.init
 */
export interface CodeTypeDefinition {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.name */
  readonly name: string;
  /**
   * Where Ghidra keeps it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.path
   */
  readonly path?: string | undefined;
  /**
   * `struct`, `union`, `enum`, `typedef`, `function`; `builtin` when the exporter wrote none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.kind
   */
  readonly kind: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.size */
  readonly size: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.description */
  readonly description?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.c */
  readonly c: string;
  /**
   * Taken from the shared review types: a library's type, not the module's. False in an artifact
   * from before.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.shared
   */
  readonly shared: boolean;
  /**
   * The shared type's library (`edk2`, `amd`, `board:NM-D562`, …); undefined for one shared before
   * every type had one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.library
   */
  readonly library?: string | undefined;
  /**
   * A shared type this module wrote the archive's version of: it counts against this review until
   * complete (§16.1 L4).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.written
   */
  readonly written: boolean;
  /**
   * The library's type an own type was withdrawn as (§16.1 L3): this review's unfinished work
   * until what uses it is retyped.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.TypeDefinition.isLibraryType
   */
  readonly isLibraryType?: string | undefined;
}

const readTypeDefinition: Read<CodeTypeDefinition> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decode("name", readString),
    path: c.decodeIfPresent("path", readString),
    kind: c.decodeIfPresent("kind", readString) ?? "builtin",
    size: c.decodeIfPresent("size", readInt) ?? 0,
    description: c.decodeIfPresent("description", readString),
    c: c.decode("c", readString),
    shared: c.decodeIfPresent("shared", readBool) ?? false,
    library: c.decodeIfPresent("library", readString),
    written: c.decodeIfPresent("written", readBool) ?? false,
    isLibraryType: c.decodeIfPresent("is", readString),
  };
};

/**
 * A named place in the module's data (v4).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.init
 */
export interface CodeSymbol {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.type */
  readonly type?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.source */
  readonly source?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.reason */
  readonly reason?: string | undefined;
  /**
   * What a review wrote at the datum: what the name stands for.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Symbol.comment
   */
  readonly comment?: string | undefined;
}

const readSymbol: Read<CodeSymbol> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    address: c.decode("address", CodeAddress.decode),
    name: c.decode("name", readString),
    type: c.decodeIfPresent("type", readString),
    source: c.decodeIfPresent("source", readString),
    reason: c.decodeIfPresent("reason", readString),
    comment: c.decodeIfPresent("comment", readString),
  };
};

/**
 * A non-fallthrough reference from an instruction.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Reference
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Reference.init
 */
export interface CodeReference {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Reference.to */
  readonly to: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Reference.type */
  readonly type: string;
}

const readReference: Read<CodeReference> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    to: c.decode("to", CodeAddress.decode),
    type: c.decodeIfPresent("type", readString) ?? "",
  };
};

/**
 * One instruction: its address, the bytes as stored in the image, and what Ghidra made of them.
 * `bytes` is empty when Ghidra could not read them; the listing still has its text.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.init
 */
export interface CodeInstruction {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.bytes */
  readonly bytes: Uint8Array;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.mnemonic */
  readonly mnemonic?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.text */
  readonly text: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.flow */
  readonly flow?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction.references */
  readonly references: readonly CodeReference[];
}

/** The bytes of `55 8B EC`; undefined when a token is not two hex digits. */
function parseBytes(text: string): Uint8Array | undefined {
  const tokens = splitAtWhitespace(text);
  const bytes = new Uint8Array(tokens.length);
  for (const [index, token] of tokens.entries()) {
    const byte = characters(token).length === 2 ? parseUnsigned(token, 16, 0xffn) : undefined;
    if (byte === undefined) return undefined;
    bytes[index] = Number(byte);
  }
  return bytes;
}

const readInstruction: Read<CodeInstruction> = (value, path) => {
  const c = Keyed.of(value, path);
  const address = c.decode("address", CodeAddress.decode);
  const raw = c.decodeIfPresent("bytes", readString) ?? "";
  const bytes = parseBytes(raw);
  if (bytes === undefined) throw new DecodingError(`${raw} is not a byte string`, c.at("bytes"));
  return {
    address,
    bytes,
    mnemonic: c.decodeIfPresent("mnemonic", readString),
    text: c.decode("text", readString),
    flow: c.decodeIfPresent("flow", readString),
    references: c.decodeIfPresent("references", readArray(readReference)) ?? [],
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction */
export const CodeInstruction = {
  /**
   * One instruction as the artifact's JSON holds it: what a library function's code gives at a
   * module's addresses.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Instruction
   */
  decode: readInstruction,
};

/**
 * Why a port or a value is missing (v5).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.Unresolved
 */
export type PostCodeUnresolved =
  | "port-parameter"
  | "port-computed"
  | "value-parameter"
  | "value-computed";

const unresolvedWords: readonly string[] = [
  "port-parameter",
  "port-computed",
  "value-parameter",
  "value-computed",
];

/**
 * A function the value went through on its way to the OUT, innermost last.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.Wrapper
 */
export interface PostCodeWrapper {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.Wrapper.function */
  readonly function: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.Wrapper.name */
  readonly name?: string | undefined;
}

/**
 * A write to an I/O port. Before v5 an OUT instruction as it reads; from v5 the place that
 * supplies the value, with the port and the value as numbers when the code says them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.init
 */
export interface CodePostCode {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.function */
  readonly function?: CodeAddress | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.port */
  readonly port: string;
  /**
   * The value written (v5); undefined when the code does not say it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.value
   */
  readonly value?: bigint | undefined;
  /**
   * The width of the write in bytes (v5).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.width
   */
  readonly width?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.unresolved */
  readonly unresolved?: PostCodeUnresolved | undefined;
  /**
   * A helper's branch chooses between this and other rows of the same call, and the call's
   * arguments do not say which (§19 P4).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.branchUndecided
   */
  readonly branchUndecided: boolean;
  /**
   * The functions between this place and the OUT, outermost first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.via
   */
  readonly via: readonly PostCodeWrapper[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.text */
  text: string;
}

const readPostCode: Read<CodePostCode> = (value, path) => {
  const c = Keyed.of(value, path);
  const raw = c.decodeIfPresent("value", readString);
  const word = c.decodeIfPresent("unresolved", readString);
  return {
    address: c.decode("address", CodeAddress.decode),
    function: c.decodeIfPresent("function", CodeAddress.decode),
    port: c.decodeIfPresent("port", readString) ?? "",
    value:
      raw === undefined
        ? undefined
        : raw.toLowerCase().startsWith("0x")
          ? parseUnsigned(raw.slice(2), 16)
          : parseUnsigned(raw, 10),
    width: c.decodeIfPresent("width", readInt),
    unresolved:
      word !== undefined && unresolvedWords.includes(word)
        ? (word as PostCodeUnresolved)
        : undefined,
    branchUndecided: c.decodeIfPresent("branch_undecided", readBool) ?? false,
    via:
      c.decodeIfPresent(
        "via",
        readArray((item, at) => {
          const w = Keyed.of(item, at);
          return {
            function: w.decode("function", CodeAddress.decode),
            name: w.decodeIfPresent("name", readString),
          };
        })
      ) ?? [],
    text: c.decodeIfPresent("text", readString) ?? "",
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode */
export const CodePostCode = {
  /**
   * The port as a number, when it is one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.PostCode.portNumber
   */
  portNumber(postCode: CodePostCode): bigint | undefined {
    return postCode.port.toLowerCase().startsWith("0x")
      ? parseUnsigned(postCode.port.slice(2), 16)
      : undefined;
  },
};

/**
 * A call through a table entry that may be `ReportStatusCode`: a candidate, not a conclusion.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall.init
 */
export interface CodeStatusCodeCall {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall.address */
  readonly address: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall.function */
  readonly function?: CodeAddress | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall.text */
  text: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.StatusCodeCall.context */
  context: string[];
}

const readStatusCodeCall: Read<CodeStatusCodeCall> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    address: c.decode("address", CodeAddress.decode),
    function: c.decodeIfPresent("function", CodeAddress.decode),
    text: c.decode("text", readString),
    context: c.decodeIfPresent("context", strings) ?? [],
  };
};

/**
 * One function, its callers and callees, its decompiled C if Ghidra produced any, and its
 * instructions in address order.
 *
 * The fields upstream sets later (`internal(set)`) are writable here; those `LibraryView` sets
 * are read as their defaults and set when the function is read through the library registry.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.init
 */
export interface CodeFunction {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.entry */
  readonly entry: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.name */
  name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.size */
  readonly size?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.signature */
  signature?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.external */
  readonly external: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.thunk */
  readonly thunk: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.callers */
  readonly callers: readonly CodeAddress[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.callees */
  readonly callees: readonly CodeAddress[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.c */
  c?: string | undefined;
  /**
   * What each token of `c` is, from v4 on; empty before.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.cSpans
   */
  cSpans: CSpan[];
  /**
   * Where each call is made, by the call's own address (v5).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.cSites
   */
  cSites: CSite[];
  /**
   * Where each structure field is named in `c`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.cFields
   */
  cFields: CField[];
  /**
   * The one line of `c` that stands for the blocks left out as unreachable, when there were two
   * or more.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.cUnreachable
   */
  cUnreachable?: CUnreachable | undefined;
  /**
   * Where the name came from (v4): `DEFAULT`, `ANALYSIS`, `IMPORTED`, `USER_DEFINED`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.nameSource
   */
  nameSource?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.nameReason */
  nameReason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.signatureReason */
  signatureReason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.customStorage */
  customStorage?: boolean | undefined;
  /**
   * How far the review has got (v7); undefined when the artifact predates it or names a level
   * this reader does not know.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.reviewLevel
   */
  reviewLevel?: ReviewLevel | undefined;
  /**
   * What keeps the function from `full` (v7).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.reviewGaps
   */
  reviewGaps: string[];
  /**
   * A stub no call, table slot or data reference reaches (v11).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.unused
   */
  unused?: boolean | undefined;
  /**
   * The registry number a link stores; undefined for a function of the module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.registryNumber
   */
  readonly registryNumber?: string | undefined;
  /**
   * Whose library the entry says it is. Set by `LibraryView`, never stored.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.libraryKind
   */
  libraryKind?: LibraryKind | undefined;
  /**
   * The entry a link reads from. Set by `LibraryView`, never stored.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.libraryEntry
   */
  libraryEntry?: CodeLibraryEntry | undefined;
  /**
   * This reading's C is the registry entry's, not the artifact's own. Set by `LibraryView`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.textFromRegistry
   */
  textFromRegistry: boolean;
  /**
   * Names in that C still carrying the publisher's address. Set by `LibraryView`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.publisherAddresses
   */
  publisherAddresses: string[];
  /**
   * The equates the registry's C prints, at this module's addresses. Set by `LibraryView`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.entryEquates
   */
  entryEquates: CodeEquate[];
  /**
   * Its registry entry could not be read, so this is the artifact's own text. Set by
   * `LibraryView`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.textUnavailable
   */
  textUnavailable: boolean;
  /**
   * What the index of a cut artifact says the function reads as, when this is that entry and not
   * the function: its code has yet to be read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.fingerprint
   */
  readonly fingerprint?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.instructions */
  instructions: CodeInstruction[];
  /**
   * A link's addresses for what its code names outside itself: a registry number or a datum's
   * label, each to where it is in this module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.targets
   */
  readonly targets: Readonly<Record<string, CodeAddress>>;
  /**
   * The key the library registry knows this body by (v10): `<size>-<full>-<specific>`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.body
   */
  readonly body?: string | undefined;
  /**
   * A digest of the bytes the body's data references point at.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.referenceBytes
   */
  readonly referenceBytes?: string | undefined;
  /**
   * The module globals the body reads and their types.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.globals
   */
  readonly globals?: readonly LibraryGlobal[] | undefined;
}

/**
 * The address as eight hex digits or more, lower case: Ghidra's `FUN_` placeholder spells it so.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#LibraryView.hex
 * @upstream-differs never undefined: upstream falls back to the unpadded digits where its
 * padding gives up, which is the same text
 */
const placeholderHex = (entry: CodeAddress): string => entry.value.toString(16).padStart(8, "0");

const readFunction: Read<CodeFunction> = (value, path) => {
  const c = Keyed.of(value, path);
  const entry = c.decode("entry", CodeAddress.decode);
  const registryNumber = c.decodeIfPresent("registry", readString);
  // A link has no name of its own, and no other field that describes it.
  const isLink = registryNumber !== undefined;
  const ifOwn = <T>(read: () => T): T | undefined => (isLink ? undefined : read());
  // Decoded as the raw string so an unknown level is undefined, not a refusal of the whole
  // artifact: a later exporter may add one. No stored function is at the `library` level: a
  // reader says that of a link.
  const level = ifOwn(() => c.decodeIfPresent("review_level", readString));
  return {
    entry,
    name: isLink ? `FUN_${placeholderHex(entry)}` : c.decode("name", readString),
    size: c.decodeIfPresent("size", readInt),
    signature: ifOwn(() => c.decodeIfPresent("signature", readString)),
    external: c.decodeIfPresent("external", readBool) ?? false,
    thunk: c.decodeIfPresent("thunk", readBool) ?? false,
    callers: c.decodeIfPresent("callers", addresses) ?? [],
    callees: c.decodeIfPresent("callees", addresses) ?? [],
    c: ifOwn(() => c.decodeIfPresent("c", readString)),
    cSpans: ifOwn(() => c.decodeIfPresent("c_spans", readArray(readCSpan))) ?? [],
    cSites: ifOwn(() => c.decodeIfPresent("c_sites", readArray(readCSite))) ?? [],
    cFields: ifOwn(() => c.decodeIfPresent("c_fields", readArray(readCField))) ?? [],
    cUnreachable: ifOwn(() => c.decodeIfPresent("c_unreachable", readCUnreachable)),
    nameSource: isLink ? "DEFAULT" : c.decodeIfPresent("name_source", readString),
    nameReason: ifOwn(() => c.decodeIfPresent("name_reason", readString)),
    signatureReason: ifOwn(() => c.decodeIfPresent("signature_reason", readString)),
    customStorage: ifOwn(() => c.decodeIfPresent("custom_storage", readBool)),
    reviewLevel: level === "library" || level === undefined ? undefined : ReviewLevel.of(level),
    reviewGaps: ifOwn(() => c.decodeIfPresent("review_gaps", strings)) ?? [],
    unused: ifOwn(() => c.decodeIfPresent("unused", readBool)),
    registryNumber,
    libraryKind: undefined,
    libraryEntry: undefined,
    textFromRegistry: false,
    publisherAddresses: [],
    entryEquates: [],
    textUnavailable: false,
    fingerprint: c.decodeIfPresent("fingerprint", readString),
    instructions: c.decodeIfPresent("instructions", readArray(readInstruction)) ?? [],
    targets: c.decodeIfPresent("targets", readDictionary(CodeAddress.decode)) ?? {},
    body: c.decodeIfPresent("body", readString),
    referenceBytes: c.decodeIfPresent("reference_bytes", readString),
    globals: c.decodeIfPresent("globals", readArray(LibraryGlobal.decode)),
  };
};

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * What a function reads as: two readings with one fingerprint look alike to a reader, whatever
 * else differs.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+OneFunction.swift#CodeArtifact.fingerprint
 */
function fingerprint(name: string, signature: string | undefined, c: string | undefined): string {
  return hexOf(sha256(encodeUtf8(`${name}\u0000${signature ?? ""}\u0000${c ?? ""}`)));
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function */
export const CodeFunction = {
  /**
   * One function as the artifact's JSON holds it: what a part of a cut artifact is.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function
   */
  decode: readFunction,

  /**
   * Whether this holds only what the index says of the function.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.codeIsPending
   */
  codeIsPending(fn: CodeFunction): boolean {
    return fn.fingerprint !== undefined;
  },

  /**
   * What the function reads as, with or without its code at hand.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.readingFingerprint
   */
  readingFingerprint(fn: CodeFunction): string {
    return fn.fingerprint ?? fingerprint(fn.name, fn.signature, fn.c);
  },

  /**
   * Whether the name is Ghidra's placeholder rather than evidence.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.Function.hasPlaceholderName
   */
  hasPlaceholderName(fn: CodeFunction): boolean {
    return (
      fn.nameSource === "DEFAULT" || (fn.nameSource === undefined && fn.name.startsWith("FUN_"))
    );
  },
};

/**
 * The typed form of `code.json`. A reader: it keeps what the panel and an agent ask for,
 * validates the fields they rely on, and ignores fields a later exporter may add. An artifact
 * whose `script_version` this reader does not know is refused rather than read halfway.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.init
 */
export interface CodeArtifact {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.scriptVersion */
  readonly scriptVersion: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.ghidra */
  readonly ghidra: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.program */
  readonly program?: CodeProgram | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.blocks */
  readonly blocks: readonly CodeBlock[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.strings */
  readonly strings: readonly CodeStringEntry[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.functions */
  functions: CodeFunction[];
  /**
   * Before v5, every OUT instruction; from v5, the writes to port 0x80 — and to a port the
   * analysis could not tell — at the place that supplies the value.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.postCodes
   */
  postCodes: CodePostCode[];
  /**
   * The writes to every other port (v5).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.portWrites
   */
  portWrites: CodePostCode[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.statusCodeCalls */
  statusCodeCalls: CodeStatusCodeCall[];
  /**
   * Named data, from v4 on. Empty for an older artifact.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.symbols
   */
  readonly symbols: readonly CodeSymbol[];
  /**
   * The names a review gave the constants instructions hold.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.equates
   */
  readonly equates: readonly CodeEquate[];
  /**
   * The types the decompiled C names, as C, with their comments.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.types
   */
  readonly types: readonly CodeTypeDefinition[];
  /**
   * The groups a review put the module's code in.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.groups
   */
  readonly groups: readonly CodeGroup[];
}

/**
 * Whether a prototype's return type is Ghidra's placeholder — `undefined` or `undefined8` — which
 * no review filled in.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.hasPlaceholderReturn
 */
export function hasPlaceholderReturn(signature: string | undefined): boolean {
  if (signature === undefined) return false;
  // Swift's `split(maxSplits: 1)` leaves empty pieces out: the first word is the first that is
  // not empty.
  const returnType = signature.split(" ").find((word) => word.length > 0) ?? "";
  return returnType.startsWith("undefined");
}

/**
 * The exporter versions this reader understands. A new exporter writes a new number; an old
 * artifact stays readable beside it (the history of each is upstream's).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.supportedScriptVersions
 */
const supportedScriptVersions: ReadonlySet<number> = new Set([
  2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
]);

/**
 * The artifact a parsed JSON value is; throws `CodeArtifactError` for an exporter version this
 * reader does not know and `DecodingError` for anything malformed.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.init
 */
const decodeArtifact: Read<CodeArtifact> = (value, path) => {
  const c = Keyed.of(value, path);
  const version = c.decode("script_version", readInt);
  if (!supportedScriptVersions.has(version)) {
    throw new CodeArtifactError({ kind: "unsupportedVersion", version });
  }
  const program = c.decodeIfPresent("program", readProgram);
  const calls = c.decodeIfPresent("status_code_calls", readArray(readStatusCodeCall)) ?? [];
  const groups = readArray(readGroup);
  return {
    scriptVersion: version,
    ghidra: c.decodeIfPresent("ghidra", readString) ?? "unknown",
    program,
    blocks: c.decodeIfPresent("blocks", readArray(readBlock)) ?? [],
    strings: c.decodeIfPresent("strings", readArray(readStringEntry)) ?? [],
    functions: c.decodeIfPresent("functions", readArray(readFunction)) ?? [],
    postCodes: c.decodeIfPresent("post_codes", readArray(readPostCode)) ?? [],
    portWrites: c.decodeIfPresent("port_writes", readArray(readPostCode)) ?? [],
    // The v2 exporter took any call through `[reg + 0x58]` for ReportStatusCode. That is the
    // slot in the 32-bit PEI services table only; in a 64-bit image it is Boot Services'
    // SetTimer or Runtime Services' SetVariable, so the list is noise and is not shown.
    statusCodeCalls:
      version === 2 && program !== undefined && CodeProgram.is64Bit(program) ? [] : calls,
    symbols: c.decodeIfPresent("symbols", readArray(readSymbol)) ?? [],
    equates: c.decodeIfPresent("equates", readArray(readEquate)) ?? [],
    types: c.decodeIfPresent("types", readArray(readTypeDefinition)) ?? [],
    // An artifact exported before functions and types joined the groups names its groups of
    // variables `variable_groups`.
    groups:
      c.decodeIfPresent("groups", groups) ?? c.decodeIfPresent("variable_groups", groups) ?? [],
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact */
export const CodeArtifact = {
  supportedScriptVersions,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.init */
  decode: decodeArtifact,

  /**
   * The artifact `data` holds, as UTF-8 JSON.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.init
   */
  fromData(data: Uint8Array | string): CodeArtifact {
    return decodeArtifact(readJSON(data), "$");
  },

  fingerprint,

  /**
   * Each function's review gaps by its entry, in the analysis's words: what `review_gaps`
   * recorded at the publish, and `return` when the prototype's return type is still the
   * decompiler's.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact.swift#CodeArtifact.reviewGapsByEntry
   */
  reviewGapsByEntry(artifact: CodeArtifact): Record<string, string[]> {
    const gaps: Record<string, string[]> = {};
    for (const fn of artifact.functions) {
      const words = [...fn.reviewGaps];
      if (hasPlaceholderReturn(fn.signature)) words.push("return");
      gaps[fn.entry.description.toLowerCase()] = words;
    }
    return gaps;
  },
};
