import { describe, expect, it } from "vitest";
import type { CodeToken } from "@/core/codeAnalysis/codeSyntax";
import { lineOf, lineSegments, lineStarts } from "@/ui/code/codeText";

/** The C cut into the runs the pane draws, a line at a time. */
describe("the code's runs", () => {
  it("finds where each line starts and the line holding an offset", () => {
    const starts = lineStarts("ab\ncd\n\nef");
    expect(starts).toEqual([0, 3, 6, 7]);
    expect(lineOf(starts, 0)).toBe(0);
    expect(lineOf(starts, 4)).toBe(1);
    expect(lineOf(starts, 6)).toBe(2);
    expect(lineOf(starts, 8)).toBe(3);
  });

  it("cuts a line where its tokens and marks begin and end", () => {
    const text = "  entry();";
    const tokens: CodeToken[] = [
      { start: 2, length: 5, kind: "function", link: { kind: "function", index: 1 } },
    ];
    const runs = lineSegments(text, 0, text.length, tokens, [
      { name: "selected", start: 4, length: 4 },
    ]);
    expect(runs.map((run) => [run.text, run.kind, run.marks.join()])).toEqual([
      ["  ", undefined, ""],
      ["en", "function", ""],
      ["try", "function", "selected"],
      ["(", undefined, "selected"],
      [");", undefined, ""],
    ]);
    // A run of a token carries the whole token, which Back flashes when the link is followed.
    expect(runs[2]?.token).toEqual({ start: 2, length: 5 });
    expect(runs[2]?.link).toEqual({ kind: "function", index: 1 });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACommaIsDrawnASpaceApart
  it("draws a comma hard against the next name a space apart, and keeps one spaced", () => {
    const text = "f(a,b), c,\nd";
    const starts = lineStarts(text);
    const runs = [
      ...lineSegments(text, 0, (starts[1] ?? 0) - 1, [], [], true),
      ...lineSegments(text, starts[1] ?? 0, text.length, [], [], true),
    ];
    const spaced = (at: number) => runs.find((run) => run.start === at)?.spacedComma === true;
    expect(spaced(3)).toBe(true);
    expect(spaced(6)).toBe(false);
    expect(spaced(9)).toBe(false);
    expect(runs.map((run) => run.text).join("")).toBe("f(a,b), c,d");
  });

  it("draws a later token over an earlier one, as the attributes are laid", () => {
    const text = "PortA = 1;";
    const tokens: CodeToken[] = [
      { start: 0, length: 5, kind: "global" },
      { start: 0, length: 5, kind: "register" },
    ];
    expect(lineSegments(text, 0, text.length, tokens)[0]?.kind).toBe("register");
  });
});
