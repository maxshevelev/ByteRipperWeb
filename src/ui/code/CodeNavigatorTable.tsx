import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useCodeFonts } from "@/ui/code/codeFonts";
import type { NavigatorMarkSpec, NavigatorSymbol } from "@/ui/code/codeNavigatorMarks";
import { spelledKey } from "@/ui/code/navigatorKey";
import { rowsToDraw, useScrollWindow } from "@/ui/code/scrollWindow";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { exitingExtent, ROW_KEY_ATTRIBUTE, useTreeMotion } from "@/ui/toolPanel/treeMotion";

/**
 * What every list and tab of the code navigator is drawn with, once, so they read as one: the
 * row, its cell — the indent, the chevron, the mark, the words, what stands after them — the
 * inset table the four lists share, and the tree the tabs draw.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorRowView
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.dress
 */

/**
 * A row's height: the navigator's, which follows the code's size (`navigatorRowHeight`) — 19 at the
 * default 13.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorRowHeight
 */
function useNavigatorRow(): number {
  return useCodeFonts().navigatorRow;
}

/**
 * How tall the header over a table with columns is: a row's height, and never under 17.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader.frame
 */
export function navigatorHeaderHeight(rowHeight: number): number {
  return Math.max(rowHeight, 17);
}

/**
 * Where a list scrolled to `scrollTop` stands once its rows, `before` high, are `rowHeight` high:
 * the same row at the top, and the same part of it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
 */
export function scrollTopAtRowHeight(scrollTop: number, before: number, rowHeight: number): number {
  return (scrollTop / before) * rowHeight;
}

/**
 * The row at the top of a tree scrolled to `scrollTop`, of `count` rows whose bottoms, in order,
 * `bottomOf` gives: the first that reaches below the top, found by halves; undefined for a tree
 * with no rows.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.reloadKeepingPlace
 */
