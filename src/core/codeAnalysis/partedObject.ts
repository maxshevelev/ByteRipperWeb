import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { type Encoded, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { storeCodec } from "@/core/codeAnalysis/storeCodec";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * How an object lies on disk (`ContentStore+Parts`): every object a gzip file, an artifact cut
 * along its JSON into a root and its parts. The cutting and the reading of a root; the store's
 * side of it is `ContentStore`'s.
 */

/** The most a stored object inflates to: past it the file is taken for damage. */
const INFLATED_LIMIT = 1 << 30;

/**
 * The most a part inflates to — one function's text, or one section of an artifact's (its
 * strings, its POST writes): past it the file is taken for damage. The largest part of a real
 * store is a few megabytes; this leaves a wide margin and still bounds what a part costs.
 *
 * @web-only upstream inflates a part with no bound but the whole's; here the inflating runs in
 * the shell's main process, which every window shares, so a part that would run it out of memory
 * is refused rather than taking every window down with it
 */
export const PART_INFLATED_LIMIT = 128 * 1024 * 1024;

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const whole = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

/** Bytes as UTF-8, or undefined when any sequence is malformed: `String(bytes:encoding: .utf8)`. */
function strictUtf8(bytes: Uint8Array): string | undefined {
  const text = decodeUtf8(bytes);
  const again = encodeUtf8(text);
  if (again.length !== bytes.length) return undefined;
  for (let index = 0; index < again.length; index++) {
    if (again[index] !== bytes[index]) return undefined;
  }
  return text;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * gzip files: raw DEFLATE, wrapped in a header and a trailer. `gzip -d` reads them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#Gzip
 * @upstream-differs DEFLATE and the CRC are the codec in force (`storeCodec.ts`): this
 * repository's own, or Node's in the shell, where upstream calls the platform's. The files are
 * gzip all the same, and each reads the other's
 */
export const Gzip = {
  header: Uint8Array.from([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff]),

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#Gzip.compress */
  compress(data: Uint8Array): Uint8Array {
    const deflated = storeCodec().deflateRaw(data);
    const file = new Uint8Array(10 + deflated.length + 8);
    file.set(Gzip.header, 0);
    file.set(deflated, 10);
    const trailer = new DataView(file.buffer, 10 + deflated.length, 8);
    trailer.setUint32(0, Gzip.crc32(data), true);
    trailer.setUint32(4, data.length >>> 0, true);
    return file;
  },

  /**
   * The bytes of a gzip file this store wrote; undefined for anything else, or for one that
   * inflates past `limit` bytes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#Gzip.decompress
   * @upstream-differs bounded: by a gigabyte for a whole object, by `PART_INFLATED_LIMIT` where
   * the caller reads a part
   */
  decompress(file: Uint8Array, limit: number = INFLATED_LIMIT): Uint8Array | undefined {
    if (file.length < 18) return undefined;
    for (let index = 0; index < Gzip.header.length; index++) {
      if (file[index] !== Gzip.header[index]) return undefined;
    }
    try {
      return storeCodec().inflateRaw(file.subarray(10, file.length - 8), limit);
    } catch {
      return undefined;
    }
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#Gzip.crc32 */
  crc32(data: Uint8Array): number {
    return storeCodec().crc32(data);
  },
};

/**
 * A piece of a root: text between the parts, or a part by its name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.Part
 */
export type PartedPart =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "object"; readonly hex: string };

/**
 * A piece of an artifact being cut: its text between parts, a large section, or a function.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.Segment
 */
export type PartedSegment =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "part"; readonly bytes: Uint8Array }
  | { readonly kind: "function"; readonly bytes: Uint8Array };

/**
 * One function of a root's index.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.IndexEntry
 */
export interface PartedIndexEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.IndexEntry.entry */
  readonly entry: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.IndexEntry.part */
  readonly part: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.IndexEntry.fields */
  readonly fields: Readonly<Record<string, unknown>>;
}

/** What a function holds beyond what the index repeats of it. */
const CODE = ["c", "c_spans", "c_sites", "c_fields", "c_unreachable", "instructions"];

/** What a root starts with. An artifact's own JSON cannot start so. */
const ROOT_PREFIX = ascii('{"byteripper_parted":1,"parts":[');

/**
 * A section smaller than this stays in the root: its own file would cost more than repeating it.
 */
const SMALLEST_SECTION = 1024;

/** The parsed JSON of `data`, or undefined: `try? JSONSerialization.jsonObject(with:)`. */
function parsed(data: Uint8Array | string): unknown {
  try {
    return readJSON(data);
  } catch {
    return undefined;
  }
}

/**
 * The file under a cut artifact's name, and the cutting.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject
 */
