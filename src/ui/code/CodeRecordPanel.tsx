import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RecordRow } from "@/core/codeAnalysis/moduleRecords";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import { useLargeDetailOf, useLargeDetailReturningTo } from "@/state/largeDetailStore";
import type { NodeDetail } from "@/tools/toolDetail";
import {
  CodeNavigatorTree,
  DISCLOSURE_ROOM,
  type NavigatorCellModel,
  type NavigatorTreeNode,
} from "@/ui/code/CodeNavigatorTable";
import { useCodeFonts } from "@/ui/code/codeFonts";
import type { CodePaneController } from "@/ui/code/codePaneController";
import type { CodeRecordGroup } from "@/ui/code/codeRecordSection";
import {
  type CodeRecordSectionState,
  type DetailsLink,
  groupHasInfo,
  groupInfoText,
  type RecordDetails,
  type RecordRowDrawing,
} from "@/ui/code/codeRecordSectionState";
import { HelpPopover } from "@/ui/help/HelpPopover";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { PaneDivider } from "@/ui/shell/PaneDivider";
import { detailSplitProps } from "@/ui/toolPanel/detailFold";
import { type ListedField, ToolDetail, toggleLargeDetailByUser } from "@/ui/toolPanel/ToolDetail";
import { ToolPanelInfoButton } from "@/ui/toolPanel/ToolPanelInfoButton";
import { ToolPanelPopover, ToolPanelPopoverProse } from "@/ui/toolPanel/ToolPanelPopover";

/** A branch's key in the tree. */
const groupKey = (value: string): string => `g:${value}`;

/** The list's share of the height over the details at first: the details take 0.4. */
const LIST_SHARE = 0.6;

/** Nothing chosen: the details have nothing to list. */
const NO_DETAIL: NodeDetail = { title: "", fields: [], tables: [] };

/**
 * A record section in the navigator, drawn as the Functions list is: the line over the list — the
 * record's name and its status, and an (i) for what the review says of it — the rows, one line a
 * row or a tree of branches, the selected row's details under them in the panels' details pane,
 * and the filter at the foot. What it shows and does is `CodeRecordSectionState`'s.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.legendTitle
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.statusInfo
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.detailPane
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.splitter
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.groupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.measureKeys
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.copyRows
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordGroupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordRowCell
 * @upstream-differs the labels' column is measured over the rows drawn, which the browser lays
 * out, where upstream measures every row's key with the font
 */
