/**
 * Foundation's string reading as the read model's ports need it: trimming by a character set,
 * splitting by `Character` with the empty pieces left out or kept, Swift's integer parsing,
 * Unicode's letters and numbers as `Character.isLetter` and `isNumber` say them, the order of
 * Swift's `<`, a `Double`'s `description`, and ICU's classes for the `NSRegularExpression`
 * patterns the ports carry over.
 *
 * @web-only what Swift's standard library and Foundation give every upstream file for free
 */

/**
 * `CharacterSet.whitespaces`: the space separators, the tab and U+200B — Foundation's set, which
 * has the zero-width space and, unlike JavaScript's `\s`, not U+FEFF.
 */
const EDGE_SPACE = /^[\t\p{Zs}\u200B]+|[\t\p{Zs}\u200B]+$/gu;

/** `trimmingCharacters(in: .whitespaces)`: the space separators and the tab, never a line break. */
export function trimWhitespaces(text: string): string {
  return text.replace(EDGE_SPACE, "");
}

/**
 * `CharacterSet.whitespacesAndNewlines`: `whitespaces` and U+000A…U+000D, U+0085, U+2028,
 * U+2029 — not U+FEFF, which JavaScript's `trim` takes off, and with U+0085, which it keeps.
 */
const EDGE_SPACE_AND_NEWLINES =
  /^[\t-\r\p{Zs}\u0085\u200B\u2028\u2029]+|[\t-\r\p{Zs}\u0085\u200B\u2028\u2029]+$/gu;

/** `trimmingCharacters(in: .whitespacesAndNewlines)`. */
export function trimWhitespacesAndNewlines(text: string): string {
  return text.replace(EDGE_SPACE_AND_NEWLINES, "");
}

