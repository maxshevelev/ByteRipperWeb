/**
 * An ICU regular expression (`NSRegularExpression`, case-insensitive) as JavaScript reads it: what
 * a review searches C for is written for upstream's ICU, and a pattern that meant something else
 * here would find nothing, which an agent reads as nothing left to name in the module.
 *
 * What translates exactly is translated, into a `v`-mode expression (`ICU_PATTERN_FLAGS`): ICU's
 * `\w`, `\d`, `\s`, `\b` and `.` are Unicode's and its `$` stops short of a line's terminator,
 * where JavaScript's are ASCII's or its own; `\h`, `\v`, `\R`, `\Q…\E`, `\x{…}`, `\x` with one
 * digit, `\0ooo`, `\cX`, `\U…`, `\p{…}` that JavaScript names, a back reference followed by digits,
 * a comment, and `(?i)` (the search ignores case already). What ICU refuses is refused as not a
 * regular expression, as upstream refuses it; what ICU takes and JavaScript cannot say is refused
 * by name.
 *
 * Checked against ICU itself: `icuPattern.test.ts` and its fixture, written by `NSRegularExpression`.
 * Two differences are not of syntax and stay: Unicode's tables are the engine's own version, and a
 * case-insensitive match folds case simply here, fully in ICU (`ß` and `ss`).
 *
 * @upstream-differs JavaScript's regular expressions, where upstream's are ICU's
 * (`NSRegularExpression`): the platform has no ICU engine
 */

/** The flags a translated pattern is compiled with. */
export const ICU_PATTERN_FLAGS = "iv";

/** A pattern translated, or why not. */
export type ICUPattern =
  | { readonly kind: "translated"; readonly source: string }
  /** ICU refuses it too. */
  | { readonly kind: "invalid" }
  /** ICU takes it; JavaScript cannot say it. `what` names the construct. */
  | { readonly kind: "unsupported"; readonly what: string };

/** ICU's word characters. */
const WORD = "\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\u{200C}\\u{200D}";
/** ICU's line terminators, which `.` does not match and `$` stops before. */
const TERMINATORS = "\\n-\\r\\u{85}\\u{2028}\\u{2029}";

/** What a class escape stands for, standing alone and inside a set. */
const CLASSES: Readonly<Record<string, string>> = {
  d: "\\p{Nd}",
  D: "\\P{Nd}",
  w: `[${WORD}]`,
  W: `[^${WORD}]`,
  s: "\\p{White_Space}",
  S: "\\P{White_Space}",
  h: "[\\t\\p{Zs}]",
  H: "[^\\t\\p{Zs}]",
  v: `[${TERMINATORS}]`,
  V: `[^${TERMINATORS}]`,
};

/** Single characters an escape names. */
const CHARACTERS: Readonly<Record<string, number>> = {
  a: 0x07,
  e: 0x1b,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
};

const END = `(?=(?:\\r\\n|[${TERMINATORS}])?$)`;
const BOUNDARY = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;
const NOT_BOUNDARY = `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`;

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isHex = (c: string | undefined) => c !== undefined && /^[0-9A-Fa-f]$/.test(c);
const isLetter = (c: string | undefined) => c !== undefined && /^[A-Za-z]$/.test(c);

/** A character as a `v`-mode expression writes it, in a set or out of one. */
function literal(code: number): string {
  const c = String.fromCodePoint(code);
  return /^[A-Za-z0-9]$/.test(c) ? c : `\\u{${code.toString(16).toUpperCase()}}`;
}

class Refused {
  readonly result: ICUPattern;
  constructor(result: ICUPattern) {
    this.result = result;
  }
}
const invalid = (): Refused => new Refused({ kind: "invalid" });
const unsupported = (what: string): Refused => new Refused({ kind: "unsupported", what });

/** How many capturing groups `cs` opens: what a back reference may name. */
function groupCount(cs: readonly string[]): number {
  let count = 0;
  let inSet = false;
  for (let at = 0; at < cs.length; at++) {
    const c = cs[at];
    if (c === "\\") {
      at += 1;
      continue;
    }
    if (inSet) {
      if (c === "]") inSet = false;
      continue;
    }
    if (c === "[") {
      inSet = true;
      if (cs[at + 1] === "^") at += 1;
      if (cs[at + 1] === "]") at += 1;
      continue;
    }
    if (c !== "(") continue;
    if (cs[at + 1] !== "?") count += 1;
    else if (cs[at + 2] === "<" && isLetter(cs[at + 3])) count += 1;
  }
  return count;
}