// help: panel.code.record-sections
export function CodeRecordPanel({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const state = controller.recordPanel;
  const split = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const statusButton = useRef<HTMLSpanElement>(null);
  const [share, setShare] = useState(LIST_SHARE);
  const [groupAnchor, setGroupAnchor] = useState<HTMLElement | null>(null);
  const large = useLargeDetailOf(split);
  const returning = useLargeDetailReturningTo(split);
  const [keyWidth, setKeyWidth] = useState<number | undefined>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const roots = useMemo(
    () =>
      treeOf(state, (value, anchor) => {
        // The (i) of a branch hangs its popover off itself.
        setGroupAnchor(anchor);
        state.showGroupInfo(value);
      }),
    [state, version]
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the branches open change with the version
  const open = useMemo(
    () =>
      new Set(
        state.listItems.flatMap((item) =>
          item.kind === "group" && state.isOpen(item.group.value)
            ? [groupKey(item.group.value)]
            : []
        )
      ),
    [state, version]
  );
  // Built once a change: the event log's rows stay the same object between changes, so an (i)
  // opened on one stays open as the pane redraws for anything else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the details change with the version
  const details = useMemo(() => state.details, [state, version]);
  const detail = useMemo(() => nodeDetailOf(details), [details]);

  // The labels start in one column, past the widest key and its mark: measured again as the rows
  // change, and as the navigator's size follows the code's.
  const size = useCodeFonts().navigatorSize;
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as the rows change
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    let widest = 0;
    for (const key of element.querySelectorAll(".code-record-keytext")) {
      widest = Math.max(widest, key.getBoundingClientRect().width);
    }
    const next = widest > 0 ? Math.ceil(widest + 8) : undefined;
    if (next !== keyWidth) setKeyWidth(next);
  }, [version, roots, open, size]);

  // A row selected from elsewhere — a ref followed — is brought on screen, on the state's ask.
  useLayoutEffect(() => {
    if (state.revealVersion === 0) return;
    list.current
      ?.querySelector(".code-nav-row[data-selected]")
      ?.scrollIntoView({ block: "nearest" });
  }, [state.revealVersion]);

  // Back to a record, or a new revision of it: the scroll where the reader left it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the state's ask alone
  useLayoutEffect(() => {
    const scroller = list.current?.querySelector(".code-nav-tree-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = state.scrollTop;
  }, [state.scrollVersion]);

  const empty = state.shownEmptyText;
  const popover = state.popover;
  const group = popover?.kind === "group" ? state.groupOf(popover.value) : undefined;
  const info = state.statusInfo;

  return (
    <div className="code-records">
      <div className="code-records-legend">
        {/* The record's name and its status on one line; a click on it opens what the review
            says of the record, as the (i) after it does. */}
        <button type="button" className="code-records-title" onClick={() => state.showStatusInfo()}>
          <span className="code-records-name">{state.shownTitle}</span>
          <span className="code-records-status"> · {state.shortStatus}</span>
        </button>
        {state.hasStatusInfo ? (
          <span ref={statusButton} className="code-records-info">
            {/* help: panel.code.record-sections */}
            <ToolPanelInfoButton
              name={L("What the record's rows cover and what the review has not checked")}
              tooltip={L("What the record's rows cover and what the review has not checked")}
              onOpen={() => state.showStatusInfo()}
            />
          </span>
        ) : null}
      </div>
      {state.shownRows.length === 0 ? (
        <div className="code-navigator-empty">{empty}</div>
      ) : (
        <div
          className="tool-split code-records-split"
          ref={split}
          data-detail-owner=""
          {...detailSplitProps(share, large, detail, returning)}
        >
          <div
            ref={list}
            className="code-records-list"
            style={
              keyWidth === undefined
                ? undefined
                : ({ "--record-key-width": `${keyWidth}px` } as CSSProperties)
            }
            // A scroll does not bubble: the tree's own scroller is heard on the way down.
            onScrollCapture={(event) => {
              const target = event.target;
              if (
                target instanceof HTMLElement &&
                target.classList.contains("code-nav-tree-scroll")
              ) {
                state.scrollTop = target.scrollTop;
              }
            }}
          >
            <CodeNavigatorTree
              roots={roots}
              open={open}
              label={state.shownTitle}
              keyTable
              onOtherKey={(event) =>
                // Space opens the selected row's details in the large view, and closes it.
                event.key === " " &&
                toggleLargeDetailByUser(details !== undefined, event.currentTarget, undefined)
              }
              onOpenChange={(next, node) => {
                const value = node.key.slice(2);
                state.setOpen(value, next.has(node.key));
              }}
            />
          </div>
          <PaneDivider
            layout="stacked"
            fraction={share}
            onChange={setShare}
            initial={LIST_SHARE}
            label={L("Resize the detail")}
          />
          <ToolDetail
            subject={details?.subject}
            detail={detail}
            placeholder={L("Select a row to see its details.")}
            onFocusTable={() => list.current?.querySelector<HTMLElement>(".code-nav-tree")?.focus()}
            after={details === undefined ? null : <DetailTables details={details} />}
            onFollowLink={(target) => state.followLink(target as DetailsLink)}
          />
        </div>
      )}
      {state.showsFilter ? (
        <div className="code-navigator-foot">
          <input
            type="search"
            className="code-navigator-filter"
            placeholder={L("Filter")}
            aria-label={L("Filter the record's rows")}
            title={L("Filter the record's rows")}
            value={state.filter}
            onChange={(event) => state.setFilter(event.target.value)}
          />
        </div>
      ) : null}
      {popover?.kind === "status" ? (
        <HelpPopover
          anchor={statusButton.current}
          label={state.shownTitle}
          edge="below"
          onClose={() => state.closePopover()}
        >
          <div className="tool-panel-popover">
            {info.scope === undefined ? null : <ToolPanelPopoverProse text={info.scope} />}
            {info.open === undefined ? null : (
              <>
                <p className="code-records-open-head">
                  <WarningGlyph />
                  {info.open.head}
                </p>
                <ToolPanelPopoverProse text={info.open.text} />
              </>
            )}
          </div>
        </HelpPopover>
      ) : group !== undefined ? (
        <ToolPanelPopover
          anchor={groupAnchor}
          title={group.label}
          onClose={() => state.closePopover()}
        >
          <ToolPanelPopoverProse text={groupInfoText(group)} />
        </ToolPanelPopover>
      ) : null}
    </div>
  );
}

/** The tree of the section's items: branches and their rows, or rows alone. */
function treeOf(
  state: CodeRecordSectionState,
  onGroupInfo: (value: string, anchor: HTMLElement) => void
): NavigatorTreeNode[] {
  const grouped = state.isGrouped;
  const rowNode = (row: RecordRow, key: string): NavigatorTreeNode => ({
    key,
    expandable: false,
    row: () => ({
      key,
      cells: [rowCell(state, row, grouped)],
      selected: state.selected === row,
      onChoose: () => state.choose(row),
      onContextMenu: (event) => {
        state.choose(row);
        openContextMenu(event, [
          // help: panel.code.usages
          state.offersUsages(row)
            ? { label: L("Show Usages"), onSelect: () => state.showUsages(row) }
            : undefined,
          // help: panel.code.record-sections
          {
            label: L("Copy Row as TSV"),
            onSelect: () => {
              const text = state.tsv([row]);
              if (text !== "") void writePlainText(text);
            },
          },
        ]);
      },
    }),
  });
  // Two rows with one key text — a review's slip — still get keys of their own.
  const seen = new Map<string, number>();
  const uniqueKey = (base: string) => {
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}#${count}`;
  };
  return state.listItems.map((item) => {
    // A row is keyed by its key text, so that a filter moves the rows it keeps rather than
    // drawing other rows under their places.
    if (item.kind === "row")
      return rowNode(item.row, uniqueKey(`r:${state.section.keyText(item.row)}`));
    const { group } = item;
    const key = groupKey(group.value);
    return {
      key,
      expandable: group.rows.length > 0,
      children: group.rows.map((row) =>
        rowNode(row, uniqueKey(`${key}/${state.section.keyText(row)}`))
      ),
      row: (isOpen, toggle) => ({
        key,
        cells: [groupCell(state, group, isOpen, toggle, onGroupInfo)],
        selected: false,
        onChoose: () => state.choose(undefined),
      }),
    };
  });
}

