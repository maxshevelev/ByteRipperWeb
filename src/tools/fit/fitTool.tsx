import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analytics } from "@/core/analytics/analytics";
import { TOPIC } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import type { FITProblem } from "@/firmware/fit/fitProblem";
import { fitProblemMessage, fitSeverity } from "@/firmware/fit/fitProblem";
import type { FITReport } from "@/firmware/fit/fitTable";
import type { ProtectedRangeKind, ProtectedRanges } from "@/firmware/uefi/protectedRanges";
import {
  askFirmwareProtectedRanges,
  editPaneFit,
  ensurePaneFirmware,
  firmwareStore,
  fixPaneFitChecksum,
  heldPaneFit,
  paneFitFile,
  readPaneFit,
} from "@/state/firmwareStore";
import { useLargeDetailOf, useLargeDetailReturningTo } from "@/state/largeDetailStore";
import {
  cancelMicrocodeCatalogue,
  downloadMicrocode,
  loadMicrocodeCatalogue,
  microcodeCatalogueMessage,
  microcodeCatalogueStore,
  microcodeDownloadMessage,
} from "@/state/microcodeCatalogueStore";
import type { ToolSessionState } from "@/state/parkedToolState";
import { processorTablesStore, refreshProcessorTables } from "@/state/processorTablesStore";
import type { ContentStamp } from "@/state/toolEdits";
import { useStore } from "@/state/useStore";
import { paneState } from "@/state/workspaceStore";
import { clearZones, publishZones } from "@/state/zoneStore";
import { fitAgentEdits, fitAgentQueries } from "@/tools/fit/agent/fitAgentModule";
import { FitProcessorsPopover, ProcessorsInfoMark } from "@/tools/fit/FitProcessorsPopover";
import { changeMicrocode } from "@/tools/fit/fitChange";
import { FIT_COLUMNS, FIT_MIN_WIDTH, fittedColumnWidths } from "@/tools/fit/fitColumns";
import {
  EMPTY_DISPLAY,
  type FITDisplay,
  type FITDisplayRow,
  type FITRowCommand,
  fitCommandTitle,
  fitDisplay,
  keepingTheOutline,
  offsetToGoTo,
  protecting,
  ratingLatest,
  rowCommands,
  rowIndexOfZone,
  rowKey,
  TABLE_ZONE_ID,
  zoneToFocus,
} from "@/tools/fit/fitDisplay";
import {
  cpuidLines,
  type FITOutlineItem,
  type FITOutlineOpenings,
  type FITOutlineRow,
  fitOutlineRows,
  isChoosable,
  NO_OPENINGS,
  outlineItemId,
  outlineItemKey,
  withOpening,
} from "@/tools/fit/fitOutline";
import { FIT_ROW_MARKS, fitRowMarks, verdict } from "@/tools/fit/fitRowMarks";
import { cpuidsText, FIT_TOOL_ID } from "@/tools/fit/fitText";
import { MicrocodeForm, type MicrocodeFormStatus } from "@/tools/fit/MicrocodeForm";
import { entryFileName, type MicrocodeCatalogueEntry } from "@/tools/fit/microcodeCatalogue";
import { cpuidsOf, type MicrocodeFormMode } from "@/tools/fit/microcodeFormModel";
import type { FITProcessorGroup } from "@/tools/fit/processorNames";
import { field, type NodeDetail } from "@/tools/toolDetail";
import type { ToolContext, ToolModule } from "@/tools/toolModule";
import { takeKeyboard, useToolNavigation } from "@/tools/toolNavigation";
import { useParkedToolState } from "@/tools/toolParkedState";
import type { ToolRowMarks } from "@/tools/toolRowMarks";
import { useZoneSelection } from "@/tools/toolZoneSelection";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { PaneDivider } from "@/ui/shell/PaneDivider";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { detailSplitProps, useFocusLeavesFold } from "@/ui/toolPanel/detailFold";
import { RowMarkIcon } from "@/ui/toolPanel/RowMarkIcon";
import { RowMarksIcons, rowMarkTitle, rowPaintAttrs } from "@/ui/toolPanel/RowMarks";
import { roomTarget, rowTopIn, useRoomBeforeOpening } from "@/ui/toolPanel/roomBeforeOpening";
import { ToolDetail, toggleLargeDetailByUser } from "@/ui/toolPanel/ToolDetail";
import { ToolRowMarksLegend, useShowsMarkings } from "@/ui/toolPanel/ToolRowMarksLegend";
import { ROW_KEY_ATTRIBUTE, useTreeMotion } from "@/ui/toolPanel/treeMotion";
import type { FitEditRequest, WireNode, WireProtectedRange } from "@/workers/protocol";

type FitEdit = FitEditRequest["edit"];

/**
 * FIT Table: what the Firmware Interface Table names, read as things rather
 * than as addresses.
 *
 * Laid out as upstream's `FITToolViewController`: the table's name, which a
 * click takes the dump to; its entries above the detail of the row in focus,
 * with a divider between them the reader moves; what is wrong with the table
 * under both, as plain lines; the one button; and the notice line. Neither half
 * decides anything: `fitDisplay` builds the rows, the detail and the zones from
 * the report, and this lays out what it says.
 *
 * Ported from `Modules/FITTool/FITToolUI`.
 */

/** How many findings are shown before the list scrolls. */
const MAX_PROBLEM_ROWS = 8;

const DEFAULT_TABLE_SHARE = 2 / 3;
const TABLE_SHARE_KEY = "byteripper.fitTableShare";

/**
 * The panel's name in the legend's remembered states. Upstream's, so a reader
 * who has made the same choice in both editions keeps it.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.legend
 */
const FIT_PANEL = "FIT";

function storedTableShare(): number {
  try {
    const raw = localStorage.getItem(TABLE_SHARE_KEY);
    const parsed = raw === null ? Number.NaN : Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 && parsed < 1 ? parsed : DEFAULT_TABLE_SHARE;
  } catch {
    return DEFAULT_TABLE_SHARE;
  }
}

/**
 * What a parked session hands back: the row the user was looking at, and which
 * zone of it was in front — the row itself, what it points at, or the table.
 * The reading is worth doing again — it is a handful of lookups over the pane's
 * own tree — and a tree of thousands of nodes per parked tool-module is how an
 * app comes to hold four copies of an image it is not showing.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITParkedState
 */
interface Parked {
  /** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITParkedState.focus */
  readonly focus: number | undefined;
  /** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITParkedState.focusZone */
  readonly focusZone: string | undefined;
}

/**
 * The state handed back by a previous session of this tool, as this tool keeps
 * it — or nothing, when there is none of that shape.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.restore
 */
