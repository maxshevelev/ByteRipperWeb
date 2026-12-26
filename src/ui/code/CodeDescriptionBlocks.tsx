import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import type {
  CodeDescription,
  DescriptionParagraph,
  DescriptionRun,
} from "@/ui/code/codeDescription";
import type { CodeMark } from "@/ui/code/codeText";
import { openContextMenu } from "@/ui/shell/ContextMenu";

/** How far the text stands in from the view's sides, and from its top and bottom. */
const TEXT_INSET = { x: 20, y: 8 };
/** Where the diff's + and − stand: in the text's left margin. */
const DIFF_MARK_INSET = 6;

/** The text's inset, as its scroller takes it. */
export const DESCRIPTION_PADDING: CSSProperties = {
  padding: `${TEXT_INSET.y}px ${TEXT_INSET.x}px`,
};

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
 * The right-click menu read-only text needs: its selection copied, and all of it selected.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#DescriptionTextView.menu
 */
export function openDescriptionMenu(event: MouseEvent, text: HTMLElement | null): void {
  openContextMenu(event, [
    {
      label: L("Copy"),
      onSelect: () => void writePlainText(window.getSelection()?.toString() ?? ""),
    },
    {
      label: L("Select All"),
      onSelect: () => {
        if (text === null) return;
        const range = document.createRange();
        range.selectNodeContents(text);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      },
    },
  ]);
}

/**
 * The description's paragraphs and tables, drawn: what the Code panel's Description and the
 * reader without a code beside it both show. With no `onFollow` a link into the code is plain
 * text.
 *
 * @web-only upstream's reader holds the panel's own view (`CodeDescriptionReader.view`)
 */
export function CodeDescriptionBlocks({
  description,
  marks = [],
  serial,
  onFollow,
}: {
  readonly description: CodeDescription;
  readonly marks?: readonly CodeMark[];
  /** The flash playing, so that a new one plays from its start. */
  readonly serial?: number | undefined;
  /** A link into the code was followed: where it stands in the text. */
  readonly onFollow?: ((at: number) => void) | undefined;
}): ReactNode {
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
      if (link?.kind === "code" && onFollow !== undefined) {
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: a link in read text, as the C's names
          // biome-ignore lint/a11y/noStaticElementInteractions: a link in read text, as the C's names
          <span
            key={`${piece.start}:${serial ?? ""}`}
            {...props}
            className={`${className} code-description-link`}
            onClick={(event) => {
              // A drag that selected text is not a click.
              const drawn = window.getSelection();
              if (drawn !== null && !drawn.isCollapsed) return;
              event.preventDefault();
              onFollow(piece.start);
            }}
          >
            {piece.text}
          </span>
        );
      }
      return (
        <span key={`${piece.start}:${serial ?? ""}`} {...props}>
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
    const section = description.sections.findIndex(
      (each) => each.range.start === paragraph.runs[0]?.start
    );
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
  const paragraphs = description.document.paragraphs;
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
    // Found by its place: a table may have thousands of cells.
    const placed = new Map<number, DescriptionParagraph>();
    let rows = 1;
    for (const each of cells) {
      if (each.cell === undefined) continue;
      const place = each.cell.row * cell.columns + each.cell.column;
      if (!placed.has(place)) placed.set(place, each);
      rows = Math.max(rows, each.cell.row + 1);
    }
    blocks.push(
      <table key={`table:${paragraph.start}`} className="code-description-table">
        <tbody>
          {[...Array(rows).keys()].map((row) => (
            <tr key={`row:${row}`}>
              {[...Array(cell.columns).keys()].map((column) => {
                const shown = placed.get(row * cell.columns + column);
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
  return blocks;
}