/** Translates `pattern`, one alternative of a `code_query` pattern. */
export function translateICUPattern(pattern: string): ICUPattern {
  const cs = Array.from(pattern);
  const groups = groupCount(cs);
  let at = 0;
  let out = "";
  // What each open group is, for a lookbehind's bound.
  const open: ("group" | "behind")[] = [];
  const behind = () => open.includes("behind");

  /** A hex number of `count` digits at `at`, or as many as there are up to `count`. */
  const hex = (from: number, count: number, exact: boolean): { value: number; next: number } => {
    let next = from;
    while (next - from < count && isHex(cs[next])) next += 1;
    if (next === from || (exact && next - from !== count)) throw invalid();
    return { value: Number.parseInt(cs.slice(from, next).join(""), 16), next };
  };
  const codePoint = (value: number): number => {
    if (value > 0x10ffff) throw invalid();
    return value;
  };

  /**
   * The escape at `at` (its backslash): a character's code, a class's expression, or for one out
   * of a set an assertion's expression. `inSet` says which.
   */
  const escaped = (
    inSet: boolean
  ):
    | { readonly code: number }
    | { readonly expression: string }
    | { readonly quoted: number[] } => {
    const c = cs[at + 1];
    if (c === undefined) throw invalid();
    at += 2;
    if (c in CLASSES) return { expression: CLASSES[c] as string };
    if (c in CHARACTERS) return { code: CHARACTERS[c] as number };
    switch (c) {
      case "c": {
        const letter = cs[at];
        if (!isLetter(letter)) throw unsupported(`\`\\c\` before anything but a letter`);
        at += 1;
        return { code: (letter as string).charCodeAt(0) & 0x1f };
      }
      case "x": {
        if (cs[at] === "{") {
          const read = hex(at + 1, 8, false);
          if (cs[read.next] !== "}") throw invalid();
          at = read.next + 1;
          return { code: codePoint(read.value) };
        }
        const read = hex(at, 2, false);
        at = read.next;
        return { code: read.value };
      }
      case "u": {
        const read = hex(at, 4, true);
        at = read.next;
        return { code: read.value };
      }
      case "U": {
        const read = hex(at, 8, true);
        at = read.next;
        return { code: codePoint(read.value) };
      }
      case "0": {
        let next = at;
        while (next - at < 3 && cs[next] !== undefined && /^[0-7]$/.test(cs[next] as string))
          next += 1;
        if (next === at) throw invalid();
        const value = Number.parseInt(cs.slice(at, next).join(""), 8);
        if (value > 0o377) throw invalid();
        at = next;
        return { code: value };
      }
      case "p":
      case "P": {
        if (cs[at] !== "{") throw invalid();
        const close = cs.indexOf("}", at);
        if (close < 0) throw invalid();
        const name = cs.slice(at + 1, close).join("");
        at = close + 1;
        const written = `\\${c}{${name}}`;
        try {
          new RegExp(written, ICU_PATTERN_FLAGS);
        } catch {
          throw unsupported(`the property \`${written}\``);
        }
        return { expression: written };
      }
      case "Q": {
        const quoted: number[] = [];
        while (at < cs.length && !(cs[at] === "\\" && cs[at + 1] === "E")) {
          quoted.push((cs[at] as string).codePointAt(0) as number);
          at += 1;
        }
        if (at < cs.length) at += 2;
        return { quoted };
      }
    }
    if (!inSet) {
      switch (c) {
        case "A":
        case "G":
          return { expression: "^" };
        case "z":
          return { expression: "$" };
        case "Z":
          return { expression: END };
        case "b":
          return { expression: BOUNDARY };
        case "B":
          return { expression: NOT_BOUNDARY };
        case "R":
          return { expression: `(?:\\r\\n|[${TERMINATORS}])` };
        case "k": {
          if (cs[at] !== "<") throw invalid();
          const close = cs.indexOf(">", at);
          if (close < 0) throw invalid();
          if (behind()) throw invalid();
          const name = cs.slice(at + 1, close).join("");
          at = close + 1;
          return { expression: `\\k<${name}>` };
        }
      }
      if (isDigit(c)) {
        // A back reference takes the digits that name a group; the rest are digits to match.
        let value = Number(c);
        if (value > groups || behind()) throw invalid();
        while (isDigit(cs[at]) && value * 10 + Number(cs[at]) <= groups) {
          value = value * 10 + Number(cs[at]);
          at += 1;
        }
        return { expression: `(?:\\${value})` };
      }
    }
    if (c === "N") throw unsupported("a character by its name, `\\N{…}`");
    if (c === "X") throw unsupported("`\\X`, a grapheme cluster");
    if (/^[A-Za-z0-9]$/.test(c)) throw unsupported(`the escape \`\\${c}\``);
    return { code: c.codePointAt(0) as number };
  };

  /** The set at `at` (its `[`). */
  const set = (): string => {
    at += 1;
    let negated = false;
    if (cs[at] === "^") {
      negated = true;
      at += 1;
    }
    if (cs[at] === "-" && cs[at + 1] === "-") throw invalid();
    const items: string[] = [];
    let first = true;
    for (;;) {
      const c = cs[at];
      if (c === undefined) throw invalid();
      if (c === "]" && !first) {
        at += 1;
        break;
      }
      first = false;
      if (c === "[") {
        throw cs[at + 1] === ":"
          ? unsupported("a POSIX class, `[[:…:]]`")
          : unsupported("a set inside a set");
      }
      if (c === "&" && cs[at + 1] === "&") throw unsupported("a set intersection, `&&`");
      if (c === "-" && cs[at + 1] === "-") throw unsupported("a set difference, `--`");
      // One member: a character, which may begin a range, or a class.
      let code: number | undefined;
      if (c === "\\") {
        const read = escaped(true);
        if ("expression" in read) {
          // A `-` after a class is a character, as ICU reads it.
          items.push(read.expression);
          continue;
        }
        if ("quoted" in read) {
          for (const one of read.quoted) items.push(literal(one));
          continue;
        }
        code = read.code;
      } else {
        code = c.codePointAt(0) as number;
        at += 1;
      }
      if (cs[at] === "-" && cs[at + 1] === "-") throw unsupported("a set difference, `--`");
      if (cs[at] === "-" && cs[at + 1] !== "]" && cs[at + 1] !== undefined) {
        at += 1;
        let end: number;
        if (cs[at] === "\\") {
          const read = escaped(true);
          if (!("code" in read)) throw invalid();
          end = read.code;
        } else if (cs[at] === "[") {
          throw invalid();
        } else {
          end = (cs[at] as string).codePointAt(0) as number;
          at += 1;
        }
        if (end < code) throw invalid();
        items.push(`${literal(code)}-${literal(end)}`);
        continue;
      }
      items.push(literal(code));
    }
    return `[${negated ? "^" : ""}${items.join("")}]`;
  };

  /** A quantifier's tail: lazy is kept, possessive is refused. */
  const tail = (): void => {
    if (cs[at] === "?") {
      out += "?";
      at += 1;
    } else if (cs[at] === "+") {
      throw unsupported("a possessive quantifier");
    }
  };

  try {
    while (at < cs.length) {
      const c = cs[at] as string;
      switch (c) {
        case "\\": {
          const read = escaped(false);
          if ("expression" in read) out += read.expression;
          else if ("quoted" in read) out += read.quoted.map(literal).join("");
          else out += literal(read.code);
          break;
        }
        case "[":
          out += set();
          break;
        case "(": {
          if (cs[at + 1] !== "?") {
            open.push("group");
            out += "(";
            at += 1;
            break;
          }
          const next = cs[at + 2];
          if (next === "#") {
            const close = cs.indexOf(")", at);
            if (close < 0) throw invalid();
            at = close + 1;
            break;
          }
          if (next === ":" || next === "=" || next === "!") {
            open.push("group");
            out += `(?${next}`;
            at += 3;
            break;
          }
          if (next === "<" && (cs[at + 3] === "=" || cs[at + 3] === "!")) {
            open.push("behind");
            out += `(?<${cs[at + 3]}`;
            at += 4;
            break;
          }
          if (next === "<") {
            const close = cs.indexOf(">", at);
            const name = close < 0 ? "" : cs.slice(at + 3, close).join("");
            if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw invalid();
            open.push("group");
            out += `(?<${name}>`;
            at = close + 1;
            break;
          }
          if (next === ">") throw unsupported("an atomic group, `(?>…)`");
          // Flags: `i` is how the search reads already; any other changes what is matched.
          let end = at + 2;
          while (cs[end] !== undefined && /^[A-Za-z-]$/.test(cs[end] as string)) end += 1;
          const flags = cs.slice(at + 2, end).join("");
          if (flags === "" || (cs[end] !== ")" && cs[end] !== ":")) throw invalid();
          if (!/^[i]+$/.test(flags)) throw unsupported(`the inline flags \`(?${flags})\``);
          if (cs[end] === ":") {
            open.push("group");
            out += "(?:";
          }
          at = end + 1;
          break;
        }
        case ")":
          if (open.pop() === undefined) throw invalid();
          out += ")";
          at += 1;
          break;
        case "*":
        case "+":
          if (behind()) throw invalid();
          out += c;
          at += 1;
          tail();
          break;
        case "?":
          out += c;
          at += 1;
          tail();
          break;
        case "{": {
          const written = cs
            .slice(at)
            .join("")
            .match(/^\{(\d+)(,(\d*))?\}/);
          if (written === null) throw invalid();
          const low = Number(written[1]);
          const high = written[3];
          if (low > 0x7fffffff || (high !== undefined && high !== "" && Number(high) > 0x7fffffff))
            throw invalid();
          if (behind() && written[2] !== undefined && (high === undefined || high === ""))
            throw invalid();
          out += written[0];
          at += Array.from(written[0]).length;
          tail();
          break;
        }
        case "}":
          throw invalid();
        case ".":
          out += `[^${TERMINATORS}]`;
          at += 1;
          break;
        case "$":
          out += END;
          at += 1;
          break;
        case "^":
        case "|":
          out += c;
          at += 1;
          break;
        default:
          out += literal(c.codePointAt(0) as number);
          at += 1;
      }
    }
    if (open.length > 0) throw invalid();
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
  try {
    new RegExp(out, ICU_PATTERN_FLAGS);
  } catch {
    return { kind: "invalid" };
  }
  return { kind: "translated", source: out };
}
