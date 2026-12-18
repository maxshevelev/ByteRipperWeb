/**
 * Reading and writing JSON the way Swift's `JSONDecoder` and `JSONEncoder` read and write a
 * `Codable` type, for the code-analysis read model.
 *
 * A served store's bodies are untrusted input: a decoder here takes the parsed value as
 * `unknown`, reads the keys upstream's `CodingKeys` name, and refuses what upstream refuses — a
 * required key missing or `null`, a value of the wrong kind, an integer with a fraction — with
 * the path to the value. A member the type does not name is ignored, as Swift ignores it. An
 * optional key that is `null` reads as absent, as `decodeIfPresent` reads it.
 *
 * @web-only Swift synthesises its decoders and encoders; TypeScript writes each one out
 */

/** A value a decoder refuses, with where in the document it lies. */
export class DecodingError extends Error {
  readonly path: string;

  constructor(message: string, path: string) {
    super(`${path}: ${message}`);
    this.path = path;
    this.name = "DecodingError";
  }
}

/** Reads one value found at `path`; throws a `DecodingError` for one it refuses. */
export type Read<T> = (value: unknown, path: string) => T;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An object's members, read by key: Swift's keyed container. */
export class Keyed {
  readonly object: Record<string, unknown>;
  readonly path: string;

  private constructor(object: Record<string, unknown>, path: string) {
    this.object = object;
    this.path = path;
  }

  /** The object `value` is; refuses anything else. */
  static of(value: unknown, path: string): Keyed {
    if (!isObject(value)) throw new DecodingError("expected an object", path);
    return new Keyed(value, path);
  }

  /** The path of the member `key`. */
  at(key: string): string {
    return `${this.path}.${key}`;
  }

  /** Whether the member is there and not `null`: what `decodeIfPresent` reads. */
  contains(key: string): boolean {
    const value = Object.hasOwn(this.object, key) ? this.object[key] : undefined;
    return value !== undefined && value !== null;
  }

  /** The member `key`, which must be there and not `null`. */
  decode<T>(key: string, read: Read<T>): T {
    if (!this.contains(key)) throw new DecodingError("required and missing", this.at(key));
    return read(this.object[key], this.at(key));
  }

  /** The member `key`; undefined when it is missing or `null`. */
  decodeIfPresent<T>(key: string, read: Read<T>): T | undefined {
    return this.contains(key) ? read(this.object[key], this.at(key)) : undefined;
  }
}

/** A string. */
export const readString: Read<string> = (value, path) => {
  if (typeof value !== "string") throw new DecodingError("expected a string", path);
  return value;
};

/** An integer, within what a number keeps exactly (Swift's `Int`, for the counts these hold). */
export const readInt: Read<number> = (value, path) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new DecodingError("expected an integer", path);
  }
  return value;
};

/** A Boolean. */
export const readBool: Read<boolean> = (value, path) => {
  if (typeof value !== "boolean") throw new DecodingError("expected a Boolean", path);
  return value;
};

/** An array, each element read by `read`. */
export const readArray =
  <T>(read: Read<T>): Read<T[]> =>
  (value, path) => {
    if (!Array.isArray(value)) throw new DecodingError("expected an array", path);
    return value.map((element, index) => read(element, `${path}[${index}]`));
  };

/**
 * An object read as a dictionary, each value read by `read`. Built with `Object.fromEntries`, so
 * a key such as `__proto__` is a key and nothing else.
 */
export const readDictionary =
  <T>(read: Read<T>): Read<Record<string, T>> =>
  (value, path) => {
    if (!isObject(value)) throw new DecodingError("expected an object", path);
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [key, read(member, `${path}.${key}`)])
    );
  };

/** One of `values`: a Swift enum's raw value. */
export const readRaw =
  <T extends string>(values: readonly T[]): Read<T> =>
  (value, path) => {
    const text = readString(value, path);
    if (!(values as readonly string[]).includes(text)) {
      throw new DecodingError(`${text} is not one of ${values.join(", ")}`, path);
    }
    return text as T;
  };

/** A JSON array read element by element: Swift's unkeyed container. */
export class Unkeyed {
  private index = 0;
  private readonly array: readonly unknown[];
  readonly path: string;

  private constructor(array: readonly unknown[], path: string) {
    this.array = array;
    this.path = path;
  }