/** `trimmingCharacters(in: CharacterSet(charactersIn: set))`. */
export function trimCharacters(text: string, set: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && set.includes(text.charAt(start))) start++;
  while (end > start && set.includes(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

/** Text in which every UTF-16 unit is a `Character` of its own: ASCII without a `\r\n`. */
const SINGLE_UNIT_CHARACTERS = /^[\0-\x7f]*$/u;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The `Character`s of `text` — its extended grapheme clusters, as `Array(text)` has them: `\r\n`
 * is one, and so is a letter with its combining marks.
 */
export function characters(text: string): string[] {
  if (SINGLE_UNIT_CHARACTERS.test(text) && !text.includes("\r\n")) return text.split("");
  return Array.from(graphemes.segment(text), (segment) => segment.segment);
}

/** `String(text.prefix(count))`: the first `count` `Character`s. */
export function prefixCharacters(text: string, count: number): string {
  if (text.length <= count) return text;
  return characters(text).slice(0, count).join("");
}

/**
 * `split(separator:omittingEmptySubsequences:)` with a one-`Character` separator: `text` cut where
 * a whole `Character` is the separator. A `\n` inside `\r\n` is no `\n` of its own, nor a `:`
 * with a combining mark on it a `:`, so neither cuts the text there.
 */
function splitCharacters(text: string, separator: string, omittingEmpty: boolean): string[] {
  let pieces: string[];
  if (separator === "\n") {
    // A line feed is a `Character` of its own except after a carriage return (UAX #29, GB3–GB5).
    pieces = text.split(/(?<!\r)\n/u);
  } else if (SINGLE_UNIT_CHARACTERS.test(text) && !text.includes("\r\n")) {
    pieces = text.split(separator);
  } else {
    pieces = [""];
    for (const character of characters(text)) {
      if (character === separator) pieces.push("");
      else pieces[pieces.length - 1] += character;
    }
  }
  return omittingEmpty ? pieces.filter((piece) => piece.length > 0) : pieces;
}

/** `split(separator:)`: the pieces between the separators, the empty ones left out. */
export function splitOmittingEmpty(text: string, separator: string): string[] {
  return splitCharacters(text, separator, true);
}

/** `split(separator:omittingEmptySubsequences: false)`: every piece, the empty ones kept. */
export function splitKeepingEmpty(text: string, separator: string): string[] {
  return splitCharacters(text, separator, false);
}

/**
 * `split(whereSeparator:)` with `Character.isWhitespace`, or with it and one of `also`: the words
 * of `text`. A `Character` is white space when its first scalar is (`\r\n`, or a space carrying a
 * combining mark), as Swift tests it.
 */
export function splitAtWhitespace(text: string, also = ""): string[] {
  // In ASCII, `\r\n` is white space and so is each of its halves: the units can be cut one by one.
  if (SINGLE_UNIT_CHARACTERS.test(text) && SINGLE_UNIT_CHARACTERS.test(also)) {
    const words: string[] = [];
    let start = 0;
    for (let at = 0; at <= text.length; at++) {
      const unit = text.charCodeAt(at);
      const cuts =
        at === text.length ||
        unit === 0x20 ||
        (unit >= 0x09 && unit <= 0x0d) ||
        also.includes(text.charAt(at));
      if (!cuts) continue;
      if (at > start) words.push(text.slice(start, at));
      start = at + 1;
    }
    return words;
  }
  const words: string[] = [""];
  for (const character of characters(text)) {
    if (isWhitespace(character) || also.includes(character)) words.push("");
    else words[words.length - 1] += character;
  }
  return words.filter((word) => word.length > 0);
}

/**
 * Swift's `Int(text, radix:)`: an optional sign, then digits of the radix and nothing else; a
 * value an `Int` cannot hold — here one a number does not hold exactly — is refused.
 */
export function swiftInt(text: string, radix = 10): number | undefined {
  const match = /^([+-]?)([0-9A-Za-z]+)$/u.exec(text);
  if (match === null) return undefined;
  const [, sign = "", digits = ""] = match;
  const allowed = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, radix);
  if (![...digits.toLowerCase()].every((digit) => allowed.includes(digit))) return undefined;
  const value = Number.parseInt(digits, radix);
  if (!Number.isSafeInteger(value)) return undefined;
  return sign === "-" ? -value : value;
}

/** `Character.isLetter`, of one `Character`: its first scalar is alphabetic. */
export function isLetter(character: string): boolean {
  return /^\p{Alphabetic}/u.test(character);
}

/**
 * `Character.isNumber`, of one `Character`: its first scalar has a numeric type — the numbers
 * Unicode's categories say, and the Han characters that are numerals (一, 万, 億, …).
 */
export function isNumber(character: string): boolean {
  return HAN_NUMERAL_OR_NUMBER.test(character);
}

/**
 * The scalars whose numeric type is not nil: `\p{N}` and the CJK ideographs Unicode gives a
 * numeric value (`kPrimaryNumeric`, `kAccountingNumeric`, `kOtherNumeric`), as Swift's
 * `Unicode.Scalar.Properties.numericType` lists them.
 */
const HAN_NUMERAL_OR_NUMBER =
  /^[\p{N}\u{3405}\u{3483}\u{382A}\u{3B4D}\u{4E00}\u{4E03}\u{4E07}\u{4E09}\u{4E24}\u{4E5D}\u{4E8C}\u{4E94}\u{4E96}\u{4EAC}\u{4EBF}-\u{4EC0}\u{4EDF}\u{4EE8}\u{4F0D}\u{4F70}\u{4FE9}\u{5006}\u{5104}\u{5146}\u{5169}\u{516B}\u{516D}\u{5341}\u{5343}-\u{5345}\u{534C}\u{53C1}-\u{53C4}\u{56DB}\u{58F1}\u{58F9}\u{5E7A}\u{5EFE}-\u{5EFF}\u{5F0C}-\u{5F0E}\u{5F10}\u{62D0}\u{62FE}\u{634C}\u{67D2}\u{6D1E}\u{6F06}\u{7396}\u{767E}\u{7695}\u{79ED}\u{8086}\u{842C}\u{8CAE}\u{8CB3}\u{8D30}\u{920E}\u{94A9}\u{9621}\u{9646}\u{964C}\u{9678}\u{96F6}\u{F96B}\u{F973}\u{F978}\u{F9B2}\u{F9D1}\u{F9D3}\u{F9FD}\u{12038}-\u{12039}\u{12079}\u{12226}\u{1222B}\u{1230B}\u{1230D}\u{12399}\u{20001}\u{20064}\u{200E2}\u{20121}\u{2092A}\u{20983}\u{2098C}\u{2099C}\u{20AEA}\u{20AFD}\u{20B19}\u{22390}\u{22998}\u{23B1B}\u{2626D}\u{2F890}]/u;

/** `Character.isWhitespace`, of one `Character`: its first scalar is Unicode white space. */
export function isWhitespace(character: string): boolean {
  return /^\p{White_Space}/u.test(character);
}

/** A letter, a number or `_`: a character of a C name as upstream's readers take one. */
export function isNameCharacter(character: string): boolean {
  return character === "_" || isLetter(character) || isNumber(character);
}

/**
 * The character at UTF-16 unit `at`, as `Unicode.Scalar(text.character(at:))` reads it:
 * undefined past either end and for half of a surrogate pair, which is no scalar.
 */
export function unitCharacter(text: string, at: number): string | undefined {
  if (at < 0 || at >= text.length) return undefined;
  const unit = text.charCodeAt(at);
  if (unit >= 0xd800 && unit <= 0xdfff) return undefined;
  return text.charAt(at);
}

/** Text NFC leaves as it is: nothing at or past U+0300, where the combining marks begin. */
const BELOW_COMBINING = /^[\0-\u02ff]*$/u;

/**
 * The order Swift's `<` puts two strings in: the Unicode scalars of their canonical (NFC) forms,
 * one by one. Two canonically equivalent strings — `é` and `e` with U+0301 — are equal, and a
 * scalar past U+FFFF sorts after U+FFxx, where UTF-16's units would put it before.
 */
export function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  const x = BELOW_COMBINING.test(a) ? a : a.normalize("NFC");
  const y = BELOW_COMBINING.test(b) ? b : b.normalize("NFC");
  const length = Math.min(x.length, y.length);
  for (let at = 0; at < length; at++) {
    let p = x.charCodeAt(at);
    let q = y.charCodeAt(at);
    if (p === q) continue;
    // Scalar order is unit order but for U+E000…U+FFFF against a surrogate: move the surrogates
    // above the rest, where the scalars they spell lie.
    if (p >= 0xd800 && q >= 0xd800) {
      p = p >= 0xe000 ? p - 0x800 : p + 0x2000;
      q = q >= 0xe000 ? q - 0x800 : q + 0x2000;
    }
    return p < q ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

/**
 * A `Double` as Swift's `description` writes it: the shortest digits that read back as the same
 * value, in decimal with at least one digit after the point (`4.0`, `0.0001`) while the magnitude
 * is from 1e-4 up to 2^53, and in exponent form beyond (`1e+16`, `2.5e-07`).
 */
export function swiftDoubleDescription(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value < 0 ? "-inf" : "inf";
  if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";
  const magnitude = Math.abs(value);
  if (magnitude < 1e-4 || magnitude > 2 ** 53) {
    const [mantissa = "", exponent = "+0"] = value.toExponential().split("e");
    const sign = exponent.startsWith("-") ? "-" : "+";
    return `${mantissa}e${sign}${exponent.replace(/^[+-]/u, "").padStart(2, "0")}`;
  }
  const text = String(value);
  return text.includes(".") ? text : `${text}.0`;
}

// MARK: - ICU's classes

/**
 * ICU's `\w`, the word characters its `\b` looks for: alphabetic, marks, decimal digits,
 * connector punctuation, ZWNJ and ZWJ. A `v`-flag class.
 */
const ICU_WORD = String.raw`[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\u200C\u200D]`;
/** What ICU's `\b` steps over: grapheme extenders and format characters. */
const ICU_IGNORED = String.raw`[\p{Grapheme_Extend}\p{Cf}]`;

/**
 * ICU's `\b`, for a pattern compiled with the `v` flag: a boundary between a word character and
 * anything else, never before a combining mark or a format character, and looking back past
 * them to the character they belong to — where JavaScript's `\b` knows ASCII words only.
 */
export const ICU_WORD_BOUNDARY = `(?!${ICU_IGNORED})(?:(?<=[${ICU_WORD}--${ICU_IGNORED}]${ICU_IGNORED}*)(?!${ICU_WORD})|(?<![${ICU_WORD}--${ICU_IGNORED}]${ICU_IGNORED}*)(?=${ICU_WORD}))`;

/** ICU's `\s`: Unicode white space, with U+0085 and without U+FEFF. */
export const ICU_SPACE = String.raw`\p{White_Space}`;

/** ICU's `.`: any character but a line terminator. */
export const ICU_ANY = String.raw`[^\n\v\f\r\u0085\u2028\u2029]`;

/** ICU's `$` outside multi-line mode: the end, or before a line terminator that ends the text. */
export const ICU_END = String.raw`(?=(?:\r\n|[\n\v\f\r\u0085\u2028\u2029])?$)`;

/** ICU's `^` in `anchorsMatchLines` mode: the start, or after a line terminator — `\r\n` one. */
export const ICU_LINE_START = String.raw`(?<=^|\r\n|[\n\v\f\u0085\u2028\u2029]|\r(?!\n))`;

/** ICU's `$` in `anchorsMatchLines` mode: the end, or before a line terminator — `\r\n` one. */
export const ICU_LINE_END = String.raw`(?:(?=$|\r|[\v\f\u0085\u2028\u2029])|(?<!\r)(?=\n))`;
