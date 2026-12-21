/**
 * The Markdown a review writes a module's description in, parsed into blocks and inline runs: the
 * CommonMark that Foundation's `AttributedString(markdown:)` reads with its full syntax, and
 * GitHub's tables and strikethrough. What upstream's view sets from Foundation's presentation
 * intents (`CodeDescriptionView.render`) is set here from these blocks.
 *
 * A browser has no Markdown parser of its own, and the reviews need no more than this: headings,
 * paragraphs, lists inside lists, quotes, fenced and indented code, tables, thematic breaks, and
 * inline emphasis, strong, strikethrough, code, links and autolinks. Raw HTML stays text, as
 * upstream draws it (its `allowsExtendedAttributes` is off); a reference link is left as written.
 *
 * @web-only Foundation's Markdown parser is not the browser's: a parser of the CommonMark the
 * description is written in, its blocks and runs in the shape Foundation hands upstream's view
 */

/** A run of inline text, with what is laid over it. */
export interface MarkdownRun {
  readonly text: string;
  readonly strong: boolean;
  readonly emphasized: boolean;
  readonly strikethrough: boolean;
  readonly code: boolean;
  /** The destination of the link the run is part of, as written. */
  readonly link?: string | undefined;
}

/** A block of the document: a leaf with text, or a container of blocks. */
export type MarkdownBlock =
  | { readonly kind: "paragraph"; readonly runs: readonly MarkdownRun[] }
  | { readonly kind: "heading"; readonly level: number; readonly runs: readonly MarkdownRun[] }
  | { readonly kind: "codeBlock"; readonly text: string }
  | { readonly kind: "thematicBreak" }
  | { readonly kind: "blockQuote"; readonly children: readonly MarkdownBlock[] }
  | {
      readonly kind: "list";
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly (readonly MarkdownBlock[])[];
    }
  | {
      readonly kind: "table";
      readonly columns: number;
      /** The header row first, then the body's rows; each row as many cells as columns. */
      readonly rows: readonly (readonly (readonly MarkdownRun[])[])[];
    };

// MARK: - Blocks

const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const THEMATIC = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^( {0,3})([-+*]|(\d{1,9})([.)]))( +|$)(.*)$/;
const SETEXT_1 = /^ {0,3}=+[ \t]*$/;
const SETEXT_2 = /^ {0,3}-+[ \t]*$/;
const DELIMITER_CELL = /^\s*:?-+:?\s*$/;

const isBlank = (line: string): boolean => /^[ \t]*$/.test(line);

/**
 * How deep blocks nest — a quote in a quote, a list in a list — before what is deeper is read as
 * the text it is written as. A review never nests so deep; a text that does is not let take the
 * page's stack, nor quadratic time over its lines.
 */
const MAX_BLOCK_DEPTH = 32;

/** How deep links nest, and parentheses in a link's destination (cmark's own limit), likewise. */
const MAX_INLINE_DEPTH = 32;

/** The text of an ATX heading's line after its `#`s: a closing run of `#`s, and spaces, dropped. */
function atxContent(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
  let hashes = end;
  while (hashes > 0 && text[hashes - 1] === "#") hashes -= 1;
  // A closing sequence is the whole content, or stands after a space.
  if (hashes < end && (hashes === 0 || text[hashes - 1] === " " || text[hashes - 1] === "\t")) {
    end = hashes;
  }
  return text.slice(0, end).trim();
}