function restoredParked(state: ToolSessionState | undefined): Parked | undefined {
  const held = state as Partial<Parked> | undefined;
  if (held === undefined) return undefined;
  if (held.focus !== undefined && typeof held.focus !== "number") return undefined;
  if (held.focusZone !== undefined && typeof held.focusZone !== "string") return undefined;
  return { focus: held.focus, focusZone: held.focusZone };
}

/** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITParkedState */
function encodedParked(state: ToolSessionState): string | undefined {
  const parked = restoredParked(state);
  return parked === undefined ? undefined : JSON.stringify(parked);
}

/** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolModule.restoredState */
function decodedParked(data: string): ToolSessionState | undefined {
  try {
    const held: unknown = JSON.parse(data);
    return typeof held === "object" && held !== null ? restoredParked(held) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.loadView
 * @upstream-differs a React component: its render and effects are the session and its view controller
 */
/**
 * The ranges as the marks want them: the wire carries what a panel shows, and
 * the placement rule wants the ranges and their kinds.
 *
 * @web-only the ranges are read in the worker and crossed as a message; upstream
 * hands the display the value itself.
 */
function domainRanges(
  ranges: readonly WireProtectedRange[] | undefined
): ProtectedRanges | undefined {
  if (ranges === undefined) return undefined;
  return {
    ranges: ranges.map((one) => ({
      kind: one.kind as ProtectedRangeKind,
      range: one.range === undefined ? undefined : { start: one.range[0], end: one.range[1] },
      digests: [],
      source: { start: one.source[0], end: one.source[1] },
      verdict: { kind: "unchecked" as const },
    })),
    obbDigests: [],
    diagnostics: [],
  };
}

function FitToolView({ context }: { readonly context: ToolContext }) {
  const pane = context.pane;
  const firmware = useStore(firmwareStore).panes[pane];
  const catalogue = useStore(microcodeCatalogueStore);
  /**
   * The processor tables the CPUID lines and their ⓘ read: the repository's,
   * and a table already on screen names its processors again when newer ones
   * land.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.tablesWatch
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.tablesChanged
   */
  const processorTables = useStore(processorTablesStore);
  // The split this panel's details fold out of; the card open over another panel leaves it be.
  const detailSplit = useRef<HTMLDivElement>(null);
  const detailLarge = useLargeDetailOf(detailSplit);
  // The card flying back into the details: they stay unfolded under it until it lands.
  const detailReturning = useLargeDetailReturningTo(detailSplit);
  const park = restoredParked(context.restored);
  /**
   * The table on screen. The pane kept the one this panel last read, and no edit
   * has dropped it: it is what a reading would find, so the panel opens on it,
   * with no "Reading…" in between and no read behind it.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.start
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.tableProvider
   */
  const [held] = useState(() => heldPaneFit(pane));
  const [report, setReport] = useState<FITReport | undefined>(held);
  const [focus, setFocus] = useState<number | undefined>(park?.focus);
  /**
   * The zone the outline is on — the row the user picked, what that row points
   * at, or the table itself.
   *
   * Kept beside `focus` because the row alone does not say which of them it is:
   * "go to the offset" moves the outline from a row to the component it points
   * at, and both are the same row's. Every display but the ones the three
   * setters below build carries the *row* in focus, so a re-read read from the
   * row key alone would slide the outline back — and the dump, which the shell
   * keeps bringing to whatever is in focus, would follow it out of what the
   * user was looking at.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.focusZone
   */
  const [focusZone, setFocusZone] = useState<string | undefined>(park?.focusZone);
  /** The whole table in focus, as a click on its name puts it. */
  const tableFocused = focusZone === TABLE_ZONE_ID;
  const [busy, setBusy] = useState(false);
  const [tableShare, setTableShare] = useState(storedTableShare);
  /**
   * How much room the list has for its columns, watched so the table follows a
   * panel the reader is dragging narrower or wider. `clientWidth` and not the
   * border box: it is the room inside the scroller, less whatever a vertical
   * scrollbar is taking.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.fitColumnsToThePanel
   */
  const [listWidth, setListWidth] = useState(0);
  const observerRef = useRef<ResizeObserver | null>(null);
  /** The table's scroller, which takes the keyboard. */
  const listElement = useRef<HTMLDivElement | null>(null);
  // The details folding away with the keyboard in them hand it to the table.
  useFocusLeavesFold(detailSplit, () => listElement.current?.focus());
  const listRef = useCallback((element: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    listElement.current = element;
    if (element === null) return;
    setListWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setListWidth(element.clientWidth));
    observer.observe(element);
    observerRef.current = observer;
  }, []);
  /**
   * The width the table draws at: its one column takes the panel's width, down
   * to its floor.
   */
  const drawnWidths = useMemo(() => fittedColumnWidths(FIT_COLUMNS(), {}, listWidth), [listWidth]);
  /**
   * What the reader has opened and closed in the outline — kept across a
   * re-read, a zoom and an edit; a file replaced in the pane opens afresh.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.expandedKinds
   */
  const [openings, setOpenings] = useState<FITOutlineOpenings>(NO_OPENINGS);
  /**
   * The processors' popover a CPUID's `ⓘ` opened, and the `ⓘ` it hangs from —
   * one at a time: the next one closes it.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.processorsPopover
   */
  const [processors, setProcessors] = useState<
    { readonly group: FITProcessorGroup; readonly anchor: HTMLElement } | undefined
  >(undefined);
  const closeProcessors = useCallback(() => setProcessors(undefined), []);
  /**
   * Whether the table paints its rows — the legend's Show Markings switch,
   * which is remembered beside the legend's own state.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.legend
   */
  const [showsMarkings, setShowsMarkings] = useShowsMarkings(FIT_PANEL);
  /** The microcode form, and what it was opened for — or nothing when it is shut. */
  const [form, setForm] = useState<MicrocodeFormMode | undefined>(undefined);
  /**
   * The file the form was opened over: a row's number is of that file, and the microcode takes a
   * while to arrive. The document alone, since the change is planned over the file as it is then.
   *
   * @web-only upstream's form is a sheet on the document's window, which no other file can come into
   */
  const formFile = useRef<ContentStamp | undefined>(undefined);
  const noteFormFile = useCallback(() => {
    const document = paneState(pane)?.document;
    formFile.current = document === undefined ? undefined : { document };
  }, [pane]);
  /** What the form's line says about a fetch the panel is making for it. */
  const [formStatus, setFormStatus] = useState<MicrocodeFormStatus | undefined>(undefined);
  /**
   * The line the panel answers the user in: what an edit did, or why it would
   * not. A refusal is red.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.say
   */
  const [notice, setNotice] = useState<{ text: string; problem: boolean } | undefined>(undefined);
  /**
   * Whether the line is one put there in answer to something the user did. Every
   * edit is followed by a re-read, and the answer would be wiped by it a moment
   * later, so it survives exactly one: the one its own edit caused.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.noticeAnswersTheUser
   */
  const noticeAnswersTheUser = useRef(false);
  /**
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.fail
   * @upstream-differs no beep: a page may not sound the system's alert, and the red line is what is left of it
   */
  const say = useCallback((text: string, problem = false) => {
    noticeAnswersTheUser.current = true;
    setNotice({ text, problem });
  }, []);
  /** The microcode being fetched for the form, so Cancel can stop it. */
  const download = useRef<AbortController | undefined>(undefined);

  // The image is parsed once for this pane. The table is read against the
  // tree — a row is named by whatever node covers the address it points at —
  // so this has to happen before the reading below, and it is what causes it.
  useEffect(() => {
    void ensurePaneFirmware(context.pane);
    // The zones go when the panel does: a gutter still marking a tool nobody
    // has open is a promise about bytes nothing is watching.
    return () => clearZones(context.pane);
  }, [context.pane]);

  // The catalogue starts loading when the panel opens, as upstream's does: a
  // row's "latest" verdict waits on it, and the wait is said in the notice line
  // with a cancel.
  useEffect(() => {
    loadMicrocodeCatalogue();
  }, []);

  /**
   * The processor tables are the repository's, read when the panel opens (at
   * most once a day) and kept from the last good read.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.loadTheTables
   */
  useEffect(() => {
    void refreshProcessorTables();
  }, []);

  /**
   * What this session would hand back if it ended now: the row in focus and
   * which zone of it was in front.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.parkedState
   */
  useParkedToolState(pane, () => ({ focus, focusZone }));

  /**
   * What the window's navigation history keeps of the panel: the row in focus and the zone the
   * outline is on — the row itself, or what it points at. Back chooses the row again with that
   * zone, without taking the dump anywhere, and gives the table the keyboard.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITNavigationMark
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITNavigationMark.focus
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITNavigationMark.zone
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.navigationMark
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.showNavigationMark
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.focusChoice
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.focusEntries
   */
  useToolNavigation(pane, "dev.maxik.tool.fit", {
    mark: () =>
      focus === undefined && focusZone === undefined ? undefined : { focus, zone: focusZone },
    show: (mark) => {
      const held = mark as { focus?: number | undefined; zone?: string | undefined };
      setFocus(held.focus);
      setFocusZone(held.zone);
    },
    focus: () => takeKeyboard(listElement.current),
  });

  // Read the table whenever the tree changes. It changes twice for the ordinary
  // reason — the parse lands, then a branch somebody opened arrives — and a
  // row's name follows it.
  const roots = firmware?.roots;
  const status = firmware?.status;
  /**
   * Which tree the report in hand was read against.
   *
   * The tree is the table's other half — a row is named by whatever node covers
   * the address it points at — so a report read against the tree before is not
   * an older table, it is a wrong one. Keeping the tree rather than a flag is
   * what lets the render below tell the two apart without waiting for an
   * effect: the effect that re-reads runs *after* the render that first carries
   * the new tree, and a flag set there would leave that one render painting the
   * table of the bytes before.
   *
   * A table the pane kept counts as read against the tree the panel opens on:
   * it is of these bytes, which is all the pane keeps it for, and its names are
   * the ones the last reading found — upstream's panel opens on it as it stands.
   */
  const readAgainst = useRef<readonly WireNode[] | undefined>(
    held === undefined ? undefined : roots
  );
  // The file in the pane was replaced — another opened into it, a revert: the table on
  // screen and the row picked in it describe what is gone, so the panel goes back to
  // how it opens until the new reading lands. An edit keeps both; it is the same file,
  // and the row is held by its zone.
  //
  // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.contentChanged
  const reloads = firmware?.reloads ?? 0;
  const seenReloads = useRef(reloads);
  useEffect(() => {
    if (seenReloads.current === reloads) return;
    seenReloads.current = reloads;
    readAgainst.current = undefined;
    setReport(undefined);
    setFocus(undefined);
    setFocusZone(undefined);
    // Nothing of the last file's opening is kept: its rows open afresh.
    // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.rebuildItems
    setOpenings(NO_OPENINGS);
    setProcessors(undefined);
    clearZones(pane);
  }, [reloads, pane]);
  useEffect(() => {
    if (status !== "ready" || roots === undefined) return;
    // The table in hand was read against this very tree — the one the pane kept.
    if (readAgainst.current === roots) return;
    let current = true;
    void readPaneFit(pane).then((found) => {
      if (!current) return;
      readAgainst.current = roots;
      setReport(found);
      // An answer outlives the one reading its own edit caused, and goes with the next.
      if (noticeAnswersTheUser.current) noticeAnswersTheUser.current = false;
      else setNotice(undefined);
    });
    return () => {
      current = false;
    };
  }, [roots, status, pane]);

  // The protected ranges are read once, when the panel opens: a row is marked
  // by the bytes it points at, and the table's own rows by the table's.
  useEffect(() => {
    if (firmware?.status === "ready") askFirmwareProtectedRanges(pane);
  }, [firmware?.status, pane]);

  // The verdicts ride on top of the display rather than inside the read: a
  // catalogue landing late must change the marks and nothing else. The outline
  // is put back where the user left it last, since a display built from the row
  // key alone would slide it back to the row on every re-read. The processor
  // tables are read by `fitDisplay` itself — the CPUID lines' code names and
  // their ⓘ — so newer ones are a reason to build the display again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the processor tables, as said above
  const display: FITDisplay = useMemo(() => {
    if (report === undefined) return EMPTY_DISPLAY;
    const rated = ratingLatest(fitDisplay(report, focus), catalogue.entries);
    // The protected ranges ride on top the same way: a reading landing late
    // changes the marks and leaves the map where it is.
    const built = protecting(rated, domainRanges(firmware?.protectedRanges?.ranges));
    return keepingTheOutline(built, focusZone);
  }, [report, focus, focusZone, catalogue.entries, firmware?.protectedRanges, processorTables]);

  // Whatever the panel has decided is worth drawing, handed to the shell.
  useEffect(() => {
    if (display.zones.zones.length === 0) clearZones(context.pane);
    else publishZones(context.pane, display.zones);
  }, [display.zones, context.pane]);

  /**
   * Plans the change in the worker, writes it through the document, and says
   * what came of it in a modal: a refusal is a sentence, not a silence, and
   * what was done is said where the work was waited for.
   */
  const runEdit = useCallback(
    async (edit: FitEdit, asked: ContentStamp | undefined) => {
      setBusy(true);
      await changeMicrocode(context, { kind: edit.kind }, (cancelled) =>
        editPaneFit(pane, edit, cancelled, asked)
      );
      setBusy(false);
    },
    [pane, context]
  );

  /**
   * Opens the form on the catalogue, to add. It opens on the whole Intel list,
   * with the image's own CPUIDs one checkbox away. A catalogue that failed to
   * arrive is asked for again: the form is on screen, and the list is what it
   * is for.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.addMicrocode
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onAddMicrocode
   */
  const openAdd = useCallback(() => {
    noteFormFile();
    setFormStatus(undefined);
    setForm({ kind: "add", cpuidsInTheImage: cpuidsOf(display.rows) });
    loadMicrocodeCatalogue();
  }, [display.rows, noteFormFile]);

  /**
   * The row's "Replace Microcode": the same form, named for replacing, its
   * narrowing the row's own CPUID. The replacement need not be that CPUID — the
   * row, not the processor, is what changes — so it opens on the whole list.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.replaceMicrocode
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onReplaceMicrocode
   */
  const openReplace = useCallback(
    (index: number) => {
      noteFormFile();
      const row = display.rows.find((one) => one.index === index && !one.isBackup);
      setFormStatus(undefined);
      setForm({
        kind: "replace",
        index,
        targetCpuids: new Set(row?.cpuids ?? []),
        targetCpuidText:
          row === undefined || row.cpuids.length === 0 ? undefined : cpuidsText(row.cpuids),
      });
      loadMicrocodeCatalogue();
    },
    [display.rows, noteFormFile]
  );

  /** @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.onCancel */
  const closeForm = useCallback(() => {
    download.current?.abort();
    download.current = undefined;
    setForm(undefined);
    setFormStatus(undefined);
  }, []);

  /**
   * A microcode picked in the form: fetched — the form says so while it is —
   * then the form closes and the change is planned and written as one step. A
   * fetch that fails says why in the form, which stays up.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.replaceMicrocode
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.onAdd
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.onReplace
   */
  const pickFromCatalogue = useCallback(
    (entry: MicrocodeCatalogueEntry) => {
      const mode = form;
      if (mode === undefined) return;
      download.current?.abort();
      const controller = new AbortController();
      download.current = controller;
      setFormStatus({
        text: L("Fetching %1$@…", entryFileName(entry)),
        busy: true,
        problem: false,
      });
      downloadMicrocode(entry, controller.signal)
        .then((component) => {
          if (download.current !== controller) return;
          closeForm();
          void runEdit(
            editFor(mode, component, L("CPUID %1$@", entry.cpuidText)),
            formFile.current
          );
        })
        .catch((error: unknown) => {
          if (download.current !== controller || controller.signal.aborted) return;
          download.current = undefined;
          setFormStatus({ text: microcodeDownloadMessage(error), busy: false, problem: true });
        });
    },
    [form, closeForm, runEdit]
  );

  /**
   * The way in without a network, and for a microcode the collection does not
   * have. When the form opened to replace a row, the file goes to that row.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.onChooseFile
   */
  const chooseFileForForm = useCallback(() => {
    const mode = form;
    if (mode === undefined) return;
    // The kinds upstream offers; the header is the real check. Read whole: the editor checks
    // the header and the checksum before anything is written, which means holding all of it.
    void context.requestFile(["bin", "mcu", "dat"]).then((file) => {
      if (file === undefined) return;
      closeForm();
      void runEdit(editFor(mode, file.bytes, file.name), formFile.current);
    });
  }, [form, closeForm, runEdit, context]);

  /**
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.goToOffset
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.removeMicrocode
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.fixChecksum
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onGoToTarget
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onRemoveMicrocode
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onGoToProblem
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onFixChecksum
   * @upstream-differs one dispatcher over the row's commands, rather than a method per command
   */
  const run = useCallback(
    (command: FITRowCommand) => {
      switch (command.kind) {
        case "goToOffset": {
          const row = display.rows.find((one) => offsetToGoTo(one) === command.offset);
          const range = row?.targetRange;
          // The reader's own move, from a row to what it points at: a step of the history.
          // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.goToOffset
          context.noteNavigationStep();
          context.reveal(command.offset, range?.end ?? command.offset + 16, false);
          if (row !== undefined) {
            // Nothing is *selected*: an active outline says "this is what you
            // asked for" without touching a selection the user may be
            // part-way through. The publish that moves it is the effect's, off
            // the display built from these two.
            setFocus(rowKey(row));
            setFocusZone(zoneToFocus(row));
          }
          return;
        }
        case "fixChecksum": {
          const fix = display.checksumFix;
          if (fix === undefined || report === undefined) return;
          void fixPaneFitChecksum(pane, report, fix).then((problem) => {
            if (problem !== undefined) {
              say(problem, true);
              return;
            }
            say(
              // @upstream-differs Undo rather than ⌘Z: the key is the platform's
              `${
                fix.writes.length > 1
                  ? L("Checksum written, in the Top Swap backup's table too.")
                  : L("Checksum written.")
              } ${L("Undo takes it back.")}`
            );
          });
          return;
        }
        case "replaceMicrocode":
          // The microcode is chosen first and the plan made after: a refusal
          // read before choosing anything says nothing about the choice.
          openReplace(command.index);
          return;
        case "removeMicrocode":
          // The row is of the file its table was read of.
          void runEdit(
            { kind: "remove", index: command.index },
            report === undefined ? undefined : paneFitFile(report)
          );
          return;
      }
    },
    [display, report, context, pane, runEdit, openReplace, say]
  );

  /**
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onSelect
   */
  const choose = useCallback((row: FITDisplayRow) => {
    setFocus(rowKey(row));
    setFocusZone(row.zoneId);
    // Publishing the focus is what moves the outline, and the shell brings the
    // zone on screen by itself: going to what the row points at is the
    // double-click and the menu's command.
  }, []);

  /**
   * The table's name: the dump goes to the whole table, and no row is in focus.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.showTable
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onSelectTable
   */
  const chooseTable = useCallback(() => {
    const table = display.allZones.find((zone) => zone.id === TABLE_ZONE_ID);
    if (table === undefined) return;
    context.noteNavigationStep();
    setFocus(undefined);
    setFocusZone(TABLE_ZONE_ID);
    context.reveal(table.start, table.end, false);
  }, [display.allZones, context]);

  /**
   * The zone the user picked in the dump, brought to the front: the row it
   * stands for selected, and the description beside it following.
   *
   * The zone id is kept as it arrived rather than resolved to a row, since the
   * outline sits on what the row points at as often as on the row — and both
   * are the same row's. Only the panel moves: the bytes are already selected,
   * and the dump is where the reader is standing.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.zoneSelected
   */
  const zonePicked = useCallback((zoneId: string) => {
    setFocus(rowIndexOfZone(zoneId));
    setFocusZone(zoneId);
  }, []);
  useZoneSelection(pane, zonePicked);

  /** The outline's visible rows: the entries, what a microcode opens into, Add, the heading. */
  const outline = useMemo(() => fitOutlineRows(display, openings), [display, openings]);
  // A microcode opens and shuts in motion, as a branch of the UEFI tree does: the rows below
  // slide, its CPUID lines fade in or out under them. Those lines are as tall as there are
  // CPUIDs, so the motion places every row where it was measured, not by its index.
  const tableRef = useRef<HTMLTableElement | null>(null);
  const motion = useTreeMotion(outline, outlineRowKey, tableRef, ROW_HEIGHT, listElement);
  /** Room made before a microcode opens near the table's end (`roomBeforeOpening.ts`). */
  const room = useRoomBeforeOpening(listElement);

  /**
   * The outline row that reads as chosen: the entry in focus.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.show
   */
  const selectedId =
    focus === undefined || tableFocused ? undefined : outlineItemId({ kind: "entry", key: focus });

  /** The entry a row of the outline stands for: its own, or its microcode's. */
  const entryOf = useCallback(
    (item: FITOutlineItem): FITDisplayRow | undefined => {
      const key = outlineItemKey(item);
      return key === undefined ? undefined : display.rows.find((row) => rowKey(row) === key);
    },
    [display.rows]
  );

  /**
   * An entry of the outline chosen. The CPUIDs under a microcode, the heading
   * and Add's row are not chosen.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.selectionDidChange
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.outlineViewSelectionDidChange
   */
  const chooseItem = useCallback(
    (item: FITOutlineItem, byClick: boolean) => {
      if (!isChoosable(item)) return;
      const entry = entryOf(item);
      if (entry === undefined) return;
      // A click is the reader's choice, and a step for the history; the arrow
      // keys walking the rows are not (`onWillChoose`).
      // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.onWillChoose
      if (byClick) context.noteNavigationStep();
      choose(entry);
    },
    [entryOf, context, choose]
  );

  /**
   * A row opened or closed by the reader.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.noteExpansion
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.outlineViewItemDidExpand
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.outlineViewItemDidCollapse
   */
  const toggle = useCallback(
    (row: FITOutlineRow) => {
      if (!row.expandable) return;
      // From the openings as they are when it runs, not as the row was drawn.
      const flip = () =>
        setOpenings((now) => withOpening(now, row.item, now.has(outlineItemId(row.item))));
      // An opening that waits for its scroll opens, whatever opened or shut the row meanwhile —
      // as the ME tree's: a second click on a row still drawn closed asks for it open too.
      const openIt = () => setOpenings((now) => withOpening(now, row.item, true));
      const element = listElement.current;
      const line = element?.querySelector<HTMLElement>(
        `[${ROW_KEY_ATTRIBUTE}="${CSS.escape(row.id)}"]`
      );
      const entry = entryOf(row.item);
      if (row.isOpen || element === null || line === null || line === undefined || !entry) {
        flip();
        return;
      }
      // What a microcode opens into: the plate of its CPUIDs, a line each.
      const childrenHeight = cpuidLines(entry).length * CPUID_LINE_HEIGHT + CPUID_PLATE_PADDING;
      room.openWithRoom({
        target: roomTarget({
          scrollTop: element.scrollTop,
          clientHeight: element.clientHeight,
          headerHeight: element.querySelector<HTMLElement>("thead")?.offsetHeight ?? 0,
          rowTop: rowTopIn(element, line),
          rowHeight: line.offsetHeight,
          childrenHeight,
        }),
        room: childrenHeight,
        open: openIt,
      });
    },
    [entryOf, room.openWithRoom]
  );

  /**
   * A CPUID's `ⓘ`: the processors behind it, in a popover off the `ⓘ`.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.showProcessors
   */
  // help: fit.processors
  const showProcessors = useCallback(
    (key: number, group: number, anchor: HTMLElement) => {
      const found = display.rows.find((row) => rowKey(row) === key)?.processorGroups[group];
      setProcessors(found === undefined ? undefined : { group: found, anchor });
    },
    [display.rows]
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const choosable = outline.filter((row) => isChoosable(row.item));
      const at = choosable.findIndex((row) => row.id === selectedId);
      const here = choosable[at];
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step !== 0) {
        const next = choosable[at < 0 ? 0 : Math.min(choosable.length - 1, Math.max(0, at + step))];
        if (next !== undefined) chooseItem(next.item, false);
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        // As in an outline: right opens the row, left closes it.
        if (here === undefined || !here.expandable) return;
        if (here.isOpen === (event.key === "ArrowRight")) return;
        toggle(here);
      } else if (event.key === " ") {
        // Space on the row in focus opens the details in the large view, and closes it
        // again.
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (!toggleLargeDetailByUser(here !== undefined, event.currentTarget, countDetailsExpand)) {
          return;
        }
      } else if (event.key === "Enter") {
        const row = here === undefined ? undefined : entryOf(here.item);
        if (row !== undefined) run({ kind: "goToOffset", offset: offsetToGoTo(row) });
      } else {
        return;
      }
      event.preventDefault();
    },
    [outline, selectedId, chooseItem, toggle, entryOf, run]
  );

  const changeTableShare = useCallback((share: number) => {
    setTableShare(share);
    try {
      localStorage.setItem(TABLE_SHARE_KEY, String(share));
    } catch {
      // A private window may refuse to store it; the split still applies here.
    }
  }, []);

  const message = microcodeCatalogueMessage(catalogue);
  // The form's line while its list is not there yet: the listing being fetched,
  // or why it could not be — red, because the form is where the user is looking.
  const formLine: MicrocodeFormStatus | undefined =
    formStatus ??
    (catalogue.entries.length > 0
      ? undefined
      : catalogue.status === "loading"
        ? { text: L("Fetching the list from github.com…"), busy: true, problem: false }
        : message !== undefined
          ? { text: message, busy: false, problem: true }
          : undefined);
  const shownDetail: NodeDetail = {
    title: display.detail.title,
    // The FIT table's own field carries a flag, as upstream's does; the shared
    // detail carries a tone, and a problem is the `bad` one.
    fields: display.detail.fields.map((one) => field(one.label, one.value, one.isProblem)),
    tables: [],
  };

  // The image the table is read against is the pane's, and it may never
  // arrive: a parse can fail, and a panel that waited for a tree that is not
  // coming would wait for ever while its own reason for stopping sat unread
  // one branch below. So the failure is asked about first, and the wait after
  // it — which is upstream's order too, where a tree that cannot be got ends
  // the reading, empties the display and says so.
  // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.reparse
  // @upstream-differs upstream's "Reading…" is a line in the notice row with an
  // indeterminate bar beside it, and the table's own empty display stays
  // standing behind them; here the panel has nothing to lay out until the table
  // is read, so the wait is the panel — and it carries the parse's fraction,
  // the line the UEFI panel shows while it reads.
  const imageStatus = firmware?.status;
  if (imageStatus === "failed") {
    return <div className="tool-empty">{firmware?.problem ?? L("Could not read the file.")}</div>;
  }
  // Two waits wear the one line upstream gives them: the pane's parse of the
  // image, and the table's own read against the tree that parse left. Both are
  // asked about, since either can be the one running — and the first is the one
  // with something to measure, `fraction` being the parse's own count.
  //
  // The second is asked as provenance rather than as a flag: the table in hand
  // is the table of this tree or it is nothing, which is the one test that also
  // covers a tree that arrived without the read having started — the edit that
  // re-parses the pane does exactly that, and the render in between would
  // otherwise paint the table of the bytes before.
  const readingImage = imageStatus !== "ready";
  const readingTable = report === undefined || readAgainst.current !== roots;
  if (readingImage || readingTable) {
    return (
      <div className="tool-empty">
        <p>{L("Reading…")}</p>
        {/* Only while the image is coming: once it is in hand the fraction is
            spent, and the table's own read is the few lookups below. */}
        {readingImage ? <progress value={firmware?.fraction ?? 0} max={1} /> : null}
      </div>
    );
  }
  if (report === undefined) {
    return (
      <div className="tool-empty">{firmware?.problem ?? L("That image could not be read.")}</div>
    );
  }

  /** What a row of this display wears, decided once for the table below. */
  const marksOf = rowMarksOf(display);

  return (
    <div className="fit-tool">
      <button
        type="button"
        className="fit-summary"
        data-selected={tableFocused ? "" : undefined}
        title={L("Show the whole table in the dump")}
        onClick={chooseTable}
      >
        {display.summary}
      </button>

      <div
        className="tool-split"
        ref={detailSplit}
        {...detailSplitProps(tableShare, detailLarge, shownDetail, detailReturning)}
      >
        {/* The entries and their legend are one pane of the split: the legend
            takes its room at the pane's bottom edge and the table gives it up,
            so it never covers a row (`Design/ROW_MARKS.md` §6). */}
        <div className="tool-marked-list">
          <div
            className="fit-entries"
            ref={listRef}
            role="treegrid"
            aria-label={L("FIT entries")}
            tabIndex={0}
            data-key-table=""
            onKeyDown={onKeyDown}
          >
            <table className="fit-table" ref={tableRef} style={{ minWidth: FIT_MIN_WIDTH }}>
              <colgroup>
                {FIT_COLUMNS().map((column) => (
                  <col key={column.id} style={{ width: drawnWidths[column.id] ?? column.width }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {FIT_COLUMNS().map((column) => (
                    <th key={column.id} scope="col" className="fit-head">
                      {column.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {outline.map((line) => (
                  <FitOutlineLine
                    key={line.id}
                    line={line}
                    display={display}
                    entry={entryOf(line.item)}
                    selected={line.id === selectedId}
                    marksOf={marksOf}
                    showsMarkings={showsMarkings}
                    addDisabled={busy || context.isReadOnly || display.rows.length === 0}
                    onAdd={() => {
                      // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.addMicrocodeClicked
                      analytics.recordTool(FIT_TOOL_ID, "add_microcode");
                      openAdd();
                    }}
                    onChoose={() => chooseItem(line.item, true)}
                    onInfo={(key, group, anchor) => {
                      // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDPlate.infoClicked
                      analytics.recordTool(FIT_TOOL_ID, "cpuid_info", "panel");
                      showProcessors(key, group, anchor);
                    }}
                    onToggle={() => toggle(line)}
                    motion={{ [ROW_KEY_ATTRIBUTE]: line.id }}
                    onDoubleClick={(row) => {
                      // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.entryDoubleClicked
                      analytics.recordTool(FIT_TOOL_ID, "show_target", "double_click");
                      run({ kind: "goToOffset", offset: offsetToGoTo(row) });
                    }}
                    onContextMenu={(event, row) => {
                      chooseItem(line.item, false);
                      openContextMenu(
                        event,
                        rowCommands(row).map((command) => ({
                          label: fitCommandTitle(command),
                          // A command that changes the table stands down while
                          // an edit is being planned — greyed, not gone.
                          disabled:
                            busy &&
                            (command.kind === "replaceMicrocode" ||
                              command.kind === "removeMicrocode" ||
                              command.kind === "fixChecksum"),
                          onSelect: () => {
                            countMenuCommand(command);
                            run(command);
                          },
                        }))
                      );
                    }}
                  />
                ))}
                {/* The lines of a microcode that shut, where they stood, fading under the
                    rows that slide up over them — after every row on screen, so the
                    rows' alternating colour is not counted through them. */}
                {motion.exiting.map((gone) => (
                  <FitOutlineLine
                    key={`exit:${gone.key}`}
                    line={gone.row}
                    display={display}
                    entry={entryOf(gone.row.item)}
                    selected={false}
                    marksOf={marksOf}
                    showsMarkings={showsMarkings}
                    addDisabled
                    onAdd={() => {}}
                    onChoose={() => {}}
                    onInfo={() => {}}
                    onToggle={() => {}}
                    motion={exitingMotion(gone.index, gone.top)}
                    onDoubleClick={() => {}}
                    onContextMenu={() => {}}
                  />
                ))}
              </tbody>
            </table>
            {/* Room below the end while the table scrolls to where a microcode's CPUIDs will be. */}
            {room.reserve > 0 && <div aria-hidden="true" style={{ height: room.reserve }} />}
          </div>

          <ToolRowMarksLegend
            panel={FIT_PANEL}
            marks={FIT_ROW_MARKS.legendMarks}
            showsMarkings={showsMarkings}
            onShowsMarkingsChange={setShowsMarkings}
          />
        </div>

        <PaneDivider
          layout="stacked"
          fraction={tableShare}
          onChange={changeTableShare}
          initial={DEFAULT_TABLE_SHARE}
          label={L("Resize the detail")}
        />

        <ToolDetail
          onFocusTable={() => listElement.current?.focus()}
          onLargeOpenedByUser={countDetailsExpand}
          subject={focus === undefined || tableFocused ? undefined : String(focus)}
          detail={shownDetail}
          placeholder={L("Select a row to see what it is.")}
          // @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.renderDetail
        />
      </div>

      {/* The findings as plain lines under the table, each wrapped onto as many
          lines as it takes, as tall as they are up to eight lines' worth, and
          absent when the table checks out. A double-click takes the dump to
          what a line is about. */}
      {display.problems.length === 0 ? null : (
        <ul className="fit-problems" style={{ maxHeight: `${MAX_PROBLEM_ROWS * 22}px` }}>
          {display.problems.map((problem) => (
            <li
              key={`${problem.inBackup === true ? "backup:" : ""}${problemKey(problem)}`}
              data-severity={fitSeverity(problem.detail)}
              onDoubleClick={() => {
                if (problem.offset === undefined) return;
                // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.goToProblem
                context.noteNavigationStep();
                context.reveal(problem.offset, problem.offset + 1);
              }}
            >
              {fitProblemMessage(problem)}
            </li>
          ))}
        </ul>
      )}

      <footer className="tool-notice">
        {busy ? (
          <>
            <span>{L("Planning the change…")}</span>
            <progress />
          </>
        ) : catalogue.status === "loading" ? (
          <>
            <span>{L("Checking the microcode catalogue…")}</span>
            <button
              type="button"
              className="toolbar-button is-quiet"
              onClick={cancelMicrocodeCatalogue}
            >
              {L("Cancel")}
            </button>
          </>
        ) : notice !== undefined ? (
          <span className="fit-notice" data-problem={notice.problem ? "" : undefined}>
            {notice.text}
          </span>
        ) : message !== undefined ? (
          // Named rather than printed as "it failed": being rate-limited is
          // waited out, being offline means yesterday's copy is the best there
          // is, and a 404 means no amount of waiting helps.
          <>
            <span className="fit-catalogue-problem" data-kind={catalogue.failure?.kind}>
              {message}
            </span>
            <button
              type="button"
              className="toolbar-button is-quiet"
              onClick={() => loadMicrocodeCatalogue()}
            >
              {L("Try Again")}
            </button>
          </>
        ) : null}
      </footer>

      {processors === undefined ? null : (
        <FitProcessorsPopover
          group={processors.group}
          anchor={processors.anchor}
          onClose={closeProcessors}
        />
      )}

      {form === undefined ? null : (
        <MicrocodeForm
          mode={form}
          entries={catalogue.entries}
          status={formLine}
          onPick={pickFromCatalogue}
          onChooseFile={chooseFileForForm}
          onCancel={closeForm}
        />
      )}
    </div>
  );
}

/**
 * One row of the outline: an entry — its marks ahead of its type, the verdict
 * right after the word "Microcode", what it points at after that — the CPUIDs
 * under a microcode, the heading in front of the backup's copy, or the row Add
 * Microcode… sits in.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.outlineView
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.entryCell
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.makeEntryCell
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.addMicrocodeCell
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.headingView
 */
function FitOutlineLine({
  line,
  display,
  entry,
  selected,
  marksOf,
  showsMarkings,
  addDisabled,
  onAdd,
  onChoose,
  onInfo,
  onToggle,
  motion,
  onDoubleClick,
  onContextMenu,
}: {
  readonly line: FITOutlineRow;
  readonly display: FITDisplay;
  readonly entry: FITDisplayRow | undefined;
  readonly selected: boolean;
  readonly marksOf: (row: FITDisplayRow) => ToolRowMarks;
  readonly showsMarkings: boolean;
  readonly addDisabled: boolean;
  readonly onAdd: () => void;
  readonly onChoose: () => void;
  readonly onInfo: (key: number, group: number, anchor: HTMLElement) => void;
  readonly onToggle: () => void;
  /** Where the rows' motion finds the row, or where a row that went is drawn while it fades. */
  readonly motion: LineMotion;
  readonly onDoubleClick: (row: FITDisplayRow) => void;
  readonly onContextMenu: (event: React.MouseEvent, row: FITDisplayRow) => void;
}) {
  const item = line.item;
  if (item.kind === "heading") {
    // The Top Swap backup's copy of the table follows under a heading of its
    // own, which cannot be chosen.
    return (
      <tr className="fit-backup-heading" {...motion}>
        <th scope="colgroup">{display.backupHeading}</th>
      </tr>
    );
  }
  if (item.kind === "addMicrocode") {
    // Where what it adds will go: under the table's last microcode. The row is
    // not chosen and has no menu; the button stands down while an edit is
    // being planned.
    return (
      <tr className="fit-add-row" {...motion}>
        <td>
          <button
            type="button"
            className="toolbar-button"
            disabled={addDisabled}
            onClick={onAdd}
            title={L("Put a microcode in the image and name it in the table")}
          >
            {L("Add Microcode…")}
          </button>
        </td>
      </tr>
    );
  }
  if (entry === undefined) return null;
  if (item.kind === "cpuids") {
    return <FitCpuidLines entry={entry} depth={line.depth} onInfo={onInfo} motion={motion} />;
  }
  const marks = marksOf(entry);
  const shown = verdict(entry.latestState);
  // The version is a real field and it decides how a policy row's address is
  // read, but it is the same 1.00 on almost every row — so it lives where a
  // curious pointer finds it rather than on the line.
  const said =
    entry.targetText.length === 0 ? entry.typeText : `${entry.typeText}   ${entry.targetText}`;
  const title = [said, L("Version %1$@", entry.versionText), rowMarkTitle(marks)]
    .filter((one) => one !== undefined)
    .join("\n");
  return (
    <tr
      className="fit-row tool-marked-row"
      aria-level={line.depth + 1}
      aria-expanded={line.expandable ? line.isOpen : undefined}
      // The backup's rows read quieter: they are there to be compared, and
      // nothing on them is changed on its own.
      data-backup={entry.isBackup ? "" : undefined}
      data-selected={selected ? "" : undefined}
      title={title}
      {...rowPaintAttrs(marks, showsMarkings)}
      {...motion}
      onClick={onChoose}
      onDoubleClick={() => onDoubleClick(entry)}
      onContextMenu={(event) => onContextMenu(event, entry)}
    >
      <td>
        {/* The arrow leads the row, as in the UEFI tree. */}
        <span className="fit-type">
          <button
            type="button"
            className="fit-twist"
            tabIndex={-1}
            disabled={!line.expandable}
            aria-label={line.isOpen ? L("Collapse") : L("Expand")}
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {line.expandable ? <DisclosureChevron open={line.isOpen} /> : null}
          </button>
          {/* The row wears its problem ahead of its name, and a microcode's
              verdict against the catalogue after the word "Microcode", the
              thing the verdict is about; what it points at follows. */}
          <RowMarksIcons marks={marks} size={12} />
          <span className="fit-type-text">{entry.typeText}</span>
          {shown === undefined ? null : (
            <RowMarkIcon mark={shown.mark} size={12} label={shown.toolTip} title={shown.toolTip} />
          )}
          {entry.targetText.length === 0 ? null : (
            <span className="fit-target-text">{entry.targetText}</span>
          )}
        </span>
      </td>
    </tr>
  );
}

/**
 * The CPUIDs a microcode serves, under its row on the table's own background: a
 * line a CPUID — the CPUID, the `ⓘ` right after it, which belongs to that CPUID,
 * and its code names, cut short where the column is narrow. The lines are not
 * rows of the table: they cannot be chosen, and they are text, so a reader
 * selects and copies from them as from any text, across lines too — a copy
 * leaves the `ⓘ` out, which is no text. Under a row of the Top Swap backup's
 * copy everything reads as quietly as that row does.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.cpuidPlate
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDPlate
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDPlate.show
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDTextView
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDTextView.plain
 * @upstream-differs lines of the page's own text with the `ⓘ` a button between them, so the
 * browser's selection and copy are the text view's, and the row's height is its lines'
 */
function FitCpuidLines({
  entry,
  depth,
  onInfo,
  motion,
}: {
  readonly entry: FITDisplayRow;
  readonly depth: number;
  readonly onInfo: (key: number, group: number, anchor: HTMLElement) => void;
  readonly motion: LineMotion;
}) {
  return (
    <tr className="fit-cpuids-row" data-backup={entry.isBackup ? "" : undefined} {...motion}>
      {/* A click in the text is the text's: it does not choose the row above. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the click is only kept from the row */}
      <td onClick={(event) => event.stopPropagation()}>
        <div className="fit-cpuids" style={{ paddingLeft: `${depth * 16 + 16}px` }}>
          {cpuidLines(entry).map((line, group) => (
            <div key={line.cpuid} className="fit-cpuid-line">
              <span className="fit-cpuid-text">{line.cpuid}</span>
              {/* @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDPlate.openInfo */}
              {line.hasInfo ? (
                <ProcessorsInfoMark
                  onOpen={(anchor) => onInfo(rowKey(entry), group, anchor)}
                  // A line fading out is drawn, but is no stop for the keyboard.
                  inert={motion["data-motion-exit"] !== undefined}
                />
              ) : null}
              {line.names.length === 0 ? null : (
                <span className="fit-line-detail">{`  ${line.names}`}</span>
              )}
            </div>
          ))}
        </div>
      </td>
    </tr>
  );
}

/** One row's height, which a row not measured is placed by. */
const ROW_HEIGHT = 21;

/** A CPUID line's height under a microcode, and the plate's padding (`.fit-cpuid-line`). */
const CPUID_LINE_HEIGHT = 20;
const CPUID_PLATE_PADDING = 5;

/** An outline row's key, which the rows' motion follows it by. */
const outlineRowKey = (row: FITOutlineRow): string => row.id;

/** The attributes a line of the outline carries for the rows' motion. */
type LineMotion = React.HTMLAttributes<HTMLTableRowElement> &
  Readonly<Record<`data-${string}`, string | undefined>>;

/**
 * A line that went, drawn where it stood — under every other, out of the pointer's way and of
 * the reader's — in the alternating colour its place gave it, as wide as the table.
 */
function exitingMotion(index: number, top: number): LineMotion {
  return {
    "data-motion": "under",
    "data-motion-exit": "",
    "data-alt": index % 2 === 1 ? "" : undefined,
    "aria-hidden": true,
    style: {
      position: "absolute",
      top,
      left: 0,
      width: "100%",
      display: "table",
      tableLayout: "fixed",
    } as const,
  };
}

/**
 * What a microcode chosen in the form does: goes into the row, or into the table — named in the
 * note after it as the form named it, by the file's name or the catalogue entry's CPUID.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.chooseMicrocodeFile
 */
function editFor(mode: MicrocodeFormMode, component: Uint8Array, describedAs: string): FitEdit {
  return mode.kind === "replace"
    ? { kind: "replaceAt", index: mode.index, component, describedAs }
    : { kind: "addOrReplace", component, describedAs };
}

/**
 * What a row wears besides its text, decided in the pure marks of the table
 * (`Design/ROW_MARKS.md` §5.2): the validator's problems for that row and the
 * badge on a component the IBB is checked against. The verdict is the table's
 * own and is passed to `RowMarksIcons` beside it, in the catalogue's order.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.marks(ofRow:)
 * @upstream Modules/FITTool/Sources/FITTool/FITRowMarks.swift#FITRowMarks.marks
 */
function rowMarksOf(display: FITDisplay): (row: FITDisplayRow) => ToolRowMarks {
  return (row) => fitRowMarks(row, display.problems);
}

/** A problem is identified by what it is about, which is where it points. */
/**
 * The large view of the details opened by the reader, counted in the usage statistics.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.loadView
 */
const countDetailsExpand = () => analytics.recordTool(FIT_TOOL_ID, "details_expand");

/**
 * A row's right-click item, counted in the usage statistics as the reader chose it. Fix Checksum
 * is not one upstream counts.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.goToOffsetClicked
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.replaceMicrocodeFromMenuClicked
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITToolViewController.removeMicrocodeFromMenuClicked
 */
function countMenuCommand(command: FITRowCommand): void {
  switch (command.kind) {
    case "goToOffset":
      analytics.recordTool(FIT_TOOL_ID, "show_target", "menu");
      return;
    case "replaceMicrocode":
      analytics.recordTool(FIT_TOOL_ID, "replace_microcode");
      return;
    case "removeMicrocode":
      analytics.recordTool(FIT_TOOL_ID, "remove_microcode");
      return;
    case "fixChecksum":
      return;
  }
}

const problemKey = (problem: FITProblem): string =>
  `${problem.detail.kind}:${problem.entryIndex ?? -1}:${problem.offset ?? -1}`;

/**
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolModule
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolModule.identifier
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolModule.title
 */
export const fitTool: ToolModule = {
  id: FIT_TOOL_ID,
  // Resolved on every access: the page can switch language while the panel is
  // open, and a name computed once at import would go stale.
  get title() {
    return L("FIT Table");
  },
  summary: "The Firmware Interface Table: what it names, and whether it adds up.",
  // help: panel.fit
  helpTopic: TOPIC.toolFIT,
  View: FitToolView,
  encodedState: encodedParked,
  restoredState: decodedParked,
  agentQueries: fitAgentQueries,
  agentEdits: fitAgentEdits,
};
