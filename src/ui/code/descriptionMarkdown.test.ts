import { describe, expect, it } from "vitest";
import {
  plainDescription,
  renderDescription,
  sectionAt,
  topInScroller,
} from "@/ui/code/codeDescription";
import { type MarkdownBlock, parseInline, parseMarkdown } from "@/ui/code/descriptionMarkdown";

/** The text of a block's runs, its children's in turn. */
const words = (blocks: readonly MarkdownBlock[]): string =>
  blocks
    .map((block) => {
      switch (block.kind) {
        case "paragraph":
        case "heading":
          return block.runs.map((run) => run.text).join("");
        case "codeBlock":
          return block.text;
        case "blockQuote":
          return words(block.children);
        case "list":
          return block.items.map(words).join("|");
        case "table":
          return block.rows
            .map((row) => row.map((cell) => cell.map((run) => run.text).join("")))
            .join(";");
        default:
          return "";
      }
    })
    .join("/");

describe("the description's Markdown", () => {
  it("reads headings with and without their closing #s", () => {
    expect(parseMarkdown("## Flow ##")).toEqual([
      expect.objectContaining({ kind: "heading", level: 2 }),
    ]);
    expect(words(parseMarkdown("## Flow ##"))).toBe("Flow");
    expect(words(parseMarkdown("# C#"))).toBe("C#");
    expect(words(parseMarkdown("# #"))).toBe("");
    expect(words(parseMarkdown("# a #  "))).toBe("a");
  });

  it("breaks a line after two spaces, and runs it on after one", () => {
    expect(
      parseInline("a  \nb")
        .map((run) => run.text)
        .join("")
    ).toBe("a\u2028b");
    expect(
      parseInline("a \nb")
        .map((run) => run.text)
        .join("")
    ).toBe("a b");
  });

  it("matches emphasis, links and code as CommonMark does", () => {
    const runs = parseInline("*a* **b** _c_ ~~d~~ `e` [f](0x220) [g] (h)");
    expect(runs.find((run) => run.text === "a")?.emphasized).toBe(true);
    expect(runs.find((run) => run.text === "b")?.strong).toBe(true);
    expect(runs.find((run) => run.text === "c")?.emphasized).toBe(true);
    expect(runs.find((run) => run.text === "d")?.strikethrough).toBe(true);
    expect(runs.find((run) => run.text === "e")?.code).toBe(true);
    expect(runs.find((run) => run.text === "f")?.link).toBe("0x220");
    expect(runs.map((run) => run.text).join("")).toBe("a b c d e f [g] (h)");
    // A bracket in code does not close a link's text.
    expect(parseInline("[a `]` b](x)")[0]?.link).toBe("x");
    expect(parseInline("[[a](x)](y)").map((run) => run.link)).toEqual(["x"]);
    expect(parseInline("*a **b** c*").map((run) => [run.text, run.strong])).toEqual([
      ["a ", false],
      ["b", true],
      [" c", false],
    ]);
  });

  it("reads lists in lists, quotes and tables", () => {
    expect(words(parseMarkdown("- a\n  - b\n- c"))).toBe("a/b|c");
    expect(words(parseMarkdown("> a\nb"))).toBe("a b");
    expect(words(parseMarkdown("| a | b |\n|---|---|\n| c | d |"))).toBe("a,b;c,d");
  });

  /** How long parsing `markdown` takes, in milliseconds. */
  const timed = (markdown: string): number => {
    const start = performance.now();
    renderDescription(markdown, {});
    return performance.now() - start;
  };

  // A scan that is quadratic takes seconds at this length, a linear one milliseconds: the budget
  // sits between the two, wide enough for a machine running the whole suite at once.
  const budget = 2000;

  it("reads a pathological text of 80 000 characters in linear time", () => {
    const n = 80_000;
    const texts = {
      closingHashes: `# a${" ".repeat(n)}#a`,
      spacesBeforeABreak: `a${" ".repeat(n)}b\nc`,
      bracketsNeverClosed: "[".repeat(n),
      imagesNeverClosed: "![".repeat(n / 2),
      linkTailsNeverClosed: "[a](".repeat(n / 4),
      destinationsNeverEnded: "[a](x".repeat(n / 5),
      parenthesesInADestination: `[a](${"(".repeat(n)}`,
      underscores: "_a ".repeat(n / 3),
      mixedDelimiters: "*_".repeat(n / 2),
      emphasisMatched: "*a* ".repeat(n / 4),
      backticks: "`a``".repeat(n / 4),
      nestedLinks: `${"[".repeat(n / 5)}a${"](x)".repeat(n / 5)}`,
    };
    for (const [name, text] of Object.entries(texts)) {
      expect([name, timed(text) < budget]).toEqual([name, true]);
    }
  });

  it("reads blocks nested deeper than any review as text, without running out of stack", () => {
    const quotes = `${">".repeat(5000)} deep`;
    expect(() => parseMarkdown(quotes)).not.toThrow();
    expect(words(parseMarkdown(quotes))).toContain("deep");
    const items = `${"- ".repeat(5000)}deep`;
    expect(() => parseMarkdown(items)).not.toThrow();
    expect(words(parseMarkdown(items))).toContain("deep");
    expect(timed(quotes)).toBeLessThan(budget);
    expect(timed(items)).toBeLessThan(budget);
    // A quote a few levels deep is still a quote.
    expect(parseMarkdown("> > > a")[0]?.kind).toBe("blockQuote");
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.render
  it("shows a text it cannot read as written", () => {
    const shown = plainDescription("# A\n\n*b*");
    expect(shown.text).toBe("# A\n\n*b*");
    expect(shown.paragraphs.map((paragraph) => paragraph.start)).toEqual([0, 4, 5]);
    expect(shown.paragraphs[2]?.runs[0]?.emphasized).toBe(false);
  });
});

describe("the column of the description's sections", () => {
  it("measures a heading from the top of the scrolled text, whatever box stands between", () => {
    const box = (top: number) => ({ getBoundingClientRect: () => ({ top }) });
    const scroller = { ...box(100), scrollTop: 400, clientTop: 0 };
    // Drawn 20 pixels under the view's top while scrolled by 400: 420 into the text.
    expect(topInScroller(box(120), scroller)).toBe(420);
    expect(topInScroller(box(-50), { ...scroller, clientTop: 1 })).toBe(249);
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.currentSection
  it("takes the last section whose heading stands at or above the point read", () => {
    const tops = [0, 420, 900];
    expect(sectionAt(tops, 10)).toBe(0);
    expect(sectionAt(tops, 420)).toBe(1);
    expect(sectionAt(tops, 899)).toBe(1);
    expect(sectionAt(tops, 5000)).toBe(2);
  });
});