/** `text` with the spaces at its end dropped, and whether there were two or more. */
function trailingSpaces(text: string): { text: string; hard: boolean } {
  let end = text.length;
  while (end > 0 && text[end - 1] === " ") end -= 1;
  return { text: text.slice(0, end), hard: text.length - end >= 2 };
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Leading tabs as the spaces up to the next stop of four, as CommonMark reads them. */
function expandLeadingTabs(line: string): string {
  let out = "";
  let at = 0;
  for (; at < line.length; at += 1) {
    const unit = line[at];
    if (unit === " ") out += " ";
    else if (unit === "\t") out += " ".repeat(4 - (out.length % 4));
    else break;
  }
  return out + line.slice(at);
}

/** What a list item's marker says: its kind, its number, and where its content starts. */
interface ItemStart {
  readonly bullet: string | undefined;
  readonly delimiter: string | undefined;
  readonly number: number;
  readonly contentIndent: number;
  readonly content: string;
}

function itemStart(line: string): ItemStart | undefined {
  const match = LIST_ITEM.exec(line);
  if (match === null) return undefined;
  const lead = match[1] ?? "";
  const marker = match[2] ?? "";
  let spaces = match[5] ?? "";
  let content = match[6] ?? "";
  // Five spaces or more after the marker: one belongs to the marker, the rest to an indented
  // code block in the item.
  if (spaces.length > 4) {
    content = spaces.slice(1) + content;
    spaces = " ";
  }
  const empty = spaces.length === 0 || isBlank(content);
  return {
    bullet: match[3] === undefined ? marker : undefined,
    delimiter: match[4],
    number: match[3] === undefined ? 1 : Number(match[3]),
    contentIndent: lead.length + marker.length + (empty ? 1 : spaces.length),
    content: empty ? "" : content,
  };
}

const sameList = (a: ItemStart, b: ItemStart): boolean =>
  a.bullet !== undefined ? a.bullet === b.bullet : a.delimiter === b.delimiter;

/** A table row's cells: the pipes at its ends dropped, split at every pipe not escaped. */
function tableCells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let at = 0; at < text.length; at += 1) {
    const unit = text[at] ?? "";
    if (unit === "\\" && text[at + 1] === "|") {
      current += "|";
      at += 1;
    } else if (unit === "`") {
      inCode = !inCode;
      current += unit;
    } else if (unit === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else {
      current += unit;
    }
  }
  cells.push(current.trim());
  return cells;
}

/** Whether `line` is the row under a table's header that says where its columns lie. */
function isDelimiterRow(line: string, columns: number): boolean {
  if (!line.includes("-")) return false;
  if (!line.includes("|") && columns > 1) return false;
  const cells = tableCells(line);
  return cells.length === columns && cells.every((cell) => DELIMITER_CELL.test(cell));
}

/** Whether `line`, followed by `next`, is the header of a table. */
function startsTable(line: string, next: string | undefined): boolean {
  if (next === undefined || !line.includes("|")) return false;
  return isDelimiterRow(next, tableCells(line).length);
}

/** Whether a line breaks off a paragraph: it starts a block of its own. */
function interruptsParagraph(line: string): boolean {
  if (isBlank(line) || ATX.test(line) || THEMATIC.test(line) || QUOTE.test(line)) return true;
  if (FENCE.test(line) && !isBacktickFenceWithBacktickInfo(line)) return true;
  const item = itemStart(line);
  // An ordered list breaks a paragraph only from 1, and an empty item none.
  return (
    item !== undefined && item.content !== "" && (item.bullet !== undefined || item.number === 1)
  );
}

function isBacktickFenceWithBacktickInfo(line: string): boolean {
  const match = FENCE.exec(line);
  return match !== null && (match[2] ?? "").startsWith("`") && (match[3] ?? "").includes("`");
}

