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
import { type CodeNode, type CodeNodeKind, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import type { CodeToken } from "@/core/codeAnalysis/codeSyntax";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import { setFocusedCodePane } from "@/state/focusedCodePane";
import { shortcutLabel } from "@/state/keyboardShortcuts";
import type { SurfaceId } from "@/state/workspaceStore";
import { useShowsCodeReadiness } from "@/tools/codeReadinessDisplay";
import { CODE_READINESS_SYMBOL, codeReadinessWords } from "@/tools/toolRowMarks";
import { CodeDescriptionView } from "@/ui/code/CodeDescriptionView";
import { CodeExplanationPopover } from "@/ui/code/CodeExplanationPopover";
import { CodeFunctionPopover } from "@/ui/code/CodeFunctionPopover";
import { CodeInterfacesPanel } from "@/ui/code/CodeInterfacesPanel";
import {
  CodeNavigatorMark,
  CodeNavigatorTable,
  DISCLOSURE_ROOM,
  type NavigatorCellModel,
  type NavigatorColumn,
  type NavigatorRowModel,
  type NavigatorSelectionStyle,
  NavigatorSymbolGlyph,
  navigatorHeaderHeight,
} from "@/ui/code/CodeNavigatorTable";
import { CodeNewMarkBanner } from "@/ui/code/CodeNewMarkBanner";
import { CodeRecordPanel } from "@/ui/code/CodeRecordPanel";
import { ReadinessStrip } from "@/ui/code/CodeReviewReadinessBar";
import { CodeSearchPanel } from "@/ui/code/CodeSearchPanel";
import { Segments } from "@/ui/code/CodeSegments";
import {
  CodeCommentReflow,
  type CodeRow,
  codeRows,
  hangingComments,
  movedLine,
  type ReflowPlan,
  reflowMarks,
  rowOf,
  rowsOfLine,
} from "@/ui/code/codeCommentReflow";
import {
  HEX_DUMP_FOLD_MS,
  HEX_DUMP_HEIGHT,
  hexDumpHeightDragged,
  hexDumpHeightFor,
  isHexDumpVisible,
  startsHexDumpDrag,
} from "@/ui/code/codeDumpSplit";
import {
  type CodeFonts,
  measureText,
  NAVIGATOR_CODE_FAMILY,
  NAVIGATOR_FAMILY,
  navigatorMarkSide,
  titleOriginBadgeSize,
  titleReadinessSide,
  useCodeFonts,
} from "@/ui/code/codeFonts";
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
  boardName,
  CodeNavigatorIcon,
  functionMark,
  groupTitle,
  libraryBadge,
  type NavigatorMarkSpec,
  vendorName,
} from "@/ui/code/codeNavigatorMarks";
import {
  clampNavigatorWidth,
  keepFunctionOrder,
  keepNavigatorWidth,
  keepOnlyOpenWay,
  keptNavigatorWidth,
} from "@/ui/code/codeNavigatorSettings";
import { CodeNote } from "@/ui/code/codeNote";
import {
  type CodeFlash,
  type CodeNoteChoice,
  CodePaneController,
  type CodePress,
  type CRange,
  type CText,
  commentRanges,
} from "@/ui/code/codePaneController";
import { type FunctionOrder, LibrarySection, rowKey } from "@/ui/code/codeReaderState";
import { CodeRecordSection } from "@/ui/code/codeRecordSection";
import { recordSymbol } from "@/ui/code/codeRecordSectionState";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import {
  type CodeMark,
  type CodeSegment,
  lineOf,
  lineSegments,
  lineStarts,
} from "@/ui/code/codeText";
import { rowsToDraw, useScrollWindow, useTopRowKept } from "@/ui/code/scrollWindow";
import { usePlayingFlash } from "@/ui/code/usePlayingFlash";
import { HelpButton } from "@/ui/help/HelpButton";
import { FindBar } from "@/ui/search/FindBar";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import type { MenuEntry } from "@/ui/shell/menuModel";
import { usePointerDrag } from "@/ui/shell/pointerDrag";
import { CodeBadgeIcon } from "@/ui/toolPanel/RowMarkIcon";
import { ToolPanelOriginBadge } from "@/ui/toolPanel/ToolPanelOriginBadge";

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

/** Whether a click is the one that follows a link: ⌘ on a Mac, Ctrl elsewhere. */
const isJump = (event: React.MouseEvent): boolean => event.metaKey || event.ctrlKey;
const isJumpEvent = (event: MouseEvent): boolean => event.metaKey || event.ctrlKey;

/**
 * A library's heading under Shared Libraries.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.title
 */
export function sectionTitle(section: LibrarySection): string {
  switch (section) {
    case LibrarySection.edk2:
      return L("EDK2");
    case LibrarySection.amd:
      return L("AMD AGESA");
    case LibrarySection.intel:
      return L("Intel FSP/RC");
    case LibrarySection.ite:
      return L("ITE EC library");
    case LibrarySection.toolchain:
      return L("Compiler runtime");
    case LibrarySection.unrecorded:
      return L("Kind not recorded");
    default: {
      const board = boardName(section);
      if (board !== undefined) return L("Board %1$@", board);
      return vendorName(section);
    }
  }
}

/**
 * What the library registry says of a function, for its hover; undefined for a function of the
 * module.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.registryDetail
 */
export function registryDetail(fn: CodeFunction): string | undefined {
  const entry = fn.libraryEntry;
  if (entry === undefined) return undefined;
  let line = L(
    "Shared library function. Stored in the library registry, entry version %1$@",
    String(entry.version)
  );
  if (entry.codes.length > 0)
    line += `\n${L("A variant: assert codes %1$@", entry.codes.join(", "))}`;
  return line;
}

/**
 * A function's mark by its own review level, as the header draws it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.reviewMark
 */
export function reviewMark(fn: CodeFunction): NavigatorMarkSpec {
  switch (fn.reviewLevel) {
    case "partial":
      return CodeNavigatorIcon.partialFunction;
    case "decompiled":
      return CodeNavigatorIcon.decompiledFunction;
    case "no_body":
    case "stub":
      return CodeNavigatorIcon.bodylessFunction;
    default:
      return CodeNavigatorIcon.function;
  }
}

/**
 * Where a function's review stands, for its hover: its level, and what still keeps it from full.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reviewDetail
 */
export function reviewDetail(fn: CodeFunction): string {
  let level: string;
  switch (fn.reviewLevel) {
    case "full":
      level = L("fully reviewed");
      break;
    case "partial":
      level = L("partly reviewed");
      break;
    case "decompiled":
      level = L("decompiler only");
      break;
    case "library":
      level = L(
        "library function: %1$@",
        sectionTitle(fn.libraryKind ?? LibrarySection.unrecorded)
      );
      break;
    case "no_body":
      level = L("no body");
      break;
    case "stub":
      level = fn.unused === true ? L("stub, unused") : L("stub");
      break;
    default:
      level = L("review level not recorded");
  }
  const gaps = fn.reviewGaps.flatMap((gap) => {
    switch (gap) {
      case "name":
        return [L("the name is a placeholder")];
      case "plate":
        return [L("missing plate comment")];
      case "comments":
        return [L("missing step comments")];
      case "params":
        return [L("unnamed parameters")];
      case "locals":
        return [L("unnamed locals")];
      case "c":
        return [L("did not decompile")];
      default:
        return [];
    }
  });
  return gaps.length === 0
    ? L("Review: %1$@", level)
    : L("Review: %1$@ — %2$@", level, gaps.join(", "));
}

/**
 * Where a node's review stands, for its hover: what a review's group of variables is for, its
 * level and what keeps it from full.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.nodeDetail
 */
export function nodeDetail(node: CodeNode): string {
  let level: string;
  switch (node.level) {
    case "full":
      level = L("fully reviewed");
      break;
    case "partial":
      level = L("partly reviewed");
      break;
    case "decompiled":
      level = L("decompiler only");
      break;
    case "library":
      level =
        node.library === undefined
          ? L("library type")
          : L("library type: %1$@", sectionTitle(node.library));
      break;
  }
  const gaps = node.gaps.map((gap): string => {
    switch (gap) {
      case "fieldNames":
        return L("fields without a name or a comment");
      case "memberComments":
        return L("members without a comment");
      case "name":
        return L("the name is a placeholder");
      case "type":
        return L("the type is undefined");
      case "registerNames":
        return L("unnamed registers");
      default:
        return L("a register's bits are not all named");
    }
  });
  let review =
    gaps.length === 0 ? L("Review: %1$@", level) : L("Review: %1$@ — %2$@", level, gaps.join(", "));
  // A shared type no agent has named the library of stands at the top of Shared Libraries until
  // one does (TOOL_CONTRACTS §16.1 L4).
  if (node.unnamedLibrary === true) {
    review += `\n${L("A shared type: its library is not named yet")}`;
  }
  if (node.libraryType !== undefined) {
    review += `\n${L("It is the library's %1$@: retype what uses it", node.libraryType)}`;
  }
  const grouping = groupingDetail(node);
  return grouping === undefined ? review : `${grouping}\n${review}`;
}

/**
 * What a group of variables is: the review's words for a group it made, which open its C; the
 * variables no group took said as such.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.groupingDetail
 */
export function groupingDetail(node: CodeNode): string | undefined {
  switch (node.grouping) {
    case "review": {
      if (!node.c.startsWith("/* ")) return undefined;
      const end = node.c.indexOf(" */");
      return end < 0 ? undefined : node.c.slice(3, end);
    }
    case "rest":
      return L("Variables in no group.");
    default:
      return undefined;
  }
}

/**
 * The mark before the function's name in the header, as the list draws it: how far the review
 * has got; for a library function, its library's badge beside the plain mark. A node wears its
 * kind's sign, as its row in the list does. Its hover says the level and what is missing, or what
 * the registry says. Undefined while the header names nothing.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateFunctionMark
 * @upstream-differs the marks are a list the header draws side by side, where upstream paints the
 * pair into one image (`CodeNavigatorIcon.pair`)
 */
