import { describe, expect, it } from "vitest";
import fixture from "@/core/codeAnalysis/fixtures/icuPatterns.json";
import { ICU_PATTERN_FLAGS, translateICUPattern } from "@/core/codeAnalysis/icuPattern";

/**
 * A `code_query` pattern read as ICU reads it, checked against ICU itself: the fixture is what
 * `NSRegularExpression` said of each pattern and text.
 *
 * @web-only the translation upstream has no need of, its engine being ICU
 */

interface Case {
  readonly pattern: string;
  readonly text: string;
  readonly compiles: boolean;
  readonly matches: boolean;
}

/**
 * What ICU takes and the translation refuses by name: the one thing a pattern can do here that
 * it does not do in upstream, and it says so.
 */
const REFUSED_BY_NAME = new Set([
  "[a-z&&[^u]]",
  "(?x) a b",
  "\\d++",
  "(?>a)",
  "[[:alpha:]]",
  "\\y",
  "\\p{Latin}",
  "\\p{script=Latin}",
  "\\p{InBasicLatin}",
  "\\N{LATIN SMALL LETTER A}",
  "\\N{latin small letter a}",
  "\\X",
  "(?-i)a",
  "(?s).",
  "[a-z--[aeiou]]",
  "[a--b]",
  "[a[bc]]",
  "a{2}+",
  "a?+",
  "[\\b]",
  "\\c1",
  "\\p{letter}",
  "\\p{alpha}",
  "(?ix)a b",
  "(?s:.)",
  "(?m)^a",
  "(?w)\\b",
  "(?i-i)a",
  "(?-i:a)",
  "[\\R]",
  "[\\X]",
  // ICU refuses this one, as not a property; here it is refused as one not supported.
  "\\p{L&}",
]);

/** Full case folding, which ICU does and JavaScript does not: `ß` is `ss` there. */
const FOLDED_FULLY = new Set(["ß", "ss", "\\x{DF}"]);

const cases = fixture.cases as readonly Case[];

describe("a pattern as ICU reads it", () => {
  it("matches what ICU matches, and refuses what ICU refuses", () => {
    const wrong: string[] = [];
    for (const one of cases) {
      const read = translateICUPattern(one.pattern);
      const said = `${JSON.stringify(one.pattern)} on ${JSON.stringify(one.text)}`;
      if (read.kind === "unsupported") {
        if (!REFUSED_BY_NAME.has(one.pattern)) wrong.push(`${said}: refused as ${read.what}`);
        continue;
      }
      if (REFUSED_BY_NAME.has(one.pattern)) {
        wrong.push(`${said}: not refused by name`);
        continue;
      }
      if (!one.compiles) {
        if (read.kind !== "invalid") wrong.push(`${said}: ICU refuses it`);
        continue;
      }
      if (read.kind === "invalid") {
        wrong.push(`${said}: ICU takes it`);
        continue;
      }
      const found = new RegExp(read.source, ICU_PATTERN_FLAGS).test(one.text);
      if (found !== one.matches && !FOLDED_FULLY.has(one.pattern)) {
        wrong.push(`${said}: ${found ? "found" : "not found"}, where ICU says the opposite`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("reads the classes as ICU's, not as ASCII's", () => {
    for (const [pattern, ranges] of Object.entries(fixture.sets)) {
      const read = translateICUPattern(`^(?:${pattern})$`);
      if (read.kind !== "translated") throw new Error(`${pattern} is not translated`);
      const regex = new RegExp(read.source, ICU_PATTERN_FLAGS);
      const found: number[][] = [];
      let start = -1;
      for (let code = 0; code < 0x530; code++) {
        const hit = regex.test(String.fromCodePoint(code));
        if (hit && start < 0) start = code;
        if (!hit && start >= 0) {
          found.push([start, code]);
          start = -1;
        }
      }
      if (start >= 0) found.push([start, 0x530]);
      expect([pattern, found]).toEqual([pattern, ranges]);
    }
  });

  it("names what it refuses", () => {
    expect(translateICUPattern("(?>a)")).toEqual({
      kind: "unsupported",
      what: "an atomic group, `(?>…)`",
    });
    expect(translateICUPattern("a{")).toEqual({ kind: "invalid" });
  });
});
