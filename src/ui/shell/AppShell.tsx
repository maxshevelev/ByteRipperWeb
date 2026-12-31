import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fileSizeBucket } from "@/core/analytics/analyticsEvent";
import type { DiffEdit } from "@/core/diff/diffEngine";
import { JoinEmpty, type JoinPosition } from "@/core/document/binaryDocument";
import type { FindRange } from "@/core/find/findContent";
import { L } from "@/core/localization/localization";
import type { ByteStorage } from "@/core/storage/byteStorage";
import { ChunkCache } from "@/core/storage/chunkCache";
import { FileBackedStorage } from "@/core/storage/fileBackedStorage";
import { type ShiftingEdit, type ShiftWarning, shiftWarning } from "@/core/text/shiftWarning";
import { inDesktopShell } from "@/platform/desktop/desktopFiles";
import {
  desktopHanded,
  desktopOwnWindows,
  desktopWindowFocus,
  type HandedPaths,
  ownWindowKind,
  takeDropFocus,
} from "@/platform/desktop/desktopWindows";
import { dragCarriesFiles, filesFromDrop } from "@/platform/files/dragDrop";
import { isHandleTimeout } from "@/platform/files/handleAnswer";
import { type OpenedFile, openedFileFrom } from "@/platform/files/openedFile";
import { openFiles } from "@/platform/files/openFile";
import { OpfsScratchStore, sweepOrphanedScratch } from "@/platform/files/opfsScratchStore";
import { operate } from "@/platform/sessions/sessionOperations";
import { restoreAnnotations } from "@/state/agent/agentAnnotationStore";
import { showHandedRange } from "@/state/agent/agentDumpTools";
import { agentService } from "@/state/agent/agentService";
import { agentShell } from "@/state/agent/agentShell";
import { restoringHere, runAgentCallsForHost } from "@/state/agent/agentWindows";
import {
  shareAnnotationsAcrossWindows,
  showHandedAnnotation,
} from "@/state/agent/annotationWindows";
import { toggleBookmarkInPane } from "@/state/bookmarkEditStore";
import { bookmarksStore, restoreBookmarks } from "@/state/bookmarksStore";
import { closeIfPutBack } from "@/state/closingPanels";
import { codeBadge, showsCode, tabCodeScreen } from "@/state/codeScreen";
import { askConfirm, closingUnreturnedPart, closingUnsaved, replacing } from "@/state/confirmStore";
import { diffStore, noteEdit, watchWorkspaceForComparison } from "@/state/diffStore";
import { editStore } from "@/state/editStore";
import { manageFavoritesRequests, restoreFavorites } from "@/state/favoritesStore";
import { openFileAtPath } from "@/state/fileReopen";
import { noteFirmwareOperations } from "@/state/firmwareStore";
import { forgetReopeningInBrowser } from "@/state/forgetReopening";
import { startHelpAddress } from "@/state/helpAddress";
import { askBeforeJoin, type JoinDonor } from "@/state/joinQuestions";
import { forgetPartMinimap, noteMinimapEdit, watchForMinimap } from "@/state/minimapStore";
import { focusDump, noteCaretIfOnScreen, recordJump } from "@/state/navigationStore";
import {
  type OpenPanePlacement,
  type OpenPlan,
  openTogether,
  planFor,
  planHandedFiles,
} from "@/state/openPlacement";
import {
  beginFileDrag,
  draggedPaneId,
  draggedPartId,
  draggedRemotePane,
  endDrag,
  fileDragPresenceChanged,
  notePaneDragCopying,
  paneDragStore,
  type RemoteDraggedPane,
} from "@/state/paneDragStore";
import { PANE_IDS } from "@/state/paneId";
import { watchPartChanges } from "@/state/partChanges";
import {
  partsLinkedAnywhere,
  strandingCloseButton,
  strandingSentence,
  updateInParent,
} from "@/state/partUpdate";
import {
  clearRecentFiles,
  dropRecentFile,
  fileFromRecentHandle,
  recentFilesStore,
  recordRecentFile,
  restoreRecentFiles,
} from "@/state/recentFilesStore";
import {
  barFor,
  closeSearch,
  noteSearchEdit,
  openSearch,
  type PaneResults,
  plateMatch,
  resultsFor,
  type SearchState,
  searchStore,
  useSelectionForFind,
} from "@/state/searchStore";
import { segmentsFor } from "@/state/segmentsStore";
import { languageStore } from "@/state/settingsStore";
import {
  activate as activateToolOn,
  paneClosed,
  panesSwapped,
  sessionOn,
  toolController,
  zoneSelected,
} from "@/state/toolController";
import { forgetTransientMessage, showTransientMessage } from "@/state/transientMessageStore";
import { keyboardIsInTreePanel, openTreeSearch } from "@/state/uefiSearchSettings";
import { undoHooks } from "@/state/undoRouter";
import { watchForUnsavedWork } from "@/state/unsavedWork";
import { startUpdateChecks, until } from "@/state/updateStore";
import { sendSettingsState, startAgentCallSummary } from "@/state/usageReports";
import { recordUsage } from "@/state/usageStatistics";
import { useStore } from "@/state/useStore";
import {
  filesShownElsewhere,
  openOnce,
  openOnceHooks,
  revealOpenFile,
} from "@/state/workspace/openOnce";
import {
  bringPane,
  filesToNewTab,
  followPaneDrag,
  type Handed,
  type HandedPlace,
  panePeer,
  paneToNewTab,
  receiveHandover,
  startPaneTransfer,
} from "@/state/workspace/paneTransfer";
import { parentLinkHost, revealElsewhere } from "@/state/workspace/parentLinks";
import { followProjects, projectsStore } from "@/state/workspace/projectRecords";
import { startShellTab, startShellWorkspace } from "@/state/workspace/shellWorkspace";
import { startWorkspaceRecorder } from "@/state/workspace/workspaceRecorder";
import { restoreWorkspace, whenRestored } from "@/state/workspace/workspaceRestorer";
import {
  canRevertToOriginal,
  closePane,
  closePart,
  duplicatePane,
  editingHooks,
  foldParts,
  frontPane,
  frontSurface,
  isSlot,
  joinIntoPane,
  openEmptyInPane,
  openInPane,
  type PaneId,
  type PaneState,
  type PartId,
  paneIn,
  paneInFront,
  paneState,
  partPane,
  raisePart,
  renamePane,
  reportAlert,
  revertPane,
  type SlotId,
  savePane,
  setActivePane,
  setConfirmShiftingEdits,
  setSplitFraction,
  slotForNewFile,
  swapPanes,
  WORKSPACE_SURFACE,
  windowPanesAreReachable,
  workspaceStore,
} from "@/state/workspaceStore";
import { zoneHooks } from "@/state/zoneStore";
import { zoneStretchContaining, zoneStretches } from "@/tools/zone";
import { CodeScreenTab } from "@/ui/code/CodeScreenTab";
import { CodeScreenView } from "@/ui/code/CodeScreenView";
import { ConfirmDialog } from "@/ui/dialogs/ConfirmDialog";
import { ConfirmHost } from "@/ui/dialogs/ConfirmHost";
import { CutDialog } from "@/ui/dialogs/CutDialog";
import { keyboardToDump } from "@/ui/dialogs/Dialog";
import { FillDialog } from "@/ui/dialogs/FillDialog";
import { GoToDialog } from "@/ui/dialogs/GoToDialog";
import { OperationDialog } from "@/ui/dialogs/OperationDialog";
import { SegmentsDialog } from "@/ui/dialogs/SegmentsDialog";
import { SelectBlockDialog } from "@/ui/dialogs/SelectBlockDialog";
import { selectBlockIn } from "@/ui/dialogs/selectBlockCommand";
import { AppTabDropZone } from "@/ui/drag/AppTabDropZone";
import { dockZoneTakesFiles, zoneTakesOverFileDrag } from "@/ui/drag/appTabDrop";
import {
  dragCarriesPane,
  fragmentDropOutcome,
  isJoin,
  PANE_DROP_NONE,
  type PaneDropOutcome,
  paneDropOutcome,
  type SingleFileDropTarget,
  singleFilePaneDrop,
} from "@/ui/drag/dragDrop";
import {
  NEW_WINDOW_STRIP_HEIGHT,
  NewWindowStrip,
  newWindowStripStore,
  type StripPane,
} from "@/ui/drag/NewWindowStrip";
import {
  type PaneDropOutcomeResolver,
  type PaneDropRegion,
  paneDropRegion,
} from "@/ui/drag/PaneDropBands";
import { SingleFileDrop } from "@/ui/drag/SingleFileDrop";
import { FragmentPanels } from "@/ui/fragments/FragmentPanels";
import { releaseKeyboardFromPanels } from "@/ui/fragments/FragmentPanelView";
import { usePartLink } from "@/ui/fragments/usePartLink";
import { MinimapPanel } from "@/ui/minimap/MinimapPanel";
import { NoteFormDialog } from "@/ui/notes/NoteFormDialog";
import { HexPane } from "@/ui/pane/HexPane";
import { scrollLink } from "@/ui/pane/scrollLink";
import { FindBar, focusFindInput } from "@/ui/search/FindBar";
import { addCut, saveAllPieces, segmentAsks } from "@/ui/segments/segmentCommands";
import { SettingsDialog, type SettingsTab } from "@/ui/settings/SettingsDialog";
import { AppDialogs } from "@/ui/shell/AppDialogs";
import { ContextMenuHost, openContextMenu } from "@/ui/shell/ContextMenu";
import { desktopBridge } from "@/ui/shell/desktopMenu";
import { duplicateWithNote } from "@/ui/shell/duplicateNote";
import { EmptyState } from "@/ui/shell/EmptyState";
import { windowTitle } from "@/ui/shell/emptyWindow";
import { foldOnEscape } from "@/ui/shell/escapeFold";
import { filePaneReveals, jumpInFilePanes, jumpInPanel } from "@/ui/shell/goToJump";
import { ignoredFilesAlert } from "@/ui/shell/ignoredFiles";
import { joinEmptyAlert, joinNote } from "@/ui/shell/joinNote";
import type { MenuEntry } from "@/ui/shell/menuModel";
import { animateSplit, clampFraction, PaneDivider } from "@/ui/shell/PaneDivider";
import type { PanelTab } from "@/ui/shell/panelTab";
import {
  dumpMenu,
  type PaneMenuActions,
  paneFileMenu,
  textMenu,
  type UpdateItem,
} from "@/ui/shell/paneMenus";
import { installPressFocus, selectableText } from "@/ui/shell/pressFocus";
import { AppMenus, Toolbar } from "@/ui/shell/Toolbar";
import { TransientNotice } from "@/ui/shell/TransientNotice";
import { ToolPanel } from "@/ui/toolPanel/ToolPanel";

/**
 * Toolbar, find bar, workspace — and nothing under the panes, because
 * upstream's window ends where the dump ends.
 *
 * The drop target is the window rather than a pane: a person dragging a dump
 * onto an empty app has no pane to aim at, and aiming is not what dropping a
 * file should require. A drop with both slots full replaces the active one.
 */

/**
 * A part's dump, with the link its header draws and the two commands that link
 * carries: Update in Parent, and clicking the link to be shown where the bytes
 * came from. A part let go on a pane of the workspace keeps its link there, as
 * upstream's pane keeps its origin.
 *
 * A component of its own because the link's verdicts read bytes, so they are
 * worked out off the render (`usePartLink`) — and a hook cannot be called from
 * a function the shell runs only while a panel happens to be up.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Wiring.swift#FragmentPanels.wirePaneView
 */
function PartDump({
  headerMenu,
  onUpdateInParent,
  onRevealOrigin,
  onCollapse,
  ...pane
}: Omit<React.ComponentProps<typeof HexPane>, "onHeaderMenu" | "link"> & {
  /** The header's own menu, given what Update in Parent would be called. */
  readonly headerMenu: (update: UpdateItem | undefined) => (MenuEntry | undefined)[];
  readonly onUpdateInParent: () => void;
  readonly onRevealOrigin: () => void;
  readonly onCollapse?: (() => void) | undefined;
}) {
  const link = usePartLink(pane.paneId);
  return (
    <HexPane
      {...pane}
      onCollapse={onCollapse}
      link={
        link === undefined
          ? undefined
          : {
              parentName: link.parentName,
              explanation: link.explanation,
              state: link.state,
              onReveal: onRevealOrigin,
              // The parent is open and holds fewer of these bytes than the part
              // does: the same answer the menu item is enabled by.
              updateOffered: link.update.enabled,
              onUpdate: onUpdateInParent,
              badge: link.badge,
              transforms: link.transforms,
            }
      }
      onHeaderMenu={(event) =>
        openContextMenu(
          event,
          headerMenu(
            link === undefined ? undefined : { ...link.update, onSelect: onUpdateInParent }
          )
        )
      }
    />
  );
}

/** The three ways out of a closing question: put back, close anyway, or not yet. */
type CloseChoice = "confirm" | "other" | "cancel";

/** A stable name for each open document, so a pane remounts for a new one and only then. */
const documentKeys = new WeakMap<object, number>();
let nextDocumentKey = 0;
function documentKey(document: object): number {
  let key = documentKeys.get(document);
  if (key === undefined) {
    key = ++nextDocumentKey;
    documentKeys.set(document, key);
  }
  return key;
}

/** The input types a person types text into, whose menu is the one for editing text. */
const TEXT_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

/**
 * Whether a right-click landed in a place to type, which keeps its own menu. A
 * checkbox or a button is an input too, but the browser's menu over one is the
 * page's — Back, Reload — which is what this application takes away.
 */
function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type);
}

/** Bytes a pane's code screen pointed at, and the document they are bytes of. */
interface PointedBytes {
  readonly document: number;
  readonly range: { readonly start: number; readonly end: number };
}

/** A reveal that leaves a range already on screen where it is: its last byte, with its first. */
interface IfNeeded {
  readonly last: number;
}

export interface RevealRequest {
  /** Where the caret goes. Navigation moves the caret; it does not select. */
  readonly offset: number;
  /** Makes a repeat of the same offset a fresh request. */
  readonly token: number;
  /**
   * False scrolls without taking the caret along — what a minimap click does.
   * Looking somewhere is not the same as putting the insertion point there.
   */
  readonly moveCaret?: boolean;
  /**
   * Scrolls only when the offset is not on screen already — what showing a zone
   * a tool has just focused means. Something in front of the reader is left
   * exactly where it is: a scroll that moves the rows under someone who can
   * already see them is worse than no scroll at all.
   *
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.revealOffsetIfOffScreen
   */
  readonly onlyIfOffScreen?: boolean;
  /**
   * With `onlyIfOffScreen`, the last byte of the range shown: the range counts as on screen only
   * when both its ends are — a match straddling the viewport's edge is not one the reader sees.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.revealSelectionCenteredIfNeeded
   */
  readonly last?: number;
  /**
   * Glides to the place rather than jumping, so the rows show which way it lay: the steps through
   * search matches and through differences. A reveal elsewhere — a go-to, a bookmark, a restore —
   * still jumps, and so does every reveal with Reduce Motion on.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.gliding
   */
  readonly glide?: boolean;
  /**
   * False moves the caret and scrolls nothing: the other pane of a step whose reader's pane
   * glides, which follows it through the panes' synchronized scroll.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.moveCaret
   */
  readonly scrolls?: boolean;
}

/**
 * Room to the right of a pane's content when it is fitted to it, so the last
 * column is not pressed to the pane's edge. Upstream's number, kept.
 *
 * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.contentFitSlack
 */
const CONTENT_FIT_SLACK = 16;

/**
 * One file into `slot`: open in another window of the desktop shell, it is shown there or brought
 * here rather than opened twice (`Design/DESKTOP_WINDOWS.md`, D4). Whether it is open in `slot` —
 * read, or its pane moved here.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openIntoPane
 */
async function openIntoPane(slot: SlotId, file: OpenedFile): Promise<boolean> {
  const before = workspaceStore.getSnapshot().panes[slot];
  // Not to be opened here: shown where it is open, or not at all — or brought here, its pane now
  // this slot's, which is a file opened as surely as one read.
  if (!(await openOnce(slot, file))) {
    const after = workspaceStore.getSnapshot().panes[slot];
    return after !== undefined && after !== before;
  }
  // A report about the file this pane is losing — "Downloaded bios.bin."
  // — would stand over the name of the file arriving in its place.
  forgetTransientMessage(slot);
  openInPane(slot, file);
  const opened = workspaceStore.getSnapshot().panes;
  if (opened[slot]?.file !== file) return false;
  // Its size class only — never its name (`Design/ANALYTICS.md` upstream).
  recordUsage({
    kind: "fileOpened",
    size: fileSizeBucket(file.source.size),
    comparing: opened.a !== undefined && opened.b !== undefined,
  });
  // A handle is what makes this file re-openable from File ▸ Open Recent
  // without a picker, so it is recorded where a file actually opened — the
  // one place every open path, Open… and a drop, runs through.
  if (file.handle !== undefined && inDesktopShell()) {
    recordRecentFile(file.handle, file.name, file.path);
  }
  return true;
}

