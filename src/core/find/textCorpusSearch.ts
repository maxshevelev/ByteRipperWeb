import type { FindRange } from "@/core/find/findContent";
import { TextFindContent, type TextQuery } from "@/core/find/textFindContent";

/**
 * One occurrence of a search in one text, with the line it stands on — what a results list shows
 * under the text's name.
 *
 * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchHit
 */
export interface TextSearchHit {
  /**
   * Where the match is in the text, in UTF-16 units.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchHit.range
   */
  readonly range: FindRange;
  /**
   * The line the match starts on, counted from 0.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchHit.line
   */
  readonly line: number;
  /**
   * That line, without its indentation.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchHit.lineText
   */
  readonly lineText: string;
  /**
   * Where the match is in `lineText`, in UTF-16 units; it may run past the end of the line when
   * the match itself spans lines.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchHit.rangeInLine
   */
  readonly rangeInLine: FindRange;
}

/**
 * The occurrences of a search in one text of a corpus.
 *
 * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchGroup
 */
export interface TextSearchGroup<ID> {
  /** @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchGroup.id */
  readonly id: ID;
  /** @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextSearchGroup.hits */
  readonly hits: readonly TextSearchHit[];
}

/**
 * What a search of a corpus found: the texts with matches, in the corpus's order, and whether it
 * stopped at the limit.
 *
 * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusResult
 */
export interface TextCorpusResult<ID> {
  /** @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusResult.groups */
  readonly groups: readonly TextSearchGroup<ID>[];
  /**
   * True when the limit was reached: there are more matches than listed.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusResult.isTruncated
   */
  readonly isTruncated: boolean;
}

/**
 * How many matches a result lists.
 *
 * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusResult.hitCount
 */
export const hitCount = <ID>(result: TextCorpusResult<ID>): number =>
  result.groups.reduce((sum, group) => sum + group.hits.length, 0);

/** Thrown when a search is let go before it ends. */
export class SearchCancelled extends Error {
  constructor() {
    super("The search was cancelled.");
  }
}

/**
 * One query over many texts — the C of every function of a module. Matches are a text's own
 * search's: the same case and whole-word rules, never overlapping.
 *
 * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusSearch
 */
export const TextCorpusSearch = {
  /**
   * How many matches a search lists before it stops: past this a pattern is too general to read
   * through, and the count says so.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusSearch.defaultLimit
   */
  defaultLimit: 5000,

  /**
   * `keeping`, when given, is asked once for each text with matches and answers which of them
   * count: the parts of a text a search leaves out. The limit counts only the matches kept.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusSearch.search
   */
  search<ID>(
    query: TextQuery,
    texts: readonly { readonly id: ID; readonly text: string }[],
    options: {
      readonly limit?: number | undefined;
      readonly shouldCancel?: (() => boolean) | undefined;
      readonly keeping?:
        | ((id: ID, text: string) => ((range: FindRange) => boolean) | undefined)
        | undefined;
    } = {}
  ): TextCorpusResult<ID> {
    const limit = options.limit ?? TextCorpusSearch.defaultLimit;
    const groups: TextSearchGroup<ID>[] = [];
    let total = 0;
    for (const { id, text } of texts) {
      if (options.shouldCancel?.() === true) throw new SearchCancelled();
      let ranges = new TextFindContent(text).allMatches(query);
      if (ranges.length > 0) {
        const keep = options.keeping?.(id, text);
        if (keep !== undefined) ranges = ranges.filter(keep);
      }
      if (ranges.length === 0) continue;
      if (total >= limit) return { groups, isTruncated: true };
      const kept = ranges.slice(0, limit - total);
      groups.push({ id, hits: TextCorpusSearch.hits(kept, text) });
      total += kept.length;
      if (kept.length < ranges.length) return { groups, isTruncated: true };
    }
    return { groups, isTruncated: false };
  },

  /**
   * The lines `ranges` stand on, read in one pass over the text.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextCorpusSearch.hits
   */
  hits(ranges: readonly FindRange[], text: string): TextSearchHit[] {
    const hits: TextSearchHit[] = [];
    let line = 0;
    let lineStart = 0;
    let scanned = 0;
    for (const range of ranges) {
      const start = range.start;
      // Count the line breaks between the last match and this one.
      while (scanned < start) {
        if (text.charCodeAt(scanned) === 0x0a) {
          line += 1;
          lineStart = scanned + 1;
        }
        scanned += 1;
      }
      let lineEnd = start;
      while (lineEnd < text.length && text.charCodeAt(lineEnd) !== 0x0a) lineEnd += 1;
      let shown = lineStart;
      while (shown < start && isWhitespace(text.charCodeAt(shown))) shown += 1;
      const length = range.end - range.start;
      hits.push({
        range,
        line,
        lineText: text.slice(shown, lineEnd),
        rangeInLine: { start: start - shown, end: start - shown + length },
      });
    }
    return hits;
  },
};

/** Foundation's `CharacterSet.whitespaces`: a space or a tab, and the other spaces of a line. */
function isWhitespace(unit: number): boolean {
  return (
    unit === 0x20 ||
    unit === 0x09 ||
    unit === 0xa0 ||
    unit === 0x1680 ||
    (unit >= 0x2000 && unit <= 0x200a) ||
    unit === 0x202f ||
    unit === 0x205f ||
    unit === 0x3000
  );
}