export function headerMark(
  controller: CodePaneController
): { readonly marks: readonly NavigatorMarkSpec[]; readonly detail: string } | undefined {
  const state = controller.state;
  if (state.node !== undefined) {
    const shown = state.nodes.nodes[state.node];
    if (shown === undefined) return undefined;
    const marks =
      shown.library !== undefined
        ? [
            CodeNavigatorIcon.library(libraryBadge(shown.library)),
            CodeNavigatorIcon.node(shown.kind, "full"),
          ]
        : shown.unnamedLibrary === true
          ? // No library to badge: Shared Libraries' own mark, where it stands, before the kind's
            // plain sign its row wears.
            [CodeNavigatorIcon.group("library"), CodeNavigatorIcon.node(shown.kind, "full")]
          : [CodeNavigatorIcon.node(shown.kind, shown.level)];
    return { marks, detail: nodeDetail(shown) };
  }
  const index = state.function;
  const fn = index === undefined ? undefined : controller.model.functions[index];
  if (index === undefined || fn === undefined) return undefined;
  if (state.group(index) === "library") {
    const section = state.librarySection(index) ?? LibrarySection.unrecorded;
    return {
      marks: [CodeNavigatorIcon.library(libraryBadge(section)), CodeNavigatorIcon.function],
      detail: registryDetail(fn) ?? sectionTitle(section),
    };
  }
  return { marks: [reviewMark(fn)], detail: reviewDetail(fn) };
}

/**
 * The review's group before the name in the header — `Fan ›` — and its description for the
 * pointer: a node's own group, or the group listing the function. Undefined for what no group
 * holds: a library function and a stub stand under their own headings in the list, and in no
 * group here either.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateGroupInHeader
 */
export function headerGroup(
  controller: CodePaneController
): { readonly text: string; readonly words: string } | undefined {
  const state = controller.state;
  const name =
    state.node !== undefined
      ? controller.groupName({ node: state.node })
      : state.function !== undefined
        ? controller.groupName({ function: state.function })
        : undefined;
  if (name === undefined) return undefined;
  const description = state.nodes.groups.find((group) => group.name === name)?.description;
  const words =
    description !== undefined && description !== ""
      ? description
      : L("The review has not described this group.");
  return { text: name + CodePaneController.groupSeparator, words };
}

/**
 * The quiet line under the module's name: the plugin that produced the analysis and the Ghidra it
 * ran in. The recipe id carries both; the exporter and Ghidra fields are what it was built from.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.recipeSummary
 */
