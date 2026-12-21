import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import { CodeNavigatorTree, type NavigatorTreeNode } from "@/ui/code/CodeNavigatorTable";
import {
  type DescriptionParagraph,
  type DescriptionRun,
  type SectionRow,
  sectionAt,
  sectionOutline,
  topInScroller,
} from "@/ui/code/codeDescription";
import type { CodePaneController, CRange } from "@/ui/code/codePaneController";
import type { CodeMark } from "@/ui/code/codeText";
import { usePlayingFlash } from "@/ui/code/usePlayingFlash";
import { openContextMenu } from "@/ui/shell/ContextMenu";

/** How far the text stands in from the view's sides, and from its top and bottom. */
const TEXT_INSET = { x: 20, y: 8 };
/** Where the diff's + and − stand: in the text's left margin. */
const DIFF_MARK_INSET = 6;

/**
 * Where a point of the page's selection is in the description's text: the run it falls in, and
 * how far into it. Nothing for a point outside the runs.
 */
function textOffset(node: Node | null, offset: number, within: HTMLElement): number | undefined {
  if (node === null || !within.contains(node)) return undefined;
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);
  const run = element?.closest<HTMLElement>("[data-at]");
  if (run === null || run === undefined) return undefined;
  const at = Number(run.dataset.at);
  if (!Number.isFinite(at)) return undefined;
  return node.nodeType === Node.TEXT_NODE ? at + offset : at;
}

