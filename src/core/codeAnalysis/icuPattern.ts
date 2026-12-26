/**
 * An ICU regular expression (`NSRegularExpression`, case-insensitive) as JavaScript reads it: what
 * a review searches C for is written for upstream's ICU, and a pattern that meant something else
 * here would find nothing, which an agent reads as nothing left to name in the module.
 *
 * What translates exactly is translated, into a `v`-mode expression (`ICU_PATTERN_FLAGS`): ICU's
 * `\w`, `\d`, `\s`, `\b` and `.` are Unicode's and its `$` stops short of a line's terminator,
 * where JavaScript's are ASCII's or its own; `\h`, `\v`, `\R`, `\Q…\E`, `\x{…}`, `\x` with one
 * digit, `\0ooo`, `\cX`, `\U…`, `\p{…}` that JavaScript names, a back reference followed by digits,
 * a comment, `(?i)` (the search ignores case already), and `^` or `$` quantified. What ICU refuses
 * is refused as not a regular expression, as upstream refuses it — the empty pattern too; what ICU
 * takes and JavaScript cannot say is refused by name, and so is a back reference to a group that
 * may have captured nothing (optional, in an alternative, in a negative lookaround, or not closed
 * yet), which ICU matches with nothing and JavaScript with the empty string.
 *
 * Checked against ICU itself: `icuPattern.test.ts` and its fixture, written by `NSRegularExpression`.
 * Two differences are not of syntax and stay: Unicode's tables are the engine's own version, and a
 * case-insensitive match folds and closes case simply here, fully in ICU (`ß` and `ss`; `\p{ASCII}`
 * takes the long `ſ` and the Kelvin sign there).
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

/** A group open while a pattern is read. */
interface Frame {
  readonly id: number;
  readonly kind: "group" | "capture" | "behind";
  /** A capturing group's number. */
  capture?: number;
  /** The groups it stands in, outermost first, each with the alternative it stands in. */
  path?: readonly { readonly frame: Frame; readonly branch: number }[];
  /** Which of its alternatives is being read. */
  branch: number;
  /** Whether it has more than one alternative. */
  alternated: boolean;
  /** Whether a quantifier lets it match nothing. */
  optional: boolean;
  /** A negative lookaround, whose groups never keep what they captured. */
  negative?: boolean;
}

