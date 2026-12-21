import type { CodeToken, CodeTokenKind } from "@/core/codeAnalysis/codeSyntax";
import type { LineDiff, LineDiffRow } from "@/core/codeAnalysis/lineDiff";
import type { CRange } from "@/ui/code/codePaneController";

/**
 * One line of the diff as the pane hands it over: the row, the tokens of the line's code in its
 * function's C, where that line starts in the same text, and which revision's code it is — the one
 * on screen or the one compared with.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffLine
 */
export interface CodeDiffLine {
  readonly row: LineDiffRow;
  readonly tokens: readonly CodeToken[];
  readonly lineStart: number;
  readonly currentSide: boolean;
  /** The line's comments in its function's C, a comment over several lines cut to the line. */
  readonly comments?: readonly CRange[] | undefined;
}

/**
 * A token of the diff as drawn: where it is in the diff's text, the token in its function's C,
 * whose revision it came from.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffToken
 * @upstream-differs the link is the token's own (`token.link`), where upstream's is an index into
 * the text view's table of links
 */
export interface CodeDiffToken {
  readonly range: CRange;
  readonly token: CodeToken;
  readonly currentSide: boolean;
  /**
   * On a line only the current revision has: the earlier revision never read it, whatever
   * `currentSide` says of the lines the two share.
   */
  readonly added: boolean;
}

/**
 * Where a line's code sits in the diff's text, and where that line starts in its function's C:
 * what a place in one is turned into a place in the other by.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffCode
 */
export interface CodeDiffCode {
  readonly range: CRange;
  readonly lineStart: number;
  readonly currentSide: boolean;
}

/**
 * The C of a function against the same function in an earlier revision, as GitHub shows a file's
 * diff: the old line number, the new one, a mark and the line — what only the old review had on
 * red, what only this one has on green, the lines both share as they are. The code is drawn with
 * the artifact's tokens and answers a click as the C does (`CodePaneController.clickDiff`).
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView
 * @upstream-differs the view's state, which `CodeDiffView.tsx` draws a row to a line: the text,
 * the tokens in its coordinates, each row's gutter and tint, the selection and the highlight
 */
