import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { CodeNodeKind } from "@/core/codeAnalysis/codeNodes";
import type { CodeToken } from "@/core/codeAnalysis/codeSyntax";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import { setFocusedCodePane } from "@/state/focusedCodePane";
import { shortcutLabel } from "@/state/keyboardShortcuts";
import type { SurfaceId } from "@/state/workspaceStore";
import { CodeExplanationPopover } from "@/ui/code/CodeExplanationPopover";
import { CodeFunctionPopover } from "@/ui/code/CodeFunctionPopover";
import { CodeInterfacesPanel } from "@/ui/code/CodeInterfacesPanel";
import { Segments } from "@/ui/code/CodeSegments";
import {
  emptyListText,
  POST_COLUMNS,
  postCellIsCode,
  postCellIsQuiet,
  postCodeCell,
  postCodeDetail,
  postCodeIsBare,
  postCodeText,
  postColumnTitle,
  STRING_COLUMNS,
  segmentLabel,
  statusCodeText,
  stringCell,
  stringColumnTitle,
} from "@/ui/code/codeNavigatorLists";
import {
  clampNavigatorWidth,
  keepFunctionOrder,
  keepNavigatorWidth,
  keepOnlyOpenWay,
  keptNavigatorWidth,
} from "@/ui/code/codeNavigatorSettings";
import {
  type CodeFlash,
  CodePaneController,
  type CodePress,
  type CRange,
} from "@/ui/code/codePaneController";
import {
  type FunctionGroup,
  type FunctionOrder,
  type FunctionRow,
  type LibrarySection,
  rowKey,
} from "@/ui/code/codeReaderState";
import {
  type CodeMark,
  type CodeSegment,
  lineOf,
  lineSegments,
  lineStarts,
} from "@/ui/code/codeText";
import { FindBar } from "@/ui/search/FindBar";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { exitingExtent, ROW_KEY_ATTRIBUTE, useTreeMotion } from "@/ui/toolPanel/treeMotion";

/** A row of the Functions list. */
const NAVIGATOR_ROW = 22;
/** A line of the C, and a row of the listing. */
const CODE_LINE = 17;
/** Rows drawn beyond the edges of what is on screen, so a scroll does not show a gap. */
const OVERSCAN = 12;
/**
 * The bytes' height under the code.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hexDumpHeight
 */
const DUMP_HEIGHT = 220;

/**
 * The indent of a level of the call tree, and the deepest level indented.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorIndent
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorLevels
 */
const NAVIGATOR_INDENT = 14;
const NAVIGATOR_LEVELS = 10;
/**
 * A group's member stands under the group's name, past its chevron.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.groupMemberIndent
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.disclosureRoom
 */
const GROUP_MEMBER_INDENT = 13;
const DISCLOSURE_ROOM = 17;

/** Whether a click is the one that follows a link: ⌘ on a Mac, Ctrl elsewhere. */
const isJump = (event: React.MouseEvent): boolean => event.metaKey || event.ctrlKey;
const isJumpEvent = (event: MouseEvent): boolean => event.metaKey || event.ctrlKey;

/**
 * A group's heading.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.title
 */
export function groupTitle(group: FunctionGroup): string {
  switch (group) {
    case "full":
      return L("Fully reviewed");
    case "partial":
      return L("Partly reviewed");
    case "decompiled":
      return L("Decompiler only");
    case "library":
      return L("Library functions");
    case "noBody":
      return L("No body");
    case "stub":
      return L("Stubs");
    case "unknown":
      return L("Review level not recorded");
  }
}

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.title */
export function sectionTitle(section: LibrarySection): string {
  switch (section) {
    case "edk2":
      return L("EDK2");
    case "amd":
      return L("AMD AGESA");
    case "intel":
      return L("Intel FSP/RC");
    case "ite":
      return L("ITE EC library");
    case "toolchain":
      return L("Compiler runtime");
    case "unrecorded":
      return L("Kind not recorded");
  }
}

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.title */
export function kindTitle(kind: CodeNodeKind): string {
  switch (kind) {
    case "type":
      return L("Types");
    case "peripheral":
      return L("Peripherals");
    case "variable":
      return L("Variables");
    case "constant":
      return L("Constants");
  }
}

/**
 * The order's button: its name and what it does.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.orderChosen
 */
function orderButton(
  order: FunctionOrder,
  onlyOpenWay: boolean
): { name: string; tooltip: string } {
  switch (order) {
    case "address":
      return {
        name: L("By address"),
        tooltip: L("List the functions in the order they lie in the module"),
      };
    case "calls":
      return {
        name: L("Call tree"),
        tooltip: onlyOpenWay
          ? L(
              "Show the way down to the open function alone and what it calls. Press again for every way"
            )
          : L(
              "Show every way down to the selected function and what it calls. Press again for the open way alone"
            ),
      };
    case "groups":
      return {
        name: L("By group"),
        tooltip: L("Gather the module's code into the groups the review made"),
      };
  }
}

