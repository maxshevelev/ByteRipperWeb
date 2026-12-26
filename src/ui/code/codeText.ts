import type { CodeLink, CodeToken, CodeTokenKind } from "@/core/codeAnalysis/codeSyntax";

/**
 * A run of a line of code drawn one way: its text, the token's kind and link when one covers it,
 * whether it is a comma set apart from what follows, and the marks laid over it.
 */
export interface CodeSegment {
  /** Where the run starts in the whole text, in UTF-16 units. */
  readonly start: number;
  readonly text: string;
  readonly kind?: CodeTokenKind | undefined;
  /** The token's link, and the token's own range, which a click follows from. */
  readonly link?: CodeLink | undefined;
  readonly token?: { readonly start: number; readonly length: number } | undefined;
  /**
   * A comma hard against what follows it, set a space apart as upstream's kern does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeColors.swift#CodeColors.attributed
   */
  readonly spacedComma?: boolean | undefined;
  /** The names of the marks over the run: the selection, the flash. */
  readonly marks: readonly string[];
}

/** One line of code: where it starts, and its runs. */
export interface CodeTextLine {
  readonly start: number;
  readonly segments: readonly CodeSegment[];
}

/** A range of the text marked over its tokens: the selection, a flash. */
export interface CodeMark {
  readonly name: string;
  readonly start: number;
  readonly length: number;
}

/** Where each line of `text` starts. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return starts;
}

/** The line holding `offset` of a text whose lines start at `starts`. */
export function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The runs of the line `[from, to)` of `text`: cut wherever a token, a mark or a comma begins or
 * ends, each run drawn as the last token over it says — a later token is laid over an earlier
 * one, as upstream's attributes are.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeColors.swift#CodeColors.attributed
 * @upstream-differs the runs of one line at a time, which the page draws only while on screen
 */
export function lineSegments(
  text: string,
  from: number,
  to: number,
  tokens: readonly CodeToken[],
  marks: readonly CodeMark[] = [],
  spacedCommas = false
): CodeSegment[] {
  if (to <= from) return [];
  const over = tokens.filter(
    (token) => token.start < to && token.start + token.length > from && token.length > 0
  );
  const marked = marks.filter((mark) => mark.start < to && mark.start + mark.length > from);
  const cuts = new Set<number>([from, to]);
  const cut = (at: number) => {
    if (at > from && at < to) cuts.add(at);
  };
  for (const token of over) {
    cut(token.start);
    cut(token.start + token.length);
  }
  for (const mark of marked) {
    cut(mark.start);
    cut(mark.start + mark.length);
  }
  if (spacedCommas) {
    for (let at = text.indexOf(",", from); at !== -1 && at < to; at = text.indexOf(",", at + 1)) {
      cut(at);
      cut(at + 1);
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const segments: CodeSegment[] = [];
  for (let at = 0; at + 1 < sorted.length; at++) {
    const start = sorted[at] ?? from;
    const end = sorted[at + 1] ?? to;
    let token: CodeToken | undefined;
    for (const each of over) {
      if (each.start <= start && each.start + each.length >= end) token = each;
    }
    const piece = text.slice(start, end);
    const next = text[end];
    segments.push({
      start,
      text: piece,
      kind: token?.kind,
      link: token?.link,
      token: token === undefined ? undefined : { start: token.start, length: token.length },
      spacedComma:
        spacedCommas && piece === "," && next !== undefined && !/\s/.test(next) ? true : undefined,
      marks: marked
        .filter((mark) => mark.start <= start && mark.start + mark.length >= end)
        .map((mark) => mark.name),
    });
  }
  return segments;
}

/**
 * Whether a token is drawn bold: a keyword, a mnemonic.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeColors.swift#CodeColors.isBold
 */
export function isBold(kind: CodeTokenKind | undefined): boolean {
  return kind === "keyword" || kind === "mnemonic";
}