export const PartedObject = {
  /**
   * What a part's file holds; every object's file is gzip.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.inflated
   * @upstream-differs a part past `PART_INFLATED_LIMIT` is damage
   */
  inflated(file: Uint8Array, name: SHA256Digest): Uint8Array {
    const bytes = Gzip.decompress(file, PART_INFLATED_LIMIT);
    if (bytes === undefined) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: name.hex });
    }
    return bytes;
  },

  /**
   * One entry per function: the function without its code, the part that holds it, and its
   * fingerprint. Undefined when a function does not read as one, so that no reader takes a short
   * index for the whole list.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.index
   * @upstream-differs an entry is written as `JSONEncoder` writes plain values (`swiftJSONString`),
   * where `JSONSerialization` may spell a number with a fraction otherwise; a reader reads the same
   */
  index(segments: readonly PartedSegment[]): Uint8Array[] | undefined {
    const entries: Uint8Array[] = [];
    for (const segment of segments) {
      if (segment.kind !== "function") continue;
      const fn = parsed(segment.bytes);
      if (!isObject(fn) || typeof fn.entry !== "string") return undefined;
      const name = typeof fn.name === "string" ? fn.name : "";
      const fields: Record<string, unknown> = { ...fn };
      fields.part = SHA256Digest.of(segment.bytes).hex;
      fields.fingerprint = CodeArtifact.fingerprint(
        name,
        typeof fn.signature === "string" ? fn.signature : undefined,
        typeof fn.c === "string" ? fn.c : undefined
      );
      for (const key of CODE) delete fields[key];
      entries.push(encodeUtf8(swiftJSONString(fields as Encoded, { sortedKeys: true })));
    }
    return entries;
  },

  /**
   * A root's index: each function's entry, its part, and its own text. Undefined for a root with
   * no usable index.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.functions
   */
  functions(root: Uint8Array): PartedIndexEntry[] | undefined {
    const object = parsed(root);
    if (!isObject(object) || !Array.isArray(object.functions)) return undefined;
    const functions: PartedIndexEntry[] = [];
    for (const fn of object.functions) {
      if (!isObject(fn) || typeof fn.entry !== "string" || typeof fn.part !== "string") {
        return undefined;
      }
      functions.push({ entry: fn.entry, part: fn.part, fields: fn });
    }
    return functions;
  },

  /**
   * The entry as the function's text. Unmarked, it reads as a function cut down by
   * `CodeArtifact.decoding(_:function:)`; marked, it says its code has yet to come.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.IndexEntry.json
   */
  entryJSON(entry: PartedIndexEntry, marked: boolean): Uint8Array {
    const fields: Record<string, unknown> = { ...entry.fields };
    if (!marked) delete fields.fingerprint;
    delete fields.part;
    return encodeUtf8(swiftJSONString(fields as Encoded));
  },

  /**
   * `functions`, undefined for an artifact with no usable index, comes after `parts`, as a key a
   * reader of parts alone does not look at.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.encodedRoot
   */
  encodedRoot(
    parts: readonly PartedPart[],
    functions: readonly Uint8Array[] | undefined
  ): Uint8Array {
    const chunks: Uint8Array[] = [ROOT_PREFIX];
    parts.forEach((part, index) => {
      if (index > 0) chunks.push(ascii(","));
      if (part.kind === "literal") chunks.push(encodeUtf8(swiftJSONString(part.text)));
      else chunks.push(ascii(`{"sha256":"${part.hex}"}`));
    });
    chunks.push(ascii('],"functions":'));
    if (functions !== undefined) {
      chunks.push(ascii("["));
      functions.forEach((entry, index) => {
        if (index > 0) chunks.push(ascii(","));
        chunks.push(entry);
      });
      chunks.push(ascii("]"));
    } else {
      chunks.push(ascii("null"));
    }
    chunks.push(ascii("}"));
    return concat(chunks);
  },

  /**
   * The parts a root names; undefined for bytes that are not a root.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.root
   */
  root(data: Uint8Array): PartedPart[] | undefined {
    if (data.length < ROOT_PREFIX.length) return undefined;
    for (let index = 0; index < ROOT_PREFIX.length; index++) {
      if (data[index] !== ROOT_PREFIX[index]) return undefined;
    }
    const object = parsed(data);
    if (!isObject(object) || !Array.isArray(object.parts)) return undefined;
    const parts: PartedPart[] = [];
    for (const item of object.parts) {
      if (typeof item === "string") {
        parts.push({ kind: "literal", text: item });
      } else if (
        isObject(item) &&
        Object.values(item).every((value) => typeof value === "string") &&
        typeof item.sha256 === "string"
      ) {
        parts.push({ kind: "object", hex: item.sha256 });
      } else {
        return undefined;
      }
    }
    return parts;
  },

  /**
   * An artifact cut along its JSON; undefined for anything else, or when the cut would not put
   * back the same bytes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.segments
   */
  segments(data: Uint8Array): PartedSegment[] | undefined {
    const scanner = new Scanner(data);
    const spans = scanner.artifactSpans(SMALLEST_SECTION);
    if (spans === undefined) return undefined;
    const segments: PartedSegment[] = [];
    let cursor = 0;
    for (const [start, end] of spans) {
      if (start > cursor) {
        const text = strictUtf8(data.subarray(cursor, start));
        if (text === undefined) return undefined;
        segments.push({ kind: "literal", text });
      }
      const bytes = data.slice(start, end);
      segments.push(
        scanner.functionSpans.has(start) ? { kind: "function", bytes } : { kind: "part", bytes }
      );
      cursor = end;
    }
    if (cursor < data.length) {
      const text = strictUtf8(data.subarray(cursor));
      if (text === undefined) return undefined;
      segments.push({ kind: "literal", text });
    }
    const whole = concat(
      segments.map((segment) =>
        segment.kind === "literal" ? encodeUtf8(segment.text) : segment.bytes
      )
    );
    if (whole.length !== data.length) return undefined;
    for (let index = 0; index < whole.length; index++) {
      if (whole[index] !== data[index]) return undefined;
    }
    return segments;
  },
};

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/**
 * Walks JSON by its structure alone, without building it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#PartedObject.Scanner
 */