export function rowAtTop(
  count: number,
  bottomOf: (row: number) => number,
  scrollTop: number
): number | undefined {
  if (count === 0) return undefined;
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (bottomOf(middle) > scrollTop) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The room the chevron and its gap take before a row's mark.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.disclosureRoom
 */
export const DISCLOSURE_ROOM = 13 + 4;

/** What a cell holds: the row's words and what stands around them. */
export interface NavigatorCellModel {
  /** How far the row starts past the cell's own edge, in pixels. */
  readonly indent?: number | undefined;
  /**
   * The chevron: open or shut and what it does; `room` keeps its place with none in it, so names
   * line up under names. Nothing, no room.
   */
  readonly disclosure?:
    | { readonly open: boolean; readonly label: string; readonly onToggle: () => void }
    | "room"
    | undefined;
  readonly mark?: NavigatorMarkSpec | undefined;
  /** The words, plain or in parts of their own. */
  readonly text: ReactNode;
  /** A heading's: one weight up, in grey. Bold: a call tree's way, a change unread. */
  readonly weight?: "heading" | "bold" | undefined;
  /** Grey: Ghidra's placeholder name, a place, a value the analysis could not settle. */
  readonly quiet?: boolean | undefined;
  /** In the code font: an address, a code. */
  readonly code?: boolean | undefined;
  /** The whole of what the words say, when the column may cut them. */
  readonly tooltip?: string | undefined;
  /** A control right after the words: a heading's (?), a group's (i). */
  readonly accessory?: ReactNode;
  /** The capsule a revision puts on what it changed. */
  readonly badge?: string | undefined;
  /** The words run on to the lines they need, the row as tall as they are. */
  readonly wraps?: boolean | undefined;
}

/** A row of a navigator list. */
export interface NavigatorRowModel {
  readonly key: string;
  /** One cell, or one per column of a table with a header. */
  readonly cells: readonly NavigatorCellModel[];
  readonly title?: string | undefined;
  readonly selected?: boolean | undefined;
  /** In a call tree, the place being read: its node marked in the colour text is selected in. */
  readonly openPlace?: boolean | undefined;
  /** Nothing to choose: a line that only says something. */
  readonly inert?: boolean | undefined;
  /** How deep in its tree the row stands, 1 at the top, as a screen reader says it; by default 1. */
  readonly level?: number | undefined;
  readonly onChoose?: (() => void) | undefined;
  /** What a double click opens. */
  readonly onOpen?: (() => void) | undefined;
  readonly onContextMenu?: ((event: ReactMouseEvent) => void) | undefined;
}

/** A column of a table that has a header: its title and its width, or the room left. */
export interface NavigatorColumn {
  readonly title: string;
  readonly width?: number | undefined;
}

/**
 * The selection of a call tree marks the node alone, its mark and name: a function stands at each
 * of its places there, and that many bands across the list would bury the tree.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorRowView.marksNode
 */
export type NavigatorSelectionStyle = "band" | "node";

/**
 * One mark: a glyph in white on a small coloured square with rounded corners, a letter in the
 * colour framed by it, a bare symbol, or a library's name in a frame of its own width. On a
 * selected row the mark keeps its colours on a light plate rather than turning round, so it reads
 * as the same mark on a highlight.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.image
 * @upstream-differs drawn by the stylesheet over a span, the plate by the selected row's rule
 */
export function CodeNavigatorMark({ mark }: { readonly mark: NavigatorMarkSpec }) {
  const glyph = mark.glyph;
  const content =
    glyph.kind === "letter" || glyph.kind === "framedLetter" ? (
      <span className="code-mark-letter" data-long={glyph.text.length > 1 ? "" : undefined}>
        {glyph.text}
      </span>
    ) : glyph.kind === "badge" ? (
      <span className="code-mark-label">{glyph.text}</span>
    ) : (
      <NavigatorSymbolGlyph symbol={glyph.symbol} />
    );
  return (
    <span
      className="code-mark"
      data-glyph={glyph.kind}
      style={{ "--mark-color": `var(--nav-color-${mark.color})` } as CSSProperties}
      aria-hidden="true"
    >
      {content}
    </span>
  );
}

/**
 * A symbol of the marks, drawn after the SF Symbol it stands for.
 *
 * @upstream-differs a browser has no SF Symbols: an inline drawing, stroked in the mark's ink
 */
export function NavigatorSymbolGlyph({
  symbol,
  className,
}: {
  readonly symbol: NavigatorSymbol;
  readonly className?: string | undefined;
}) {
  const filled = symbol === "folder.fill" || symbol === "questionmark.folder.fill";
  return (
    <svg
      className={className}
      viewBox="0 0 12 12"
      aria-hidden="true"
      data-filled={filled ? "" : undefined}
    >
      {symbolPath(symbol)}
    </svg>
  );
}

function symbolPath(symbol: NavigatorSymbol): ReactNode {
  switch (symbol) {
    case "checkmark":
      return <path d="M2.4 6.3 4.9 8.8 9.6 3.4" />;
    case "circle.lefthalf.filled":
      return (
        <>
          <circle cx="6" cy="6" r="4" />
          <path d="M6 2a4 4 0 0 0 0 8Z" data-fill="" />
        </>
      );
    case "gearshape":
      return (
        <>
          <circle cx="6" cy="6" r="1.6" />
          <path d="M6 1.4v1.5M6 9.1v1.5M1.4 6h1.5M9.1 6h1.5M2.75 2.75l1.06 1.06M8.19 8.19l1.06 1.06M2.75 9.25l1.06-1.06M8.19 3.81l1.06-1.06" />
          <circle cx="6" cy="6" r="3.2" />
        </>
      );
    case "building.columns.fill":
      return (
        <path d="M1.8 4.2 6 1.8l4.2 2.4ZM2.8 5v3.6M4.9 5v3.6M7.1 5v3.6M9.2 5v3.6M1.6 10h8.8" />
      );
    case "minus":
      return <path d="M3 6h6" />;
    case "circle.dashed":
      return <circle cx="6" cy="6" r="3.8" strokeDasharray="1.6 1.4" />;
    case "questionmark":
      return <path d="M4.3 4.3a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.3v.5M6 9.4v.2" />;
    case "folder.fill":
      return (
        <path d="M1 3.2a.8.8 0 0 1 .8-.8h2.6l1.1 1.2h4.7a.8.8 0 0 1 .8.8v4.9a.8.8 0 0 1-.8.8H1.8a.8.8 0 0 1-.8-.8Z" />
      );
    case "questionmark.folder.fill":
      return (
        <>
          <path d="M1 3.2a.8.8 0 0 1 .8-.8h2.6l1.1 1.2h4.7a.8.8 0 0 1 .8.8v4.9a.8.8 0 0 1-.8.8H1.8a.8.8 0 0 1-.8-.8Z" />
          <path d="M4.9 5.4a1.1 1.1 0 1 1 1.6 1c-.3.2-.5.4-.5.8M6 8.4v.1" data-cut="" />
        </>
      );
    case "square.and.arrow.up":
      return <path d="M6 1.5v6M3.8 3.7 6 1.5l2.2 2.2M2.5 6v4h7V6" />;
    case "magnifyingglass":
      return <path d="M5 1.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4ZM7.4 7.4l2.8 2.8" />;
    case "bell":
      return <path d="M3 8.5V5.5a3 3 0 0 1 6 0v3l1 1H2l1-1ZM5 10.5h2" />;
    case "flowchart":
      return (
        <path d="M4 1.5h4v2.5H4zM6 4v2M2 6h8M2 6v2M10 6v2M0.8 8h2.4v2.5H0.8zM8.8 8h2.4v2.5H8.8z" />
      );
    case "bolt":
      return <path d="M6.8 1.2 2.8 6.6h3l-.6 4.2 4-5.4h-3Z" />;
    case "arrow.left.arrow.right":
      return <path d="M1.5 4h8.5M8 2l2 2-2 2M10.5 8H2M4 6 2 8l2 2" />;
    case "memorychip":
      return <path d="M3 2.5h6v7H3ZM1.2 4h1.8M1.2 6h1.8M1.2 8h1.8M9 4h1.8M9 6h1.8M9 8h1.8" />;
    case "point.3.connected.trianglepath.dotted":
      return (
        <>
          <circle cx="6" cy="2.4" r="1.2" />
          <circle cx="2.4" cy="9.2" r="1.2" />
          <circle cx="9.6" cy="9.2" r="1.2" />
          <path d="M5.4 3.5 3 8.1M6.6 3.5 9 8.1M3.7 9.2h4.6" strokeDasharray="1 1" />
        </>
      );
    case "cable.connector":
      return <path d="M3.5 1.5h5v4.5h-5ZM4.8 1.5V0.6M7.2 1.5V0.6M6 6v5" />;
    case "internaldrive":
      return <path d="M1.5 3.5h9v5h-9ZM1.5 6h9M8.4 7.3h.6" />;
    case "book":
      return (
        <path d="M6 3.2C4.8 2.3 3.2 2 1.5 2.1v7.3c1.7-.1 3.3.2 4.5 1.1 1.2-.9 2.8-1.2 4.5-1.1V2.1C8.8 2 7.2 2.3 6 3.2Zm0 0v7.3" />
      );
  }
}

/**
 * A row's cell: the indent, the chevron that opens what is under the row, the mark, the words and
 * what stands after them — a control right after the words, the capsule at the trailing edge.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsAccessory
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsDisclosure
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsCalls
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsMark
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsBadge
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.headingAttributes
 */
export function CodeNavigatorCell({ cell }: { readonly cell: NavigatorCellModel }) {
  const disclosure = cell.disclosure;
  return (
    <span
      className="code-nav-cell"
      data-weight={cell.weight}
      data-quiet={cell.quiet ? "" : undefined}
      data-code={cell.code ? "" : undefined}
      data-wraps={cell.wraps ? "" : undefined}
      title={cell.tooltip}
      style={cell.indent ? { paddingLeft: 4 + cell.indent } : undefined}
    >
      {disclosure === undefined ? null : disclosure === "room" ? (
        <span className="code-nav-twist" />
      ) : (
        <button
          type="button"
          className="code-nav-twist"
          tabIndex={-1}
          aria-label={disclosure.label}
          aria-expanded={disclosure.open}
          title={disclosure.label}
          onClick={(event) => {
            event.stopPropagation();
            disclosure.onToggle();
          }}
        >
          <DisclosureChevron open={disclosure.open} />
        </button>
      )}
      <span className="code-nav-node">
        {cell.mark === undefined ? null : <CodeNavigatorMark mark={cell.mark} />}
        <span className="code-nav-text">{cell.text}</span>
        {/* At the row's trailing edge, and part of what a selected node is marked over.
            @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.nodeFrame */}
        {cell.badge === undefined ? null : <span className="code-nav-badge">{cell.badge}</span>}
      </span>
      {cell.accessory}
    </span>
  );
}

/** A row's id on the page, for the list to name the one chosen: its key, as an id may be spelled. */
const navigatorRowID = (list: string, key: string): string => `${list}-${spelledKey(key)}`;

/** Whether the row's branch is open; undefined for a row with nothing to open. */
const openOf = (row: NavigatorRowModel): boolean | undefined => {
  for (const { disclosure } of row.cells)
    if (typeof disclosure === "object") return disclosure.open;
  return undefined;
};

/**
 * The id of the row chosen, which the list tells a screen reader as its active one: the keyboard
 * stays on the list while the arrows walk its rows. Undefined while it is not among `drawn`.
 */
const activeRowID = (list: string, drawn: readonly NavigatorRowModel[]): string | undefined => {
  const chosen = drawn.find((row) => row.selected === true);
  return chosen === undefined ? undefined : navigatorRowID(list, chosen.key);
};

/**
 * A row as every list of the navigator draws it: its cells, the selection the inset list gives
 * it — the system's rounded block clear of the panel's edges — and the click that chooses it.
 */
function NavigatorRow({
  row,
  top,
  exiting,
  columns,
  list,
  level = row.level ?? 1,
}: {
  readonly row: NavigatorRowModel;
  /** The list's own id, which its rows' ids start with (`navigatorRowID`). */
  readonly list: string;
  readonly level?: number | undefined;
  readonly top?: number | undefined;
  readonly exiting?: { readonly index: number } | undefined;
  readonly columns: boolean;
}) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list takes the arrows itself
    // biome-ignore lint/a11y/useFocusableInteractive: a click leaves the keyboard on the list, which names the row chosen
    <div
      className="code-nav-row"
      role="treeitem"
      id={exiting === undefined ? navigatorRowID(list, row.key) : undefined}
      aria-level={level}
      aria-expanded={openOf(row)}
      aria-selected={row.selected === true}
      data-selected={row.selected && exiting === undefined ? "" : undefined}
      data-open-place={row.openPlace ? "" : undefined}
      data-columns={columns ? "" : undefined}
      {...(exiting === undefined
        ? { [ROW_KEY_ATTRIBUTE]: row.key }
        : { "data-motion": "under", "data-motion-exit": "", "aria-hidden": true })}
      style={top === undefined ? undefined : { top }}
      title={row.title}
      onClick={exiting === undefined && !row.inert ? row.onChoose : undefined}
      onDoubleClick={exiting === undefined ? row.onOpen : undefined}
      onContextMenu={exiting === undefined ? row.onContextMenu : undefined}
    >
      {row.cells.map((cell, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its column
        <CodeNavigatorCell key={at} cell={cell} />
      ))}
    </div>
  );
}

