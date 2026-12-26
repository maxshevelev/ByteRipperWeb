import type { CRange } from "@/ui/code/codePaneController";

/**
 * Each reflowed comment: its range, where its text starts after `/*`, and where each later
 * paragraph — after a blank line — starts. Every line of it starts where the text of the first one
 * does.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.Comment
 */
export interface ReflowComment {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.Comment.range */
  readonly range: CRange;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.Comment.textStart */
  readonly textStart: number;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.Comment.paragraphs */
  readonly paragraphs: readonly number[];
}

/**
 * What the layout does with a comment's characters.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan
 */
export interface ReflowPlan {
  /**
   * Line breaks laid out as a space.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.joined
   */
  readonly joined: ReadonlySet<number>;
  /**
   * The indent after a joined break: no room at all.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.hidden
   */
  readonly hidden: ReadonlySet<number>;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.Plan.comments */
  readonly comments: readonly ReflowComment[];
}

/**
 * `range` of `text` as it is shown: a joined break a space, a hidden indent nothing.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.shown
 */
function shown(text: string, range: CRange, plan: ReflowPlan): string {
  if (plan.joined.size === 0) return text.slice(range.start, range.start + range.length);
  let out = "";
  for (let index = range.start; index < range.start + range.length; index++) {
    if (plan.hidden.has(index)) continue;
    out += plan.joined.has(index) ? " " : (text[index] ?? "");
  }
  return out;
}

/**
 * The `/* … *\/` comments of `text`, from `ranges` — the C's comments in order; one on a single
 * line too, so every comment reads alike. A blank line inside a comment stays a paragraph break,
 * and a continuation's leading `*` goes with its indent.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow.plan
 */
function plan(text: string, ranges: readonly CRange[]): ReflowPlan {
  const joined = new Set<number>();
  const hidden = new Set<number>();
  const comments: ReflowComment[] = [];
  for (const range of ranges) {
    if (text.length < range.start + range.length) continue;
    if (text[range.start] !== "/" || range.length <= 2 || text[range.start + 1] !== "*") continue;
    const end = range.start + range.length;
    // A continuation line: its indent, and where its words start.
    const words = (after: number): number => {
      let at = after + 1;
      while (at < end && text[at] === " ") at += 1;
      if (at + 1 < end && text[at] === "*" && text[at + 1] !== "/") {
        at += 1;
        while (at < end && text[at] === " ") at += 1;
      }
      return at;
    };
    let textStart = range.start + 2;
    while (textStart < end && (text[textStart] === " " || text[textStart] === "\t")) {
      textStart += 1;
    }
    const paragraphs: number[] = [];
    let previousBlank = false;
    for (let index = range.start; index < end; index++) {
      if (text[index] !== "\n") continue;
      const next = words(index);
      const blank = next < end && text[next] === "\n";
      // The indent goes either way: a continuation joins its line, and a paragraph after a blank
      // line starts where the first line's text does, without a first-line indent.
      for (let at = index + 1; at < next; at++) hidden.add(at);
      if (!blank && !previousBlank) joined.add(index);
      else if (!blank) paragraphs.push(index + 1);
      previousBlank = blank;
    }
    comments.push({ range, textStart, paragraphs });
  }
  return { joined, hidden, comments };
}

/**
 * A `/* … *\/` comment of the C, read as one paragraph: the decompiler breaks a long comment at
 * its own width, and the C shows it as running text in the reader's font, as wide as the code and
 * no wider than the view, its lines starting where `/*` starts.
 *
 * The text itself is never changed: a line break inside the comment is laid out as a space and the
 * indent after it takes no room. So every offset — a link, a find match, the line an instruction
 * maps to, what Copy takes — is the decompiler's own.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflow
 */
export const CodeCommentReflow = {
  /** A plan that changes nothing: a message, which is not code. */
  empty: { joined: new Set(), hidden: new Set(), comments: [] } as ReflowPlan,
  shown,
  plan,
};

/**
 * The fewest columns a reflowed comment keeps for its words.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.commentColumns
 */
export const COMMENT_COLUMNS = 30;

/**
 * The longest line the decompiler writes, in columns: what a reflowed comment is no wider than.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.longestCodeLine
 */
export const LONGEST_CODE_LINE = 100;

/**
 * Whether a `/* … *\/` comment starting at `column` wraps under its own first word: only when that
 * leaves it `COMMENT_COLUMNS` of the code's width. A comment after a long line — a GUID's
 * definition and its `/* at … *\/` — would wrap into a column a character wide: it wraps as the
 * line does instead.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hangsComment
 */
export function hangsComment(column: number): boolean {
  return column + COMMENT_COLUMNS <= LONGEST_CODE_LINE;
}