export class CodeDiffView {
  /**
   * What the view shows now; undefined while it shows a message.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.shownDiff
   */
  shownDiff: LineDiff | undefined;
  /**
   * Where each row of the shown text begins: what a line saved for the function is found by.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.rowStarts
   */
  rowStarts: number[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.shownTokens */
  shownTokens: CodeDiffToken[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.shownCode */
  shownCode: CodeDiffCode[] = [];
  /**
   * The comments of the diff's text, which are drawn in the comments' font, as in the C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.show
   * @upstream-differs ranges the page's style sets in the comments' font, in place of a font
   * attribute
   */
  shownComments: CRange[] = [];
  /**
   * The diff's text as drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.shownText
   */
  shownText = "";
  /**
   * What stands in the diff's place: why there is nothing to compare.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.placeholderText
   */
  placeholderText: string | undefined;
  /**
   * The stretch selected: a variable's definition gone to, or what the reader selected.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.selectedRange
   */
  selectedRange: CRange = { start: 0, length: 0 };
  /**
   * The ranges highlighted: a name's every occurrence.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.highlightedRanges
   */
  highlightedRanges: CRange[] = [];
  /**
   * The names a click explains, which the pointer marks.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.explainable
   */
  explainable: CRange[] = [];
  /**
   * Where the view is to be scrolled, by row, for the view to do; a new serial for each ask.
   *
   * @upstream-differs the view scrolls, which the pane asks of it
   */
  scrollRequest: { readonly row: number; readonly serial: number } | undefined;
  private scrolls = 0;

  /**
   * How many lines the new text adds and the old one loses.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.counts
   */
  get counts(): { readonly added: number; readonly removed: number } | undefined {
    const diff = this.shownDiff;
    return diff === undefined ? undefined : { added: diff.added, removed: diff.removed };
  }

  /**
   * The diff to show: its rows, and each line's tokens and place in the C it came from. The same
   * text, drawn again, keeps its selection and its highlight; another drops them.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.show
   */
  show(diff: LineDiff, lines: readonly CodeDiffLine[]): void {
    this.shownDiff = diff;
    this.placeholderText = undefined;
    this.rowStarts = [];
    this.shownTokens = [];
    this.shownCode = [];
    this.shownComments = [];
    const oldWidth = Math.max(
      1,
      String(diff.rows.reduce((most, row) => Math.max(most, oldNumber(row) ?? 0), 0)).length
    );
    const newWidth = Math.max(
      1,
      String(diff.rows.reduce((most, row) => Math.max(most, newNumber(row) ?? 0), 0)).length
    );
    const number = (value: number | undefined, width: number): string =>
      (value === undefined ? "" : String(value)).padStart(width, " ");
    let shown = "";
    for (const line of lines) {
      const start = shown.length;
      this.rowStarts.push(start);
      // The gutter and the mark first, in the panel's grey; the code follows with its tokens
      // coloured, as in the C.
      const row = line.row;
      const prefix =
        row.kind === "same"
          ? ` ${number(row.old, oldWidth)}  ${number(row.new, newWidth)}   `
          : row.kind === "removed"
            ? ` ${number(row.old, oldWidth)}  ${" ".repeat(newWidth)} - `
            : ` ${" ".repeat(oldWidth)}  ${number(row.new, newWidth)} + `;
      shown += prefix;
      const codeStart = shown.length;
      shown += row.text;
      this.shownCode.push({
        range: { start: codeStart, length: shown.length - codeStart },
        lineStart: line.lineStart,
        currentSide: line.currentSide,
      });
      // A comment over several lines comes cut by line with each line's newline in it: the line
      // here has none, and the piece is cut to it, not dropped.
      for (const comment of line.comments ?? []) {
        const location = comment.start - line.lineStart;
        const length = Math.min(comment.length, row.text.length - location);
        if (location < 0 || length <= 0) continue;
        this.shownComments.push({ start: codeStart + location, length });
      }
      const added = row.kind === "added";
      for (const token of line.tokens) {
        const range = { start: codeStart + token.start - line.lineStart, length: token.length };
        if (range.start < codeStart || range.start + range.length > shown.length) continue;
        this.shownTokens.push({ range, token, currentSide: line.currentSide, added });
      }
      shown += "\n";
    }
    // A selection and a highlight are places in the text: in another text they would mark
    // whatever came to stand there. The same text, drawn again, keeps its highlight; the
    // selection goes with the text it was made in, as the text view's does when its storage is
    // set again — a diff opened again starts with none.
    const sameText = this.shownText === shown;
    this.shownText = shown;
    this.selectedRange = { start: 0, length: 0 };
    if (!sameText) this.highlightedRanges = [];
  }

  /**
   * Says why there is nothing to compare, in the panel's grey.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.showMessage
   */
  showMessage(message: string): void {
    this.shownDiff = undefined;
    this.shownTokens = [];
    this.shownCode = [];
    this.shownComments = [];
    this.rowStarts = [];
    this.shownText = "";
    this.highlightedRanges = [];
    this.selectedRange = { start: 0, length: 0 };
    this.placeholderText = message;
  }

  /**
   * The tokens as the view draws them: in the diff's coordinates, with their kinds and links.
   *
   * @web-only the runs `lineSegments` cuts a row into
   */
  drawnTokens(): CodeToken[] {
    return this.shownTokens.map(({ range, token }) =>
      token.link === undefined
        ? { start: range.start, length: range.length, kind: token.kind }
        : { start: range.start, length: range.length, kind: token.kind, link: token.link }
    );
  }

  /**
   * The token whose glyphs are under `character`, if one is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.token
   */
  token(character: number): CodeDiffToken | undefined {
    return this.shownTokens.find((each) => inRange(character, each.range));
  }

  /**
   * The place in its function's C of the character `character` is on, and which revision's C
   * that is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.placeInC
   */
  placeInC(
    character: number
  ): { readonly offset: number; readonly currentSide: boolean } | undefined {
    const code = this.shownCode.find((each) => inRange(character, each.range));
    if (code === undefined) return undefined;
    return { offset: code.lineStart + character - code.range.start, currentSide: code.currentSide };
  }

  /**
   * Where the diff shows a span of a revision's C, if a row of it does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.range
   */
  rangeOfC(start: number, length: number, currentSide: boolean): CRange | undefined {
    for (const code of this.shownCode) {
      if (code.currentSide !== currentSide) continue;
      const offset = start - code.lineStart;
      if (offset >= 0 && offset + length <= code.range.length) {
        return { start: code.range.start + offset, length };
      }
    }
    return undefined;
  }

  /** The text under `range`. */
  private word(range: CRange): string | undefined {
    if (range.start + range.length > this.shownText.length) return undefined;
    return this.shownText.slice(range.start, range.start + range.length);
  }

  /**
   * Where the variable `token` names is defined, as its revision reads it: its first occurrence
   * there, since Ghidra writes the parameters in the signature and declares every local at the top
   * of the body. A line only the other revision has is not looked at.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.definition
   */
  definition(token: CodeDiffToken): CRange | undefined {
    const variables: ReadonlySet<CodeTokenKind> = new Set<CodeTokenKind>(["parameter", "local"]);
    if (!variables.has(token.token.kind)) return undefined;
    const word = this.word(token.range);
    if (word === undefined) return undefined;
    return this.shownTokens.find(
      (candidate) =>
        variables.has(candidate.token.kind) &&
        (token.currentSide ? candidate.currentSide : !candidate.added) &&
        this.word(candidate.range) === word
    )?.range;
  }

  /**
   * The tokens of the diff that read like `token`: the same word of the same kind, from either
   * side.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.occurrences
   */
  occurrences(token: CodeDiffToken): CRange[] {
    const word = this.word(token.range);
    if (word === undefined) return [];
    return this.shownTokens
      .filter(
        (candidate) =>
          candidate.token.kind === token.token.kind && this.word(candidate.range) === word
      )
      .map((candidate) => candidate.range);
  }

  /**
   * Selects `range` and brings it into view.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.select
   */
  select(range: CRange): void {
    if (range.start + range.length > this.shownText.length) return;
    this.selectedRange = range;
    this.scrollTo(this.rowOf(range.start));
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.highlight */
  highlight(ranges: CRange[]): void {
    this.highlightedRanges = ranges;
  }

  /** The row holding `character` of the text. */
  rowOf(character: number): number {
    let row = 0;
    this.rowStarts.forEach((start, at) => {
      if (start <= character) row = at;
    });
    return row;
  }

  // MARK: - Lines

  /**
   * The new revision's line at the top of the view, counted from zero, when row `top` is the
   * first on screen — the line the C would call its own, so a place kept in the code is the same
   * place in the comparison. Undefined while the view shows no diff, and while the rows there
   * belong to the old side alone: there is no line of the function under them.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.topNewLine
   * @upstream-differs the row at the top is the view's, given; a row is a line high
   */
  topNewLine(top: number): number | undefined {
    const diff = this.shownDiff;
    if (diff === undefined) return undefined;
    for (let row = Math.max(0, top); row < diff.rows.length; row++) {
      const line = newNumber(diff.rows[row]);
      if (line !== undefined) return line - 1;
    }
    return undefined;
  }

  /**
   * Reads the diff from the row that shows `line` of the new revision. A line the diff no longer
   * has — a function that came back shorter — shows its last part instead of an empty view below
   * the text.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.scroll
   */
  scrollToNewLine(line: number): void {
    const diff = this.shownDiff;
    if (diff === undefined) return;
    if (line <= 0) {
      this.scrollTo(0);
      return;
    }
    const row = diff.rows.findIndex((each) => (newNumber(each) ?? 0) >= line + 1);
    // The last row, which the view keeps inside the text it has.
    this.scrollTo(row < 0 ? Number.MAX_SAFE_INTEGER : row);
  }

  private scrollTo(row: number): void {
    this.scrollRequest = { row, serial: ++this.scrolls };
  }
}

/** Whether `character` is inside `range`. */
const inRange = (character: number, range: CRange): boolean =>
  character >= range.start && character < range.start + range.length;

/** @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.oldNumber */
export function oldNumber(row: LineDiffRow | undefined): number | undefined {
  return row === undefined || row.kind === "added" ? undefined : row.old;
}

/** @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.newNumber */
export function newNumber(row: LineDiffRow | undefined): number | undefined {
  return row === undefined || row.kind === "removed" ? undefined : row.new;
}