/**
 * A branch's row, drawn as the Interfaces tab draws its headings: the chevron, the record's sign
 * on a coloured square, the words one weight up in grey with the number of rows, and an (i) for
 * the branch's long words.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordGroupCell.show
 */
export function groupCell(
  state: CodeRecordSectionState,
  group: CodeRecordGroup,
  isOpen: boolean,
  toggle: () => void,
  onInfo: (value: string, anchor: HTMLElement) => void
): NavigatorCellModel {
  return {
    disclosure:
      group.rows.length > 0
        ? { open: isOpen, label: isOpen ? L("Collapse") : L("Expand"), onToggle: toggle }
        : "room",
    mark: state.recordMark,
    text: `${group.label} (${group.rows.length})`,
    weight: "heading",
    accessory: groupHasInfo(group) ? (
      // help: panel.code.record-sections
      <ToolPanelInfoButton
        name={L("What these ports are")}
        tooltip={L("What these ports are")}
        onOpen={(anchor) => onInfo(group.value, anchor)}
      />
    ) : undefined,
  };
}

/**
 * A record's row, drawn as an interface of the Interfaces tab or a function of the list: the
 * record's mark, the key, an inferred row's mark after it, and the label.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.outlineView
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordRowCell.show
 */
function rowCell(
  state: CodeRecordSectionState,
  row: RecordRow,
  grouped: boolean
): NavigatorCellModel {
  const drawing = state.drawing(row);
  return {
    indent: grouped ? DISCLOSURE_ROOM - 2 : 0,
    disclosure: grouped ? "room" : undefined,
    mark: state.recordMark,
    text: <RecordLine drawing={drawing} />,
    quiet: drawing.off,
    tooltip: drawing.tooltip,
  };
}

