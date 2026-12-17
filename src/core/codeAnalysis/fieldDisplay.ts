import { int64OfDouble, isJSONNumber, JSONNumber } from "@/core/codeAnalysis/json";

/**
 * How a value is shown.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.Kind
 */
export type FieldDisplayKind = "number" | "enum" | "hex" | "text";

const KINDS: ReadonlySet<string> = new Set(["number", "enum", "hex", "text"]);

/**
 * How a review says a structure field's value is shown, as the owner checks and keeps it
 * (`ghidra_type`'s `display`): shown = raw × scale + offset, in `base`, followed by `unit`; a raw
 * value listed in `none` means no value.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay
 */
export interface FieldDisplay {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.kind */
  readonly kind: FieldDisplayKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.unit */
  readonly unit?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.scale */
  readonly scale: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.offset */
  readonly offset: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.signed */
  readonly signed: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.base */
  readonly base: number;
  /**
   * The raw values that mean no value, as 64-bit signed integers.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.none
   */
  readonly none: readonly bigint[];
}

const U64 = 1n << 64n;

/** A raw 64-bit pattern read as a signed integer, as `Int64(bitPattern:)` reads it. */
const signed64 = (raw: bigint): bigint => BigInt.asIntN(64, raw);

/**
 * The exact decimal digits of a finite, positive double, and the power of ten of the first:
 * `value = 0.d₁d₂… × 10^(point)`. A double is `m × 2^e`, so every one has a finite expansion.
 */
function exactDecimal(value: number): { digits: string; point: number } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const mantissa = biased === 0 ? fraction : fraction | (1n << 52n);
  const exponent = (biased === 0 ? 1 : biased) - 1075;
  if (exponent >= 0) {
    const digits = (mantissa << BigInt(exponent)).toString();
    return { digits, point: digits.length };
  }
  // m / 2^k = m × 5^k / 10^k.
  const digits = (mantissa * 5n ** BigInt(-exponent)).toString();
  return { digits, point: digits.length + exponent };
}

/**
 * `value` as C's `%g` prints it on Darwin: six significant digits, rounded from the double's
 * exact value with a tie going to the even digit (123456.5 → `123456`, 12345.25 → `12345.2`),
 * the exponent form for a very small or very large value, trailing zeros taken off — but for
 * those of an integer's tie rounded down, which Darwin keeps.
 */