/** An empty tab of this page, for `openTogether`: `open` opens one file into a slot. */
function togetherHere<File>(open: (slot: SlotId, file: File) => Promise<boolean>) {
  return {
    open,
    // After what a file that could not be read said, as upstream's alerts follow one another.
    ignored: async (count: number) => {
      await until(workspaceStore, (state) => state.alert === undefined);
      const ignored = ignoredFilesAlert(count, "open");
      reportAlert(ignored.title, ignored.message);
    },
    activate: setActivePane,
  };
}

/** The closing of a pane or a panel itself, once every question is answered. */
function closePaneNow(pane: PaneId): void {
  // §3.5 promotion: closing the first pane while the second holds a file keeps
  // that file, now in the first — upstream's pane-2-becomes-pane-1, and the
  // reason a lone file always sits in the first slot, so a new or second file
  // takes the second one. The file we set out to close is the one in the pane
  // named; after the swap it is in the second, which is what gets cleared.
  //
  // @upstream ByteRipperApp/Window/WindowViewModel.swift#WindowViewModel.closePane
  let closing = pane;
  if (isSlot(pane) && pane === "a" && paneState("b") !== undefined) {
    panesSwapped();
    swapPanes();
    closing = "b";
  }
  // Before the workspace forgets which file this was: a session bound to it
  // has nothing left to read.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performClosePane
  paneClosed(closing);
  // Closed on purpose, not remounted: the next file in an empty workspace
  // opens at its top rather than at where this one was.
  scrollLink.forget(closing);
  forgetTransientMessage(closing);
  // A part's own map goes with it, worker and all: nothing will ask about a
  // panel that has closed (G50).
  forgetPartMinimap(closing);
  // A part goes with its panel; a slot stays and is emptied.
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.closeFragment
  if (isSlot(closing)) closePane(closing);
  else closePart(closing);
}

/**
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.loadView
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.viewDidLoad
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.paneViews
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.comparisonView
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.contentContainer
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.contentHost
 * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView
 * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.coordinator
 * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.paneView1
 * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.paneView2
 * @upstream-differs the shell is a React component over the stores
 */