  /** The array `value` is; refuses anything else. */
  static of(value: unknown, path: string): Unkeyed {
    if (!Array.isArray(value)) throw new DecodingError("expected an array", path);
    return new Unkeyed(value, path);
  }

  /** Whether every element has been read. */
  get isAtEnd(): boolean {
    return this.index >= this.array.length;
  }

  /** The next element, which must be there and not `null`. */
  decode<T>(read: Read<T>): T {
    const path = `${this.path}[${this.index}]`;
    if (this.isAtEnd) throw new DecodingError("unkeyed container is at its end", path);
    const value = this.array[this.index];
    this.index += 1;
    if (value === null || value === undefined) throw new DecodingError("expected a value", path);
    return read(value, path);
  }

  /** The next element; undefined, and read past, when it is `null`. */
  decodeIfPresent<T>(read: Read<T>): T | undefined {
    const path = `${this.path}[${this.index}]`;
    if (this.isAtEnd) throw new DecodingError("unkeyed container is at its end", path);
    const value = this.array[this.index];
    this.index += 1;
    return value === null || value === undefined ? undefined : read(value, path);
  }
}

// MARK: - Reading a document

/**
 * A number as `JSONSerialization` hands it over: an `NSNumber` that remembers how the JSON spelt
 * it. What the reader returns for every number when asked for exact numbers, so a reader that
 * bridges to an integer gets the integer the text holds rather than the nearest double.
 *
 * Foundation keeps a whole number from -2^63 to 2^64 − 1 as a 64-bit integer (past 2^63 − 1 an
 * unsigned one, whose `intValue` is its bit pattern: 18446744073709551615 is −1), a longer one as
 * an `NSDecimalNumber`, and anything with a fraction or an exponent as a double — a decimal
 * again past 17 digits.
 *
 * @web-only `JSON.parse` keeps no difference between `4` and `4.0`, nor 2^53 + 1
 */
export class JSONNumber {
  /** The number's text in the document. */
  readonly source: string;
  /** `doubleValue`. */
  readonly double: number;
  /** Whether `objCType` is a double's (`d`): the text had a fraction or an exponent, or no integer type holds it. */
  readonly isFloatingPoint: boolean;
  /**
   * `int64Value` (and `intValue`): the integer, wrapped to 64 bits; a double's truncated toward
   * zero and held to the 64-bit range.
   *
   * @upstream-differs a decimal with a fraction (past 17 digits) is truncated and wrapped, where
   * `NSDecimalNumber`'s own conversion answers some of them with 0
   */
  readonly int64: bigint;

  constructor(source: string) {
    this.source = source;
    this.double = Number(source);
    const integer = /^-?\d+$/u.test(source);
    const digits = source.replace(/[eE].*$/u, "").replace(/[-.]/gu, "").length;
    if (integer) {
      const exact = BigInt(source);
      this.isFloatingPoint = exact < -(1n << 63n) || exact >= 1n << 64n;
      this.int64 = BigInt.asIntN(64, exact);
    } else if (digits > 17) {
      this.isFloatingPoint = true;
      this.int64 = BigInt.asIntN(64, truncatedDecimal(source));
    } else {
      this.isFloatingPoint = true;
      this.int64 = int64OfDouble(this.double);
    }
  }
}

/**
 * A double's `int64Value`: truncated toward zero into the 64-bit signed range, as C converts it on
 * arm64.
 */
export function int64OfDouble(value: number): bigint {
  if (Number.isNaN(value)) return 0n;
  if (value >= 2 ** 63) return (1n << 63n) - 1n;
  if (value <= -(2 ** 63)) return -(1n << 63n);
  return BigInt(Math.trunc(value));
}

/** The integer part of a JSON number's text, exactly. */
function truncatedDecimal(source: string): bigint {
  const [, sign = "", whole = "", fraction = "", exponent = "0"] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/u.exec(source) ?? [];
  const shift = Number(exponent) - fraction.length;
  let digits = whole + fraction;
  if (shift >= 0) digits += "0".repeat(Math.min(shift, 400));
  else digits = digits.slice(0, Math.max(0, digits.length + shift));
  const value = BigInt(digits === "" ? "0" : digits);
  return sign === "-" ? -value : value;
}

/** A number `value` holds, whether a plain one or a `JSONNumber`. */
export const isJSONNumber = (value: unknown): value is number | JSONNumber =>
  typeof value === "number" || value instanceof JSONNumber;