class Scanner {
  private readonly bytes: Uint8Array;
  private at = 0;
  /** Where the spans `artifactSpans` found for functions start. */
  readonly functionSpans = new Set<number>();

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  private static isSpace(byte: number | undefined): boolean {
    return byte === 0x20 || byte === 0x0a || byte === 0x09 || byte === 0x0d;
  }

  private skipSpace(): void {
    while (this.at < this.bytes.length && Scanner.isSpace(this.bytes[this.at])) this.at += 1;
  }

  private skipString(): boolean {
    if (this.at >= this.bytes.length || this.bytes[this.at] !== QUOTE) return false;
    this.at += 1;
    while (this.at < this.bytes.length) {
      const byte = this.bytes[this.at];
      if (byte === BACKSLASH) this.at += 2;
      else if (byte === QUOTE) {
        this.at += 1;
        return true;
      } else this.at += 1;
    }
    return false;
  }

  private skipValue(): boolean {
    this.skipSpace();
    if (this.at >= this.bytes.length) return false;
    const first = this.bytes[this.at];
    if (first === QUOTE) return this.skipString();
    if (first === 0x7b || first === 0x5b) {
      let depth = 0;
      while (this.at < this.bytes.length) {
        const byte = this.bytes[this.at];
        if (byte === QUOTE) {
          if (!this.skipString()) return false;
          continue;
        }
        if (byte === 0x7b || byte === 0x5b) depth += 1;
        else if (byte === 0x7d || byte === 0x5d) {
          depth -= 1;
          if (depth === 0) {
            this.at += 1;
            return true;
          }
        }
        this.at += 1;
      }
      return false;
    }
    while (this.at < this.bytes.length) {
      const byte = this.bytes[this.at];
      if (Scanner.isSpace(byte) || byte === 0x2c || byte === 0x7d || byte === 0x5d) break;
      this.at += 1;
    }
    return true;
  }

  /**
   * Where each function and each large section lies, as `[start, end)`; undefined unless this is
   * an object holding `script_version` and a `functions` list.
   */
  artifactSpans(smallestSection: number): [number, number][] | undefined {
    const bytes = this.bytes;
    this.skipSpace();
    if (this.at >= bytes.length || bytes[this.at] !== 0x7b) return undefined;
    this.at += 1;
    const spans: [number, number][] = [];
    let isArtifact = false;
    let hasFunctions = false;
    for (;;) {
      this.skipSpace();
      if (this.at >= bytes.length) return undefined;
      if (bytes[this.at] === 0x7d) break;
      if (bytes[this.at] === 0x2c) {
        this.at += 1;
        continue;
      }
      const keyStart = this.at;
      if (!this.skipString()) return undefined;
      const key = decodeUtf8(bytes.subarray(keyStart + 1, this.at - 1));
      this.skipSpace();
      if (this.at >= bytes.length || bytes[this.at] !== 0x3a) return undefined;
      this.at += 1;
      this.skipSpace();
      if (key === "script_version") isArtifact = true;
      if (key === "functions") {
        if (this.at >= bytes.length || bytes[this.at] !== 0x5b) return undefined;
        hasFunctions = true;
        this.at += 1;
        for (;;) {
          this.skipSpace();
          if (this.at >= bytes.length) return undefined;
          if (bytes[this.at] === 0x5d) {
            this.at += 1;
            break;
          }
          if (bytes[this.at] === 0x2c) {
            this.at += 1;
            continue;
          }
          const start = this.at;
          if (!this.skipValue()) return undefined;
          spans.push([start, this.at]);
          this.functionSpans.add(start);
        }
      } else {
        const start = this.at;
        if (!this.skipValue()) return undefined;
        if (this.at - start >= smallestSection) spans.push([start, this.at]);
      }
    }
    return isArtifact && hasFunctions ? spans : undefined;
  }
}