/** The order's symbol, drawn as the list it lays out. */
function OrderGlyph({ order, onlyOpenWay }: { order: FunctionOrder; onlyOpenWay: boolean }) {
  const path =
    order === "address"
      ? "M3 4h10M3 8h10M3 12h10"
      : order === "groups"
        ? "M2 4h4M8 4h6M4 8h10M4 12h10M2 4v8"
        : onlyOpenWay
          ? "M3 3v4h4M7 7v4h4M11 11h2"
          : "M3 3v10M3 7h5M3 12h5M8 7v4h5";
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** A row of the Functions list as drawn: the row, its key, and its place in the call tree. */
interface ShownRow {
  readonly row: FunctionRow;
  readonly key: string;
}

/**
 * The Code panel's pane: the Functions list at the left, the code of the function chosen — the
 * listing or the C — with its header and the stale banner over it, and the module's bytes under
 * the dump bar, which folds them away.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView
 * @upstream-differs the revisions, the marks, the description, the Search tab, the other lists
 * and the bar's comparisons are G141's
 */
export function CodePane({
  controller,
  surface,
  dump,
}: {
  readonly controller: CodePaneController;
  /** The surface whose Find bar stands over the code, when it is up. */
  readonly surface?: SurfaceId | undefined;
  /** The module's bytes, drawn under the code. */
  readonly dump: ReactNode;
}) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller]
  );
  const version = useSyncExternalStore(
    subscribe,
    () => controller.version,
    () => controller.version
  );
  const pane = useRef<HTMLDivElement>(null);
  const [navigatorWidth, setNavigatorWidth] = useState(keptNavigatorWidth);
  const [showsDump, setShowsDump] = useState(true);
  const fn = controller.selectedFunction;
  // A pane taken away is no longer the menus' target.
  useEffect(() => () => setFocusedCodePane(undefined, controller), [controller]);

  // Esc clears a highlighted name before it folds the panel. Back and Forward are the window's
  // commands, which ask the pane with the keyboard first (`focusedCodePane`).
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape" || controller.highlightedSymbol === undefined) return;
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.cancelOperation
    controller.highlight(undefined);
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc from whatever in the pane has the keyboard
    <div
      ref={pane}
      className="code-pane"
      style={{ "--code-navigator-width": `${navigatorWidth}px` } as React.CSSProperties}
      onKeyDown={onKeyDown}
      onFocus={() => setFocusedCodePane(controller)}
      onBlur={(event) => {
        const to = event.relatedTarget;
        // Focus gone to nothing — a menu of the window's — keeps the pane the menus' target.
        if (to !== null && !event.currentTarget.contains(to))
          setFocusedCodePane(undefined, controller);
      }}
    >
      <CodeNavigator controller={controller} version={version} />
      <NavigatorDivider
        width={navigatorWidth}
        pane={pane}
        onResize={setNavigatorWidth}
        onDone={(width) => keepNavigatorWidth(width)}
      />
      <div className="code-main">
        {/* The Find bar takes the top of the code area: over the code, never over the
            navigator. */}
        {controller.isFindBarShown && surface !== undefined ? (
          <div className="code-find">
            <FindBar surface={surface} code={controller} />
          </div>
        ) : null}
        <div className="code-header">
          <span
            className="code-title"
            data-placeholder={
              fn !== undefined && CodeFunction.hasPlaceholderName(fn) ? "" : undefined
            }
          >
            {fn === undefined
              ? ""
              : fn.name === ""
                ? controller.model.displayAddress(fn.entry)
                : fn.name}
          </span>
          <div className="code-mode">
            {[false, true].map((showsC) => (
              <button
                key={showsC ? "c" : "asm"}
                type="button"
                aria-pressed={controller.showsC === showsC}
                data-chosen={controller.showsC === showsC ? "" : undefined}
                onClick={() => controller.showDecompiledC(showsC)}
              >
                {showsC ? "C" : "ASM"}
              </button>
            ))}
          </div>
          <OccurrenceBar controller={controller} />
        </div>
        {controller.staleText === undefined ? null : (
          <div className="code-stale" role="status">
            {controller.staleText}
          </div>
        )}
        <div className="code-area">
          {controller.showsC ? (
            <CodeCText controller={controller} version={version} />
          ) : (
            <CodeListing controller={controller} version={version} />
          )}
        </div>
        <div className="code-dump-bar">
          <span className="code-dump-bar-work">
            {controller.isReading ? L("Reading the function…") : ""}
          </span>
          <button
            type="button"
            className="code-dump-button"
            aria-pressed={showsDump}
            title={showsDump ? L("Hide hex dump") : L("Show hex dump")}
            aria-label={showsDump ? L("Hide hex dump") : L("Show hex dump")}
            onClick={() => setShowsDump(!showsDump)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" />
              <rect x="2" y="9.5" width="12" height="3.5" fill="currentColor" />
            </svg>
          </button>
        </div>
        <div
          className="code-dump"
          style={{ height: showsDump ? DUMP_HEIGHT : 0 }}
          aria-hidden={showsDump ? undefined : true}
          inert={showsDump ? undefined : true}
        >
          {dump}
        </div>
      </div>
    </div>
  );
}

/**
 * The divider between the Functions list and the code: dragged, it moves; its width is kept for
 * the next code panel.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorWidthKey
 */
function NavigatorDivider({
  width,
  pane,
  onResize,
  onDone,
}: {
  readonly width: number;
  readonly pane: React.RefObject<HTMLDivElement | null>;
  readonly onResize: (width: number) => void;
  readonly onDone: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number; last: number } | undefined>(undefined);
  return (
    <div
      className="code-navigator-divider"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width, last: width };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start === undefined) return;
        const next = clampNavigatorWidth(
          start.width + event.clientX - start.x,
          pane.current?.clientWidth
        );
        start.last = next;
        onResize(next);
      }}
      onPointerUp={() => {
        const start = drag.current;
        drag.current = undefined;
        if (start !== undefined) onDone(start.last);
      }}
    />
  );
}

/**
 * The Functions list: by address, as the call tree around the function open, or by the review's
 * groups; a filter and the three orders under it. A heading opens and shuts in motion.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 */
