import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { LineDiff } from "@/core/codeAnalysis/lineDiff";
import { TranslationCheck } from "@/core/codeAnalysis/translationCheck";
import { isAppLanguage } from "@/core/localization/appLanguage";
import { L, LIn } from "@/core/localization/localization";
import { type MarkdownBlock, type MarkdownRun, parseMarkdown } from "@/ui/code/descriptionMarkdown";
import { DescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";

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
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.Section.title */
  readonly title: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.Section.level */
  readonly level: number;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.Section.range */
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
  /** The links of a translation that may be followed; undefined for the English, where all may. */
  readonly linkTargets?: ReadonlySet<string> | undefined;
}

const unescaped = (target: string): string => {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
};

/**
 * Of a translation only the links its check has compared with the English are followed.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.mayFollow
 */
function mayFollow(target: string, linkTargets: ReadonlySet<string> | undefined): boolean {
  if (linkTargets === undefined || linkTargets.has(target)) return true;
  const plain = unescaped(target);
  return linkTargets.has(plain) || [...linkTargets].some((each) => unescaped(each) === plain);
}

/**
 * The fixed headings in a language the app speaks; English in another.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.heading
 */
export function descriptionHeading(name: string, language: string): string {
  if (!isAppLanguage(language)) return name;
  switch (name) {
    case "What it is":
      return LIn("What it is", language);
    case "What it does":
      return LIn("What it does", language);
    case "Execution flow":
      return LIn("Execution flow", language);
    case "Interactions":
      return LIn("Interactions", language);
    case "Inside the module":
      return LIn("Inside the module", language);
    case "Failures":
      return LIn("Failures", language);
    case "Known problems":
      return LIn("Known problems", language);
    case "Terms":
      return LIn("Terms", language);
    default:
      return name;
  }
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
          run.link === undefined || !mayFollow(run.link, resolvers.linkTargets)
            ? undefined
            : descriptionLinkTarget(run.link, resolvers);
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
 * A heading the compared revision had and this one has not is not a section of the description.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.readSections
 */
export function descriptionSections(
  document: DescriptionDocument,
  tints: readonly DescriptionTint[] = []
): DescriptionSection[] {
  const found: DescriptionSection[] = [];
  for (const paragraph of document.paragraphs) {
    if (paragraph.kind !== "heading" || paragraph.runs.length === 0) continue;
    const first = paragraph.runs[0];
    const last = paragraph.runs[paragraph.runs.length - 1];
    if (first === undefined || last === undefined) continue;
    const range = { start: first.start, length: last.start + last.text.length - first.start };
    const title = document.text.slice(range.start, range.start + range.length).trim();
    const removed = tints.some(
      (tint) =>
        tint.removed &&
        tint.range.start < range.start + range.length &&
        range.start < tint.range.start + tint.range.length
    );
    if (title !== "" && !removed) found.push({ title, level: paragraph.level ?? 1, range });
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
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionRow.index */
  readonly index: number;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionRow.title */
  readonly title: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionRow.level */
  readonly level: number;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionRow.children */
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

// MARK: - Against a revision

/**
 * A paragraph of the description drawn against a revision: what only that revision had, or what
 * only this one has.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.Tint
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.Tint.range
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.Tint.removed
 */
export interface DescriptionTint {
  readonly range: DescriptionRange;
  readonly removed: boolean;
}

/**
 * What marks a source line as one only the new text has, or only the old: characters no
 * description holds, taken out once drawn.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.addedMark
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.removedMark
 */
export const ADDED_MARK = "\uE000";
export const REMOVED_MARK = "\uE001";

/**
 * The two descriptions as one Markdown text, line by line in the order of their diff, each line
 * one of them lacks marked. A marked line of running text stands as a paragraph of its own, so its
 * colour does not spread over the lines both share; a line of a table or of a code block stays
 * where it is, as the table or the block would end otherwise.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.merged
 */
export function mergedDescriptions(
  old: string,
  now: string
): { readonly markdown: string; readonly diff: LineDiff } {
  const diff = LineDiff.between(old, now);
  const lines: string[] = [];
  let inFence = false;
  for (const row of diff.rows) {
    const text = row.text;
    const mark =
      row.kind === "removed" ? REMOVED_MARK : row.kind === "added" ? ADDED_MARK : undefined;
    const trimmed = text.trim();
    const fence = trimmed.startsWith("```") || trimmed.startsWith("~~~");
    if (mark === undefined || trimmed === "" || fence) {
      lines.push(text);
    } else if (inFence) {
      lines.push(mark + text);
    } else if (trimmed.startsWith("|")) {
      lines.push(markCells(text, mark));
    } else {
      lines.push("", marked(text, mark), "");
    }
    if (fence) inFence = !inFence;
  }
  return { markdown: lines.join("\n"), diff };
}

/**
 * The mark after what makes the line a heading, an item or a quote.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.marked
 */
function marked(line: string, mark: string): string {
  const lead =
    /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(?:#{1,6}\s+)?/.exec(line)?.[0] ?? "";
  return lead + mark + line.slice(lead.length);
}

/**
 * The mark in every cell of a table row, so the whole row reads coloured. The row under the
 * header says where the columns lie: a mark would make it a row of text, and the table would be
 * no table.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.markCells
 */
function markCells(line: string, mark: string): string {
  const cells = line.split("|");
  if (cells.length <= 2) return line;
  const inner = cells.slice(1, -1);
  if (inner.every((cell) => /^\s*:?-+:?\s*$/.test(cell))) return line;
  for (let index = 1; index < cells.length - 1; index++) {
    const cell = cells[index] ?? "";
    const lead = /^ */.exec(cell)?.[0] ?? "";
    cells[index] = lead + mark + cell.slice(lead.length);
  }
  return cells.join("|");
}

/**
 * Takes the marks out of the drawn document, and names the paragraphs they stood in: the rows the
 * view colours.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.tinted
 * @upstream-differs the document's paragraphs and runs moved back over the marks taken out, where
 * upstream's deletes them from an attributed string
 */
export function tintedDescription(drawn: DescriptionDocument): {
  readonly document: DescriptionDocument;
  readonly tints: DescriptionTint[];
} {
  const marks: { readonly location: number; readonly removed: boolean }[] = [];
  for (let index = 0; index < drawn.text.length; index++) {
    const character = drawn.text[index];
    if (character === ADDED_MARK || character === REMOVED_MARK) {
      marks.push({ location: index, removed: character === REMOVED_MARK });
    }
  }
  const strip = (text: string) => text.replaceAll(ADDED_MARK, "").replaceAll(REMOVED_MARK, "");
  /** Where `at` of the drawn text stands once the marks before it are out. */
  const moved = (at: number): number => at - marks.filter((mark) => mark.location < at).length;
  const plain = strip(drawn.text);
  const paragraphs = drawn.paragraphs.map((paragraph) => ({
    ...paragraph,
    start: moved(paragraph.start),
    runs: paragraph.runs
      .map((run) => ({ ...run, start: moved(run.start), text: strip(run.text) }))
      .filter((run) => run.text !== ""),
  }));
  const tints: DescriptionTint[] = [];
  marks.forEach((mark, shift) => {
    if (plain.length === 0) return;
    const location = Math.min(mark.location - shift, Math.max(0, plain.length - 1));
    // The paragraph's range: its line, with the newline that ends it.
    const start = location === 0 ? 0 : plain.lastIndexOf("\n", location - 1) + 1;
    const newline = plain.indexOf("\n", location);
    const end = newline < 0 ? plain.length : newline + 1;
    const last = tints.at(-1);
    if (last !== undefined && last.range.start === start && last.range.length === end - start) {
      return;
    }
    tints.push({ range: { start, length: end - start }, removed: mark.removed });
  });
  return { document: { paragraphs, text: plain }, tints };
}

/**
 * The module's description, apart from how it is drawn: the Markdown a review wrote set as a
 * document, its sections, and its links. A link to a function — `[Name](0x…)`, or a function's
 * name or address written as code — goes to it in the code; a link to the web opens in the
 * browser; anything else is text.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView
 * @upstream-differs the view's state, which `CodeDescriptionView.tsx` draws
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

  /**
   * Other words are on screen now.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.onTextChanged
   */
  onTextChanged: (() => void) | undefined;
  /**
   * A translation chosen took the place of the comparison asked for.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.onComparisonEnded
   */
  onComparisonEnded: (() => void) | undefined;
  /**
   * The text came in another language: the section that was being read, to stand at again;
   * undefined for the top, where the sections are not the same.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.showAgain
   */
  onLanguageShown: ((section: number | undefined) => void) | undefined;
  /** The section being read, as the view last had it. */
  readingSection: number | undefined;

  /**
   * The language of the text as drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.shownLanguage
   */
  shownLanguage: string = DescriptionTexts.original;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.texts */
  texts: DescriptionTexts = DescriptionTexts.make(undefined);
  private asked = false;
  /** The text in the language shown. */
  private markdown: string | undefined;
  /** The links of a translation that may be followed; undefined for the English. */
  private linkTargets: ReadonlySet<string> | undefined;
  private loaded = false;
  /**
   * The description of the revision compared with, while there is one: "" when it had none. The
   * text is then drawn as the code's diff is, what only that revision had on red and what only
   * this one has on green.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.baseline
   */
  private baseline: string | undefined;
  /**
   * The diff as drawn, while the text differs from the baseline.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.shownDiff
   */
  shownDiff: LineDiff | undefined;
  /**
   * The paragraphs drawn on the diff's colours.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.tints
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.tints
   */
  tints: DescriptionTint[] = [];
  /**
   * The description as drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.attributedText
   */
  document: DescriptionDocument = EMPTY;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.sections */
  sections: DescriptionSection[] = [];

  /**
   * The description to show; undefined once loaded means the module has none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.show
   */
  show(given: string | DescriptionTexts | undefined, loaded = true): void {
    this.texts = typeof given === "object" ? given : DescriptionTexts.make(given);
    this.loaded = loaded;
    this.updateLanguage();
    this.redraw();
  }

  /**
   * The language to show. A comparison the reader asked for is of the English: revisions hold no
   * other text.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.language
   */
  private get language(): string {
    return this.asked
      ? DescriptionTexts.original
      : DescriptionTexts.language(this.texts, DescriptionLanguage.wanted);
  }

  /**
   * The reader chose a revision to compare with, or took it back: the English is shown for it,
   * until they choose a language again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.comparesOnRequest
   */
  get comparesOnRequest(): boolean {
    return this.asked;
  }

  set comparesOnRequest(asked: boolean) {
    if (asked === this.asked) return;
    this.asked = asked;
    this.showAgain();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.updateLanguage */
  private updateLanguage(): void {
    const shown = this.language;
    this.shownLanguage = shown;
    DescriptionLanguage.needWords(shown);
    this.markdown = DescriptionTexts.markdown(this.texts, shown, (name) =>
      descriptionHeading(name, shown)
    );
    this.linkTargets =
      shown === DescriptionTexts.original || this.markdown === undefined
        ? undefined
        : TranslationCheck.linkTargets(this.markdown);
  }

  /**
   * The same description with the texts there are now. One not read yet is shown for the first
   * time.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.refresh
   */
  refresh(texts: DescriptionTexts): void {
    if (!this.loaded) {
      this.show(texts);
      return;
    }
    if (DescriptionTexts.equal(texts, this.texts)) return;
    this.texts = texts;
    this.showAgain();
  }

  /**
   * The texts, the choice or the comparison changed: drawn again only when that puts other words
   * on screen, and in another language at the section being read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.showAgain
   */
  showAgain(): void {
    const { shownLanguage, markdown, readingSection } = this;
    const count = this.sections.length;
    this.updateLanguage();
    if (this.shownLanguage === shownLanguage && this.markdown === markdown) return;
    this.redraw();
    if (this.shownLanguage !== shownLanguage) {
      this.onLanguageShown?.(this.sections.length === count ? readingSection : undefined);
    }
    this.onTextChanged?.();
  }

  /**
   * The reader's choice of the language, for every description.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.languageChosen
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.chooseLanguage
   */
  chooseLanguage(chosen: string): void {
    // Every description on screen hears it, this one too.
    DescriptionLanguage.choose(chosen);
    if (!this.asked || DescriptionTexts.language(this.texts, chosen) === DescriptionTexts.original)
      return;
    // Only the English is compared: a translation ends it.
    this.comparesOnRequest = false;
    this.onComparisonEnded?.();
  }

  /**
   * The revision to compare with, by its description; undefined shows the description as it is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.compare
   */
  compare(baseline: string | undefined): void {
    if (baseline === this.baseline) return;
    this.baseline = baseline;
    this.redraw();
  }

  /**
   * Drawn again: after the code's names changed, or against another revision.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.redraw
   */
  redraw(): void {
    const markdown = this.markdown;
    const resolvers = {
      resolveName: this.resolveName,
      resolvesAddress: this.resolvesAddress,
      linkTargets: this.linkTargets,
    };
    this.tints = [];
    this.shownDiff = undefined;
    const baseline = this.baseline;
    if (
      markdown !== undefined &&
      markdown !== "" &&
      this.shownLanguage === DescriptionTexts.original &&
      baseline !== undefined &&
      baseline !== markdown
    ) {
      const merged = mergedDescriptions(baseline, markdown);
      const drawn = tintedDescription(renderDescription(merged.markdown, resolvers));
      this.document = drawn.document;
      this.tints = drawn.tints;
      this.shownDiff = merged.diff;
    } else {
      this.document =
        markdown !== undefined && markdown !== "" ? renderDescription(markdown, resolvers) : EMPTY;
    }
    this.sections = descriptionSections(this.document, this.tints);
  }

  /**
   * The tint over the paragraph or line that starts at `start` of the text, if one is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.drawTints
   * @upstream-differs a paragraph is tinted by the view as a whole, a line of a code block as a line
   */
  tintAt(start: number, end: number): DescriptionTint | undefined {
    return this.tints.find(
      (tint) => tint.range.start < end && start < tint.range.start + tint.range.length
    );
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
