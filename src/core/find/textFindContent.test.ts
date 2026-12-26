import { describe, expect, it } from "vitest";
import type { SearchDirection } from "@/core/find/findContent";
import {
  TextFindContent,
  type TextQuery,
  textFindIndexer,
  textQuery,
} from "@/core/find/textFindContent";

declare const setTimeout: (callback: (value?: unknown) => void, ms?: number) => unknown;

/** The text a code panel searches: substrings in UTF-16 units, case folded or not, whole words. */

async function all(text: string, query: TextQuery): Promise<number[]> {
  const starts: number[] = [];
  for await (const batch of new TextFindContent(text).matchStarts(
    query,
    () => false,
    () => {}
  )) {
    starts.push(...Array.from(batch.starts));
  }
  return starts;
}

const first = (
  text: string,
  query: TextQuery,
  anchor: number,
  direction: SearchDirection = "forward"
) =>
  new TextFindContent(text).firstMatch(
    query,
    anchor,
    direction,
    () => false,
    () => {}
  );

describe("TextFindContent", () => {
  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testCaseIsFoldedUnlessAskedNot
  it("folds case unless asked not", async () => {
    const text = "Status = EFI_STATUS; status++;";
    expect(await all(text, textQuery("status"))).toEqual([0, 13, 21]);
    expect(await all(text, textQuery("status", true))).toEqual([21]);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testAWholeWordDoesNotFindTheMiddleOfAName
  it("does not find the middle of a name as a whole word", async () => {
    const text = "EfiStatus = Status; Status_1 = Status;";
    expect(await all(text, textQuery("Status", false, true))).toEqual([12, 31]);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testAPatternEdgeThatIsNotAWordNeedsNoBoundary
  it("needs no boundary at a pattern edge that is not a word", async () => {
    const text = "Entry->Size; Header->SizeOfImage";
    expect(await all(text, textQuery("->Size", false, true))).toEqual([5]);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testMatchesDoNotOverlap
  it("does not overlap matches", async () => {
    expect(await all("aaaa", textQuery("aa"))).toEqual([0, 2]);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testPositionsAreUTF16Units
  it("counts positions in UTF-16 units", async () => {
    const text = "é😀 Foo";
    expect(await all(text, textQuery("Foo"))).toEqual([4]);
    expect(new TextFindContent(text).extent).toBe(7);
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testFirstMatchEachWay
  it("finds the first match each way", async () => {
    const text = "ab ab ab";
    const query = textQuery("ab");
    expect(await first(text, query, 1)).toEqual({ start: 3, end: 5 });
    expect(await first(text, query, 5, "backward")).toEqual({ start: 3, end: 5 });
    expect(await first(text, query, 1, "backward")).toBeUndefined();
    expect(await first(text, query, 7)).toBeUndefined();
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testFirstMatchSkipsWhatIsNotAWholeWord
  it("skips what is not a whole word for the first match", async () => {
    const text = "EfiStatus Status";
    const query = textQuery("Status", false, true);
    expect(await first(text, query, 0)).toEqual({ start: 10, end: 16 });
    expect(await first(text, query, 16, "backward")).toEqual({ start: 10, end: 16 });
    expect(await first(text, query, 9, "backward")).toBeUndefined();
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testNothingToFindInAnEmptyPatternOrAShortText
  it("finds nothing for an empty pattern or in a short text", async () => {
    expect(await all("abc", textQuery(""))).toEqual([]);
    expect(await all("ab", textQuery("abc"))).toEqual([]);
    expect(await first("ab", textQuery("abc"), 0)).toBeUndefined();
  });

  // @upstream Packages/Find/Tests/FindTests/TextFindContentTests.swift#TextFindContentTests.testTheIndexerSearchesAText
  it("is searched by the indexer as a dump is", async () => {
    const finder = textFindIndexer();
    finder.content = new TextFindContent("x = Foo(); y = foo(); Foo2();");
    const query = textQuery("Foo", true, true);
    const outcome = await finder.find([query], 0, "forward");
    expect(outcome).toEqual({
      kind: "found",
      index: 0,
      query,
      range: { start: 4, end: 7 },
      wrapped: false,
    });
    for (let tries = 0; tries < 200 && finder.matches?.isComplete !== true; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(finder.matches?.total).toBe(1);
    const step = await finder.step("forward", 7);
    expect(step.kind).toBe("indexed");
    if (step.kind !== "indexed") return;
    expect(step.step.range).toEqual({ start: 4, end: 7 });
    expect(step.step.wrapped).toBe(true);
  });
});