/** One row of the C as drawn: the stretch `[start, end)` of the text, and how far in it starts. */
export interface CodeRow {
  readonly start: number;
  readonly end: number;
  /** The room before the row's first character, in pixels: a reflowed comment's own indent. */
  readonly indent: number;
}

/** What the rows are measured with. */
export interface CodeRowMetrics {
  /** A column of the code font: the code is monospaced. */
  readonly column: number;
  /** How wide `character` is in the comments' font. */
  readonly commentWidth: (character: string) => number;
  /** The room a row has, in pixels; nothing where the view has not been measured. */
  readonly available?: number | undefined;
}

/**
 * The C cut into the rows it is drawn in. A line of code is a row, as wide as it is; a line break
 * the plan joins is not the end of one, and a paragraph holding a `/* … *\/` comment that hangs
 * wraps at the code's width — or the view's, when that is narrower — every later row starting where
 * the comment's text does, after the code's indent and the `/*`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reflowComments
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflowLayout
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflowLayout.plan
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflowLayout.spaceWidth
 * @upstream-differs the page lays the rows out itself, from the plan and the fonts' widths, as the
 * text view's layout manager and its delegate do; a line of code does not wrap to the view, as
 * the C's other lines do not here, and a comment that does not hang stays on its line. A view
 * narrower than a comment's indent and a few of its characters keeps that much room and scrolls
 * sideways, where the text view would set a column a character wide
 */
export function codeRows(text: string, plan: ReflowPlan, metrics: CodeRowMetrics): CodeRow[] {
  const rows: CodeRow[] = [];
  const column = metrics.column;
  const longest = LONGEST_CODE_LINE * column;
  const available = metrics.available;
  const limit = available === undefined || available <= 0 ? longest : Math.min(longest, available);
  const hanging = hangingComments(text, plan).map(({ comment, lineStart }) => {
    let opening = 0;
    for (let at = comment.range.start; at < comment.textStart; at++) {
      opening += metrics.commentWidth(text[at] ?? " ");
    }
    return { comment, lineStart, indent: (comment.range.start - lineStart) * column + opening };
  });
  // The fewest comment characters a row keeps room for after its indent.
  const leastRoom = MIN_ROW_CHARACTERS * metrics.commentWidth("m");
  const rowLimit = limit;
  // The comments come in order: the one an index may be in is the last starting at or before it.
  const inComment = (index: number): boolean => {
    let low = 0;
    let high = plan.comments.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const range = plan.comments[middle]?.range;
      if (range === undefined) return false;
      if (index < range.start) high = middle - 1;
      else if (index >= range.start + range.length) low = middle + 1;
      else return true;
    }
    return false;
  };
  const width = (index: number): number => {
    if (plan.joined.has(index)) return metrics.commentWidth(" ");
    const code = text.charCodeAt(index);
    // A surrogate pair is one character, measured at its first half.
    if (code >= 0xdc00 && code <= 0xdfff) return 0;
    const character =
      code >= 0xd800 && code <= 0xdbff ? text.slice(index, index + 2) : (text[index] ?? " ");
    const own = inComment(index) ? metrics.commentWidth(character) : column;
    // A comma hard against what follows is drawn a space apart (`CodeColors.attributed`).
    const next = text[index + 1];
    return character === "," && next !== undefined && !/\s/.test(next) ? own + column : own;
  };
  // The hanging comments come in order, as the paragraphs do: one walk down both.
  let pointer = 0;
  let start = 0;
  let next = 0;
  while (start <= text.length) {
    // The paragraph: up to a line break the plan does not join.
    let end = text.indexOf("\n", next);
    if (end === -1) end = text.length;
    if (end < text.length && plan.joined.has(end)) {
      next = end + 1;
      continue;
    }
    const paragraphStart = start;
    const paragraphEnd = end;
    // Past the comments that end before the paragraph; of those that reach it, the last to start
    // on or before its end, as the text view's last paragraph style set over a line wins.
    while (pointer < hanging.length) {
      const range = hanging[pointer]?.comment.range;
      if (range === undefined || range.start + range.length > paragraphStart) break;
      pointer += 1;
    }
    let hang: (typeof hanging)[number] | undefined;
    for (let at = pointer; at < hanging.length; at++) {
      const each = hanging[at];
      if (each === undefined || each.lineStart > paragraphEnd) break;
      hang = each;
    }
    if (hang === undefined) {
      rows.push({ start: paragraphStart, end: paragraphEnd, indent: 0 });
    } else {
      // A paragraph after a blank line starts where the first line's text does.
      const first = paragraphStart > hang.comment.range.start ? hang.indent : 0;
      wrap(paragraphStart, paragraphEnd, first, hang.indent);
    }
    start = end + 1;
    next = start;
  }
  return rows;

  /** Lays `[from, to)` out in rows no wider than the limit, breaking after a space. */
  function wrap(from: number, to: number, first: number, indent: number): void {
    const limit = Math.max(rowLimit, indent + leastRoom);
    let rowStart = from;
    let rowIndent = first;
    let x = first;
    let words = 0;
    let at = from;
    while (at < to) {
      // A word: what runs to the next space shown, and the spaces after it.
      while (at < to && plan.hidden.has(at)) at += 1;
      const wordStart = at;
      let wordWidth = 0;
      while (at < to && !isSpace(at)) {
        if (!plan.hidden.has(at)) wordWidth += width(at);
        at += 1;
      }
      let spaces = 0;
      while (at < to && (isSpace(at) || plan.hidden.has(at))) {
        if (!plan.hidden.has(at)) spaces += width(at);
        at += 1;
      }
      if (wordStart === at) break;
      if (words > 0 && x + wordWidth > limit) {
        rows.push({ start: rowStart, end: wordStart, indent: rowIndent });
        rowStart = wordStart;
        rowIndent = indent;
        x = indent;
        words = 0;
      }
      // A word wider than the room there is is cut where the room ends.
      if (x + wordWidth > limit && wordWidth > 0) {
        let cut = wordStart;
        while (cut < at && !isSpace(cut)) {
          const each = plan.hidden.has(cut) ? 0 : width(cut);
          // Never between the two halves of a surrogate pair.
          const half = text.charCodeAt(cut) >= 0xdc00 && text.charCodeAt(cut) <= 0xdfff;
          if (x + each > limit && cut > rowStart && !half) {
            rows.push({ start: rowStart, end: cut, indent: rowIndent });
            rowStart = cut;
            rowIndent = indent;
            x = indent;
          }
          x += each;
          cut += 1;
        }
        x += spaces;
      } else {
        x += wordWidth + spaces;
      }
      words += 1;
    }
    rows.push({ start: rowStart, end: to, indent: rowIndent });
  }

  function isSpace(index: number): boolean {
    return plan.joined.has(index) || text[index] === " " || text[index] === "\t";
  }
}

