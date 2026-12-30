import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentToolError } from "@/core/agent/agentTool";
import { analytics } from "@/core/analytics/analytics";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import type { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { AnalysisManifest, type ModuleOrigin } from "@/core/codeAnalysis/models";
import { ModuleSummary } from "@/core/codeAnalysis/moduleSummary";
import { TOPIC } from "@/core/help/helpIds";
import { currentLanguage, L, LocalizedText, localized } from "@/core/localization/localization";
import { CopyPartCodec, ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { LenovoDMIBlockCodec } from "@/firmware/lenovoDmi/lenovoDmiValue";
import { LENVBlock } from "@/firmware/lenovoDmi/lenvBlock";
import { unpackedOverrides } from "@/firmware/uefi/appleOverrides";
import { IMAGE_LAYOUT } from "@/firmware/uefi/rootLayout";
import type { TopSwapCopy } from "@/firmware/uefi/topSwap";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import { downloadBlob } from "@/platform/files/download";
import {
  askFirmwareDetail,
  askFirmwareDmiStores,
  askFirmwareDvarSettings,
  askFirmwareLayout,
  askFirmwareProtectedRanges,
  ensurePaneFirmware,
  expandFirmwareNode,
  expandFirmwareNodeAndWait,
  findFirmwareNodeAt,
  firmwareFor,
  firmwareNodeAt,
  firmwareStore,
  fixFirmwareChecksum,
  pathKey,
  reachCodeSources,
  reachFirmwarePaths,
  readSpaceBytes,
  scanFirmwareCode,
  settleFirmwareChanges,
  verifyFirmwareChecksums,
} from "@/state/firmwareStore";
import { cancelGuidCatalogue, catalogueStore, loadGuidCatalogue } from "@/state/guidCatalogue";
import {
  showLargeDetail,
  useLargeDetailOf,
  useLargeDetailReturningTo,
} from "@/state/largeDetailStore";
import { showItemWishes, takeOpensTopLevelRows, takeShowItemAt } from "@/state/opensTopLevelRows";
import type { ToolSessionState } from "@/state/parkedToolState";
import { setDumpActions } from "@/state/toolDumpActions";
import { registerUefiPanelLink } from "@/state/uefiPanelLinks";
import { UEFIPartCodec } from "@/state/uefiPartCodec";
import {
  searchScopeRef,
  searchStateForPart,
  searchStateForWindow,
} from "@/state/uefiSearchSettings";
import { useStore } from "@/state/useStore";
import { isSlot, paneState } from "@/state/workspaceStore";
import { clearZones, publishZones } from "@/state/zoneStore";
import { useAgentSession } from "@/tools/agentSession";
import { moduleDescription, useCodeAnalyses } from "@/tools/codeAnalysisSource";
import { useShowsCodeReadiness } from "@/tools/codeReadinessDisplay";
import { meaPartOpen } from "@/tools/meaParts";
import { type MEANode, meaNodeAt, meaZones } from "@/tools/meaTree";
import { EMPTY_DETAIL, type NodeDetail } from "@/tools/toolDetail";
import type { ToolContext, ToolModule } from "@/tools/toolModule";
import { takeKeyboard, useToolNavigation } from "@/tools/toolNavigation";
import { useParkedToolState } from "@/tools/toolParkedState";
import { type CodeReadiness, codeReadinessOf, type ToolRowMarks } from "@/tools/toolRowMarks";
import { useZoneSelection } from "@/tools/toolZoneSelection";
import {
  type UefiAgentSession,
  uefiAgentActions,
  uefiAgentComparisons,
  uefiAgentEdits,
  uefiAgentLocator,
  uefiAgentQueries,
} from "@/tools/uefi/agent/uefiAgentModule";
import {
  isMeRegion,
  meDetail,
  meKey,
  meNodeAt,
  mePathCovering,
  mePathOf,
  meRegionPath,
  useMeSubtree,
} from "@/tools/uefi/meSubtree";
import { scrollToShowStretch } from "@/tools/uefi/treeScroll";
import { UefiContentResults } from "@/tools/uefi/UefiContentResults";
import { ECImageInfoMark, UefiECImagePopover } from "@/tools/uefi/UefiECImagePopover";
import { UefiSearchBar } from "@/tools/uefi/UefiSearchBar";
import { UefiUpdateDialog } from "@/tools/uefi/UefiUpdateDialog";
import { isECImageNode } from "@/tools/uefi/uefiCodeCandidates";
import {
  codeOpeningCodec,
  failureText,
  prepareCodeOpening,
  summaryCode,
  type UEFICodeOpening,
  UEFICodeOpeningError,
} from "@/tools/uefi/uefiCodeOpening";
import { UEFICodeScan } from "@/tools/uefi/uefiCodeScan";
import { type UEFIECFact, uefiECFacts } from "@/tools/uefi/uefiECFacts";
import {
  decodeECRuntime,
  type ECRuntimeState,
  ecRuntimePlace,
  isUEFICodeTarget,
  withECRuntimeReview,
} from "@/tools/uefi/uefiECRuntimeDetail";
import { uefiHelpTerm } from "@/tools/uefi/uefiHelpTerms";
import { withCatalogueName } from "@/tools/uefi/uefiNodeDetail";
import {
  compressionName,
  contentOf,
  type DecompressedBody,
  decompressedBody,
  fileSourceOf,
  isBIOSRegion,
  isBZip2Variable,
  nodeIDOfZone,
  nodeOpen,
  nodeOpenTitle,
  nodeSaveTitle,
  offersBodyOpen,
  openChoice,
  partName,
  saveName,
  uefiZones,
  uefiZonesOutlining,
} from "@/tools/uefi/uefiPresenter";
import {
  counterpartMenuTitle,
  wireTopSwapCounterpart,
  wireTopSwapRole,
  wireTopSwapTwin,
} from "@/tools/uefi/uefiTopSwap";
import {
  dmiButtonTitle,
  dmiStoreTitle,
  isEmptyPadding,
  listed,
  present,
  summary,
  wireLength,
} from "@/tools/uefi/uefiTreeDisplay";
import { moduleFileMarks, uefiLegendMarks, uefiTreeMarks } from "@/tools/uefi/uefiTreeMarks";
import { countsAsNewSearch, type UEFITreeQuery } from "@/tools/uefi/uefiTreeSearch";
import {
  compareFile,
  problemMessage as updateProblemMessage,
  updateZones,
} from "@/tools/uefi/uefiUpdateComparison";
import { type ComparedUpdate, readForUpdate, writeUpdate } from "@/tools/uefi/uefiUpdateWriting";
import { topSwapCopyOf, wireNodeName } from "@/tools/uefi/uefiWireName";
import { fileRangeOfPath, useContentSearch } from "@/tools/uefi/useContentSearch";
import { useTreeSearch } from "@/tools/uefi/useTreeSearch";
import { ConfirmDialog } from "@/ui/dialogs/ConfirmDialog";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { MenuButton } from "@/ui/shell/MenuButton";
import type { MenuAction, MenuEntry } from "@/ui/shell/menuModel";
import { PaneDivider } from "@/ui/shell/PaneDivider";
import { ScopeShapes } from "@/ui/shell/scopeGlyph";
import { ColumnResizer } from "@/ui/toolPanel/ColumnResizer";
import {
  columnsMinWidth,
  columnTemplate,
  type TableColumn,
  useColumnWidths,
} from "@/ui/toolPanel/columnWidths";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { DescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";
import { detailHasRows, detailSplitProps, useFocusLeavesFold } from "@/ui/toolPanel/detailFold";
import { RowCodeBadge, RowMarksIcons, rowMarkTitle, rowPaintAttrs } from "@/ui/toolPanel/RowMarks";
import { useRoomBeforeOpening } from "@/ui/toolPanel/roomBeforeOpening";
import { ToolBadge } from "@/ui/toolPanel/ToolBadge";
import { ToolButtonRow } from "@/ui/toolPanel/ToolButtonRow";
import { forgetTableFolds, ToolDetail, toggleLargeDetailByUser } from "@/ui/toolPanel/ToolDetail";
import {
  type ModuleSummaryCode,
  ModuleSummaryInfoMark,
  ToolPanelModuleSummaryPopover,
} from "@/ui/toolPanel/ToolPanelModuleSummary";
import { ToolPanelOriginBadge } from "@/ui/toolPanel/ToolPanelOriginBadge";
import { ToolRowMarksLegend, useShowsMarkings } from "@/ui/toolPanel/ToolRowMarksLegend";
import { exitingExtent, ROW_KEY_ATTRIBUTE, useTreeMotion } from "@/ui/toolPanel/treeMotion";
import type { WireContentMatch, WireNode } from "@/workers/protocol";

/**
 * UEFI Structure: the image as a tree, and what the node in focus is.
 *
 * Laid out as upstream's `UEFIToolViewController`: a title naming the image, the
 * tree above and the detail below with a divider between them that is the
 * reader's to move, and a line under both that says when something is being
 * read. The detail's height is the divider's, never its content's — a detail
 * that grew with what it said took the tree's room, and a tall one left the tree
 * a few rows high.
 *
 * The two expensive containers — a region's raw-area scan and a volume's file
 * walk — are never opened until a row is, and the tree is virtualised, because
 * an image is routinely thousands of nodes.
 */

/**
 * One row as the list draws it. No node is the "Loading…" row of a slow branch.
 *
 * The outline is heterogeneous: a row stands either for a node of the UEFI tree
 * or for a row of the ME sub-tree grafted under the ME region (G57). Upstream
 * holds a row object per kind and switches on which its data source was handed;
 * here the two live in one shape, and `me` is what says which this is.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFITreeRow
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFITreeRow.id
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFITreeRow.isLoading
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#MEOutlineRow
 */
/** A row's key, which the rows' motion follows it by. */
const rowKeyOf = (row: Row): string => row.key;

export interface Row {
  readonly node: WireNode | undefined;
  /**
   * The ME sub-tree's node, when this row is one of its. Resolved as the rows
   * are built, which is the same read upstream makes by path on every ask.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.meNode
   */
  readonly me?: MEANode | undefined;
  readonly depth: number;
  readonly key: string;
}

const ROW_HEIGHT = 21;
const HEADER_HEIGHT = 21;
/** Rows kept above and below the viewport, so a flick never shows a gap. */
const OVERSCAN = 8;
const INDENT = 16;
/**
 * Upstream's column widths (319, 62 and 69 points at its 11-point design size),
 * at this panel's 13 pixels. Type and Subtype hold one short word on almost
 * every row; Name is the column with something to say and takes the rest —
 * upstream's own choice here, unlike the ME tree's, and the reason the two
 * panels read differently from the same component.
 *
 * The design width of the two narrow ones is what a drag is put back to; their
 * floors are where their text starts to be cut short.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.nameWidth
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.typeWidth
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.subtypeWidth
 */
const UEFI_COLUMNS: () => readonly TableColumn[] = localized(() => [
  { id: "name", title: L("Name"), width: 300, min: 200, grows: true },
  { id: "type", title: L("Type"), width: 76, min: 56 },
  { id: "subtype", title: L("Subtype"), width: 88, min: 64 },
]);
/**
 * How long a branch may take before its row says it is being read. Under this
 * the row simply opens when the branch is there, which is the common case.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule.loadingRowDelay
 */
const LOADING_ROW_DELAY = 200;

/** The tree's share of the split, which upstream starts at two thirds. */
const DEFAULT_TREE_SHARE = 2 / 3;
const TREE_SHARE_KEY = "byteripper.uefiTreeShare";

/**
 * The panel's name in the legend's remembered states. Upstream's, so a reader
 * who has made the same choice in both editions keeps it.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.legend
 */
const UEFI_PANEL = "UEFIStructure";

/**
 * A control of the panel used, for the usage statistics (`Design/ANALYTICS.md` upstream,
 * "tool_action by tool"). Called from the reader's own click or key only — never from what an
 * agent, a restored workspace or a test also runs.
 */
const recordUse = (action: string, option?: string, on?: boolean): void =>
  analytics.recordTool(uefiStructureTool.id, action, option, on);

/**
 * The reader opened the details large — the expand button, or Space on the details, the tree or
 * the Contents results — the one callback every way there shares.
 */
const recordDetailsExpand = (): void => recordUse("details_expand");

function storedTreeShare(): number {
  try {
    const raw = localStorage.getItem(TREE_SHARE_KEY);
    const parsed = raw === null ? Number.NaN : Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 && parsed < 1 ? parsed : DEFAULT_TREE_SHARE;
  } catch {
    return DEFAULT_TREE_SHARE;
  }
}

/** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showsEmptyPaddingKey */
const SHOWS_EMPTY_PADDING_KEY = "byteripper.uefiShowsEmptyPadding";

/** Off until the reader turns it on, and remembered like the panel's split. */
function storedShowsEmptyPadding(): boolean {
  try {
    return localStorage.getItem(SHOWS_EMPTY_PADDING_KEY) === "true";
  } catch {
    return false;
  }
}

/** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showsSupersededEntriesKey */
const SHOWS_SUPERSEDED_KEY = "byteripper.uefiShowsSupersededEntries";

/** Off until the reader asks for them. */
function storedShowsSuperseded(): boolean {
  try {
    return localStorage.getItem(SHOWS_SUPERSEDED_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * The row that stands for the node at `key` while the copies of variables later
 * entries replaced are left out: a hidden copy is shown by the row of the copy that
 * stands for its variable, and any other node by its own.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.selectAndScroll
 */
export function standingRowKey(roots: readonly WireNode[], key: string): string {
  const path = key.length === 0 ? [] : key.split(".").map(Number);
  if (path.length === 0) return key;
  let nodes = roots;
  let parent: WireNode | undefined;
  for (const index of path.slice(0, -1)) {
    parent = nodes[index];
    if (parent === undefined) return key;
    nodes = parent.children;
  }
  const standing = parent?.hiddenCopies?.find(([hidden]) => hidden === path[path.length - 1]);
  const stands = standing === undefined ? undefined : nodes[standing[1]];
  return stands === undefined ? key : pathKey(stands.id);
}

const pathOf = (key: string): number[] => (key.length === 0 ? [] : key.split(".").map(Number));

/** No run-time data part decoded through a review yet. */
const NO_RUNTIME_STATES: ReadonlyMap<string, ECRuntimeState> = new Map();

/**
 * `detail` with the review's part of the run-time data, for `node` — the run-time data part of an
 * EC chip read or one of its areas — as `states` has decoded it so far. Every other node's, and
 * one read where the app reads no analyses (`node` undefined), is as it was.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.show
 */
function withECRuntimeOf(
  detail: NodeDetail,
  node: WireNode | undefined,
  states: ReadonlyMap<string, ECRuntimeState>
): NodeDetail {
  const place = node === undefined ? undefined : ecRuntimePlace(node);
  if (place === undefined) return detail;
  const tables = withECRuntimeReview(
    detail.tables,
    place,
    states.get(pathKey(place.part)),
    currentLanguage()
  );
  return tables === detail.tables ? detail : { ...detail, tables };
}

/** The node of the tree at `key`, where the tree has read that far. */
function findNode(roots: readonly WireNode[], key: string): WireNode | undefined {
  let nodes = roots;
  let found: WireNode | undefined;
  for (const index of pathOf(key)) {
    found = nodes[index];
    if (found === undefined) return undefined;
    nodes = found.children;
  }
  return found;
}

/**
 * What a parked session hands back: the node the user was looking at, and the
 * rows that were open above it. The tree itself is the pane's, not the
 * session's — parking costs it nothing and coming back finds it as it was left.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIParkedState
 * @upstream-differs it keeps the open rows too: upstream's open rows live on the
 * pane (`PaneUEFIState.openUEFIRows`) and outlive the session, and this port
 * materializes a branch only when a row is opened, so the rows the reader had
 * open are the list's own state and travel with it
 */
interface Parked {
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIParkedState.focus */
  readonly focus: string | undefined;
  /**
   * The ME row the reader was looking at, as its key under the region's row.
   * Kept apart from `focus` because the two resolve against different trees,
   * and only one is the focus at a time.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIParkedState.meFocus
   */
  readonly meFocus: string | undefined;
  readonly open: ReadonlySet<string>;
}

/**
 * The state handed back by a previous session of this tool, as this tool keeps
 * it — or nothing, when there is none of that shape.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.restore
 */
function restoredParked(state: ToolSessionState | undefined): Parked | undefined {
  const held = state as Partial<Parked> | undefined;
  if (held === undefined) return undefined;
  if (held.focus !== undefined && typeof held.focus !== "string") return undefined;
  if (held.meFocus !== undefined && typeof held.meFocus !== "string") return undefined;
  if (!(held.open instanceof Set)) return undefined;
  return { focus: held.focus, meFocus: held.meFocus, open: held.open };
}

/**
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIParkedState
 * @upstream-differs its open rows go as a list, a set having no JSON of its own
 */
function encodedParked(state: ToolSessionState): string | undefined {
  const parked = restoredParked(state);
  return parked === undefined ? undefined : JSON.stringify({ ...parked, open: [...parked.open] });
}

/** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule.restoredState */
function decodedParked(data: string): ToolSessionState | undefined {
  try {
    const held = JSON.parse(data) as { open?: unknown };
    if (!Array.isArray(held.open) || !held.open.every((key) => typeof key === "string"))
      return undefined;
    return restoredParked({ ...held, open: new Set(held.open) });
  } catch {
    return undefined;
  }
}

/**
 * The ME sub-tree's rows, under the region's own.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineView
 */
function meRowsOf(
  nodes: readonly MEANode[],
  open: ReadonlySet<string>,
  depth: number,
  rows: Row[]
): void {
  for (const node of nodes) {
    const key = meKey(node.path);
    rows.push({ node: undefined, me: node, depth, key });
    if (open.has(key) && node.children.length > 0) meRowsOf(node.children, open, depth + 1, rows);
  }
}

/**
 * The rows the outline draws, in order: the listed nodes of the tree, the ME
 * sub-tree under an opened ME region, and the "Loading…" row of a branch slow
 * enough to have earned one.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.show
 */
export function rowsOf(
  nodes: readonly WireNode[],
  open: ReadonlySet<string>,
  loading: ReadonlySet<string>,
  showsEmptyPadding: boolean,
  meRoots: readonly MEANode[],
  depth: number,
  rows: Row[] = [],
  superseded: { readonly shows: boolean; readonly parent?: WireNode | undefined } = {
    shows: true,
  }
): Row[] {
  // The copies a store's later entries replaced are left out unless asked for, each
  // by the row of the copy that stands for its variable.
  const hiding =
    superseded.shows || superseded.parent?.hiddenCopies === undefined
      ? undefined
      : new Set(
          superseded.parent.hiddenCopies.flatMap(([hidden]) => {
            const node = nodes[hidden];
            return node === undefined ? [] : [pathKey(node.id)];
          })
        );
  for (const node of listed(nodes, showsEmptyPadding, hiding)) {
    const key = pathKey(node.id);
    rows.push({ node, depth, key });
    if (!open.has(key)) continue;
    // The ME region node opens onto the presented ME sub-tree, not onto
    // children of its own: the UEFI tree does not read past the descriptor's
    // word for what the region is.
    if (isMeRegion(node) && meRoots.length > 0) {
      meRowsOf(meRoots, open, depth + 1, rows);
      continue;
    }
    if (node.children.length > 0)
      rowsOf(node.children, open, loading, showsEmptyPadding, meRoots, depth + 1, rows, {
        shows: superseded.shows,
        parent: node,
      });
    else if (loading.has(key))
      rows.push({ node: undefined, depth: depth + 1, key: `${key}#loading` });
  }
  return rows;
}

/**
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.loadView
 * @upstream-differs a React component: its render and effects are the session and its view controller
 */
function UefiStructureView({ context }: { readonly context: ToolContext }) {
  const state = useStore(firmwareStore).panes[context.pane];
  const catalogue = useStore(catalogueStore);
  // The split this panel's details fold out of; the card open over another panel leaves it be.
  const detailSplit = useRef<HTMLDivElement>(null);
  const detailLarge = useLargeDetailOf(detailSplit);
  // The card flying back into the details: they stay unfolded under it until it lands.
  const detailReturning = useLargeDetailReturningTo(detailSplit);
  const park = restoredParked(context.restored);
  const [open, setOpen] = useState<ReadonlySet<string>>(park?.open ?? new Set());
  /** Branches slow enough to have earned a "Loading…" row. */
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  /** Branches the reader asked to open whose children have not arrived. */
  const wanted = useRef(new Set<string>());
  const [selected, setSelected] = useState<string | undefined>(park?.focus);
  /**
   * The ME half of the selection, kept apart from the UEFI half so at most one
   * is in play: picking a node of the tree drops whatever ME row was in focus,
   * and picking an ME row does the reverse.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.meFocus
   */
  const [meFocus, setMeFocus] = useState<string | undefined>(park?.meFocus);
  /**
   * This panel's own search: a pane's starts from what the last one left, a part's starts shut.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.searchState
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchBar.swift#UEFISearchBar.state
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.init
   * @upstream-differs the pane says whether the panel is a part's, where upstream is told `isInPart`
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolHost.swift#ToolHost.isPart
   * @upstream-differs the web has no host object: whether the pane is a slot answers it
   */
  const [search] = useState(() =>
    isSlot(context.pane) ? searchStateForWindow() : searchStateForPart()
  );
  const searchState = useStore(search);
  // The element is there only while the tree is: registered as it mounts, each time it does.
  const [searchScope] = useState(() => searchScopeRef(search));
  /**
   * The tree search the usage statistics last counted in this panel: stepping through the
   * matches of one query is one search (`countsAsNewSearch`).
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.lastCountedNodeSearch
   */
  const lastCountedNodeSearch = useRef<UEFITreeQuery | undefined>(undefined);
  const openRef = useRef(open);
  openRef.current = open;
  /** The search's own hooks into what the reader does, filled in once the search is made. */
  const searchCtl = useRef<{
    forget(key: string): void;
    readerChose(): void;
    reset(forFile: boolean): void;
  }>({ forget: () => undefined, readerChose: () => undefined, reset: () => undefined });
  const [scrollTarget, setScrollTarget] = useState<string | undefined>(undefined);
  const [enlarging, setEnlarging] = useState<string | undefined>(undefined);
  /** A row to bring into view with what it holds, once its branch is there. */
  const [showStretchOf, setShowStretchOf] = useState<string | undefined>(undefined);
  /**
   * The reveal reached empty padding the tree hides: the way to it, while the reader is asked
   * whether to show it.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.askToShowEmptyPadding
   */
  const [paddingQuestion, setPaddingQuestion] = useState<
    { readonly path: readonly number[]; readonly crossedHalves: boolean } | undefined
  >(undefined);
  /** Moves on each time the reader or the search chooses a node, so a slower reveal can tell. */
  const selectionEpoch = useRef(0);
  const openWithRoomRef = useRef<(key: string, immediately: boolean) => void>(() => undefined);
  const [finding, setFinding] = useState(false);
  const [treeShare, setTreeShare] = useState(storedTreeShare);
  const { widths, resize, reset: resetWidths } = useColumnWidths(UEFI_COLUMNS());
  /**
   * Whether the tree lists empty padding.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showsEmptyPadding
   */
  const [showsEmptyPadding, setShowsEmptyPadding] = useState(storedShowsEmptyPadding);
  /**
   * Whether the tree lists the copies of variables later entries replaced. Off unless
   * asked for: on a board that writes a variable every boot they are nine rows in
   * ten, and each one's history is in the detail of the copy that stands.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showsSupersededEntries
   */
  const [showsSuperseded, setShowsSuperseded] = useState(storedShowsSuperseded);
  /**
   * Whether the tree paints its rows — the legend's Show Markings switch, which
   * is remembered beside the legend's own state.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.legend
   */
  const [showsMarkings, setShowsMarkings] = useShowsMarkings(UEFI_PANEL);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The details folding away with the keyboard in them hand it to the table.
  useFocusLeavesFold(detailSplit, () => scrollRef.current?.focus());
  const observerRef = useRef<ResizeObserver | null>(null);

  // The pane's image, parsed when the panel first asks for it. The zones go
  // when the panel does: a gutter still marking a tool nobody has open is a
  // promise about bytes nothing is watching.
  useEffect(() => {
    void ensurePaneFirmware(context.pane);
    return () => clearZones(context.pane);
  }, [context.pane]);

  // The GUID names are fetched when the panel opens, as upstream does: behind
  // the tree rather than in front of it, which shows the GUIDs until they land,
  // and with the wait said in the line below.
  useEffect(() => {
    loadGuidCatalogue();
  }, []);

  /**
   * What this session would hand back if it ended now: the node in focus and
   * the rows that were open. Coming back re-materializes the branches on the
   * way — the effect above the render asks for any open row's children that
   * have not arrived — so a tree put away open comes back open.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.parkedState
   * @upstream-differs the open rows travel with the state, where upstream keeps them on the pane
   */
  useParkedToolState(context.pane, () => ({ focus: selected, meFocus, open }));

  /**
   * The tree's viewport height, watched through a callback ref.
   *
   * Not an effect on mount: while the image is being read the tree is not in
   * the document at all, so an effect that ran then observed nothing, the
   * height stayed zero for good, and the list drew its overscan and no more —
   * eight rows, whatever was opened below them.
   */
  const treeRef = useCallback((element: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    scrollRef.current = element;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setHeight(entry.contentRect.height);
    });
    observer.observe(element);
    observerRef.current = observer;
  }, []);

  const roots = state?.roots;
  const status = state?.status;

  // A branch that has just appeared has checksums nobody has read yet.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.treeChanged
  useEffect(() => {
    if (status === "ready" && roots !== undefined) verifyFirmwareChecksums(context.pane);
  }, [status, roots, context.pane]);

  // The stored code analyses, where the app reads any — the desktop shell's client; in a browser
  // none, and nothing below is asked. Whether the readiness circle is drawn is read as each row
  // is; following it here draws the rows again when it moves.
  const codeAnalyses = useCodeAnalyses();
  const showsCodeReadiness = useShowsCodeReadiness();
  const codeIndex = codeAnalyses.index;

  // The branches the analyses name for this file, opened for every tree — a file opened, an edit
  // that read the image again — and every index: a module inside a compressed volume is not in the
  // tree until its containers are read, and the badge does not wait for the reader to open them.
  // The hash still decides whether an analysis applies.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
  useEffect(() => {
    if (!codeAnalyses.available || status !== "ready" || roots === undefined) return;
    if (codeIndex.isEmpty) return;
    const document = paneState(context.pane)?.file.name;
    reachCodeSources(context.pane, UEFICodeScan.sourceNodeIDs(codeIndex, document));
  }, [codeAnalyses.available, codeIndex, status, roots, context.pane]);

  // Every branch that appears, every edit and every change to the analyses: the candidates not
  // yet examined are hashed, in the worker, against the modules the index holds.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.treeChanged
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
  useEffect(() => {
    if (!codeAnalyses.available || status !== "ready" || roots === undefined) return;
    // Once each, in one order, so the same modules are named the same way however they are
    // listed: another order would start the scan over for nothing.
    const modules = new Map<string, number>();
    for (const manifest of codeIndex.manifests) {
      modules.set(manifest.module.sha256.hex, manifest.module.size);
    }
    scanFirmwareCode(
      context.pane,
      [...modules].sort(([left], [right]) => (left < right ? -1 : 1))
    );
  }, [codeAnalyses.available, codeIndex, status, roots, context.pane]);

  /**
   * What the tree shows of the analysed images: each one's review, origin and description, by
   * the image's id text, and for every module file what it wears (`moduleFileMarks`).
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeReadiness
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeOrigins
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeDescribed
   */
  const codeModules = state?.codeModules;
  const codeView = useMemo(() => {
    const manifests = new Map<string, AnalysisManifest>();
    const readiness = new Map<string, CodeReadiness>();
    const origins = new Map<string, ModuleOrigin>();
    const described = new Set<string>();
    if (codeAnalyses.available && codeModules !== undefined) {
      for (const [node, digest] of codeModules) {
        const manifest = codeIndex.newest(digest);
        if (manifest === undefined) continue;
        manifests.set(node, manifest);
        readiness.set(node, codeReadinessOf(AnalysisManifest.reviewProgress(manifest)));
        if (manifest.reading?.origin !== undefined) origins.set(node, manifest.reading.origin);
        if (manifest.reading?.description !== undefined) described.add(node);
      }
    }
    return {
      manifests,
      readiness,
      files: moduleFileMarks(readiness, origins, described, roots ?? []),
    };
  }, [codeAnalyses.available, codeModules, codeIndex, roots]);

  /**
   * The run-time data parts decoded so far through their image's review, by the part's id text.
   * Dropped with the tree, when the store changes and when the scan has found the analyses again:
   * a review read before the scan found it, or an older one, is read again.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeStates
   * @upstream-differs nothing is read where the app reads no analyses — a browser — so the tables
   * there are the built-in parser's alone, with no word of a review the edition cannot have
   */
  const ecRuntimeEpoch = useMemo(() => ({ codeView }), [codeView]);
  const [ecRuntimeStates, setECRuntimeStates] = useState<{
    readonly epoch: object;
    readonly states: ReadonlyMap<string, ECRuntimeState>;
  }>(() => ({ epoch: ecRuntimeEpoch, states: new Map() }));
  const ecRuntimeShown =
    ecRuntimeStates.epoch === ecRuntimeEpoch ? ecRuntimeStates.states : NO_RUNTIME_STATES;
  const ecRuntimeDecoding = useRef<{ epoch: object; parts: Set<string> }>({
    epoch: ecRuntimeEpoch,
    parts: new Set(),
  });

  // The run-time data part, or an area of it, in focus: the review of the image it is part of is
  // read, the run-time data decoded with it, and the node shown again — once per part.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decodeECRuntime
  // @upstream-differs the chip read's bytes come from the worker, and the review over the tools'
  // seam
  useEffect(() => {
    if (!codeAnalyses.available || roots === undefined || selected === undefined) return;
    const node = findNode(roots, selected);
    const place = node === undefined ? undefined : ecRuntimePlace(node);
    if (place === undefined) return;
    const partKey = pathKey(place.part);
    if (ecRuntimeShown.has(partKey)) return;
    const decoding = ecRuntimeDecoding.current;
    if (decoding.epoch !== ecRuntimeEpoch) {
      decoding.epoch = ecRuntimeEpoch;
      decoding.parts = new Set();
    }
    if (decoding.parts.has(partKey)) return;
    const part = findNode(roots, partKey);
    const image = findNode(roots, pathKey(place.image));
    if (part === undefined || image === undefined) return;
    decoding.parts.add(partKey);
    const epoch = ecRuntimeEpoch;
    const manifest = codeView.manifests.get(pathKey(place.image));
    const object = codeAnalyses.object;
    void (async () => {
      // The image starts the chip read: an area's address is from its start.
      const bytes = await readSpaceBytes(context.pane, part.space, [image.body[0], part.body[1]]);
      const state =
        bytes === undefined ? undefined : await decodeECRuntime(manifest, bytes, object);
      if (decoding.epoch !== epoch) return;
      decoding.parts.delete(partKey);
      if (state === undefined) return;
      setECRuntimeStates((current) => ({
        epoch,
        states: new Map(current.epoch === epoch ? current.states : []).set(partKey, state),
      }));
    })();
  }, [codeAnalyses, roots, selected, ecRuntimeShown, ecRuntimeEpoch, codeView, context.pane]);

  // A part taken out of another file's tree opens with its first level open: that is what
  // the reader opened it to see. Once, and only where nothing was open already.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.bind
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openTopLevelRows
  useEffect(() => {
    if (status !== "ready" || roots === undefined) return;
    if (!takeOpensTopLevelRows(context.pane)) return;
    setOpen((current) =>
      current.size > 0 ? current : new Set(roots.map((root) => pathKey(root.id)))
    );
  }, [status, roots, context.pane]);

  // The file in the pane was replaced: the node in focus, the rows open and the scroll
  // belonged to the tree of the file that was there, and the zones outline bytes of it.
  // Left standing they pointed into a tree that no longer has those rows — a list
  // scrolled past its end, a detail for nothing, an outline over the wrong bytes.
  //
  // @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
  const reloads = state?.reloads ?? 0;
  const seenReloads = useRef(reloads);
  useEffect(() => {
    if (seenReloads.current === reloads) return;
    seenReloads.current = reloads;
    setSelected(undefined);
    setMeFocus(undefined);
    setOpen(new Set());
    setScrollTarget(undefined);
    setScrollTop(0);
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
    clearZones(context.pane);
    // A fold the last file's reader opened belongs to that file.
    forgetTableFolds();
    // What the search opened was in the last file's tree.
    searchCtl.current.reset(true);
  }, [reloads, context.pane]);

  /**
   * The Top Swap copy of the boot block, found by the worker with the protected
   * ranges: the rows of the copy say so in their name and open the Top Swap page.
   *
   * @upstream-differs upstream reads it from the image it holds; the panel holds
   * the ranges' answer
   */
  const topSwapCopy = useMemo<TopSwapCopy | undefined>(
    () => topSwapCopyOf(state?.protectedRanges),
    [state?.protectedRanges]
  );

  // Where the image keeps the board's identity: the button appears when it is found, and
  // an edit that may have made or unmade a store drops the list. Asked before the protected
  // ranges, which the same helper reads after it: the search takes a fraction of a second, the
  // hashing seconds, and a button that waits for them is a button the reader takes for absent.
  // @upstream-differs upstream asks when the tree is shown; the worker is asked once here
  const dmiStores = state?.dmiStores ?? [];
  const dmiSearched = state?.dmiStores !== undefined;
  useEffect(() => {
    if (status === "ready" && !dmiSearched) askFirmwareDmiStores(context.pane);
  }, [status, dmiSearched, context.pane]);

  // The protected ranges, once the tree is there to read them over: the reading
  // opens every volume's files and hashes megabytes, so a panel nobody has
  // opened pays for none of it.
  useEffect(() => {
    if (status === "ready") askFirmwareProtectedRanges(context.pane);
  }, [status, context.pane]);

  // What Dell's Setup forms call the DVAR variables, once a DVAR store has turned up:
  // the worker decodes the compressed volumes for it, so an image with no such store
  // pays nothing, and the names arrive a few seconds after the store does.
  // @upstream-differs upstream asks when the tree is shown; a store is only known to
  // be there once the row that holds it has been opened
  const hasDvarStore = useMemo(() => {
    const has = (nodes: readonly WireNode[]): boolean =>
      nodes.some((one) => one.kind === "dvarStore" || has(one.children));
    return has(roots ?? []);
  }, [roots]);
  useEffect(() => {
    if (status === "ready" && hasDvarStore) askFirmwareDvarSettings(context.pane);
  }, [status, hasDvarStore, context.pane]);
  // The detail on screen is asked again when the drivers that read Lenovo's entries have
  // been found: it says which, which it could not before.
  const lenovoReaders = state?.lenovoDMIReaders;
  useEffect(() => {
    const key = selectedRow.current;
    if (lenovoReaders === undefined || key === undefined) return;
    askFirmwareDetail(context.pane, key.split(".").map(Number));
  }, [lenovoReaders, context.pane]);
  // The detail on screen is asked again when the forms land: it says what Setup says
  // about the variable, which it could not before.
  const settings = state?.dvarSettings;
  const selectedRow = useRef(selected);
  selectedRow.current = selected;
  useEffect(() => {
    const key = selectedRow.current;
    if (settings === undefined || key === undefined) return;
    askFirmwareDetail(context.pane, key.split(".").map(Number));
  }, [settings, context.pane]);
  // An edit in the pane moves the tree, and the worker drops the detail it answered with it: the
  // row still selected is asked again, and the details it had stay up until the answer comes, as
  // they do over a refresh upstream — not folded away and opened again a round trip later.
  //
  // @upstream-differs upstream's show draws the detail with the tree it presents; here the worker
  // answers the detail apart from the tree, and after it
  const detailDropped = status === "ready" && state?.detail === undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a second edit before the answer moves the tree again, and the row is asked about the tree as it now stands
  useEffect(() => {
    const key = selectedRow.current;
    if (!detailDropped || key === undefined) return;
    askFirmwareDetail(context.pane, key.split(".").map(Number));
  }, [detailDropped, roots, context.pane]);
  const heldDetail = useRef(state?.detail);
  if (state?.detail !== undefined) heldDetail.current = state.detail;
  else if (status !== "ready") heldDetail.current = undefined;
  useEffect(() => {
    if (roots === undefined || status !== "ready") return;
    // A branch the reader asked for has arrived: the row opens now, once, with
    // what is in it.
    const arrived: string[] = [];
    for (const key of wanted.current) {
      const node = firmwareNodeAt(roots, pathOf(key));
      if (node === undefined || !node.isExpandable) arrived.push(key);
    }
    if (arrived.length > 0) {
      for (const key of arrived) wanted.current.delete(key);
      // A branch that earned a "Loading…" row is open already and grows in place; one
      // that came at once opens as any row does, making room for its rows first.
      for (const key of arrived) openWithRoomRef.current(key, false);
      setLoading((current) => new Set([...current].filter((key) => !arrived.includes(key))));
    }
    // A row left open over a branch that is not read any more — the image was
    // read again after a fix, or an edit in the pane took that branch's
    // children away — is read again, so coming back to the tree does not find
    // it shut. The children come from the worker's reader as it now stands.
    //
    // @upstream-differs upstream's LazyUEFITree.invalidate collapses the branch
    // an edit touched and its own test expects the row to be shut; here the row
    // the user has open stays open and is filled in again. Same re-read, and
    // the tree does not jump shut under the pointer that asked for it.
    for (const key of open) {
      const node = firmwareNodeAt(roots, pathOf(key));
      if (node?.isExpandable === true) expandFirmwareNode(context.pane, node.id);
    }
  }, [roots, status, open, context.pane]);

  /**
   * The ME region's sub-tree, read once per pane and shared with the ME
   * Analyzer. Nothing is read until a reader opens the region's row.
   */
  const me = useMeSubtree(context.pane, status === "ready", roots);
  const meRoots = me.roots;
  const meIsReading = me.isReading;
  const closeMe = me.close;

  /**
   * The region's row the reader opened, while the analysis behind it runs. The
   * row is held shut in the meantime — it has nothing to open onto — the way a
   * UEFI branch not read yet is.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.meOpening
   */
  const [meOpening, setMeOpening] = useState<string | undefined>(undefined);
  /**
   * The caret an open was made for, when the open was a reveal: the rows that
   * could place that byte do not exist until the analysis lands, so the offset
   * waits here and the row that owns it is settled on when they do.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openMERegion
   */
  const settleOn = useRef<number | undefined>(undefined);
  /** Whether the region has already been opened for a restored ME focus. */
  const openedForParkedFocus = useRef(false);
  /** The region is being opened to bring a session back, which chose nothing in it. */
  const quietMeOpen = useRef(false);

  const presented = useMemo(() => present(roots ?? []), [roots]);
  const rows = useMemo(
    () =>
      rowsOf(presented.rows, open, loading, showsEmptyPadding, meRoots, 0, [], {
        shows: showsSuperseded,
      }),
    [presented, open, loading, showsEmptyPadding, showsSuperseded, meRoots]
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  /** The list the rows are laid out in, whose changes the motion plays. */
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const motion = useTreeMotion(rows, rowKeyOf, spacerRef, ROW_HEIGHT, scrollRef);
  /**
   * Room made before a row opens: the scroll and the room the list keeps while it runs.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.makeRoom
   */
  const room = useRoomBeforeOpening(scrollRef);
  /**
   * Opens a row. One whose rows would not be in view is held shut while the table scrolls,
   * smoothly, to where they will be, and opens once the table stands still: a scroll made
   * while the rows slid in would show them over a moving table. An Alt-click, and a row
   * whose rows are in view already, open at once.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.opensAfterMakingRoom
   */
  openWithRoomRef.current = (key: string, immediately: boolean) => {
    const open = () => {
      setOpen((current) => new Set([...current, key]));
      setShowStretchOf(key);
    };
    const element = scrollRef.current;
    const index = rowsRef.current.findIndex((row) => row.key === key);
    const node = firmwareNodeAt(roots ?? [], pathOf(key));
    if (immediately) motion.skipNext();
    if (immediately || element === null || index < 0 || node === undefined) {
      room.openWithRoom({ target: undefined, room: 0, open, immediately });
      return;
    }
    const count = listed(node.children, showsEmptyPadding).length;
    const target = scrollToShowStretch({
      scrollTop: element.scrollTop,
      clientHeight: element.clientHeight,
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      row: index,
      last: index + count,
    });
    room.openWithRoom({
      target: count === 0 ? undefined : target,
      room: count * ROW_HEIGHT,
      open,
    });
  };

  const maxDepth = useMemo(
    () => rows.reduce((deepest, row) => Math.max(deepest, row.depth), 0),
    [rows]
  );

  /**
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineViewItemDidExpand
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineViewItemDidCollapse
   */
  /**
   * Opens the ME region's row onto its sub-tree: the reading is started and the row held shut
   * until it lands — and an open already in flight is not asked for a second time, which would be
   * a second full read of the region.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openMERegion
   */
  const openMeRegion = useCallback(
    (key: string) => {
      if (meOpening !== undefined) return;
      setMeOpening(key);
      wanted.current.add(key);
      me.open();
      window.setTimeout(() => {
        if (!wanted.current.has(key)) return;
        setLoading((current) => new Set([...current, key]));
        setOpen((current) => new Set([...current, key]));
      }, LOADING_ROW_DELAY);
    },
    [me, meOpening]
  );

  const toggle = useCallback(
    (node: WireNode, immediately = false) => {
      const key = pathKey(node.id);
      // A row the reader opens or shuts is theirs from now on.
      searchCtl.current.forget(key);
      if (open.has(key)) {
        wanted.current.delete(key);
        setOpen((current) => new Set([...current].filter((one) => one !== key)));
        setLoading((current) => new Set([...current].filter((one) => one !== key)));
        return;
      }
      // The ME region is not expandable in the UEFI tree and opens all the same:
      // onto the ME sub-tree, which is an analysis rather than a branch. Until
      // that analysis is in hand there is nothing to open onto, so the first ask
      // starts it and holds the row shut — and an open already in flight is not
      // asked for a second time, which would be a second full read of the
      // region.
      //
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineView
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openMERegion
      if (isMeRegion(node) && meRoots.length === 0) {
        openMeRegion(key);
        return;
      }
      if (node.children.length > 0 || !node.isExpandable || isMeRegion(node)) {
        openWithRoomRef.current(key, immediately);
        return;
      }
      // A branch not read yet stays shut while it is read, and opens when it
      // arrives. Only a slow one puts a "Loading…" row up in the meantime.
      wanted.current.add(key);
      setShowStretchOf(key);
      expandFirmwareNode(context.pane, node.id);
      window.setTimeout(() => {
        if (!wanted.current.has(key)) return;
        setLoading((current) => new Set([...current, key]));
        setOpen((current) => new Set([...current, key]));
      }, LOADING_ROW_DELAY);
    },
    [open, context.pane, meRoots, openMeRegion]
  );

  /**
   * A double-click on an ME row opens it in a fragment panel, as the ME Analyzer
   * does (`meaPartOpen`): a copy of its bytes, or an MFS or EFS file gathered
   * from its chunks. The ME region is the file's own bytes, so it opens as an
   * image like any other part of the file. A row without bytes opens nothing.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openME
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenME
   */
  // help: panel.uefi.open-me
  const openMe = useCallback(
    (node: MEANode): boolean => {
      const part = meaPartOpen(node);
      if (part === undefined) return false;
      context.openPart(part.name, part.source, part.codec, { kind: "image" });
      return true;
    },
    [context]
  );

  /**
   * The reader picked a row of the ME sub-tree. The ME focus and the UEFI focus
   * are kept apart, so picking one drops the other. A row that stands for bytes
   * reveals them the way a UEFI node's does; a row that is only a summary of its
   * children has nothing to reveal and says nothing in the dump.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.selectME
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onSelectME
   */
  const chooseMe = useCallback(
    (node: MEANode) => {
      selectionEpoch.current += 1;
      setMeFocus(meKey(node.path));
      setSelected(undefined);
      publishZones(context.pane, meaZones(node));
      // Looking at the Checksums row is what asks for the digests: three passes
      // over the whole region, which a parse leaves out.
      me.rowPicked(node);
    },
    [context, me]
  );

  /** A row of the ME sub-tree opens and shuts like any other. */
  const toggleMe = useCallback((node: MEANode) => {
    const key = meKey(node.path);
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // The analysis has landed — or failed. A row that never earned a "Loading…"
  // row simply opens now; a row that did has its placeholder replaced by the
  // sub-tree, or shut again when nothing came of the reading. An open always
  // settles somewhere: on the row the reveal asked about, else on the row the
  // session was parked with, else on the first root.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.meRegionLoading
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openMERegion
  useEffect(() => {
    if (meOpening === undefined || meIsReading) return;
    const landed = meRoots.length > 0;
    setMeOpening(undefined);
    wanted.current.delete(meOpening);
    setLoading((current) => new Set([...current].filter((one) => one !== meOpening)));
    setOpen((current) => {
      const next = new Set(current);
      if (landed) next.add(meOpening);
      else next.delete(meOpening);
      return next;
    });
    const caret = settleOn.current;
    settleOn.current = undefined;
    const quiet = quietMeOpen.current;
    quietMeOpen.current = false;
    if (!landed) return;
    const covering = caret === undefined ? undefined : mePathCovering(meRoots, caret);
    // A session brought back with the region open and nothing chosen in it keeps its choice.
    if (quiet && covering === undefined && meFocus === undefined) return;
    const settled =
      covering ??
      (meFocus !== undefined && meNodeAt(meRoots, meFocus) !== undefined
        ? mePathOf(meFocus)
        : meRoots[0]?.path);
    if (settled === undefined) return;
    const node = meaNodeAt(meRoots, settled);
    if (node === undefined) return;
    // Every ancestor of it open, so the row the open settled on is in the list.
    setOpen((current) => {
      const next = new Set(current);
      for (let length = 1; length < settled.length; length++) {
        next.add(meKey(settled.slice(0, length)));
      }
      return next;
    });
    chooseMe(node);
    setScrollTarget(meKey(settled));
  }, [meOpening, meIsReading, meRoots, meFocus, chooseMe]);

  // A session parked on an ME row, or with the ME region open, comes back to it: the sub-tree is
  // not there until the region is read, so the region is opened for it. Opened, not toggled: the
  // region's row is among the rows the session kept open, and a toggle of a row already open
  // shuts it — which is what left the region shut and nothing chosen after a restore.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.bind
  useEffect(() => {
    if (openedForParkedFocus.current) return;
    if (meRoots.length > 0 || meOpening !== undefined) return;
    if (status !== "ready" || roots === undefined) return;
    const regionPath = meRegionPath(roots);
    if (regionPath === undefined) return;
    const key = pathKey(regionPath);
    if (meFocus === undefined && !openRef.current.has(key)) return;
    // Once: a reading that came back with nothing would otherwise be asked for
    // again on the render that ended it, and again after that.
    openedForParkedFocus.current = true;
    // Coming back to an open region with nothing in it chosen chooses nothing in it: the session's
    // own choice, a node of the tree or none, stands.
    quietMeOpen.current = meFocus === undefined;
    openMeRegion(key);
  }, [meFocus, meRoots, meOpening, status, roots, openMeRegion]);

  // The file in the pane was replaced by one with no ME region: there is no row
  // to graft a sub-tree under any more, so what the last file left goes with it
  // — the reading, and the focus that named one of its rows. Kept, that focus
  // would hold a detail on screen for a row the outline does not list.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.contentChanged
  useEffect(() => {
    if (status !== "ready" || roots === undefined) return;
    if (meRegionPath(roots) !== undefined) return;
    openedForParkedFocus.current = false;
    setMeFocus(undefined);
    closeMe();
  }, [status, roots, closeMe]);

  /**
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onSelect
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineViewSelectionDidChange
   */
  const choose = useCallback(
    (node: WireNode, from: readonly WireNode[] | undefined = roots) => {
      const key = pathKey(node.id);
      selectionEpoch.current += 1;
      setSelected(key);
      // A UEFI node and an ME row are two halves of one selection: picking a
      // node of the tree drops whatever ME row was in focus.
      setMeFocus(undefined);
      askFirmwareDetail(context.pane, node.id);
      // The node and its body, the body in focus — upstream's two zones, drawn
      // over the dump and in the minimap's gutter. Never the children: a store's
      // two hundred variables outlined at once is a dump nobody can read.
      const zones = uefiZones(node, from);
      // Publishing is all a click does: the shell brings the newly focused zone on
      // screen by itself, and neither the caret nor the selection moves — picking a
      // row is looking, not going.
      publishZones(context.pane, zones);
    },
    [context, roots]
  );

  /**
   * The name a row shows for a node: the one the search matches against too, so a node
   * is found by the word it is read as.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.name
   */
  const shownName = (node: WireNode, from: readonly WireNode[]): string =>
    wireNodeName(node, from, catalogue.catalogue, {
      topSwapCopy,
      dvarSettings: state?.dvarSettings,
    });

  /**
   * The tree's search: the walk over the rows, the branches it reads on the way, and what it
   * opened and owes a closing.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.search
   */
  const meRegionKey = useMemo(() => {
    const path = meRegionPath(roots ?? []);
    return path === undefined ? undefined : pathKey(path);
  }, [roots]);
  const nameRef = useRef(shownName);
  nameRef.current = shownName;
  const treeSearch = useTreeSearch({
    pane: context.pane,
    query: searchState.query,
    showsEmptyPadding,
    showsSuperseded,
    nameOf: (node, from) => nameRef.current(node, from),
    selected:
      presented.title !== undefined && selected === pathKey(presented.title.id)
        ? undefined
        : selected,
    meRegionKey: meFocus === undefined ? undefined : meRegionKey,
    setOpen,
    isOpen: (key) => openRef.current.has(key),
    landOn: (node, from) => {
      // A search match is the reader's choice: a step for the history.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onWillChoose
      context.noteNavigationStep();
      choose(node, from);
      setShowStretchOf(pathKey(node.id));
    },
  });

  searchCtl.current = treeSearch;

  // The bar shut: the search is over, and what it opened is the reader's from here.
  const { reset: resetSearch } = treeSearch;
  useEffect(() => {
    if (!searchState.isOpen) resetSearch(false);
  }, [searchState.isOpen, resetSearch]);

  /**
   * A click on a row of a detail table that names bytes which are not one node — a
   * region an Insyde map names: outlined in the dump beside the focused node's own
   * zones, and the host brings the newly focused zone on screen. The tree and the
   * detail stay where they are; the next selection publishes over it.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOutlineRange
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.outline
   */
  const outlineRange = useCallback(
    (start: number, end: number, name: string) => {
      const from = roots ?? [];
      const node = selected === undefined ? undefined : firmwareNodeAt(from, pathOf(selected));
      publishZones(context.pane, uefiZonesOutlining({ start, end }, name, uefiZones(node, from)));
    },
    [context.pane, roots, selected]
  );

  /**
   * A click on a row of a detail table that stands for a node: that node in focus,
   * its detail and its bytes in the dump — the way to a copy the tree leaves out.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableRow.follow
   */

  /**
   * What a node has decompressed, read out of the worker's own buffer: the
   * whole of what a compressed section opens to, or one node's bytes inside it.
   *
   * A section still closed decodes on the way out, which is why both commands
   * are offered before a row is opened — the row already says it is compressed.
   * Nothing comes back where the stream does not decode, and the command says
   * so rather than handing over an empty file.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.withDecompressedBytes
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decompressedBytes
   */
  const decompressedBytes = useCallback(
    async (taken: DecompressedBody): Promise<Uint8Array | undefined> => {
      const bytes = await readSpaceBytes(context.pane, taken.space, undefined);
      if (bytes === undefined || bytes.length === 0) {
        context.report(L("The section does not decompress."));
        return undefined;
      }
      return bytes;
    },
    [context]
  );

  /**
   * The comparison with a vendor's update file, while its dialog is up: what was compared, and
   * the update the writes are taken from.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.updateSheet
   */
  const [comparing, setComparing] = useState<
    (ComparedUpdate & { readonly fileName: string }) | undefined
  >(undefined);

  /**
   * Compare with PFAT Update File…: asks for a vendor's update file, reads the BIOS region of
   * the dump as it is now — not the parse the panel shows: the user may have typed in it since
   * — and puts the answer up in a dialog, or says, as a problem, why there is none.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.compareWithUpdate
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onCompareWithUpdate
   * @upstream-differs no busy indicator: the comparison is a few megabytes read and held against one another, which is not a wait
   */
  const compareWithUpdate = useCallback(
    async (node: WireNode) => {
      if (!isBIOSRegion(node)) return;
      const refuse = (message: string) =>
        context.reportResult(L("Could not compare with the update file"), message, true);
      const asked = paneState(context.pane)?.document;
      // Any file: vendors name these after the BIOS version, not the kind.
      const file = await context.requestFile([]);
      if (file === undefined) return;
      const start = node.header[0];
      const end = Math.max(node.header[1], node.body[1], node.tail[1]);
      const read = await readForUpdate(context.pane, asked, start, end);
      if (typeof read === "string") {
        refuse(read);
        return;
      }
      const result = compareFile(file.bytes, read.dump, start);
      if (!result.ok) {
        refuse(updateProblemMessage(result.problem));
        return;
      }
      setComparing({
        comparison: result.comparison,
        update: result.update,
        fileName: file.name,
        over: read.over,
      });
      publishZones(context.pane, updateZones(result.comparison, undefined));
    },
    [context]
  );

  /**
   * The dump draws the parts as zones while the dialog is up, the selected one in focus and
   * its first difference brought into view.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showUpdatePart
   */
  const showUpdatePart = useCallback(
    (row: number | undefined) => {
      if (comparing === undefined) return;
      publishZones(context.pane, updateZones(comparing.comparison, row));
      const part = row === undefined ? undefined : comparing.comparison.rows[row];
      if (part === undefined) return;
      const shown = part.differences[0] ?? part.range;
      context.reveal(shown.start, shown.end, false);
    },
    [context, comparing]
  );

  /**
   * Closes the dialog; the panel's own zone, the node in focus, comes back as it was before it.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.closeUpdateSheet
   */
  const closeUpdate = useCallback(() => {
    setComparing(undefined);
    const from = roots ?? [];
    const node = selected === undefined ? undefined : firmwareNodeAt(from, pathOf(selected));
    publishZones(context.pane, uefiZones(node, from));
  }, [context.pane, roots, selected]);

  /**
   * Writes the ticked parts as one undo step, and says how much.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.writeFromUpdate
   * @upstream-differs the sentence names Undo, not ⌘Z, which a browser keeps for its own page
   */
  const writeFromUpdate = useCallback(
    async (chosen: ReadonlySet<number>) => {
      const open = comparing;
      closeUpdate();
      if (open === undefined) return;
      const written = await writeUpdate(context.pane, open, chosen);
      if (written === undefined) return;
      const { bytes, problem } = written;
      if (problem === undefined) {
        context.reportResult(
          L("Written from the update file"),
          `${L("%1$@ bytes written in %2$@ parts.", bytes, chosen.size)} ${L("The change can be undone.")}`,
          false
        );
      } else {
        context.reportResult(
          L("Could not write from the update file"),
          L("Could not write: %1$@", problem),
          true
        );
      }
    },
    [comparing, closeUpdate, context]
  );

  /**
   * Save Decompressed Body as…: what the section holds, written out as a file of its own.
   *
   * Upstream asks for a save panel and says how much it wrote; a page has no
   * panel to ask with, so the bytes go through the download flow the rest of
   * the application uses (D7) and the sentence is the same one.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.saveDecompressed
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onSaveDecompressed
   * @upstream-differs the browser's download flow in place of the save panel, so there is no cancelling to hear about
   */
  const saveDecompressed = useCallback(
    async (taken: DecompressedBody) => {
      const bytes = await decompressedBytes(taken);
      if (bytes === undefined) return;
      // `slice()` because a Blob wants bytes over a plain ArrayBuffer, which is
      // what the clipboard's own export does for the same reason.
      downloadBlob(
        new Blob([bytes.slice()], { type: "application/octet-stream" }),
        taken.suggestedName
      );
      context.report(L("Saved %1$@ bytes.", bytes.length));
    },
    [context, decompressedBytes]
  );

  /**
   * Open Decompressed Body: the same bytes the save writes, opened as a part of their own — its own offsets from zero, its own
   * search, its own tree — without saving anything first.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openDecompressedInNewTab
   */
  const openDecompressed = useCallback(
    (node: WireNode, taken: DecompressedBody, selecting?: readonly [number, number]) => {
      // What it links back to: the compressed section in the file that these
      // bytes came out of, which for a node inside a buffer is the section
      // holding it.
      const source = fileSourceOf(node, roots ?? []);
      if (source === undefined) {
        context.report(L("There is nothing decompressed to open here."));
        return;
      }
      // What a panel opened on these bytes should read them as: a compressed section's body
      // is a run of sections by the FFSv3 rules every buffer is read with; the BIOS image the
      // PSP inflates is a stretch of flash. Where they go back to: the whole buffer, a run of
      // sections (§6). The codec decompresses them for the panel and compresses them again
      // on the way back.
      context.openPart(
        taken.partName,
        source,
        new UEFIPartCodec({
          pane: context.pane,
          target: { space: taken.space },
          compression: compressionName(taken.space, roots ?? []),
        }),
        taken.layout,
        selecting
      );
    },
    [context, roots]
  );

  /**
   * Open Decompressed Variable: what a bzip2 variable of an Apple system-flags store unpacks to
   * — the text of its device overrides — as a part of its own, a copy linked to the variable's
   * bytes: it is read, not written back, because nothing here compresses it again.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openUnpackedInNewTab
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenUnpacked
   */
  const openUnpacked = useCallback(
    async (node: WireNode) => {
      const source = fileSourceOf(node, roots ?? []);
      if (!isBZip2Variable(node) || source === undefined) {
        context.report(L("There is nothing decompressed to open here."));
        return;
      }
      // help: panel.uefi.open-unpacked
      const raw = await readSpaceBytes(context.pane, node.space, node.body);
      const text = raw === undefined ? undefined : unpackedOverrides(raw);
      if (text === undefined || text.length === 0) {
        context.report(L("The variable does not decompress."));
        return;
      }
      context.openPart(
        partName(node, true, roots),
        source,
        new ReadOnlyPartCodec(
          text,
          LocalizedText.of("This cannot be put back"),
          LocalizedText.of(
            "This is the text the variable unpacks to, and nothing here packs it again."
          ),
          "bzip2"
        )
      );
    },
    [context, roots]
  );

  /**
   * The popover an EC image's (i) opened, and the (i) it hangs from — one at a time: the
   * next one replaces it.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecImagePopover
   */
  const [ecImageInfo, setECImageInfo] = useState<
    | {
        readonly title: string;
        readonly rows: readonly UEFIECFact[];
        readonly anchor: HTMLElement;
        /** **Open with Code**, when the store has the image's analysis. */
        readonly openCode: (() => void) | undefined;
      }
    | undefined
  >(undefined);
  const closeECImageInfo = useCallback(() => setECImageInfo(undefined), []);

  /**
   * The popover a module file's (i) opened: the module's name, its summary once the description is
   * read, and the (i) it hangs from — one at a time.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showModuleSummary
   */
  const [moduleSummary, setModuleSummary] = useState<
    | {
        readonly name: string;
        readonly summary: string | undefined;
        readonly anchor: HTMLElement;
        /** The module's code as it loads: what **Open with Code** opens, or why it cannot. */
        readonly code: ModuleSummaryCode;
      }
    | undefined
  >(undefined);
  const closeModuleSummary = useCallback(() => setModuleSummary(undefined), []);
  const moduleSummaryAsked = useRef(0);

  /**
   * Whether **Open with Code** is offered here: the app opens code and reads the analyses — the
   * desktop shell with a server connected; never a browser.
   */
  const opensCode = codeAnalyses.available && context.openCode !== undefined;

  /**
   * Whether `node` is an image the store has an analysis of, as the tree's badge says.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeAnalysisNodes
   */
  const hasCode = useCallback(
    (node: WireNode): boolean => opensCode && codeView.manifests.has(pathKey(node.id)),
    [opensCode, codeView]
  );

  /**
   * Everything the Code panel of image `node` opens with, read and checked — the bytes from the
   * worker, the analysis the badge was drawn from at its latest revision, its artifact.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.prepare
   */
  const prepareCode = useCallback(
    (node: WireNode): Promise<UEFICodeOpening> =>
      prepareCodeOpening({
        node,
        roots: roots ?? [],
        read: (space, range) => readSpaceBytes(context.pane, space, range),
        index: codeIndex,
        artifact: codeAnalyses.artifact,
        preferred: codeView.manifests.get(pathKey(node.id)),
        names: (guid) => catalogue.catalogue.nameOf(guid),
      }),
    [roots, context.pane, codeIndex, codeAnalyses, codeView, catalogue]
  );

  /**
   * Opens the Code panel on `opening`, already loaded: the read-only part and its code screen.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.present
   */
  const presentCode = useCallback(
    (opening: UEFICodeOpening, location?: CodeLocation) => {
      if (context.openCode === undefined) {
        context.report(L("The code panel is not available."));
        return;
      }
      context.openCode({
        partName: opening.partName,
        source: opening.source,
        manifest: opening.manifest,
        artifact: opening.artifact,
        codec: codeOpeningCodec(opening),
        dependencies: opening.dependencies,
        location,
      });
    },
    [context]
  );

  /**
   * **Open with Code**: the module's own bytes and its stored analysis in one fragment panel —
   * from the menu, the double click on an analysed image, and the EC image's (i). The codec is
   * read-only, so Update in Parent refuses the snapshot with its reason.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openCode
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.open
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenCode
   * @upstream-differs no busy line while the artifact is read
   */
  // help: panel.uefi.open-with-code
  const openCode = useCallback(
    async (node: WireNode, location?: CodeLocation) => {
      let opening: UEFICodeOpening;
      try {
        opening = await prepareCode(node);
      } catch (error) {
        context.report(
          error instanceof UEFICodeOpeningError
            ? failureText(error.failure).text
            : error instanceof Error
              ? error.message
              : String(error)
        );
        return;
      }
      presentCode(opening, location);
    },
    [prepareCode, presentCode, context]
  );

  /**
   * A link under a run-time data row's (i): the code of the EC image at the address the review
   * names.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.follow
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenCodeAt
   */
  const followDetailLink = useCallback(
    (target: unknown) => {
      if (!isUEFICodeTarget(target)) return;
      const image = findNode(roots ?? [], pathKey(target.image));
      if (image === undefined) return;
      void openCode(image, { address: new CodeAddress(target.address) });
    },
    [roots, openCode]
  );

  /**
   * A module file's (i): the summary of its analysed image's description, read from the store's
   * object — the spinner first, the words when they come — and the module's code loaded beside it,
   * so **Open with Code** opens what is loaded and reads nothing again.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showModuleSummary
   */
  // help: panel.uefi.module-summary
  const showModuleSummary = useCallback(
    async (node: WireNode, named: string, anchor: HTMLElement) => {
      const imageKey = codeView.files.get(pathKey(node.id))?.summaryImage;
      const manifest = imageKey === undefined ? undefined : codeView.manifests.get(imageKey);
      if (imageKey === undefined || manifest?.reading?.description === undefined) return;
      // The module's name as its analysis has it; the file's only where the analysis has none.
      const name = manifest.module.name === "" ? named : manifest.module.name;
      const asked = ++moduleSummaryAsked.current;
      const current = () => asked === moduleSummaryAsked.current && anchor.isConnected;
      // No Open with Code where the app opens none: the code is not loaded at all.
      const loading: ModuleSummaryCode = opensCode ? { kind: "loading" } : { kind: "none" };
      setModuleSummary({ name, summary: undefined, anchor, code: loading });
      if (opensCode) {
        void summaryCode(findNode(roots ?? [], imageKey), prepareCode, presentCode).then((code) => {
          if (!current()) return;
          setModuleSummary((shown) => (shown === undefined ? shown : { ...shown, code }));
        });
      }
      const wanted = DescriptionLanguage.wanted;
      // What is here at once, then with a translation the server has to be asked for.
      for (const asking of [false, true]) {
        const texts = await moduleDescription(manifest, asking);
        if (!current()) return;
        const text = DescriptionTexts.markdown(texts, DescriptionTexts.language(texts, wanted));
        const summary =
          (text === undefined ? undefined : ModuleSummary.of(text)) ??
          L("The module's description has no summary.");
        setModuleSummary((shown) => (shown === undefined ? shown : { ...shown, summary }));
      }
    },
    [codeView, opensCode, prepareCode, presentCode, roots]
  );

  /**
   * An EC image row's (i): what the image is, read from its bytes — asked of the worker,
   * since the panel holds none — titled with its version, else the row's name, and
   * **Open with Code** when the store has its analysis.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showECImageInfo
   */
  // help: panel.uefi.ec-image
  const ecImageInfoAsked = useRef(0);
  const showECImageInfo = useCallback(
    async (node: WireNode, named: string, anchor: HTMLElement) => {
      // The last (i) pressed is the one shown, whichever read comes back last.
      const asked = ++ecImageInfoAsked.current;
      const offersCode = hasCode(node);
      const bytes = await readSpaceBytes(context.pane, node.space, node.body);
      const firmware = bytes === undefined ? undefined : ecFirmwareOf(bytes);
      if (asked !== ecImageInfoAsked.current) return;
      if (firmware === undefined || !anchor.isConnected) return;
      setECImageInfo({
        title: firmware.version ?? named,
        rows: uefiECFacts(firmware, currentLanguage()),
        anchor,
        openCode: offersCode ? () => void openCode(node) : undefined,
      });
    },
    [context.pane, hasCode, openCode]
  );

  /**
   * Open “…” / Open Body of “…”: the node itself, or its body without the
   * header in front of it, read as a file of its own — its own offsets from
   * zero, its own search, its own tree.
   *
   * Wherever the node lives: bytes of the file go across as they are, and
   * bytes of a buffer a compressed section opened to are read out of that
   * buffer, which is what `space` says.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openNodeInPanel
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenNode
   */
  const openNode = useCallback(
    async (node: WireNode, body: boolean) => {
      const open = nodeOpen(node, body, roots);
      if (open === undefined) {
        context.report(L("There is nothing to open here."));
        return;
      }
      // The file's own bytes go back as they are, or through the planner when
      // the node is a structure it lays out again; bytes of a buffer a
      // compressed section opened to go back through that section (§6).
      const codec =
        open.space.length === 0 && open.rebuild === undefined
          ? new CopyPartCodec()
          : new UEFIPartCodec({
              pane: context.pane,
              target: open.rebuild ?? {
                space: open.space,
                range: { start: open.range[0], end: open.range[1] },
              },
              compression: compressionName(open.space, roots ?? []),
            });
      context.openPart(
        open.partName,
        open.source,
        codec,
        await askFirmwareLayout(context.pane, { node: node.id, body })
      );
    },
    [context, roots]
  );

  /**
   * Open Decoded Block: a LENV block, or the block an entry is in, as a part with its entries
   * in plain text, put back encoded with the block's checksum recomputed. The block's bytes
   * are encoded, so what it holds is the block decoded.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openDecodedBlock
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenDecodedBlock
   */
  // help: panel.uefi.open-decoded-block
  const openDecodedBlock = useCallback(
    async (node: WireNode, selecting?: readonly [number, number]) => {
      const found = node.decodableBlock;
      const stored =
        found === undefined ? undefined : await readSpaceBytes(context.pane, [], found.range);
      if (found === undefined || stored === undefined) {
        context.report(L("There is no LENV block to decode here."));
        return;
      }
      // From an entry, the panel opens on that entry: the same place in the block decoded, its
      // row selected and its zone outlined.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openDecodedBlock
      const focusing =
        selecting === undefined && node.kind === "lenvEntry"
          ? node.header[0] - found.range[0]
          : undefined;
      context.openPart(
        found.name,
        [found.range[0], found.range[1]],
        new LenovoDMIBlockCodec(new LENVBlock(found.range[0], stored)),
        IMAGE_LAYOUT,
        selecting === undefined
          ? undefined
          : [selecting[0] - found.range[0], selecting[1] - found.range[0]],
        focusing
      );
    },
    [context]
  );

  /**
   * What a double click on a node's row does: opens what the node holds as a panel — the
   * body a compressed section decompresses to, otherwise the node's body, and the whole
   * node where it has none apart from itself (`contentOf`). The disclosure triangle keeps
   * folding and unfolding.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openNodeContent
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openContent
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenContent
   */
  // help: panel.uefi.open-content
  const openContent = useCallback(
    (node: WireNode) => {
      // A LENV block's bytes are encoded: what it holds is the block decoded, from the
      // block's row and from any of its entries'. A block stored in the clear — one opened
      // decoded among them — opens as its block too, but an entry in it is its own bytes, and
      // opens as any other node.
      // An analysed image opens with its code.
      if (openChoice(node, hasCode(node)) === "code") {
        void openCode(node);
        return;
      }
      const block = node.decodableBlock;
      if (block !== undefined && (block.encoded || node.kind === "lenvBlock")) {
        void openDecodedBlock(node);
        return;
      }
      switch (contentOf(node)) {
        case "decompressedBody": {
          const taken = decompressedBody(node, roots);
          if (taken !== undefined) void openDecompressed(node, taken);
          return;
        }
        case "body":
          void openNode(node, true);
          return;
        case "node":
          void openNode(node, false);
      }
    },
    [openDecodedBlock, openDecompressed, openNode, roots, hasCode, openCode]
  );

  /**
   * Saves a node of the tree — or its body alone — to a file: the bytes opening it
   * would show, wherever the node lives, named after the dump and the node.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.saveNode
   * @upstream-differs the browser's download flow in place of the save panel, as
   * the export of a decompressed body has it
   */
  const saveNode = useCallback(
    async (node: WireNode, body: boolean) => {
      const open = nodeOpen(node, body, roots);
      if (open === undefined) {
        context.report(L("There is nothing to save here."));
        return;
      }
      const bytes = await readSpaceBytes(context.pane, open.space, open.range);
      if (bytes === undefined || bytes.length === 0) {
        context.report(L("Those bytes could not be read."));
        return;
      }
      downloadBlob(
        new Blob([bytes.slice()], { type: "application/octet-stream" }),
        saveName(open.suggestedName, paneState(context.pane)?.name ?? "")
      );
      context.report(L("Saved %1$@ bytes.", bytes.length));
    },
    [context, roots]
  );

  /** The node a reveal found, shown: the branches on the way open, its row selected, its detail up. */
  const showRevealed = useCallback(
    (path: readonly number[], crossedHalves: boolean, isStep = true) => {
      // The reveal of the node under the caret is the reader's choice: a step for the history.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.revealNodeAtCaret
      if (isStep) context.noteNavigationStep();
      setOpen((current) => {
        const next = new Set(current);
        for (let length = 1; length < path.length; length++) {
          next.add(pathKey(path.slice(0, length)));
        }
        return next;
      });
      const key = pathKey(path);
      setSelected(key);
      setMeFocus(undefined);
      askFirmwareDetail(context.pane, path);
      setScrollTarget(key);
      if (crossedHalves) clearZones(context.pane);
    },
    [context]
  );

  /**
   * The bar's Contents search: Find All over what the tree holds, its results under the tree, a
   * row gone to as a click on the tree's row goes, and the bytes a match behind a codec is in
   * opened as a panel, the match selected.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.goTo
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onRevealMatch
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOpenMatch
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openContentMatch
   */
  const goToMatch = (match: WireContentMatch, from: readonly WireNode[]) => {
    const inFile =
      match.space.length === 0
        ? match.range
        : match.node === undefined
          ? undefined
          : fileRangeOfPath(match.node, from);
    if (match.node !== undefined && firmwareNodeAt(from, match.node) !== undefined) {
      showRevealed(match.node, false);
    }
    if (inFile !== undefined) context.reveal(inFile[0], inFile[1], true);
  };
  const openMatch = (match: WireContentMatch, from: readonly WireNode[]) => {
    if (match.decodedXORKey !== undefined) {
      const node = match.node === undefined ? undefined : firmwareNodeAt(from, match.node);
      if (node !== undefined) void openDecodedBlock(node, match.range);
      return;
    }
    const section = match.section === undefined ? undefined : firmwareNodeAt(from, match.section);
    const taken = section === undefined ? undefined : decompressedBody(section, from);
    if (section === undefined || taken === undefined) return;
    openDecompressed(section, taken, match.range);
  };
  // What the panel offers outside itself — an annotation's double-click: the branches the place
  // lies in opened first, since a file just opened has only its top level, then the place gone
  // to or opened as a Contents search match is.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openMatchShown
  const matchActions = useRef({ goToMatch, openMatch });
  matchActions.current = { goToMatch, openMatch };
  useEffect(() => {
    const pane = context.pane;
    const reached = async (match: WireContentMatch) => {
      await reachFirmwarePaths(
        pane,
        [match.node, match.section].filter((one) => one !== undefined)
      );
      // A render, for the panel to hold the branches just read.
      await new Promise((resolve) => setTimeout(resolve, 50));
      return firmwareFor(pane)?.roots ?? [];
    };
    return registerUefiPanelLink(pane, {
      goTo: async (match) => matchActions.current.goToMatch(match, await reached(match)),
      open: async (match) => matchActions.current.openMatch(match, await reached(match)),
    });
  }, [context.pane]);

  const [contentProblem, setContentProblem] = useState<string | undefined>(undefined);
  const contentSearch = useContentSearch({
    pane: context.pane,
    query: context.patternQuery,
    onProblem: setContentProblem,
    text: searchState.content.text,
    wholeTree: searchState.content.wholeTree,
    selected: selected === undefined ? undefined : pathOf(selected),
    nameOf: (node, from) => nameRef.current(node, from),
    goTo: goToMatch,
    open: openMatch,
  });

  /**
   * The DMI button: goes to the store of the board's identity at `index` of the tree's
   * list — opens the branches on the way, selects its row and brings its bytes on screen
   * in the dump. Unlike the reveal, a move of the dump, since nothing in the dump asked.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showDMIStore
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onShowDMIStore
   */
  const showDMIStore = useCallback(
    async (index: number) => {
      const store = dmiStores[index];
      if (store === undefined) return;
      const path = await findFirmwareNodeAt(context.pane, store.range.start);
      if (path === undefined) return;
      const nodes = firmwareFor(context.pane)?.roots ?? [];
      // The innermost node at the store's first byte is its log; the store is above it.
      const at = [...path];
      let found: WireNode | undefined;
      while (at.length > 0) {
        const candidate = firmwareNodeAt(nodes, at);
        if (candidate?.kind === store.kind && candidate.header[0] === store.range.start) {
          found = candidate;
          break;
        }
        at.pop();
      }
      if (found === undefined) return;
      showRevealed(at, false);
      choose(found, nodes);
    },
    [context.pane, dmiStores, showRevealed, choose]
  );

  /**
   * A link in the details went to the node at `path`: unlike a click in the tree, the row may be
   * in a branch not yet open, or not the one the tree has selected. A whole show, so the branches
   * on the way are read and opened and the row selected — the tree, the details and the dump's
   * zone all on the one node — and a step for the history.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.followLink
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onFollowNode
   */
  const followLink = useCallback(
    async (path: readonly number[], isStep = true) => {
      for (let length = 1; length < path.length; length++) {
        await expandFirmwareNodeAndWait(context.pane, path.slice(0, length));
      }
      const nodes = firmwareFor(context.pane)?.roots ?? [];
      const found = firmwareNodeAt(nodes, path);
      if (found === undefined) return;
      showRevealed(path, false, isStep);
      choose(found, nodes);
    },
    [context.pane, showRevealed, choose]
  );

  /**
   * What the window's navigation history keeps of the panel: the row in focus — a node of the
   * tree, or a row of the ME sub-tree. Back chooses it again and draws its zones, the way a
   * click would, without taking the dump anywhere, and gives the tree the keyboard.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFINavigationMark
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.navigationMark
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showNavigationMark
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.focusChoice
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.focusTree
   */
  useToolNavigation(context.pane, "dev.maxik.tool.uefi-structure", {
    mark: () =>
      meFocus !== undefined
        ? { me: meFocus }
        : selected !== undefined
          ? { node: selected }
          : undefined,
    show: (mark) => {
      const held = mark as { me?: string; node?: string };
      if (held.me !== undefined) {
        const meNode = meaNodeAt(meRoots, pathOf(held.me));
        if (meNode !== undefined) chooseMe(meNode);
        return;
      }
      if (held.node === undefined) return;
      const found = firmwareNodeAt(roots ?? [], pathOf(held.node));
      if (found !== undefined) choose(found);
    },
    focus: () => takeKeyboard(scrollRef.current),
  });

  // What an agent does in this panel: choose a node, and say which one the reader chose.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.agentSelect
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.agentSelection
  const agentSession: UefiAgentSession = {
    select: async (path) => {
      // The branches on the way are read where the tree is, and the panel's copy follows.
      for (let length = 1; length < path.length; length++) {
        await expandFirmwareNodeAndWait(context.pane, path.slice(0, length));
      }
      const nodes = firmwareFor(context.pane)?.roots ?? [];
      const node = firmwareNodeAt(nodes, path);
      if (node === undefined) {
        throw new AgentToolError(`No node of this image has the id ${pathKey(path)}.`);
      }
      showRevealed(path, false);
      choose(node, nodes);
      return { id: pathKey(path), name: node.name, type: node.typeText, subtype: node.subtypeText };
    },
    selection: () => {
      if (selected === undefined) return undefined;
      const node = firmwareNodeAt(roots ?? [], pathOf(selected));
      return node === undefined
        ? undefined
        : { id: selected, name: node.name, type: node.typeText, subtype: node.subtypeText };
    },
  };
  useAgentSession(context.pane, "dev.maxik.tool.uefi-structure", agentSession);

  /**
   * The node under the caret, shown in the tree: every branch on the way
   * opened, its row selected, its detail up. Only the tree moves — the dump is
   * where the reader is standing, so nothing is published that would scroll it
   * away from the caret that asked.
   *
   * A byte of the ME region is owned by a row of the ME sub-tree, which the
   * walk below cannot see: those rows are presented under the region rather
   * than parsed into the tree, so the deepest node the walk finds inside the
   * region is the region itself. The sub-tree is asked first, and a region
   * nobody has opened yet is opened for the reveal rather than answered for by
   * the node above it.
   *
   * A reveal that moves off an ME row clears the zone map rather than
   * republishing: the zones on screen belong to the half just left, so they
   * cannot stay, and the new node's own zone cannot replace them either —
   * focusing a zone is what makes the dump scroll to its start, and for a node
   * the caret sits deep in, that is a scroll away from the byte the reveal was
   * asked about. An empty map clears them and moves nothing, because the dump's
   * scroll follows a focus and an empty map has none.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.revealNodeAtCaret
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.openMERegionForReveal
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showUEFIFocus
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onRevealAtCaret
   */
  const revealNode = useCallback(
    async (caret: number, end?: number) => {
      const slot = paneState(context.pane);
      if (slot === undefined) return;
      // Captured before the UEFI half unsets it: a reveal that comes from an ME
      // row is a crossing, and a crossing clears the zone map (G59).
      const crossedHalves = meFocus !== undefined;
      // The ME half first, because the walk below has never heard of it.
      const mePath = mePathCovering(meRoots, caret);
      if (mePath !== undefined) {
        const node = meaNodeAt(meRoots, mePath);
        if (node !== undefined) {
          // The ME half of showing a UEFI focus: a row the panel picked rather than the
          // reader, so the table moves to it — the focus is state the table is drawn from,
          // and the scroll target brings the row into view.
          // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showMEFocus
          context.noteNavigationStep();
          setOpen((current) => {
            const next = new Set(current);
            for (let length = 1; length < mePath.length; length++) {
              next.add(meKey(mePath.slice(0, length)));
            }
            return next;
          });
          setMeFocus(meKey(mePath));
          setSelected(undefined);
          setScrollTarget(meKey(mePath));
          me.rowPicked(node);
          return;
        }
      }
      // The presented sub-tree placed the byte in no row of its own — or there is
      // no sub-tree yet, and the rows that could place it do not exist. Only the
      // second is worth opening a region for: the first has answered.
      if (meRoots.length === 0) {
        const regionPath = meRegionPath(roots ?? []);
        const region =
          regionPath === undefined ? undefined : firmwareNodeAt(roots ?? [], regionPath);
        if (region !== undefined && caret >= region.body[0] && caret < region.body[1]) {
          // The open settles on the row that owns this byte, once there are rows.
          settleOn.current = caret;
          toggle(region);
          setScrollTarget(pathKey(region.id));
          return;
        }
      }
      setFinding(true);
      const epoch = selectionEpoch.current;
      let path = await findFirmwareNodeAt(context.pane, caret);
      setFinding(false);
      if (path === undefined) return;
      // The branches were read off the main thread, and by the time they landed the reader
      // or the search may have chosen another node: the reveal does not take it back.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.reveal
      if (selectionEpoch.current !== epoch) return;
      // Empty padding is left out of the rows unless asked for, so a caret inside it has no
      // row to land on. Say so, and offer the rows, rather than answer with nothing.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.revealNodeAtCaret
      const held = firmwareFor(context.pane)?.roots ?? [];
      // A place that is a node's bytes — an annotation on a node — is that node, not the
      // innermost one at its first byte: up the path to the one spanning the place exactly.
      if (end !== undefined) {
        for (let length = path.length; length > 0; length--) {
          const above = firmwareNodeAt(held, path.slice(0, length));
          if (
            above !== undefined &&
            above.header[0] === caret &&
            above.header[0] + wireLength(above) === end
          ) {
            path = path.slice(0, length);
            break;
          }
        }
      }
      const found = firmwareNodeAt(held, path);
      if (found !== undefined && isEmptyPadding(found) && !showsEmptyPadding) {
        setPaddingQuestion({ path, crossedHalves });
        return;
      }
      showRevealed(path, crossedHalves);
    },
    [context, me, meFocus, meRoots, roots, toggle, showsEmptyPadding, showRevealed]
  );

  // A part opened from a Contents search match: once its tree is up, the node the match is in is
  // shown — the branches on the way open, its row selected.
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolSession.swift#ToolSession.showItem
  const showItemWish = useStore(showItemWishes).get(context.pane);
  useEffect(() => {
    if (status !== "ready" || roots === undefined || showItemWish === undefined) return;
    const wish = takeShowItemAt(context.pane);
    if (wish === undefined) return;
    if (wish.focus === true) {
      // An entry of a block opened decoded: its node put in focus as a click on its row would —
      // opened, selected, and its zone published. Whoever wished it recorded the step.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.focusItem
      const focusWished = async () => {
        // An edit made a moment ago — Unlock FD's, before Show Descriptor — has to reach the tree
        // first: landing after the question, it would leave it without an answer.
        await settleFirmwareChanges(context.pane);
        const path = await findFirmwareNodeAt(context.pane, wish.start);
        if (path === undefined) return;
        await followLink(path, false);
        if (wish.enlarged === true) setEnlarging(pathKey(path));
      };
      void focusWished();
    } else void revealNode(wish.start, wish.end);
  }, [status, roots, context.pane, revealNode, followLink, showItemWish]);

  /**
   * The node whose details are to open in the large view once they are read: opened by code, so
   * not counted as the reader's. Another node chosen meanwhile drops it.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.enlargeDetails
   */
  const detailRead = state?.detail;
  useEffect(() => {
    if (enlarging === undefined) return;
    if (selected !== enlarging) {
      setEnlarging(undefined);
    } else if (detailRead !== undefined && pathKey(detailRead.node) === enlarging) {
      setEnlarging(undefined);
      // The keyboard goes to the table, so the arrows move its selection while the card is out.
      const shown = showLargeDetail(detailHasRows(detailRead.detail), scrollRef.current);
      if (shown) scrollRef.current?.focus();
    }
  }, [enlarging, selected, detailRead]);

  /**
   * The title row's button: the node under the caret — the start of a selection.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.revealNodeAtCaret
   */
  const revealAtCaret = useCallback(async () => {
    const slot = paneState(context.pane);
    if (slot === undefined) return;
    await revealNode(slot.document.selection.start);
  }, [context.pane, revealNode]);

  /**
   * The dump's own way to the same reveal: right-click a byte, **UEFI Structure ▸ Show in
   * Tree**. It answers for the byte that was clicked rather than for the caret.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.dumpActions
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.revealNode
   */
  const isTreeReady = roots !== undefined;
  const { pane: dumpPane } = context;
  useEffect(() => {
    // help: menu.offset.uefi-show-in-tree
    setDumpActions(dumpPane, (offset) => [
      {
        title: L("Show in Tree"),
        isEnabled: isTreeReady,
        perform: () => {
          recordUse("reveal_in_tree", "dump_menu");
          void revealNode(offset);
        },
      },
    ]);
    return () => setDumpActions(dumpPane, undefined);
  }, [dumpPane, isTreeReady, revealNode]);

  /**
   * Selects the twin of `node` in the other Top Swap block — the same bytes one
   * block up or down — opening the branches on the way, and brings it on screen
   * in the dump, so the two copies of a volume or a file can be told apart by
   * stepping between them.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.goToTopSwapCounterpart
   */
  const goToTopSwapCounterpart = useCallback(
    async (node: WireNode) => {
      const counterpart = wireTopSwapCounterpart(node, topSwapCopy);
      if (counterpart === undefined) return;
      setFinding(true);
      const path = await findFirmwareNodeAt(context.pane, counterpart.range.start);
      setFinding(false);
      const fresh = firmwareFor(context.pane)?.roots;
      if (path === undefined || fresh === undefined) return;
      // The nodes covering the twin's first byte, outermost first: every branch
      // on the way has been opened by the ask.
      const chain: WireNode[] = [];
      for (let length = 1; length <= path.length; length++) {
        const along = firmwareNodeAt(fresh, path.slice(0, length));
        if (along !== undefined) chain.push(along);
      }
      const twin = wireTopSwapTwin(counterpart, chain);
      if (twin === undefined) return;
      setOpen((current) => {
        const next = new Set(current);
        for (let length = 1; length < twin.id.length; length++) {
          next.add(pathKey(twin.id.slice(0, length)));
        }
        return next;
      });
      choose(twin, fresh);
      setScrollTarget(pathKey(twin.id));
    },
    [context.pane, topSwapCopy, choose]
  );

  /** The menu item that steps to a node's twin, where it has one. */
  const topSwapItem = (node: WireNode): MenuEntry | undefined => {
    const counterpart = wireTopSwapCounterpart(node, topSwapCopy);
    if (counterpart === undefined) return undefined;
    return {
      // help: panel.uefi.top-swap
      label: counterpartMenuTitle(counterpart),
      onSelect: () => void goToTopSwapCounterpart(node),
    };
  };

  // A row the reader opened, or the search landed on, with what it holds: brought into
  // view once its branch is there, without taking the row itself off the top — and not
  // under the column header, which lies over the top of the list.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showBranchIfAsked
  useEffect(() => {
    if (showStretchOf === undefined) return;
    const index = rows.findIndex((row) => row.key === showStretchOf);
    const element = scrollRef.current;
    if (index < 0 || element === null) return;
    // Still being read: wait for the branch to arrive.
    if (
      loading.has(showStretchOf) ||
      (!open.has(showStretchOf) && wanted.current.has(showStretchOf))
    ) {
      return;
    }
    setShowStretchOf(undefined);
    const depth = rows[index]?.depth ?? 0;
    let last = index;
    while (rows[last + 1] !== undefined && (rows[last + 1]?.depth ?? 0) > depth) last += 1;
    element.scrollTop = scrollToShowStretch({
      scrollTop: element.scrollTop,
      clientHeight: element.clientHeight,
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      row: index,
      last,
    });
  }, [rows, showStretchOf, loading, open]);

  // The details unfolding under the table take room from it — the large card closed, or a row
  // with something to show selected after none was, or revealed (Show in Tree, the DMI button, a
  // zone picked) while the details were folded, their rows coming a round trip later: the row
  // selected is brought back on screen.
  //
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.keepSelectionInView
  // @upstream-differs read off the split after each render: whether the details are folded for
  // nothing to show is worked out where the tree is drawn, after this hook
  const wasFolded = useRef(true);
  useEffect(() => {
    const folded = detailLarge || detailSplit.current?.hasAttribute("data-detail-empty") !== false;
    if (wasFolded.current && !folded) {
      const key = selectedRow.current;
      if (key !== undefined) setScrollTarget(key);
    }
    wasFolded.current = folded;
  });

  // Brings a row the panel chose itself into view, once it is in the list.
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.scrollToFocusOnNextShow
  // @upstream-differs the target is set only where a show is meant to be seen — a reveal, Show
  // in Tree, the DMI button — and the row it names consumes it, scrolling even when that row is
  // already the selection; a show that only redraws sets none, so none is left over for it
  useEffect(() => {
    if (scrollTarget === undefined) return;
    const index = rows.findIndex(
      (row) =>
        row.key === (showsSuperseded ? scrollTarget : standingRowKey(roots ?? [], scrollTarget))
    );
    const element = scrollRef.current;
    if (index < 0 || element === null) return;
    setScrollTarget(undefined);
    const top = index * ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (HEADER_HEIGHT + top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = HEADER_HEIGHT + top + ROW_HEIGHT - element.clientHeight;
    }
  }, [rows, scrollTarget, showsSuperseded, roots]);

  /**
   * The zone the user picked in the dump, brought to the front: the branches on
   * the way to its node opened, its row selected, its detail up, and the map
   * published again so the outline over the dump and in the gutter moves with
   * it.
   *
   * Only the tree moves — the bytes are already selected, and the dump is where
   * the reader is standing. A zone naming no node of this image is nothing to
   * say, and a zone whose node has gone with a re-read leaves the panel with
   * nothing published, which is what upstream's own `show(publish:)` does with a
   * focus that resolves to nil.
   *
   * The zone on screen belongs to whichever focus is active, so the id is
   * routed by which one is set — not by the id's shape, which a one-level ME
   * path ("0") and a UEFI node ("0") cannot tell apart.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.zoneSelected
   */
  const zonePicked = useCallback(
    (zoneId: string) => {
      if (meFocus !== undefined) {
        // An ME zone goes the way a reveal does: the row is selected, its zone published,
        // and the table brought to it. The zone on screen is only ever the selected row's,
        // so the click lands on the row the table is already on.
        // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showMEFocus
        const mePath = zoneId.length === 0 ? [] : zoneId.split("/").map(Number);
        const node = meaNodeAt(meRoots, mePath);
        if (node === undefined) return;
        chooseMe(node);
        setScrollTarget(meKey(mePath));
        return;
      }
      const path = nodeIDOfZone(zoneId);
      if (path === undefined) return;
      setOpen((current) => {
        const next = new Set(current);
        for (let length = 1; length < path.length; length++) {
          next.add(pathKey(path.slice(0, length)));
        }
        return next;
      });
      const key = pathKey(path);
      setSelected(key);
      setMeFocus(undefined);
      askFirmwareDetail(context.pane, path);
      setScrollTarget(key);
      publishZones(context.pane, uefiZones(firmwareNodeAt(roots ?? [], path), roots ?? []));
    },
    [context.pane, roots, meFocus, meRoots, chooseMe]
  );
  useZoneSelection(context.pane, zonePicked);

  /**
   * What a row wears besides its name, decided in the pure marks of the tree
   * (`Design/ROW_MARKS.md` §5.1).
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.marks
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.marks(for:)
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks
   */
  // The readiness switch is read as a row is drawn; it is a dependency so the rows are drawn again
  // when it moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const marksOf = useCallback(
    (node: WireNode): ToolRowMarks => {
      const key = pathKey(node.id);
      const file = codeView.files.get(key);
      return uefiTreeMarks({
        node,
        diagnostics: state?.diagnostics ?? [],
        badChecksums: state?.checksumProblems.get(key),
        roots: roots ?? [],
        isOpen: open.has(key),
        protectedRanges: state?.protectedRanges?.ranges,
        code: codeView.readiness.get(key),
        codeModule: file?.codeModule,
        origin: file?.origin,
        moduleInfo: file?.summaryImage !== undefined,
      });
    },
    [
      state?.diagnostics,
      state?.checksumProblems,
      state?.protectedRanges,
      roots,
      open,
      codeView,
      showsCodeReadiness,
    ]
  );

  /** The keyboard, for the tree as a whole: a row is not a tab stop of its own. */
  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const focused = selected ?? meFocus;
      const index = rows.findIndex((row) => row.key === focused);
      /** A row of either half is picked by the half it belongs to. */
      const pick = (row: Row) => {
        searchCtl.current.readerChose();
        if (row.me !== undefined) chooseMe(row.me);
        else if (row.node !== undefined) choose(row.node);
        else return false;
        setScrollTarget(row.key);
        return true;
      };
      const moveTo = (from: number, step: 1 | -1) => {
        for (let at = from; at >= 0 && at < rows.length; at += step) {
          const row = rows[at];
          if (row !== undefined && pick(row)) return;
        }
      };
      const row = rows[index];
      const current = row?.node;
      const currentMe = row?.me;
      switch (event.key) {
        // Space on the row in focus opens the details in the large view, and closes it
        // again.
        // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.toggleQuickLook
        case " ":
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (
            !toggleLargeDetailByUser(
              focused !== undefined,
              event.currentTarget,
              recordDetailsExpand
            )
          )
            return;
          break;
        case "ArrowDown":
          moveTo(index + 1, 1);
          break;
        case "ArrowUp":
          moveTo(index < 0 ? rows.length - 1 : index - 1, -1);
          break;
        case "ArrowRight":
          if (row !== undefined && currentMe !== undefined) {
            if (!open.has(row.key) && currentMe.children.length > 0) toggleMe(currentMe);
            else moveTo(index + 1, 1);
            break;
          }
          if (current === undefined) return;
          if (
            !open.has(pathKey(current.id)) &&
            (listed(current.children, showsEmptyPadding).length > 0 ||
              current.isExpandable ||
              isMeRegion(current))
          ) {
            toggle(current);
          } else {
            moveTo(index + 1, 1);
          }
          break;
        case "ArrowLeft": {
          if (row !== undefined && currentMe !== undefined) {
            if (open.has(row.key)) {
              toggleMe(currentMe);
              break;
            }
            const above = rows.find((one) => one.key === meKey(currentMe.path.slice(0, -1)));
            if (above !== undefined) pick(above);
            break;
          }
          if (current === undefined) return;
          if (open.has(pathKey(current.id))) {
            toggle(current);
            break;
          }
          const parent = rows.find((one) => one.key === pathKey(current.id.slice(0, -1)));
          if (parent !== undefined) pick(parent);
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    },
    [rows, selected, meFocus, open, choose, chooseMe, toggle, toggleMe, showsEmptyPadding]
  );

  const changeTreeShare = useCallback((share: number) => {
    setTreeShare(share);
    try {
      localStorage.setItem(TREE_SHARE_KEY, String(share));
    } catch {
      // A private window may refuse to store it; the split still applies here.
    }
  }, []);

  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.setShowsEmptyPadding */
  const changeShowsEmptyPadding = useCallback((shows: boolean) => {
    setShowsEmptyPadding(shows);
    try {
      localStorage.setItem(SHOWS_EMPTY_PADDING_KEY, String(shows));
    } catch {
      // A private window may refuse to store it; the tree still follows it here.
    }
  }, []);

  /**
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.supersededItemClicked
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.setShowsSupersededEntries
   */
  const changeShowsSuperseded = useCallback((shows: boolean) => {
    setShowsSuperseded(shows);
    try {
      localStorage.setItem(SHOWS_SUPERSEDED_KEY, String(shows));
    } catch {
      // A private window may refuse to store it; the tree still follows it here.
    }
  }, []);

  if (state === undefined || state.status === "parsing") {
    return (
      <div className="tool-empty">
        <p>{L("Reading UEFI…")}</p>
        <progress value={state?.fraction ?? 0} max={1} />
      </div>
    );
  }
  if (state.status === "failed") {
    return (
      <div className="tool-empty">{state.problem ?? L("That image could not be parsed.")}</div>
    );
  }

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  // The deepest row's indentation on top of the columns' own floors: narrower
  // than this and an opened row's name has nowhere to go, so the scroller
  // scrolls instead of the columns squeezing past what they can hold.
  const minWidth = columnsMinWidth(UEFI_COLUMNS()) + maxDepth * INDENT;
  const title = presented.title;
  const titleKey = title === undefined ? undefined : pathKey(title.id);
  const shown = selected === undefined ? undefined : (state.detail ?? heldDetail.current);
  // The row the detail is about, for the `?` that says what kind of thing it
  // is: the detail itself is text the worker built and carries no kind.
  // A copy the tree leaves out is shown by the row of the copy it stands behind; its
  // own detail stays up.
  const selectedRowKey =
    selected === undefined || showsSuperseded ? selected : standingRowKey(state.roots, selected);
  const selectedNode = rows.find((row) => row.key === selectedRowKey)?.node;
  // Which half of the selection the detail is about. An ME row's detail is its
  // own curated fields, which the worker knows nothing of; a UEFI node's is the
  // header the worker read back.
  const meShown = meFocus === undefined ? undefined : meNodeAt(meRoots, meFocus);
  // What the details show, which also decides whether they are folded away (`detailSplitProps`).
  const shownDetail =
    meShown !== undefined
      ? meDetail(meShown)
      : shown === undefined
        ? EMPTY_DETAIL
        : withECRuntimeOf(
            withCatalogueName(
              shown.detail,
              firmwareNodeAt(roots ?? [], shown.node),
              catalogue.catalogue
            ),
            codeAnalyses.available ? firmwareNodeAt(roots ?? [], shown.node) : undefined,
            ecRuntimeShown
          );

  return (
    <div
      className={`uefi-tool${searchState.isOpen ? " has-search" : ""}`}
      data-uefi-search-scope=""
      ref={searchScope}
    >
      <div className="uefi-title-row">
        {title === undefined ? (
          <span className="uefi-title">
            {summary(state.roots, state.protectedRanges?.ranges.length ?? 0)}
          </span>
        ) : (
          // The title names the image, and the root it stands for is selected
          // by a click on it exactly as its row would be: its zone, its detail.
          // The title reads as selected while that root is the focus, which is
          // `data-selected` below.
          //
          // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.summaryClicked
          // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onSelectTop
          // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.showTopNode
          // @upstream-differs upstream's label carries the click either way and
          // `showTopNode` returns early when the tree folded nothing into it;
          // here the element that carries the click is the one that exists only
          // when there is a root to select, so the same rule is said once, by
          // the rendering that already knows the answer.
          <button
            type="button"
            className="uefi-title"
            data-selected={selected === titleKey ? "" : undefined}
            title={L("Show the whole image in the dump")}
            onClick={() => {
              searchCtl.current.readerChose();
              context.noteNavigationStep();
              choose(title);
            }}
          >
            {summary(state.roots, state.protectedRanges?.ranges.length ?? 0)}
          </button>
        )}
        {/* The buttons at the row's right end: the DMI badge shrinks with the panel, its word cut
            with an ellipsis, then buttons leave from the right end. */}
        {/* @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.titleActions */}
        <ToolButtonRow
          spacing={4}
          entries={[
            /* Goes to where the image keeps the board's identity, and is here only when the image
                has one: a button that can only say "none here" would be on every dump of every
                other board. One store is gone to at once; between several the reader picks from a
                menu, each by what it is and where. */
            /* help: panel.uefi.dmi-area */
            /* @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.dmiButton */
            /* @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showDMIStores */
            /* @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.dmiClicked */
            /* @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.dmiStoreChosen */
            ...(dmiStores.length === 0
              ? []
              : [
                  {
                    key: "dmi",
                    badge: true,
                    node:
                      dmiStores.length === 1 ? (
                        <button
                          type="button"
                          className="uefi-dmi"
                          onClick={() => {
                            recordUse("dmi");
                            void showDMIStore(0);
                          }}
                          title={L(
                            "Show in the tree where the image keeps the board's serial number, UUID and model"
                          )}
                          aria-label={L("Show DMI Area")}
                        >
                          <ToolBadge title={dmiButtonTitle(dmiStores)} />
                        </button>
                      ) : (
                        <MenuButton
                          label={<ToolBadge title={dmiButtonTitle(dmiStores)} />}
                          title={L(
                            "Show in the tree where the image keeps the board's serial number, UUID and model"
                          )}
                          ariaLabel={L("Show DMI Area")}
                          hangsFromRight
                          className="uefi-dmi"
                          entries={dmiStores.map((store, index) => ({
                            label: dmiStoreTitle(store),
                            // @upstream-differs counted when a store is chosen, not when the button opens the
                            // menu: the shared menu button says nothing of its opening, so a menu dismissed
                            // without a choice is not counted
                            onSelect: () => {
                              recordUse("dmi");
                              void showDMIStore(index);
                            },
                          }))}
                        />
                      ),
                  },
                ]),
            /* The search: a magnifier left of the filter, the same quiet icon. */
            /* help: panel.uefi.search */
            {
              key: "search",
              node: (
                <button
                  type="button"
                  className={`uefi-search-toggle${searchState.isOpen ? " is-open" : ""}`}
                  onClick={() => search.setOpen(!searchState.isOpen)}
                  title={L("Look for a node by its name, its GUID or its type")}
                  aria-label={L("Search the tree")}
                  aria-pressed={searchState.isOpen}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="6.8" cy="6.8" r="4.4" />
                    <path d="M10.2 10.2 14 14" />
                  </svg>
                </button>
              ),
            },
            /* What the tree leaves out — empty padding, the copies later entries
                replaced — as a menu under one icon, tinted while the tree lists anything it
                leaves out by default, so a longer tree than usual says why. */
            /* help: panel.uefi.filter */
            {
              key: "filter",
              node: (
                <MenuButton
                  label={
                    <svg viewBox="0 0 16 16" aria-hidden="true" className="uefi-filter-glyph">
                      <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM4.6 5.6h6.8M5.9 8h4.2M7.1 10.4h1.8" />
                    </svg>
                  }
                  title={L("Choose what the tree lists")}
                  ariaLabel={L("Filter")}
                  hangsFromRight
                  className={`uefi-filter${showsEmptyPadding || showsSuperseded ? " is-tinted" : ""}`}
                  entries={[
                    {
                      label: L("Show Empty Padding"),
                      checked: showsEmptyPadding,
                      tooltip: L("List empty padding — erased bytes between structures"),
                      onSelect: () => {
                        changeShowsEmptyPadding(!showsEmptyPadding);
                        recordUse("filter", "empty_padding", !showsEmptyPadding);
                      },
                    },
                    {
                      // help: panel.uefi.superseded-entries
                      label: L("Show Superseded Entries"),
                      checked: showsSuperseded,
                      tooltip: L(
                        "List the copies of variables that later entries replaced — their history is in the detail of the copy that stands"
                      ),
                      onSelect: () => {
                        changeShowsSuperseded(!showsSuperseded);
                        recordUse("filter", "superseded_entries", !showsSuperseded);
                      },
                    },
                  ]}
                />
              ),
            },
            /* help: panel.uefi.reveal */
            {
              key: "reveal",
              node: (
                <button
                  type="button"
                  className="uefi-reveal"
                  onClick={() => {
                    recordUse("reveal_in_tree", "button");
                    void revealAtCaret();
                  }}
                  title={L("Show the node under the caret in the tree")}
                  aria-label={L("Reveal node at caret")}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <ScopeShapes />
                  </svg>
                </button>
              ),
            },
          ]}
        />
      </div>

      <ConfirmDialog
        open={paddingQuestion !== undefined}
        title={L("The node under the caret is empty padding")}
        message={L("Empty padding is hidden in the tree. Show it?")}
        confirmLabel={L("Show Empty Padding")}
        onConfirm={() => {
          const asked = paddingQuestion;
          setPaddingQuestion(undefined);
          if (asked === undefined) return;
          changeShowsEmptyPadding(true);
          showRevealed(asked.path, asked.crossedHalves);
        }}
        onCancel={() => setPaddingQuestion(undefined)}
      />

      {moduleSummary === undefined ? null : (
        <ToolPanelModuleSummaryPopover
          name={moduleSummary.name}
          summary={moduleSummary.summary}
          code={moduleSummary.code}
          anchor={moduleSummary.anchor}
          onClose={closeModuleSummary}
        />
      )}

      {ecImageInfo === undefined ? null : (
        <UefiECImagePopover
          title={ecImageInfo.title}
          rows={ecImageInfo.rows}
          openCode={ecImageInfo.openCode}
          anchor={ecImageInfo.anchor}
          onClose={closeECImageInfo}
        />
      )}

      {comparing === undefined ? null : (
        <UefiUpdateDialog
          comparison={comparing.comparison}
          fileName={comparing.fileName}
          blockCount={comparing.update.entries.reduce((sum, entry) => sum + entry.blockCount, 0)}
          canWrite={!context.isReadOnly}
          onWrite={(chosen) => void writeFromUpdate(chosen)}
          onCancel={closeUpdate}
          onSelectRow={showUpdatePart}
        />
      )}

      {searchState.isOpen ? (
        <UefiSearchBar
          query={searchState.query}
          mode={searchState.mode}
          content={searchState.content}
          selectedNodeName={(() => {
            const node =
              selected === undefined ? undefined : firmwareNodeAt(roots ?? [], pathOf(selected));
            return node === undefined ? undefined : shownName(node, roots ?? []);
          })()}
          onMode={search.setMode}
          onContent={(next) => {
            // An edit clears what the bar said about the field.
            setContentProblem(undefined);
            search.setContent(next);
          }}
          patternQuery={context.patternQuery}
          problem={contentProblem}
          onFindAll={() => {
            recordUse("content_search");
            void contentSearch.findAll();
          }}
          onClose={() => search.setOpen(false)}
          showsResults={contentSearch.shown}
          status={treeSearch.status}
          progress={treeSearch.progress}
          showsMeNote={meRegionKey !== undefined}
          focusToken={searchState.focusToken}
          onQuery={search.setQuery}
          onSearch={(direction) => {
            const query = searchState.query;
            if (roots !== undefined && countsAsNewSearch(lastCountedNodeSearch.current, query)) {
              lastCountedNodeSearch.current = query;
              recordUse("node_search");
            }
            void treeSearch.search(direction);
          }}
          onStop={treeSearch.stop}
        />
      ) : null}

      <div
        className="tool-split"
        ref={detailSplit}
        {...detailSplitProps(treeShare, detailLarge, shownDetail, detailReturning)}
      >
        {/* The tree and its legend are one pane of the split: the legend takes
            its room at the pane's bottom edge and the tree gives it up, so it
            never covers a row (`Design/ROW_MARKS.md` §6). */}
        <div className="tool-marked-list">
          <div
            className="uefi-tree"
            ref={treeRef}
            role="tree"
            tabIndex={0}
            aria-label={L("Firmware structure")}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            data-key-table=""
            onKeyDown={onKeyDown}
            style={
              {
                minWidth,
                "--table-columns": columnTemplate(widths, UEFI_COLUMNS()),
              } as React.CSSProperties
            }
          >
            <div className="uefi-tree-head" style={{ minWidth }} aria-hidden="true">
              <span>
                {L("Name")}
                <ColumnResizer
                  columns={UEFI_COLUMNS()}
                  index={0}
                  widths={widths}
                  onChange={resize}
                  onReset={resetWidths}
                />
              </span>
              <span>
                {L("Type")}
                <ColumnResizer
                  columns={UEFI_COLUMNS()}
                  index={1}
                  widths={widths}
                  onChange={resize}
                  onReset={resetWidths}
                />
              </span>
              <span>{L("Subtype")}</span>
            </div>
            <div
              className="uefi-tree-spacer"
              ref={spacerRef}
              style={{
                height: Math.max(
                  rows.length * ROW_HEIGHT + room.reserve,
                  exitingExtent(motion.exiting, ROW_HEIGHT)
                ),
                minWidth,
              }}
            >
              {/* The rows of a branch that shut, where they stood, fading under the rows that
                  slide up over them (`useTreeMotion`). */}
              {motion.exiting.map((gone) => (
                <TreeRow
                  key={`exit:${gone.key}`}
                  row={gone.row}
                  index={gone.index}
                  exiting
                  // The (i) stays drawn while the row fades; the row takes no pointer.
                  onECImageInfo={() => {}}
                  onModuleSummary={() => {}}
                  named={gone.row.node === undefined ? "" : shownName(gone.row.node, roots ?? [])}
                  marks={
                    gone.row.me?.marks ??
                    (gone.row.node === undefined ? undefined : marksOf(gone.row.node))
                  }
                  showsMarkings={showsMarkings}
                  showsEmptyPadding={showsEmptyPadding}
                  isOpen={false}
                  isSelected={false}
                  onToggle={() => {}}
                  onChoose={() => {}}
                  onOpenContent={() => {}}
                  onToggleMe={() => {}}
                  onChooseMe={() => {}}
                  onOpenMe={() => false}
                  onMenu={() => {}}
                />
              ))}
              {rows.slice(first, last).map((row, offset) => (
                <TreeRow
                  key={row.key}
                  row={row}
                  index={first + offset}
                  named={row.node === undefined ? "" : shownName(row.node, roots ?? [])}
                  marks={row.me?.marks ?? (row.node === undefined ? undefined : marksOf(row.node))}
                  showsMarkings={showsMarkings}
                  showsEmptyPadding={showsEmptyPadding}
                  isOpen={open.has(row.key)}
                  isSelected={(selectedRowKey ?? meFocus) === row.key}
                  onToggle={toggle}
                  onECImageInfo={(node, named, anchor) => void showECImageInfo(node, named, anchor)}
                  onModuleSummary={(node, named, anchor) =>
                    void showModuleSummary(node, named, anchor)
                  }
                  onChoose={(node) => {
                    searchCtl.current.readerChose();
                    // A click is the reader's choice, and a step for the history; the arrow keys
                    // walking the rows are not (`onWillChoose`).
                    // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onWillChoose
                    context.noteNavigationStep();
                    choose(node);
                  }}
                  onOpenContent={(node) => {
                    recordUse("open_panel", "double_click");
                    openContent(node);
                  }}
                  onToggleMe={toggleMe}
                  onOpenMe={openMe}
                  onChooseMe={(node) => {
                    context.noteNavigationStep();
                    chooseMe(node);
                  }}
                  onMenu={(event, node) => {
                    context.noteNavigationStep();
                    choose(node);
                    // What this row has decompressed, if anything: a compressed section's whole
                    // buffer. A node inside one is opened and saved by the items below.
                    const taken = decompressedBody(node, roots);
                    // Fix Checksum is offered only on a node whose checksum is
                    // wrong — a clean row gets no menu at all. Never inside a
                    // compressed section: the fix would be a write into a
                    // buffer that is not the file.
                    // A LENV block, or an entry in one: the block it opens decoded, and whether
                    // the file holds it encoded — which is what tells the bytes as stored from the
                    // bytes decoded, in every item below.
                    // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.nodeMenuItems
                    const lenv = node.decodableBlock;
                    const encoded = lenv?.encoded === true;
                    // A block stored in the clear is its bytes as they read: opening it is opening
                    // the block, which goes back with its checksum recomputed — one item, not two
                    // that open the same bytes.
                    const opensDecoded =
                      lenv !== undefined && !encoded && node.kind === "lenvBlock";
                    // A LENV block encoded, or an entry in one, opens the block decoded; in a
                    // block stored in the clear there is nothing to decode, and the items below
                    // are the whole of it.
                    const decodedTitle =
                      lenv !== undefined && encoded
                        ? L("Open Decoded “%1$@”", node.name)
                        : undefined;
                    const openNodeTitle = nodeOpenTitle(node, false, encoded);
                    // An analysed image: Open with Code holds the body and more, so the body item
                    // is not offered.
                    // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.nodeMenuItems
                    const withCode = hasCode(node);
                    const openBodyTitle = offersBodyOpen(node, withCode)
                      ? nodeOpenTitle(node, true, encoded)
                      : undefined;
                    const openWithCode: MenuAction | undefined = !withCode
                      ? undefined
                      : {
                          // help: panel.uefi.open-with-code
                          label: L("Open with Code"),
                          onSelect: () => {
                            recordUse("open_panel", "code");
                            void openCode(node);
                          },
                        };
                    const openDecoded: MenuAction | undefined =
                      decodedTitle === undefined
                        ? undefined
                        : {
                            label: decodedTitle,
                            onSelect: () => {
                              recordUse("open_panel", "decoded_block");
                              void openDecodedBlock(node);
                            },
                          };
                    const openWhole: MenuAction | undefined =
                      openNodeTitle === undefined
                        ? undefined
                        : {
                            label: openNodeTitle,
                            onSelect: () => {
                              recordUse("open_panel", opensDecoded ? "decoded_block" : "node");
                              void (opensDecoded ? openDecodedBlock(node) : openNode(node, false));
                            },
                          };
                    const openBody: MenuAction | undefined =
                      openBodyTitle === undefined
                        ? undefined
                        : {
                            label: openBodyTitle,
                            onSelect: () => {
                              recordUse("open_panel", "body");
                              void openNode(node, true);
                            },
                          };
                    const openTaken: MenuAction | undefined =
                      taken === undefined
                        ? undefined
                        : {
                            label: taken.openTitle,
                            onSelect: () => {
                              recordUse("open_panel", "decompressed");
                              void openDecompressed(node, taken);
                            },
                          };
                    // What a double click on the row opens comes first, so the reader sees which
                    // of the items that is (`openContent`).
                    // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.opensAsDoubleClick
                    const doubleClick =
                      openChoice(node, withCode) === "code"
                        ? openWithCode
                        : lenv !== undefined && (encoded || node.kind === "lenvBlock")
                          ? (openDecoded ?? (opensDecoded ? openWhole : undefined))
                          : contentOf(node) === "decompressedBody"
                            ? openTaken
                            : contentOf(node) === "body"
                              ? openBody
                              : openWhole;
                    const first = (item: MenuAction | undefined) =>
                      item === undefined || item === doubleClick ? undefined : item;
                    openContextMenu(event, [
                      doubleClick,
                      !state?.checksumProblems.has(pathKey(node.id)) || node.space.length !== 0
                        ? undefined
                        : {
                            // help: panel.uefi.fix-checksum
                            label: L("Fix Checksum"),
                            disabled: context.isReadOnly,
                            onSelect: () => {
                              void fixFirmwareChecksum(context.pane, node.id).then((fix) => {
                                if (fix.kind === "closed") return;
                                context.report(
                                  fix.kind === "problem"
                                    ? fix.text
                                    : `${L("Checksum written.")} ${L("The change can be undone.")}`
                                );
                              });
                            },
                          },
                      first(openDecoded),
                      !isBZip2Variable(node)
                        ? undefined
                        : {
                            label: L("Open Decompressed Variable"),
                            onSelect: () => {
                              recordUse("open_panel", "unpacked");
                              void openUnpacked(node);
                            },
                          },
                      // The BIOS region is what a vendor's update file carries.
                      !isBIOSRegion(node)
                        ? undefined
                        : {
                            // help: panel.uefi.compare-update
                            label: L("Compare with PFAT Update File…"),
                            onSelect: () => void compareWithUpdate(node),
                          },
                      taken === undefined
                        ? undefined
                        : {
                            label: taken.saveTitle,
                            onSelect: () => void saveDecompressed(taken),
                          },
                      first(openTaken),
                      // And the node itself, wherever it lives — with its body
                      // on its own where it has a header to leave behind.
                      first(openWhole),
                      first(openBody),
                      first(openWithCode),
                      // The same bytes, saved to a file rather than opened.
                      nodeSaveTitle(node, false, encoded) === undefined
                        ? undefined
                        : {
                            // help: panel.uefi.save-node
                            label: nodeSaveTitle(node, false, encoded) ?? "",
                            onSelect: () => void saveNode(node, false),
                          },
                      nodeSaveTitle(node, true, encoded) === undefined
                        ? undefined
                        : {
                            label: nodeSaveTitle(node, true, encoded) ?? "",
                            onSelect: () => void saveNode(node, true),
                          },
                      // A node of either Top Swap block steps to its twin in the
                      // other, so the reader sees which copy of a volume or file
                      // stands for which.
                      topSwapItem(node),
                      // help: panel.uefi.copy-name
                      // The name as the row reads it: what a technician pastes into a search, a
                      // report or a message.
                      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.treeMenuItems
                      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.copyNodeNameClicked
                      { kind: "separator" },
                      {
                        label: L("Copy Name"),
                        onSelect: () => void writePlainText(shownName(node, roots ?? [])),
                      },
                      // help: panel.uefi.annotate-node
                      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onAnnotateNode
                      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.annotateNode
                      { kind: "separator" },
                      {
                        label: L("Add Annotation…"),
                        onSelect: () =>
                          context.annotateNode(pathKey(node.id), shownName(node, roots ?? [])),
                      },
                    ]);
                  }}
                />
              ))}
            </div>
          </div>

          {contentSearch.shown ? (
            <UefiContentResults
              state={contentSearch.state}
              rows={contentSearch.rows}
              selected={contentSearch.selected}
              onChoose={contentSearch.choose}
              onOpen={(index) => {
                recordUse("open_panel", "search_result");
                contentSearch.open(index);
              }}
              onStop={contentSearch.stop}
              onClose={contentSearch.close}
              onSpace={(list) =>
                toggleLargeDetailByUser(selected !== undefined, list, recordDetailsExpand)
              }
            />
          ) : null}

          <ToolRowMarksLegend
            panel={UEFI_PANEL}
            marks={uefiLegendMarks(codeAnalyses.available)}
            showsMarkings={showsMarkings}
            onShowsMarkingsChange={setShowsMarkings}
          />
        </div>

        <PaneDivider
          layout="stacked"
          fraction={treeShare}
          onChange={changeTreeShare}
          initial={DEFAULT_TREE_SHARE}
          label={L("Resize the detail")}
        />

        <ToolDetail
          onLargeOpenedByUser={recordDetailsExpand}
          subject={meFocus ?? (shown === undefined ? undefined : pathKey(shown.node))}
          detail={shownDetail}
          placeholder={L("Select a node to see what it is.")}
          onSelectNode={(path) => void followLink(path)}
          onOutlineRange={outlineRange}
          onFollowLink={opensCode ? followDetailLink : undefined}
          onFocusTable={() => scrollRef.current?.focus()}
          // The ME sub-tree's rows carry their own term, decided by the
          // curator; every other row's is a function of its kind and subtype.
          helpTerm={
            meShown !== undefined
              ? meShown.helpTerm
              : selectedNode === undefined
                ? undefined
                : uefiHelpTerm({
                    ...selectedNode,
                    topSwap: wireTopSwapRole(selectedNode, topSwapCopy, roots ?? [])?.kind,
                  })
          }
        />
      </div>

      <footer className="tool-notice">
        {finding ? (
          <>
            <span>{L("Opening the branches to the caret…")}</span>
            <progress />
          </>
        ) : catalogue.status === "loading" ? (
          <>
            <span>{L("Downloading GUID names…")}</span>
            <button type="button" className="toolbar-button is-quiet" onClick={cancelGuidCatalogue}>
              {L("Cancel")}
            </button>
          </>
        ) : null}
        {/*
          A catalogue that did not arrive says nothing here, which is upstream's
          own decision: the names the build ships are still there, so the tree is
          not wrong, only older — `refreshGuids` calls that "not a problem worth
          saying in red", and its `catch` says nothing at all. The typed failure
          is in the store (`catalogueMessage`) for whatever says it next.
        */}
      </footer>
    </div>
  );
}

/**
 * One row of the tree: its name, the type and subtype beside it, and whatever
 * `Design/ROW_MARKS.md` says it wears — the paint behind it and the icons ahead
 * of its name.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.marks
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineView
 * @upstream-differs the paint is attributes on the row and the icons are
 * elements inside it, where upstream draws the first in a row view and dresses
 * the second into the cell view
 */
function TreeRow({
  row,
  index,
  exiting = false,
  named,
  marks,
  showsMarkings,
  showsEmptyPadding,
  isOpen,
  isSelected,
  onToggle,
  onECImageInfo,
  onModuleSummary,
  onOpenContent,
  onChoose,
  onToggleMe,
  onChooseMe,
  onOpenMe,
  onMenu,
}: {
  readonly row: Row;
  readonly index: number;
  /** A row of a branch that shut, drawn a moment longer while it fades (`useTreeMotion`). */
  readonly exiting?: boolean;
  readonly named: string;
  readonly marks: ToolRowMarks | undefined;
  readonly showsMarkings: boolean;
  readonly showsEmptyPadding: boolean;
  readonly isOpen: boolean;
  readonly isSelected: boolean;
  readonly onToggle: (node: WireNode, immediately?: boolean) => void;
  /** The (i) of an EC image's row: what was read from the image, in a popover off `anchor`. */
  readonly onECImageInfo?:
    | ((node: WireNode, named: string, anchor: HTMLElement) => void)
    | undefined;
  /** The (i) of a module's file: its summary, in a popover off `anchor`. */
  readonly onModuleSummary?:
    | ((node: WireNode, named: string, anchor: HTMLElement) => void)
    | undefined;
  /** A double click on the row: open what the node holds. */
  readonly onOpenContent: (node: WireNode) => void;
  readonly onChoose: (node: WireNode) => void;
  readonly onToggleMe: (node: MEANode) => void;
  readonly onChooseMe: (node: MEANode) => void;
  /** A double click on an ME row: its bytes opened as a fragment; false for a row with none. */
  readonly onOpenMe: (node: MEANode) => boolean;
  readonly onMenu: (event: React.MouseEvent, node: WireNode) => void;
}) {
  const node = row.node;
  const style = { top: index * ROW_HEIGHT };
  const alternate = index % 2 === 1 ? "" : undefined;
  // Where the motion finds the row; a row that is going is under every other, takes no pointer
  // and is not read out.
  const motionAttrs = exiting
    ? { "data-motion": "under", "data-motion-exit": "", "aria-hidden": true }
    : { [ROW_KEY_ATTRIBUTE]: row.key };
  // As much as the triangle's square reaches back over (`.uefi-twist`), so it starts at the row's edge.
  const indent = { paddingLeft: `${row.depth * INDENT + 4}px` };

  // A row of the ME sub-tree: its name in the Name column and nothing in the
  // two beside it. The ME tree is a semantic tree, not a structural one, and
  // has no UEFI type or subtype to show; what it would put there — the hex
  // `offset · size` — is in the detail's heading instead (`meDetailTitle`).
  //
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.text
  if (row.me !== undefined) {
    const me = row.me;
    const hasMeChildren = me.children.length > 0;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the tree handles the keys
      <div
        className="uefi-row tool-marked-row"
        role="treeitem"
        tabIndex={-1}
        aria-level={row.depth + 1}
        aria-selected={isSelected}
        {...(hasMeChildren ? { "aria-expanded": isOpen } : {})}
        data-selected={isSelected ? "" : undefined}
        data-alt={alternate}
        // A section that holds nothing reads grey — the whole row, name
        // included: it is a place in the layout rather than something to go and
        // look at, and the ME Analyzer draws it the same way.
        data-empty={me.isEmptySection ? "" : undefined}
        title={rowMarkTitle(marks)}
        {...rowPaintAttrs(marks, showsMarkings)}
        style={style}
        {...motionAttrs}
        onClick={() => onChooseMe(me)}
        // An ME row opens through the ME tree; a group row opens nothing and
        // folds or unfolds, as it does in the ME Analyzer.
        // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openContent
        onDoubleClick={(event) => {
          if ((event.target as Element).closest(".uefi-twist") !== null) return;
          if (event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return;
          if (!onOpenMe(me) && hasMeChildren) onToggleMe(me);
        }}
      >
        <span className="uefi-name" style={indent}>
          <button
            type="button"
            className="uefi-twist"
            tabIndex={-1}
            disabled={!hasMeChildren}
            aria-label={isOpen ? L("Collapse") : L("Expand")}
            onClick={(event) => {
              event.stopPropagation();
              onToggleMe(me);
            }}
          >
            {hasMeChildren ? <DisclosureChevron open={isOpen} /> : null}
          </button>
          <RowMarksIcons marks={marks} />
          <span className="uefi-name-text" title={me.subtitle.length > 0 ? me.subtitle : me.title}>
            {me.title}
          </span>
        </span>
        <span className="uefi-type" />
        <span className="uefi-subtype" />
      </div>
    );
  }

  if (node === undefined) {
    return (
      <div
        className="uefi-row"
        role="treeitem"
        tabIndex={-1}
        aria-level={row.depth + 1}
        data-alt={alternate}
        style={style}
        {...motionAttrs}
      >
        <span className="uefi-name" style={indent}>
          <span className="uefi-twist" />
          <span className="uefi-loading">{L("Loading…")}</span>
        </span>
      </div>
    );
  }

  // A branch read to nothing but empty padding has nothing to open on while
  // that padding is hidden. The ME region offers the twist either way: it is
  // not expandable in the UEFI tree, and it opens the ME sub-tree.
  const hasChildren =
    listed(node.children, showsEmptyPadding).length > 0 || node.isExpandable || isMeRegion(node);
  return (
    // The tree takes the keyboard for every row at once (`onKeyDown` above), so
    // a row answers the pointer only.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tree handles the keys
    <div
      className="uefi-row tool-marked-row"
      role="treeitem"
      // Focusable, as a treeitem must be; -1 keeps the tab stop on the tree
      // rather than putting one on every one of a few thousand rows.
      tabIndex={-1}
      aria-level={row.depth + 1}
      aria-selected={isSelected}
      {...(hasChildren ? { "aria-expanded": isOpen } : {})}
      data-selected={isSelected ? "" : undefined}
      data-alt={alternate}
      // Erased padding, free space and an erased pad file read grey, the whole row,
      // the way an empty ME section does — and a record of Insyde's `$DMI` that a later one
      // replaced: it is history, not the value in force.
      data-empty={node.isEmptySpace === true || node.isReplaced === true ? "" : undefined}
      // The row's background and rail in words, so nothing it says is said by
      // colour alone (`Design/ROW_MARKS.md` §2).
      title={rowMarkTitle(marks)}
      {...rowPaintAttrs(marks, showsMarkings)}
      style={style}
      {...motionAttrs}
      onClick={() => onChoose(node)}
      onDoubleClick={(event) => {
        // The triangle folds or unfolds on every click, however quick.
        if ((event.target as Element).closest(".uefi-twist") !== null) return;
        if (event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return;
        onOpenContent(node);
      }}
      onContextMenu={(event) => onMenu(event, node)}
    >
      <span className="uefi-name" style={indent}>
        <button
          type="button"
          className="uefi-twist"
          tabIndex={-1}
          disabled={!hasChildren}
          aria-label={isOpen ? L("Collapse") : L("Expand")}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(node, event.altKey);
          }}
        >
          {hasChildren ? <DisclosureChevron open={isOpen} /> : null}
        </button>
        <RowMarksIcons marks={marks} />
        <span className="uefi-name-text" title={node.guid ?? named}>
          {named}
        </span>
        <RowCodeBadge marks={marks} />
        <ToolPanelOriginBadge origin={marks?.origin} />
        {marks?.moduleInfo === true && isECImageNode(node) && onECImageInfo !== undefined ? (
          <ECImageInfoMark
            inert={exiting === true}
            onOpen={(anchor) => onECImageInfo(node, named, anchor)}
          />
        ) : null}
        {marks?.moduleInfo === true && !isECImageNode(node) && onModuleSummary !== undefined ? (
          <ModuleSummaryInfoMark
            inert={exiting === true}
            onOpen={(anchor) => onModuleSummary(node, named, anchor)}
          />
        ) : null}
      </span>
      <span className="uefi-type" title={node.typeText}>
        {node.typeText}
      </span>
      <span className="uefi-subtype" title={node.subtypeText}>
        {node.subtypeText}
      </span>
    </div>
  );
}

/**
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule.identifier
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule.title
 */
export const uefiStructureTool: ToolModule = {
  id: "dev.maxik.tool.uefi-structure",
  // Resolved on every access: the page can switch language while the panel is
  // open, and a name computed once at import would go stale.
  get title() {
    return L("UEFI Structure");
  },
  summary: "The image as a tree: regions, volumes, files and sections.",
  // help: panel.uefi
  helpTopic: TOPIC.toolUEFI,
  View: UefiStructureView,
  encodedState: encodedParked,
  restoredState: decodedParked,
  agentQueries: uefiAgentQueries,
  agentComparisons: uefiAgentComparisons,
  agentEdits: uefiAgentEdits,
  agentLocator: uefiAgentLocator,
  agentActions: uefiAgentActions,
};
