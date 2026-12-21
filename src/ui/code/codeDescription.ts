import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { L } from "@/core/localization/localization";
import { type MarkdownBlock, type MarkdownRun, parseMarkdown } from "@/ui/code/descriptionMarkdown";

/** A stretch of the description's text, in UTF-16 units. */
export interface DescriptionRange {
  readonly start: number;
  readonly length: number;
}

/**
 * Where a link of the description goes: a place in the code, or a page on the web.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.linkScheme
 * @upstream-differs a value, where upstream's is a `code-address:` URL or the web's own
 */
export type DescriptionLink =
  | { readonly kind: "code"; readonly address: CodeAddress }
  | { readonly kind: "web"; readonly url: string };

/** A run of a paragraph: its text, where it stands in the whole text, and how it is set. */
export interface DescriptionRun {
  readonly start: number;
  readonly text: string;
  readonly strong: boolean;
  readonly emphasized: boolean;
  readonly strikethrough: boolean;
  /** Code inside running text: monospaced, a little smaller, on the code's background. */
  readonly code: boolean;
  readonly link?: DescriptionLink | undefined;
}

/**
 * A paragraph of the drawn description, as upstream sets each block: its kind, where the block
 * stands — in lists, in a quote, in a table — and the space round it, in units of the text's size.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.render
 * @upstream-differs the paragraph style as a value the view sets in CSS, where upstream's is an
 * `NSParagraphStyle`; a table cell names its table, row and column for the page's table
 */
export interface DescriptionParagraph {
  /** Where the paragraph starts in the whole text: its marker, or its first run. */
  readonly start: number;
  readonly kind: "text" | "heading" | "code" | "cell";
  /** A heading's level, 1 to 6. */
  readonly level?: number | undefined;
  /** How far in the paragraph's lines stand: the lists it is in, and a quote. */
  readonly indent: number;
  /** An item's marker, hung in the margin before its first paragraph: `1.`, `•` or `◦`. */
  readonly marker?: { readonly text: string; readonly ordered: boolean } | undefined;
  readonly quoted: boolean;
  readonly spaceBefore: number;
  readonly spaceAfter: number;
  /** A table cell's table, row and column; row 0 is the header. */
  readonly cell?:
    | {
        readonly table: number;
        readonly row: number;
        readonly column: number;
        readonly columns: number;
      }
    | undefined;
  readonly runs: readonly DescriptionRun[];
}

/**
 * A heading of the description, and where it stands in the text.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.Section
 */
export interface DescriptionSection {
  readonly title: string;
  readonly level: number;
  readonly range: DescriptionRange;
}

/** The description as drawn: its paragraphs, and its text as the reader selects and searches it. */
export interface DescriptionDocument {
  readonly paragraphs: readonly DescriptionParagraph[];
  readonly text: string;
}

const EMPTY: DescriptionDocument = { paragraphs: [], text: "" };

/** A leaf block of the document with what it stands in, outermost last, as Foundation's intents. */
type Component =
  | { readonly kind: "list"; readonly ordered: boolean }
  | { readonly kind: "item"; readonly id: number; readonly ordinal: number }
  | { readonly kind: "quote" }
  | { readonly kind: "table"; readonly id: number; readonly columns: number }
  | { readonly kind: "row"; readonly index: number };