/** The stretch of the description selected with the pointer; nothing while it is elsewhere. */
function nativeSelection(within: HTMLElement | null): CRange | undefined {
  const selection = window.getSelection();
  if (within === null || selection === null || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const start = textOffset(range.startContainer, range.startOffset, within);
  const end = textOffset(range.endContainer, range.endOffset, within);
  if (start === undefined || end === undefined) return undefined;
  return { start: Math.min(start, end), length: Math.abs(end - start) };
}

/** A run cut where a mark begins or ends, each piece with the marks over it. */
function pieces(run: DescriptionRun, marks: readonly CodeMark[]) {
  const from = run.start;
  const to = run.start + run.text.length;
  const over = marks.filter((mark) => mark.start < to && mark.start + mark.length > from);
  const cuts = new Set([from, to]);
  for (const mark of over) {
    if (mark.start > from && mark.start < to) cuts.add(mark.start);
    const end = mark.start + mark.length;
    if (end > from && end < to) cuts.add(end);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  return sorted.slice(0, -1).map((start, at) => {
    const end = sorted[at + 1] ?? to;
    return {
      start,
      text: run.text.slice(start - from, end - from),
      marks: over
        .filter((mark) => mark.start <= start && mark.start + mark.length >= end)
        .map((mark) => mark.name),
    };
  });
}

/**
 * The module's description, drawn: the Markdown a review wrote, set as a document. A link to a
 * function goes to it in the code; a link to the web opens in the browser. A column at its left
 * lists the sections and follows the reading; the round button in its corner closes it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.followReading
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.sectionClicked
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.closeClicked
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionCloseButton
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#SectionColumnView
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.menu
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateHeaderForMode
 * @upstream-differs the page lays out the text and its tables itself, so `DescriptionTextView`'s
 * cursor and tiling repairs have nothing to mend; the fonts are the panel's own (8i)
 */
export function CodeDescriptionView({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const description = controller.description;
  const shown = description.document;
  const sections = description.sections;
  // The section the column shows as read, and the one just gone to with where the view stood then:
  // a short last section cannot reach the top of the view, and is still the one chosen.
  const [current, setCurrent] = useState<number | undefined>(undefined);
  const chosen = useRef<{ index: number; y: number } | undefined>(undefined);

  /** The text's size, in pixels: what the paragraphs' spacing is measured in. */
  const size = () => {
    const element = scroller.current;
    return element === null ? 13 : Number.parseFloat(getComputedStyle(element).fontSize) || 13;
  };
  /** Where each section's heading stands in the document: its text, under the space before it. */
  const headingTop = (index: number): number | undefined => {
    const element = scroller.current;
    const heading = element?.querySelector<HTMLElement>(
      `[data-section="${index}"] > .code-description-content`
    );
    return heading === null || heading === undefined || element === null || element === undefined
      ? undefined
      : topInScroller(heading, element);
  };
  /**
   * The section at the top of the view follows the reading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.currentSection
   */
  const followReading = () => {
    const element = scroller.current;
    if (element === null || sections.length === 0) {
      setCurrent(undefined);
      return;
    }
    const kept = chosen.current;
    if (
      kept !== undefined &&
      Math.abs(kept.y - element.scrollTop) < 1 &&
      kept.index < sections.length
    ) {
      setCurrent(kept.index);
      return;
    }
    const tops = sections.map((_, index) => headingTop(index) ?? Number.POSITIVE_INFINITY);
    // A little under the edge: the heading gone to stands just below it.
    setCurrent(sectionAt(tops, element.scrollTop + size() * 2));
  };

  // How far the description is scrolled, kept while the code is on screen in its place: restored
  // before an ask the view has not carried out yet.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null) element.scrollTop = controller.keptDescriptionScroll;
  }, [controller]);
  useEffect(() => {
    controller.readDescriptionScroll = () => scroller.current?.scrollTop;
    controller.descriptionTextView = {
      nativeSelection: () => nativeSelection(scroller.current),
      focus: () => scroller.current?.focus(),
    };
    return () => {
      controller.readDescriptionScroll = undefined;
      controller.descriptionTextView = undefined;
    };
  }, [controller]);

  // The column's rows the reader shut: a new text opens every one again, as upstream's outline
  // is drawn anew expanded.
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  // A new text: the sections are read again, and the column follows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another document
  useLayoutEffect(() => {
    chosen.current = undefined;
    setShut(new Set());
    followReading();
  }, [shown]);

  // Scrolled where the pane asks: to an offset, or to a section's heading.
  const ask = controller.descriptionScroll;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new ask is a new serial
  useLayoutEffect(() => {
    const element = scroller.current;
    // An ask is carried out once: drawn again, the view stands where the reader left it.
    if (element === null || ask === undefined) return;
    if (ask.serial === controller.appliedDescriptionScroll) return;
    controller.appliedDescriptionScroll = ask.serial;
    if (ask.kind === "offset") {
      element.scrollTop = ask.y;
      chosen.current = undefined;
    } else {
      const top = headingTop(ask.index);
      if (top === undefined) return;
      element.scrollTop = Math.max(0, top - size());
      chosen.current = { index: ask.index, y: element.scrollTop };
    }
    controller.keptDescriptionScroll = element.scrollTop;
    followReading();
  }, [ask?.serial]);

  const flash = controller.lastFlash?.kind === "description" ? controller.lastFlash : undefined;
  const playing = usePlayingFlash(flash);
  const selection = controller.descriptionSelection;
  /** Brings the run holding `start` into view. */
  const reveal = (start: number) => {
    const element = scroller.current;
    if (element === null) return;
    const run = [...element.querySelectorAll<HTMLElement>("[data-at]")].findLast(
      (each) => Number(each.dataset.at) <= start
    );
    run?.scrollIntoView({ block: "nearest" });
  };
  // A place flashed is brought into view — but a section's heading, which its ask put at the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new flash
  useLayoutEffect(() => {
    if (flash === undefined) return;
    if (ask?.kind === "section" && ask.flash === flash.serial) return;
    reveal(flash.range.start);
  }, [flash?.serial]);
  // A match or an occurrence selected is brought into view, in place of the reader's own selection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new selection
  useLayoutEffect(() => {
    if (selection === undefined) return;
    const element = scroller.current;
    const drawn = window.getSelection();
    if (element !== null && drawn !== null && drawn.rangeCount > 0) {
      if (element.contains(drawn.getRangeAt(0).commonAncestorContainer)) drawn.removeAllRanges();
    }
    reveal(selection.start);
  }, [selection?.start, selection?.length]);

  const marks: CodeMark[] = [];
  if (selection !== undefined && selection.length > 0)
    marks.push({ name: "selected", ...selection });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the matches change with the version
  const found = useMemo(() => controller.findMatchRangesInDescription(), [controller, version]);
  for (const range of found) marks.push({ name: "found", ...range });
  const plate = controller.descriptionPlateRange;
  if (plate !== undefined) marks.push({ name: "plate", ...plate });
  if (playing !== undefined) marks.push({ name: "flash", ...playing.range });
  // A line of a code block against a revision: coloured in its own box, as a cell is.
  for (const tint of description.tints) {
    marks.push({ name: tint.removed ? "diff-removed" : "diff-added", ...tint.range });
  }
  /** The tint over a paragraph drawn against a revision, if one is. */
  const tintOf = (paragraph: DescriptionParagraph) => {
    const last = paragraph.runs.at(-1);
    const end = last === undefined ? paragraph.start + 1 : last.start + last.text.length + 1;
    return description.tintAt(paragraph.start, end);
  };
  /**
   * The mark the code's diff puts before a line, in the margin before the paragraph's first
   * line: - what only the revision compared with had, + what only this one has.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.drawTints
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.markInset
   */
  const diffMark = (paragraph: DescriptionParagraph, removed: boolean): ReactNode => (
    <span
      className="code-description-diff-mark"
      data-removed={removed ? "" : undefined}
      style={{
        left: `calc(${DIFF_MARK_INSET - TEXT_INSET.x}px - var(--description-size) * ${paragraph.indent})`,
      }}
      aria-hidden="true"
    >
      {removed ? "-" : "+"}
    </span>
  );

  const drawRun = (run: DescriptionRun): ReactNode =>
    pieces(run, marks).map((piece) => {
      const className = [
        "code-description-run",
        run.strong ? "code-description-strong" : "",
        run.emphasized ? "code-description-emphasized" : "",
        run.strikethrough ? "code-description-struck" : "",
        run.code ? "code-description-code" : "",
      ]
        .filter((each) => each !== "")
        .join(" ");
      const props = {
        className,
        "data-at": piece.start,
        "data-marks": piece.marks.length === 0 ? undefined : piece.marks.join(" "),
      };
      const link = run.link;
      if (link?.kind === "web") {
        return (
          <a
            key={piece.start}
            {...props}
            className={`${className} code-description-link`}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {piece.text}
          </a>
        );
      }
      if (link?.kind === "code") {
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: a link in read text, as the C's names
          // biome-ignore lint/a11y/noStaticElementInteractions: a link in read text, as the C's names
          <span
            key={`${piece.start}:${playing?.serial ?? ""}`}
            {...props}
            className={`${className} code-description-link`}
            onClick={(event) => {
              // A drag that selected text is not a click.
              const drawn = window.getSelection();
              if (drawn !== null && !drawn.isCollapsed) return;
              event.preventDefault();
              controller.followDescriptionLink(piece.start);
            }}
          >
            {piece.text}
          </span>
        );
      }
      return (
        <span key={`${piece.start}:${playing?.serial ?? ""}`} {...props}>
          {piece.text}
        </span>
      );
    });

  const paragraphStyle = (paragraph: DescriptionParagraph): CSSProperties => ({
    paddingTop: `calc(var(--description-size) * ${paragraph.spaceBefore})`,
    paddingBottom: `calc(var(--description-size) * ${paragraph.spaceAfter})`,
    paddingLeft: `calc(var(--description-size) * ${paragraph.indent})`,
  });
  const drawParagraph = (paragraph: DescriptionParagraph, index: number): ReactNode => {
    const section = sections.findIndex((each) => each.range.start === paragraph.runs[0]?.start);
    // A code block's lines are coloured one by one (the marks above).
    const tint = paragraph.kind === "code" ? undefined : tintOf(paragraph);
    return (
      <div
        key={paragraph.start}
        className="code-description-paragraph"
        data-diff={tint === undefined ? undefined : tint.removed ? "removed" : "added"}
        data-kind={paragraph.kind}
        data-level={paragraph.level}
        data-quoted={paragraph.quoted ? "" : undefined}
        data-section={paragraph.kind === "heading" && section >= 0 ? section : undefined}
        data-index={index}
        style={paragraphStyle(paragraph)}
      >
        <div className="code-description-content">
          {tint === undefined ? null : diffMark(paragraph, tint.removed)}
          {/* An item's marker, hung in the margin before its first line. */}
          {paragraph.marker === undefined ? null : (
            <span
              className="code-description-marker"
              data-ordered={paragraph.marker.ordered ? "" : undefined}
              data-at={paragraph.start}
            >
              {paragraph.marker.text}
            </span>
          )}
          {paragraph.runs.map(drawRun)}
        </div>
      </div>
    );
  };

  // The paragraphs, a table's cells gathered into its rows.
  const blocks: ReactNode[] = [];
  const paragraphs = shown.paragraphs;
  for (let at = 0; at < paragraphs.length; ) {
    const paragraph = paragraphs[at];
    if (paragraph === undefined) break;
    const cell = paragraph.cell;
    if (cell === undefined) {
      blocks.push(drawParagraph(paragraph, at));
      at += 1;
      continue;
    }
    const cells: DescriptionParagraph[] = [];
    while (at < paragraphs.length && paragraphs[at]?.cell?.table === cell.table) {
      cells.push(paragraphs[at] as DescriptionParagraph);
      at += 1;
    }
    const rows = Math.max(...cells.map((each) => each.cell?.row ?? 0)) + 1;
    blocks.push(
      <table key={`table:${paragraph.start}`} className="code-description-table">
        <tbody>
          {[...Array(rows).keys()].map((row) => (
            <tr key={`row:${row}`}>
              {[...Array(cell.columns).keys()].map((column) => {
                const shown = cells.find(
                  (each) => each.cell?.row === row && each.cell.column === column
                );
                const tint = shown === undefined ? undefined : tintOf(shown);
                return (
                  <td
                    key={`cell:${column}`}
                    className="code-description-cell"
                    data-diff={tint === undefined ? undefined : tint.removed ? "removed" : "added"}
                    data-header={row === 0 ? "" : undefined}
                  >
                    {shown === undefined ? null : (
                      <div className="code-description-content">{shown.runs.map(drawRun)}</div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  // The column's rows: open, each, until the reader shuts one.
  const outline = useMemo(() => sectionOutline(sections), [sections]);
  const roots = useMemo((): NavigatorTreeNode[] => {
    const node = (row: SectionRow): NavigatorTreeNode => {
      const key = `section:${row.index}`;
      return {
        key,
        children: row.children.map(node),
        row: (isOpen, toggle) => ({
          key,
          cells: [
            {
              disclosure:
                row.children.length === 0
                  ? undefined
                  : { open: isOpen, label: row.title, onToggle: toggle },
              text: row.title,
            },
          ],
          selected: current === row.index,
          onChoose: () => controller.goToDescriptionSection(row.index),
        }),
      };
    };
    return outline.map(node);
  }, [outline, current, controller]);
  const open = useMemo(() => {
    const keys: string[] = [];
    const walk = (row: SectionRow) => {
      keys.push(`section:${row.index}`);
      row.children.forEach(walk);
    };
    outline.forEach(walk);
    return new Set(keys.filter((key) => !shut.has(key)));
  }, [outline, shut]);

  const placeholder = description.placeholderText;
  return (
    <div
      className="code-description-area"
      data-column={controller.showsSectionColumn ? "" : undefined}
    >
      {controller.showsSectionColumn ? (
        // help: panel.code.description-sections
        <div className="code-description-sections" title={L("Sections of the description")}>
          <CodeNavigatorTree
            roots={roots}
            open={open}
            label={L("Sections of the description")}
            onOpenChange={(next, node) => {
              const now = new Set(shut);
              if (next.has(node.key)) now.delete(node.key);
              else now.add(node.key);
              setShut(now);
            }}
          />
        </div>
      ) : null}
      <div className="code-description">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: read-only text with its own menu */}
        <div
          ref={scroller}
          className="code-description-text"
          // The description takes the keyboard, so Back and Forward reach the pane.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the description is read with the keyboard
          tabIndex={0}
          style={{ padding: `${TEXT_INSET.y}px ${TEXT_INSET.x}px` }}
          // A press gives the selection back to the reader.
          onMouseDown={(event) => {
            if (event.button === 0) controller.descriptionPressed();
          }}
          onScroll={(event) => {
            controller.keptDescriptionScroll = event.currentTarget.scrollTop;
            followReading();
          }}
          // The right-click menu is what read-only text needs.
          onContextMenu={(event) => {
            const element = scroller.current;
            openContextMenu(event, [
              {
                label: L("Copy"),
                onSelect: () => void writePlainText(window.getSelection()?.toString() ?? ""),
              },
              {
                label: L("Select All"),
                onSelect: () => {
                  if (element === null) return;
                  const range = document.createRange();
                  range.selectNodeContents(element);
                  window.getSelection()?.removeAllRanges();
                  window.getSelection()?.addRange(range);
                },
              },
            ]);
          }}
        >
          {blocks}
        </div>
        {placeholder === "" ? null : (
          // help: panel.code.description
          <div className="code-description-placeholder">{placeholder}</div>
        )}
        {/* Over the text's corner: the way out of the description from where it is read. */}
        {/* help: panel.code.description */}
        <button
          type="button"
          className="code-description-close"
          aria-label={L("Close")}
          title={L("Close the description")}
          onClick={() => controller.showDescription(false)}
        >
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <circle cx="10" cy="10" r="9" fill="currentColor" />
            <path
              d="M6.8 6.8 13.2 13.2M13.2 6.8 6.8 13.2"
              stroke="var(--surface)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
