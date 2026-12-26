import type { FindContent, FindRange, MatchBatch, SearchDirection } from "@/core/find/findContent";
import { FindIndexer } from "@/core/find/findIndexer";
import type { MatchSet } from "@/core/find/matchSet";

/**
 * What a search of a text looks for: the string, whether letters compare by case, and whether a
 * match has to be a whole word.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextQuery
 */
export interface TextQuery {
  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextQuery.text */
  readonly text: string;
  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextQuery.caseSensitive */
  readonly caseSensitive: boolean;
  /**
   * A match that starts or ends with a word character must not run on into another one: `Status`
   * does not find the middle of `EfiStatus`.
   *
   * @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextQuery.wholeWord
   */
  readonly wholeWord: boolean;
}

/** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextQuery.init */
export const textQuery = (text: string, caseSensitive = false, wholeWord = false): TextQuery => ({
  text,
  caseSensitive,
  wholeWord,
});

/**
 * A text as something `FindIndexer` searches: the C of a function, a module description.
 *
 * Positions are UTF-16 units — the offsets a JavaScript string counts in — so a match range is a
 * range of the text as it stands. Letters compare unit by unit, with case folded or not, never by
 * Unicode equivalence, so every match is exactly as long as the query: what an index of starts
 * needs.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent
 * @upstream-differs the scans are promises and an async iterable, as every `FindContent` here
 */
