import { describe, expect, it } from "vitest";
import {
  CodeCommentReflow,
  codeRows,
  hangingComments,
  hangsComment,
  movedLine,
  reflowMarks,
  rowOf,
  rowsOfLine,
} from "@/ui/code/codeCommentReflow";
import { commentRanges } from "@/ui/code/codePaneController";
import { lineStarts } from "@/ui/code/codeText";

const c = `{
  x = 1;
  /* Step 2: in S5 (0x55) or G3 (0x66) on battery, that is ACIN_R (GPB0) low
     (GPIO_GPDRB bit 0 = 0), call FUN_ram_00020cbe(0x3C); what it does is not
     established. */
  y = 2; /* one line */
}`;

/** A column of the code 8 wide, a character of the comments' smaller type 3. */
const metrics = (available?: number) => ({
  column: 8,
  commentWidth: () => 3,
  available,
});

describe("a long comment of the C, read as one paragraph", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowTests.testAMultiLineCommentIsJoinedAndAOneLineCommentReadsAlike
  it("joins a comment over several lines, and reads a one-line comment alike", () => {
    const plan = CodeCommentReflow.plan(c, commentRanges(c));
    expect(plan.comments.length).toBe(2);
    expect(plan.comments[0]?.textStart).toBe(c.indexOf("Step 2"));
    expect(plan.joined.size).toBe(2);
    const firstBreak = Math.min(...plan.joined);
    expect(c[firstBreak]).toBe("\n");
    expect(plan.hidden.size).toBe(10);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowTests.testABlankLineStaysAParagraphBreakAndAStarGoesWithTheIndent
  it("keeps a blank line a paragraph break, and takes a star with the indent", () => {
    const text = "/* first\n * second\n\n   third */";
    const plan = CodeCommentReflow.plan(text, commentRanges(text));
    expect([...plan.joined]).toEqual([8]);
    expect([...plan.hidden].sort((a, b) => a - b)).toEqual([9, 10, 11, 20, 21, 22]);
    expect(plan.comments[0]?.paragraphs).toEqual([20]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowTests.testTheCommentWrapsToTheWidthAndTheTextIsUnchanged
  it("wraps the comment to the width, and leaves the text as it was", () => {
    const plan = CodeCommentReflow.plan(c, commentRanges(c));
    const wide = codeRows(c, plan, metrics(3000));
    const narrow = codeRows(c, plan, metrics(300));
    expect(wide.length).toBe(5);
    expect(narrow.length).toBeGreaterThan(wide.length);
    // Every row after the first starts where the comment's words do.
    const comment = narrow.filter(
      (row) => row.start > c.indexOf("/* Step") && row.start < c.indexOf("\n  y =")
    );
    expect(comment.length).toBeGreaterThan(0);
    for (const row of comment) expect(row.indent).toBe(2 * 8 + 3 * 3);
    // The rows cover the text, each character once.
    expect(narrow[0]?.start).toBe(0);
    for (let at = 1; at < narrow.length; at++) {
      expect((narrow[at]?.start ?? 0) >= (narrow[at - 1]?.end ?? 0)).toBe(true);
    }
    expect(narrow.at(-1)?.end).toBe(c.length);
  });

  it("finds the row an offset is on", () => {
    const plan = CodeCommentReflow.plan(c, commentRanges(c));
    const rows = codeRows(c, plan, metrics(3000));
    expect(rowOf(rows, 0)).toBe(0);
    expect(rowOf(rows, c.indexOf("established"))).toBe(2);
    expect(rowOf(rows, c.indexOf("y = 2"))).toBe(3);
  });

  it("marks the hidden indents, the joined breaks and every comment", () => {
    const text = "/* first\n * second */\n// why";
    const plan = CodeCommentReflow.plan(text, commentRanges(text));
    const marks = reflowMarks(plan, commentRanges(text));
    expect(marks).toEqual([
      { name: "comment", start: 0, length: 21 },
      { name: "comment", start: 22, length: 6 },
      { name: "joined", start: 8, length: 1 },
      { name: "hidden", start: 9, length: 3 },
    ]);
  });
});

describe("a reflowed comment as it is shown", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowShownTests.testAPlateKeepsItsParagraphsAndCopiesAsShown
  it("keeps a plate's paragraphs, and copies as it is shown", () => {
    const text =
      "\n/* First line of a plate\n   goes on here.\n   \n   Second paragraph\n   ends. */\n\nvoid F(void)";
    const plan = CodeCommentReflow.plan(text, commentRanges(text));
    expect(CodeCommentReflow.shown(text, { start: 0, length: text.length }, plan)).toBe(
      "\n/* First line of a plate goes on here.\n\nSecond paragraph ends. */\n\nvoid F(void)"
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowShownTests.testACommentFarRightWrapsAsItsLineDoes
  it("lets a comment far to the right wrap as its line does", () => {
    expect(hangsComment(0)).toBe(true);
    expect(hangsComment(70)).toBe(true);
    expect(hangsComment(71)).toBe(false);
    expect(hangsComment(140)).toBe(false);
  });
});

describe("the current line over the rows", () => {
  const text = `{\n  x = 1;\n  /* one two three four five six seven\n     eight nine ten eleven twelve */\n  y = 2;\n}`;
  const plan = CodeCommentReflow.plan(text, commentRanges(text));
  const starts = lineStarts(text);
  const commentLine = 2;

  it("spans every row a wrapped line of the C is drawn in", () => {
    const rows = codeRows(text, plan, metrics(90));
    const { first, last } = rowsOfLine(rows, starts, text.length, commentLine);
    expect(last).toBeGreaterThan(first);
    expect(rows[first]?.start).toBe(starts[commentLine]);
    // The line the comment joins to it shares its rows; the code after it has a row of its own.
    const joined = rowsOfLine(rows, starts, text.length, commentLine + 1);
    expect(joined.first).toBe(last);
    expect(rowsOfLine(rows, starts, text.length, commentLine + 2).first).toBe(joined.last + 1);
  });

  it("steps by the lines of the C, not by rows", () => {
    expect(movedLine(starts.length, commentLine, 1)).toBe(commentLine + 1);
    expect(movedLine(starts.length, commentLine, -1)).toBe(commentLine - 1);
    expect(movedLine(starts.length, commentLine, 99)).toBe(starts.length - 1);
    expect(movedLine(starts.length, commentLine, "first")).toBe(0);
    expect(movedLine(starts.length, commentLine, "last")).toBe(starts.length - 1);
  });

  it("stays on its line when the width changes", () => {
    const lineEnd = (starts[commentLine + 1] ?? 0) - 1;
    const spans = [90, 3000].map((width) => {
      const rows = codeRows(text, plan, metrics(width));
      const { first, last } = rowsOfLine(rows, starts, text.length, commentLine);
      // Its rows cover the line, and no more of the C than the rows the line is drawn in.
      expect(rows[first]?.start).toBe(starts[commentLine]);
      expect(rows[last]?.end ?? 0).toBeGreaterThanOrEqual(lineEnd);
      expect(rows[last]?.start ?? 0).toBeLessThan(lineEnd);
      return last - first + 1;
    });
    expect(spans[0]).toBeGreaterThan(spans[1] ?? 0);
  });
});

describe("the hanging comments walked once", () => {
  // Code, comments over several lines, one-line comments, two on one line, one far to the right,
  // and a plate with a blank line.
  const text = [
    "/* plate one two three\n   four five\n\n   six seven eight */",
    "void F(void)",
    "{",
    "  a = 1; /* first */ b = 2; /* second one two three four five six */",
    `  ${"x".repeat(80)}; /* far to the right of the code */`,
    "  /* alpha beta\n     gamma delta */",
    "  c = 3; // why",
    "}",
  ].join("\n");
  const plan = CodeCommentReflow.plan(text, commentRanges(text));

  it("lays every paragraph out under the last hanging comment that reaches it", () => {
    const rows = codeRows(text, plan, metrics(160));
    const hanging = hangingComments(text, plan);
    // The rows cover the text in order.
    expect(rows[0]?.start).toBe(0);
    expect(rows.at(-1)?.end).toBe(text.length);
    for (let at = 1; at < rows.length; at++) {
      expect((rows[at]?.start ?? 0) >= (rows[at - 1]?.end ?? 0)).toBe(true);
    }
    for (const row of rows) {
      if (row.indent === 0) continue;
      // Found again the slow way: of the hanging comments reaching the row's paragraph, the last.
      const paragraphStart = text.lastIndexOf("\n", row.start - 1) + 1;
      const reaching = hanging.filter(
        ({ comment, lineStart }) =>
          lineStart <= row.start && comment.range.start + comment.range.length > paragraphStart
      );
      const last = reaching.at(-1);
      expect(last, text.slice(row.start, row.end)).toBeDefined();
      const column = (last?.comment.range.start ?? 0) - (last?.lineStart ?? 0);
      const opening = ((last?.comment.textStart ?? 0) - (last?.comment.range.start ?? 0)) * 3;
      expect(row.indent).toBe(column * 8 + opening);
    }
    // Two comments on one line: the second's indent wins.
    const second = text.indexOf("/* second");
    const lineStart = text.lastIndexOf("\n", second) + 1;
    const wrapped = rows.filter(
      (row) => row.start > second && row.start < text.indexOf("\n", second)
    );
    expect(wrapped.length).toBeGreaterThan(0);
    for (const row of wrapped) expect(row.indent).toBe((second - lineStart) * 8 + 3 * 3);
    // The comment far to the right stays on its line.
    const far = text.indexOf("  xxx");
    expect(
      rows.filter((row) => row.start >= far && row.start < text.indexOf("\n", far))
    ).toHaveLength(1);
  });
});
