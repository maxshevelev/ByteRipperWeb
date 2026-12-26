import { type Encoded, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * How much of a part an answer left out.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.Size
 */
export interface LibraryEntryPartSize {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.Size.items */
  readonly items: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.Size.bytes */
  readonly bytes: number;
}

type Members = { [key: string]: unknown };

const isMembers = (value: unknown): value is Members =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The object a review's text holds; undefined for one that is no JSON object. */
const objectOf = (review: Uint8Array): Members | undefined => {
  try {
    const value = readJSON(review);
    return isMembers(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/** `value` as `JSONSerialization` writes it: `/` escaped, the keys sorted when asked. */
const written = (value: unknown, sortedKeys: boolean): string =>
  swiftJSONString(value as Encoded, { sortedKeys });

/** The bytes `JSONSerialization` writes `value` in. */
const bytes = (value: unknown): number => encodeUtf8(written(value, false)).length;

/** A string counts its lines, an array or an object its members; anything else is one. */
const count = (value: unknown): number => {
  if (typeof value === "string") return value === "" ? 0 : value.split("\n").length;
  if (Array.isArray(value)) return value.length;
  if (isMembers(value)) return Object.keys(value).length;
  return 1;
};

/**
 * The parts of a recorded function that outweigh the rest of its entry: its instructions and
 * what marks up its C. An entry's answer goes without them, so recording a function's C does not
 * put the entry past the answer bound of the tools that read it; they are read apart, a page at
 * a time.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts
 */
export const LibraryEntryParts = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.names */
  names: ["instructions", "c_spans", "c_fields"] as readonly string[],

  /**
   * What an entry's header leaves out besides `names`: the function's C and its call sites, and
   * the review's constants, locals and step comments. `library_registry` answers an entry with
   * its header — signature, plate, parameters — and these are read apart with `part`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.bodyNames
   */
  bodyNames: ["c", "c_sites", "constants", "locals", "comments"] as readonly string[],

  /**
   * Every part `part` reads.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.allNames
   */
  get allNames(): readonly string[] {
    return [...LibraryEntryParts.bodyNames, ...LibraryEntryParts.names];
  },

  /**
   * The parts that live in the review's `function`; the rest are the review's own keys.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.functionKeys
   */
  get functionKeys(): ReadonlySet<string> {
    return new Set([...LibraryEntryParts.names, "c", "c_sites"]);
  },

  /**
   * The review without the parts, and the size of each it had. A review that is not an object,
   * or has no `function`, comes back as it is.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.lighter
   */
  lighter(review: Uint8Array): {
    readonly review: Uint8Array;
    readonly parts: Record<string, LibraryEntryPartSize>;
  } {
    const object = objectOf(review);
    const held = object?.function;
    if (object === undefined || !isMembers(held)) return { review, parts: {} };
    const fn: Members = { ...held };
    const parts: Record<string, LibraryEntryPartSize> = {};
    for (const name of LibraryEntryParts.names) {
      const items = fn[name];
      if (!Array.isArray(items)) continue;
      parts[name] = { items: items.length, bytes: bytes(items) };
      delete fn[name];
    }
    if (Object.keys(parts).length === 0) return { review, parts: {} };
    return { review: encodeUtf8(written({ ...object, function: fn }, true)), parts };
  },

  /**
   * The review's header: `lighter`, and without `bodyNames` too, with the size of each part it
   * had. A string counts its lines as items, an array or an object its members.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.header
   */
  header(review: Uint8Array): {
    readonly review: Uint8Array;
    readonly parts: Record<string, LibraryEntryPartSize>;
  } {
    const { review: lighter, parts } = LibraryEntryParts.lighter(review);
    const read = objectOf(lighter);
    if (read === undefined) return { review, parts: {} };
    const object: Members = { ...read };
    const all: Record<string, LibraryEntryPartSize> = { ...parts };
    const held = object.function;
    const fn: Members | undefined = isMembers(held) ? { ...held } : undefined;
    const keys = LibraryEntryParts.functionKeys;
    for (const name of LibraryEntryParts.bodyNames) {
      let value: unknown;
      if (keys.has(name)) {
        value = fn?.[name];
        if (fn !== undefined) delete fn[name];
      } else {
        value = object[name];
        delete object[name];
      }
      if (value === undefined || value === null) continue;
      all[name] = { items: count(value), bytes: bytes(value) };
    }
    if (fn !== undefined) object.function = fn;
    if (Object.keys(all).length <= Object.keys(parts).length) return { review: lighter, parts };
    return { review: encodeUtf8(written(object, true)), parts: all };
  },

  /**
   * One part, as JSON text — an array, a string or an object as the review holds it; undefined
   * when the review has none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryParts.swift#LibraryEntryParts.part
   */
  part(name: string, review: Uint8Array): Uint8Array | undefined {
    if (!LibraryEntryParts.allNames.includes(name)) return undefined;
    const object = objectOf(review);
    if (object === undefined) return undefined;
    const fn = object.function;
    const value = LibraryEntryParts.functionKeys.has(name)
      ? isMembers(fn)
        ? fn[name]
        : undefined
      : object[name];
    if (value === undefined || value === null) return undefined;
    return encodeUtf8(written(value, true));
  },
};