/** The blocks of `lines`, each a line of the text with its leading tabs expanded. */
function parseBlocks(lines: readonly string[], depth = 0): MarkdownBlock[] {
  // Nested deeper than any review: the rest is read as the text it is written as.
  if (depth >= MAX_BLOCK_DEPTH) {
    const text = lines.map((line) => line.trim()).filter((line) => line !== "");
    return text.length === 0 ? [] : [{ kind: "paragraph", runs: parseInline(text.join(" ")) }];
  }
  const blocks: MarkdownBlock[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (isBlank(line)) {
      at += 1;
      continue;
    }
    // Indented code: four spaces in, where no paragraph runs on.
    if (indentOf(line) >= 4) {
      const code: string[] = [];
      while (at < lines.length) {
        const each = lines[at] ?? "";
        if (!isBlank(each) && indentOf(each) < 4) break;
        code.push(each.slice(Math.min(4, indentOf(each))));
        at += 1;
      }
      while (code.length > 0 && isBlank(code[code.length - 1] ?? "")) code.pop();
      blocks.push({ kind: "codeBlock", text: code.join("\n") });
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null && !isBacktickFenceWithBacktickInfo(line)) {
      const indent = (fence[1] ?? "").length;
      const mark = fence[2] ?? "```";
      const closing = new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{${mark.length},}[ \\t]*$`);
      const code: string[] = [];
      at += 1;
      while (at < lines.length && !closing.test(lines[at] ?? "")) {
        const each = lines[at] ?? "";
        code.push(each.slice(Math.min(indent, indentOf(each))));
        at += 1;
      }
      at += 1;
      blocks.push({ kind: "codeBlock", text: code.join("\n") });
      continue;
    }
    const atx = ATX.exec(line);
    if (atx !== null) {
      const content = atxContent(atx[2] ?? "");
      blocks.push({ kind: "heading", level: (atx[1] ?? "#").length, runs: parseInline(content) });
      at += 1;
      continue;
    }
    if (THEMATIC.test(line)) {
      blocks.push({ kind: "thematicBreak" });
      at += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      let lastWasText = false;
      while (at < lines.length) {
        const each = lines[at] ?? "";
        const quoted = QUOTE.exec(each);
        if (quoted !== null) {
          const content = quoted[1] ?? "";
          inner.push(content);
          lastWasText = !isBlank(content);
        } else if (lastWasText && !interruptsParagraph(each)) {
          // A lazy line: the quoted paragraph goes on.
          inner.push(each);
        } else {
          break;
        }
        at += 1;
      }
      blocks.push({ kind: "blockQuote", children: parseBlocks(inner, depth + 1) });
      continue;
    }
    const first = itemStart(line);
    if (first !== undefined) {
      const items: MarkdownBlock[][] = [];
      let start: ItemStart | undefined = first;
      while (start !== undefined) {
        const content: string[] = [start.content];
        let lastWasText = start.content !== "";
        at += 1;
        while (at < lines.length) {
          const each = lines[at] ?? "";
          if (isBlank(each)) {
            // An item that starts empty ends at a blank line before its content.
            if (content.length === 1 && content[0] === "") break;
            content.push("");
            lastWasText = false;
          } else if (indentOf(each) >= start.contentIndent) {
            content.push(each.slice(start.contentIndent));
            lastWasText = true;
          } else if (lastWasText && !interruptsParagraph(each) && itemStart(each) === undefined) {
            content.push(each.trimStart());
          } else {
            break;
          }
          at += 1;
        }
        // The blank lines at its end are between items, not in it.
        while (content.length > 0 && isBlank(content[content.length - 1] ?? "")) content.pop();
        items.push(parseBlocks(content, depth + 1));
        // The next item of the same list, after any blank lines.
        let next = at;
        while (next < lines.length && isBlank(lines[next] ?? "")) next += 1;
        const following = next < lines.length ? itemStart(lines[next] ?? "") : undefined;
        if (
          following !== undefined &&
          sameList(first, following) &&
          !THEMATIC.test(lines[next] ?? "")
        ) {
          at = next;
          start = following;
        } else {
          start = undefined;
        }
      }
      blocks.push({
        kind: "list",
        ordered: first.bullet === undefined,
        start: first.number,
        items,
      });
      continue;
    }
    if (startsTable(line, lines[at + 1])) {
      const header = tableCells(line);
      const columns = header.length;
      const rows: MarkdownRun[][][] = [header.map((cell) => parseInline(cell))];
      at += 2;
      while (at < lines.length) {
        const each = lines[at] ?? "";
        if (isBlank(each) || !each.includes("|") || interruptsParagraph(each)) break;
        const cells = tableCells(each);
        const row: MarkdownRun[][] = [];
        for (let column = 0; column < columns; column += 1) {
          row.push(parseInline(cells[column] ?? ""));
        }
        rows.push(row);
        at += 1;
      }
      blocks.push({ kind: "table", columns, rows });
      continue;
    }
    // A paragraph: its lines up to a blank one or a block that breaks it off; a line of `=` or
    // `-` under it makes it a heading.
    const text: string[] = [line.trimStart()];
    at += 1;
    let heading: number | undefined;
    while (at < lines.length) {
      const each = lines[at] ?? "";
      if (SETEXT_1.test(each)) {
        heading = 1;
        at += 1;
        break;
      }
      if (SETEXT_2.test(each)) {
        heading = 2;
        at += 1;
        break;
      }
      if (interruptsParagraph(each) || startsTable(each, lines[at + 1])) break;
      text.push(each.trimStart());
      at += 1;
    }
    const runs = parseInline(text.join("\n").trimEnd());
    blocks.push(
      heading === undefined
        ? { kind: "paragraph", runs }
        : { kind: "heading", level: heading, runs }
    );
  }
  return blocks;
}

/**
 * The blocks of a Markdown text.
 *
 * @web-only see the module's comment
 */
export function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n").map(expandLeadingTabs);
  return parseBlocks(lines);
}

// MARK: - Inline

type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "break"; hard: boolean }
  | { kind: "link"; destination: string; children: InlineNode[] }
  | { kind: "strong" | "emphasis" | "strikethrough"; children: InlineNode[] }
  | {
      kind: "delimiter";
      char: string;
      count: number;
      original: number;
      canOpen: boolean;
      canClose: boolean;
    };

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WHITESPACE = /\s/u;
const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rarr: "→",
  larr: "←",
  times: "×",
};

/** The entity at `at`, and how long it is: `&amp;`, `&#65;`, `&#x41;`. */
function entityAt(text: string, at: number): { text: string; length: number } | undefined {
  const match = /^&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/.exec(
    text.slice(at, at + 40)
  );
  if (match === null) return undefined;
  if (match[3] !== undefined) {
    const named = ENTITIES[match[3]];
    return named === undefined ? undefined : { text: named, length: match[0].length };
  }
  const code = match[1] !== undefined ? Number.parseInt(match[1], 16) : Number(match[2]);
  const shown = code === 0 || code > 0x10ffff ? "\uFFFD" : String.fromCodePoint(code);
  return { text: shown, length: match[0].length };
}

/** The length of the run of `unit` at `at`. */
function runLength(text: string, at: number, unit: string): number {
  let end = at;
  while (text[end] === unit) end += 1;
  return end - at;
}

/** Where the code span opened by the backticks at `at` closes: a run exactly as long. */
function codeSpanClose(text: string, at: number, run: number): number {
  const ticks = "`".repeat(run);
  let search = at + run;
  while (search < text.length) {
    const found = text.indexOf(ticks, search);
    if (found === -1) return -1;
    // Exactly as long a run: a longer one is not the closer.
    if (text[found + run] !== "`" && text[found - 1] !== "`") return found;
    search = found + runLength(text, found, "`");
  }
  return -1;
}

/**
 * Where the `]` closing each `[` is: brackets nest, code spans and escapes are skipped. One pass
 * over the text, so a text of brackets that never close is not read again from each.
 */
function closingBrackets(text: string): Map<number, number> {
  const closes = new Map<number, number>();
  const open: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const unit = text[at];
    if (unit === "\\") {
      at += 1;
    } else if (unit === "`") {
      const run = runLength(text, at, "`");
      const close = codeSpanClose(text, at, run);
      at = close === -1 ? at + run - 1 : close + run - 1;
    } else if (unit === "[") {
      open.push(at);
    } else if (unit === "]") {
      const from = open.pop();
      if (from !== undefined) closes.set(from, at);
    }
  }
  return closes;
}

/**
 * The `(destination "title")` at `at`, and where it ends. `lastStop` is where the text's last
 * space or `)` stands: a destination starting after it runs to the end and is no link.
 */
function linkTail(
  text: string,
  at: number,
  lastStop: number
): { destination: string; end: number } | undefined {
  if (text[at] !== "(" || at >= lastStop) return undefined;
  let cursor = at + 1;
  while (cursor < text.length && WHITESPACE.test(text[cursor] ?? "")) cursor += 1;
  let destination = "";
  if (text[cursor] === "<") {
    const close = text.indexOf(">", cursor);
    if (close === -1 || text.slice(cursor, close).includes("\n")) return undefined;
    destination = text.slice(cursor + 1, close);
    cursor = close + 1;
  } else {
    let depth = 0;
    const from = cursor;
    while (cursor < text.length) {
      const unit = text[cursor] ?? "";
      if (unit === "\\" && ESCAPABLE.test(text[cursor + 1] ?? "")) {
        cursor += 2;
        continue;
      }
      if (WHITESPACE.test(unit)) break;
      if (unit === "(") {
        depth += 1;
        if (depth > MAX_INLINE_DEPTH) return undefined;
      }
      if (unit === ")") {
        if (depth === 0) break;
        depth -= 1;
      }
      cursor += 1;
    }
    destination = text.slice(from, cursor).replace(/\\([!-/:-@[-`{-~])/g, "$1");
  }
  while (cursor < text.length && WHITESPACE.test(text[cursor] ?? "")) cursor += 1;
  const quote = text[cursor];
  if (quote === '"' || quote === "'" || quote === "(") {
    const closer = quote === "(" ? ")" : quote;
    const close = text.indexOf(closer, cursor + 1);
    if (close === -1) return undefined;
    cursor = close + 1;
    while (cursor < text.length && WHITESPACE.test(text[cursor] ?? "")) cursor += 1;
  }
  if (text[cursor] !== ")") return undefined;
  return { destination, end: cursor + 1 };
}

/** Where the text's last whitespace or `)` stands: what can end a link's destination. */
function lastLinkStop(text: string): number {
  for (let at = text.length - 1; at >= 0; at -= 1) {
    const unit = text[at] ?? "";
    if (unit === ")" || WHITESPACE.test(unit)) return at;
  }
  return -1;
}

/** The nodes of a stretch of inline text, emphasis not yet matched. */
function scanInline(text: string, depth = 0): InlineNode[] {
  const nodes: InlineNode[] = [];
  let closes: Map<number, number> | undefined;
  let lastStop: number | undefined;
  let plain = "";
  const flush = () => {
    if (plain !== "") nodes.push({ kind: "text", text: plain });
    plain = "";
  };
  let at = 0;
  while (at < text.length) {
    const unit = text[at] ?? "";
    if (unit === "\\") {
      const next = text[at + 1];
      if (next === "\n") {
        flush();
        nodes.push({ kind: "break", hard: true });
        at += 2;
        continue;
      }
      if (next !== undefined && ESCAPABLE.test(next)) {
        plain += next;
        at += 2;
        continue;
      }
      plain += unit;
      at += 1;
      continue;
    }
    if (unit === "`") {
      const run = "`".repeat(runLength(text, at, "`"));
      const close = codeSpanClose(text, at, run.length);
      if (close === -1) {
        plain += run;
        at += run.length;
        continue;
      }
      let code = text.slice(at + run.length, close).replace(/\n/g, " ");
      if (code.length > 1 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") {
        code = code.slice(1, -1);
      }
      flush();
      nodes.push({ kind: "code", text: code });
      at = close + run.length;
      continue;
    }
    if (unit === "<") {
      const auto = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]*)>/.exec(text.slice(at));
      const mail =
        /^<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-.]*[A-Za-z0-9])?)>/.exec(
          text.slice(at)
        );
      if (auto !== null || mail !== null) {
        const words = (auto ?? mail)?.[1] ?? "";
        flush();
        nodes.push({
          kind: "link",
          destination: auto !== null ? words : `mailto:${words}`,
          children: [{ kind: "text", text: words }],
        });
        at += (auto ?? mail)?.[0].length ?? 1;
        continue;
      }
    }
    if (depth < MAX_INLINE_DEPTH && (unit === "[" || (unit === "!" && text[at + 1] === "["))) {
      const image = unit === "!";
      const open = image ? at + 1 : at;
      closes ??= closingBrackets(text);
      lastStop ??= lastLinkStop(text);
      const close = closes.get(open);
      const tail = close === undefined ? undefined : linkTail(text, close + 1, lastStop);
      if (close !== undefined && tail !== undefined) {
        flush();
        const children = matchEmphasis(scanInline(text.slice(open + 1, close), depth + 1));
        // An image is drawn as the words that describe it.
        if (image) nodes.push(...children);
        else nodes.push({ kind: "link", destination: tail.destination, children });
        at = tail.end;
        continue;
      }
    }
    if (unit === "*" || unit === "_" || unit === "~") {
      const run = unit.repeat(runLength(text, at, unit));
      const before = at === 0 ? " " : (text[at - 1] ?? " ");
      const after = text[at + run.length] ?? " ";
      const beforeSpace = WHITESPACE.test(before);
      const afterSpace = WHITESPACE.test(after);
      const beforePunct = PUNCTUATION.test(before);
      const afterPunct = PUNCTUATION.test(after);
      const left = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
      const right = !beforeSpace && (!beforePunct || afterSpace || afterPunct);
      // Strikethrough is one tilde or two.
      if (unit === "~" && run.length > 2) {
        plain += run;
        at += run.length;
        continue;
      }
      flush();
      nodes.push({
        kind: "delimiter",
        char: unit,
        count: run.length,
        original: run.length,
        canOpen: unit === "_" ? left && (!right || beforePunct) : left,
        canClose: unit === "_" ? right && (!left || afterPunct) : right,
      });
      at += run.length;
      continue;
    }
    if (unit === "&") {
      const entity = entityAt(text, at);
      if (entity !== undefined) {
        plain += entity.text;
        at += entity.length;
        continue;
      }
    }
    if (unit === "\n") {
      // Two spaces or more before the end of a line break it; otherwise the line runs on.
      const trailing = trailingSpaces(plain);
      const hard = trailing.hard;
      plain = trailing.text;
      flush();
      nodes.push({ kind: "break", hard });
      at += 1;
      continue;
    }
    plain += unit;
    at += 1;
  }
  flush();
  return nodes;
}