export function recipeSummary(manifest: AnalysisManifest): string {
  const id = manifest.recipe.id;
  const cut = id.indexOf("-ghidra-");
  const parts = [cut < 0 ? id : id.slice(0, cut)];
  const ghidra = manifest.recipe.ghidra;
  if (ghidra !== undefined && ghidra !== "") parts.push(`Ghidra ${ghidra}`);
  return parts.join(" · ");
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

/**
 * The eye of Clear New marks: what was new has been seen.
 *
 * @upstream-differs a browser has no SF Symbols: an inline drawing of `eye`
 */
function EyeGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M1.5 8C3.2 5 5.4 3.5 8 3.5S12.8 5 14.5 8C12.8 11 10.6 12.5 8 12.5S3.2 11 1.5 8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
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

/**
 * The panel's page in the book: whoever holds the pane sets it in its title bar, over the whole
 * panel.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.titleBarHelp
 */
export const codeTitleBarHelp = (): ReactNode => (
  <HelpButton link={topicLink(TOPIC.codePanel)} shape="greyCircle" />
);

/**
 * The Code panel's pane: the Functions list at the left, the code of the function chosen — the
 * listing or the C — with its header and the stale banner over it, and the module's bytes under
 * the dump bar, which folds them away.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView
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
  const fonts = useCodeFonts();
  const [navigatorWidth, setNavigatorWidth] = useState(keptNavigatorWidth);
  // How tall the bytes stand: the bar's button folds them and brings them back at their own
  // height, a drag on the bar sets any; the button follows whether any is left.
  const [dumpHeight, setDumpHeight] = useState(HEX_DUMP_HEIGHT);
  // Which fold is playing, by number, so that a second press plays its own whole; 0 for none.
  const [dumpFolding, setDumpFolding] = useState(0);
  const showsDump = isHexDumpVisible(dumpHeight);
  const main = useRef<HTMLDivElement>(null);
  const dumpBox = useRef<HTMLDivElement>(null);
  const dumpBegan = useRef({ height: 0, most: 0 });
  const dumpDrag = usePointerDrag<HTMLDivElement>(
    (start, event) =>
      setDumpHeight(
        hexDumpHeightDragged(
          dumpBegan.current.height,
          start.clientY - event.clientY,
          dumpBegan.current.most
        )
      ),
    () => {
      const height = dumpBox.current?.getBoundingClientRect().height ?? dumpHeight;
      const area = main.current?.querySelector<HTMLElement>(".code-area");
      dumpBegan.current = { height, most: height + (area?.offsetHeight ?? 0) };
      // A fold still playing stops where the divider is (`ALSplitView.stopAnimation`).
      if (dumpFolding !== 0) {
        setDumpFolding(0);
        setDumpHeight(height);
      }
    }
  );
  // The fold played, the next height is a drag's again.
  useEffect(() => {
    if (dumpFolding === 0) return;
    const timer = setTimeout(() => setDumpFolding(0), HEX_DUMP_FOLD_MS);
    return () => clearTimeout(timer);
  }, [dumpFolding]);
  const fn = controller.selectedFunction;
  const node =
    controller.state.node === undefined
      ? undefined
      : controller.state.nodes.nodes[controller.state.node];
  // A pane taken away is no longer the menus' target.
  useEffect(() => () => setFocusedCodePane(undefined, controller), [controller]);
  // Settings switched the New marks on or off: the pane on screen hears of it, and catches up on
  // a move made while it was not drawn.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newMarkTrackingObserver
  // @upstream-differs observed while the pane is drawn, where upstream's view observes from its
  // making: a controller here is never disposed of, and an observer it kept would hold it. The
  // `newMarkTrackingChanged()` the effect makes as it starts is the catch-up: a switch moved while
  // the pane was not drawn reaches it then, as upstream's observer would have told it at the time.
  useEffect(() => {
    controller.newMarkTrackingChanged();
    return CodeRevisionSeen.observeTracking(() => controller.newMarkTrackingChanged());
  }, [controller]);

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
      style={
        {
          "--code-navigator-width": `${navigatorWidth}px`,
          // The code's type and line, as Settings has them (`CodePaneView.codeFont`).
          "--code-font-size": `${fonts.codeSize}px`,
          "--code-line": `${fonts.line}px`,
          "--code-comment-family": fonts.commentFamily,
          "--code-comment-size": `${fonts.commentSize}px`,
          // The navigator's lists, half a point under the code, their rows, the header over
          // a table and a row's mark measured from it (`navigatorSize`, `navigatorRowHeight`).
          "--code-nav-size": `${fonts.navigatorSize}px`,
          "--code-nav-row": `${fonts.navigatorRow}px`,
          "--code-nav-header": `${navigatorHeaderHeight(fonts.navigatorRow)}px`,
          "--code-nav-mark": `${navigatorMarkSide(fonts.navigatorSize)}px`,
          // The titles — the module's name and its marks in the navigator's head, the function's
          // name and its mark over the code — a point over the code, and the stale banner at its
          // size (`ToolPanelFont.title`, `body`, as `zoomChanged` sets them again).
          "--code-title-size": `${fonts.titleSize}px`,
          "--code-title-mark": `${navigatorMarkSide(fonts.titleSize)}px`,
          "--code-title-badge": `${titleOriginBadgeSize(fonts.titleSize)}px`,
          "--code-body-size": `${fonts.bodySize}px`,
          // The dump bar's words, two under the code (`drawComparisonFonts`, `recipeFont`).
          "--code-recipe-size": `${fonts.recipeSize}px`,
        } as React.CSSProperties
      }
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
      <div className="code-main" ref={main}>
        {/* The Find bar takes the top of the code area: over the code, never over the
            navigator. */}
        {controller.isFindBarShown && surface !== undefined ? (
          <div className="code-find">
            <FindBar surface={surface} code={controller} />
          </div>
        ) : null}
        {/* Over the description the header names no function: it is about the whole module. */}
        <div className="code-header" hidden={!controller.headerShowsFunction}>
          <FunctionHeaderMark controller={controller} />
          <HeaderGroup controller={controller} />
          {/* A node on screen is named as its row is. */}
          {node !== undefined ? (
            <span className="code-title">{CodePaneController.shownName(node)}</span>
          ) : (
            // biome-ignore lint/a11y/noStaticElementInteractions: the name's right-click menu, as the macOS title field's
            <span
              className="code-title"
              // The function's name: its menu lists its usages.
              // @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeTitleField.onMenu
              onContextMenu={(event) => {
                const usages = controller.headerMenu();
                if (usages === undefined) return;
                openContextMenu(event, [
                  // help: panel.code.usages
                  { label: L("Show Usages"), onSelect: usages },
                ]);
              }}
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
          )}
          {/* A node has only C: no switch while one is shown. */}
          <div className="code-mode" hidden={controller.modeControlHidden}>
            {[false, true].map((showsC) => (
              <button
                key={showsC ? "c" : "asm"}
                type="button"
                aria-pressed={controller.showsC === showsC}
                data-chosen={controller.showsC === showsC ? "" : undefined}
                // The switch takes no keyboard (the shell refuses a button the focus on a press, as
                // AppKit's segmented control takes none); a view of the code that had the keys
                // hands them to the view shown in its place, so ↑ and ↓ go on moving the line.
                // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.takeKeyboard
                onClick={() => {
                  const area = pane.current?.querySelector(".code-area");
                  const focused = document.activeElement;
                  const hadKeys =
                    focused === null ||
                    focused === document.body ||
                    area?.contains(focused) === true;
                  controller.modeChanged(showsC);
                  if (!hadKeys) return;
                  requestAnimationFrame(() =>
                    pane.current
                      ?.querySelector<HTMLElement>(".code-area .code-listing, .code-area .code-c")
                      ?.focus({ preventScroll: true })
                  );
                }}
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
        <CodeNewMarkBanner words={controller.newBanner} />
        <div className="code-area">
          {controller.showsDescription ? (
            <CodeDescriptionView controller={controller} version={version} />
          ) : controller.showsC && controller.showsRevisionDiff ? (
            <CodeRevisionDiff controller={controller} version={version} />
          ) : controller.showsC ? (
            <CodeCText controller={controller} version={version} />
          ) : (
            <CodeListing controller={controller} version={version} />
          )}
        </div>
        {/* The bar under the code is a handle of the divider above the bytes, as Xcode's debug bar
            is: a drag on its empty part moves the divider, and pulls the bytes up when they were
            hidden; its buttons keep their clicks.
            @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeDumpBar
            @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.rightSplit */}
        <div
          className="code-dump-bar"
          {...dumpDrag}
          onPointerDown={(event) => {
            if (startsHexDumpDrag(event.target as Element, event.currentTarget)) {
              dumpDrag.onPointerDown(event);
            }
          }}
        >
          {/* help: panel.code.work */}
          {/* What the reader is waiting for, on the bar's left: a strip, and its words; what went
              wrong, in red, while nothing is under way. */}
          <DumpBarWork controller={controller} />
          <DumpBarComparison controller={controller} />
          <button
            type="button"
            className="code-dump-button"
            aria-pressed={showsDump}
            title={showsDump ? L("Hide hex dump") : L("Show hex dump")}
            aria-label={showsDump ? L("Hide hex dump") : L("Show hex dump")}
            // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.toggleHexDump
            onClick={() => {
              setDumpFolding((fold) => fold + 1);
              setDumpHeight(hexDumpHeightFor(!showsDump));
            }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" />
              <rect x="2" y="9.5" width="12" height="3.5" fill="currentColor" />
            </svg>
          </button>
        </div>
        <div
          ref={dumpBox}
          className="code-dump"
          data-folding={dumpFolding === 0 ? undefined : ""}
          style={{ height: dumpHeight }}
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
  const [filter, setFilter] = useState(state.searchText);
  const size = useCodeFonts().navigatorSize;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const table = useMemo(() => navigatorTable(controller, size), [controller, version, size]);
  // The strip's counts, taken as the list is drawn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the counts change with the version
  const readiness = useMemo(() => controller.navigatorReadiness, [controller, version]);

  return (
    <div className="code-navigator">
      <NavigatorHead controller={controller} />
      <NavigatorSwitch controller={controller} />
      {/* The readiness strip, between the switch and the rows: the function list's alone. */}
      {controller.navigatorReadinessIsShown ? (
        <ReadinessStrip segments={readiness} />
      ) : (
        <div className="code-readiness" data-hidden={controller.showsNavigatorTab ? "tab" : ""} />
      )}
      {controller.showsSearchTab ? (
        <CodeSearchPanel controller={controller} version={version} />
      ) : controller.showsInterfacesTab ? (
        <CodeInterfacesPanel controller={controller} version={version} />
      ) : controller.shownRecordSection !== undefined ? (
        <CodeRecordPanel controller={controller} version={version} />
      ) : (
        // help: panel.code.lists
        <CodeNavigatorTable
          scrollerRef={scroller}
          rows={table.rows}
          columns={table.columns}
          selection={table.selection}
          label={state.list === "functions" ? L("Functions") : segmentLabel(state.list)}
          keepVisible={table.keepVisible}
          scrollsSideways={state.list === "postCodes"}
          empty={
            state.list === "functions"
              ? undefined
              : emptyListText(state.list, state.searchText !== "")
          }
          onArrow={
            state.list === "functions"
              ? (step) => controller.moveFunctionRow(step)
              : (step) => {
                  const count = state.rowCount;
                  const at = Math.min(Math.max((controller.listRow ?? -1) + step, 0), count - 1);
                  if (count > 0) controller.chooseListRow(at);
                }
          }
          // ← and → close and open the heading chosen, as an outline's do.
          // @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorTableView.keyDown
          onSideArrow={(right) => controller.navigatorSideArrow(right)}
          // Edit ▸ Copy with the list in focus copies the selected function's name.
          // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.copy
          onCopy={(event) => {
            if (state.list !== "functions") return;
            const name = controller.copyableFunctionName;
            if (name === undefined) return;
            event.preventDefault();
            event.clipboardData.setData("text/plain", name);
          }}
        />
      )}
      {/* The filter bar goes while a tab stands over the lists. */}
      <div
        className="code-navigator-foot"
        style={controller.showsNavigatorTab ? { display: "none" } : undefined}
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
          // help: panel.code.new-clear
          // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clearNewMarksButton
          <button
            type="button"
            className="code-clear-new-marks"
            aria-label={L("Clear New marks")}
            title={L("Take the New mark off every function: what they changed counts as read")}
            disabled={!controller.clearNewMarksIsEnabled}
            onClick={() => controller.clearNewMarks()}
          >
            <EyeGlyph />
          </button>
        )}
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

/** The table the navigator shows: its rows, its columns if it has a header, how it selects. */
interface NavigatorTableModel {
  readonly rows: NavigatorRowModel[];
  readonly columns?: NavigatorColumn[] | undefined;
  readonly selection: NavigatorSelectionStyle;
  readonly keepVisible?: number | undefined;
}

/**
 * The list in front as the navigator's table draws it: Functions one column — or, in the order by
 * address, the address and the name under a header — Strings and POST a table of aligned columns,
 * Status one column. A column is as wide as what it holds, so the codes line up and nothing is
 * cut; a string's text and a function's name take the rest.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.navigatorColumns
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.layOutNavigatorColumns
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.FunctionColumn
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.navigatorText
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawEmptyList
 * @upstream-differs the columns are not dragged wider: each is as wide as what it holds
 */
function navigatorTable(controller: CodePaneController, size: number): NavigatorTableModel {
  const state = controller.state;
  switch (state.list) {
    case "functions":
      return functionTable(controller, size);
    case "strings":
      return stringTable(controller, size);
    case "postCodes":
      return postTable(controller, size);
    case "statusCodes":
      return {
        selection: "band",
        keepVisible: controller.listRow,
        rows: state.listedStatusCodes.map((at, row) => {
          const entry = controller.artifact.statusCodeCalls[at];
          return listRow(controller, `s:${at}`, row, [
            { text: entry === undefined ? "" : statusCodeText(controller.model, entry) },
          ]);
        }),
      };
  }
}

/** A row of Strings, POST or Status: chosen, it puts its bytes or its call on screen. */
function listRow(
  controller: CodePaneController,
  key: string,
  row: number,
  cells: NavigatorCellModel[],
  title?: string
): NavigatorRowModel {
  return {
    key,
    cells,
    title,
    selected: controller.listRow === row,
    onChoose: () => controller.chooseListRow(row),
  };
}

/**
 * A column as wide as its title and the widest of what it holds, in the navigator's fonts at
 * `size`.
 */
function fitWidth(
  size: number,
  title: string,
  cells: readonly { readonly text: string; readonly code: boolean }[],
  limit = Infinity
): number {
  const font = navigatorFont(size);
  const code = navigatorCodeFont(size);
  return Math.min(
    limit,
    Math.ceil(
      Math.max(
        textWidth(title, font),
        ...cells.map((each) => textWidth(each.text, each.code ? code : font))
      )
    ) + CELL_PADDING
  );
}

function stringTable(controller: CodePaneController, size: number): NavigatorTableModel {
  const { state, model, artifact } = controller;
  const longest = state.listedStrings.reduce((most, at) => {
    const entry = artifact.strings[at];
    const address = entry === undefined ? "" : model.displayAddress(entry.address);
    return address.length > most.length ? address : most;
  }, "");
  return {
    selection: "band",
    keepVisible: controller.listRow,
    columns: STRING_COLUMNS.map((column) => ({
      title: stringColumnTitle(column),
      width:
        column === "address"
          ? fitWidth(size, stringColumnTitle(column), [{ text: longest, code: true }])
          : undefined,
    })),
    rows: state.listedStrings.map((at, row) => {
      const entry = artifact.strings[at];
      const address = entry === undefined ? "" : stringCell(model, entry, "address");
      const text = entry === undefined ? "" : stringCell(model, entry, "text");
      return listRow(controller, `t:${at}`, row, [
        { text: address, code: true, quiet: true },
        // The whole string, which the column may have cut.
        { text, tooltip: text === "" ? undefined : text },
      ]);
    }),
  };
}

function postTable(controller: CodePaneController, size: number): NavigatorTableModel {
  const { state, model, artifact } = controller;
  const entries = state.listedPostCodes.flatMap((at) => {
    const entry = artifact.postCodes[at];
    return entry === undefined ? [] : [{ at, entry }];
  });
  // An artifact before v5 lists its OUT instructions as they read: one line.
  if (entries.every(({ entry }) => postCodeIsBare(entry))) {
    return {
      selection: "band",
      keepVisible: controller.listRow,
      rows: entries.map(({ at, entry }, row) =>
        listRow(controller, `p:${at}`, row, [{ text: postCodeText(model, entry) }])
      ),
    };
  }
  return {
    selection: "band",
    keepVisible: controller.listRow,
    columns: POST_COLUMNS.map((column) => ({
      title: postColumnTitle(column),
      width: fitWidth(
        size,
        postColumnTitle(column),
        entries.map(({ entry }) => ({
          text: postCodeCell(model, entry, column),
          code: postCellIsCode(entry, column),
        })),
        postColumnLimit(size)
      ),
    })),
    rows: entries.map(({ at, entry }, row) =>
      listRow(
        controller,
        `p:${at}`,
        row,
        POST_COLUMNS.map((column) => ({
          text: postCodeCell(model, entry, column),
          code: postCellIsCode(entry, column),
          quiet: postCellIsQuiet(entry, column),
        })),
        // A POST row says on hover where and how its code is sent.
        postCodeDetail(model, entry)
      )
    ),
  };
}

/**
 * The annotations' mark after a row's name, and their titles in its hover; the row as it was for
 * one with none.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.mark
 */
function marked(
  cell: NavigatorCellModel,
  title: string | undefined,
  notes: readonly CodeNote[]
): { cell: NavigatorCellModel; title: string | undefined } {
  const first = notes[0];
  if (first === undefined) return { cell, title };
  return {
    cell: {
      ...cell,
      text: (
        <>
          {cell.text}
          <span className="code-token" data-kind={CodeNote.kind(first)}>
            {"  ◆"}
          </span>
        </>
      ),
    },
    title: [title, ...notes.map(CodeNote.heading)].filter((each) => each !== undefined).join("\n"),
  };
}

/**
 * The Functions list: a function's mark says how far its review has got in every order; a call
 * tree's rows stand in as deep as they are, with the chevron that opens their calls; a group's
 * heading carries its sign, its count and the chevron; the order by address is a table of the
 * address and the name.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.groupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.reviewGroupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.otherCell
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.sectionCell
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.kindCell
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.nodeCell
 * @upstream-differs no review's (i) yet: it comes with the groups' descriptions (G141)
 */
function functionTable(controller: CodePaneController, size: number): NavigatorTableModel {
  const { state, model } = controller;
  const calls = state.functionOrder === "calls" && state.searchText === "";
  const grouped = state.functionOrder === "groups";
  const byAddress = state.functionOrder === "address";
  const selected = new Set(controller.chosenRows);
  const seen = new Map<string, number>();
  const rows: NavigatorRowModel[] = [];
  let longest = "";
  for (let index = 0; index < state.rowCount; index++) {
    const row = state.functionRow(index);
    if (row === undefined) continue;
    const path = row.kind === "function" && calls ? state.callPath(index) : undefined;
    const base = path === undefined ? rowKey(row) : `p:${path.join(",")}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const key = count === 0 ? base : `${base}#${count}`;
    let cell: NavigatorCellModel;
    let address: string | undefined;
    let title: string | undefined;
    let level = 1;
    const heading = (
      text: string,
      open: boolean,
      label: (open: boolean) => string,
      mark: NavigatorMarkSpec | undefined,
      indent = 0
    ): NavigatorCellModel => ({
      indent,
      disclosure: {
        open,
        label: label(open),
        onToggle: () => {
          const item = state.functionRow(index);
          if (item !== undefined) controller.toggleHeading(item);
        },
      },
      mark,
      text: `${text} (${state.groupCount(index) ?? 0})`,
      weight: "heading",
    });
    const functionsLabel = (open: boolean) => (open ? L("Hide functions") : L("Show functions"));
    const itemsLabel = (open: boolean) => (open ? L("Hide items") : L("Show items"));
    switch (row.kind) {
      case "function": {
        const fn = model.functions[row.index];
        if (fn === undefined) continue;
        let text = fn.name === "" ? model.displayAddress(fn.entry) : fn.name;
        title = fn.nameReason;
        // In the grouped order the hover also says where the review stands: its level, and what
        // still keeps it from full.
        // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
        if (grouped) {
          title = [title, reviewDetail(fn)].filter((each) => each !== undefined).join("\n");
        }
        // help: panel.code.registry
        // A function the library registry matched says so wherever it is listed.
        const registry = registryDetail(fn);
        if (registry !== undefined) {
          title = [title, registry].filter((each) => each !== undefined).join("\n");
        }
        let disclosure: NavigatorCellModel["disclosure"];
        let bold = false;
        if (path !== undefined) {
          // The place being read and the way down to it read bold; the function's other places
          // have only their mark.
          bold = state.isOnChosenWay(index);
          const open = state.isExpanded(path);
          disclosure = state.hasCalls(path)
            ? {
                open,
                label: open ? L("Hide calls") : L("Show calls"),
                onToggle: () => controller.toggleCalls(path),
              }
            : "room";
          if (state.isRecursiveCall(path)) {
            text += "  ↺";
            title = [title, L("Recursive call: this function is already on the way here")]
              .filter((each) => each !== undefined)
              .join("\n");
          }
        }
        cell = {
          // A call tree's rows stand in as deep as they are; a deeper level keeps the last one's
          // inset. A group's functions start under its name, past its chevron.
          indent: grouped
            ? DISCLOSURE_ROOM + GROUP_MEMBER_INDENT * row.level
            : Math.min(row.level, NAVIGATOR_LEVELS) * NAVIGATOR_INDENT,
          disclosure,
          // The mark says how far the review has got, in every order.
          mark: functionMark(state.group(row.index), state.librarySection(row.index)),
          text,
          // A name the module's own evidence gave reads as a name; Ghidra's FUN_ placeholder
          // reads quieter.
          quiet: CodeFunction.hasPlaceholderName(fn),
          // A function a revision changed reads bold, with its New badge, until the reader has
          // left it.
          // help: panel.code.new
          weight: bold || controller.functionIsNew(row.index) ? "bold" : undefined,
          badge: controller.functionIsNew(row.index) ? L("New") : undefined,
        };
        ({ cell, title } = marked(cell, title, controller.notesOnFunction(row.index)));
        address = model.displayAddress(fn.entry);
        level = row.level + 1;
        break;
      }
      case "group":
        cell = heading(
          groupTitle(row.group),
          state.isGroupExpanded(row.group),
          functionsLabel,
          CodeNavigatorIcon.group(row.group)
        );
        break;
      case "section":
        cell = heading(
          sectionTitle(row.section),
          state.isSectionExpanded(row.section),
          functionsLabel,
          CodeNavigatorIcon.library(libraryBadge(row.section)),
          GROUP_MEMBER_INDENT
        );
        level = 2;
        break;
      case "reviewGroup":
        cell = heading(
          state.nodes.groups[row.index]?.name ?? "",
          state.isReviewGroupExpanded(row.index),
          itemsLabel,
          CodeNavigatorIcon.reviewGroup
        );
        break;
      case "other":
        cell = heading(L("Other"), state.isOtherExpanded, itemsLabel, CodeNavigatorIcon.other);
        title = L("What no group of the review holds.");
        break;
      case "nodeKind":
        cell = heading(
          kindTitle(row.nodeKind),
          state.isKindExpanded(row.nodeKind),
          itemsLabel,
          CodeNavigatorIcon.node(row.nodeKind, "full")
        );
        break;
      case "node": {
        const node = state.nodes.nodes[row.index];
        // A library's type wears its kind's plain sign: its library's badge is on the heading it
        // stands under, a step in as the functions are. One no agent named the library of stands
        // in Shared Libraries itself, in line with the libraries' headings (§16.1 L4).
        // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
        // The hover says what keeps the node from full.
        title = node === undefined ? undefined : nodeDetail(node);
        if (node?.library !== undefined || node?.unnamedLibrary === true) {
          cell = {
            indent: DISCLOSURE_ROOM + GROUP_MEMBER_INDENT * (node.library !== undefined ? 2 : 1),
            mark: CodeNavigatorIcon.node(node.kind, "full"),
            text: CodePaneController.shownName(node),
          };
          ({ cell, title } = marked(cell, title, controller.notesOnRecord(CodeNodes.key(node))));
          address = node.address === undefined ? undefined : model.displayAddress(node.address);
          level = node.library !== undefined ? 3 : 2;
          break;
        }
        cell = {
          // By groups a node stands where the functions beside it do: under its group, under
          // Other, or a peripheral under its kind's heading, past the heading's chevron as each of
          // them is; in a module listed as one group, in line with its functions.
          // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
          indent:
            state.listsOneGroup && node?.kind !== "peripheral"
              ? DISCLOSURE_ROOM
              : grouped
                ? DISCLOSURE_ROOM + GROUP_MEMBER_INDENT
                : NAVIGATOR_INDENT,
          mark: node === undefined ? undefined : CodeNavigatorIcon.node(node.kind, node.level),
          text: node === undefined ? "" : CodePaneController.shownName(node),
          quiet: node?.level === "decompiled",
          // An entry a revision changed or added reads bold, with its New badge.
          weight: controller.nodeIsNew(row.index) ? "bold" : undefined,
          badge: controller.nodeIsNew(row.index) ? L("New") : undefined,
        };
        if (node !== undefined) {
          ({ cell, title } = marked(cell, title, controller.notesOnRecord(CodeNodes.key(node))));
        }
        address = node?.address === undefined ? undefined : model.displayAddress(node.address);
        level = state.listsOneGroup && node?.kind !== "peripheral" ? 1 : 2;
        break;
      }
      case "callsCut":
        cell = { text: L("Too many ways lead here: the list stops at this point"), quiet: true };
        break;
    }
    if (address !== undefined && address.length > longest.length) longest = address;
    const at = index;
    rows.push({
      key,
      cells: byAddress ? [{ text: address ?? "", code: true, quiet: true }, cell] : [cell],
      title,
      selected: selected.has(index),
      openPlace: calls && state.isOpenPlace(index),
      inert: row.kind === "callsCut",
      level,
      onChoose: () => controller.chooseRow(at),
      onContextMenu: (event) => {
        const menu = controller.rowMenu(at);
        if (menu === undefined) return;
        openContextMenu(event, [
          // help: panel.code.copy-name
          { label: L("Copy Name"), onSelect: () => void writePlainText(menu.name) },
          // help: panel.code.usages
          { label: L("Show Usages"), onSelect: menu.usages },
          menu.paths === undefined
            ? undefined
            : {
                label: menu.paths === "all" ? L("Show All Paths") : L("Show Only This Path"),
                onSelect: () => {
                  keepOnlyOpenWay(menu.paths === "only");
                  if (menu.paths === "all") controller.setShowsOnlyOpenWay(false);
                  else controller.showOnlyWay(at);
                },
              },
          { kind: "separator" },
          ...noteEntries(menu),
        ]);
      },
    });
  }
  return {
    rows,
    selection: calls ? "node" : "band",
    keepVisible: controller.chosenRow,
    // The order by address is a table: where each function is, and its name, which takes the rest.
    columns: byAddress
      ? [
          {
            title: L("Address"),
            width: fitWidth(size, L("Address"), [{ text: longest, code: true }]),
          },
          { title: L("Function") },
        ]
      : undefined,
  };
}

/**
 * The mark before the function's name in the header (`headerMark`), its hover the review's words
 * or the registry's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateFunctionMark
 */
function FunctionHeaderMark({ controller }: { readonly controller: CodePaneController }) {
  const mark = headerMark(controller);
  if (mark === undefined) return null;
  return (
    // help: panel.code.registry
    <span className="code-function-mark" role="img" aria-label={mark.detail} title={mark.detail}>
      {mark.marks.map((each, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pair, in its order
        <CodeNavigatorMark key={at} mark={each} />
      ))}
    </span>
  );
}

/**
 * The review's group before the function's or the node's name over the code (`headerGroup`), in
 * the title's size and grey, its description on the pointer.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateGroupInHeader
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.groupLabel
 */
function HeaderGroup({ controller }: { readonly controller: CodePaneController }) {
  const group = headerGroup(controller);
  if (group === undefined) return null;
  // help: panel.code.function-view
  return (
    <span className="code-header-group" title={group.words}>
      {group.text}
    </span>
  );
}

/**
 * The navigator's head: what is being read — the readiness circle and the origin badge, the
 * module and the revision of its review — and the book at its right, which shows the module's
 * description in place of the code and hides it again.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.build
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawModuleMarks
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawReadingHeader
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionButton
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawModeControls
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.drawDescriptionBadge
 */
function NavigatorHead({ controller }: { readonly controller: CodePaneController }) {
  const manifest = controller.manifest;
  const name = manifest.module.name === "" ? manifest.recipe.id : manifest.module.name;
  const reading = manifest.reading;
  const symbol = controller.descriptionButtonSymbol;
  // Settings ▸ Code Analysis can switch the circle off, here as in the tree: drawn again when it
  // moves.
  useShowsCodeReadiness();
  const readiness = controller.moduleReadiness;
  // Upstream's number is the symbol's point size, whose image comes out a little larger; here it
  // is the icon's box, the circle drawn across 86% of it — the same scaling as the tree's marks,
  // which take their sizes the same way.
  const readinessSide = titleReadinessSide(useCodeFonts().titleSize);
  return (
    <div className="code-navigator-head">
      {/* The module line, and the versions line under it. */}
      <div className="code-module-line">
        {/* help: panel.uefi.module-origin */}
        {readiness === undefined ? null : (
          <span className="code-module-readiness">
            <CodeBadgeIcon
              symbol={CODE_READINESS_SYMBOL[readiness]}
              size={readinessSide}
              label={codeReadinessWords(readiness)}
            />
          </span>
        )}
        <ToolPanelOriginBadge origin={reading?.origin} />
        <span className="code-module-name">{name}</span>
        {reading === undefined ? null : (
          <span className="code-module-revision">{`(r${reading.rev})`}</span>
        )}
      </div>
      <RecipeLine manifest={manifest} />
      {/* A description that reads otherwise than when the reader last had it open: New, to the
          left of the book. */}
      {/* help: panel.code.new */}
      {controller.descriptionIsNew ? (
        <span className="code-nav-badge code-description-badge">
          {L("New", { context: "description" })}
        </span>
      ) : null}
      {/* help: panel.code.description */}
      <button
        type="button"
        className="code-description-button"
        aria-pressed={controller.showsDescription}
        aria-label={L("Description")}
        title={L("Show or hide the module's description")}
        data-chosen={controller.showsDescription ? "" : undefined}
        data-has-description={controller.hasDescription ? "" : undefined}
        disabled={!controller.descriptionButtonIsEnabled}
        onClick={() => controller.clickDescriptionButton()}
      >
        <BookGlyph symbol={symbol} />
      </button>
    </div>
  );
}

/**
 * The versions line under the module's name: the tray, and the analysis shown and the Ghidra it
 * ran in, in the quiet grey two points under the code (`recipeFont`). A plain line: there is no
 * other analysis to choose, so it opens nothing and takes no click.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.recipeVersions
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.drawRecipeIcon
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.drawRecipeTitle
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.recipeLine
 * @upstream-differs a browser has no SF Symbols: the tray is an inline drawing after `tray`, and
 * the line is text rather than a pop-up button with no choices (`CodeMenuLine`)
 */
function RecipeLine({ manifest }: { readonly manifest: AnalysisManifest }) {
  const size = useCodeFonts().recipeSize;
  return (
    <div className="code-recipe-line">
      <svg
        viewBox="0 0 16 16"
        width={size}
        height={size}
        aria-hidden="true"
        className="code-recipe-tray"
      >
        <path d="M2 9.5 4.2 3h7.6L14 9.5V12a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12ZM2 9.5h3.6l.9 1.6h3l.9-1.6H14" />
      </svg>
      <span>{recipeSummary(manifest)}</span>
    </div>
  );
}

/**
 * The book's three forms, drawn after the SF Symbols upstream's are: open, closed with lines of
 * text on it, and closed and empty.
 *
 * @upstream-differs a browser has no SF Symbols: an inline drawing of each
 */
function BookGlyph({ symbol }: { readonly symbol: "book" | "text.book.closed" | "book.closed" }) {
  return (
    <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true" className="code-book">
      {symbol === "book" ? (
        <path d="M9 4.6C7.4 3.4 5.2 3 2.6 3.1v10.6c2.6-.1 4.8.3 6.4 1.5 1.6-1.2 3.8-1.6 6.4-1.5V3.1C12.8 3 10.6 3.4 9 4.6Zm0 0v10.6" />
      ) : (
        <>
          <path d="M4.6 2.6h9.4v12.8H4.6a1.4 1.4 0 0 1-1.4-1.4V4a1.4 1.4 0 0 1 1.4-1.4ZM5.8 2.6v12.8" />
          {symbol === "text.book.closed" ? <path d="M8 6h4M8 8.4h4M8 10.8h2.6" /> : null}
        </>
      )}
    </svg>
  );
}

/**
 * The switch over the navigator: one segment per tab the module's profile shows — a list's word,
 * Interfaces' and Search's glyphs, a record's short word, or the profile's glyph for a record the
 * app has no word for, its full name on the pointer.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.configureListSegments
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.segmentLabels
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.listChanged
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.segment
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownSegment
 */
function NavigatorSwitch({ controller }: { readonly controller: CodePaneController }) {
  const tabs = controller.navigatorTabs;
  const shown = controller.shownSegment;
  return (
    <div className="code-lists" role="tablist">
      {tabs.map((tab, index) => {
        const chosen = index === shown;
        const choose = () => controller.chooseNavigatorTab(index);
        if (tab.kind === "interfaces") {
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
              onClick={choose}
            >
              <InterfacesGlyph />
            </button>
          );
        }
        if (tab.kind === "search") {
          return (
            // help: panel.code.search-all
            // The Search tab is a glyph, not a word: the four lists keep their room.
            <button
              key="search"
              type="button"
              role="tab"
              className="code-lists-glyph"
              aria-selected={chosen}
              aria-label={L("Find in All Functions")}
              title={L("Find in All Functions")}
              data-chosen={chosen ? "" : undefined}
              onClick={choose}
            >
              <SearchGlyph />
            </button>
          );
        }
        if (tab.kind === "record") {
          // help: panel.code.record-sections
          // A record's tab is a short word, as the lists are; the profile's glyph only for a
          // record the app has no word for.
          const word = CodeRecordSection.tabWord(tab.id);
          const symbol = recordSymbol(tab.symbol);
          const title = CodeRecordSection.title(tab.id, tab.title);
          return (
            <button
              key={`record:${tab.id}`}
              type="button"
              role="tab"
              className={word === undefined ? "code-lists-glyph" : undefined}
              aria-selected={chosen}
              aria-label={word === undefined ? title : undefined}
              title={title}
              data-chosen={chosen ? "" : undefined}
              onClick={choose}
            >
              {word ??
                (symbol === undefined ? null : (
                  <NavigatorSymbolGlyph symbol={symbol} className="code-lists-symbol" />
                ))}
            </button>
          );
        }
        return (
          <button
            key={tab.list}
            type="button"
            role="tab"
            aria-selected={chosen}
            data-chosen={chosen ? "" : undefined}
            onClick={choose}
          >
            {segmentLabel(tab.list)}
          </button>
        );
      })}
    </div>
  );
}

/** The Search tab's glyph: a magnifier. */
function SearchGlyph() {
  return (
    <svg className="code-lists-svg" viewBox="0 0 14 12" aria-hidden="true">
      <circle cx="5.75" cy="5" r="3.75" />
      <path d="M8.5 7.75 11.5 10.75" />
    </svg>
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

/**
 * The navigator's font, and its code font, at `size`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorFont
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorCodeFont
 */
const navigatorFont = (size: number): string => `${size}px ${NAVIGATOR_FAMILY}`;
const navigatorCodeFont = (size: number): string => `${size}px ${NAVIGATOR_CODE_FAMILY}`;
/** A column's width is its cell's, with the cell's own padding on either side. */
const CELL_PADDING = 2 * 4 + 4;
/** A long chain of routines is cut at this width: eighteen times the navigator's size. */
const postColumnLimit = (size: number): number => size * 18;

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

/**
 * The left of the dump bar: the work in front — a strip that fills as it goes, or moves while how
 * far it has got is not known — and its words; else what went wrong, in red.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.workBar
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.workLabel
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.problemLabel
 */
function DumpBarWork({ controller }: { readonly controller: CodePaneController }) {
  const work = controller.shownWork;
  if (work !== undefined) {
    return (
      <span className="code-dump-bar-work">
        <span
          className="code-work-strip"
          role="progressbar"
          aria-label={work.words}
          aria-valuemin={work.fraction === undefined ? undefined : 0}
          aria-valuemax={work.fraction === undefined ? undefined : 100}
          aria-valuenow={work.fraction === undefined ? undefined : Math.round(work.fraction * 100)}
          data-indeterminate={work.fraction === undefined ? "" : undefined}
        >
          <span
            className="code-work-fill"
            style={work.fraction === undefined ? undefined : { width: `${work.fraction * 100}%` }}
          />
        </span>
        <span className="code-work-words">{work.words}</span>
      </span>
    );
  }
  const problem = controller.shownProblem;
  return (
    <span className="code-dump-bar-work" data-problem={problem === undefined ? undefined : ""}>
      {problem === undefined ? null : <span title={problem}>{problem}</span>}
    </span>
  );
}

/** Whether two layouts cut the text at the same places. */
function sameRowStarts(a: readonly CodeRow[], b: readonly CodeRow[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let at = 0; at < a.length; at++) {
    if (a[at]?.start !== b[at]?.start || a[at]?.indent !== b[at]?.indent) return false;
  }
  return true;
}

/**
 * How far the C's text stands in from the scroller's edges, as the rows' padding has it: the text
 * view's inset of 8 and the 5 its container pads a line with.
 */
const C_INSET = 13;

/**
 * The reflow of the C on screen: its plan and the marks it lays over the text — the hidden
 * indents, the joined breaks, every comment in the comments' font — and whether a comment hangs,
 * without which the rows do not depend on the view's width. A message is not code.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reflowComments
 */
function cReflow(
  controller: CodePaneController,
  shown: CText
): { readonly plan: ReflowPlan; readonly marks: CodeMark[]; readonly hangs: boolean } {
  if (shown.kind !== "code") return { plan: CodeCommentReflow.empty, marks: [], hangs: false };
  const plan = controller.reflowFor(shown.text);
  return {
    plan,
    marks: reflowMarks(plan, commentRanges(shown.text)),
    hangs: hangingComments(shown.text, plan).length > 0,
  };
}

/**
 * The C's rows in a view `width` wide: a long comment read as one paragraph and wrapped.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.reflowComments
 */
function cRows(text: string, plan: ReflowPlan, fonts: CodeFonts, width: number): CodeRow[] {
  const widths = new Map<string, number>();
  return codeRows(text, plan, {
    column: fonts.column,
    commentWidth: (character) => {
      let measured = widths.get(character);
      if (measured === undefined) {
        measured = measureText(character, fonts.comment, fonts.commentSize);
        widths.set(character, measured);
      }
      return measured;
    },
    available: width,
  });
}

/** Where in the C the point `(x, y)` is: the character the browser's caret would stand before. */
function characterAtPoint(x: number, y: number, within: HTMLElement | null): number | undefined {
  if (within === null) return undefined;
  const at = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const position = at.caretPositionFromPoint?.(x, y);
  if (position != null) return textOffset(position.offsetNode, position.offset, within);
  const range = document.caretRangeFromPoint?.(x, y);
  if (range != null) return textOffset(range.startContainer, range.startOffset, within);
  return undefined;
}

/**
 * The runs of a row as they are shown: a hidden indent drawn as nothing, a joined line break as a
 * space. Each run keeps its place in the text, so a click and a selection read the decompiler's
 * offsets.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeCommentReflow.swift#CodeCommentReflowLayout
 */
function shownSegments(segments: readonly CodeSegment[]): CodeSegment[] {
  return segments.flatMap((segment) => {
    if (segment.marks.includes("hidden")) return [];
    const marks = segment.marks.filter((mark) => mark !== "joined");
    return segment.marks.includes("joined")
      ? [{ ...segment, text: " ".repeat(segment.text.length), marks }]
      : [segment];
  });
}

/** How far the C's first line is from the top of its text (`.code-c`), and the diff's. */
const C_TOP_INSET = 8;
const DIFF_TOP_INSET = 12;

/** The row at the top of a text scrolled to `scrollTop`, its first row `inset` below its top. */
const rowAtTop = (scrollTop: number, lineHeight: number, inset: number): number =>
  Math.max(0, Math.floor((scrollTop - inset) / lineHeight));

/**
 * Brings line `line` into view in a scroller of lines `lineHeight` high, the first of them `inset`
 * below the text's top.
 */
function revealLine(element: HTMLElement, line: number, lineHeight: number, inset = 0): void {
  const top = inset + line * lineHeight;
  if (top < element.scrollTop) element.scrollTop = Math.max(0, top - lineHeight * 2);
  else if (top + lineHeight > element.scrollTop + element.clientHeight) {
    element.scrollTop = top + lineHeight * 3 - element.clientHeight;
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
  flash?.kind === "c" || flash?.kind === "diff"
    ? { name: "flash", start: flash.range.start, length: flash.range.length }
    : undefined;

/**
 * The decompiled C of the function open: its lines drawn while on screen, its names in their
 * colours, a call or a global followed with ⌘-click.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickC
 * @upstream-differs drawn a row at a time while on screen: a row is a line of the code, or a line
 * of a long comment read as one paragraph and wrapped (`codeRows`)
 */
function CodeCText({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { scrollTop, height, width, setScrollTop, onScroll } = useScrollWindow(scroller);
  const fonts = useCodeFonts();
  const lineHeight = fonts.line;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text changes with the version
  const shown = useMemo(() => controller.cText(), [controller, version]);
  const text = shown.text;
  const tokens = useMemo(
    () => (shown.kind === "code" ? controller.drawnCTokens(shown.tokens) : []),
    [shown, controller]
  );
  const starts = useMemo(() => lineStarts(text), [text]);
  // The annotations heading the C are no lines of the function's own: the line kept for the top
  // is counted from past them.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.cLineStart
  const headLines = shown.kind === "code" ? lineOf(starts, shown.shift ?? 0) : 0;
  // The reflow is the text's; only the rows are laid out again for another width, and only while
  // a comment hangs.
  const reflow = useMemo(() => cReflow(controller, shown), [controller, shown]);
  const rowWidth = reflow.hangs ? width - 2 * C_INSET : 0;
  const rowFonts = reflow.hangs ? fonts : undefined;
  // The C's rows: its lines, a long comment read as one paragraph and wrapped to the width.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the fonts matter only while a comment hangs
  const rows = useMemo(
    () => cRows(text, reflow.plan, rowFonts ?? fonts, rowWidth),
    [text, reflow, rowFonts, rowWidth]
  );
  const rowStarts = useMemo(() => rows.map((row) => row.start), [rows]);
  // A joined row's hidden indents are counted too: the spacer is a little wider, never narrower.
  const widest = useMemo(
    () =>
      rows.reduce(
        (most, row) => (row.indent > 0 ? most : Math.max(most, row.end - row.start + 1)),
        0
      ),
    [rows]
  );
  const flash = controller.lastFlash?.kind === "c" ? controller.lastFlash : undefined;
  const playing = usePlayingFlash(flash);
  const selection = controller.cSelection;
  const marks: CodeMark[] = [];
  if (selection !== undefined) marks.push({ name: "selected", ...selection });
  for (const range of controller.highlightedRangesInC())
    marks.push({ name: "highlight", ...range });
  // Every match of the search under the dump's grey, the reader's under the yellow plate.
  for (const range of controller.findMatchRangesInC()) marks.push({ name: "found", ...range });
  const plate = controller.findPlateRange;
  if (plate !== undefined) marks.push({ name: "plate", ...plate });
  const flashed = flashMark(playing);
  if (flashed !== undefined) marks.push(flashed);
  // What explains itself is marked: underlined under the pointer, with the question-mark pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the names change with the version
  const explainable = useMemo(() => controller.explainableInC(), [controller, version]);
  for (const range of explainable) marks.push({ name: "explainable", ...range });
  // Where the press began, which tells a click from a drag that selected text.
  const down = useRef<PressStart | undefined>(undefined);
  const popoverAnchor = usePopoverAnchor(controller, "c", scroller);
  // The line the reader is on: the one last clicked, moved by the arrows, Page Up and Page Down,
  // Home and End. The C has no caret, so this band says where the reader is; a new text drops it,
  // and a selected stretch hides it — the selection is then where the reader is.
  // help: panel.code.current-line
  // @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.currentLine
  // @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.showsCurrentLine
  // The line is the C's own, as the text view keeps the range of the string's line: a line a long
  // comment wraps is marked on every row it is drawn in, and a change of width keeps it.
  const [reading, setReading] = useState<{ readonly text: string; readonly line: number }>();
  const currentLine = reading?.text === text ? reading.line : undefined;
  const showsCurrentLine =
    currentLine !== undefined && (selection === undefined || selection.length === 0);
  const currentRows =
    showsCurrentLine && currentLine !== undefined
      ? rowsOfLine(rows, starts, text.length, currentLine)
      : undefined;
  /**
   * The line of the C under the pointer: the one holding the character there, or the first of the
   * row where the pointer is past every character.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.setCurrentLine
   */
  const lineAtPointer = (clientX: number, clientY: number): number | undefined => {
    const element = scroller.current;
    if (element === null || rows.length === 0) return undefined;
    const character = characterAtPoint(clientX, clientY, element);
    if (character !== undefined) return lineOf(starts, character);
    const y = clientY - element.getBoundingClientRect().top + element.scrollTop - C_TOP_INSET;
    const row = rows[Math.min(Math.max(Math.floor(y / lineHeight), 0), rows.length - 1)];
    return row === undefined ? undefined : lineOf(starts, row.start);
  };
  /**
   * Moves the current line `by` lines, or to the first or the last, and brings it into view.
   * With no current line yet the move starts from the top of what is shown.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.moveCurrentLine
   */
  const moveCurrentLine = (by: number | "first" | "last") => {
    const element = scroller.current;
    if (element === null || starts.length === 0) return;
    // With no current line, the line of the row at the top of what is shown.
    const here =
      currentLine ??
      lineOf(starts, rows[rowAtTop(element.scrollTop, lineHeight, C_TOP_INSET)]?.start ?? 0);
    const target = movedLine(starts.length, here, by);
    setReading({ text, line: target });
    // The caret goes to the line's start: a stretch selected before no longer hides the band.
    if (selection !== undefined && selection.length > 0) {
      controller.selectInC({ start: starts[target] ?? 0, length: 0 });
    }
    revealLine(element, rowOf(rows, starts[target] ?? 0), lineHeight, C_TOP_INSET);
    setScrollTop(element.scrollTop);
  };
  /** @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.linesPerPage */
  const linesPerPage = Math.max(1, Math.floor(height / lineHeight) - 1);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const by =
      event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowUp"
          ? -1
          : event.key === "PageDown"
            ? linesPerPage
            : event.key === "PageUp"
              ? -linesPerPage
              : event.key === "Home"
                ? "first"
                : event.key === "End"
                  ? "last"
                  : undefined;
    if (by === undefined) return;
    event.preventDefault();
    moveCurrentLine(by);
  };

  // The stretch selected with the pointer, which a search starts from and ⌘E takes.
  useEffect(() => {
    controller.textView = {
      nativeSelection: () => nativeCSelection(scroller.current),
      focus: () => scroller.current?.focus(),
    };
    // A link followed from the description hands the keyboard to the code it opened.
    if (controller.claimsKeyboard()) scroller.current?.focus();
    return () => {
      controller.textView = undefined;
    };
  }, [controller]);

  // The line at the top of the C, which the workspace keeps for each function: the line of the
  // code the row at the top is on. Kept and put back by the C's line, as upstream keeps it, so a
  // place in a line a comment joins to the one before comes back at the row that line starts in —
  // the paragraph's first, a row or so above where it was left.
  const topRows = useRef({ rowStarts, starts, lineHeight, headLines });
  topRows.current = { rowStarts, starts, lineHeight, headLines };
  useEffect(() => {
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.currentTopLine
    controller.readTopLine = () => {
      const element = scroller.current;
      if (element === null) return undefined;
      const now = topRows.current;
      const row = rowAtTop(element.scrollTop, now.lineHeight, C_TOP_INSET);
      const line = lineOf(now.starts, now.rowStarts[row] ?? now.rowStarts.at(-1) ?? 0);
      return Math.max(0, line - now.headLines);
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
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.scrollC
    const line = controller.topLineOfShownFunction ?? 0;
    const at = starts[line + headLines];
    element.scrollTop =
      line === 0
        ? 0
        : C_TOP_INSET + (at === undefined ? rows.length : rowOf(rows, at)) * lineHeight;
    setScrollTop(element.scrollTop);
  }, [fn, shown.kind]);
  // The same text at another size, or in rows of another width: the reader stays where they were
  // in the row at the top. The place is the one the scroll last stood at — the view's own may
  // already be cut short by the new height.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
  const laidOut = useRef({ rows, lineHeight, text });
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another layout of the same text
  useLayoutEffect(() => {
    const before = laidOut.current;
    laidOut.current = { rows, lineHeight, text };
    const element = scroller.current;
    if (element === null || before.text !== text) return;
    if (before.lineHeight === lineHeight && sameRowStarts(before.rows, rows)) return;
    // Above the first row stands only the text's inset, which no size changes.
    if (scrollTop <= C_TOP_INSET) return;
    const row = rowAtTop(scrollTop, before.lineHeight, C_TOP_INSET);
    const top = before.rows[row];
    if (top === undefined) return;
    const into = (scrollTop - C_TOP_INSET - row * before.lineHeight) / before.lineHeight;
    element.scrollTop = C_TOP_INSET + (rowOf(rows, top.start) + into) * lineHeight;
    setScrollTop(element.scrollTop);
  }, [rows, lineHeight]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new flash or selection
  useLayoutEffect(() => {
    const element = scroller.current;
    const range = flash?.range ?? selection;
    if (element === null || range === undefined) return;
    revealLine(element, rowOf(rows, range.start), lineHeight, C_TOP_INSET);
    setScrollTop(element.scrollTop);
  }, [flash?.serial, selection?.start, fn]);

  if (shown.kind === "message") {
    return <div className="code-message">{text}</div>;
  }
  const { first, last } = rowsToDraw(scrollTop, height, lineHeight, rows.length);
  // Only what touches the lines drawn, so a long function costs a scroll no more than a short one.
  const from = rows[first]?.start ?? text.length;
  const to = rows[last]?.start ?? text.length;
  const touches = (range: { readonly start: number; readonly length: number }) =>
    range.start < to && range.start + range.length > from;
  const drawnTokens = tokens.filter(touches);
  const drawnMarks = [...marks, ...reflow.marks].filter(touches);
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
    // A selection drawn with the pointer is copied as it stands — a reflowed comment as it is
    // shown — when the click is on it.
    const native = window.getSelection();
    const onNative =
      native !== null &&
      !native.isCollapsed &&
      scroller.current?.contains(native.anchorNode) === true &&
      native.containsNode(event.currentTarget, true);
    const menu = controller.cMenu(character, onNative ? undefined : controller.cSelection);
    if (menu === undefined && !onNative) return;
    const nativeRange = onNative ? nativeCSelection(scroller.current) : undefined;
    const copied = onNative
      ? nativeRange === undefined
        ? (native?.toString() ?? "")
        : controller.cTextOf(nativeRange, shown)
      : undefined;
    if (!onNative) controller.selectInC(menu?.select);
    const jump = menu?.jump;
    const showInDump = menu?.showInDump;
    const usages = menu?.usages;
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
      usages !== undefined && jump === undefined && showInDump !== undefined
        ? { kind: "separator" }
        : undefined,
      usages === undefined
        ? undefined
        : // help: panel.code.usages
          { label: L("Show Usages"), onSelect: () => controller.chooseUsages(usages) },
      copied !== undefined || (menu?.copy === true && select !== undefined)
        ? { kind: "separator" }
        : undefined,
      copied !== undefined || (menu?.copy === true && select !== undefined)
        ? {
            label: L("Copy"),
            onSelect: () =>
              void writePlainText(
                copied ?? (select === undefined ? "" : controller.cTextOf(select, shown))
              ),
          }
        : undefined,
    ]);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click in the code, as in an editor
    <div
      ref={scroller}
      className="code-c"
      // The C takes the keyboard, so ⌘[ and ⌘] reach the pane.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the code is read with the keyboard
      tabIndex={0}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      // Copy takes the text as it is shown: a reflowed comment as one line, not cut at its rows.
      // @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.copy
      onCopy={(event) => {
        const range = nativeCSelection(scroller.current);
        if (range === undefined || range.length === 0) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", controller.cTextOf(range, shown));
      }}
      onMouseDown={(event) => {
        down.current = {
          x: event.clientX,
          y: event.clientY,
          selection: nativeCSelection(scroller.current),
        };
        // The line clicked is the reader's line, wherever on it the click fell — on a name, past
        // the line's end — and whatever it does next. A control-click is the menu's.
        // @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.mouseDown
        if (event.button !== 0 || event.ctrlKey) return;
        const line = lineAtPointer(event.clientX, event.clientY);
        if (line !== undefined) setReading({ text, line });
      }}
      // A click past the end of a line is on no name: it clears the highlight.
      onClick={(event) => controller.clickC(undefined, isJump(event))}
    >
      <CodePanePopover controller={controller} anchor={popoverAnchor} />
      <div
        className="code-c-spacer"
        style={{ height: rows.length * lineHeight, width: `calc(${widest}ch + ${2 * C_INSET}px)` }}
      >
        {rows.slice(first, last).map((row, offset) => {
          const line = first + offset;
          const { start, end } = row;
          const flashedHere =
            flashed !== undefined &&
            flashed.start < end + 1 &&
            flashed.start + flashed.length > start;
          return (
            <div
              key={flashedHere ? `${line}:${flash?.serial}` : line}
              className="code-c-line"
              data-current={
                currentRows !== undefined && line >= currentRows.first && line <= currentRows.last
                  ? ""
                  : undefined
              }
              style={{
                top: line * lineHeight,
                paddingLeft: row.indent > 0 ? C_INSET + row.indent : undefined,
              }}
            >
              <Segments
                segments={shownSegments(
                  lineSegments(text, start, end, drawnTokens, drawnMarks, true)
                )}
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
 * The C of the function open against the same function in the revision compared with, as GitHub
 * shows a file's diff: the old line number, the new one, a mark and the line — what only the
 * earlier revision had on red, what only this one has on green. Its names answer a click as the
 * C's do.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.onClick
 * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.onMenu
 * @upstream-differs the rows are drawn while on screen, as the C's are
 */
// help: panel.code.diff
function CodeRevisionDiff({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { scrollTop, height, setScrollTop, onScroll } = useScrollWindow(scroller);
  const lineHeight = useCodeFonts().line;
  const lineHeightNow = useRef(lineHeight);
  lineHeightNow.current = lineHeight;
  // The diff's line at the top stays there when the code's size changes (`zoomChanged`).
  useTopRowKept(scroller, scrollTop, setScrollTop, lineHeight, DIFF_TOP_INSET);
  const view = controller.diffView;
  const text = view.shownText;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the diff changes with the version
  const tokens = useMemo(() => view.drawnTokens(), [view, version, text]);
  const starts = view.rowStarts;
  const widest = useMemo(
    () =>
      starts.reduce(
        (most, start, at) => Math.max(most, (starts[at + 1] ?? text.length + 1) - start),
        0
      ),
    [starts, text]
  );
  const flash = controller.lastFlash?.kind === "diff" ? controller.lastFlash : undefined;
  const playing = usePlayingFlash(flash);
  const marks: CodeMark[] = [];
  const selection = view.selectedRange;
  if (selection.length > 0) marks.push({ name: "selected", ...selection });
  // A search hit shown in the comparison keeps the yellow until the selection leaves it.
  const plate = controller.diffPlateRange;
  if (plate !== undefined) marks.push({ name: "plate", ...plate });
  for (const range of view.highlightedRanges) marks.push({ name: "highlight", ...range });
  for (const range of view.explainable) marks.push({ name: "explainable", ...range });
  // A comment is in the comments' font, as in the C.
  for (const range of view.shownComments) marks.push({ name: "comment", ...range });
  const flashed = flashMark(playing);
  if (flashed !== undefined) marks.push(flashed);
  const down = useRef<PressStart | undefined>(undefined);
  const popoverAnchor = usePopoverAnchor(controller, "diff", scroller);

  // The new revision's line at the top: the line the C would call its own, which the workspace
  // keeps for the function.
  useEffect(() => {
    controller.readTopLine = () => {
      const element = scroller.current;
      return element === null
        ? undefined
        : controller.diffView.topNewLine(
            rowAtTop(element.scrollTop, lineHeightNow.current, DIFF_TOP_INSET)
          );
    };
    return () => {
      controller.readTopLine = undefined;
    };
  }, [controller]);

  // Scrolled where the pane asks: another function's diff from the line it was left at, a
  // definition gone to.
  const request = view.scrollRequest;
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each ask
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || request === undefined) return;
    const last = Math.max(0, starts.length - 1);
    const row = Math.min(request.row, last);
    if (request.row === 0 || request.row > last) {
      element.scrollTop =
        request.row === 0
          ? 0
          : Math.max(0, 2 * DIFF_TOP_INSET + starts.length * lineHeight - element.clientHeight);
    } else if (selection.length > 0 && view.rowOf(selection.start) === row) {
      revealLine(element, row, lineHeight, DIFF_TOP_INSET);
    } else {
      element.scrollTop = DIFF_TOP_INSET + row * lineHeight;
    }
    setScrollTop(element.scrollTop);
  }, [request?.serial]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new flash
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || flash === undefined) return;
    revealLine(element, view.rowOf(flash.range.start), lineHeight, DIFF_TOP_INSET);
    setScrollTop(element.scrollTop);
  }, [flash?.serial]);

  const placeholder = view.placeholderText;
  if (placeholder !== undefined) return <div className="code-message">{placeholder}</div>;
  const rows = view.shownDiff?.rows ?? [];
  const { first, last } = rowsToDraw(scrollTop, height, lineHeight, starts.length);
  const press = (segment: CodeSegment, event: React.MouseEvent) => {
    event.stopPropagation();
    const how = pressOf(event, down.current, scroller.current);
    if (controller.clickDiff(characterAt(segment, event), isJump(event), how)) {
      event.preventDefault();
    }
  };
  // The right-click menu, the pane's own as in the C: on a line of the revision on screen the
  // C's, on a line only the earlier revision has Copy alone; a word is selected first.
  // help: panel.code.c-menu
  const menuAt = (segment: CodeSegment, event: React.MouseEvent) => {
    event.stopPropagation();
    const character = characterAt(segment, event);
    // A selection drawn with the pointer is copied as it stands when the click is on it.
    const native = window.getSelection();
    const onNative =
      native !== null &&
      !native.isCollapsed &&
      scroller.current?.contains(native.anchorNode) === true &&
      native.containsNode(event.currentTarget, true);
    const menu = controller.diffMenu(
      character,
      onNative || selection.length === 0 ? undefined : selection
    );
    if (menu === undefined && !onNative) return;
    const copied = onNative ? (native?.toString() ?? "") : undefined;
    if (!onNative) controller.selectInDiff(menu?.select);
    const jump = menu?.jump;
    const showInDump = menu?.showInDump;
    const usages = menu?.usages;
    const select = menu?.select;
    const copies = copied !== undefined || (menu?.copy === true && select !== undefined);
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
      usages !== undefined && jump === undefined && showInDump !== undefined
        ? { kind: "separator" }
        : undefined,
      usages === undefined
        ? undefined
        : // help: panel.code.usages
          { label: L("Show Usages"), onSelect: () => controller.chooseUsages(usages) },
      copies && (jump !== undefined || showInDump !== undefined || usages !== undefined)
        ? { kind: "separator" }
        : undefined,
      copies
        ? {
            label: L("Copy"),
            onSelect: () =>
              void writePlainText(
                copied ??
                  (select === undefined
                    ? ""
                    : text.slice(select.start, select.start + select.length))
              ),
          }
        : undefined,
    ]);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click in the code, as in an editor
    <div
      ref={scroller}
      className="code-c code-diff"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the diff is read with the keyboard
      tabIndex={0}
      onScroll={onScroll}
      onMouseDown={(event) => {
        down.current = {
          x: event.clientX,
          y: event.clientY,
          selection: nativeCSelection(scroller.current),
        };
      }}
      // A click on no name clears the highlight.
      onClick={(event) => controller.clickDiff(undefined, isJump(event))}
      onKeyDown={(event) => {
        if (event.key === "Escape") controller.clearDiffHighlight();
      }}
    >
      <CodePanePopover controller={controller} anchor={popoverAnchor} />
      <div
        className="code-c-spacer"
        style={{
          height: starts.length * lineHeight,
          width: `calc(${widest}ch + ${2 * C_INSET}px)`,
        }}
      >
        {starts.slice(first, last).map((start, offset) => {
          const row = first + offset;
          const end = (starts[row + 1] ?? text.length + 1) - 1;
          const code = view.shownCode[row];
          const codeStart = code?.range.start ?? start;
          const kind = rows[row]?.kind;
          const flashedHere =
            flashed !== undefined &&
            flashed.start < end + 1 &&
            flashed.start + flashed.length > start;
          return (
            <div
              key={flashedHere ? `${row}:${flash?.serial}` : row}
              className="code-c-line code-diff-line"
              data-diff={kind === "same" ? undefined : kind}
              style={{ top: row * lineHeight }}
            >
              {kind === "same" ? (
                <span className="code-diff-gutter">{text.slice(start, codeStart)}</span>
              ) : (
                // The gutter in the panel's grey, the − or + two characters before the code in
                // its side's colour, as `show` colours `start + prefix.count - 2`.
                <span className="code-diff-gutter">
                  {text.slice(start, codeStart - 2)}
                  <span className="code-diff-mark">{text.slice(codeStart - 2, codeStart - 1)}</span>
                  {text.slice(codeStart - 1, codeStart)}
                </span>
              )}
              <Segments
                segments={lineSegments(text, codeStart, end, tokens, marks, true)}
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
 * The comparison on the dump bar's right, as Xcode keeps one: the revision on screen, the arrows,
 * the revision compared with — a line that opens the choices — and Reset. It is there only while
 * the module has a history to offer.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.layOutComparison
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.rebuildRevisionMenu
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectRevisionItem
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateResetButton
 * @upstream Packages/CodeView/Sources/CodeView/CodeMenuLine.swift#CodeMenuLine
 * @upstream-differs the choices open as the page's menu, the chosen one checked
 */
// help: panel.code.diff
function DumpBarComparison({ controller }: { readonly controller: CodePaneController }) {
  if (!controller.comparisonIsShown) return null;
  const menu = controller.revisionMenu;
  const chosen = menu.choices.find((choice) => choice.tag === menu.chosen) ?? menu.choices[0];
  const compared = controller.barRevision !== undefined;
  return (
    <span className="code-comparison">
      <span className="code-comparison-label">{controller.compareLabelText}</span>
      <svg
        className="code-comparison-arrows"
        viewBox="0 0 16 16"
        width="11"
        height="11"
        role="img"
        aria-label={L("Compare with a revision")}
      >
        <path
          d="M2 5h11M10 2l3 3-3 3M14 11H3M6 8l-3 3 3 3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <button
        type="button"
        className="code-comparison-line"
        data-compared={compared ? "" : undefined}
        disabled={!menu.isEnabled}
        title={L("Compare the code with a revision")}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          openContextMenu({ clientX: box.left, clientY: box.top, preventDefault: () => {} }, [
            ...menu.choices.flatMap((choice) => [
              choice.startsGroup ? { kind: "separator" as const } : undefined,
              {
                label: choice.title,
                disabled: !choice.isEnabled,
                checked: choice.tag === menu.chosen,
                onSelect: () => controller.chooseRevisionMenuTag(choice.tag),
              },
            ]),
          ]);
        }}
      >
        {chosen?.title}
        <svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
          <path
            d="M2.5 4 5 1.5 7.5 4M2.5 6 5 8.5 7.5 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      </button>
      <button
        type="button"
        className="code-comparison-reset"
        disabled={!controller.comparisonResetIsEnabled}
        onClick={() => controller.resetComparison()}
      >
        {L("Reset")}
      </button>
    </span>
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
  const { scrollTop, height, setScrollTop, onScroll } = useScrollWindow(scroller);
  const lineHeight = useCodeFonts().line;
  // The instruction at the top stays there when the code's size changes (`zoomChanged`).
  useTopRowKept(scroller, scrollTop, setScrollTop, lineHeight);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const rows = useMemo(() => controller.listing(), [controller, version]);
  const selectedRow = controller.state.selectedRow;
  const flash = controller.lastFlash?.kind === "row" ? controller.lastFlash : undefined;
  const playing = usePlayingFlash(flash);
  const widest = useMemo(
    () => rows.reduce((most, row) => Math.max(most, row.text.length), 0),
    [rows]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: on another instruction or a flash
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || selectedRow === undefined) return;
    revealLine(element, selectedRow, lineHeight);
    setScrollTop(element.scrollTop);
  }, [selectedRow, flash?.serial, controller.state.function]);

  const down = useRef<PressStart | undefined>(undefined);
  const popoverAnchor = usePopoverAnchor(controller, "listing", scroller);
  // A link followed from the description hands the keyboard to the code it opened.
  useEffect(() => {
    if (controller.claimsKeyboard()) scroller.current?.focus();
  }, [controller]);
  const move = (row: number) => {
    const line = rows[Math.min(Math.max(row, 0), rows.length - 1)];
    if (line !== undefined) controller.selectInstruction(line.global);
  };
  const page = Math.max(1, Math.floor(height / lineHeight) - 1);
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

  const { first, last } = rowsToDraw(scrollTop, height, lineHeight, rows.length);
  return (
    // help: panel.code.current-line
    <div
      ref={scroller}
      className="code-listing"
      role="listbox"
      aria-label={L("Instructions")}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
      onMouseDown={(event) => {
        down.current = { x: event.clientX, y: event.clientY, selection: undefined };
      }}
    >
      <CodePanePopover controller={controller} anchor={popoverAnchor} />
      <div
        className="code-c-spacer"
        style={{ height: rows.length * lineHeight, width: `calc(${widest}ch + ${2 * C_INSET}px)` }}
      >
        {rows.slice(first, last).map((row, offset) => {
          const index = first + offset;
          const flashed = playing?.row === index;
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
              style={{ top: index * lineHeight }}
              onClick={(event) => {
                if (controller.clickListing(undefined, isJump(event), row.global)) return;
                move(index);
              }}
              // An instruction's notes, and a note to add on it.
              // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.menuNeedsUpdate
              onContextMenu={(event) => {
                const menu = controller.listingMenu(index);
                if (menu === undefined) return;
                openContextMenu(event, noteEntries(menu));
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

/**
 * A row's Open Annotation “title” for each note on its place, then Add Annotation….
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.fill
 */
function noteEntries(menu: {
  readonly notes: readonly CodeNoteChoice[];
  readonly annotate?: (() => void) | undefined;
}): MenuEntry[] {
  const entries: MenuEntry[] = menu.notes.map((note) => ({
    label: L("Open Annotation “%1$@”", note.title),
    onSelect: note.open,
  }));
  const annotate = menu.annotate;
  // help: panel.code.annotate
  if (annotate !== undefined) entries.push({ label: L("Add Annotation…"), onSelect: annotate });
  return entries;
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
  side: "c" | "listing" | "diff",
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
    const called = controller.model.functions[popover.index];
    return (
      <CodeFunctionPopover
        key={popover.serial}
        model={controller.model}
        index={popover.index}
        mark={called === undefined ? CodeNavigatorIcon.function : reviewMark(called)}
        markDetail={called === undefined ? "" : reviewDetail(called)}
        anchor={anchor}
        onGo={() => controller.jumpToDefinition(popover.index, range)}
        onShowUsages={controller.functionUsages(popover.index)}
        onClose={close}
        keepsOn={keepsOn}
      />
    );
  }
  return (
    <CodeExplanationPopover
      key={popover.serial}
      explanation={popover.explanation}
      model={popover.read ?? controller.model}
      anchor={anchor}
      // A name of the earlier revision's lines: its uses are that revision's lines.
      onUse={(line) =>
        popover.read === undefined ? controller.goToUse(line) : controller.goToDiffUse(line)
      }
      onShowUsages={controller.explanationUsages(popover.explanation, popover.read)}
      onGoToDefinition={controller.explanationDefinition(popover.explanation, popover.read)}
      onPin={controller.explanationPin(popover.explanation, popover.read)}
      onClose={close}
      keepsOn={keepsOn}
    />
  );
}

/**
 * For a test: the runs of the C's every row, as the pane would draw them in a view `width` wide —
 * the code in columns 8 wide, a character of a comment 6.
 */
export function drawnCLines(controller: CodePaneController, width = 0): CodeSegment[][] {
  const shown = controller.cText();
  if (shown.kind !== "code") return [];
  const tokens = controller.drawnCTokens(shown.tokens);
  const plan = controller.reflowFor(shown.text);
  const rows = codeRows(shown.text, plan, { column: 8, commentWidth: () => 6, available: width });
  const marks = reflowMarks(plan, commentRanges(shown.text));
  return rows.map((row) =>
    shownSegments(lineSegments(shown.text, row.start, row.end, tokens, marks, true))
  );
}
