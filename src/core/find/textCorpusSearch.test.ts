import { describe, expect, it } from "vitest";
import { hitCount, TextCorpusSearch } from "@/core/find/textCorpusSearch";
import { textQuery } from "@/core/find/textFindContent";

/**
 * One query over many texts: groups in the corpus's order, each hit with its line, and a limit
 * that says it stopped.
 */
describe("TextCorpusSearch", () => {
  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextCorpusSearchTests.testGroupsHoldTheirHitsWithTheirLines
  it("groups the hits of each text with their lines", () => {
    const texts = [
      { id: 0, text: "x = 1;\n  Status = Read();\n  return Status;" },
      { id: 1, text: "return 0;" },
      { id: 2, text: "Status_1 = Status;" },
    ];
    const result = TextCorpusSearch.search(textQuery("Status", true, true), texts);
    expect(result.groups.map((group) => group.id)).toEqual([0, 2]);
    expect(hitCount(result)).toBe(3);
    expect(result.isTruncated).toBe(false);
    const first = result.groups[0]?.hits ?? [];
    expect(first.map((hit) => hit.line)).toEqual([1, 2]);
    expect(first[0]?.lineText).toBe("Status = Read();");
    expect(first[0]?.rangeInLine).toEqual({ start: 0, end: 6 });
    expect(first[1]?.lineText).toBe("return Status;");
    expect(first[1]?.rangeInLine).toEqual({ start: 7, end: 13 });
    expect(first[0]?.range).toEqual({ start: 9, end: 15 });
    expect(result.groups[1]?.hits.map((hit) => hit.rangeInLine)).toEqual([{ start: 11, end: 17 }]);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextCorpusSearchTests.testTheLimitStopsTheSearchAndSaysSo
  it("stops at the limit and says so", () => {
    const texts = [
      { id: 0, text: "a a a" },
      { id: 1, text: "a" },
      { id: 2, text: "b" },
    ];
    const cut = TextCorpusSearch.search(textQuery("a"), texts, { limit: 2 });
    expect(hitCount(cut)).toBe(2);
    expect(cut.isTruncated).toBe(true);
    const exact = TextCorpusSearch.search(textQuery("a"), texts, { limit: 4 });
    expect(hitCount(exact)).toBe(4);
    expect(exact.isTruncated).toBe(false);
    const more = TextCorpusSearch.search(textQuery("a"), texts, { limit: 3 });
    expect(more.isTruncated).toBe(true);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextCorpusSearchTests.testMatchesLeftOutAreNotListedNorCounted
  it("neither lists nor counts the matches left out", () => {
    const texts = [
      { id: 0, text: "a // a\na" },
      { id: 1, text: "// a" },
      { id: 2, text: "a" },
    ];
    const result = TextCorpusSearch.search(textQuery("a"), texts, {
      limit: 3,
      keeping: (id, text) => {
        if (id === 2) return undefined;
        const comment = text.indexOf("// a");
        return (range) => !(range.start >= comment && range.start < comment + 4);
      },
    });
    expect(result.groups.map((group) => group.id)).toEqual([0, 2]);
    expect(result.groups[0]?.hits.map((hit) => hit.range)).toEqual([
      { start: 0, end: 1 },
      { start: 7, end: 8 },
    ]);
    expect(hitCount(result)).toBe(3);
    expect(result.isTruncated).toBe(false);
  });
});