/** CommonMark's matching of the emphasis delimiters, the runs between them wrapped. */
function matchEmphasis(nodes: InlineNode[]): InlineNode[] {
  // The nodes as a doubly linked list over their indices, as cmark keeps its delimiters: a match
  // takes what stands between its delimiters out of the chain in one step, so a text of many
  // emphases is matched in time linear in its length, not by moving the rest of an array along.
  const slots: InlineNode[] = [...nodes];
  const prev: number[] = slots.map((_, index) => index - 1);
  const next: number[] = slots.map((_, index) => (index + 1 < slots.length ? index + 1 : -1));
  const removed: boolean[] = slots.map(() => false);
  let head = slots.length > 0 ? 0 : -1;
  const unlink = (index: number): void => {
    removed[index] = true;
    const before = prev[index] ?? -1;
    const after = next[index] ?? -1;
    if (before === -1) head = after;
    else next[before] = after;
    if (after !== -1) prev[after] = before;
  };
  // CommonMark's openers bottom: for each kind of closer, the node at and below which no opener
  // can be found, so a text of delimiters that never match is not searched again from each.
  const bottoms = new Map<string, number>();
  let closer = head;
  while (closer !== -1) {
    const close = slots[closer];
    if (close?.kind !== "delimiter" || !close.canClose) {
      closer = next[closer] ?? -1;
      continue;
    }
    const key =
      close.char === "~"
        ? `~${close.count}`
        : `${close.char}${close.canOpen ? 1 : 0}${close.original % 3}`;
    const bottom = bottoms.get(key) ?? -1;
    let found = -1;
    for (let opener = prev[closer] ?? -1; opener !== -1 && opener !== bottom; ) {
      const open = slots[opener];
      if (open?.kind === "delimiter" && open.char === close.char && open.canOpen) {
        const fits =
          close.char === "~"
            ? open.count === close.count
            : !(
                (open.canClose || close.canOpen) &&
                (open.original + close.original) % 3 === 0 &&
                !(open.original % 3 === 0 && close.original % 3 === 0)
              );
        if (fits) {
          found = opener;
          break;
        }
      }
      opener = prev[opener] ?? -1;
    }
    if (found === -1) {
      bottoms.set(key, prev[closer] ?? -1);
      closer = next[closer] ?? -1;
      continue;
    }
    const open = slots[found] as Extract<InlineNode, { kind: "delimiter" }>;
    const use = close.char === "~" ? close.count : open.count >= 2 && close.count >= 2 ? 2 : 1;
    const kind = close.char === "~" ? "strikethrough" : use === 2 ? "strong" : "emphasis";
    // What stands between them is wrapped; delimiters left there are text.
    const inner: InlineNode[] = [];
    for (let at = next[found] ?? -1; at !== -1 && at !== closer; ) {
      const node = slots[at];
      if (node !== undefined) inner.push(node);
      const following = next[at] ?? -1;
      unlink(at);
      at = following;
    }
    const wrapped = slots.length;
    slots.push({ kind, children: inner.map(delimiterAsText) });
    removed.push(false);
    prev.push(found);
    next.push(closer);
    next[found] = wrapped;
    prev[closer] = wrapped;
    open.count -= use;
    close.count -= use;
    if (open.count === 0) unlink(found);
    // A bottom that was taken out of the chain stands at the match instead: nothing below the
    // match was found for its kind, and the match itself holds no opener any more.
    for (const [each, at] of bottoms) {
      if (at !== -1 && removed[at]) bottoms.set(each, prev[wrapped] ?? -1);
    }
    if (close.count === 0) {
      const following = next[closer] ?? -1;
      unlink(closer);
      closer = following;
    }
  }
  const out: InlineNode[] = [];
  for (let at = head; at !== -1; at = next[at] ?? -1) {
    const node = slots[at];
    if (node !== undefined) out.push(delimiterAsText(node));
  }
  return out;
}