/**
 * A row's key, the one function for every render: the motion replays its change whenever the
 * function it keys rows by is another, so a new arrow at each render would play a move twice —
 * again when the rows that went are taken away.
 */
const navigatorRowKey = (row: NavigatorRowModel): string => row.key;

/**
 * The navigator's table, which the Functions list and the Strings, POST and Status lists all are:
 * one column of rows, or columns under a header that stays at the top; every row the navigator's
 * height, drawn only where the list is on screen; the rows of a branch that opens or shuts in
 * motion, as an outline's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.layOutNavigatorColumns
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader
 */
export function CodeNavigatorTable({
  rows,
  columns,
  selection = "band",
  label,
  keepVisible,
  scrollsSideways = false,
  empty,
  onArrow,
  onSideArrow,
  onCopy,
  scrollerRef,
}: {
  readonly rows: readonly NavigatorRowModel[];
  /** Columns under a header; nothing, one column and no header. */
  readonly columns?: readonly NavigatorColumn[] | undefined;
  readonly selection?: NavigatorSelectionStyle;
  readonly label: string;
  /** The row kept on screen: the one chosen. */
  readonly keepVisible?: number | undefined;
  readonly scrollsSideways?: boolean;
  /** What the list says when it has no rows. */
  readonly empty?: string | undefined;
  readonly onArrow?: ((step: 1 | -1) => void) | undefined;
  /** ← (false) or → (true): answers whether the list took it. */
  readonly onSideArrow?: ((right: boolean) => boolean) | undefined;
  readonly onCopy?: ((event: React.ClipboardEvent) => void) | undefined;
  readonly scrollerRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const list = useId();
  const ownScroller = useRef<HTMLDivElement>(null);
  const scroller = scrollerRef ?? ownScroller;
  const spacer = useRef<HTMLDivElement>(null);
  const { scrollTop, height, onScroll } = useScrollWindow(scroller);
  const rowHeight = useNavigatorRow();
  const motion = useTreeMotion(rows, navigatorRowKey, spacer, rowHeight, scroller);
  const headed = columns !== undefined && columns.length > 0;
  const header = headed ? navigatorHeaderHeight(rowHeight) : 0;

  // A new size: the row at the top stays there, at the part of it that showed. From the scroll last
  // heard of, the element's own being cut already where the rows got shorter.
  const heightBefore = useRef(rowHeight);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new row height alone
  useLayoutEffect(() => {
    const before = heightBefore.current;
    heightBefore.current = rowHeight;
    const element = scroller.current;
    if (element === null || before === rowHeight) return;
    element.scrollTop = scrollTopAtRowHeight(scrollTop, before, rowHeight);
  }, [rowHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: on another row, not on a scroll or a size
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || keepVisible === undefined) return;
    const top = keepVisible * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + element.clientHeight - header) {
      element.scrollTop = top + rowHeight - element.clientHeight + header;
    }
  }, [keepVisible]);

  if (rows.length === 0 && empty !== undefined) {
    return <div className="code-navigator-empty">{empty}</div>;
  }
  const { first, last } = rowsToDraw(scrollTop, height, rowHeight, rows.length);
  const drawn = rows.slice(first, last);
  const template = headed
    ? columns
        .map((column) => (column.width === undefined ? "minmax(0, 1fr)" : `${column.width}px`))
        .join(" ")
    : undefined;
  const minWidth = headed
    ? columns.reduce((sum, column) => sum + (column.width ?? 0), 0) + 2 * ROW_INSET
    : undefined;
  return (
    <div
      ref={scroller}
      className="code-nav-table"
      role="tree"
      aria-label={label}
      aria-activedescendant={activeRowID(list, drawn)}
      tabIndex={0}
      data-selection={selection}
      data-scrolls-sideways={scrollsSideways ? "" : undefined}
      style={
        template === undefined ? undefined : ({ "--code-nav-columns": template } as CSSProperties)
      }
      onScroll={onScroll}
      onCopy={onCopy}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          if (onSideArrow?.(event.key === "ArrowRight") === true) event.preventDefault();
          return;
        }
        if (onArrow === undefined) return;
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        onArrow(event.key === "ArrowDown" ? 1 : -1);
      }}
    >
      {headed ? (
        <div className="code-nav-header" aria-hidden="true" style={{ minWidth }}>
          {columns.map((column) => (
            <span key={column.title} className="code-nav-title">
              {column.title}
            </span>
          ))}
        </div>
      ) : null}
      <div
        ref={spacer}
        className="code-nav-spacer"
        style={{
          height: Math.max(rows.length * rowHeight, exitingExtent(motion.exiting, rowHeight)),
          minWidth,
        }}
      >
        {motion.exiting.map((gone) => (
          <NavigatorRow
            key={`exit:${gone.key}`}
            row={gone.row}
            top={gone.index * rowHeight}
            exiting={{ index: gone.index }}
            columns={headed}
            list={list}
          />
        ))}
        {drawn.map((row, offset) => (
          <NavigatorRow
            key={row.key}
            row={row}
            top={(first + offset) * rowHeight}
            columns={headed}
            list={list}
          />
        ))}
      </div>
    </div>
  );
}