/** An unpaired surrogate: what an escape like `\ud800` spells and no Swift string holds. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** Text that may hold a surrogate escape or a number past a double's range: worth walking. */
const SUSPECT = /\\u[dD][89a-fA-F]|[eE][+-]?\d{3}|\d{309}/u;

/**
 * The text of a JSON document as Foundation reads one: UTF-8 with or without its byte-order mark,
 * or UTF-16 (either order, with or without a mark), or UTF-32 without one — told apart by the
 * zero bytes of the first characters. Bytes that are not text in the encoding are refused, where
 * a lenient decoder would put U+FFFD in.
 */
export function jsonText(data: Uint8Array | string): string {
  if (typeof data === "string") return data.startsWith("\uFEFF") ? data.slice(1) : data;
  const [b0 = -1, b1 = -1, b2 = -1, b3 = -1] = data;
  let text: string | undefined;
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) text = strictUtf8(data, 3);
  else if (b0 === 0xfe && b1 === 0xff) text = strictUtf16(data, 2, false);
  else if (b0 === 0xff && b1 === 0xfe) text = strictUtf16(data, 2, true);
  else if (data.length >= 4 && b0 === 0 && b1 === 0 && b2 === 0) text = strictUtf32(data, false);
  else if (data.length >= 4 && b1 === 0 && b2 === 0 && b3 === 0) text = strictUtf32(data, true);
  else if (data.length >= 2 && b0 === 0) text = strictUtf16(data, 0, false);
  else if (data.length >= 2 && b1 === 0) text = strictUtf16(data, 0, true);
  else text = strictUtf8(data, 0);
  if (text === undefined) throw new DecodingError("the data is not valid text", "$");
  return text;
}

/** UTF-8 from `start`, or undefined at the first malformed sequence. */
function strictUtf8(bytes: Uint8Array, start: number): string | undefined {
  const units: number[] = [];
  const chunks: string[] = [];
  let index = start;
  while (index < bytes.length) {
    const lead = bytes[index] ?? 0;
    if (lead < 0x80) {
      units.push(lead);
      index += 1;
    } else {
      const width =
        lead >= 0xc2 && lead < 0xe0
          ? 2
          : lead >= 0xe0 && lead < 0xf0
            ? 3
            : lead >= 0xf0 && lead < 0xf5
              ? 4
              : 0;
      if (width === 0 || index + width > bytes.length) return undefined;
      let code = width === 2 ? lead & 0x1f : width === 3 ? lead & 0x0f : lead & 0x07;
      for (let next = 1; next < width; next++) {
        const byte = bytes[index + next] ?? 0;
        if ((byte & 0xc0) !== 0x80) return undefined;
        code = (code << 6) | (byte & 0x3f);
      }
      const minimum = width === 2 ? 0x80 : width === 3 ? 0x800 : 0x10000;
      if (code < minimum || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
      if (code >= 0x10000)
        units.push(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff));
      else units.push(code);
      index += width;
    }
    if (units.length >= 8192) chunks.push(String.fromCharCode(...units.splice(0)));
  }
  chunks.push(String.fromCharCode(...units));
  return chunks.join("");
}

/** UTF-16 from `start`, or undefined for an odd length or an unpaired surrogate. */
function strictUtf16(bytes: Uint8Array, start: number, little: boolean): string | undefined {
  if ((bytes.length - start) % 2 !== 0) return undefined;
  const units: number[] = [];
  const chunks: string[] = [];
  for (let at = start; at < bytes.length; at += 2) {
    const a = bytes[at] ?? 0;
    const b = bytes[at + 1] ?? 0;
    units.push(little ? a | (b << 8) : (a << 8) | b);
    if (units.length >= 8192) chunks.push(String.fromCharCode(...units.splice(0)));
  }
  chunks.push(String.fromCharCode(...units));
  const text = chunks.join("");
  return LONE_SURROGATE.test(text) ? undefined : text;
}