/**
 * A row's line: key, tag and mark in the key's column, then a chip read's value in bold — never
 * cut — and the label past it.
 */
function RecordLine({ drawing }: { readonly drawing: RecordRowDrawing }) {
  const { label, net, dumped } = drawing;
  return (
    <span className="code-record-line" data-inference={drawing.inference ? "" : undefined}>
      <span className="code-record-key">
        <span className="code-record-keytext">
          <span className="code-record-code">{drawing.key}</span>
          {drawing.tag === undefined ? null : (
            <span className="code-record-tag"> {drawing.tag}</span>
          )}
          {drawing.mark === undefined ? null : (
            <span className="code-record-mark" role="img" aria-label={drawing.mark}>
              {" "}
              <svg className="code-record-mark-glyph" viewBox="0 0 12 12" aria-hidden="true">
                <circle cx="6" cy="6" r="3.8" strokeDasharray="1.6 1.4" />
              </svg>
            </span>
          )}
        </span>
      </span>
      {dumped === undefined ? null : <b className="code-record-value">{dumped}</b>}
      {label === "" ? null : (
        <span className="code-record-label">
          {net === undefined ? (
            label
          ) : (
            <>
              <b>{net}</b>
              {label.slice(net.length)}
            </>
          )}
        </span>
      )}
    </span>
  );
}

/** The details as the panels' details pane lists them: its fields, the tables apart. */
function nodeDetailOf(details: RecordDetails | undefined): NodeDetail {
  if (details === undefined) return NO_DETAIL;
  const fields: ListedField[] = details.entries
    .filter((entry) => entry.table === undefined)
    .map((entry) => ({
      label: entry.name,
      value: entry.value,
      tone: "standard",
      links: entry.links,
      linkSeparator: entry.separator,
    }));
  // A chip read's event log, the table the UEFI tree's EC run-time data node shows.
  return {
    title: details.title,
    fields,
    tables: details.eventLog === undefined ? [] : [details.eventLog],
  };
}

/**
 * The small tables of the details — an SMBus device's commands — under the fields, each with its
 * name over it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.commandsGrid
 */
function DetailTables({ details }: { readonly details: RecordDetails }) {
  return (
    <>
      {details.entries.map((entry) =>
        entry.table === undefined || entry.table.length === 0 ? null : (
          <div key={entry.name} className="code-records-table">
            <p className="code-records-table-name">{entry.name}</p>
            <div
              className="code-records-grid"
              style={{ gridTemplateColumns: `repeat(${entry.table[0]?.length ?? 1}, auto)` }}
            >
              {entry.table.flatMap((line, row) =>
                line.map((cell, column) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place in the table
                    key={`${row}:${column}`}
                    data-code={cell.code ? "" : undefined}
                  >
                    {cell.text}
                  </span>
                ))
              )}
            </div>
          </div>
        )
      )}
    </>
  );
}

/** The warning sign over what the review has not checked: an orange triangle. */
function WarningGlyph() {
  return (
    <svg className="code-records-warning" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.6 15 14H1Z" />
      <path d="M8 6v4M8 11.8v.1" data-ink="" />
    </svg>
  );
}