/** How far a row's selection stands in from the list's edges: the inset list's. */
const ROW_INSET = 8;

/** Where a shown row of a tree stands: the row it is under, and whether it opens and is open. */
interface TreePlace {
  readonly level: number;
  readonly parent: number | undefined;
  readonly opens: boolean;
  readonly open: boolean;
  readonly toggle: () => void;
}

/** A row of a tab's tree: a node with what is under it. */
export interface NavigatorTreeNode {
  readonly key: string;
  /** The rows a level under it, in order. */
  readonly children?: readonly NavigatorTreeNode[] | undefined;
  /** Whether it opens: by default, when it has rows under it. */
  readonly expandable?: boolean | undefined;
  /** The row as it is drawn, open or shut, its chevron's toggle given. */
  readonly row: (open: boolean, toggle: () => void) => NavigatorRowModel;
}

/**
 * The tree every navigator tab draws — Interfaces, and the Search tab and a record's section after
 * it: the tab's nodes, a branch opened and shut by its chevron with the rows moving as the Functions
 * list's do, a row chosen by a click. A row may wrap, as tall as its lines.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.toggle
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.isExpandable
 * @upstream-differs the tree lays its rows out in the page's flow, so a row that wraps is as tall as
 * its lines without measuring it
 */
export function CodeNavigatorTree({
  roots,
  open,
  onOpenChange,
  label,
  onOtherKey,
  keyTable = false,
}: {
  readonly roots: readonly NavigatorTreeNode[];
  readonly open: ReadonlySet<string>;
  readonly onOpenChange: (open: Set<string>, node: NavigatorTreeNode) => void;
  readonly label: string;
  /** A key the tree does not answer itself, as Space for the large details: whether it was taken. */
  readonly onOtherKey?: ((event: React.KeyboardEvent<HTMLDivElement>) => boolean) | undefined;
  /** Whether the tree is the table its panel's details belong to (`data-key-table`). */
  readonly keyTable?: boolean;
}) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Made again only when the tree or what is open changes: the motion plays each change of the
  // rows, and rows made anew at every render would be a change at every render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the toggle is read when it is pressed
  const { shown, places } = useMemo(() => {
    const rows: NavigatorRowModel[] = [];
    const where: TreePlace[] = [];
    const walk = (node: NavigatorTreeNode, parent: number | undefined) => {
      const isOpen = open.has(node.key);
      const toggle = () => {
        const next = new Set(open);
        if (isOpen) next.delete(node.key);
        else next.add(node.key);
        onOpenChange(next, node);
      };
      const at = rows.length;
      rows.push(node.row(isOpen, toggle));
      where.push({
        parent,
        level: parent === undefined ? 1 : (where[parent]?.level ?? 0) + 1,
        open: isOpen,
        opens: node.expandable ?? (node.children?.length ?? 0) > 0,
        toggle,
      });
      if (isOpen) for (const child of node.children ?? []) walk(child, at);
    };
    for (const root of roots) walk(root, undefined);
    return { shown: rows, places: where };
  }, [roots, open]);
  const motion = useTreeMotion(shown, navigatorRowKey, list, useNavigatorRow(), scroller);
  // A new size: the row that was at the top is at the top again, its rows made in the new size —
  // a row that wraps grows by more than its font. Taken as the tree last stood: from each scroll,
  // and after each drawing at the size it is drawn at.
  // @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.zoomChanged
  // @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.reloadKeepingPlace
  // @upstream-differs the row at the top is noted as the tree is scrolled and drawn, where
  // upstream reads it from the outline at the zoom's notification: a page has no moment between
  // the new size and the rows laid out in it
  const size = useCodeFonts().navigatorSize;
  const sizeBefore = useRef(size);
  const topKey = useRef<string | undefined>(undefined);
  const noteLater = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noteTop = () => {
    const element = scroller.current;
    const rows = list.current;
    if (element === null || rows === null) return;
    // While rows open or shut in motion they are drawn where they are passing, not where they
    // stand: the top is noted once they have come to rest.
    const playing = motion.playingFor();
    if (playing > 0) {
      clearTimeout(noteLater.current);
      noteLater.current = setTimeout(noteTop, playing);
      return;
    }
    const origin = element.getBoundingClientRect().top - element.scrollTop;
    const at = rowAtTop(
      shown.length,
      (row) => (rows.children[row]?.getBoundingClientRect().bottom ?? origin) - origin,
      element.scrollTop
    );
    topKey.current = at === undefined ? undefined : shown[at]?.key;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new size alone
  useLayoutEffect(() => {
    if (sizeBefore.current === size) return;
    sizeBefore.current = size;
    const element = scroller.current;
    const at = shown.findIndex((row) => row.key === topKey.current);
    const row = at < 0 ? undefined : list.current?.children[at];
    if (element === null || row === undefined) return;
    element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top;
  }, [size]);
  // After the size's own: the top as this drawing left it.
  useLayoutEffect(noteTop);
  useEffect(() => () => clearTimeout(noteLater.current), []);
  /**
   * The keys an outline answers: ↑ and ↓ walk the rows, each chosen as a click chooses it; → opens
   * the row chosen and ← closes it, or goes up to the row it is under.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.outlineViewSelectionDidChange
   * @upstream-differs AppKit's outline answers the keys itself; here the tree does
   */
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const here = shown.findIndex((row) => row.selected === true);
    const choose = (at: number) => {
      const row = shown[at];
      if (row === undefined) return;
      row.onChoose?.();
      list.current?.children[at]?.scrollIntoView({ block: "nearest" });
    };
    const step = (by: 1 | -1) => {
      let at = here < 0 ? (by > 0 ? 0 : shown.length - 1) : here + by;
      while (shown[at]?.inert === true) at += by;
      if (at >= 0 && at < shown.length) choose(at);
    };
    const place = places[here];
    switch (event.key) {
      case "ArrowDown":
        step(1);
        break;
      case "ArrowUp":
        step(-1);
        break;
      case "ArrowRight":
        if (place?.opens === true && !place.open) place.toggle();
        break;
      case "ArrowLeft":
        if (place === undefined) return;
        if (place.open) place.toggle();
        else if (place.parent !== undefined) choose(place.parent);
        break;
      default:
        if (onOtherKey?.(event) !== true) return;
    }
    event.preventDefault();
  };
  return (
    <div ref={scroller} className="code-nav-tree-scroll" onScroll={noteTop}>
      <div
        ref={list}
        className="code-nav-tree"
        role="tree"
        aria-label={label}
        aria-activedescendant={activeRowID(id, shown)}
        tabIndex={0}
        data-key-table={keyTable ? "" : undefined}
        onKeyDown={onKeyDown}
      >
        {shown.map((row, at) => (
          <NavigatorRow
            key={row.key}
            row={row}
            columns={false}
            list={id}
            level={places[at]?.level}
          />
        ))}
        {motion.exiting.map((gone) => (
          <NavigatorRow
            key={`exit:${gone.key}`}
            row={gone.row}
            top={gone.top}
            exiting={{ index: gone.index }}
            columns={false}
            list={id}
          />
        ))}
      </div>
    </div>
  );
}