function formatG(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value < 0 ? "-inf" : "inf";
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";
  const precision = 6;
  const { digits: all, point } = exactDecimal(Math.abs(value));
  const first = all.search(/[1-9]/u);
  const significant = all.slice(first);
  let exponent = point - first - 1;
  let kept = BigInt(significant.slice(0, precision).padEnd(precision, "0"));
  const rest = significant.slice(precision);
  const next = rest.charAt(0);
  const tie = next === "5" && !/[1-9]/u.test(rest.slice(1));
  const roundsUp = next > "5" || (next === "5" && (!tie || kept % 2n === 1n));
  if (roundsUp) kept += 1n;
  let mantissa = kept.toString();
  if (mantissa.length > precision) {
    mantissa = mantissa.slice(0, precision);
    exponent += 1;
  }
  const sign = value < 0 ? "-" : "";
  // Both forms have a point: the zeros after it go, and the point with them when nothing is left.
  const trim = (text: string) => text.replace(/\.?0*$/u, "");
  if (exponent < -4 || exponent >= precision) {
    const exponentSign = exponent < 0 ? "-" : "+";
    // Darwin's `printf` keeps the zeros of a tie it rounded down to the even digit while the
    // value is an integer below 1e15 (gdtoa's "small integer" path): 7824405 is `7.82440e+06`,
    // where 7824395, rounded up, is `7.8244e+06`, and 1234505e9 is `1.2345e+15`.
    const whole = `${mantissa.charAt(0)}.${mantissa.slice(1)}`;
    const digits = tie && !roundsUp && Math.abs(value) < 1e15 ? whole : trim(whole);
    return `${sign}${digits}e${exponentSign}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  const fixed =
    exponent >= 0
      ? `${mantissa.slice(0, exponent + 1)}.${mantissa.slice(exponent + 1)}`
      : `0.${"0".repeat(-exponent - 1)}${mantissa}`;
  return `${sign}${trim(fixed)}`;
}

/** A whole number in `radix`, upper case, its sign before the digits (`String(_:radix:)`). */
const integerText = (value: number, radix: number) => {
  const digits = BigInt(Math.abs(value)).toString(radix).toUpperCase();
  return value < 0 ? `-${digits}` : digits;
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay */
export const FieldDisplay = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.init */
  make(
    kind: FieldDisplayKind,
    options: {
      unit?: string | undefined;
      scale?: number;
      offset?: number;
      signed?: boolean;
      base?: number;
      none?: readonly bigint[];
    } = {}
  ): FieldDisplay {
    return {
      kind,
      unit: options.unit,
      scale: options.scale ?? 1,
      offset: options.offset ?? 0,
      signed: options.signed ?? false,
      base: options.base ?? 10,
      none: options.none ?? [],
    };
  },

  /**
   * From the review document's JSON; undefined for one that is not a display.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.init
   * A number read with `readJSON`'s exact numbers bridges as `NSNumber` does: a `none` of
   * 18446744073709551615 is −1, its 64-bit pattern.
   *
   * @upstream-differs a number is read only from a JSON number and `signed` only from a JSON
   * boolean, where Foundation's bridging would take either for the other; a plain number — JSON
   * read without exact numbers — bridges as the double it is
   */
  fromJSON(json: unknown): FieldDisplay | undefined {
    if (typeof json !== "object" || json === null || Array.isArray(json)) return undefined;
    const object = json as Record<string, unknown>;
    const kind = object.kind;
    if (typeof kind !== "string" || !KINDS.has(kind)) return undefined;
    // `doubleValue`, and `int64Value`: what `NSNumber` answers for the number.
    const number = (value: unknown) =>
      typeof value === "number" ? value : value instanceof JSONNumber ? value.double : undefined;
    const int64 = (value: number | JSONNumber) =>
      value instanceof JSONNumber ? value.int64 : int64OfDouble(value);
    const none = Array.isArray(object.none)
      ? object.none.every(isJSONNumber)
        ? object.none.map(int64)
        : []
      : [];
    const base = isJSONNumber(object.base) ? Number(int64(object.base)) : undefined;
    return FieldDisplay.make(kind as FieldDisplayKind, {
      unit: typeof object.unit === "string" ? object.unit : undefined,
      scale: number(object.scale) ?? 1,
      offset: number(object.offset) ?? 0,
      signed: typeof object.signed === "boolean" ? object.signed : false,
      base: base ?? 10,
      none,
    });
  },

  /**
   * The value `raw`, `width` bytes wide, as text; undefined when it means no value. `enum` and
   * `text` are left to the caller.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/FieldDisplay.swift#FieldDisplay.text
   */
  text(display: FieldDisplay, raw: bigint, width: number): string | undefined {
    const pattern = ((raw % U64) + U64) % U64;
    const bits = BigInt(Math.max(1, Math.min(width, 8)) * 8);
    let value = signed64(pattern);
    if (display.signed && bits < 64n && (pattern & (1n << (bits - 1n))) !== 0n) {
      value = signed64(pattern | ~((1n << bits) - 1n));
    }
    if (display.none.includes(value) || display.none.includes(signed64(pattern))) return undefined;
    let shown: string;
    if (display.kind === "hex") {
      shown = `0x${pattern
        .toString(16)
        .toUpperCase()
        .padStart(width * 2, "0")}`;
    } else {
      const scaled = Number(value) * display.scale + display.offset;
      if (display.base === 16 && scaled === Math.round(scaled)) {
        shown = `0x${integerText(scaled, 16)}`;
      } else if (scaled === Math.round(scaled) && Math.abs(scaled) < 1e15) {
        shown = integerText(scaled, 10);
      } else {
        shown = formatG(scaled);
      }
    }
    return display.unit === undefined ? shown : `${shown} ${display.unit}`;
  },
};