export class TextFindContent implements FindContent<TextQuery> {
  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.text */
  readonly text: string;

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.init */
  constructor(text: string) {
    this.text = text;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.extent */
  get extent(): number {
    return this.text.length;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.matchLength */
  matchLength(query: TextQuery): number {
    return Math.max(query.text.length, 1);
  }

  sameQuery(a: TextQuery, b: TextQuery): boolean {
    return a.text === b.text && a.caseSensitive === b.caseSensitive && a.wholeWord === b.wholeWord;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.firstMatch */
  async firstMatch(
    query: TextQuery,
    anchor: number,
    direction: SearchDirection,
    shouldCancel: () => boolean,
    progress: (fraction: number) => void
  ): Promise<FindRange | undefined> {
    const scanner = new Scanner(this.text, query);
    if (!scanner.isSearchable) return undefined;
    const from = Math.min(Math.max(anchor, 0), scanner.length);
    let found: FindRange | undefined;
    if (direction === "forward") {
      let at = from;
      for (let range = scanner.next(at); range !== undefined; range = scanner.next(at)) {
        if (shouldCancel()) throw new Error("cancelled");
        if (scanner.isWhole(range)) {
          found = range;
          break;
        }
        at = range.start + 1;
      }
    } else {
      // The last match ending at or before the anchor.
      let upTo = from;
      for (
        let range = scanner.previous(upTo);
        range !== undefined;
        range = scanner.previous(upTo)
      ) {
        if (shouldCancel()) throw new Error("cancelled");
        if (scanner.isWhole(range)) {
          found = range;
          break;
        }
        upTo = range.end - 1;
      }
    }
    progress(1);
    return found;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindContent.matchStarts */
  async *matchStarts(
    query: TextQuery,
    shouldCancel: () => boolean,
    progress: (fraction: number) => void
  ): AsyncIterable<MatchBatch> {
    const scanner = new Scanner(this.text, query);
    const length = scanner.length;
    if (!scanner.isSearchable) {
      yield { starts: [], scannedUpTo: length };
      return;
    }
    // A batch per stretch, so a long text shows what is covered while the rest is scanned.
    const stretch = 1 << 16;
    let starts: number[] = [];
    let from = 0;
    let reported = 0;
    for (let range = scanner.next(from); range !== undefined; range = scanner.next(from)) {
      if (shouldCancel()) throw new Error("cancelled");
      if (range.start - reported >= stretch) {
        yield { starts, scannedUpTo: range.start };
        progress(range.start / Math.max(length, 1));
        starts = [];
        reported = range.start;
      }
      // Matches do not overlap, as in a dump's search: the scan resumes past each one it counts.
      if (scanner.isWhole(range)) {
        starts.push(range.start);
        from = range.end;
      } else {
        from = range.start + 1;
      }
    }
    yield { starts, scannedUpTo: length };
    progress(1);
  }

  /**
   * Every match of `query`, in order, at once: what a text short enough to search while it is
   * drawn needs.
   *
   * @upstream Packages/Find/Sources/Find/TextCorpusSearch.swift#TextFindContent.allMatches
   */
  allMatches(query: TextQuery): FindRange[] {
    const scanner = new Scanner(this.text, query);
    if (!scanner.isSearchable) return [];
    const found: FindRange[] = [];
    let from = 0;
    for (let range = scanner.next(from); range !== undefined; range = scanner.next(from)) {
      if (scanner.isWhole(range)) {
        found.push(range);
        from = range.end;
      } else {
        from = range.start + 1;
      }
    }
    return found;
  }
}

/**
 * A text's search, held by whatever shows the text.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextFindIndexer
 */
export type TextFindIndexer = FindIndexer<TextQuery>;

/** A new search of a text, with no content yet. */
/**
 * Where every occurrence of a text's search is.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#TextMatchSet
 */
export type TextMatchSet = MatchSet<TextQuery>;

export const textFindIndexer = (): TextFindIndexer => new FindIndexer<TextQuery>();

/** Folds a UTF-16 unit's case where it stays one unit, so a match keeps the query's length. */
function foldUnit(unit: string): string {
  const lower = unit.toLowerCase();
  return lower.length === 1 ? lower : unit;
}

function fold(text: string): string {
  let folded = "";
  for (let at = 0; at < text.length; at += 1) folded += foldUnit(text[at] ?? "");
  return folded;
}

/**
 * One query over one text, unit by unit.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.string
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.pattern
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.patternLength
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.options
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.wholeWord
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.init
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.offsets
 * @upstream-differs the case is folded once over the whole text, unit by unit, where upstream
 * asks `NSString` to fold it as it compares; a range is a `FindRange` as it stands, so there is
 * nothing to convert
 */
class Scanner {
  private readonly string: string;
  private readonly searched: string;
  private readonly pattern: string;
  private readonly wholeWord: boolean;

  constructor(text: string, query: TextQuery) {
    this.string = text;
    this.searched = query.caseSensitive ? text : fold(text);
    this.pattern = query.caseSensitive ? query.text : fold(query.text);
    this.wholeWord = query.wholeWord;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.length */
  get length(): number {
    return this.string.length;
  }

  /** @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.isSearchable */
  get isSearchable(): boolean {
    return this.pattern.length > 0 && this.pattern.length <= this.length;
  }

  /**
   * The first match starting at or after `from`.
   *
   * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.next
   */
  next(from: number): FindRange | undefined {
    if (from > this.length - this.pattern.length) return undefined;
    const at = this.searched.indexOf(this.pattern, from);
    return at < 0 ? undefined : { start: at, end: at + this.pattern.length };
  }

  /**
   * The last match ending at or before `upTo`.
   *
   * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.previous
   */
  previous(upTo: number): FindRange | undefined {
    if (upTo < this.pattern.length) return undefined;
    const at = this.searched.lastIndexOf(this.pattern, upTo - this.pattern.length);
    return at < 0 ? undefined : { start: at, end: at + this.pattern.length };
  }

  /**
   * Whether `range` stands on its own as a word, when that is asked for. An edge of the pattern
   * that is not a word character needs no boundary: `->Size` is found after any name.
   *
   * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.isWhole
   */
  isWhole(range: FindRange): boolean {
    if (!this.wholeWord) return true;
    const unit = (at: number) => this.string[at] ?? "";
    if (isWordUnit(unit(range.start)) && range.start > 0 && isWordUnit(unit(range.start - 1))) {
      return false;
    }
    if (isWordUnit(unit(range.end - 1)) && range.end < this.length && isWordUnit(unit(range.end))) {
      return false;
    }
    return true;
  }
}

/**
 * A letter, a digit or `_`: what a C name is made of.
 *
 * @upstream Packages/Find/Sources/Find/TextFindContent.swift#Scanner.isWordUnit
 */
export function isWordUnit(unit: string): boolean {
  return unit === "_" || /^[\p{L}\p{M}\p{N}]$/u.test(unit);
}
