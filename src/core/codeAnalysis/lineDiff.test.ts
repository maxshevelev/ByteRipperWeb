import { describe, expect, it } from "vitest";
import { LineDiff } from "@/core/codeAnalysis/lineDiff";

/** The line diff the code panel shows a revision by. */
describe("LineDiff", () => {
  const text = (lines: string[]): string => (lines.length === 0 ? "" : `${lines.join("\n")}\n`);

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testPastItsBudgetTheDiffKeepsTheCommonEndsAndReplacesTheMiddle
  it("past its budget keeps the common ends and replaces the middle", () => {
    const numbered = (prefix: string) => Array.from({ length: 300 }, (_, n) => `${prefix} ${n}`);
    const old = ["head", "same", ...numbered("old"), "tail"].join("\n");
    const now = ["head", "same", ...numbered("new"), "tail"].join("\n");
    // Enough for a few rounds only: the 600 changed lines need 600.
    const diff = LineDiff.between(old, now, 10 * (2 * 606 + 1));
    expect(diff.rows[0]).toEqual({ kind: "same", old: 1, new: 1, text: "head" });
    expect(diff.rows[1]).toEqual({ kind: "same", old: 2, new: 2, text: "same" });
    expect(diff.rows.at(-1)).toEqual({ kind: "same", old: 303, new: 303, text: "tail" });
    expect(diff.removed).toBe(300);
    expect(diff.added).toBe(300);
    expect(diff.rows[2]).toEqual({ kind: "removed", old: 3, text: "old 0" });
    expect(diff.rows[302]).toEqual({ kind: "added", new: 3, text: "new 0" });
    // Within the budget the same texts diff exactly as before.
    expect(LineDiff.between(old, now).rows.length).toBe(diff.rows.length);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testWithinItsBudgetTheShortestScriptIsKept
  it("within its budget keeps the shortest script", () => {
    const old = "a\nb\nc\nd";
    const now = "a\nx\nc\nd";
    expect(LineDiff.between(old, now, 1_000).rows).toEqual(LineDiff.between(old, now).rows);
    expect(LineDiff.between(old, now).removed).toBe(1);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testTheSameTextIsAllShared
  it("shares all of the same text", () => {
    const diff = LineDiff.between(text(["a", "b"]), text(["a", "b"]));
    expect(diff.rows).toEqual([
      { kind: "same", old: 1, new: 1, text: "a" },
      { kind: "same", old: 2, new: 2, text: "b" },
    ]);
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testAChangedLineReadsRemovedThenAdded
  it("reads a changed line as removed, then added", () => {
    const diff = LineDiff.between(text(["a", "b", "c"]), text(["a", "B", "c"]));
    expect(diff.rows).toEqual([
      { kind: "same", old: 1, new: 1, text: "a" },
      { kind: "removed", old: 2, text: "b" },
      { kind: "added", new: 2, text: "B" },
      { kind: "same", old: 3, new: 3, text: "c" },
    ]);
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(1);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testLinesOnlyOneTextHasAtEitherEnd
  it("keeps the lines only one text has at either end", () => {
    const added = LineDiff.between(text(["a"]), text(["x", "a", "y"]));
    expect(added.rows).toEqual([
      { kind: "added", new: 1, text: "x" },
      { kind: "same", old: 1, new: 2, text: "a" },
      { kind: "added", new: 3, text: "y" },
    ]);
    const removed = LineDiff.between(text(["x", "a", "y"]), text([]));
    expect(removed.removed).toBe(3);
    expect(removed.added).toBe(0);
    expect(removed.rows[0]).toEqual({ kind: "removed", old: 1, text: "x" });
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testEmptyTexts
  it("diffs empty texts", () => {
    expect(LineDiff.between("", "").rows).toEqual([]);
    expect(LineDiff.between("", text(["a"])).rows).toEqual([{ kind: "added", new: 1, text: "a" }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testTheClosingNewlineIsNotALine
  it("does not count the closing newline as a line", () => {
    expect(LineDiff.lines("a\n")).toEqual(["a"]);
    expect(LineDiff.lines("a")).toEqual(["a"]);
    expect(LineDiff.lines("")).toEqual([]);
    expect(LineDiff.lines("a\nb\n")).toEqual(["a", "b"]);
    expect(LineDiff.between("a\n", "a").rows).toEqual([
      { kind: "same", old: 1, new: 1, text: "a" },
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LineDiffTests.swift#LineDiffTests.testTheScriptIsTheShortestAndWellFormed
  it("finds the shortest script, well formed", () => {
    const alphabet = ["a", "b", "c"];
    const random = (n: number) => Math.floor(Math.random() * n);
    const pick = (): string[] =>
      Array.from({ length: random(7) }, () => alphabet[random(3)] ?? "a");
    for (let round = 0; round < 300; round++) {
      const a = pick();
      const b = pick();
      const pairs = LineDiff.matches(a, b);
      expect(pairs.length, `${a} vs ${b}`).toBe(lcs(a, b));
      let previous: [number, number] = [-1, -1];
      for (const [x, y] of pairs) {
        expect(x).toBeGreaterThan(previous[0]);
        expect(y).toBeGreaterThan(previous[1]);
        expect(a[x]).toBe(b[y]);
        previous = [x, y];
      }
    }
  });

  /** The length of the longest common subsequence: what the shortest script keeps. */
  function lcs(a: string[], b: string[]): number {
    const table = Array.from({ length: a.length + 1 }, () =>
      new Array<number>(b.length + 1).fill(0)
    );
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const row = table[i] as number[];
        row[j] =
          a[i] === b[j]
            ? (table[i + 1]?.[j + 1] ?? 0) + 1
            : Math.max(table[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
      }
    }
    return table[0]?.[0] ?? 0;
  }
});