/** UTF-32, or undefined for a length or a value that is no scalar. */
function strictUtf32(bytes: Uint8Array, little: boolean): string | undefined {
  if (bytes.length % 4 !== 0) return undefined;
  const chunks: string[] = [];
  for (let at = 0; at < bytes.length; at += 4) {
    const [a = 0, b = 0, c = 0, d = 0] = bytes.subarray(at, at + 4);
    const code = little
      ? a | (b << 8) | (c << 16) | (d << 24)
      : (a << 24) | (b << 16) | (c << 8) | d;
    if (code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
    chunks.push(String.fromCodePoint(code));
  }
  return chunks.join("");
}

/**
 * The one JSON value a document holds, read as Foundation's `JSONDecoder` and `JSONSerialization`
 * read it: the text as `jsonText` finds it, and refused where they refuse it — an escape that
 * spells half of a surrogate pair (`"\ud800"`), a number past a double's range (`1e400`). With
 * `exactNumbers`, every number is a `JSONNumber`, which keeps its text.
 *
 * @upstream-differs a key written twice keeps its last value, where Foundation keeps the first;
 * nesting deeper than 512 is read, where Foundation refuses it; a control character written raw
 * in a string is refused, as `JSONSerialization` refuses it and `JSONDecoder` does not
 */
export function readJSON(
  data: Uint8Array | string,
  options: { exactNumbers?: boolean } = {}
): unknown {
  const text = jsonText(data);
  const exact = options.exactNumbers === true;
  const check = exact || SUSPECT.test(text);
  const reviver = (key: string, value: unknown, context?: { source?: string }): unknown => {
    if (LONE_SURROGATE.test(key)) throw new DecodingError("a key holds an unpaired surrogate", "$");
    if (typeof value === "string" && LONE_SURROGATE.test(value)) {
      throw new DecodingError("a string holds an unpaired surrogate", "$");
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new DecodingError("a number past a double's range", "$");
      if (exact && context?.source !== undefined) return new JSONNumber(context.source);
    }
    return value;
  };
  try {
    return (check ? JSON.parse(text, reviver) : JSON.parse(text)) as unknown;
  } catch (error) {
    if (error instanceof DecodingError) throw error;
    throw new DecodingError(error instanceof Error ? error.message : "not JSON", "$");
  }
}

/** The parsed JSON of `text`; refuses text that is not one JSON value, as `readJSON` refuses it. */
export function parseJSON(text: string): unknown {
  return readJSON(text);
}

/** What an encoder writes: plain JSON values, a member left `undefined` being left out. */
export type Encoded =
  | null
  | boolean
  | number
  | string
  | readonly Encoded[]
  | { readonly [key: string]: Encoded | undefined };

/**
 * `value` as `JSONEncoder` writes it: compact, `/` escaped as `\/` (Foundation's default, which
 * the goldens hold), the members in the order the encoder put them or, with `sortedKeys`, in
 * the order of their UTF-16 code units — `outputFormatting = [.sortedKeys]`. With `pretty`,
 * `.prettyPrinted` as swift-foundation's writer lays it out: two spaces a level, `"key" : value`,
 * and an empty array or object opened and closed on lines of their own (`[\n\n]`).
 */
export function swiftJSONString(
  value: Encoded,
  options: { sortedKeys?: boolean; pretty?: boolean } = {}
): string {
  const out: string[] = [];
  const pretty = options.pretty === true;
  const indent = (depth: number): void => {
    if (pretty) out.push("  ".repeat(depth));
  };
  const write = (item: Encoded, depth: number): void => {
    if (item === null) out.push("null");
    else if (typeof item === "string") out.push(JSON.stringify(item).replaceAll("/", "\\/"));
    else if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new Error("a number JSON cannot hold");
      out.push(String(item));
    } else if (typeof item === "boolean") out.push(item ? "true" : "false");
    else if (Array.isArray(item)) {
      out.push(pretty ? "[\n" : "[");
      item.forEach((element: Encoded, index: number) => {
        if (index > 0) out.push(pretty ? ",\n" : ",");
        indent(depth + 1);
        write(element, depth + 1);
      });
      if (pretty) out.push("\n");
      indent(depth);
      out.push("]");
    } else {
      const members = Object.entries(item as { [key: string]: Encoded | undefined }).filter(
        (entry): entry is [string, Encoded] => entry[1] !== undefined
      );
      if (options.sortedKeys) members.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      out.push(pretty ? "{\n" : "{");
      members.forEach(([key, member], index) => {
        if (index > 0) out.push(pretty ? ",\n" : ",");
        indent(depth + 1);
        out.push(JSON.stringify(key).replaceAll("/", "\\/"), pretty ? " : " : ":");
        write(member, depth + 1);
      });
      if (pretty) out.push("\n");
      indent(depth);
      out.push("}");
    }
  };
  write(value, 0);
  return out.join("");
}