type Leaf =
  | { readonly kind: "text"; readonly runs: readonly MarkdownRun[] }
  | { readonly kind: "heading"; readonly level: number; readonly runs: readonly MarkdownRun[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "cell"; readonly column: number; readonly runs: readonly MarkdownRun[] };

/** Every leaf of the blocks in order, each with its containers, innermost first. */
function leaves(
  blocks: readonly MarkdownBlock[],
  around: readonly Component[],
  out: { leaf: Leaf; components: readonly Component[] }[],
  ids: { next: number }
): void {
  for (const block of blocks) {
    switch (block.kind) {
      case "paragraph":
        out.push({ leaf: { kind: "text", runs: block.runs }, components: around });
        break;
      case "heading":
        out.push({
          leaf: { kind: "heading", level: block.level, runs: block.runs },
          components: around,
        });
        break;
      case "codeBlock":
        out.push({ leaf: { kind: "code", text: block.text }, components: around });
        break;
      case "thematicBreak":
        // A rule has no text: nothing is drawn of it.
        break;
      case "blockQuote":
        leaves(block.children, [{ kind: "quote" }, ...around], out, ids);
        break;
      case "list": {
        const list: Component = { kind: "list", ordered: block.ordered };
        block.items.forEach((item, index) => {
          const id = ids.next++;
          leaves(
            item,
            [{ kind: "item", id, ordinal: block.start + index }, list, ...around],
            out,
            ids
          );
        });
        break;
      }
      case "table": {
        const table: Component = { kind: "table", id: ids.next++, columns: block.columns };
        block.rows.forEach((row, index) => {
          row.forEach((cell, column) => {
            out.push({
              leaf: { kind: "cell", column, runs: cell },
              components: [{ kind: "row", index }, table, ...around],
            });
          });
        });
        break;
      }
    }
  }
}

/** What resolves a name or an address of the description to the code. */
export interface DescriptionResolvers {
  /** What a function's name written as code links to: its entry, or nothing. */
  readonly resolveName?: ((name: string) => CodeAddress | undefined) | undefined;
  /** Whether the code holds an address: a function's entry or an instruction. */
  readonly resolvesAddress?: ((address: CodeAddress) => boolean) | undefined;
}

/**
 * What a link's target is: an address in the code, a function by name, a page on the web, or
 * nothing to follow — a file path, a relative name.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.linkURL
 */
export function descriptionLinkTarget(
  written: string,
  resolvers: DescriptionResolvers
): DescriptionLink | undefined {
  let target = written;
  try {
    target = decodeURIComponent(written);
  } catch {
    // Not percent-encoded as a whole: as it is.
  }
  if (target.toLowerCase().startsWith("0x")) {
    const address = CodeAddress.fromHex(target);
    if (address !== undefined) return { kind: "code", address };
  }
  const named = resolvers.resolveName?.(target);
  if (named !== undefined) return { kind: "code", address: named };
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(target)?.[1]?.toLowerCase();
  if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") return undefined;
  return URL.canParse(target) ? { kind: "web", url: target } : undefined;
}

/**
 * A function's name, or an address the code holds, written as code.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.codeTarget
 */
export function descriptionCodeTarget(
  code: string,
  resolvers: DescriptionResolvers
): CodeAddress | undefined {
  let name = code.replace(/^[ \t]+|[ \t]+$/g, "");
  if (name.endsWith("()")) name = name.slice(0, -2);
  if (name.toLowerCase().startsWith("0x")) {
    const address = CodeAddress.fromHex(name);
    if (address !== undefined && resolvers.resolvesAddress?.(address) === true) return address;
  }
  if (name === "" || !/^[\p{L}\p{N}_]+$/u.test(name)) return undefined;
  return resolvers.resolveName?.(name);
}

/**
 * The Markdown set as the description's document: each block a paragraph whose style comes from
 * where the block stands — a heading, an item of a list inside a list, a cell of a table — each
 * run's emphasis, code and link on top. Paragraphs stand one to a line of the text.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.render
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.inline
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.paragraph
 * @upstream-differs the Markdown read by `parseMarkdown`, Foundation's parser being Apple's; the
 * fonts and the paragraph's measures are the view's, the values here in units of the text's size
 */
export function renderDescription(
  markdown: string,
  resolvers: DescriptionResolvers
): DescriptionDocument {
  let blocks: ReturnType<typeof parseMarkdown>;
  try {
    blocks = parseMarkdown(markdown);
  } catch {
    // Markdown that cannot be read is shown as the text it is, as upstream's view shows it.
    return plainDescription(markdown);
  }
  const all: { leaf: Leaf; components: readonly Component[] }[] = [];
  leaves(blocks, [], all, { next: 1 });
  const paragraphs: DescriptionParagraph[] = [];
  let text = "";
  let lastWasList = false;
  let lastWasTable = false;
  const markedItems = new Set<number>();
  for (const { leaf, components } of all) {
    const content = leaf.kind === "code" ? leaf.text : leaf.runs.map((run) => run.text).join("");
    // A block with no text has no run to draw, as none of Foundation's has.
    if (content === "") continue;
    if (text !== "") text += "\n";
    const start = text.length;
    const lists = components.filter((each) => each.kind === "list");
    const inTable = leaf.kind === "cell";
    const quoted = components.some((each) => each.kind === "quote");
    let indent = lists.length * 1.6 + (quoted ? 1 : 0);
    let spaceBefore = 0;
    let spaceAfter = 0.6;
    if ((lastWasList && lists.length === 0) || (lastWasTable && !inTable)) spaceBefore = 0.6;
    lastWasList = lists.length > 0;
    lastWasTable = inTable;
    let cell: DescriptionParagraph["cell"];
    if (leaf.kind === "heading") {
      spaceBefore = start === 0 ? 0 : leaf.level <= 2 ? 1.1 : 0.7;
      spaceAfter = leaf.level <= 1 ? 0.5 : 0.3;
    } else if (leaf.kind === "cell") {
      const row = components.find((each) => each.kind === "row");
      const table = components.find((each) => each.kind === "table");
      cell = {
        table: table?.kind === "table" ? table.id : 0,
        row: row?.kind === "row" ? row.index : 0,
        column: leaf.column,
        columns: table?.kind === "table" ? Math.max(1, table.columns) : 1,
      };
      // A cell's style is its block's alone.
      indent = 0;
      spaceBefore = 0;
      spaceAfter = 0;
    }
    // An item's first paragraph carries its marker, hung in the margin; what else the item holds
    // is indented under its text.
    let marker: DescriptionParagraph["marker"];
    const item = components[0];
    if (item?.kind === "item" && !markedItems.has(item.id)) {
      markedItems.add(item.id);
      const list = components[1];
      const ordered = list?.kind === "list" && list.ordered;
      marker = { text: ordered ? `${item.ordinal}.` : lists.length % 2 === 1 ? "•" : "◦", ordered };
      spaceAfter = 0.15;
      text += `${marker.text}\t`;
    } else if (lists.length > 0) {
      spaceAfter = 0.15;
    }
    const runs: DescriptionRun[] = [];
    if (leaf.kind === "code") {
      runs.push({
        start: text.length,
        text: leaf.text,
        strong: false,
        emphasized: false,
        strikethrough: false,
        code: false,
      });
      text += leaf.text;
    } else {
      for (const run of leaf.runs) {
        let link: DescriptionLink | undefined;
        if (run.code) {
          const address = descriptionCodeTarget(run.text, resolvers);
          if (address !== undefined) link = { kind: "code", address };
        }
        const written =
          run.link === undefined ? undefined : descriptionLinkTarget(run.link, resolvers);
        if (written !== undefined) link = written;
        runs.push({
          start: text.length,
          text: run.text,
          strong: run.strong,
          emphasized: run.emphasized,
          strikethrough: run.strikethrough,
          code: run.code,
          link,
        });
        text += run.text;
      }
    }
    paragraphs.push({
      start,
      kind: leaf.kind === "text" ? "text" : leaf.kind,
      level: leaf.kind === "heading" ? leaf.level : undefined,
      indent,
      marker,
      quoted,
      spaceBefore,
      spaceAfter,
      cell,
      runs,
    });
  }
  return { paragraphs, text };
}

/**
 * A description the parser could not read: its text as written, a paragraph to a line, in the
 * body's font with no links.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.render
 */
export function plainDescription(markdown: string): DescriptionDocument {
  const paragraphs: DescriptionParagraph[] = [];
  let start = 0;
  for (const line of markdown.split("\n")) {
    paragraphs.push({
      start,
      kind: "text",
      level: undefined,
      indent: 0,
      marker: undefined,
      quoted: false,
      spaceBefore: 0,
      spaceAfter: 0,
      cell: undefined,
      runs:
        line === ""
          ? []
          : [
              {
                start,
                text: line,
                strong: false,
                emphasized: false,
                strikethrough: false,
                code: false,
              },
            ],
    });
    start += line.length + 1;
  }
  return { paragraphs, text: markdown };
}

/**
 * The headings of a drawn description. A heading alone at the top of the document is its title,
 * the module's name: the sections are what stands under it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.readSections
 * @upstream-differs no heading only a compared revision had to leave out: the comparison is 8h's
 */
export function descriptionSections(document: DescriptionDocument): DescriptionSection[] {
  const found: DescriptionSection[] = [];
  for (const paragraph of document.paragraphs) {
    if (paragraph.kind !== "heading" || paragraph.runs.length === 0) continue;
    const first = paragraph.runs[0];
    const last = paragraph.runs[paragraph.runs.length - 1];
    if (first === undefined || last === undefined) continue;
    const range = { start: first.start, length: last.start + last.text.length - first.start };
    const title = document.text.slice(range.start, range.start + range.length).trim();
    if (title !== "") found.push({ title, level: paragraph.level ?? 1, range });
  }
  const first = found[0];
  if (first !== undefined && !found.slice(1).some((each) => each.level <= first.level)) {
    found.shift();
  }
  return found;
}

/**
 * The section being read: the last heading at or above `y` — a little under the top of the view,
 * where a heading gone to stands — and nothing above the first, where the document's introduction
 * is read. `tops` are where the sections' headings stand in the document.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.currentSection
 * @upstream-differs measured on the page's headings, where upstream's asks the layout manager for
 * the character at the line
 */
export function sectionAt(tops: readonly number[], y: number): number | undefined {
  let found: number | undefined;
  tops.forEach((top, index) => {
    if (top <= y) found = index;
  });
  return found;
}

/**
 * A row of the column of sections: a heading, with those under it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionRow
 */
export interface SectionRow {
  readonly index: number;
  readonly title: string;
  readonly level: number;
  readonly children: SectionRow[];
}

/**
 * The column's rows: the headings under one another by their level.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.drawOutline
 */
export function sectionOutline(sections: readonly DescriptionSection[]): SectionRow[] {
  const roots: SectionRow[] = [];
  const open: SectionRow[] = [];
  sections.forEach((section, index) => {
    const row: SectionRow = { index, title: section.title, level: section.level, children: [] };
    while (open.length > 0 && (open[open.length - 1]?.level ?? 0) >= section.level) open.pop();
    const parent = open[open.length - 1];
    if (parent !== undefined) parent.children.push(row);
    else roots.push(row);
    open.push(row);
  });
  return roots;
}

/**
 * The module's description, apart from how it is drawn: the Markdown a review wrote set as a
 * document, its sections, and its links. A link to a function — `[Name](0x…)`, or a function's
 * name or address written as code — goes to it in the code; a link to the web opens in the
 * browser; anything else is text.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView
 * @upstream-differs the view's state, which `CodeDescriptionView.tsx` draws; the revision's
 * comparison (`compare(with:)`, `shownDiff`, `tints`) is 8h's
 */
export class CodeDescription {
  /**
   * A link to the code was followed: the address, and the range of the link in the text, which
   * Back flashes on the way back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.onFollow
   */
  onFollow: ((address: CodeAddress, link: DescriptionRange) => void) | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.resolveName */
  resolveName: ((name: string) => CodeAddress | undefined) | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.resolvesAddress */
  resolvesAddress: ((address: CodeAddress) => boolean) | undefined;

  private markdown: string | undefined;
  private loaded = false;
  /** The description as drawn. */
  document: DescriptionDocument = EMPTY;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.sections */
  sections: DescriptionSection[] = [];

  /**
   * The description to show; undefined once loaded means the module has none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.show
   */
  show(markdown: string | undefined, loaded = true): void {
    this.markdown = markdown;
    this.loaded = loaded;
    this.redraw();
  }

  /**
   * Drawn again: after the code's names changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.redraw
   */
  redraw(): void {
    const markdown = this.markdown;
    this.document =
      markdown !== undefined && markdown !== ""
        ? renderDescription(markdown, {
            resolveName: this.resolveName,
            resolvesAddress: this.resolvesAddress,
          })
        : EMPTY;
    this.sections = descriptionSections(this.document);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.hasDescription */
  get hasDescription(): boolean {
    return (this.markdown ?? "") !== "";
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.shownText */
  get shownText(): string {
    return this.document.text;
  }

  /**
   * What stands in the description's place while there is none: nothing while the store has not
   * answered, then that the module has none yet.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.placeholderText
   */
  get placeholderText(): string {
    if (this.markdown !== undefined && this.markdown !== "") return "";
    // help: panel.code.description
    return this.loaded
      ? L(
          "No description of this module yet. A review writes one — what the module is for, how it works and how it is built — and it appears here when the review is published."
        )
      : "";
  }

  /** The run holding the character at `index` of the text. */
  runAt(index: number): DescriptionRun | undefined {
    for (const paragraph of this.document.paragraphs) {
      for (const run of paragraph.runs) {
        if (index >= run.start && index < run.start + run.text.length) return run;
      }
    }
    return undefined;
  }

  /**
   * The link at `index` of the text, and the whole stretch it covers.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.clicked
   */
  linkAt(index: number): { link: DescriptionLink; range: DescriptionRange } | undefined {
    const runs = this.document.paragraphs.flatMap((paragraph) => paragraph.runs);
    const at = runs.findIndex((run) => index >= run.start && index < run.start + run.text.length);
    const link = runs[at]?.link;
    if (link === undefined) return undefined;
    const same = (other: DescriptionLink | undefined) =>
      other !== undefined &&
      other.kind === link.kind &&
      (other.kind === "code" && link.kind === "code"
        ? other.address.equals(link.address)
        : other.kind === "web" && link.kind === "web" && other.url === link.url);
    let first = at;
    let last = at;
    while (
      first > 0 &&
      same(runs[first - 1]?.link) &&
      (runs[first - 1]?.start ?? 0) + (runs[first - 1]?.text.length ?? 0) === runs[first]?.start
    ) {
      first -= 1;
    }
    while (
      last < runs.length - 1 &&
      same(runs[last + 1]?.link) &&
      (runs[last]?.start ?? 0) + (runs[last]?.text.length ?? 0) === runs[last + 1]?.start
    ) {
      last += 1;
    }
    const start = runs[first]?.start ?? 0;
    const end = (runs[last]?.start ?? 0) + (runs[last]?.text.length ?? 0);
    return { link, range: { start, length: end - start } };
  }

  /**
   * The link at `index` of the text, followed as a click would: a link to the code goes there and
   * says so; a link to the web is the browser's to open.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.followLink
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.clicked
   */
  followLink(index: number): boolean {
    const found = this.linkAt(index);
    if (found === undefined || found.link.kind !== "code") return false;
    this.onFollow?.(found.link.address, found.range);
    return true;
  }
}

/** What `topInScroller` reads of an element: where the page draws it. */
export interface DrawnBox {
  getBoundingClientRect(): { readonly top: number };
}

/**
 * Where an element stands in a scrolled view's content: its distance from the content's top,
 * whatever positioned box stands between them.
 *
 * @web-only the page's measure of a heading's place, which upstream's layout manager gives
 */
export function topInScroller(
  element: DrawnBox,
  scroller: DrawnBox & { readonly scrollTop: number; readonly clientTop: number }
): number {
  return (
    element.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    scroller.clientTop +
    scroller.scrollTop
  );
}