/** A capturing group read to its end. */
interface ClosedGroup {
  readonly frame: Frame;
}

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
  if (cs.length === 0) return { kind: "invalid" };
  let at = 0;
  let out = "";
  // The groups open, the whole pattern first: what each is, for a lookbehind's bound, and which
  // alternative of it the reading is in, for a back reference.
  let frames = 0;
  const top: Frame = { id: frames++, kind: "group", branch: 0, alternated: false, optional: false };
  const open: Frame[] = [top];
  const behind = () => open.some((frame) => frame.kind === "behind");
  // The capturing groups by number, as they close, and their names.
  const closed = new Map<number, ClosedGroup>();
  const named = new Map<string, number>();
  let captures = 0;
  // What the token before the one read was, for a quantifier that follows it.
  let lastClosed: Frame | undefined;
  let lastAssertion: number | undefined;
  let lastEscapedAssertion = false;
  // Whether the token before was `(?i)`, on which ICU refuses a quantifier.
  let lastFlags = false;
  // A quantifier came last, its tail and all: another after it, through a comment, is refused.
  let lastQuantifier = false;
  const opened = (kind: Frame["kind"], name?: string, negative = false): void => {
    const frame: Frame = {
      id: frames++,
      kind,
      branch: 0,
      alternated: false,
      optional: false,
      negative,
    };
    if (kind === "capture") {
      captures += 1;
      frame.capture = captures;
      if (name !== undefined) named.set(name, captures);
    }
    frame.path = open.map((each) => ({ frame: each, branch: each.branch }));
    open.push(frame);
  };

  /**
   * A back reference to group `n`, or why it is refused: ICU matches nothing for a group that
   * captured nothing, JavaScript the empty string, so a reference to a group that may not have
   * taken part in the match is refused by name.
   */
  const reference = (n: number): void => {
    const group = closed.get(n);
    if (group === undefined) throw unsupported("a back reference to a group not closed yet");
    if (group.frame.optional) throw unsupported("a back reference to an optional group");
    const path = group.frame.path ?? [];
    for (let index = path.length - 1; index >= 0; index--) {
      const { frame, branch } = path[index] as { frame: Frame; branch: number };
      if (open.includes(frame)) {
        if (frame.branch !== branch) {
          throw unsupported("a back reference to a group in another alternative");
        }
        return;
      }
      if (frame.optional) throw unsupported("a back reference to an optional group");
      if (frame.negative) {
        throw unsupported("a back reference to a group inside a negative lookaround");
      }
      if (frame.alternated) {
        throw unsupported("a back reference to a group inside an alternative");
      }
    }
  };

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
          // A name no group before it has is not a reference ICU takes.
          const n = named.get(name);
          if (n === undefined) throw invalid();
          reference(n);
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
        reference(value);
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

  /**
   * A quantifier's tail: lazy is kept, possessive is refused — on `^` and `$` too, where ICU
   * matches what no greedy quantifier would (`^*+` nowhere, `$*+` not at the end).
   */
  const tail = (): void => {
    if (cs[at] === "?") {
      out += "?";
      at += 1;
    } else if (cs[at] === "+") {
      throw unsupported("a possessive quantifier");
    }
    lastQuantifier = true;
  };

  /**
   * A quantifier on what was read before it: `^` and `$` quantified, which ICU takes and
   * JavaScript does not, become a group quantified; a group that may match nothing is optional,
   * to a back reference.
   */
  const quantified = (
    least: number,
    previousClosed: Frame | undefined,
    assertion: number | undefined
  ) => {
    if (assertion !== undefined) out = `${out.slice(0, assertion)}(?:${out.slice(assertion)})`;
    if (previousClosed !== undefined && least === 0) previousClosed.optional = true;
  };

  try {
    while (at < cs.length) {
      const c = cs[at] as string;
      const previousClosed = lastClosed;
      const previousAssertion = lastAssertion;
      const previousEscapedAssertion: boolean = lastEscapedAssertion;
      const previousFlags: boolean = lastFlags;
      const previousQuantifier: boolean = lastQuantifier;
      const emitted = out.length;
      // ICU quantifies `^` and `$`, and refuses a quantifier on any other assertion, on `(?i)`,
      // and on a quantifier a comment stands after.
      if (
        (lastEscapedAssertion || lastFlags || lastQuantifier) &&
        (c === "*" || c === "+" || c === "?" || c === "{")
      ) {
        throw invalid();
      }
      lastClosed = undefined;
      lastAssertion = undefined;
      lastEscapedAssertion = false;
      lastFlags = false;
      lastQuantifier = false;
      switch (c) {
        case "\\": {
          lastEscapedAssertion = "AGzZbB".includes(cs[at + 1] ?? "") && cs[at + 1] !== undefined;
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
            opened("capture");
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
            opened("group", undefined, next === "!");
            out += `(?${next}`;
            at += 3;
            break;
          }
          if (next === "<" && (cs[at + 3] === "=" || cs[at + 3] === "!")) {
            opened("behind", undefined, cs[at + 3] === "!");
            out += `(?<${cs[at + 3]}`;
            at += 4;
            break;
          }
          if (next === "<") {
            const close = cs.indexOf(">", at);
            const name = close < 0 ? "" : cs.slice(at + 3, close).join("");
            if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw invalid();
            opened("capture", name);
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
            opened("group");
            out += "(?:";
          } else {
            lastFlags = true;
          }
          at = end + 1;
          break;
        }
        case ")": {
          if (open.length === 1) throw invalid();
          const frame = open.pop() as Frame;
          if (frame.capture !== undefined) closed.set(frame.capture, { frame });
          lastClosed = frame;
          out += ")";
          at += 1;
          break;
        }
        case "*":
        case "+":
          if (behind()) throw invalid();
          quantified(c === "*" ? 0 : 1, previousClosed, previousAssertion);
          out += c;
          at += 1;
          tail();
          break;
        case "?":
          quantified(0, previousClosed, previousAssertion);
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
          quantified(low, previousClosed, previousAssertion);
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
          lastAssertion = out.length;
          out += END;
          at += 1;
          break;
        case "^":
          lastAssertion = out.length;
          out += c;
          at += 1;
          break;
        case "|": {
          const frame = open[open.length - 1] as Frame;
          frame.branch += 1;
          frame.alternated = true;
          out += c;
          at += 1;
          break;
        }
        default:
          out += literal(c.codePointAt(0) as number);
          at += 1;
      }
      // What says nothing — a comment, an empty `\Q\E` — leaves a quantifier after it to what
      // came before, as ICU reads it: `(?i)` and a quantifier among it. A quantifier through an
      // empty `\Q\E` is its tail, as ICU reads it (`a+\Q\E?` is `a+?`), through a comment none.
      if (out.length === emitted && !lastFlags) {
        lastClosed = previousClosed;
        lastAssertion = previousAssertion;
        lastEscapedAssertion = previousEscapedAssertion;
        lastFlags = previousFlags;
        lastQuantifier = previousQuantifier && c === "(";
      }
    }
    if (open.length > 1) throw invalid();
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