/** A delimiter no match took, as the text it was. */
function delimiterAsText(node: InlineNode): InlineNode {
  return node.kind === "delimiter" ? { kind: "text", text: node.char.repeat(node.count) } : node;
}

/** What is laid over the runs being flattened. */
interface RunStyle {
  readonly strong: boolean;
  readonly emphasized: boolean;
  readonly strikethrough: boolean;
  readonly link?: string | undefined;
}

function flatten(nodes: readonly InlineNode[], style: RunStyle, out: MarkdownRun[]): void {
  const push = (text: string, code: boolean) => {
    if (text === "") return;
    const last = out[out.length - 1];
    if (
      last !== undefined &&
      last.code === code &&
      last.strong === style.strong &&
      last.emphasized === style.emphasized &&
      last.strikethrough === style.strikethrough &&
      last.link === style.link &&
      !code
    ) {
      out[out.length - 1] = { ...last, text: last.text + text };
      return;
    }
    out.push({ text, code, ...style });
  };
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        push(node.text, false);
        break;
      case "code":
        push(node.text, true);
        break;
      case "break":
        // A hard break is a new line of the same paragraph; a soft one reads as a space.
        push(node.hard ? "\u2028" : " ", false);
        break;
      case "link":
        flatten(node.children, { ...style, link: node.destination }, out);
        break;
      case "strong":
        flatten(node.children, { ...style, strong: true }, out);
        break;
      case "emphasis":
        flatten(node.children, { ...style, emphasized: true }, out);
        break;
      case "strikethrough":
        flatten(node.children, { ...style, strikethrough: true }, out);
        break;
      case "delimiter":
        push(node.char.repeat(node.count), false);
        break;
    }
  }
}

/**
 * The runs of a stretch of inline Markdown, each with its emphasis, code and link.
 *
 * @web-only see the module's comment
 */
export function parseInline(text: string): MarkdownRun[] {
  const out: MarkdownRun[] = [];
  flatten(
    matchEmphasis(scanInline(text)),
    { strong: false, emphasized: false, strikethrough: false },
    out
  );
  return out;
}