export function AppShell({
  tab,
}: {
  /**
   * What stands where the panes do, for a tab with no files of its own; without it, the tab is the
   * workspace's. Such a tab opens, takes and records no file, and keeps no list of its own.
   */
  readonly tab?: PanelTab | undefined;
} = {}) {
  // **The chrome is rebuilt when the language changes, and nothing else is.**
  //
  // A label, a menu item and a column heading are all words read when they were
  // built, so the honest way to change language is to build them again — and
  // since every one of them is rendered under this component, one subscription
  // here is the whole mechanism. Not a remount: a reader who changes the
  // language from the Settings dialog must not have that dialog vanish, and the
  // panes must not be thrown away and rebuilt to change a word.
  //
  // Upstream answers this with *Relaunch Now*; a relaunch here is a page reload,
  // and a reloaded page has no files (`Design/LOCALIZATION.md`).
  //
  // @web-only upstream rebuilds its menu bar and offers the relaunch for the rest
  useStore(languageStore);

  const state = useStore(workspaceStore);
  const diff = useStore(diffStore);
  // An insert or a delete changes a document's length, and each pane has to
  // stay scrollable to the *other* one's end. The workspace store does not
  // change on an edit, so without this nudge a companion that grew would leave
  // this pane unable to reach its new end.
  useStore(editStore);
  const [dragging, setDragging] = useState(false);
  const [selections, setSelections] = useState<Record<PaneId, { start: number; end: number }>>({
    a: { start: 0, end: 0 },
    b: { start: 0, end: 0 },
  });
  const [reveal, setReveal] = useState<Partial<Record<PaneId, RevealRequest>>>({});
  // The bytes each pane's code screen pointed at, which the dump draws with the find indicator's
  // plate while they stay selected.
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.pointedRange
  const [pointed, setPointed] = useState<Partial<Record<PaneId, PointedBytes>>>({});
  const revealToken = useRef(0);

  /**
   * The window-level key handler below runs with `[]` deps, so it would hold
   * the mount-time `navigate` — one that still sees an empty comparison. `navigate`
   * is memoised on the comparison's state and is therefore not stable; this ref is
   * reassigned to it every render so the handler always calls the live one.
   */
  const navigateRef = useRef<(what: "difference" | "same", direction: 1 | -1) => void>(() => {});

  /**
   * The one-time warning before an edit that shifts every offset after it.
   *
   * It resolves a promise the editing queue is waiting on, so the keystrokes
   * behind it wait rather than racing past the answer — and it can be turned
   * off from its own checkbox, because asking every session teaches people to
   * dismiss the dialog without reading it.
   *
   * The edit that asked is kept beside the answer: it is what the dialog's
   * words are spelled from (§7.2), and re-spelling them while it is open would
   * name an edit the user is no longer looking at.
   */
  const shiftAnswer = useRef<((allowed: boolean) => void) | undefined>(undefined);
  const [shiftAsk, setShiftAsk] = useState<
    { readonly edit: ShiftingEdit; readonly warning: ShiftWarning } | undefined
  >(undefined);

  /** @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.confirmInsertModeWarning */
  const confirmInsertShift = useCallback((edit: ShiftingEdit) => {
    if (!workspaceStore.getSnapshot().confirmShiftingEdits) return true;
    setShiftAsk({ edit, warning: shiftWarning(edit) });
    return new Promise<boolean>((resolve) => {
      shiftAnswer.current = resolve;
    });
  }, []);

  const answerShift = useCallback((allowed: boolean, remember = false) => {
    setShiftAsk(undefined);
    if (remember) setConfirmShiftingEdits(false);
    shiftAnswer.current?.(allowed);
    shiftAnswer.current = undefined;
  }, []);

  useEffect(() => watchWorkspaceForComparison(), []);
  // The tab can be closed in a dozen ways this app never hears about; this is
  // the one hook it does get.
  useEffect(() => watchForUnsavedWork(), []);
  useEffect(() => watchPartChanges(), []);
  // The address names the help page that is up, and a link to one opens it (G65).
  useEffect(() => startHelpAddress(), []);
  // A newer version is offered at launch, once the session is back, and then on a daily check.
  // A tab with no files has no restore to wait for.
  useEffect(() => startUpdateChecks(tab === undefined ? whenRestored() : Promise.resolve()), [tab]);
  // A crash or a killed tab leaves scratch files nothing will ever read again.
  useEffect(() => {
    void sweepOrphanedScratch();
  }, []);

  // The two things the editing controllers need from the app: where to send an
  // edit, and who to ask before one that shifts every offset after it.
  useEffect(() => {
    // Two listeners on one edit: the comparison updates its blocks, and the
    // search re-runs. Both are claims about the bytes, and an edit can falsify
    // either.
    editingHooks.onEdit = (pane: PaneId, edit: DiffEdit) => {
      noteEdit(edit);
      noteSearchEdit(pane, edit);
      noteMinimapEdit(pane);
      // The cuts travel with the content in the session itself, which moves them with every edit.
    };
    editingHooks.confirmShift = confirmInsertShift;
    // The tree a tool is reading is told what became of the bytes — held for a
    // moment and merged, so a burst of typing is one change rather than thirty,
    // and so an undo of a repair is one stretch rather than the six places it
    // wrote to.
    editingHooks.onContentChange = noteFirmwareOperations;
    return () => {
      editingHooks.onEdit = undefined;
      editingHooks.onContentChange = undefined;
      editingHooks.confirmShift = undefined;
    };
  }, [confirmInsertShift]);

  /**
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.onDropFiles
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openFiles
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openableFiles
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.isOpenableFile
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.application
   * @upstream ByteRipperApp/Documents/OpenPlacement.swift#OpenPlacement.Result.openSecond
   * @upstream ByteRipperApp/Documents/OpenPlacement.swift#OpenPlacement.Result.ignoredCount
   */
  const accept = useCallback(
    async (files: OpenedFile[], into?: SlotId, placement: OpenPanePlacement = "fillFree") => {
      // Files open in a tab that holds them, and in no other.
      // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.openFiles
      if (tab !== undefined) return;
      const { panes, activePane } = workspaceStore.getSnapshot();
      // An empty tab takes files together, whatever brought them.
      // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openFiles
      if (into === undefined && panes.a === undefined && panes.b === undefined) {
        await openTogether(files, togetherHere(openIntoPane));
        return;
      }
      // With a file already open, a second one would land on top of it: where the file goes is
      // `placement`'s to say, or a pane's own, when one was named; the ones left over are said,
      // rather than silently dropped.
      const plan: OpenPlan =
        into === undefined
          ? planFor(
              placement,
              activePane,
              panes.a !== undefined,
              panes.b !== undefined,
              files.length
            )
          : { slots: [into], ignoredCount: Math.max(0, files.length - 1) };
      for (const [index, slot] of plan.slots.entries()) {
        const file = files[index];
        if (file === undefined) break;
        // Replacing an occupied pane throws away whatever is unsaved in it, and
        // this path had been doing it without a word — the drop onto a pane asks,
        // and Open… did not, which is the one of the two that gives no warning by
        // its shape. Asked the same way and in the same words.
        //
        // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmReplaceDirtyPane
        const occupant = workspaceStore.getSnapshot().panes[slot];
        if (occupant?.document.isDirty === true) {
          if (!(await askConfirm(replacing(occupant.name, file.name)))) {
            return;
          }
        }
        await openIntoPane(slot, file);
      }
      if (plan.ignoredCount > 0) {
        const ignored = ignoredFilesAlert(plan.ignoredCount, "open");
        reportAlert(ignored.title, ignored.message);
      }
    },
    [tab]
  );

  /** @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.presentOpenPanel */
  const open = useCallback(
    async (into?: SlotId, placement: OpenPanePlacement = "activePane") => {
      try {
        accept(
          await openFiles({
            multiple: into === undefined && placement === "activePane",
            capabilities: state.capabilities,
          }),
          into,
          placement
        );
      } catch (error) {
        // The panel is the app's, so a picker that came back with nothing was
        // the user closing it — not a failure to report.
        reportAlert(
          L("Could not open file."),
          error instanceof Error ? error.message : L("This file could not be opened."),
          "problem"
        );
      }
    },
    [accept, state.capabilities]
  );

  /**
   * File ▸ Open Recent: re-opens one of the files opened most recently, through
   * the handle it stored, into the slot an Open… would have chosen. The menu's
   * click is the user gesture the permission may be asked with, so a file whose
   * grant has not persisted re-opens with one "allow access" — never a folder
   * picker, always the same file.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openRecentFile
   * @upstream-differs upstream re-opens by the path it kept; a browser gives the
   * page no path, only the handle, and the handle re-opens the file with its write access
   */
  const openRecentFile = useCallback(
    (index: number) => {
      const row = recentFilesStore.getSnapshot().rows[index];
      if (row === undefined) return;
      void fileFromRecentHandle(row.handle)
        .then((file) =>
          accept([openedFileFrom(file, row.handle, row.path)], undefined, "activePane")
        )
        .catch(async (error: unknown) => {
          // A handle that does not answer (`handleAnswer`): the file is read by its path where
          // the shell knew one, and otherwise the reader is told to hand it over again.
          if (isHandleTimeout(error)) {
            const read = row.path === undefined ? undefined : await openFileAtPath(row.path);
            if (read?.kind === "opened") {
              await accept([read.file], undefined, "activePane");
              return;
            }
            reportAlert(
              L("Could not open file."),
              L("“%1$@” did not respond. Open it again with Open… or by dragging it in.", row.name),
              "problem"
            );
            return;
          }
          // A file that is gone drops out of the menu at once, and the alert says it is gone,
          // as upstream's does; a refused permission, or any other failure, is kept — the file
          // exists, and the next re-open can ask for it again — and the alert says which.
          const name = error instanceof DOMException ? error.name : "";
          if (name === "NotFoundError") {
            dropRecentFile(row.name);
            reportAlert(L("File not found"), L("“%1$@” is no longer there.", row.name), "problem");
          } else if (name === "NotAllowedError" || name === "SecurityError") {
            reportAlert(
              L("Could not open file."),
              L("The browser refused access to this file."),
              "problem"
            );
          } else {
            reportAlert(
              L("Could not open file."),
              error instanceof Error && error.message.length > 0
                ? error.message
                : L("This file could not be opened."),
              "problem"
            );
          }
        });
    },
    [accept]
  );

  /**
   * Files handed over by their paths, read through the shell and opened as files dropped on an
   * empty window are: two compared, a third not opened. One that cannot be read is said, in Open
   * Recent's words. Into an empty tab only the first two are read, as `openTogether` opens no more,
   * and one of them that cannot be read leaves its place to no third.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openHandedFiles
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openTogether
   */
  const openHandedPaths = useCallback(
    async (paths: readonly string[]) => {
      // Read one by one, a path that cannot be read said, in Open Recent's words.
      const read = async (path: string): Promise<OpenedFile | undefined> => {
        const read = await openFileAtPath(path);
        if (read.kind === "opened") return read.file;
        // After what the file before it said, as upstream's alerts follow one another.
        await until(workspaceStore, (state) => state.alert === undefined);
        if (read.kind === "gone") {
          const name = path.split(/[\\/]/).pop() ?? path;
          reportAlert(L("File not found"), L("“%1$@” is no longer there.", name), "problem");
        } else {
          reportAlert(
            L("Could not open file."),
            read.kind === "failed" && read.reason.length > 0
              ? read.reason
              : L("This file could not be opened."),
            "problem"
          );
        }
        return undefined;
      };
      const { panes } = workspaceStore.getSnapshot();
      if (tab === undefined && panes.a === undefined && panes.b === undefined) {
        // Each read as it opens, as `openIntoPane` reads it.
        await openTogether(
          paths,
          togetherHere(async (slot, path) => {
            const file = await read(path);
            return file !== undefined && (await openIntoPane(slot, file));
          })
        );
        return;
      }
      const files: OpenedFile[] = [];
      for (const path of paths) {
        const file = await read(path);
        if (file !== undefined) files.push(file);
      }
      if (files.length > 0) await accept(files);
    },
    [accept, tab]
  );

  /**
   * One batch of files the system handed the app, as the shell gave it to this window: a file
   * open already comes forward; otherwise a window of their own — this one, when it was made for
   * them and is still empty, or a new one, which stands off the window in front as any does.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openHandedFiles
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.application
   * @upstream-differs the window in front decides, its page knowing which windows hold which
   *   files; upstream's app delegate decides from its registry
   */
  const placeHandedPaths = useCallback(
    async ({ paths, atHand }: HandedPaths) => {
      const [only] = paths;
      if (only === undefined) return;
      const alreadyOpen = paths.length === 1 && (await revealOpenFile(only));
      const { panes } = workspaceStore.getSnapshot();
      const empty = panes.a === undefined && panes.b === undefined;
      switch (planHandedFiles(paths.length, alreadyOpen, atHand && empty)) {
        case "bringForward":
          return;
        case "windowAtHand":
          await openHandedPaths(paths);
          return;
        case "newWindow": {
          const peer = panePeer();
          if (peer !== undefined) {
            desktopBridge()?.newWindow({ kind: "paths", from: peer.me, paths: [...paths] });
          }
          return;
        }
      }
    },
    [openHandedPaths]
  );

  /**
   * What a window opened by another takes up as it comes up: the files handed to it, opened, and
   * the place they were opened for gone to once they are — an annotation's, or a range an agent's
   * `show` asked for. A tab made for them in which nothing opened goes again.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
   */
  const takeUpHanded = useCallback(
    async (handed: Handed) => {
      const shownBefore = filesShownElsewhere();
      const [first] = handed.files;
      if (handed.paths !== undefined) await openHandedPaths(handed.paths);
      else if (first !== undefined) {
        await accept([...handed.files]);
        const place = handed.place;
        if (place?.kind === "annotation") await showHandedAnnotation(place.id);
        else if (place?.kind === "range") await showHandedRange(first, place.start, place.end);
      }
      if (handed.newTab !== true) return;
      // What could not be opened is said here, and read before the tab goes with it.
      await until(workspaceStore, (state) => state.alert === undefined);
      // A tab made of files in which nothing opened — a file is open elsewhere and stays there or
      // was shown there, or could not be read — is not left behind.
      // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
      const { panes } = workspaceStore.getSnapshot();
      if (panes.a !== undefined || panes.b !== undefined) return;
      const bridge = desktopBridge();
      if (bridge !== undefined) bridge.newTabLeftEmpty?.(filesShownElsewhere() > shownBefore);
      // A browser's tab this app opened for them, which it may close again.
      else window.close();
    },
    [accept, openHandedPaths]
  );

  /**
   * A file an annotation's card or an agent's `show` asks for while both panes hold one: opened in
   * a new window of the desktop shell, or a new tab of a browser, which goes to the place.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
   * @upstream-differs a tab is another page, in the shell as in a browser
   */
  const openInNewWindow = useCallback((file: OpenedFile, place: HandedPlace): boolean => {
    const peer = panePeer();
    if (peer === undefined) return false;
    const bridge = desktopBridge();
    if (bridge === undefined) return filesToNewTab([file], place);
    bridge.newWindow({ kind: "files", from: peer.me, ask: peer.offerFiles([file]), place });
    return true;
  }, []);

  /**
   * A pane let go on an empty window: another window's, or one of this window's fragment panels,
   * goes in as its first pane — the most obvious place to put one. The window's own handlers ask
   * through here, since what answers is made further down.
   *
   * @upstream ByteRipperApp/Window/EmptyStateView.swift#EmptyStateView.paneDropOutcome
   * @upstream ByteRipperApp/Window/EmptyStateView.swift#EmptyStateView.onPaneDropped
   * @upstream ByteRipperApp/Window/EmptyStateView.swift#EmptyStateView.paneOperation
   * @upstream ByteRipperApp/Window/EmptyStateView.swift#EmptyStateView.onCopyModifierChanged
   * @upstream-differs the window's own drag handlers answer, the empty state being a view of it
   */
  const emptyWindowDrop = useRef<{
    outcome(copying: boolean): PaneDropOutcome | undefined;
    perform(copying: boolean): void;
  }>({ outcome: () => undefined, perform: () => undefined });

  /**
   * The window's own drag handlers: what lies under every drop zone and hears a
   * file in the gaps between them — the toolbar, the minimap, a divider — so the
   * zones stay up while the file is over the window, and what hears it leave.
   *
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView.onFileDragPresence
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView.draggingEntered
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView.draggingUpdated
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView.draggingExited
   * @upstream ByteRipperApp/DragDrop/DragDrop.swift#FileDragBackstopView.draggingEnded
   * @upstream-differs the window's listeners rather than a view under the content: an event a
   * region does not stop bubbles up to them, which is the backstop's reach without a view of its
   * own; and a file let go in a gap opens, as the window's own drop below says
   */
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      // A pane from another window of the desktop shell, or one of this window's own back after
      // leaving it: taken up, so the New Window strip comes up with it (D5).
      if (event.dataTransfer !== null && dragCarriesPane(event.dataTransfer)) {
        followPaneDrag();
        // An empty window takes it whole, as its first pane.
        const outcome = emptyWindowDrop.current.outcome(event.altKey);
        if (outcome === undefined) {
          setDragging(false);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = event.altKey ? "copy" : "move";
        notePaneDragCopying(event.altKey);
        setDragging(true);
        return;
      }
      if (!dragCarriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      // A tab with no files of its own takes none: the pointer says so, and nothing lights up.
      // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.fileDragPresenceChanged
      if (tab !== undefined) {
        if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "none";
        return;
      }
      // The session is raised here as well as from a pane's own region, because
      // this is the only thing that hears a file coming in where no band is —
      // the toolbar, the divider, or a window with no panes at all.
      beginFileDrag();
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      // Leaving for a child element is not leaving the window.
      if (event.relatedTarget !== null) return;
      setDragging(false);
      // A file's zones stay up a moment: a browser that names nothing it went to reports every
      // crossing as this, and the next `dragover`, here or in a region, takes it back.
      if (paneDragStore.getSnapshot().inFlight === "file") fileDragPresenceChanged("exited");
      else endDrag();
    };
    /**
     * The window's own drop: what takes a file let go where no band is — the
     * toolbar, the divider, the tool panel — and the whole of it on an empty
     * workspace, where there are no panes to aim at.
     *
     * A pane in flight is not this handler's business: it is let go over a pane
     * or nowhere, and the browser refuses the rest for us.
     *
     * On an empty workspace the files open together (`openTogether`), as upstream's empty state
     * hands them to `openFiles`.
     *
     * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openFiles
     * @upstream-differs upstream registers no drop target on the window at all, and a file let go
     * where no band lies is simply not accepted; the web has opened a file there since before there
     * were bands, and a drop that silently did nothing would be a regression rather than a port
     */
    // help: shell.drop-zones
    const onDrop = (event: DragEvent) => {
      if (event.dataTransfer === null) return;
      if (dragCarriesPane(event.dataTransfer)) {
        if (emptyWindowDrop.current.outcome(event.altKey) === undefined) return;
        event.preventDefault();
        setDragging(false);
        emptyWindowDrop.current.perform(event.altKey);
        return;
      }
      event.preventDefault();
      setDragging(false);
      endDrag();
      if (!dragCarriesFiles(event.dataTransfer)) return;
      filesFromDrop(event.dataTransfer)
        .then((files) => {
          if (files.length > 0) takeDropFocus();
          accept(files);
        })
        .catch(() =>
          reportAlert(L("Could not read the file."), L("That file could not be read."), "problem")
        );
    };

    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [accept, tab]);

  /**
   * Steps to the next or previous difference, or matching block, from the
   * active pane's caret — and shows it in *both* panes, because a comparison
   * that scrolled one side would be asking the user to find the other.
   */
  const activePane = state.activePane;

  const dockZone = inDesktopShell() && dockZoneTakesFiles(state.dock);
  useEffect(() => {
    if (dockZone && zoneTakesOverFileDrag()) setDragging(false);
  }, [dockZone]);

  /**
   * The pane the document commands mean — the part in the panel that is up, or
   * the active pane when none is (`frontPane`). `activePane` above stays what
   * it was: the workspace's own pane, which is what the commands about *panes*
   * are addressed to.
   */
  const front = frontPane(state);
  /**
   * Whether the workspace's own panes are taking orders. A panel covers them,
   * and a command that rearranged or replaced something nobody can see is a
   * command that looks like it did nothing.
   */
  const panesReachable = windowPanesAreReachable(state);
  /**
   * A pane's selection: the one the dump reports as it moves, and the
   * document's own for a part, whose panel reports to nobody — the panel is the
   * only surface it has, so nothing else needs to follow its caret.
   */
  const selectionIn = (pane: PaneId) =>
    selections[pane] ?? paneIn(state, pane)?.document.selection ?? { start: 0, end: 0 };

  /**
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.saveDocument
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.savePaneDocument
   * @upstream ByteRipperApp/Window/SurfaceHost+Saving.swift#SurfaceHost.saveDocument
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.saveDocumentAs
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.savePaneDocumentAs
   * @upstream ByteRipperApp/Window/SurfaceHost+Saving.swift#SurfaceHost.presentSaveAs
   * @upstream ByteRipperApp/Window/SurfaceHost+Saving.swift#SurfaceHost.savePane
   */
  const doSave = useCallback(
    async (as: boolean) => {
      try {
        const outcome = await savePane(front, as);
        // A save written back through the file's own handle says so by
        // itself — the pane stops reading "Modified" — and upstream confirms a
        // save with nothing at all. A download is the case that needs words:
        // the file the user opened does *not* carry their edits, and the
        // readout going clean would say the opposite.
        if (outcome.kind === "downloaded") {
          showTransientMessage(
            front,
            L("Downloaded %1$@. The file you opened is unchanged.", outcome.name)
          );
        }
      } catch (error) {
        reportAlert(
          as ? L("Save As failed.") : L("Save failed."),
          error instanceof Error ? error.message : L("That file could not be saved."),
          "problem"
        );
      }
    },
    [front]
  );

  /**
   * Revert, for a pane of either kind: a file goes back to what is on disk, and
   * a part to the bytes the panel was opened with. Asked first either way, and
   * each asked in its own words — what a part throws away is every change made
   * since it came out of its parent, which is a different sentence from a
   * file's.
   *
   * An untitled document that is not a part has nothing behind it and is
   * refused, as upstream refuses it: a New File would revert to no bytes at all.
   *
   * The pane is named by the header menu the item was built for, so it always
   * acts on its own pane rather than on whichever is active; the command menu
   * names none and means the pane in front, as its saves do.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.revertDocument
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.revertPaneDocument
   * @upstream ByteRipperApp/Window/SurfaceHost+Saving.swift#SurfaceHost.revertDocument
   * @upstream ByteRipperApp/Window/SurfaceHost+Saving.swift#SurfaceHost.revertToOriginal
   */
  const doRevert = useCallback(async (of?: PaneId) => {
    const target = of ?? paneInFront();
    const pane = paneState(target);
    if (pane === undefined || !pane.document.isDirty) return;
    const origin = canRevertToOriginal(pane) ? pane.origin : undefined;
    if (origin === undefined && pane.untitled) return;
    const asked =
      origin === undefined
        ? {
            title: L("Revert to Saved?"),
            message: L("Every unsaved edit to %1$@ will be discarded.", pane.name),
          }
        : {
            title: L("Revert to the original bytes?"),
            message: L(
              "Every change made since “%1$@” was opened from %2$@ will be discarded.",
              origin.partName,
              origin.parentName
            ),
          };
    if (!(await askConfirm({ ...asked, confirmLabel: L("Revert"), destructive: true }))) return;
    void revertPane(target).catch(() =>
      reportAlert(
        L("Revert failed."),
        L("That file could not be read again — it may have changed or been moved."),
        "problem"
      )
    );
  }, []);

  const [fillOpen, setFillOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The tab Settings was asked to open on, when the opener named one. */
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>(undefined);
  useEffect(() => {
    if (ownWindowKind() !== undefined) desktopOwnWindows()?.setSettingsUp?.(settingsOpen);
  }, [settingsOpen]);
  // Manage Search Patterns…, from the Find bar or a tool's pattern field: the Settings window on
  // the list of kept patterns.
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showFavoritePatternSettings
  const manageRequests = useStore(manageFavoritesRequests);
  const seenManageRequests = useRef(manageRequests);
  useEffect(() => {
    if (manageRequests === seenManageRequests.current) return;
    seenManageRequests.current = manageRequests;
    setSettingsTab("favorites");
    setSettingsOpen(true);
  }, [manageRequests]);
  /** The pane whose header name is a field right now (§23). */
  const [renamingPane, setRenamingPane] = useState<PaneId | undefined>(undefined);

  // What the browser's tab is called: the files the workspace holds, or how
  // many marks an empty one is keeping.
  const bookmarkCount = useStore(bookmarksStore).bookmarks.length;
  const nameA = state.panes.a?.name;
  const nameB = state.panes.b?.name;
  // The open project's name follows the files', as every window of a project carries it.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.projectName
  const projectName = useStore(projectsStore).current?.name;
  const tabTitle = tab?.title();
  useEffect(() => {
    const title = tabTitle ?? windowTitle({ a: nameA, b: nameB }, bookmarkCount);
    document.title =
      projectName === undefined || tabTitle !== undefined ? title : `${title} — ${projectName}`;
  }, [tabTitle, nameA, nameB, bookmarkCount, projectName]);
  /** Go To, and which half of it the keyboard starts in. */
  // Go To is asked for in a pane, and goes there: a panel that comes up over the form is not what
  // it was asked about.
  // @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.presentGoToForm
  const [goTo, setGoTo] = useState<
    { readonly focus: "offset" | "bookmarks"; readonly pane: PaneId } | undefined
  >(undefined);
  /** The pane and address a Select Block was asked for from, or nothing. */
  const [selectBlock, setSelectBlock] = useState<
    { pane: PaneId; start: number | undefined } | undefined
  >(undefined);
  /**
   * The pane and offset a cut was asked for at, or nothing.
   *
   * `landsCaret` is the toolbar's Split Here…, which asks for an offset as a
   * number: the byte it names is usually nowhere near the screen, so committing
   * moves the caret there and centres it, the pair Go To already uses for an
   * address typed into a field. The dump's own Split Here at «address» does not
   * ask for it — its byte is the one under the pointer, already in view.
   */
  const [cutAt, setCutAt] = useState<
    { pane: PaneId; offset: number; landsCaret?: boolean } | undefined
  >(undefined);
  /** The pane whose segments form is open, or nothing. */
  const [segmentsPane, setSegmentsPane] = useState<
    | {
        pane: PaneId;
        editingPiece?: number;
      }
    | undefined
  >(undefined);
  /**
   * The tool on the left of the workspace's own panes, or None. A panel over
   * them draws its own, from its own session (G50).
   */
  const tools = useStore(toolController);
  const toolId = sessionOn(tools, WORKSPACE_SURFACE).activeIdentifier;
  /** The pane the tab shows as its code screen, when it is one. */
  const codeTab = tabCodeScreen(state.panes);
  // A code screen arriving takes the tab's tool-module away: the screen is its own structure.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  useEffect(() => {
    if (codeTab !== undefined) activateToolOn(undefined, WORKSPACE_SURFACE);
  }, [codeTab]);
  /**
   * The question closing a pane asks, and the answer it is waiting for: the
   * parts it would strand, or the bytes its parent has not got back. Two or
   * three answers, which `window.confirm` cannot carry.
   *
   * One slot, not a queue: while it is set the dialog is modal, and a modal
   * dialog takes the keyboard and the mouse, so no second close can be asked
   * until this one is answered.
   */
  const [closeAsk, setCloseAsk] = useState<
    | {
        title: string;
        message: string;
        confirmLabel: string;
        otherLabel?: string;
        answer: (choice: CloseChoice) => void;
      }
    | undefined
  >(undefined);
  /**
   * The question Save All asks before it writes, and the answer it is waiting
   * for. A promise rather than a callback so the command reads as one sequence:
   * pick a folder, ask, write.
   */
  // The question a file open in another window of the desktop shell is met with, in this window's
  // own dialog: Show in Its Window, Move to This Window, or Cancel.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.askAboutFileOpenElsewhere
  // @upstream-differs a window where upstream says a tab: the shell's windows have no tabs
  useEffect(() => {
    openOnceHooks.ask = (name) =>
      new Promise((resolve) =>
        setCloseAsk({
          title: L("“%1$@” is already open", name),
          message: L(
            "A file is open in one place at a time, so it cannot be opened here as well. Show it where it is, or move that pane into this window."
          ),
          confirmLabel: L("Show in Its Window"),
          otherLabel: L("Move to This Window"),
          answer: (choice) => {
            setCloseAsk(undefined);
            resolve(choice === "confirm" ? "show" : choice === "other" ? "move" : "cancel");
          },
        })
      );
    return () => {
      openOnceHooks.ask = undefined;
    };
  }, []);
  const [writeAsk, setWriteAsk] = useState<
    { title: string; message: string; answer: (yes: boolean) => void } | undefined
  >(undefined);
  /**
   * The question a length-changing swap asks — a Revert or a Replace whose file
   * is a different length than the piece — and the answer it is waiting for. A
   * promise, like {@link writeAsk}, so the command reads as one sequence: ask,
   * then swap or leave the dump untouched.
   */
  const [lengthAsk, setLengthAsk] = useState<
    { title: string; message: string; confirmLabel: string } | undefined
  >(undefined);
  const lengthAnswer = useRef<((yes: boolean) => void) | undefined>(undefined);
  const search = useStore(searchStore);
  // The tab's own bar, over its panes and the minimap; a panel's is drawn inside the panel.
  const searchOpen = barFor(search, WORKSPACE_SURFACE).open;

  useEffect(() => watchForMinimap(), []);

  // A swap that would change the document's length asks before it moves every
  // offset after the piece. The question is a module-level hook the commands
  // reach, the way they reach `editingHooks.confirmShift`; this is the app's
  // half of it, which draws the dialog.
  useEffect(() => {
    segmentAsks.lengthChange = ({ title, message, confirmLabel }) => {
      setLengthAsk({ title, message, confirmLabel });
      return new Promise<boolean>((resolve) => {
        lengthAnswer.current = resolve;
      });
    };
    return () => {
      segmentAsks.lengthChange = undefined;
    };
  }, []);

  // The marks this workspace had when it was last open (ANALYSIS.md §
  // Bookmarks). Read once; a failure to read is a workspace with no marks yet,
  // which is what it looks like anyway.
  useEffect(() => {
    if (tab === undefined) void restoreBookmarks();
    // The favourites and this browser's identity, from the last visit.
    void restoreFavorites();
    // The annotations, with the order of their cards, from the last visit.
    // In the desktop shell they are the app's, held alike by every window (D7c).
    void restoreAnnotations().then(shareAnnotationsAcrossWindows);
    if (tab !== undefined) return;
    // What reopens files on its own is the desktop shell's (`inDesktopShell`): a browser keeps
    // none of it, and forgets what an earlier build of the page kept.
    if (inDesktopShell()) {
      // The files opened most recently, back for File ▸ Open Recent.
      void restoreRecentFiles();
    } else void forgetReopeningInBrowser();
  }, [tab]);

  // The projects opened lately, for File ▸ Open Recent Project; and for a tab with no workspace,
  // which no project moves, the one the app has open.
  useEffect(() => followProjects(tab !== undefined), [tab]);

  // The usage statistics' own reports: the settings, once — in the shell after the restore, below
  // — and the agent's tool calls, summed up as they come.
  useEffect(() => {
    if (!inDesktopShell()) void sendSettingsState(false);
    return startAgentCallSummary();
  }, []);

  // The workspace: written down as the session goes, and brought back when the page is opened
  // again, with the setting on (`Design/WORKSPACE.md`). The desktop shell's alone.
  useEffect(() => {
    if (!inDesktopShell()) return;
    // A tab with no files of its own holds no workspace: it answers what closing it asks, and a
    // panel of it goes on in another tab.
    if (tab !== undefined) {
      const stops = [startShellTab(tab.record), startPaneTransfer(), tab.start()];
      return () => {
        for (const stop of stops) stop();
      };
    }
    const stop = startWorkspaceRecorder();
    // One workspace over the shell's windows (`Design/DESKTOP_WINDOWS.md`, D2).
    const leave = startShellWorkspace();
    const stopTransfer = startPaneTransfer();
    // A window torn off from another takes up what it was made for once it is up (D5).
    // Files the system handed the app — dropped on its shortcut, opened from Explorer — that the
    // shell gave this window, taken once the window has taken up what it was made for, one batch
    // after another.
    let stopHanded = () => {};
    let placing = Promise.resolve();
    const takeHanded = () => {
      placing = placing.then(async () => {
        for (const batch of (await desktopHanded()?.take()) ?? []) await placeHandedPaths(batch);
      });
    };
    const restored = restoreWorkspace();
    // The agent's calls wait for what it brings back (`Runner.restoring`).
    restoringHere(restored);
    void restored
      .then(() => {
        // The settings, with the workspace back to count its project.
        void sendSettingsState(true);
      })
      .then(() => receiveHandover())
      .then((handed) => takeUpHanded(handed))
      .then(() => {
        stopHanded = desktopHanded()?.onHanded(takeHanded) ?? (() => {});
        takeHanded();
      });
    return () => {
      stopHanded();
      stopTransfer();
      leave();
      stop();
    };
    // `tab`, `takeUpHanded` and `placeHandedPaths` are stable: each is made once.
  }, [tab, takeUpHanded, placeHandedPaths]);

  // A browser's tabs share the session host, so a pane goes on in a new tab as it does in a new
  // window of the shell: this tab joins the others, and one opened for a pane takes it up.
  useEffect(() => {
    if (inDesktopShell()) return;
    const stopTransfer = startPaneTransfer();
    void receiveHandover().then((handed) => takeUpHanded(handed));
    return stopTransfer;
    // `takeUpHanded` is stable: it is made once.
  }, [takeUpHanded]);

  // Closing the last file closes the tab's find bar with it. Refusing to open it
  // over an empty workspace while leaving one open there would be two answers
  // to the same question.
  useEffect(() => {
    if (state.panes.a === undefined && state.panes.b === undefined) {
      closeSearch(WORKSPACE_SURFACE);
    }
  }, [state.panes.a, state.panes.b]);

  /**
   * The keyboard goes to the panel that has just been raised, and back to the
   * workspace's own dump when the last one folds.
   *
   * Without it the dump behind a panel keeps the keyboard: every keystroke,
   * every arrow, everything ⌘Z means goes into the file the reader cannot see.
   *
   * The dump is found in the document rather than through a reference, because
   * the panel's pane is rendered by the panel and the shell has nothing to hold
   * — which is why a pane says which one it is (`data-pane`).
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.focusChanged
   */
  const raised = state.dock.expanded;
  const wasRaised = useRef(raised);
  useEffect(() => {
    const before = wasRaised.current;
    wasRaised.current = raised;
    if (tab !== undefined && raised === undefined) {
      if (before === undefined) return;
      releaseKeyboardFromPanels();
      tab.takeKeyboardBack();
      return;
    }
    const pane = raised === undefined ? workspaceStore.getSnapshot().activePane : partPane(raised);
    const take = (): boolean => {
      const dump = document.querySelector(`.hex-pane[data-pane="${pane}"] .hex-scroller`);
      if (!(dump instanceof HTMLElement)) return false;
      dump.focus();
      return true;
    };
    if (take()) return;
    // Folded with no dump to take the keyboard — a tab with no file — the panel still loses it:
    // the panel folding into its pill is on the page until it is gone, and would go on taking
    // the keys meant for the tab.
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.takeKeyboardBack
    if (raised === undefined) releaseKeyboardFromPanels();
    // A new panel arrives once the one it replaces has folded away, so its dump is not on
    // the page yet: the keyboard goes to it when it is, and not after something else moved.
    const watch = new MutationObserver(() => {
      if (take()) watch.disconnect();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const giveUp = window.setTimeout(() => watch.disconnect(), 1000);
    return () => {
      watch.disconnect();
      window.clearTimeout(giveUp);
    };
  }, [raised, tab]);

  // Escape folds the panel that is up, unless something else has the key (`foldOnEscape`).
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => foldOnEscape(event);
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, []);

  // Where a press leaves the keyboard: one rule for the whole page (`pressFocus`).
  useEffect(() => installPressFocus(), []);

  /**
   * No browser context menu over a dump, and this application's own over text
   * the reader can select.
   *
   * Back, Reload and Inspect over a dump are commands about the web page, not
   * about the file — and one slip of Back throws the unsaved edits away. The
   * only menus here are the ones this application builds (`openContextMenu`),
   * and those are opened by their own handlers, which this does not stop: it
   * only cancels the default, so a right-click with no menu of ours — or one
   * whose menu turned out to have nothing to offer — shows nothing at all.
   *
   * Text the sheet declares selectable is where that rule would cost something:
   * with the browser's menu gone, the GUID or the offset just dragged out had no
   * way to reach the clipboard, which is the whole of what selecting one is for.
   * Upstream's selectable labels get AppKit's standard text menu, so a press on
   * one here opens the same menu, built by this application.
   *
   * A place to type keeps the standard menu of its own — Cut, Copy, Paste —
   * which over a field carries none of the page's commands. In a browser it is
   * the browser's, which pastes without asking for the clipboard, as no menu of
   * the page's could over plain HTTP; in the desktop shell the shell answers it
   * (`desktop/main.cjs`, the field's menu).
   *
   * @upstream-differs the field's menu is the browser's or the shell's, where upstream's
   * arrives with the text field
   */
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (!event.defaultPrevented && typesText(event.target)) return;
      // A handler nearer the target has already answered — a pane's offset menu,
      // a tool's row menu — and this one runs after them, at the window. Opening
      // ours on top would replace theirs.
      if (!event.defaultPrevented && selectableText(event.target)) {
        openContextMenu(event, textMenu(window.getSelection()?.toString() ?? ""));
      }
      event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  /**
   * Opens the bar on what it last searched for — or on the pattern a selection
   * was staged into, which the store prefers because it is newer (`openSearch`).
   *
   * This is the toolbar button's command as much as the bar's: upstream's
   * `toggleFindBar` is a switch that opens the bar and takes nothing from the
   * dump.
   *
   * The bar is the surface in front's: the fragment panel's that is up, over its dump, or the
   * tab's over its panes — each its own (§11).
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toggleFindBar
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.frontFind
   * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.show
   */
  const showFindBar = useCallback(() => {
    const surface = frontSurface();
    openSearch(surface);
    focusFindInput(surface);
  }, []);

  /**
   * Find: the selection becomes the pattern, and the bar opens on it (§11, Use
   * Selection for Find).
   *
   * This is where the web edition's ⌘F and the desktop's part company. Upstream
   * takes the selection under a command of its own, ⌘E, and its ⌘F only shows
   * the bar; the web has no separate action, so ⌘F carries both meanings — with
   * a selection it is "search for this", without one it is the Find it has
   * always been. The rules for what a selection becomes, and the limit on its
   * size, are upstream's (`useSelectionForFind`).
   *
   * The read of the selection is asynchronous — a file is read in chunks — so
   * the bar opens a read after the key, at most a kilobyte of one. Nothing else
   * waits on it: the refusal plate, where there is one, is shown by the command
   * itself.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.findPattern
   * @upstream-differs ⌘E is folded into ⌘F rather than ported as an action of its own; the toolbar's Find button is not this command, but the switch above
   */
  const openFind = useCallback(() => {
    if (keyboardIsInTreePanel(document.activeElement)) {
      openTreeSearch();
      return;
    }
    // biome-ignore lint/correctness/useHookAtTopLevel: not a hook — it takes the selection out of the dump, which is what upstream calls the command
    void useSelectionForFind().then(showFindBar);
  }, [showFindBar]);

  /**
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.fillSelectionWithBytes
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.fillPaneSelection
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.presentFillSheet
   */
  const doFill = useCallback((pattern: Uint8Array) => {
    void paneState(paneInFront())?.typing.fillSelection(pattern);
  }, []);

  /**
   * Moves the caret, and shows it: a Go To that did not scroll would be a lie.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.goToPosition
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.openGoToForm
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.presentGoToForm
   * @upstream ByteRipperApp/Window/SurfaceHost+GoTo.swift#SurfaceHost.goTo
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.goToInFilePanes
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.goToFormPresenter
   */
  const doGoTo = useCallback((offset: number, target: PaneId) => {
    // An address means the document the form was opened in. In one of the
    // workspace's own panes it is shown in both, the way difference navigation
    // shows one: the offset is the same row of both files. A part has no pane
    // beside it, and the dump behind the panel is not what was asked about.
    // The place the jump leaves is a way back (§10.6).
    // @upstream ByteRipperApp/Navigation/TabHistory.swift#TabHistory.recordJump
    recordJump(target);
    // Past the end it says so and lands at the end, rather than refusing to move (§10.1).
    if (isSlot(target)) {
      // Each pane of a comparison stops at its own end.
      const jump = jumpInFilePanes(offset, [
        paneState("a")?.document.size ?? 0,
        paneState("b")?.document.size ?? 0,
      ]);
      if (jump.alert !== undefined) reportAlert(jump.alert.title, jump.alert.message);
      setReveal(filePaneReveals(jump.landing, target, ++revealToken.current));
      setActivePane(target);
    } else {
      const panel = paneState(target);
      const jump = jumpInPanel(offset, panel?.document.size ?? 0, panel?.name ?? "");
      if (jump.alert !== undefined) reportAlert(jump.alert.title, jump.alert.message);
      setReveal({ [target]: { offset: jump.landing, token: ++revealToken.current } });
    }
    // The row is where the person is looking, and the keyboard goes with it.
    // @upstream ByteRipperApp/Window/SurfaceHost+GoTo.swift#SurfaceHost.goTo
    keyboardToDump(target);
  }, []);

  /**
   * Closing a pane throws away whatever is unsaved in it, so it asks first —
   * and names the file, because with two open the wrong one is easy to close.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.closeDocument
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.closePane
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performClosePane
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.closePaneDocument
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.askAndClose
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.close
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.confirmSaveDiscardCancel
   */
  const closeWithWarning = useCallback(async (pane: PaneId) => {
    const slot = paneState(pane);
    // One question at a time, in the order the consequences arrive: what
    // closing this does to the parts that came out of it, then what it does to
    // its own bytes. Folded into one dialog they read as a single warning and
    // the second half goes unread — which is the same as not asking.
    //
    // @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.confirmStranding
    const stranded = await partsLinkedAnywhere(pane);
    if (stranded > 0) {
      const answered = await new Promise<boolean>((resolve) =>
        setCloseAsk({
          title: L("Close “%1$@”?", slot?.name ?? ""),
          message: strandingSentence(stranded),
          confirmLabel: strandingCloseButton(stranded),
          answer: (choice) => resolve(choice === "confirm"),
        })
      );
      setCloseAsk(undefined);
      if (!answered) return;
    }
    // A part holding bytes the parent has not got back is offered the thing it
    // was opened for rather than a save panel for a file nobody wants on disk.
    //
    // @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.confirmClosingUnreturnedPart
    const origin = slot?.origin;
    if (slot !== undefined && origin !== undefined && (await origin.hasChanges(slot.document))) {
      const asked = closingUnreturnedPart(origin.partName, origin.parentName);
      const choice = await new Promise<CloseChoice>((resolve) =>
        setCloseAsk({
          title: asked.title,
          message: asked.message,
          confirmLabel: asked.confirmLabel,
          otherLabel: asked.otherLabel,
          answer: resolve,
        })
      );
      setCloseAsk(undefined);
      if (choice === "cancel") return;
      if (choice === "confirm") {
        await updateInParent(pane as PartId);
        // A refusal has said why; the panel stays, so the bytes are still there
        // to do something else with. Whether they went back is asked of the link.
        await closeIfPutBack(paneState(pane), () => closePaneNow(pane));
        return;
      }
    } else if (slot?.document.isDirty === true && origin === undefined) {
      // The ordinary question, and only for a document with nowhere to put its
      // bytes back: a part whose parent has them is not losing anything.
      // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.confirmSaveDiscardCancel
      const lose = await askConfirm(closingUnsaved(slot.name));
      if (!lose) return;
    }
    closePaneNow(pane);
  }, []);

  /**
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.duplicateDocument
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.duplicatePaneDocument
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.duplicate
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.canDuplicate
   */
  const doDuplicate = useCallback(() => {
    void duplicateWithNote(workspaceStore.getSnapshot().activePane).then(
      undefined,
      (error: unknown) =>
        reportAlert(
          L("Could not duplicate the file."),
          error instanceof Error ? error.message : L("That copy could not be made."),
          "problem"
        )
    );
  }, []);

  /**
   * Save All as Separate Files: the command asks its question through the
   * shell's own confirmation rather than `window.confirm`, which cannot show a
   * preview of several lines.
   *
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.saveAllPieces
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.confirmSegmentWrite
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.runSegmentWrite
   * @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.segmentWriteRunner
   */
  const doSaveAllSegments = useCallback(async (pane: PaneId) => {
    await saveAllPieces(
      pane,
      (title, message) =>
        new Promise<boolean>((resolve) => setWriteAsk({ title, message, answer: resolve }))
    );
    setSegmentsPane(undefined);
  }, []);

  /**
   * Shows an offset in both panes, the way difference navigation does.
   *
   * By default the caret goes with it — stepping through differences and
   * landing on a find match both put the insertion point at the offset. A
   * range that is *selected* and then shown passes `false`: the scroll alone,
   * because a caret move would collapse the selection that was just made.
   *
   * @upstream ByteRipperApp/Minimap/SurfaceMinimapController.swift#SurfaceMinimapController.scrollPanes
   */
  const revealInBoth = useCallback(
    (offset: number, moveCaret = true, ifNeeded?: IfNeeded, glideIn?: SlotId) => {
      const needed = ifNeeded === undefined ? {} : { onlyIfOffScreen: true, last: ifNeeded.last };
      const token = ++revealToken.current;
      const request = (pane: SlotId): RevealRequest =>
        glideIn === undefined
          ? { offset, token, moveCaret, ...needed }
          : pane === glideIn
            ? { offset, token, moveCaret, ...needed, glide: true }
            : // The pane not read follows the gliding one through the link.
              { offset, token, moveCaret, scrolls: false };
      setReveal({ a: request("a"), b: request("b") });
    },
    []
  );

  /**
   * Shows an offset in the pane it was asked about: in both of the workspace's
   * panes where it is one of theirs, and in the part alone where it is a part's
   * — an offset in a part means nothing in the file behind it.
   *
   * `moveCaret` (default `true`) is forwarded to the reveal: navigation takes
   * the caret along, while a range that is selected and then shown does not.
   * `ifNeeded` leaves a range already on screen where it is, and centres one
   * that is not. `glide` glides `pane` there — a step through search matches —
   * and the other of the workspace's panes follows it through the link.
   */
  const revealIn = useCallback(
    (pane: PaneId, offset: number, moveCaret = true, ifNeeded?: IfNeeded, glide = false) => {
      if (isSlot(pane)) revealInBoth(offset, moveCaret, ifNeeded, glide ? pane : undefined);
      else {
        const needed = ifNeeded === undefined ? {} : { onlyIfOffScreen: true, last: ifNeeded.last };
        setReveal({
          [pane]: { offset, token: ++revealToken.current, moveCaret, ...needed, glide },
        });
      }
    },
    [revealInBoth]
  );

  // A search that lands on a match puts the caret there and shows it, with the bar up or not:
  // ⌘G with the bar closed steps the set the bar left, and is a landing like any other.
  useMatchLanding(search, revealIn);

  /**
   * The link in a part's header was clicked: the parent comes to the front with
   * the source selected in its dump. Nothing at all once the parent is gone.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.revealOrigin
   */
  // What an agent's `reveal` does: the same as a tool's reveal — the pane in front, the range
  // selected and shown, the caret alone when nothing is selected — and not a step of the history by
  // itself, the tool having recorded the place it left (`Design/PORT_AGENT.md`).
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.revealForTool
  useEffect(() => {
    // One of a comparison's two panes becomes the active one, as `activateOwnPane` does.
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.activateOwnPane
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.bringForward
    const bringForward = (pane: PaneId) => {
      // In the desktop shell the window holding the pane comes to the front with it (D7d).
      desktopWindowFocus()?.();
      if (isSlot(pane)) {
        foldParts();
        setActivePane(pane);
      } else {
        raisePart(pane);
      }
    };
    agentShell.bringForward = bringForward;
    // A dialog the person is in the middle of is not driven over.
    agentShell.busy = () =>
      document.querySelector("dialog:modal") === null ? undefined : "A dialog is open.";
    agentShell.reveal = async (pane, start, end, select, glide = false) => {
      bringForward(pane);
      if (select) await paneState(pane)?.typing.setSelection(start, end);
      // Centred as a tool's reveal is — always, not only when off screen — and glided to when
      // asked, the reader's pane alone, as the difference arrows do.
      revealIn(pane, start, !select, undefined, glide);
    };
    agentShell.openInNewWindow = openInNewWindow;
    agentShell.openSettings = () => {
      setSettingsTab("agent");
      setSettingsOpen(true);
    };
    return () => {
      agentShell.reveal = undefined;
      agentShell.bringForward = undefined;
      agentShell.busy = undefined;
      agentShell.openInNewWindow = undefined;
      agentShell.openSettings = undefined;
    };
  }, [revealIn, openInNewWindow]);

  // The agent service reads its switches and opens its endpoint if it was on, where there is a shell
  // to serve through. The Analysis Server's tab runs the calls on its panels as a window of the
  // workspace runs them on its files (11h).
  useEffect(() => {
    if (agentService.isAvailable) {
      void agentService.start();
      // The desktop shell's service runs in its main process, and its calls on this window's
      // documents are run here (D7d).
      if (agentService.role === "runner") runAgentCallsForHost();
    }
  }, []);

  const showSource = useCallback(
    (parent: PaneId, [start, end]: readonly [number, number]) => {
      // Raising one panel folds the other: there is only ever one up. A parent
      // that is one of the workspace's own panes needs the stage cleared —
      // folding only this panel would leave another covering the very bytes this
      // is here to show.
      if (isSlot(parent)) foldParts();
      else raisePart(parent);
      void paneState(parent)?.typing.setSelection(start, end);
      // The source range is selected, then shown: scroll alone, so the caret
      // move a plain reveal makes does not collapse the selection.
      revealIn(parent, start, false);
    },
    [revealIn]
  );

  // A part in another window asks for its source here: this window comes to the front with it.
  useEffect(() => {
    parentLinkHost.reveal = (parent, range) => {
      desktopWindowFocus()?.();
      showSource(parent, range);
    };
    return () => {
      parentLinkHost.reveal = undefined;
    };
  }, [showSource]);

  const showOrigin = useCallback(
    async (pane: PaneId) => {
      const origin = paneState(pane)?.origin;
      if (origin === undefined || (await origin.state()) === "parentClosed") return;
      const parent = origin.parent;
      // A parent shown in another window is shown there, that window brought forward.
      if (parent === undefined) revealElsewhere(origin.parentSession, origin.sourceRange);
      else showSource(parent, origin.sourceRange);
    },
    [showSource]
  );

  /**
   * Update in Parent: the part's bytes put back where they came from, and then
   * shown there.
   *
   * Showing them is the other half of the command rather than a courtesy: the
   * write went into a document the reader cannot see — it is behind the panel
   * they are standing in — so the panel that holds the parent is raised, or the
   * stage cleared where the parent is one of the workspace's own panes, and the
   * bytes that just landed are selected.
   *
   * @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.performUpdateInParent
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.revealUpdateDestination
   */
  const putBack = useCallback(
    async (pane: PaneId) => {
      const outcome = await updateInParent(pane);
      if (outcome.kind !== "updated") return;
      await showOrigin(pane);
    },
    [showOrigin]
  );

  /**
   * Centres a join's seam in the pane that took the file.
   *
   * The document has already put the caret at the start of the added part —
   * `0` for an insert, the old end for an append — so the reveal leaves it
   * there and only scrolls. The other pane is not asked: the link follows the
   * scroll, and its caret is not the join's business.
   *
   * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
   * @upstream-differs upstream's join notifies the view to centre its caret; here the shell asks the pane
   */
  const revealSeam = useCallback((pane: PaneId) => {
    const document = paneState(pane)?.document;
    if (document === undefined) return;
    setReveal({
      [pane]: { offset: document.selection.start, token: ++revealToken.current, moveCaret: false },
    });
  }, []);

  /**
   * Brings back into view the caret an undo or a redo restored.
   *
   * The histories put the caret where the edit began — the top of the file for
   * an undone join, the seam for a redone one — and a pane still showing the
   * rows it was showing before has the place the step was about off screen.
   *
   * Upstream's `.center` is not "scroll to the caret": it centres **only if the
   * caret landed outside the viewport**, which is `onlyIfOffScreen`. The
   * document has already restored the caret, so this is the scroll alone.
   *
   * Registered rather than called, because all three doors onto undo — the
   * keyboard, the pane's own handler and the Edit menu — reach the router, and
   * none of them should have to remember to reveal; the router knows when a step
   * was actually taken.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.undo
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.redo
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.SelectionReveal
   */
  useEffect(() => {
    undoHooks.onCaretRestored = (pane: PaneId) => {
      const document = paneState(pane)?.document;
      if (document === undefined) return;
      setReveal({
        [pane]: {
          offset: document.selection.start,
          token: ++revealToken.current,
          moveCaret: false,
          onlyIfOffScreen: true,
        },
      });
    };
    return () => {
      undoHooks.onCaretRestored = undefined;
    };
  }, []);

  /**
   * A tool has put a zone in focus — a FIT row the user picked, an MEA row, a
   * node in the tree. That is a range the user is being shown, so the dump goes
   * to its start: the scroll alone, and only when it is not on screen already.
   * The caret and the selection are deliberately untouched, because looking
   * somewhere is not the same as putting the insertion point there.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.showZoneStartForTool
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.revealOffsetIfOffScreen
   */
  useEffect(() => {
    // The view going to a zone is a place left when it takes the caret off screen, as any scroll
    // does (`followCaretVisibility`): a row picked to look at the dump is one the reader may
    // want to come back from (§10.6).
    zoneHooks.onZoneFocused = (pane: PaneId, offset: number) => {
      setReveal({
        [pane]: {
          offset,
          token: ++revealToken.current,
          moveCaret: false,
          onlyIfOffScreen: true,
        },
      });
    };
    return () => {
      zoneHooks.onZoneFocused = undefined;
    };
  }, []);

  /**
   * Joins bytes into a pane's content, wherever they came from (§22).
   *
   * One function for the three doors onto a join — the menu's file picker, a
   * file dropped on a band, and another pane dropped on one — because all three
   * end in `joinIntoPane` with a source; only the source differs, and a join
   * already copies, which is what makes a pane-to-pane join the same act as a
   * file's rather than a second operation.
   *
   * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
   * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.joinFile
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.appendFileInPane
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.insertFileAtStartInPane
   */
  const joinInto = useCallback(
    async (
      pane: PaneId,
      position: JoinPosition,
      donor: JoinDonor,
      source: ByteStorage,
      sourceName: string,
      sourceFile?: OpenedFile | undefined
    ) => {
      // Asked before anything else: whether the join was meant at all, then what it does to the
      // edits not yet saved.
      if (!(await askBeforeJoin(pane, position, donor))) return;
      // The name the pane's content carries now, remembered before the join detaches the
      // document: the note after it names both sources (§22.2).
      const originalName = paneState(pane)?.name ?? "";
      try {
        await joinIntoPane({ pane, source, sourceName, position, sourceFile });
        revealSeam(pane);
        // A panel's pane is not one of the tab's two: it keeps the keyboard, and the tab's active
        // pane stays what it was.
        // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.activate
        if (!isSlot(pane)) focusDump(pane);
        // §22.2: the transient status line names both sources and the total size.
        showTransientMessage(
          pane,
          joinNote(position, sourceName, originalName, paneState(pane)?.document.size ?? 0)
        );
      } catch (error) {
        if (error instanceof JoinEmpty) {
          const alert = joinEmptyAlert(donor.kind === "file", sourceName);
          reportAlert(alert.title, alert.message);
          return;
        }
        reportAlert(
          L("Could not join the pane."),
          error instanceof Error ? error.message : L("That file could not be joined."),
          "problem"
        );
      }
    },
    [revealSeam]
  );

  /**
   * A pane dropped on another pane's band: a copy of that pane's content into
   * the other one (§22.4).
   *
   * The donor here is a pane, and its file — if it has one — is not what the
   * copy is: the copy is the pane's *content at the moment of the join*, which
   * the source pane may go on to edit. So the joined piece is linked to a
   * snapshot of that content, named after the pane: the image measures itself
   * against what was actually copied (§21.7). Where the browser grants no
   * private storage to put a snapshot in, the join goes ahead without a link.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performPaneDrop
   * @upstream-differs upstream joins the source pane's *file* — the document's URL — so both
   * halves are measured against what is on disk; the web snapshots the content,
   * because the source pane's file may be a private snapshot of its own and the
   * source pane may be edited afterwards
   */
  const paneJoinInto = useCallback(
    async (pane: SlotId, position: JoinPosition, from: SlotId) => {
      const source = paneState(from);
      if (source === undefined) return;
      let sourceFile: OpenedFile | undefined;
      if (OpfsScratchStore.isAvailable()) {
        try {
          const snapshot = await operate(source.document, "snapshot");
          sourceFile = {
            name: source.name,
            size: snapshot.size,
            lastModified: Date.now(),
            source: snapshot,
          };
        } catch {
          // A link to the source pane's own file would measure the copy against
          // bytes it never had: the join still copies, and goes on without a link.
        }
      }
      await joinInto(
        pane,
        position,
        { kind: "pane", pane: from },
        source.document.storage,
        source.name,
        sourceFile
      );
    },
    [joinInto]
  );

  /**
   * Append File… / Insert File at Start… (§22).
   *
   * A join copies: the file that is picked is not consumed, and neither is the
   * pane's own content — what changes is this pane, which stops being the file
   * it was opened from and says so in its header.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.appendFile
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.insertFileAtStart
   */
  const doJoin = useCallback(
    async (pane: PaneId, position: JoinPosition) => {
      try {
        const [picked] = await openFiles({
          multiple: false,
          capabilities: workspaceStore.getSnapshot().capabilities,
        });
        if (picked === undefined) return;
        await joinInto(
          pane,
          position,
          { kind: "file", file: picked },
          new FileBackedStorage(picked.source, new ChunkCache()),
          picked.name,
          picked
        );
      } catch (error) {
        reportAlert(
          L("Could not join the pane."),
          error instanceof Error ? error.message : L("That file could not be joined."),
          "problem"
        );
      }
    },
    [joinInto]
  );

  /**
   * The pane a band on a single-file workspace acts on, and in which band's
   * sense: the three bands over the file act on the file's own pane, the free
   * half acts on the empty one.
   *
   * The one open pane is read from the workspace rather than assumed to be `a`:
   * open two files and close the first, and the lone file is in `b`.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.singleFilePaneDrop
   */
  const singleFileBandTarget = useCallback((band: SingleFileDropTarget): SlotId => {
    const { panes } = workspaceStore.getSnapshot();
    const lone = panes.a === undefined ? "b" : "a";
    return singleFilePaneDrop(band, { open: lone, free: lone === "a" ? "b" : "a" }).pane;
  }, []);

  /**
   * What letting the pane in flight go on `target`'s `band` would mean, or the
   * refusal when it would mean nothing.
   *
   * The decision is `PaneDrop`'s and is pure. What this adds is where the
   * dragged pane lives — the store's own record, since a browser hides a drag's
   * payload from every `dragover` — and the three guards the pure rule cannot
   * see because they are about the workspace rather than about the drop: a
   * target that must be open, a source with bytes to copy, and a free half that
   * must really be free.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.paneDropOutcome
   * @upstream-differs every drop is in its origin window: one workspace per browser tab (D11), so
   * `inOriginWindow` is always true and `Outcome.move` is unreachable from the app
   */
  const paneDropOutcomeFor = useCallback(
    (
      dragging: SlotId,
      target: SlotId,
      band: SingleFileDropTarget,
      copying: boolean
    ): PaneDropOutcome => {
      const { panes } = workspaceStore.getSnapshot();
      const source = panes[dragging];
      if (source === undefined) return PANE_DROP_NONE;
      const outcome = paneDropOutcome(
        dragging,
        { kind: "pane", index: target, inOriginWindow: true, band },
        copying
      );
      // A join needs somewhere to land: the target's own emptiness is the only
      // case the pure rule cannot see.
      if (outcome.kind === "join" && panes[target] === undefined) return PANE_DROP_NONE;
      // A copy needs bytes to copy, and that is all it needs: where it lands is
      // the drop's business. `canDuplicate` is deliberately not asked — it
      // speaks for the menu command, whose copy has to find a *free* pane, while
      // a drop names the pane itself and may replace an occupied one.
      if (outcome.kind === "duplicate") {
        if (source.document.size === 0) return PANE_DROP_NONE;
        // One exception: the free half of a single-file workspace *is* the
        // empty pane. If that pane is occupied the half is not on screen, and a
        // copy aimed at it has nowhere to go.
        if (band === "addSecond" && panes[target] !== undefined) return PANE_DROP_NONE;
      }
      return outcome;
    },
    []
  );

  /**
   * What letting another window's pane go on `target`'s `band` would mean
   * (`Design/DESKTOP_WINDOWS.md`, D5): upstream's rule with the pane from elsewhere — the middle
   * band and the free half move it here, Option copies it, the ends join it — and the guards the
   * rule cannot see, answered from what the other window announced.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.paneDropOutcome
   */
  const remoteDropOutcomeFor = useCallback(
    (
      remote: RemoteDraggedPane,
      target: SlotId,
      band: SingleFileDropTarget,
      copying: boolean
    ): PaneDropOutcome => {
      const { panes } = workspaceStore.getSnapshot();
      // A fragment panel from there becomes the pane it is let go on, by the panels' own rule.
      if (!isSlot(remote.slot)) {
        return fragmentDropOutcome(target, band, panes[target] !== undefined, remote.size, copying);
      }
      const outcome = paneDropOutcome(
        remote.slot,
        { kind: "pane", index: target, inOriginWindow: false, band },
        copying
      );
      if (outcome.kind === "join" && panes[target] === undefined) return PANE_DROP_NONE;
      // A copy needs bytes to copy; an empty pane moved is still a pane.
      if (outcome.kind === "duplicate" && remote.size === 0) return PANE_DROP_NONE;
      if (band === "addSecond" && panes[target] !== undefined) return PANE_DROP_NONE;
      return outcome;
    },
    []
  );

  /**
   * Another window's pane let go here: moved into the slot, copied into it, or joined onto it.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performPaneDrop
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.movePaneHere
   * @upstream-differs the pane crosses as its workspace record (`paneTransfer.ts`), its undo history
   * staying behind
   */
  const performRemotePaneDrop = useCallback(
    async (
      remote: RemoteDraggedPane,
      target: SlotId,
      band: SingleFileDropTarget,
      copying: boolean
    ) => {
      const outcome = remoteDropOutcomeFor(remote, target, band, copying);
      const { panes } = workspaceStore.getSnapshot();
      if (outcome.kind === "join") {
        const taken = await panePeer()?.take(remote.from, remote.slot, true);
        if (taken?.kind !== "copy") return;
        await joinInto(
          target,
          outcome.at,
          { kind: "carried" },
          new FileBackedStorage(taken.content, new ChunkCache()),
          taken.name,
          {
            name: taken.name,
            size: taken.content.size,
            lastModified: Date.now(),
            source: taken.content,
          }
        );
        return;
      }
      if (outcome.kind !== "move" && outcome.kind !== "duplicate") return;
      const occupant = panes[target];
      if (occupant?.document.isDirty === true) {
        if (!(await askConfirm(replacing(occupant.name, remote.name)))) {
          return;
        }
      }
      await bringPane(remote.from, remote.slot, target, outcome.kind === "duplicate");
    },
    [remoteDropOutcomeFor, joinInto]
  );

  /**
   * One of this window's fragment panels let go on one of its panes: the panel becomes that pane,
   * or with Option a copy of it is made there (`7a11bed`).
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performFragmentDrop
   * @upstream-differs the part becomes a document of its own, its way home staying behind
   * (`paneTransfer.ts`, `releasePart`)
   */
  const performPartDrop = useCallback(
    async (part: PartId, target: SlotId, band: SingleFileDropTarget, copying: boolean) => {
      const { panes, parts } = workspaceStore.getSnapshot();
      const source = parts[part];
      if (source === undefined) return;
      const outcome = fragmentDropOutcome(
        target,
        band,
        panes[target] !== undefined,
        source.document.size,
        copying
      );
      if (outcome.kind !== "move" && outcome.kind !== "duplicate") return;
      const occupant = panes[target];
      if (occupant?.document.isDirty === true) {
        if (!(await askConfirm(replacing(occupant.name, source.name)))) {
          return;
        }
      }
      await bringPane(undefined, part, target, outcome.kind === "duplicate");
    },
    []
  );

  /**
   * A pane, or files, let go on the New Window strip: a new window, cascaded off this one, that
   * takes them up as it comes up.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.tearOffPaneToNewTab
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openFilesInNewTab
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.tearOffFragmentToNewTab
   */
  const paneToNewWindow = useCallback((pane: StripPane) => {
    const peer = panePeer();
    if (peer === undefined) return;
    const from = pane.from ?? peer.me;
    // The window it is in stays until the new one has asked for it.
    if (!peer.expect(from, pane.slot, pane.copy)) return;
    desktopBridge()?.newWindow({
      kind: "pane",
      from,
      slot: pane.slot,
      copy: pane.copy,
    });
  }, []);
  const filesToNewWindow = useCallback((transfer: DataTransfer) => {
    void filesFromDrop(transfer).then((files) => {
      const peer = panePeer();
      if (peer === undefined || files.length === 0) return;
      takeDropFocus();
      desktopBridge()?.newWindow({ kind: "files", from: peer.me, ask: peer.offerFiles(files) });
    });
  }, []);

  /**
   * The answer a region asks for, for the pane it stands for.
   *
   * @upstream ByteRipperApp/DragDrop/DropBands.swift#PaneDropBandsView.paneDropOutcome
   */
  const outcomeResolverFor = useCallback(
    (target: SlotId) => (band: SingleFileDropTarget, copying: boolean) => {
      const dragging = draggedPaneId();
      if (dragging !== undefined) return paneDropOutcomeFor(dragging, target, band, copying);
      // One of this window's fragment panels, carried by its pill (D6).
      const part = draggedPartId();
      if (part !== undefined) {
        const { panes, parts } = workspaceStore.getSnapshot();
        return fragmentDropOutcome(
          target,
          band,
          panes[target] !== undefined,
          parts[part]?.document.size ?? 0,
          copying
        );
      }
      const remote = draggedRemotePane();
      if (remote !== undefined) return remoteDropOutcomeFor(remote, target, band, copying);
      return PANE_DROP_NONE;
    },
    [paneDropOutcomeFor, remoteDropOutcomeFor]
  );

  emptyWindowDrop.current = {
    outcome: (copying) => {
      // There is no pane to fill in a tab with no files of its own.
      if (tab !== undefined) return undefined;
      const { panes } = workspaceStore.getSnapshot();
      if (PANE_IDS.some((slot) => panes[slot] !== undefined)) return undefined;
      const outcome = outcomeResolverFor("a")("replace", copying);
      return outcome.kind === "move" || outcome.kind === "duplicate" ? outcome : undefined;
    },
    perform: (copying) => {
      const part = draggedPartId();
      if (part !== undefined) {
        void performPartDrop(part, "a", "replace", copying);
        return;
      }
      const remote = draggedRemotePane();
      if (remote !== undefined) void performRemotePaneDrop(remote, "a", "replace", copying);
    },
  };

  /**
   * Performs whatever the drop means. Nothing here is a new operation — each
   * case is a command that already exists, with its own tests.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performPaneDrop
   */
  const performPaneDrop = useCallback(
    (dragging: SlotId, target: SlotId, band: SingleFileDropTarget, copying: boolean) => {
      const outcome = paneDropOutcomeFor(dragging, target, band, copying);
      const { panes } = workspaceStore.getSnapshot();
      switch (outcome.kind) {
        case "swap":
          // Two panes of one workspace trade places. Which file is on the left
          // is how a person keeps "the one that works" apart from the other, so
          // the pair moves together.
          swapPanes();
          return;
        case "join":
          void paneJoinInto(target, outcome.at, dragging);
          return;
        case "duplicate": {
          const occupant = panes[target];
          // Replacing an occupied pane throws away whatever is unsaved in it,
          // and the drop named that pane. A free one — the single-file half —
          // has nothing to lose and is not asked about.
          //
          // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.copyPane
          // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmReplaceDirtyPane
          // @upstream-differs upstream offers Save and Replace / Replace Without Saving / Cancel;
          // the web asks a plain confirm and replaces, as closing a dirty pane does
          const from = panes[dragging]?.name ?? L("the pane");
          void (async () => {
            if (
              occupant?.document.isDirty === true &&
              !(await askConfirm(replacing(occupant.name, from)))
            )
              return;
            // Into the free half it is File ▸ Duplicate, which reports itself; a pane the copy
            // replaces was named by the question and says no more, as upstream's `copyPane`.
            // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performPaneDrop
            await (occupant === undefined ? duplicateWithNote(dragging) : duplicatePane(dragging));
          })().catch((error: unknown) =>
            reportAlert(
              L("Could not duplicate the file."),
              error instanceof Error ? error.message : L("That copy could not be made."),
              "problem"
            )
          );
          return;
        }
        case "move":
          // A pane arriving from another window, which one workspace per browser
          // tab cannot produce (D11).
          return;
        case "none":
          return;
      }
    },
    [paneDropOutcomeFor, paneJoinInto]
  );

  /**
   * Says what became of the files a gesture could not take.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.notifyIgnored
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.notifyJoinIgnored
   */
  const noteIgnored = useCallback((count: number, gesture: "open" | "join") => {
    if (count <= 0) return;
    const alert = ignoredFilesAlert(count, gesture);
    reportAlert(alert.title, alert.message);
  }, []);

  /**
   * The first file takes `target`; a second takes the other pane when that one
   * is free, and is ignored with the rest when it is not.
   *
   * One file per call, because that is what the opener takes into a named slot —
   * and the pane the drop landed on is the one left active, whatever the second
   * file does.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.handleComparisonDrop
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openIntoPane
   */
  const openFilesAt = useCallback(
    (target: SlotId, first: OpenedFile, extra: OpenedFile[], plusSecond: boolean) => {
      accept([first], target);
      const other: SlotId = target === "a" ? "b" : "a";
      const second = extra[0];
      const takesSecond =
        plusSecond &&
        second !== undefined &&
        workspaceStore.getSnapshot().panes[other] === undefined;
      if (takesSecond) {
        accept([second], other);
        setActivePane(target);
      }
      noteIgnored(extra.length - (takesSecond ? 1 : 0), "open");
    },
    [accept, noteIgnored]
  );

  /**
   * A file dropped on a comparison pane's band (§4.3, §22.4): the two ends join
   * it into that pane, the middle replaces what the pane holds.
   *
   * The join takes one file: a list joined in one gesture is deliberately not
   * this, and saying what became of the rest is the whole of what happens to
   * them. The replace band takes two — the first into the pane it landed on, the
   * second into the other one when that one is free, which is how a comparison
   * is opened with a drag — and ignores the rest.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.handleComparisonBandDrop
   */
  const handleComparisonBandDrop = useCallback(
    (target: SlotId, band: SingleFileDropTarget, files: OpenedFile[]) => {
      const [first, ...extra] = files;
      if (first === undefined) return;
      if (isJoin(band)) {
        void joinInto(
          target,
          band === "insertAtStart" ? "start" : "end",
          { kind: "file", file: first },
          new FileBackedStorage(first.source, new ChunkCache()),
          first.name,
          first
        );
        noteIgnored(extra.length, "join");
        return;
      }
      openFilesAt(target, first, extra, true);
    },
    [joinInto, noteIgnored, openFilesAt]
  );

  /**
   * A file dropped on a single-file workspace's zone (§4.3, §22.4). The zone
   * says which pane it acts on: the three bands over the open file act on that
   * file, the free half opens the drop as the second one.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.handleSingleFileDrop
   */
  const handleSingleFileDrop = useCallback(
    (band: SingleFileDropTarget, files: OpenedFile[]) => {
      const [first, ...extra] = files;
      if (first === undefined) return;
      const target = singleFileBandTarget(band);
      if (isJoin(band)) {
        void joinInto(
          target,
          band === "insertAtStart" ? "start" : "end",
          { kind: "file", file: first },
          new FileBackedStorage(first.source, new ChunkCache()),
          first.name,
          first
        );
        noteIgnored(extra.length, "join");
        return;
      }
      // The free half takes one file and only one: the pane beside the open file
      // is what it is for, and there is nowhere else for the rest to go.
      openFilesAt(target, first, extra, band === "replace");
    },
    [joinInto, noteIgnored, openFilesAt, singleFileBandTarget]
  );

  /**
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.deleteBytes
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.deletePaneSelection
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.deleteSelectionOrCaret
   */
  const doDeleteBytes = useCallback(() => {
    // With nothing selected, the byte at the caret, as upstream's Delete Bytes takes it.
    // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.deleteSelectionOrCaret
    void paneState(paneInFront())?.typing.deleteBytes("forward");
  }, []);

  /**
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.nextDifference
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.previousDifference
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.nextSameBlock
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.previousSameBlock
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.navigateBlock
   * @upstream ByteRipperApp/Window/ComparisonCoordinator.swift#ComparisonCoordinator.findBlock
   */
  const navigate = useCallback(
    (what: "difference" | "same", direction: 1 | -1) => {
      const hunks = diff.hunks;
      if (hunks === undefined) return;
      // The comparison is the workspace's, not the front surface's: a part is
      // one document with nothing beside it to differ from.
      if (!windowPanesAreReachable(workspaceStore.getSnapshot())) return;

      const from = selections[state.activePane].start;
      const target =
        what === "difference"
          ? direction > 0
            ? hunks.nextDifference(from)
            : hunks.previousDifference(from)
          : direction > 0
            ? hunks.nextSame(from)
            : hunks.previousSame(from);
      if (target === undefined) {
        // Nothing that way. Upstream says so in the panes' comparison line,
        // which the next coordinator refresh overwrites — the same slot and the
        // same two seconds the pane's other transient messages get. It beeps
        // besides; a page's sound is not the app's to make (see FindBar).
        // @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.showNavigationMessage
        // @web-only no beep: upstream's NSSound.beep() has no page equivalent
        // the app may rely on
        showTransientMessage(
          state.activePane,
          what === "difference" ? L("No more difference") : L("No more same block")
        );
        return;
      }

      // Forward lands on the block's first byte, backward on its LAST — not on
      // the byte past it. Landing past the block would let the next Previous
      // press find the same block again and go nowhere.
      const offset = direction > 0 ? target.start : Math.max(target.start, target.end - 1);
      recordJump(state.activePane);
      // Both carets move, and only the pane the reader is in scrolls — gliding, so the rows show
      // which way the block lay; the other follows through the panes' synchronized scroll. Two
      // glides would race, and where one file is shorter its pane's clamped place could win over
      // the reader's centred one.
      // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.land
      const reader = state.activePane;
      setReveal({
        [reader]: { offset, token: ++revealToken.current, glide: true },
        [reader === "a" ? "b" : "a"]: { offset, token: revealToken.current, scrolls: false },
      });
    },
    [diff.hunks, selections, state.activePane]
  );
  navigateRef.current = navigate;

  /**
   * Where a pane's selection is recorded — and only when it has moved.
   *
   * The same numbers in a new object are not a change, and saying they are is
   * a loop: the pane reports its selection whenever this callback's identity
   * changes, and a state write here re-renders the shell, which would hand it
   * another one. Measured at ~600 renders a second with a panel open, before
   * the guard and the per-pane callbacks below.
   */
  const noteSelection = useCallback((pane: PaneId, selection: { start: number; end: number }) => {
    setSelections((current) => {
      const held = current[pane];
      if (held !== undefined && held.start === selection.start && held.end === selection.end) {
        return current;
      }
      return { ...current, [pane]: selection };
    });
  }, []);

  /**
   * One callback per pane, kept for as long as the shell lives: a pane reports
   * its selection from an effect keyed on this function, so a fresh one each
   * render would have it re-subscribing — and reporting — on every render.
   */
  const selectionReporters = useRef(new Map<PaneId, (s: { start: number; end: number }) => void>());
  const reportSelection = useCallback(
    (pane: PaneId) => {
      const held = selectionReporters.current.get(pane);
      if (held !== undefined) return held;
      const made = (selection: { start: number; end: number }) => {
        noteSelection(pane, selection);
        // A caret that has moved onto the screen is watched from here on: the view leaving it
        // is a step of the navigation history (§10.6).
        noteCaretIfOnScreen(pane);
      };
      selectionReporters.current.set(pane, made);
      return made;
    },
    [noteSelection]
  );

  /**
   * The reporter of a Code panel's dump, which tells the code pane too: the selection made in the
   * bytes shows the instruction that holds it. One per pane and per code pane, so the dump is not
   * handed a new one on every render.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.onSelectionObserved
   * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
   */
  const codeReporters = useRef(
    new WeakMap<
      (selection: { start: number; end: number }) => void,
      (selection: { start: number; end: number }) => void
    >()
  );
  const selectionAlso = useCallback(
    (pane: PaneId, code: (selection: { start: number; end: number }) => void) => {
      const held = codeReporters.current.get(code);
      if (held !== undefined) return held;
      const report = reportSelection(pane);
      const made = (selection: { start: number; end: number }) => {
        report(selection);
        code(selection);
      };
      codeReporters.current.set(code, made);
      return made;
    },
    [reportSelection]
  );

  /**
   * What a Code panel's pane does with the bytes of an instruction or of a global: selects them
   * in the dump under it, and shows them.
   *
   * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
   */
  const codeSelectors = useRef(new Map<PaneId, (range: { start: number; end: number }) => void>());
  const codeSelector = useCallback(
    (pane: PaneId) => {
      const held = codeSelectors.current.get(pane);
      if (held !== undefined) return held;
      const made = (range: { start: number; end: number }) => {
        void paneState(pane)?.typing.setSelection(range.start, range.end);
        // Selected, then shown: scroll alone, so the reveal does not collapse the selection.
        revealIn(pane, range.start, false);
      };
      codeSelectors.current.set(pane, made);
      return made;
    },
    [revealIn]
  );

  /**
   * What a Code panel's pane does with the bytes a name in the C stands for — reached by
   * Ctrl-click or Show in Dump: selects them, shows them, and gives them the find
   * indicator's yellow plate, so the eye finds them in the dump.
   *
   * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.point
   * @upstream-differs no hop: the web's find indicator is flat (G9)
   */
  const codePointers = useRef(new Map<PaneId, (range: { start: number; end: number }) => void>());
  const codePointer = useCallback(
    (pane: PaneId) => {
      const held = codePointers.current.get(pane);
      if (held !== undefined) return held;
      const select = codeSelector(pane);
      const made = (range: { start: number; end: number }) => {
        select(range);
        setPointed((current) => {
          const next = { ...current };
          const document = paneState(pane)?.document;
          if (range.end > range.start && document !== undefined) {
            next[pane] = {
              document: documentKey(document),
              range: { start: range.start, end: range.end },
            };
          } else delete next[pane];
          return next;
        });
      };
      codePointers.current.set(pane, made);
      return made;
    },
    [codeSelector]
  );
  /** The match a pane's dump plates: its pointed bytes while selected, else the search's. */
  const plateFor = (pane: PaneId) => {
    const held = pointed[pane];
    const document = paneState(pane)?.document;
    // Bytes pointed at in a document the pane has since given up are no longer its own.
    const own =
      held !== undefined && document !== undefined && held.document === documentKey(document)
        ? held.range
        : undefined;
    return plateMatch(own, selections[pane], resultsFor(search, pane).current);
  };

  // A function's body shown in the part's dump: brought there, centred, the selection the reader's.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  const codeRevealers = useRef(new Map<PaneId, (range: { start: number; end: number }) => void>());
  const codeRevealer = useCallback(
    (pane: PaneId) => {
      const held = codeRevealers.current.get(pane);
      if (held !== undefined) return held;
      const made = (range: { start: number; end: number }) => revealIn(pane, range.start, false);
      codeRevealers.current.set(pane, made);
      return made;
    },
    [revealIn]
  );

  /**
   * What every pane menu can do. Each takes the pane it acts on, because a
   * right-click menu acts on the pane it was opened over — which the click has
   * just made active, but the item says so rather than assuming it.
   *
   * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.offsetContextTarget
   */
  const menuActions = useMemo<PaneMenuActions>(
    () => ({
      onNew: () => openEmptyInPane(slotForNewFile()),
      onOpen: (into) => void open(into),
      onSave: () => void doSave(false),
      onSaveAs: () => void doSave(true),
      onRename: (pane) => setRenamingPane(pane),
      onRevert: doRevert,
      onDuplicate: doDuplicate,
      onOpenInNewWindow:
        panePeer() === undefined
          ? undefined
          : inDesktopShell()
            ? (pane: PaneId) => paneToNewWindow({ from: undefined, slot: pane, copy: false })
            : (pane: PaneId) => paneToNewTab(pane),
      onClose: (pane) => void closeWithWarning(pane),
      onFill: () => setFillOpen(true),
      onDeleteBytes: doDeleteBytes,
      onSelectBlockFrom: (pane, offset) => setSelectBlock({ pane, start: offset }),
      onSplitHere: (pane, offset) => setCutAt({ pane, offset }),
      onSelectZone: (pane, zone, offset) => {
        const slot = paneState(pane);
        if (slot === undefined) return;
        recordJump(pane);
        // A selection is one stretch: for a scattered zone, the one the menu was opened on.
        const stretch = zoneStretchContaining(zone, offset) ?? zoneStretches(zone)[0];
        if (stretch === undefined) return;
        void slot.typing.setSelection(stretch.start, stretch.end);
        // The zone is selected, then shown: scroll alone, so the reveal's caret
        // move does not collapse the selection just made.
        revealIn(pane, stretch.start, false);
        // The bytes are the host's half; telling the tool that published the
        // zone is the other one, and it is the only side that knows what the
        // zone stands for.
        // @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.selectZone
        zoneSelected(pane, zone.id);
      },
      onJoin: (pane, position) => void doJoin(pane, position),
      onSegments: (pane) => setSegmentsPane({ pane }),
      onEditSegment: (pane, pieceIndex) => setSegmentsPane({ pane, editingPiece: pieceIndex }),
      onProblem: reportAlert,
      onMessage: showTransientMessage,
    }),
    [
      open,
      doSave,
      doRevert,
      doDuplicate,
      closeWithWarning,
      doDeleteBytes,
      doJoin,
      revealIn,
      paneToNewWindow,
    ]
  );

  const panes = (["a", "b"] as const).filter((id) => state.panes[id] !== undefined);
  const stripShown = useStore(newWindowStripStore).shown;
  // An empty tab: in the desktop shell its tab on the strip takes the page's own surface (app.css).
  // The page starts marked empty (index.html), so the first colours it hands the shell are right.
  // @web-only the shell's strip of tabs
  const emptyTab = panes.length === 0;
  useEffect(() => {
    if (tab === undefined) document.documentElement.toggleAttribute("data-empty-tab", emptyTab);
  }, [emptyTab, tab]);
  // The window's layout changed — a file opened, a New File made, a second pane come or gone, a
  // pane given another document: the
  // active pane's dump takes the keyboard, so typing goes into the file at once. Not when the
  // focus is somewhere the reader types or moves of their own — a field, a dialog, a list, or a
  // panel risen from the dock (the help, the Agent, a part), which is over the panes.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.apply
  // A pane given another document — a New File into one of two panes — is a new layout too.
  const layoutKey = panes.map((id) => `${id}:${String(state.panes[id]?.document.id)}`).join(",");
  useEffect(() => {
    if (layoutKey === "") return;
    const frame = requestAnimationFrame(() => {
      const now = document.activeElement;
      if (
        now instanceof HTMLElement &&
        (now.isContentEditable ||
          now.closest(
            'input, textarea, select, dialog, [role="dialog"], [role="tree"], [role="grid"], .fragment-panel'
          ) !== null)
      ) {
        return;
      }
      document
        .querySelector<HTMLElement>(".hex-pane[data-active] .hex-scroller")
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [layoutKey]);
  /** The one open pane of a single-file workspace, when there is exactly one. */
  const lone = panes.length === 1 ? panes[0] : undefined;

  /**
   * Hands the files of a drop to whoever asked for them, or says the drop could
   * not be read.
   *
   * Called synchronously from the drop handler, because a `DataTransfer` is
   * emptied the moment the event returns and the reading starts inside here.
   */
  const acceptDroppedFiles = useCallback(
    (transfer: DataTransfer, into: (files: OpenedFile[]) => void) => {
      // Files from another app: the app comes forward with the window they fell on, once
      // there are files — as upstream takes it only for a drop with URLs.
      filesFromDrop(transfer)
        .then((files) => {
          if (files.length > 0) takeDropFocus();
          into(files);
        })
        .catch(() =>
          reportAlert(L("Could not read the file."), L("That file could not be read."), "problem")
        );
    },
    []
  );

  /**
   * A comparison pane's drop region (§22.4): its three bands, and the acts they
   * stand for in this pane.
   *
   * The pane is the region's element — it is what the pointer is over and what
   * the bands divide — so the geometry needs no element of its own.
   *
   * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.bands1
   * @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.bands2
   */
  const comparisonRegionFor = (id: SlotId): PaneDropRegion =>
    paneDropRegion({
      outcomeFor: outcomeResolverFor(id),
      onPaneDropped: (paneId, band, copying) => performPaneDrop(paneId, id, band, copying),
      onRemotePaneDropped: (remote, band, copying) =>
        void performRemotePaneDrop(remote, id, band, copying),
      onPartDropped: (part, band, copying) => void performPartDrop(part, id, band, copying),
      onFilesDropped: (band, event) => {
        if (event.dataTransfer === null) return;
        acceptDroppedFiles(event.dataTransfer, (files) =>
          handleComparisonBandDrop(id, band, files)
        );
      },
    });

  /**
   * A single-file workspace's bands, in the sense of the pane each one acts on:
   * the free half is the empty pane, the three bands over the file are its own.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.singleFilePaneDrop
   */
  const singleFileOutcomeFor: PaneDropOutcomeResolver = (band, copying) =>
    outcomeResolverFor(singleFileBandTarget(band))(band, copying);

  /** @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.handleSingleFileDrop */
  const handleSingleFileFilesDrop = (band: SingleFileDropTarget, event: React.DragEvent) => {
    if (event.dataTransfer === null) return;
    acceptDroppedFiles(event.dataTransfer, (files) => handleSingleFileDrop(band, files));
  };

  /** @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performPaneDrop */
  const handleSingleFilePaneDrop = (paneId: SlotId, band: SingleFileDropTarget, copying: boolean) =>
    performPaneDrop(paneId, singleFileBandTarget(band), band, copying);

  // The width each pane's content actually needs, heard from the pane whenever
  // its measure moves. A double-click on a header grows that pane to it, so far
  // the split's floor allows — a pane already at least that wide is left alone,
  // and a stacked layout has no width to fit. Both upstream's, kept.
  //
  // The report is a stable callback per pane: the pane hands it to its measure
  // effect, which must not re-run for the callback's identity.
  //
  // @upstream ByteRipperApp/Window/ComparisonView.swift#ComparisonView.fitContentWidth
  const paneContentWidth = useRef<Record<SlotId, number>>({ a: 0, b: 0 });
  const reportAContentWidth = useCallback((width: number) => {
    paneContentWidth.current.a = width;
  }, []);
  const reportBContentWidth = useCallback((width: number) => {
    paneContentWidth.current.b = width;
  }, []);
  const fitPaneToContent = useCallback(
    (id: SlotId, event: React.MouseEvent) => {
      if (state.layout !== "sideBySide") return;
      const header = event.currentTarget as HTMLElement;
      const pane = header.closest<HTMLElement>(".hex-pane");
      const workspace = header.closest<HTMLElement>(".app-workspace");
      // A single file has no divider to move and already fills the width, so
      // there is nothing to fit into. Read it from the tree, not the snapshot:
      // the panes may have closed since this callback was last rebuilt.
      if (pane === null || workspace === null || workspace.querySelector(".pane-divider") === null)
        return;
      const fitWidth = paneContentWidth.current[id] + CONTENT_FIT_SLACK;
      if (pane.clientWidth >= fitWidth) return;
      const available = workspace.clientWidth;
      if (available <= 0) return;
      // File A takes the room for itself; File B takes it from what File A is
      // left, so the fitted pane is the one the reader aimed at.
      const firstShare = id === "a" ? fitWidth : available - fitWidth;
      animateSplit(workspace);
      setSplitFraction(clampFraction(firstShare / available));
    },
    [state.layout]
  );

  /**
   * One pane, with whatever drop region it wears — nothing in single-file mode,
   * where the workspace's container owns the drop and draws the bands.
   */
  const paneElement = (
    id: SlotId,
    dropRegion?: PaneDropRegion,
    asCode?: {
      /** The dump's selections, told to the code pane too. */
      readonly onSelection: (selection: { start: number; end: number }) => void;
      /** What the code screen sets in the title bar: its help. */
      readonly headerAccessory?: React.ReactNode;
    }
  ) => {
    const pane = state.panes[id];
    if (pane === undefined) return null;
    const other = id === "a" ? "b" : "a";
    return (
      <PartDump
        // The document, not the file: a join's undo and redo put a different
        // file under the same document, and remounting the dump for it lost the
        // keyboard and the scroll with it.
        key={`${id}:${documentKey(pane.document)}`}
        paneId={id}
        label={id === "a" ? L("File A") : L("File B")}
        name={pane.name}
        document={pane.document}
        wordSize={state.wordSize}
        isActive={state.activePane === id}
        onActivate={() => setActivePane(id)}
        onClose={() => void closeWithWarning(id)}
        // The tab's code screen: the tab closes the tab, and the pane's own ✕ would be a second
        // close.
        // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
        hidesCloseButton={asCode !== undefined}
        headerAccessory={asCode?.headerAccessory}
        differences={diff.index}
        companionSize={state.panes[other]?.document.size}
        peerSelection={state.panes[other] === undefined ? undefined : selections[other]}
        onSelectionChanged={asCode?.onSelection ?? reportSelection(id)}
        revealRequest={reveal[id]}
        typing={pane.typing}
        saved={pane.saved}
        untitled={pane.untitled}
        readOnly={pane.readOnly}
        matches={resultsFor(search, id).matches}
        listedMatches={resultsFor(search, id).listed}
        currentMatch={resultsFor(search, id).current}
        plate={plateFor(id)}
        resultsShown={resultsFor(search, id).resultsShown}
        searchStatus={resultsFor(search, id).status}
        onGoToMatch={revealInBoth}
        headerMenu={(update) => paneFileMenu(state, id, menuActions, update)}
        onUpdateInParent={() => void putBack(id)}
        onRevealOrigin={() => void showOrigin(id)}
        onContentWidth={id === "a" ? reportAContentWidth : reportBContentWidth}
        onHeaderDoubleClick={(event) => fitPaneToContent(id, event)}
        renaming={renamingPane === id}
        onRenameEnd={(typed, commit) => {
          setRenamingPane(undefined);
          if (commit) renamePane(id, typed);
        }}
        onDumpMenu={(event, anchor, onClose) =>
          openContextMenu(event, dumpMenu(state, id, anchor.offset, menuActions), onClose)
        }
        dropRegion={dropRegion}
      />
    );
  };

  /**
   * The tab's code screen, in the place the one dump keeps in single-file mode: the code pane
   * over the pane's bytes, joined to them as a Code panel's is.
   *
   * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
   * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codePaneView
   */
  const codeScreenElement = (id: SlotId) => {
    const pane = state.panes[id];
    if (pane === undefined || !showsCode(pane.code)) return null;
    return (
      <CodeScreenTab key={`code:${id}:${documentKey(pane.document)}`}>
        <CodeScreenView
          screen={pane.code.screen}
          pane={id}
          read={(at, length) => pane.document.read(at, length)}
          size={pane.document.size}
          origin={pane.origin}
          onSelectRange={codeSelector(id)}
          onPointBytes={codePointer(id)}
          onRevealRange={codeRevealer(id)}
          dump={(code, headerAccessory) =>
            paneElement(id, undefined, { onSelection: selectionAlso(id, code), headerAccessory })
          }
        />
      </CodeScreenTab>
    );
  };

  /**
   * The dump inside a fragment panel, with the wiring a pane of the workspace
   * gets: the two menus, the saves, Find and its results, the reveal, and the
   * header's ✕ and name.
   *
   * Written out beside `paneElement` rather than shared with it, because every
   * target differs — upstream writes its own out for the same reason. There is
   * no pane beside a part, so no companion, no peer selection and no
   * differences; the header's ✕ closes the panel rather than emptying a slot;
   * and nothing is dropped on it, the panel being the wall over the panes
   * rather than a target of its own.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Wiring.swift#FragmentPanels.wirePaneView
   */
  /**
   * A part's panel into a tab of its own, from its pill or its header (D6, T5); nothing where no
   * tab can be made beside this one. The catalogue's goes the same way.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.canMoveToNewTab
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.canMoveToNewTab
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.moveToNewTab
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.makeSiblingTab
   */
  const tearOffPart: ((pane: PartId) => void) | undefined =
    panePeer() === undefined
      ? undefined
      : inDesktopShell()
        ? (pane) => paneToNewWindow({ from: undefined, slot: pane, copy: false })
        : (pane) => paneToNewTab(pane);

  const partElement = (pane: PartId, part: PaneState) => {
    const partDump = (
      onSelection: (selection: { start: number; end: number }) => void,
      headerAccessory?: React.ReactNode
    ) => (
      <PartDump
        headerAccessory={headerAccessory}
        key={`${pane}:${documentKey(part.document)}`}
        paneId={pane}
        // The part's own name is all the header has to say: there is no slot to
        // name, and the panel is the only place it can be.
        label={part.name}
        name={part.name}
        document={part.document}
        typing={part.typing}
        saved={part.saved}
        untitled={part.untitled}
        wordSize={state.wordSize}
        // The panel in front is the pane in front: it is the only one in it.
        isActive
        onActivate={() => raisePart(pane)}
        onClose={() => void closeWithWarning(pane)}
        // The header's ⌄: the panel goes down into its pill, and nothing else
        // happens — Esc's answer, on a mark the reader can see.
        onCollapse={foldParts}
        // The pill's Open in New Tab, on the panel that is up: where no tab can be made beside
        // this one, no button.
        // @upstream ByteRipperApp/Fragments/FragmentPanels+Wiring.swift#FragmentPanels.wirePaneView
        onOpenInTab={tearOffPart === undefined ? undefined : () => tearOffPart(pane)}
        readOnly={part.readOnly}
        badge={showsCode(part.code) ? codeBadge() : undefined}
        onSelectionChanged={onSelection}
        revealRequest={reveal[pane]}
        matches={resultsFor(search, pane).matches}
        listedMatches={resultsFor(search, pane).listed}
        currentMatch={resultsFor(search, pane).current}
        plate={plateFor(pane)}
        resultsShown={resultsFor(search, pane).resultsShown}
        searchStatus={resultsFor(search, pane).status}
        onGoToMatch={(offset) => revealIn(pane, offset)}
        headerMenu={(update) => paneFileMenu(state, pane, menuActions, update)}
        onUpdateInParent={() => void putBack(pane)}
        onRevealOrigin={() => void showOrigin(pane)}
        renaming={renamingPane === pane}
        onRenameEnd={(typed, commit) => {
          setRenamingPane(undefined);
          if (commit) renamePane(pane, typed);
        }}
        onDumpMenu={(event, anchor, onClose) =>
          openContextMenu(event, dumpMenu(state, pane, anchor.offset, menuActions), onClose)
        }
      />
    );
    return (
      <>
        {/* The panel's own tool panel, on its own session: Tools ▸ ⟨module⟩ with
          a panel up opens the tool on the panel rather than on the dump behind
          it, and folding the panel gives the command back to the workspace's
          own (G50). */}
        {sessionOn(tools, pane).activeIdentifier === undefined ? null : (
          <ToolPanel
            surface={pane}
            onReveal={(target, start, end, select) => {
              // Not a step of the navigation history by itself: a tool reveals on every row its
              // tree's arrow keys pass, and the tool says which of its moves are the reader's
              // choices (`ToolHost.noteNavigationStep`, §10.6).
              // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.revealForTool
              if (!select || start >= end) {
                // Going there without selecting: the caret moves to the start and the
                // dump shows it, the selection the user may have untouched.
                revealIn(target, start, true);
                return;
              }
              void paneState(target)?.typing.setSelection(start, end);
              // The range is selected, then shown: scroll alone, so the reveal's
              // caret move does not collapse the selection just made.
              revealIn(target, start, false);
            }}
          />
        )}
        {/* The panel's own find bar, over its dump and its map: it searches the part
          alone, keeps its own pattern, and folds into the pill with the panel (§11). Over a
          Code panel's code it stands in the code pane instead, and reads the C.
          @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open */}
        {barFor(search, pane).open && search.codeSurfaces[pane] !== true ? (
          <FindBar surface={pane} />
        ) : null}
        {/* A Code panel's middle is the code pane, its bytes under it (G140): the same dump,
          told of each selection so the code follows it. */}
        {showsCode(part.code) ? (
          <CodeScreenView
            key={`code:${pane}:${documentKey(part.document)}`}
            screen={part.code.screen}
            pane={pane}
            read={(at, length) => part.document.read(at, length)}
            size={part.document.size}
            origin={part.origin}
            onSelectRange={codeSelector(pane)}
            onPointBytes={codePointer(pane)}
            onRevealRange={codeRevealer(pane)}
            dump={(code, headerAccessory) => partDump(selectionAlso(pane, code), headerAccessory)}
          />
        ) : (
          partDump(reportSelection(pane))
        )}
        {/* And its own map, of the part rather than of the dump behind it: a
          panel opens with it hidden, whatever the workspace's is, and moves
          its own edge from then on (G50). */}
        <MinimapPanel
          surface={pane}
          selections={selections}
          onActivate={setActivePane}
          stacked={false}
        />
      </>
    );
  };

  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showCodeAnalysisSettings
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.showCodeAnalysis
  const openCodeAnalysisSettings = () => {
    setSettingsTab("codeAnalysis");
    setSettingsOpen(true);
  };
  // Whether each difference arrow has somewhere to go from the active caret —
  // the rule the navigation itself uses, so a lit arrow always moves.
  const caretForNavigation = selections[activePane].start;
  const navigation =
    diff.status === "ready" && diff.hunks !== undefined && panesReachable
      ? {
          previousDifference: diff.hunks.previousDifference(caretForNavigation) !== undefined,
          nextDifference: diff.hunks.nextDifference(caretForNavigation) !== undefined,
        }
      : { previousDifference: false, nextDifference: false };

  return (
    <div className="app-shell" data-dragging={dragging ? "" : undefined}>
      <Toolbar
        onOpen={open}
        onOpenRecent={openRecentFile}
        onClearRecent={clearRecentFiles}
        onNew={() => openEmptyInPane(slotForNewFile())}
        onNavigate={navigate}
        onSave={() => void doSave(false)}
        onSaveAs={() => void doSave(true)}
        onRevert={doRevert}
        onFill={() => setFillOpen(true)}
        onDeleteBytes={doDeleteBytes}
        onSelectBlock={() => {
          const inFront = paneInFront();
          const slot = paneState(inFront);
          // No preset: the form opens empty, in End mode, as upstream's does.
          // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.selectBlock
          if (slot !== undefined) setSelectBlock({ pane: inFront, start: undefined });
        }}
        onGoTo={() => setGoTo({ focus: "offset", pane: paneInFront() })}
        onBookmarks={() => setGoTo({ focus: "bookmarks", pane: paneInFront() })}
        // Joining a donor file into a pane is a pane's command: a panel has one
        // pane and none beside it.
        onJoin={(position) => void doJoin(activePane, position)}
        // The partition is the document's, so these three mean the part while
        // one is in front of the dump.
        onSegments={() => setSegmentsPane({ pane: front })}
        onSplitHere={() =>
          setCutAt({
            pane: front,
            offset: paneState(front)?.document.caret ?? 0,
            landsCaret: true,
          })
        }
        onSaveAllSegments={() => void doSaveAllSegments(front)}
        onToggleBookmark={() => {
          const slot = paneState(front);
          if (slot !== undefined) toggleBookmarkInPane(front, slot.document.selection.start);
        }}
        onDuplicate={doDuplicate}
        onFind={openFind}
        onToggleFind={showFindBar}
        // Upstream's ⌘W with a panel up closes that panel, and the bar's Close
        // is the same command: what is in front is what goes.
        // @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.closeFront
        // Over the catalogue: the panel in front, then the tab.
        // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.closeDocument
        onClose={() => {
          if (tab !== undefined && isSlot(front)) desktopOwnWindows()?.close();
          else void closeWithWarning(front);
        }}
        onSettings={() => {
          setSettingsTab(undefined);
          setSettingsOpen(true);
        }}
        navigation={navigation}
        tab={tab?.kind}
      />
      {searchOpen && panes.length > 0 ? (
        <FindBar
          surface={WORKSPACE_SURFACE}
          // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showFavoritePatternSettings
        />
      ) : null}
      {/* Before the workspace in the document as well as on screen, so Tab
          reaches the panel in the order it is read. */}
      {toolId !== undefined && panes.length > 0 && codeTab === undefined ? (
        <ToolPanel
          onReveal={(pane, start, end) => {
            // Not a step of the navigation history by itself (§10.6).
            // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.revealForTool
            const slot = paneState(pane);
            if (slot !== undefined) {
              void slot.typing.setSelection(start, end);
            }
            // A tool bound to one of the workspace's panes makes it the active
            // one; a part in the dump is active by being in front (G49).
            if (isSlot(pane)) setActivePane(pane);
            // The range is selected, then shown: scroll alone, so the reveal's
            // caret move does not collapse the selection just made.
            revealIn(pane, start, false);
          }}
          // A file dropped on the panel replaces the file the panel is reading
          // — the same thing, through the same door, as dropping it on that
          // pane's Replace Current File band.
          // @upstream ByteRipperApp/Window/DocumentSurface.swift#DocumentSurface.wireToolPanel
          onFilesDropped={(pane, event) => {
            if (event.dataTransfer === null) return;
            acceptDroppedFiles(event.dataTransfer, (files) =>
              handleComparisonBandDrop(pane, "replace", files)
            );
          }}
        />
      ) : null}
      <main
        className="app-workspace"
        data-layout={state.layout}
        data-panes={panes.length}
        data-new-window-strip={stripShown ? "" : undefined}
        style={{
          ...(panes.length === 2
            ? ({
                "--split": `${state.splitFraction}fr`,
                "--split-rest": `${1 - state.splitFraction}fr`,
              } as React.CSSProperties)
            : {}),
          // The strip's own height above the panes while it is up, which they glide down to
          // make (`.app-workspace`'s transition).
          // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.setNewTabStripVisible
          // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.panelDragChanged
          // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.newTabStripHeight
          paddingTop: stripShown ? NEW_WINDOW_STRIP_HEIGHT : 0,
        }}
      >
        {tab !== undefined ? (
          tab.content({ onSettings: openCodeAnalysisSettings })
        ) : panes.length === 0 ? (
          <EmptyState onOpen={() => void open()} onOpenRecent={openRecentFile} />
        ) : lone !== undefined ? (
          // One file open: the workspace's own drop zones, and the pane behind
          // them wearing none — the bands a drop lands in belong to the halves,
          // not to the dump view (§22.4).
          <SingleFileDrop
            layout={state.layout}
            outcomeFor={singleFileOutcomeFor}
            onPaneDropped={handleSingleFilePaneDrop}
            onRemotePaneDropped={(remote, band, copying) =>
              void performRemotePaneDrop(remote, singleFileBandTarget(band), band, copying)
            }
            onPartDropped={(part, band, copying) =>
              void performPartDrop(part, singleFileBandTarget(band), band, copying)
            }
            onFilesDropped={handleSingleFileFilesDrop}
          >
            {codeTab === undefined ? paneElement(lone) : codeScreenElement(codeTab)}
          </SingleFileDrop>
        ) : (
          panes.map((id) => paneElement(id, comparisonRegionFor(id)))
        )}
        {panes.length === 2 ? (
          <PaneDivider
            layout={state.layout}
            fraction={state.splitFraction}
            onChange={setSplitFraction}
          />
        ) : null}
        {/* Last, so the panes stay the first of their kind for the grid's rules (D5). */}
        {/* The shell's alone: a browser opens a tab only inside a click, and a drop is not one. */}
        {/* @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.newTabStrip */}
        {/* @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.offersNewTab */}
        {/* @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab.offersNewTab */}
        {(panes.length > 0 || tab !== undefined) && panePeer() !== undefined && inDesktopShell() ? (
          <NewWindowStrip onPane={paneToNewWindow} onFiles={filesToNewWindow} />
        ) : null}
      </main>
      {/* A code screen is functions and code; the dump below is a reference strip, and a map of
        it would be a third view of the same bytes. Its own setting comes back with the tab's
        ordinary dump.
        @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
        @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.leaveCodeScreen */}
      {codeTab === undefined ? (
        <MinimapPanel
          selections={selections}
          onActivate={setActivePane}
          stacked={state.layout === "stacked"}
        />
      ) : null}
      {/* After the panes and the two side panels in the document as well as on
          screen: the panel is laid over all three, and the dock takes a row of
          its own under them. */}
      <FragmentPanels
        renderPane={partElement}
        onClose={(pane) => void closeWithWarning(pane)}
        // A part's panel into a tab of its own, from its pill (D6, T5).
        // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOffFragment
        // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.tearOff
        onTearOff={tearOffPart}
        // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAgentSettings
        // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.showAgent
        // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.agent
        onAgentSettings={() => {
          setSettingsTab("agent");
          setSettingsOpen(true);
        }}
      />
      {/* The window's own answer to what just went wrong, where upstream puts an
          `NSAlert` (§4.1: a file that will not open, a save that failed). */}
      <NoteFormDialog />
      <AppDialogs />
      {/* The menus of the app, which a dump's tab makes with its toolbar. */}
      {tab === undefined ? null : <AppMenus kind={tab.kind} />}
      {/* A tab that holds no dump takes a dropped file into a new tab (desktop shell), and so
          does a dump's while a dock panel is up over it. */}
      {/* @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.fileZone */}
      {/* @upstream-differs the shell's alone over a dump: a browser opens a tab only inside a
          click, and a drop is not one, so there the raised panel goes on refusing the file
          (`FragmentPanelHost`) */}
      {tab !== undefined || dockZone ? <AppTabDropZone /> : null}
      {/* A long update holds the window while it is worked out, as upstream's
          sheet does — and says what it is doing where it cannot be missed. */}
      <OperationDialog />

      <GoToDialog
        open={goTo !== undefined}
        pane={goTo?.pane ?? front}
        fileSize={paneIn(state, goTo?.pane ?? front)?.document.size ?? 0}
        document={paneIn(state, goTo?.pane ?? front)?.document}
        focus={goTo?.focus ?? "offset"}
        onGo={(offset) => doGoTo(offset, goTo?.pane ?? front)}
        onClose={() => setGoTo(undefined)}
      />
      <FillDialog
        open={fillOpen}
        byteCount={Math.max(1, selectionIn(front).end - selectionIn(front).start)}
        onFill={doFill}
        onClose={() => setFillOpen(false)}
      />
      <SelectBlockDialog
        open={selectBlock !== undefined}
        fileSize={paneIn(state, selectBlock?.pane ?? front)?.document.size ?? 0}
        presetStart={selectBlock?.start}
        onSelect={(start, end) =>
          void selectBlockIn(selectBlock?.pane ?? front, start, end, revealIn)
        }
        onClose={() => setSelectBlock(undefined)}
      />
      <TransientNotice />
      <SettingsDialog
        open={settingsOpen}
        tab={settingsTab}
        onClose={() => setSettingsOpen(false)}
      />
      <ConfirmDialog
        open={shiftAsk !== undefined}
        title={shiftAsk?.warning.title ?? ""}
        message={shiftAsk?.warning.message ?? ""}
        confirmLabel={shiftAsk?.warning.confirmLabel}
        destructive
        rememberLabel={L("Do not ask again")}
        onConfirm={(remember) => answerShift(true, remember)}
        onCancel={(remember) => answerShift(false, remember)}
      />
      <CutDialog
        open={cutAt !== undefined}
        fileSize={paneIn(state, cutAt?.pane ?? front)?.document.size ?? 0}
        presetOffset={cutAt?.offset ?? 0}
        existingCuts={segmentsFor(cutAt?.pane ?? front)?.cuts ?? []}
        onCut={(offset, name) => {
          const pane = cutAt?.pane ?? front;
          if (!addCut(pane, offset, name)) return;
          // @upstream ByteRipperApp/Window/PaneDialogs.swift#PaneDialogs.presentCutEditPopover
          if (cutAt?.landsCaret === true) revealIn(pane, offset);
        }}
        onClose={() => setCutAt(undefined)}
      />
      <SegmentsDialog
        open={segmentsPane !== undefined}
        pane={segmentsPane?.pane ?? front}
        initiallyEditing={segmentsPane?.editingPiece}
        onAddCut={() => {
          const pane = segmentsPane?.pane ?? front;
          setCutAt({ pane, offset: paneIn(state, pane)?.document.caret ?? 0 });
        }}
        onSaveAll={() => void doSaveAllSegments(segmentsPane?.pane ?? front)}
        onSelectPiece={(piece) => {
          const pane = segmentsPane?.pane ?? front;
          const slot = paneIn(state, pane);
          if (slot === undefined) return;
          void slot.typing.setSelection(piece.start, piece.end);
          // The piece is selected, then shown: scroll alone, so the reveal's
          // caret move does not collapse the selection just made.
          revealIn(pane, piece.start, false);
        }}
        onClose={() => setSegmentsPane(undefined)}
      />
      <ConfirmDialog
        open={closeAsk !== undefined}
        title={closeAsk?.title ?? ""}
        message={closeAsk?.message ?? ""}
        confirmLabel={closeAsk?.confirmLabel}
        otherLabel={closeAsk?.otherLabel}
        onOther={() => closeAsk?.answer("other")}
        onConfirm={() => closeAsk?.answer("confirm")}
        onCancel={() => closeAsk?.answer("cancel")}
      />
      <ConfirmDialog
        open={writeAsk !== undefined}
        title={writeAsk?.title ?? ""}
        message={writeAsk?.message ?? ""}
        confirmLabel={L("Save")}
        onConfirm={() => {
          writeAsk?.answer(true);
          setWriteAsk(undefined);
        }}
        onCancel={() => {
          writeAsk?.answer(false);
          setWriteAsk(undefined);
        }}
      />
      <ConfirmDialog
        open={lengthAsk !== undefined}
        title={lengthAsk?.title ?? ""}
        message={lengthAsk?.message ?? ""}
        confirmLabel={lengthAsk?.confirmLabel}
        onConfirm={() => {
          lengthAnswer.current?.(true);
          lengthAnswer.current = undefined;
          setLengthAsk(undefined);
        }}
        onCancel={() => {
          lengthAnswer.current?.(false);
          lengthAnswer.current = undefined;
          setLengthAsk(undefined);
        }}
      />
      <ConfirmHost />
      <ContextMenuHost />
    </div>
  );
}

/**
 * Shows each match a search lands on, in the pane it was searched in: once per match landed on,
 * and only then — a render, a scroll or a bar coming back up with its panel is not a landing,
 * so the caret stays where the reader left it. A match held when the shell first renders is
 * not one landed on either.
 *
 * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.land
 * @upstream-differs upstream's landing selects the match from inside the step; here the step
 * names the match in the store, and the shell — up whether the bar is or not — takes the caret
 * there
 */
function useMatchLanding(
  search: SearchState,
  reveal: (
    pane: PaneId,
    offset: number,
    moveCaret: boolean,
    ifNeeded: IfNeeded,
    glide: boolean
  ) => void
): void {
  const shown = useRef<Map<PaneId, FindRange> | undefined>(undefined);
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useEffect(() => {
    const first = shown.current === undefined;
    const seen = shown.current ?? new Map<PaneId, FindRange>();
    shown.current = seen;
    for (const [pane, results] of Object.entries(search.results) as [PaneId, PaneResults][]) {
      const current = results.current;
      if (current === undefined) {
        seen.delete(pane);
        continue;
      }
      if (seen.get(pane) === current) continue;
      seen.set(pane, current);
      // A match already on screen moves the highlight, not the page; one off screen is centred —
      // glided to, so the rows show which way the match lay.
      // @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.show
      if (!first) {
        const last = current.end > current.start ? current.end - 1 : current.start;
        revealRef.current(pane, current.start, true, { last }, true);
      }
    }
  }, [search.results]);
}
