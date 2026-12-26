import type { FindRange } from "@/core/find/findContent";
import type { TextSearchHit } from "@/core/find/textCorpusSearch";
import { L } from "@/core/localization/localization";

/**
 * The words of the Search tab apart from their drawing: the line over the tree, and an
 * occurrence's line brought forward to its match.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchResult.swift#CodeSearchResult
 */
export const CodeSearchResult = {
  /**
   * The line over the tree for these counts. One result, or one function, is said in the
   * singular: each count has a key of its own for one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchResult.swift#CodeSearchResult.summary
   */
  summary(hits: number, functions: number, inDescription: boolean, truncated: boolean): string {
    const count = String(hits);
    const names = String(functions);
    if (hits === 0) return L("No results");
    if (truncated) {
      return functions === 1
        ? L("The first %1$@ results in 1 function — refine the pattern", count)
        : L("The first %1$@ results in %2$@ functions — refine the pattern", count, names);
    }
    if (functions === 0) {
      return hits === 1
        ? L("1 result in the description")
        : L("%1$@ results in the description", count);
    }
    if (inDescription) {
      return functions === 1
        ? L("%1$@ results in 1 function and the description", count)
        : L("%1$@ results in %2$@ functions and the description", count, names);
    }
    if (functions === 1) {
      return hits === 1 ? L("1 result in 1 function") : L("%1$@ results in 1 function", count);
    }
    return L("%1$@ results in %2$@ functions", count, names);
  },

  /**
   * How much of a line before the match stays when the match stands far into it: the rest gives
   * way to an ellipsis, so the match is in the three lines shown.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchResult.swift#CodeSearchResult.leadingContext
   */
  leadingContext: 32,

  /**
   * The occurrence's line as the tab shows it, and where the match is in it (UTF-16 units). A tab
   * reads as a space; a match far into a long line is brought forward, the start cut to "…" at a
   * word's start.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchResult.swift#CodeSearchResult.shownLine
   */
  shownLine(hit: TextSearchHit): { text: string; match: FindRange } {
    // A tab — after a list's bullet in the description — reads as a space here; one unit for one,
    // so the match's range holds.
    let shown = hit.lineText.replaceAll("\t", " ");
    let start = Math.min(hit.rangeInLine.start, shown.length);
    let end = Math.min(hit.rangeInLine.end, shown.length);
    if (start > CodeSearchResult.leadingContext + 8) {
      let cut = start - CodeSearchResult.leadingContext;
      // From a word's start, not its middle.
      while (cut < start && !isSeparator(shown[cut - 1] ?? "")) cut += 1;
      shown = `…${shown.slice(cut)}`;
      const removed = cut - 1;
      start -= removed;
      end -= removed;
    }
    return { text: shown, match: { start, end: Math.max(start, end) } };
  },
};

/** Foundation's whitespaces and punctuation characters: where a word starts after. */
function isSeparator(unit: string): boolean {
  return /[\s\p{P}]/u.test(unit);
}