/** The fewest characters of a comment a wrapped row keeps room for after its indent. */
const MIN_ROW_CHARACTERS = 8;

/**
 * The comments of `plan` that hang — those with room under their first word — each with the start
 * of the line it begins on, in order. None, and the C's rows do not depend on the view's width.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reflowComments
 */
export function hangingComments(
  text: string,
  plan: ReflowPlan
): { readonly comment: ReflowComment; readonly lineStart: number }[] {
  return plan.comments.flatMap((comment) => {
    const lineStart = text.lastIndexOf("\n", comment.range.start - 1) + 1;
    return hangsComment(comment.range.start - lineStart) ? [{ comment, lineStart }] : [];
  });
}

/**
 * The rows the C's line `line` — of the lines starting at `starts` — is drawn in: one, or every
 * row of a line a long comment wraps, as the text view's band covers every fragment of the
 * string's line. A line a comment joins to the one before shares that one's row.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.drawCurrentLine
 */
export function rowsOfLine(
  rows: readonly CodeRow[],
  starts: readonly number[],
  textLength: number,
  line: number
): { readonly first: number; readonly last: number } {
  const start = starts[line] ?? textLength;
  const end = (starts[line + 1] ?? textLength + 1) - 1;
  return { first: rowOf(rows, start), last: rowOf(rows, Math.max(start, end - 1)) };
}

/**
 * The C's line the current line moves to from `here`: `by` lines on, or the first or the last,
 * of `count` — the string's lines, whatever rows they are drawn in.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.moveCurrentLine
 */
export function movedLine(count: number, here: number, by: number | "first" | "last"): number {
  if (by === "first") return 0;
  if (by === "last") return count - 1;
  return Math.min(Math.max(here + by, 0), count - 1);
}

/** The row holding `offset`, of rows in order. */
export function rowOf(rows: readonly CodeRow[], offset: number): number {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((rows[middle]?.start ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/**
 * The marks the plan lays over the text: a hidden indent drawn as nothing, a joined break drawn as
 * a space, and every comment — `// …` too — in the comments' font.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reflowComments
 * @upstream-differs marks over the runs, which the page's style sets in the comments' font, in
 * place of a font attribute
 */
export function reflowMarks(
  plan: ReflowPlan,
  comments: readonly CRange[]
): { readonly name: string; readonly start: number; readonly length: number }[] {
  const marks: { name: string; start: number; length: number }[] = comments.map((range) => ({
    name: "comment",
    start: range.start,
    length: range.length,
  }));
  for (const index of plan.joined) marks.push({ name: "joined", start: index, length: 1 });
  const hidden = [...plan.hidden].sort((a, b) => a - b);
  for (let at = 0; at < hidden.length; ) {
    const start = hidden[at] ?? 0;
    let length = 1;
    while (hidden[at + length] === start + length) length += 1;
    marks.push({ name: "hidden", start, length });
    at += length;
  }
  return marks;
}
