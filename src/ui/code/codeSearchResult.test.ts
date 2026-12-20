import { describe, expect, it } from "vitest";
import { CodeSearchResult } from "@/ui/code/codeSearchResult";

/** The Search tab's words without a window. */
describe("CodeSearchResult", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeSearchResultTests.swift#CodeSearchResultTests.testAMatchFarIntoALineIsBroughtForwardFromAWordsStart
  it("brings a match far into a line forward from a word's start", () => {
    const line = `${"alpha ".repeat(12)}Target rest`;
    const start = line.indexOf("Target");
    const shown = CodeSearchResult.shownLine({
      range: { start: 0, end: 6 },
      line: 0,
      lineText: line,
      rangeInLine: { start, end: start + 6 },
    });
    expect(shown.text.startsWith("…alpha")).toBe(true);
    expect(shown.text.slice(shown.match.start, shown.match.end)).toBe("Target");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeSearchResultTests.swift#CodeSearchResultTests.testANearMatchAndATabStayAsTheyAre
  it("leaves a near match and a tab as they are", () => {
    const shown = CodeSearchResult.shownLine({
      range: { start: 0, end: 3 },
      line: 0,
      lineText: "•\tone two",
      rangeInLine: { start: 2, end: 5 },
    });
    expect(shown.text).toBe("• one two");
    expect(shown.match).toEqual({ start: 2, end: 5 });
  });
});