function CodeNavigator({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const state = controller.state;
  const scroller = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [filter, setFilter] = useState(state.searchText);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const rows = useMemo((): ShownRow[] => {
    const seen = new Map<string, number>();
    const shown: ShownRow[] = [];
    for (let at = 0; at < state.rowCount; at++) {
      const row = state.functionRow(at);
      if (row === undefined) continue;
      const path = row.kind === "function" ? state.callPath(at) : undefined;
      const base = path === undefined ? rowKey(row) : `p:${path.join(",")}`;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      shown.push({ row, key: count === 0 ? base : `${base}#${count}` });
    }
    return shown;
  }, [state, version]);
  const motion = useTreeMotion(rows, (row) => row.key, spacer, NAVIGATOR_ROW, scroller);
  const selected = new Set(state.selectedFunctionRows);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    setHeight(element.clientHeight);
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The function open is kept on screen in the list.
  const chosen = state.selectedFunctionRows[0];
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another function, not on a scroll
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || chosen === undefined) return;
    const top = chosen * NAVIGATOR_ROW;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + NAVIGATOR_ROW > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + NAVIGATOR_ROW - element.clientHeight;
    }
  }, [state.function, state.functionOrder]);

  // The addresses stand in a column as wide as the widest.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the functions change with the version
  const addressWidth = useMemo(
    () =>
      controller.model.functions.reduce(
        (most, fn) => Math.max(most, controller.model.displayAddress(fn.entry).length),
        0
      ),
    [controller, version]
  );
  const first = Math.max(0, Math.floor(scrollTop / NAVIGATOR_ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / NAVIGATOR_ROW) + OVERSCAN);
  const calls = state.functionOrder === "calls" && state.searchText === "";

  const draw = (shown: ShownRow, index: number, exiting: boolean) => {
    const row = shown.row;
    let text = "";
    let detail: string | undefined;
    let indent = 0;
    let heading = false;
    let open: boolean | undefined;
    let toggle: (() => void) | undefined;
    let toggleLabel = "";
    let quiet = false;
    let bold = false;
    let address: string | undefined;
    switch (row.kind) {
      case "function": {
        const fn = controller.model.functions[row.index];
        if (fn === undefined) return null;
        text = fn.name === "" ? controller.model.displayAddress(fn.entry) : fn.name;
        quiet = CodeFunction.hasPlaceholderName(fn);
        detail = fn.nameReason;
        indent =
          state.functionOrder === "groups"
            ? DISCLOSURE_ROOM + GROUP_MEMBER_INDENT * row.level
            : Math.min(row.level, NAVIGATOR_LEVELS) * NAVIGATOR_INDENT;
        if (state.functionOrder === "address" && state.searchText === "") {
          address = controller.model.displayAddress(fn.entry);
        }
        const path = calls ? state.callPath(index) : undefined;
        if (path !== undefined) {
          bold = state.isOnChosenWay(index);
          open = state.hasCalls(path) ? state.isExpanded(path) : undefined;
          toggle = open === undefined ? undefined : () => controller.toggleCalls(path);
          toggleLabel = open ? L("Hide calls") : L("Show calls");
          if (state.isRecursiveCall(path)) {
            text += "  ↺";
            detail = [detail, L("Recursive call: this function is already on the way here")]
              .filter((each) => each !== undefined)
              .join("\n");
          }
        }
        break;
      }
      case "group":
        heading = true;
        text = `${groupTitle(row.group)} (${state.groupCount(index) ?? 0})`;
        open = state.isGroupExpanded(row.group);
        toggleLabel = open ? L("Hide functions") : L("Show functions");
        break;
      case "section":
        heading = true;
        indent = GROUP_MEMBER_INDENT;
        text = `${sectionTitle(row.section)} (${state.groupCount(index) ?? 0})`;
        open = state.isSectionExpanded(row.section);
        toggleLabel = open ? L("Hide functions") : L("Show functions");
        break;
      case "reviewGroup":
        heading = true;
        text = `${state.nodes.groups[row.index]?.name ?? ""} (${state.groupCount(index) ?? 0})`;
        open = state.isReviewGroupExpanded(row.index);
        toggleLabel = open ? L("Hide items") : L("Show items");
        break;
      case "other":
        heading = true;
        text = `${L("Other")} (${state.groupCount(index) ?? 0})`;
        detail = L("What no group of the review holds.");
        open = state.isOtherExpanded;
        toggleLabel = open ? L("Hide items") : L("Show items");
        break;
      case "nodeKind":
        heading = true;
        text = `${kindTitle(row.nodeKind)} (${state.groupCount(index) ?? 0})`;
        open = state.isKindExpanded(row.nodeKind);
        toggleLabel = open ? L("Hide items") : L("Show items");
        break;
      case "node":
        text = state.nodes.nodes[row.index]?.name ?? "";
        indent = DISCLOSURE_ROOM;
        break;
      case "callsCut":
        text = L("Too many ways lead here: the list stops at this point");
        quiet = true;
        break;
    }
    if (heading) toggle = () => controller.chooseRow(index);
    const shownOpen = open;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the list is chosen from with the pointer; the keys move in the code
      <div
        key={exiting ? `exit:${shown.key}` : shown.key}
        className="code-navigator-row"
        role="treeitem"
        tabIndex={-1}
        aria-selected={selected.has(index)}
        aria-expanded={shownOpen}
        data-selected={!exiting && selected.has(index) ? "" : undefined}
        data-heading={heading ? "" : undefined}
        data-quiet={quiet ? "" : undefined}
        data-bold={bold ? "" : undefined}
        data-open-place={calls && state.isOpenPlace(index) ? "" : undefined}
        {...(exiting
          ? { "data-motion": "under", "data-motion-exit": "", "aria-hidden": true }
          : { [ROW_KEY_ATTRIBUTE]: shown.key })}
        style={{ top: index * NAVIGATOR_ROW }}
        title={detail}
        onClick={() => {
          if (row.kind === "callsCut") return;
          controller.chooseRow(index);
        }}
        onContextMenu={(event) => {
          if (exiting) return;
          const menu = controller.rowMenu(index);
          if (menu === undefined) return;
          openContextMenu(event, [
            // help: panel.code.copy-name
            { label: L("Copy Name"), onSelect: () => void writePlainText(menu.name) },
            menu.paths === undefined
              ? undefined
              : {
                  label: menu.paths === "all" ? L("Show All Paths") : L("Show Only This Path"),
                  onSelect: () => {
                    keepOnlyOpenWay(menu.paths === "only");
                    if (menu.paths === "all") controller.setShowsOnlyOpenWay(false);
                    else controller.showOnlyWay(index);
                  },
                },
          ]);
        }}
      >
        <span className="code-navigator-indent" style={{ width: indent }} />
        {shownOpen === undefined ? (
          calls && row.kind === "function" ? (
            <span className="code-navigator-twist" />
          ) : null
        ) : (
          <button
            type="button"
            className="code-navigator-twist"
            tabIndex={-1}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={(event) => {
              event.stopPropagation();
              toggle?.();
            }}
          >
            <DisclosureChevron open={shownOpen} />
          </button>
        )}
        {address === undefined ? null : <span className="code-navigator-address">{address}</span>}
        <span className="code-navigator-name">{text}</span>
      </div>
    );
  };

  return (
    <div
      className="code-navigator"
      style={{ "--code-address-width": `${addressWidth}ch` } as React.CSSProperties}
    >
      <NavigatorSwitch controller={controller} />
      {controller.showsInterfacesTab ? (
        <CodeInterfacesPanel controller={controller} version={version} />
      ) : state.list !== "functions" ? (
        <CodeListTable controller={controller} version={version} />
      ) : (
        // help: panel.code.lists
        <div
          ref={scroller}
          className="code-navigator-list"
          role="tree"
          aria-label={L("Functions")}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          // Edit ▸ Copy with the list in focus copies the selected function's name.
          // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.copy
          onCopy={(event) => {
            const name = controller.copyableFunctionName;
            if (name === undefined) return;
            event.preventDefault();
            event.clipboardData.setData("text/plain", name);
          }}
        >
          <div
            ref={spacer}
            className="code-navigator-spacer"
            style={{
              height: Math.max(
                rows.length * NAVIGATOR_ROW,
                exitingExtent(motion.exiting, NAVIGATOR_ROW)
              ),
            }}
          >
            {motion.exiting.map((gone) => draw(gone.row, gone.index, true))}
            {rows.slice(first, last).map((shown, offset) => draw(shown, first + offset, false))}
          </div>
        </div>
      )}
      {/* The filter bar goes while a tab stands over the lists. */}
      <div
        className="code-navigator-foot"
        style={controller.showsInterfacesTab ? { display: "none" } : undefined}
      >
        <input
          type="search"
          className="code-navigator-filter"
          placeholder={L("Filter")}
          aria-label={L("Filter")}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            controller.filter(event.target.value);
          }}
        />
        {/* help: panel.code.function-view */}
        {/* The list of functions is the only one the buttons speak about: under Strings, POST
            and Status the filter has the bar to itself. */}
        {state.list !== "functions" ? null : (
          <div className="code-order">
            {(["address", "calls", "groups"] as const).map((order) => {
              const words = orderButton(order, state.showsOnlyOpenWay);
              const chosen = state.functionOrder === order;
              return (
                <button
                  key={order}
                  type="button"
                  aria-pressed={chosen}
                  data-chosen={chosen ? "" : undefined}
                  aria-label={words.name}
                  title={words.tooltip === "" ? words.name : words.tooltip}
                  onClick={() => {
                    // The call tree's button, pressed again, goes round its two forms.
                    if (order === "calls" && chosen) {
                      const only = !state.showsOnlyOpenWay;
                      keepOnlyOpenWay(only);
                      controller.setShowsOnlyOpenWay(only);
                      return;
                    }
                    keepFunctionOrder(order);
                    controller.setFunctionOrder(order);
                  }}
                >
                  <OrderGlyph order={order} onlyOpenWay={state.showsOnlyOpenWay} />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The switch over the navigator: one segment per list the module's profile shows.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.configureListSegments
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.listChanged
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.segment
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownSegment
 */
function NavigatorSwitch({ controller }: { readonly controller: CodePaneController }) {
  const tabs = controller.navigatorTabs;
  return (
    <div className="code-lists" role="tablist">
      {tabs.map((tab) => {
        if (tab.kind === "interfaces") {
          const chosen = controller.showsInterfacesTab;
          return (
            // help: panel.code.interfaces
            <button
              key="interfaces"
              type="button"
              role="tab"
              className="code-lists-glyph"
              aria-selected={chosen}
              aria-label={L("Interfaces")}
              title={L("Interfaces: what the module installs, looks up and is notified of")}
              data-chosen={chosen ? "" : undefined}
              onClick={() => controller.showInterfacesTab(true)}
            >
              <InterfacesGlyph />
            </button>
          );
        }
        const chosen = !controller.showsInterfacesTab && controller.state.list === tab.list;
        return (
          <button
            key={tab.list}
            type="button"
            role="tab"
            aria-selected={chosen}
            data-chosen={chosen ? "" : undefined}
            onClick={() => {
              controller.showInterfacesTab(false);
              controller.selectList(tab.list);
            }}
          >
            {segmentLabel(tab.list)}
          </button>
        );
      })}
    </div>
  );
}

/** The Interfaces tab's glyph: an arrow up and an arrow down, what goes out and what comes in. */
function InterfacesGlyph() {
  return (
    <svg className="code-lists-svg" viewBox="0 0 14 12" aria-hidden="true">
      <path d="M4 10.5V1.5M1.5 4 4 1.5 6.5 4M10 1.5v9M7.5 8 10 10.5 12.5 8" />
    </svg>
  );
}

/** One column of a list besides the functions: its title, its width, and what a row says in it. */
interface ListColumn {
  readonly title: string;
  readonly width: number;
  readonly code: boolean;
  /** Takes what the list has left after the columns before it. */
  readonly fills: boolean;
  readonly cell: (row: number) => {
    readonly text: string;
    readonly code?: boolean;
    readonly quiet?: boolean;
  };
}

/** A canvas to measure the navigator's words with, made once. */
let measurer: CanvasRenderingContext2D | null | undefined;

/** How wide `text` is drawn in `font`; a guess from its length where nothing can measure. */
function textWidth(text: string, font: string): number {
  if (measurer === undefined) {
    measurer =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  if (measurer === null) return text.length * 7;
  measurer.font = font;
  return measurer.measureText(text).width;
}

const NAVIGATOR_FONT = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
const NAVIGATOR_CODE_FONT = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
/** A column's width is its cell's, with the cell's own padding on either side. */
const CELL_PADDING = 2 * 4 + 4;
/** A long chain of routines is cut at this width. */
const POST_COLUMN_LIMIT = 12 * 18;

/**
 * The navigator's Strings, POST and Status lists: Status one column, Strings and POST a table of
 * aligned columns under a header of the panel's own grey. A column is as wide as what it holds,
 * so the codes line up and nothing is cut; a string's text takes the rest and is cut there, and
 * POST, wider than the pane where it must be, scrolls sideways. A row chosen puts its bytes or
 * its call on screen; a list with no rows says why.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.navigatorColumns
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.layOutNavigatorColumns
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.navigatorText
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader.draw
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader.titleInset
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorHeader.swift#CodeNavigatorHeader.cellTextInset
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawEmptyList
 * @upstream-differs the columns are not dragged wider: each is as wide as what it holds
 */
function CodeListTable({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const state = controller.state;
  const model = controller.model;
  const artifact = controller.artifact;
  const list = state.list;
  const scroller = useRef<HTMLDivElement>(null);
  const height = useHeight(scroller);
  const [scrollTop, setScrollTop] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const columns = useMemo((): ListColumn[] => {
    const fitWidth = (
      title: string,
      cells: readonly { text: string; code: boolean }[],
      limit = Infinity
    ) =>
      Math.min(
        limit,
        Math.ceil(
          Math.max(
            textWidth(title, NAVIGATOR_FONT),
            ...cells.map((each) =>
              textWidth(each.text, each.code ? NAVIGATOR_CODE_FONT : NAVIGATOR_FONT)
            )
          )
        ) + CELL_PADDING
      );
    switch (list) {
      case "postCodes": {
        const entries = state.listedPostCodes.flatMap((at) => {
          const entry = artifact.postCodes[at];
          return entry === undefined ? [] : [entry];
        });
        // An artifact before v5 lists its OUT instructions as they read: one line.
        if (entries.every(postCodeIsBare)) {
          return [
            {
              title: "",
              width: 0,
              code: false,
              fills: true,
              cell: (row) => {
                const entry = artifact.postCodes[state.listedPostCodes[row] ?? -1];
                return {
                  text: entry === undefined ? "" : postCodeText(model, entry),
                };
              },
            },
          ];
        }
        return POST_COLUMNS.map((column) => ({
          title: postColumnTitle(column),
          width: fitWidth(
            postColumnTitle(column),
            entries.map((entry) => ({
              text: postCodeCell(model, entry, column),
              code: postCellIsCode(entry, column),
            })),
            POST_COLUMN_LIMIT
          ),
          code: false,
          fills: false,
          cell: (row) => {
            const entry = artifact.postCodes[state.listedPostCodes[row] ?? -1];
            if (entry === undefined) return { text: "" };
            return {
              text: postCodeCell(model, entry, column),
              code: postCellIsCode(entry, column),
              quiet: postCellIsQuiet(entry, column),
            };
          },
        }));
      }
      case "strings": {
        const longest = state.listedStrings.reduce((most, at) => {
          const entry = artifact.strings[at];
          const address = entry === undefined ? "" : model.displayAddress(entry.address);
          return address.length > most.length ? address : most;
        }, "");
        return STRING_COLUMNS.map((column) => ({
          title: stringColumnTitle(column),
          width:
            column === "address"
              ? fitWidth(stringColumnTitle(column), [{ text: longest, code: true }])
              : 0,
          code: column === "address",
          fills: column === "text",
          cell: (row) => {
            const entry = artifact.strings[state.listedStrings[row] ?? -1];
            return {
              text: entry === undefined ? "" : stringCell(model, entry, column),
              quiet: column === "address",
            };
          },
        }));
      }
      default:
        return [
          {
            title: "",
            width: 0,
            code: false,
            fills: true,
            cell: (row) => {
              const entry = artifact.statusCodeCalls[state.listedStatusCodes[row] ?? -1];
              return { text: entry === undefined ? "" : statusCodeText(model, entry) };
            },
          },
        ];
    }
  }, [list, state, version]);
  const count = state.rowCount;
  const chosen = controller.listRow;
  const headed = columns.some((column) => column.title !== "");
  const template = columns
    .map((column) => (column.fills ? "minmax(0, 1fr)" : `${column.width}px`))
    .join(" ");
  const tableWidth = columns.reduce((sum, column) => sum + (column.fills ? 0 : column.width), 0);

  // The row chosen is kept on screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another row, not on a scroll
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || chosen === undefined) return;
    const top = chosen * NAVIGATOR_ROW;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (
      top + NAVIGATOR_ROW >
      element.scrollTop + element.clientHeight - (headed ? NAVIGATOR_ROW : 0)
    ) {
      element.scrollTop = top + NAVIGATOR_ROW - element.clientHeight + (headed ? NAVIGATOR_ROW : 0);
    }
  }, [chosen]);

  if (count === 0) {
    return (
      <div className="code-navigator-empty">{emptyListText(list, state.searchText !== "")}</div>
    );
  }
  const first = Math.max(0, Math.floor(scrollTop / NAVIGATOR_ROW) - OVERSCAN);
  const last = Math.min(count, Math.ceil((scrollTop + height) / NAVIGATOR_ROW) + OVERSCAN);
  const move = (row: number) => controller.chooseListRow(Math.min(Math.max(row, 0), count - 1));
  return (
    // help: panel.code.lists
    <div
      ref={scroller}
      className="code-navigator-list"
      role="listbox"
      aria-label={segmentLabel(list)}
      tabIndex={0}
      data-scrolls-sideways={list === "postCodes" ? "" : undefined}
      style={{ "--code-list-columns": template } as React.CSSProperties}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onKeyDown={(event) => {
        const at = chosen ?? -1;
        const to =
          event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : undefined;
        if (to === undefined) return;
        event.preventDefault();
        move(to);
      }}
    >
      {headed ? (
        <div className="code-list-header" style={{ minWidth: tableWidth }}>
          {columns.map((column) => (
            <span key={column.title} className="code-list-title">
              {column.title}
            </span>
          ))}
        </div>
      ) : null}
      <div
        className="code-navigator-spacer"
        style={{ height: count * NAVIGATOR_ROW, minWidth: tableWidth }}
      >
        {Array.from({ length: last - first }, (_, offset) => {
          const row = first + offset;
          const entry =
            list === "postCodes" ? artifact.postCodes[state.listedPostCodes[row] ?? -1] : undefined;
          // A POST row says on hover where and how its code is sent; a string, its whole text.
          const detail = entry === undefined ? undefined : postCodeDetail(model, entry);
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the list takes the arrows itself
            <div
              key={row}
              className="code-navigator-row code-list-row"
              role="option"
              tabIndex={-1}
              aria-selected={chosen === row}
              data-selected={chosen === row ? "" : undefined}
              style={{ top: row * NAVIGATOR_ROW }}
              title={detail}
              onClick={() => move(row)}
            >
              {columns.map((column) => {
                const cell = column.cell(row);
                return (
                  <span
                    key={column.title}
                    className="code-list-cell"
                    title={
                      column.fills && list === "strings" && cell.text !== "" ? cell.text : undefined
                    }
                    data-code={cell.code === true || column.code ? "" : undefined}
                    data-quiet={cell.quiet === true ? "" : undefined}
                  >
                    {cell.text}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The counter beside the ASM/C switch: "3 of 12" and the two arrows, while a name is highlighted
 * in the side on screen; "12" until the reader is at one of them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.makeOccurrenceBar
 * @upstream-differs the tooltips name the shortcuts this platform's menus give Find Next and Find
 * Previous, in place of the ⌘G upstream's words spell
 */
function OccurrenceBar({ controller }: { readonly controller: CodePaneController }) {
  const text = controller.occurrenceCounterText;
  if (text === undefined) return null;
  const tooltip = (words: string, upstream: string, command: string) => {
    const shortcut = shortcutLabel(command);
    return shortcut === undefined
      ? words.replace(` (${upstream})`, "")
      : words.replace(upstream, shortcut);
  };
  return (
    // help: panel.code.occurrences
    <div className="code-occurrences">
      <span className="code-occurrences-count">{text}</span>
      <button
        type="button"
        className="code-occurrence-button"
        aria-label={L("Previous Use")}
        title={tooltip(
          L("Go to the previous use of the highlighted name (⇧⌘G)"),
          "⇧⌘G",
          MenuCommandID.findPrevious
        )}
        onClick={() => controller.goToOccurrence(false)}
      >
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      <button
        type="button"
        className="code-occurrence-button"
        aria-label={L("Next Use")}
        title={tooltip(
          L("Go to the next use of the highlighted name (⌘G)"),
          "⌘G",
          MenuCommandID.findNext
        )}
        onClick={() => controller.goToOccurrence(true)}
      >
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
    </div>
  );
}

/** Keeps a scroller's height in step with its box. */
function useHeight(element: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(400);
  useLayoutEffect(() => {
    const box = element.current;
    if (box === null) return;
    setHeight(box.clientHeight);
    const observer = new ResizeObserver(() => setHeight(box.clientHeight));
    observer.observe(box);
    return () => observer.disconnect();
  }, [element]);
  return height;
}

/** Brings line `line` into view in a scroller of lines `CODE_LINE` high. */
function revealLine(element: HTMLElement, line: number): void {
  const top = line * CODE_LINE;
  if (top < element.scrollTop) element.scrollTop = Math.max(0, top - CODE_LINE * 2);
  else if (top + CODE_LINE > element.scrollTop + element.clientHeight) {
    element.scrollTop = top + CODE_LINE * 3 - element.clientHeight;
  }
}

/**
 * Where in the text a click on `segment` is: the character under the pointer, read from the
 * browser's caret at that point, or the run's start where the browser cannot say.
 */
function characterAt(segment: CodeSegment, event: React.MouseEvent): number {
  const target = event.currentTarget;
  const at = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const position = at.caretPositionFromPoint?.(event.clientX, event.clientY);
  if (position != null && target.contains(position.offsetNode)) {
    return segment.start + Math.min(position.offset, segment.text.length - 1);
  }
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  if (range != null && target.contains(range.startContainer)) {
    return segment.start + Math.min(range.startOffset, segment.text.length - 1);
  }
  return segment.start;
}

/**
 * Where a point of the page's selection is in the C: the run it falls in, and how far into it.
 * Nothing for a point outside the C's runs.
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

/**
 * The stretch of the C the reader selected with the pointer, collapsed for a caret; nothing
 * while the page's selection is elsewhere.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findTextView
 * @upstream-differs the C is text the page draws, its selection the page's: read back from it
 */
function nativeCSelection(within: HTMLElement | null): CRange | undefined {
  const selection = window.getSelection();
  if (within === null || selection === null || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const start = textOffset(range.startContainer, range.startOffset, within);
  const end = textOffset(range.endContainer, range.endOffset, within);
  if (start === undefined || end === undefined) return undefined;
  return { start: Math.min(start, end), length: Math.abs(end - start) };
}

/** The flash's mark over a range of the C, named by its serial so a new one plays again. */
const flashMark = (flash: CodeFlash | undefined): CodeMark | undefined =>
  flash?.kind === "c"
    ? { name: "flash", start: flash.range.start, length: flash.range.length }
    : undefined;

/**
 * The decompiled C of the function open: its lines drawn while on screen, its names in their
 * colours, a call or a global followed with ⌘-click.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickC
 * @upstream-differs a long comment is drawn as the decompiler wrote it: its reflow into one
 * paragraph comes with the code fonts (G141)
 */
function CodeCText({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const height = useHeight(scroller);
  const [scrollTop, setScrollTop] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text changes with the version
  const shown = useMemo(() => controller.cText(), [controller, version]);
  const text = shown.text;
  const tokens = useMemo(
    () => (shown.kind === "code" ? controller.drawnCTokens(shown.tokens) : []),
    [shown, controller]
  );
  const starts = useMemo(() => lineStarts(text), [text]);
  const widest = useMemo(
    () =>
      starts.reduce(
        (most, start, at) => Math.max(most, (starts[at + 1] ?? text.length + 1) - start),
        0
      ),
    [starts, text]
  );
  const flash = controller.lastFlash?.kind === "c" ? controller.lastFlash : undefined;
  const selection = controller.cSelection;
  const marks: CodeMark[] = [];
  if (selection !== undefined) marks.push({ name: "selected", ...selection });
  for (const range of controller.highlightedRangesInC())
    marks.push({ name: "highlight", ...range });
  // Every match of the search under the dump's grey, the reader's under the yellow plate.
  for (const range of controller.findMatchRangesInC()) marks.push({ name: "found", ...range });
  const plate = controller.findPlateRange;
  if (plate !== undefined) marks.push({ name: "plate", ...plate });
  const flashed = flashMark(flash);
  if (flashed !== undefined) marks.push(flashed);
  // What explains itself is marked: underlined under the pointer, with the question-mark pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the names change with the version
  const explainable = useMemo(() => controller.explainableInC(), [controller, version]);
  for (const range of explainable) marks.push({ name: "explainable", ...range });
  // Where the press began, which tells a click from a drag that selected text.
  const down = useRef<PressStart | undefined>(undefined);
  const popoverAnchor = usePopoverAnchor(controller, "c", scroller);

  // The stretch selected with the pointer, which a search starts from and ⌘E takes.
  useEffect(() => {
    controller.textView = {
      nativeSelection: () => nativeCSelection(scroller.current),
      focus: () => scroller.current?.focus(),
    };
    return () => {
      controller.textView = undefined;
    };
  }, [controller]);

  // The line at the top of the C, which the workspace keeps for each function.
  useEffect(() => {
    controller.readTopLine = () => {
      const element = scroller.current;
      return element === null ? undefined : Math.floor(element.scrollTop / CODE_LINE);
    };
    return () => {
      controller.readTopLine = undefined;
    };
  }, [controller]);

  // Another function opens where it was left; a function arrived at shows the place flashed.
  const fn = controller.state.function;
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another function or its code read
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    element.scrollTop = (controller.topLineOfShownFunction ?? 0) * CODE_LINE;
    setScrollTop(element.scrollTop);
  }, [fn, shown.kind]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new flash or selection
  useLayoutEffect(() => {
    const element = scroller.current;
    const range = flash?.range ?? selection;
    if (element === null || range === undefined) return;
    revealLine(element, lineOf(starts, range.start));
    setScrollTop(element.scrollTop);
  }, [flash?.serial, selection?.start, fn]);

  if (shown.kind === "message") {
    return <div className="code-message">{text}</div>;
  }
  const first = Math.max(0, Math.floor(scrollTop / CODE_LINE) - OVERSCAN);
  const last = Math.min(starts.length, Math.ceil((scrollTop + height) / CODE_LINE) + OVERSCAN);
  // A click on a name highlights it; with ⌘ or Ctrl it goes where the name leads; a name that
  // explains itself opens what it stands for.
  const press = (segment: CodeSegment, event: React.MouseEvent) => {
    event.stopPropagation();
    const how = pressOf(event, down.current, scroller.current);
    if (controller.clickC(characterAt(segment, event), isJump(event), how)) event.preventDefault();
  };
  // The right-click menu: on a call, a datum and the selection; a word is selected first.
  // help: panel.code.c-menu
  const menuAt = (segment: CodeSegment, event: React.MouseEvent) => {
    event.stopPropagation();
    const character = characterAt(segment, event);
    // A selection drawn with the pointer is copied as it stands, when the click is on it.
    const native = window.getSelection();
    const onNative =
      native !== null &&
      !native.isCollapsed &&
      scroller.current?.contains(native.anchorNode) === true &&
      native.containsNode(event.currentTarget, true);
    const menu = controller.cMenu(character, onNative ? undefined : controller.cSelection);
    if (menu === undefined && !onNative) return;
    const copied = onNative ? (native?.toString() ?? "") : undefined;
    if (!onNative) controller.selectInC(menu?.select);
    const jump = menu?.jump;
    const showInDump = menu?.showInDump;
    const select = menu?.select;
    openContextMenu(event, [
      jump === undefined
        ? undefined
        : {
            label: L("Jump to Definition"),
            onSelect: () => controller.jumpToDefinition(jump.function, jump.range),
          },
      showInDump === undefined
        ? undefined
        : { label: L("Show in Dump"), onSelect: () => controller.follow(showInDump) },
      copied !== undefined || (menu?.copy === true && select !== undefined)
        ? { kind: "separator" }
        : undefined,
      copied !== undefined || (menu?.copy === true && select !== undefined)
        ? {
            label: L("Copy"),
            onSelect: () =>
              void writePlainText(
                copied ?? (select === undefined ? "" : controller.cTextOf(select))
              ),
          }
        : undefined,
    ]);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click in the code, as in an editor
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc clears the highlight from the keyboard
    <div
      ref={scroller}
      className="code-c"
      // The C takes the keyboard, so ⌘[ and ⌘] reach the pane.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the code is read with the keyboard
      tabIndex={0}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onMouseDown={(event) => {
        down.current = {
          x: event.clientX,
          y: event.clientY,
          selection: nativeCSelection(scroller.current),
        };
      }}
      // A click past the end of a line is on no name: it clears the highlight.
      onClick={(event) => controller.clickC(undefined, isJump(event))}
    >
      <CodePanePopover controller={controller} anchor={popoverAnchor} />
      <div
        className="code-c-spacer"
        style={{ height: starts.length * CODE_LINE, width: `calc(${widest}ch + 24px)` }}
      >
        {starts.slice(first, last).map((start, offset) => {
          const line = first + offset;
          const end = (starts[line + 1] ?? text.length + 1) - 1;
          const flashedHere =
            flashed !== undefined &&
            flashed.start < end + 1 &&
            flashed.start + flashed.length > start;
          return (
            <div
              key={flashedHere ? `${line}:${flash?.serial}` : line}
              className="code-c-line"
              style={{ top: line * CODE_LINE }}
            >
              <Segments
                segments={lineSegments(text, start, end, tokens, marks, true)}
                onPress={press}
                onMenu={menuAt}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The assembly of the function open, a row an instruction: where it is in the module, its bytes,
 * its mnemonic and operands. A click selects the instruction and its bytes; ⌘-click on an
 * operand follows it; the arrows move the instruction.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 * @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeListingTableView
 */
function CodeListing({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const height = useHeight(scroller);
  const [scrollTop, setScrollTop] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const rows = useMemo(() => controller.listing(), [controller, version]);
  const selectedRow = controller.state.selectedRow;
  const flash = controller.lastFlash?.kind === "row" ? controller.lastFlash : undefined;
  const widest = useMemo(
    () => rows.reduce((most, row) => Math.max(most, row.text.length), 0),
    [rows]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: on another instruction or a flash
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || selectedRow === undefined) return;
    revealLine(element, selectedRow);
    setScrollTop(element.scrollTop);
  }, [selectedRow, flash?.serial, controller.state.function]);

  const down = useRef<PressStart | undefined>(undefined);
  const popoverAnchor = usePopoverAnchor(controller, "listing", scroller);
  const move = (row: number) => {
    const line = rows[Math.min(Math.max(row, 0), rows.length - 1)];
    if (line !== undefined) controller.selectInstruction(line.global);
  };
  const page = Math.max(1, Math.floor(height / CODE_LINE) - 1);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const at = selectedRow ?? 0;
    const to =
      event.key === "ArrowDown"
        ? at + 1
        : event.key === "ArrowUp"
          ? at - 1
          : event.key === "PageDown"
            ? at + page
            : event.key === "PageUp"
              ? at - page
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? rows.length - 1
                  : undefined;
    if (to === undefined) return;
    event.preventDefault();
    move(to);
  };

  const first = Math.max(0, Math.floor(scrollTop / CODE_LINE) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / CODE_LINE) + OVERSCAN);
  return (
    // help: panel.code.current-line
    <div
      ref={scroller}
      className="code-listing"
      role="listbox"
      aria-label={L("Instructions")}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onMouseDown={(event) => {
        down.current = { x: event.clientX, y: event.clientY, selection: undefined };
      }}
    >
      <CodePanePopover controller={controller} anchor={popoverAnchor} />
      <div
        className="code-c-spacer"
        style={{ height: rows.length * CODE_LINE, width: `calc(${widest}ch + 24px)` }}
      >
        {rows.slice(first, last).map((row, offset) => {
          const index = first + offset;
          const flashed = flash?.row === index;
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the listing takes the arrows itself
            <div
              key={flashed ? `${index}:${flash?.serial}` : index}
              className="code-listing-row"
              role="option"
              tabIndex={-1}
              aria-selected={selectedRow === index}
              data-selected={selectedRow === index ? "" : undefined}
              data-flash={flashed ? "" : undefined}
              data-global={row.global}
              style={{ top: index * CODE_LINE }}
              onClick={(event) => {
                if (controller.clickListing(undefined, isJump(event), row.global)) return;
                move(index);
              }}
            >
              <Segments
                segments={lineSegments(row.text, 0, row.text.length, row.tokens as CodeToken[], [
                  ...row.highlighted.map((range) => ({ name: "highlight", ...range })),
                  ...row.explainable.map((range) => ({ name: "explainable", ...range })),
                ])}
                onPress={(segment, event) => {
                  event.stopPropagation();
                  if (controller.clickListing(segment.link, isJump(event), row.global)) return;
                  move(index);
                  // A number the review named explains itself.
                  if (!isJump(event)) {
                    controller.explainListing(
                      row.global,
                      characterAt(segment, event),
                      pressOf(event, down.current, null)
                    );
                  }
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Where a press in the code went down, and what of the C was selected then. */
interface PressStart {
  readonly x: number;
  readonly y: number;
  readonly selection: CRange | undefined;
}

/**
 * How the press a click ends went: its count, and whether it became a drag — moved past the
 * slop, or, in the C, made a selection of its own. A double click selects a word, which is no
 * drag.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.afterClick
 */
function pressOf(
  event: React.MouseEvent,
  down: PressStart | undefined,
  c: HTMLElement | null
): CodePress {
  if (down === undefined) return { count: event.detail, dragged: false };
  const up = { x: event.clientX, y: event.clientY };
  const selection =
    c === null
      ? undefined
      : { before: down.selection, after: nativeCSelection(c), selectsWord: event.detail >= 2 };
  return { count: event.detail, dragged: CodePaneController.pressDragged(down, up, selection) };
}

/**
 * The element the open popover hangs from on `side`: the first run of its range, found once it
 * is drawn. Nothing while no popover is open there.
 */
function usePopoverAnchor(
  controller: CodePaneController,
  side: "c" | "listing",
  scroller: React.RefObject<HTMLDivElement | null>
): HTMLElement | null {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const popover = controller.popover;
  const at = popover?.at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening
  useLayoutEffect(() => {
    const element = scroller.current;
    if (at === undefined || at.side !== side || element === null) {
      setAnchor(null);
      return;
    }
    const row = at.side === "listing" ? `[data-global="${at.line}"] ` : "";
    setAnchor(element.querySelector<HTMLElement>(`${row}[data-at="${at.range.start}"]`));
  }, [popover?.serial, side]);
  return popover?.at.side === side ? anchor : null;
}

/**
 * What is open over the code — what a name stands for, what a called function is — off the name
 * it was opened on. The second click of a double click on that name leaves it open.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.offerFunctionPopover
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.secondClickKeepsPopover
 */
function CodePanePopover({
  controller,
  anchor,
}: {
  readonly controller: CodePaneController;
  readonly anchor: HTMLElement | null;
}) {
  const popover = controller.popover;
  const close = useCallback(() => controller.closePopover(), [controller]);
  const keepsOn = useCallback(
    (event: Event) =>
      (event as MouseEvent).detail >= 2 &&
      !isJumpEvent(event as MouseEvent) &&
      anchor?.contains(event.target as Node) === true,
    [anchor]
  );
  if (popover === undefined || anchor === null) return null;
  if (popover.kind === "function") {
    const range = popover.at.range;
    return (
      <CodeFunctionPopover
        key={popover.serial}
        model={controller.model}
        index={popover.index}
        anchor={anchor}
        onGo={() => controller.jumpToDefinition(popover.index, range)}
        onClose={close}
        keepsOn={keepsOn}
      />
    );
  }
  return (
    <CodeExplanationPopover
      key={popover.serial}
      explanation={popover.explanation}
      model={controller.model}
      anchor={anchor}
      onUse={(line) => controller.goToUse(line)}
      onClose={close}
      keepsOn={keepsOn}
    />
  );
}

/** For a test: the runs of the C's every line, as the pane would draw them. */
export function drawnCLines(controller: CodePaneController): CodeSegment[][] {
  const shown = controller.cText();
  if (shown.kind !== "code") return [];
  const tokens = controller.drawnCTokens(shown.tokens);
  const starts = lineStarts(shown.text);
  return starts.map((start, line) =>
    lineSegments(
      shown.text,
      start,
      (starts[line + 1] ?? shown.text.length + 1) - 1,
      tokens,
      [],
      true
    )
  );
}
