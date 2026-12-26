import { L } from "@/core/localization/localization";
import type { Segmentation } from "@/core/segments/segmentation";
import type { RecordedAct } from "@/core/session/sessionActs";
import { partitionFrom } from "@/core/session/sessionCuts";
import type { SessionView } from "@/core/session/sessionView";
import {
  type DocumentSource,
  type FileStamp,
  type FragmentState,
  type KeptContent,
  type NotesState,
  type PaneState,
  type PaneUndoState,
  type PartOrigin,
  type SegmentationState,
  type SurfaceState,
  type TabState,
  type ToolState,
  tabAllPanes,
  tabKeptFiles,
  type UndoActState,
  WORKSPACE_VERSION,
  type Workspace,
  workspaceIsEmpty,
} from "@/core/workspace/workspace";
import { desktopWorkspace } from "@/platform/desktop/desktopWindows";
import type { OpenedFile } from "@/platform/files/openedFile";
import type { ProjectFolder } from "@/platform/files/projectFolder";
import { actFrom, operate } from "@/platform/sessions/sessionOperations";
import { BYTES_PER_ROW } from "@/render/hexGrid/hexLayout";
import { agentAnnotationStore } from "@/state/agent/agentAnnotationStore";
import { codeScreenRecord, tabCodeScreen } from "@/state/codeScreen";
import { mapOn, minimapStore } from "@/state/minimapStore";
import {
  PANE_IDS,
  type PaneId,
  partPane,
  type SlotId,
  type SurfaceId,
  surfaceOf,
  WORKSPACE_SURFACE,
} from "@/state/paneId";
import { sessionParkedStateOn } from "@/state/parkedToolState";
import { barFor, openPattern, searchStore } from "@/state/searchStore";
import { sourceInfo } from "@/state/segmentSources";
import { segmentsFor } from "@/state/segmentsStore";
import { KeptContentClient } from "@/state/sessions/keptContent";
import { operateHost } from "@/state/sessions/pageSessions";
import { settingsStore } from "@/state/settingsStore";
import { sessionOn, toolController } from "@/state/toolController";
import { nameThisWorkspace, whoseIs } from "@/state/workspace/parentLinks";
import { partCodecState } from "@/state/workspace/partCodecState";
import { currentProject, switchToProject } from "@/state/workspace/projectRecords";
import type { WorkspaceCarry } from "@/state/workspace/workspaceCarry";
import { workspaceId } from "@/state/workspace/workspaceIdentity";
import {
  readWorkspaceRecord,
  removeAllWorkspaceRecords,
  removeWorkspaceRecord,
  writeWorkspaceRecord,
} from "@/state/workspace/workspaceRecords";
import {
  isCatalogueCode,
  keptJoinsOf,
  notesPanelIsUp,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";
import { toolById } from "@/tools/registry";
import { scrollLink } from "@/ui/pane/scrollLink";

/**
 * Keeps the workspace written down as the session goes (`Design/WORKSPACE.md`, "When it is
 * written"): a snapshot every two seconds while the page is in view, and when it goes out of view
 * or away, written only when it differs from what was last written. A crash of the tab must not
 * cost the workspace, so the record is kept up to date as the session changes, not only at the end.
 *
 * A timer rather than observers, as upstream argues: the caret, the scroll, the segments and the
 * tools change in a hundred places, a snapshot is a walk over two panes, and the compare keeps the
 * storage quiet.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder
 * @upstream-differs the page's own visibility and leaving in place of the app's resigning and quit
 */

/** @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.interval */
const INTERVAL_MS = 2000;

let lastWritten: string | undefined;
let paused = false;
/**
 * Set while a workspace waits for a click to reach its files: the tab is empty meanwhile, and an
 * empty tab written over the record would lose what is waiting.
 */
let keepsWaiting = false;

/**
 * Holds the recorder still while a restore puts things back, so a snapshot never writes a tab
 * half restored.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.isPaused
 */
export function pauseWorkspaceRecorder(on: boolean): void {
  paused = on;
}

/** Whether the recorder is held still now: a snapshot asked for writes nothing. */
export const workspaceRecorderPaused = (): boolean => paused;

/**
 * What waits for the click, and where its kept files lie: `at`, the place the tab is recorded in —
 * where the restore found them, then each project the app was saved as since, once the shell has
 * said it holds it (`waitingSaved`) — and `copies`, the projects they were copied into by a save
 * that has not said so yet, by their folder's key.
 */
let waitingFor:
  | {
      readonly workspace: Workspace;
      at: KeptContentClient | undefined;
      readonly copies: Map<string, KeptContentClient>;
    }
  | undefined;

/** A kept folder's key: which place it is. */
const placeOf = (keeper: KeptContentClient): string =>
  keeper.folder.kind === "session"
    ? `session:${keeper.folder.workspace}`
    : `project:${keeper.folder.project}`;

/** The key of the place this window records into now. */
const placeNow = (): string => {
  const project = currentProject();
  return project === undefined ? `session:${workspaceId()}` : `project:${project.id}`;
};

/**
 * The record holds a workspace waiting for its files; an empty tab must not replace it. `held` is
 * what waits, and the keeper its kept files are read through.
 */
export function keepWaitingWorkspace(
  on: boolean,
  held?: { readonly workspace: Workspace; readonly keeper: KeptContentClient | undefined }
): void {
  keepsWaiting = on;
  if (!on) waitingFor = undefined;
  else if (held !== undefined) {
    waitingFor = { workspace: held.workspace, at: held.keeper, copies: new Map() };
  }
  tellRestoring();
}

/**
 * The keeper the workspace that waits reads its kept files through now: the place recorded into
 * now, where they lie — a project they were copied into, or the place they were recorded in
 * before — else that place; `found`, the restore's, when nothing waits.
 */
export function waitingKeeper(found: KeptContentClient | undefined): KeptContentClient | undefined {
  const held = waitingFor;
  if (held === undefined) return found;
  const here = placeNow();
  return held.copies.get(here) ?? held.at;
}

/**
 * The shell holds the project the app was saved as: what waits is recorded there now, and the
 * place it lay in before — a session discarded, a project no longer open — is not read again.
 */
export function waitingSaved(): void {
  const held = waitingFor;
  const copy = held?.copies.get(placeNow());
  if (held === undefined || copy === undefined) return;
  held.at = copy;
  held.copies.clear();
}

/**
 * Whether a restore is putting the record back now.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.isRestoring
 * @upstream-differs each tab's page restores its own record and says so here; the shell takes them
 *   together as one restore while any of them runs (`restoreEpisode` in `desktop/windows.cjs`)
 */
let restoreRunning = false;

/** A restore begins or ends. */
export function noteRestoreRunning(on: boolean): void {
  restoreRunning = on;
  tellRestoring();
}

/**
 * Tells the shell whether the tab's record is still being restored — by a restore running, or
 * waiting for the person's click: closed then, the tab's record is kept whole, for the next launch
 * to restore, rather than forgotten or emptied of what had not come back yet.
 */
function tellRestoring(): void {
  desktopWorkspace()?.restoring?.(
    workspaceId(),
    restoreRunning || keepsWaiting,
    keepsWaiting && !restoreRunning
  );
}

/**
 * What the last restore could not open, written with every snapshot until the person forgets it
 * (`WorkspaceCarry`).
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
 */
let carry: WorkspaceCarry | undefined;

/**
 * What the restore could not open, carried from now on; nothing when everything opened. The shell
 * is told whether the window carries anything: a tab that does is not forgotten when it closes.
 */
export function carryUnopened(next: WorkspaceCarry | undefined): void {
  carry = next === undefined || next.isEmpty ? undefined : next;
  desktopWorkspace()?.carries?.(workspaceId(), carry !== undefined);
}

/**
 * **Forget What Did Not Open** in the restore's warning: the next snapshot no longer writes it, and
 * the kept files it was read from go with it.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.reportRestoreIssues
 */
export function forgetWhatDidNotOpen(): void {
  carryUnopened(undefined);
}

/** The pane of this window that holds `session` now, wherever it has moved. */
function paneHolding(session: string): PaneId | undefined {
  const { panes, parts } = workspaceStore.getSnapshot();
  for (const slot of PANE_IDS) if (panes[slot]?.document.id === session) return slot;
  for (const [id, part] of Object.entries(parts)) {
    if (part?.document.id === session) return id as PaneId;
  }
  return undefined;
}

/** What the last switch let go, until the shell says the switch held (`letGoForGood`). */
let carryLetGo: WorkspaceCarry | undefined;

/** The switch held: what it let go is gone for good. */
export function letGoForGood(): void {
  carryLetGo = undefined;
}

/** What is carried now, for a test. */
export const carriedForTesting = (): WorkspaceCarry | undefined => carry;

/**
 * The tab as it stands, and the handles of its files.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspaceTab
 */
export async function snapshotWorkspace(keeper?: KeptContentClient): Promise<{
  readonly workspace: Workspace;
  readonly handles: Record<string, FileSystemFileHandle>;
}> {
  const handles: Record<string, FileSystemFileHandle> = {};
  const panes: (PaneState | undefined)[] = [];
  // A part let go on a pane names its parent as a panel's part does: the other pane, or a pane of
  // another window.
  const open = new Set<PaneId>(PANE_IDS.filter((slot) => paneState(slot) !== undefined));
  for (const slot of PANE_IDS) panes.push(await paneSnapshot(slot, handles, keeper, open));
  const state = workspaceStore.getSnapshot();
  const { fragments, expandedFragment } = await fragmentsSnapshot(
    new Set(PANE_IDS.filter((_, index) => panes[index] !== undefined)),
    keeper
  );
  // The tab's code screen as it stands, while the tab shows it; else, but in a comparison, the
  // record a screen that could not come back is held by.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.currentCodeScreen
  // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.heldCode
  const first = paneState("a")?.code;
  const tabCode =
    tabCodeScreen(state.panes) === "a"
      ? codeScreenRecord(first)
      : first?.kind === "held" && panes[0] !== undefined && panes[1] === undefined
        ? first.record
        : undefined;
  const tab: TabState = {
    panes,
    activePane: state.activePane === "b" ? 1 : 0,
    ...(panes.every((one) => one !== undefined) ? { dividerFraction: state.splitFraction } : {}),
    surface: surfaceSnapshot(WORKSPACE_SURFACE),
    fragments,
    ...(expandedFragment === undefined ? {} : { expandedFragment }),
    // File A as a code screen — a Code panel let go on it — comes back as one.
    ...(tabCode === undefined ? {} : { code: tabCode }),
  };
  // The Annotations panel, while its pill is in the dock: whether it was up, and the cards chosen.
  const notes: NotesState | undefined =
    state.notesPanel === undefined
      ? undefined
      : { isUp: notesPanelIsUp(state), selected: [...agentAnnotationStore.getSnapshot().chosen] };
  // What the last restore could not open, and the kept files it is read from.
  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
  const carried = carry;
  let unopened: TabState[] | undefined;
  if (carried !== undefined && !carried.isEmpty) {
    unopened = carried.states(paneHolding);
    Object.assign(handles, carried.handles);
    await keeper?.hold(carried.keptFiles);
  }
  return {
    workspace: {
      version: WORKSPACE_VERSION,
      tab,
      ...(notes === undefined ? {} : { notes }),
      ...(unopened === undefined ? {} : { unopened }),
    },
    handles,
  };
}

/**
 * What a pane's document is to the keeper.
 *
 * @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.keep
 */
function keptPane(
  pane: PaneId,
  isUntitled: boolean
): Parameters<KeptContentClient["keep"]>[0] | undefined {
  const held = paneState(pane);
  if (held === undefined) return undefined;
  return { view: held.document, isUntitled, joins: keptJoinsOf(pane) };
}

/**
 * What an untitled document carries in a record that keeps no content: a pane handed to another
 * window, whose bytes go with it on their own.
 *
 * @web-only a pane crosses between windows as a record and its bytes, where upstream hands over
 * the pane itself
 */
const UNKEPT: KeptContent = { id: "", base: { kind: "file", serial: 0 }, head: 0, nextSerial: 0 };

/**
 * The panels over the tab, in the dock's order — a parent before the parts taken out of it, a
 * part being opened after the pane it came from. A part whose parent is written down is written as
 * where it came from, and taken out again at restore; one with no parent, a parent not written
 * down or a codec this cannot write, as untitled bytes: it comes back without its way home. A part
 * with changes its parent has not got keeps them, laid over what the parent gives at restore.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspaceTab
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.partOrigin
 */
async function fragmentsSnapshot(
  written: Set<PaneId>,
  keeper: KeptContentClient | undefined
): Promise<{ fragments: FragmentState[]; expandedFragment: number | undefined }> {
  const state = workspaceStore.getSnapshot();
  const fragments: FragmentState[] = [];
  let expandedFragment: number | undefined;
  for (const panel of state.dock.panels) {
    if (
      panel === state.helpPanel ||
      panel === state.agentPanel ||
      panel === state.notesPanel ||
      panel === state.cpuidLookupPanel
    ) {
      continue;
    }
    const pane = partPane(panel);
    const part = paneState(pane);
    if (part === undefined) continue;
    const { document } = part;
    let source: DocumentSource;
    const kept = async () => {
      const shape = keptPane(pane, true);
      return (shape === undefined ? undefined : await keeper?.keep(shape)) ?? UNKEPT;
    };
    const origin = await partOriginOf(pane, written, kept);
    if (origin !== undefined) {
      source = { kind: "part", part: origin };
    } else {
      source = {
        kind: "untitled",
        untitled: {
          content: await kept(),
          name: part.name,
          size: document.size,
          dirty: document.isDirty,
          // @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.stamp
          ...(part.readOnly === true ? { readOnly: true as const } : {}),
        },
      };
    }
    if (state.dock.expanded === panel) expandedFragment = fragments.length;
    written.add(pane);
    // A Code panel comes back as one: its analysis and place, or the record it could not show.
    // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspaceTab
    const code = codeScreenRecord(part.code);
    fragments.push({
      pane: { id: pane, document: source, ...positionOf(pane) },
      surface: surfaceSnapshot(surfaceOf(pane)),
      ...(code === undefined ? {} : { code }),
    });
  }
  return { fragments, expandedFragment };
}

/**
 * Where a part came from, as the workspace writes it: its parent — a pane written in this record
 * before it, or a pane of another window, named as that window writes it — the stretch, the codec,
 * and the changes the parent has not got. Nothing for a part with no way home to write: no parent,
 * a parent not written, or a codec this cannot write.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.partOrigin
 */
async function partOriginOf(
  pane: PaneId,
  written: ReadonlySet<PaneId>,
  kept: () => Promise<KeptContent>
): Promise<PartOrigin | undefined> {
  const held = paneState(pane);
  const origin = held?.origin;
  if (held === undefined || origin === undefined || origin.parentView === undefined) {
    return undefined;
  }
  const codec = partCodecState(origin.codec);
  if (codec === undefined) return undefined;
  const here = origin.parent;
  const parent =
    here === undefined ? await whoseIs(origin.parentSession) : written.has(here) ? here : undefined;
  if (parent === undefined) return undefined;
  const content = (await origin.hasChanges(held.document)) ? await kept() : undefined;
  return {
    parent,
    sourceStart: origin.sourceRange[0],
    sourceEnd: origin.sourceRange[1],
    name: origin.partName,
    layout: JSON.stringify(origin.layout),
    codec: JSON.stringify(codec),
    size: held.document.size,
    ...(content === undefined
      ? {}
      : {
          edits: {
            content,
            name: held.name,
            size: held.document.size,
            dirty: true,
            // @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.stamp
            ...(held.readOnly === true ? { readOnly: true as const } : {}),
          },
        }),
    ...(origin.wasPutBack ? { putBack: true } : {}),
  };
}

/** Where the reader was in a pane: the selection, the typing mode and the first row on screen. */
function positionOf(
  pane: PaneId
): Pick<PaneState, "selectionStart" | "selectionEnd" | "inputRegion" | "insertMode" | "topOffset"> {
  const held = paneState(pane);
  const start = held?.document.selection.start ?? 0;
  return {
    selectionStart: start,
    selectionEnd: held?.document.selection.end ?? start,
    inputRegion: held?.typing.inputRegion ?? "hex",
    insertMode: held?.typing.isInsertMode ?? false,
    topOffset: scrollLink.settledVisibleRange(pane, BYTES_PER_ROW)?.start ?? start,
  };
}

/**
 * What sits around a surface's panes — the tab's or a panel's: the minimap, whether it is shown
 * and in which mode; the surface's own find bar, its pattern and encoding while it is open and
 * its case rule open or closed (§11); and the tool panel.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspaceSurface
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openFindPattern
 */
function surfaceSnapshot(surface: SurfaceId): SurfaceState {
  const map = mapOn(minimapStore.getSnapshot(), surface);
  const tool = toolSnapshot(surface);
  const find = openPattern(surface);
  return {
    ...(map.visible ? { minimapVisible: true, minimapMode: map.mode } : { minimapVisible: false }),
    ...(find === undefined ? {} : { findPattern: find }),
    findCaseSensitive: barFor(searchStore.getSnapshot(), surface).caseSensitive,
    ...(tool === undefined ? {} : { tool }),
  };
}

/**
 * The open tool-module, what it has chosen, and the pane it reads.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspaceTool
 */
function toolSnapshot(surface: SurfaceId): ToolState | undefined {
  const { activeIdentifier, boundPane } = sessionOn(toolController.getSnapshot(), surface);
  if (activeIdentifier === undefined || boundPane === undefined) return undefined;
  const parked = sessionParkedStateOn(boundPane);
  const state =
    parked === undefined ? undefined : toolById(activeIdentifier)?.encodedState?.(parked);
  const slot = PANE_IDS.indexOf(boundPane as SlotId);
  return {
    identifier: activeIdentifier,
    ...(state === undefined ? {} : { state }),
    ...(slot < 0 ? {} : { pane: slot }),
  };
}

/**
 * A file as the workspace writes it: what it was like, and the key of its handle, kept in
 * `handles`, where the browser gave one.
 */
function stampOf(
  file: OpenedFile,
  key: string,
  handles: Record<string, FileSystemFileHandle>
): FileStamp {
  if (file.handle !== undefined) handles[key] = file.handle;
  return {
    name: file.name,
    size: file.size,
    modified: file.lastModified,
    ...(file.path === undefined ? {} : { path: file.path }),
    ...(file.handle === undefined ? {} : { handle: key }),
  };
}

/**
 * The pane's partition, or nothing when the file is one piece of itself — nothing worth writing
 * down. Each link is written by its source's file, not by the id this page minted for it.
 *
 * @upstream ByteRipperApp/Workspace/PaneViewModel+Workspace.swift#PaneViewModel.workspaceSegments
 */
function segmentsSnapshot(
  slot: SlotId,
  handles: Record<string, FileSystemFileHandle>
): SegmentationState | undefined {
  const current = segmentsFor(slot);
  const fileName = paneState(slot)?.name;
  const only = current?.pieces[0];
  if (current === undefined || only === undefined) return undefined;
  if (
    current.pieces.length === 1 &&
    only.link === undefined &&
    (only.name === "" || only.name === fileName)
  ) {
    return undefined;
  }
  return partitionState(slot, current, handles);
}

/**
 * A partition as the workspace writes it: each link by its source's file.
 *
 * @upstream ByteRipperApp/Workspace/PaneViewModel+Workspace.swift#PaneViewModel.encodedSegments
 */
function partitionState(
  slot: SlotId,
  current: Segmentation,
  handles: Record<string, FileSystemFileHandle>
): SegmentationState {
  return {
    contentSize: current.contentSize,
    pieces: current.pieces.map((piece) => {
      const link = piece.link;
      const source = link === undefined ? undefined : sourceInfo(slot, link.source);
      return {
        start: piece.start,
        name: piece.name,
        ...(link === undefined || source === undefined
          ? {}
          : {
              link: {
                file: stampOf(source.file, `${slot}:link:${link.source.raw}`, handles),
                sourceStart: link.start,
                sourceEnd: link.end,
              },
            }),
      };
    }),
  };
}

/**
 * One of the window's own panes: its file and where the reader was in it. A document that has no
 * file yet is left out until its bytes can be kept (W4).
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspacePane
 */
async function paneSnapshot(
  slot: SlotId,
  handles: Record<string, FileSystemFileHandle>,
  keeper: KeptContentClient | undefined,
  written?: ReadonlySet<PaneId>
): Promise<PaneState | undefined> {
  const pane = paneState(slot);
  if (pane === undefined) return undefined;
  const { file, document, typing } = pane;
  const { start, end } = document.selection;
  // A part let go on a pane is written as where it came from, as a panel's part is.
  // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspacePane
  const part =
    written === undefined || !pane.untitled
      ? undefined
      : await partOriginOf(slot, written, async () => {
          const shape = keptPane(slot, true);
          return (shape === undefined ? undefined : await keeper?.keep(shape)) ?? UNKEPT;
        });
  if (part !== undefined) {
    return {
      id: slot,
      document: { kind: "part", part },
      selectionStart: start,
      selectionEnd: end,
      inputRegion: typing.inputRegion,
      insertMode: typing.isInsertMode,
      topOffset: scrollLink.settledVisibleRange(slot, BYTES_PER_ROW)?.start ?? start,
    };
  }
  const segments = segmentsSnapshot(slot, handles);
  // A document's content beyond the file — an untitled one's whole, a file's unsaved changes and
  // the history that made them — kept beside the workspace.
  // @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.stamp
  const shape = keptPane(slot, pane.untitled);
  const kept = shape === undefined ? undefined : await keeper?.keep(shape);
  const undo = kept === undefined ? undefined : await undoSnapshot(slot, handles);
  return {
    id: slot,
    document: pane.untitled
      ? {
          kind: "untitled",
          untitled: {
            content: kept ?? UNKEPT,
            name: pane.name,
            size: document.size,
            dirty: document.isDirty,
            // Bytes nobody is to change come back the same (G162).
            ...(pane.readOnly === true ? { readOnly: true as const } : {}),
          },
        }
      : {
          kind: "file",
          file: await keptStamp(stampOf(file, slot, handles), kept, file, keeper),
        },
    ...(!pane.untitled && kept !== undefined ? { kept } : {}),
    // Written either way: a record without it is one from before it, read by the joins it keeps.
    ...(pane.untitled ? {} : { joined: pane.joined === true }),
    ...(undo === undefined ? {} : { undo }),
    ...(segments === undefined ? {} : { segments }),
    selectionStart: start,
    selectionEnd: end,
    inputRegion: typing.inputRegion,
    insertMode: typing.isInsertMode,
    topOffset: scrollLink.settledVisibleRange(slot, BYTES_PER_ROW)?.start ?? start,
  };
}

/**
 * A file's stamp, with its SHA-256 where content is kept over it: what decides at restore whether
 * it is still the file — a copy or a `touch` moves the date, not the bytes.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.workspacePane
 */
async function keptStamp(
  stamp: FileStamp,
  kept: KeptContent | undefined,
  file: OpenedFile,
  keeper: KeptContentClient | undefined
): Promise<FileStamp> {
  if (kept === undefined || keeper === undefined) return stamp;
  const sha256 = await keeper.fileHash(file);
  return sha256 === undefined ? stamp : { ...stamp, sha256 };
}

/**
 * What a press of Undo and Redo takes back in the pane and the cuts it restores, as the undo
 * router and the segments store hold them; nothing when they hold nothing.
 *
 * @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.segmentWrites
 * @upstream-differs the router's acts and the cuts' own history, not snapshots paired with the
 * document's steps in its log
 */
async function undoSnapshot(
  slot: SlotId,
  handles: Record<string, FileSystemFileHandle>
): Promise<PaneUndoState | undefined> {
  const view = paneState(slot)?.document;
  if (view === undefined) return undefined;
  const held = await operate(view, "undoState");
  const past = held.past.map(actFrom);
  const future = held.future.map(actFrom);
  const cuts = {
    past: held.cutsPast.map(partitionFrom),
    future: held.cutsFuture.map(partitionFrom),
  };
  if (past.length + future.length + cuts.past.length + cuts.future.length === 0) return undefined;
  const state = (partition: Segmentation | undefined) =>
    partition === undefined ? undefined : partitionState(slot, partition, handles);
  const act = (one: RecordedAct): UndoActState => {
    const after = state(one.after);
    if (one.kind !== "group") return { kind: one.kind, ...(after === undefined ? {} : { after }) };
    const before = state(one.before);
    return {
      kind: "group",
      parts: one.parts.map(act),
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    };
  };
  return {
    past: past.map(act),
    future: future.map(act),
    cutsPast: cuts.past.map((one) => partitionState(slot, one, handles)),
    cutsFuture: cuts.future.map((one) => partitionState(slot, one, handles)),
  };
}

/**
 * Where the reader is in a pane, as the workspace would write it: what the window a pane is
 * carried to puts back around the session it shows (`Design/FILE_SESSIONS.md`, S8).
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.releasePane
 * @upstream-differs the pane's record crosses with its session's name; upstream moves the pane
 */
export function paneRecord(slot: SlotId): Promise<PaneState | undefined> {
  return paneSnapshot(slot, {}, undefined);
}

/**
 * Takes a snapshot and writes it when it differs from the last one written — and, when the tab is
 * being left, writes when it was left whatever the snapshot is.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.record
 */
export function recordWorkspace(leaving = false): Promise<boolean> {
  // One at a time, as upstream's main thread records: a snapshot begun while another is being
  // committed would clear what the keeper names before that commit, and the commit would remove
  // the files only the later snapshot names — a carried file's among them. A record asked for
  // while the tab is left still gets written, after the one before it.
  const turn = recordingTurn.then(() => recordOnce(leaving));
  recordingTurn = turn.catch(() => undefined);
  return turn;
}

/** The record being written now, which the next one waits for. */
let recordingTurn: Promise<unknown> = Promise.resolve();

/** The shell closes this tab: what is left of its record is the shell's to settle. */
let going = false;

/**
 * The shell is closing this tab — or, with nothing, its own `beforeunload` kept it: nothing is
 * recorded from now on, the page's own last word (`pagehide`) included, which would write the
 * record anew after the shell had it forgotten or emptied. Settles once what was being recorded is
 * through.
 *
 * @web-only a tab here writes a record of its own, where upstream's next snapshot leaves it out
 */
export async function leaveWorkspace(on: boolean): Promise<void> {
  going = on;
  await recordingTurn;
}

async function recordOnce(leaving: boolean): Promise<boolean> {
  if (paused || going) return false;
  if (isLeftOutOfWorkspace()) {
    // Written afresh once it holds anything else: the shell names it nowhere until then, and what
    // its keeper wrote into a project goes from there.
    lastWritten = undefined;
    void projectKeeper?.keeper.forget();
    projectKeeper = undefined;
    return true;
  }
  const project = currentProject();
  // A project waiting for a click to reach its files is not written over with the empty tab; a
  // new project is given what waits.
  if (project !== undefined) {
    return keepsWaiting ? recordWaitingInto(project) : recordProject(project);
  }
  // Neither written nor deleted when it is a newer build's.
  if (!keepsSession()) return false;
  // Where the host cannot keep content — no disk it can write — the record goes without it.
  let keeper = sessionKeeper();
  await keeper?.beginSnapshot().catch(() => {
    keeper = undefined;
  });
  const { workspace, handles } = await snapshotWorkspace(keeper);
  if (keepsWaiting) {
    if (workspaceIsEmpty(workspace)) return false;
    // A file opened by hand: the workspace that was waiting is given up for this one.
    keepWaitingWorkspace(false);
  }
  const id = workspaceId();
  const text = JSON.stringify(workspace);
  if (text === lastWritten && !leaving && (await keeper?.hasPending()) !== true) return true;
  lastWritten = text;
  // The kept content first, then the record that names it: a record never points at bytes not
  // there. Then what no record names goes.
  const record = (filled: Workspace) =>
    writeWorkspaceRecord(id, { workspace: filled, leftAt: Date.now(), handles });
  if (keeper === undefined) await record(workspace);
  else await keeper.commit(workspace, record, shownSessions()).catch(() => undefined);
  return true;
}

/**
 * Whether this tab is left out of the session and of a project's file: a module of the analysis
 * server's catalogue and nothing else, read from the server and not kept. A tab that carries what
 * a restore could not open, or waits for a click, is recorded still.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
 * @upstream-differs upstream's carry is the app's; here it is a window's record, which is to stay
 */
export const isLeftOutOfWorkspace = (): boolean =>
  !keepsWaiting &&
  (carry === undefined || carry.isEmpty) &&
  isCatalogueCode(workspaceStore.getSnapshot());

/**
 * The keeper of the session's content, in the origin-private file system — one per workspace id;
 * nothing where the page has no such storage, and then a document's content is not kept.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.keeper
 */
function sessionKeeper(): KeptContentClient | undefined {
  const id = workspaceId();
  if (session?.id !== id) {
    session = { id, keeper: new KeptContentClient({ kind: "session", workspace: id }) };
  }
  return session.keeper;
}

let session: { readonly id: string; readonly keeper: KeptContentClient } | undefined;

/**
 * Writes the window into the open project — always, whatever the switch says: it is a folder the
 * person made to keep. The shell writes the project's file from every window's record and says
 * which project a launch opens again. Answers whether the window was recorded; where a kept file
 * could not be written it was not, and the shell is asked whether the project is open at all.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.record
 * @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.isProject
 */
async function recordProject(project: {
  readonly id: string;
  readonly folder: ProjectFolder;
}): Promise<boolean> {
  if (projectKeeper?.id !== project.id) {
    projectKeeper = {
      id: project.id,
      keeper: new KeptContentClient({ kind: "project", project: project.id }),
    };
  }
  const keeper = projectKeeper.keeper;
  await keeper.beginSnapshot();
  const { workspace } = await snapshotWorkspace(keeper);
  let recorded = false;
  try {
    await keeper.commit(
      workspace,
      async (filled) => {
        await project.folder.write(filled);
        recorded = true;
      },
      shownSessions()
    );
  } catch {
    recorded = false;
  }
  if (!recorded) await project.folder.askWhetherOpen().catch(() => undefined);
  return recorded;
}

/**
 * A workspace waiting for the person's click, recorded into `project` as it waits: its kept files
 * copied there from the place the tab is recorded in, every one of them or none, and the click
 * reads them there. Nothing is copied or written where they lie already: the place the tab is
 * recorded in, which holds it as it waits — returned to by a save that went back — and the project
 * this save has copied them into.
 *
 * @web-only Save as Project while a tab waits for its click: upstream's restore asks for nothing
 */
async function recordWaitingInto(project: {
  readonly id: string;
  readonly folder: ProjectFolder;
}): Promise<boolean> {
  const held = waitingFor;
  const from = held?.at;
  const keeper = currentKeeper();
  if (held === undefined || from === undefined || keeper === undefined) return false;
  const here = placeOf(keeper);
  if (here === placeOf(from) || held.copies.has(here)) return false;
  const { workspace } = held;
  const tabs = [workspace.tab, ...(workspace.unopened ?? [])];
  const files = new Set(tabs.flatMap(tabKeptFiles));
  try {
    const absent = await from.copyFiles(keeper.folder, files, true);
    if (absent.length > 0) {
      waitingLack = lackOf(tabs, absent);
      return false;
    }
    await project.folder.write(workspace);
    await project.folder.kept.removeExcept(files);
  } catch {
    await project.folder.askWhetherOpen().catch(() => undefined);
    return false;
  }
  held.copies.set(here, keeper);
  waitingLack = undefined;
  return true;
}

/**
 * What the workspace waiting for its click could not be recorded without, the last time it could
 * not: the tab's files, named as it names them, and the document whose kept content is no longer
 * there — for the save to say which tab and which file (G147).
 *
 * @web-only Save as Project while a tab waits for its click: upstream's restore asks for nothing
 */
export interface WaitingLack {
  readonly tab: readonly string[];
  readonly file: string;
}

let waitingLack: WaitingLack | undefined;

/** What the waiting workspace lacked when it last could not be recorded, said once. */
export function takeWaitingLack(): WaitingLack | undefined {
  const lack = waitingLack;
  waitingLack = undefined;
  return lack;
}

/** The tab and the document the first of `absent` belongs to. */
function lackOf(tabs: readonly TabState[], absent: readonly string[]): WaitingLack {
  const name = (pane: PaneState): string => {
    const { document } = pane;
    if (document.kind === "file") return document.file.name;
    if (document.kind === "part") return document.part.name;
    return document.untitled.name ?? L("Untitled");
  };
  for (const tab of tabs) {
    const pane = tabAllPanes(tab).find((one) =>
      tabKeptFiles({ ...tab, panes: [one, undefined], fragments: [] }).some((file) =>
        absent.includes(file)
      )
    );
    if (pane !== undefined) return { tab: tabAllPanes(tab).map(name), file: name(pane) };
  }
  return { tab: [], file: absent[0] ?? "" };
}

/**
 * The keeper of the open project's content: a keeper of its own, started afresh with each
 * project.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.keeper
 */
let projectKeeper: { readonly id: string; readonly keeper: KeptContentClient } | undefined;

/** The keeper of what this window records into now, for the restore to put content back through. */
export function currentKeeper(): KeptContentClient | undefined {
  const project = currentProject();
  if (project === undefined) return sessionKeeper();
  if (projectKeeper?.id !== project.id) {
    projectKeeper = {
      id: project.id,
      keeper: new KeptContentClient({ kind: "project", project: project.id }),
    };
  }
  return projectKeeper.keeper;
}

/**
 * Records into the project from now on, or — nothing — into the tab's session. What the keeper
 * knew was written is in the folder it leaves.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.switchTo
 */
export function recordInto(
  project: { id: string; folder: ProjectFolder } | undefined,
  back = false
): void {
  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.switchTo
  // A switch back from one that did not hold — a project that could not be written — takes back
  // what that switch let go, before anything is recorded where it was kept.
  // @upstream-differs upstream has no way back from a project that was not written
  if (back) {
    const was = carryLetGo;
    carryLetGo = undefined;
    carryUnopened(was);
    // What a workspace that waits was copied into by the save that did not hold is not read: it
    // goes on lying where it was recorded.
    waitingFor?.copies.clear();
  } else {
    carryLetGo = carry;
    if (carry !== undefined) carryUnopened(undefined);
  }
  void projectKeeper?.keeper.forget();
  projectKeeper = undefined;
  switchToProject(project);
}

/**
 * Whether this tab's session was written by a newer build: this one cannot read it, and writing
 * over it — or, with the switch off, deleting it — would lose that build's work. Found once, as
 * the tab comes up, and it stays out of reach until the tab is left.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.isSessionNewer
 * @upstream-differs found by the restore, which reads the record anyway, where upstream's
 * recorder reads it as it is made
 */
let sessionNewer = false;

/** @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.isSessionNewer */
export const isSessionNewer = (): boolean => sessionNewer;

/** The restore found this tab's session a newer build's: it is left alone from now on. */
export function leaveNewerSession(): void {
  sessionNewer = true;
  lastWritten = undefined;
  for (const listener of sessionKeptListeners) listener();
}

const sessionKeptListeners = new Set<() => void>();

/** Hears `keepsSession` change other than by the switch. Answers the means to stop. */
export function onSessionLeftAlone(listener: () => void): () => void {
  sessionKeptListeners.add(listener);
  return () => sessionKeptListeners.delete(listener);
}

/**
 * Whether the session without a project is being kept: the switch is on, and the session is this
 * build's to write.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.keepsSession
 */
export const keepsSession = (): boolean =>
  settingsStore.getSnapshot().restoresWorkspace && !sessionNewer;

/**
 * Forgets the session the tab kept by itself: it was saved as a project, or discarded for one.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.discardSession
 */
export async function discardSession(): Promise<void> {
  if (sessionNewer) return;
  const id = workspaceId();
  lastWritten = undefined;
  void session?.keeper.forget();
  session = undefined;
  await removeWorkspaceRecord(id);
  await removeKeptFolder(id);
}

/** A window's kept folder, gone with the workspace it kept. */
export async function removeKeptFolder(id: string): Promise<void> {
  await operateHost("keeper.removeFolder", { folder: { kind: "session", workspace: id } }).catch(
    () => undefined
  );
}

/**
 * Starts recording, and answers the means to stop. Switching the setting off forgets every
 * workspace, so one from months ago never comes back when it is switched on again.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.start
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.applicationDidResignActive
 */
export function startWorkspaceRecorder(): () => void {
  // Another window's parts name this window's panes by it.
  nameThisWorkspace(workspaceId);
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") void recordWorkspace();
  }, INTERVAL_MS);
  const leave = () => void recordWorkspace(true);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") leave();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", leave);
  let restores = settingsStore.getSnapshot().restoresWorkspace;
  const stopWatching = settingsStore.subscribe(() => {
    const now = settingsStore.getSnapshot().restoresWorkspace;
    if (now === restores) return;
    restores = now;
    lastWritten = undefined;
    if (!now) {
      // Every workspace but this tab's when it is a newer build's: that one is its to keep.
      const except = sessionNewer ? workspaceId() : undefined;
      void removeAllWorkspaceRecords(except);
      session = undefined;
      void operateHost("keeper.removeAll", { except }).catch(() => undefined);
    } else void recordWorkspace(true);
  });
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", leave);
    stopWatching();
  };
}

/** What this tab's record holds now, for the restore. */
export const readOwnWorkspace = () => readWorkspaceRecord(workspaceId());

/**
 * Whether the workspace holds `document` as it is now — its content written down at its current
 * state — so leaving the page need not ask about it: it comes back, still unsaved. An edit made
 * since the last write is not held, and is asked about.
 *
 * @upstream ByteRipperApp/Workspace/ContentKeeper.swift#ContentKeeper.holdsCurrentBytes
 */
export function workspaceHolds(document: SessionView): boolean {
  if (paused || keepsWaiting) return false;
  if (isLeftOutOfWorkspace()) return false;
  // A project holds what it has written whatever the switch says.
  if (currentProject() === undefined && !keepsSession()) return false;
  return currentKeeper()?.holdsCurrentBytes(document) === true;
}

/** The sessions this window shows: what a snapshot asks the keeper which it holds. */
function shownSessions(): SessionView[] {
  const { panes, parts } = workspaceStore.getSnapshot();
  return [...Object.values(panes), ...Object.values(parts)].flatMap((pane) =>
    pane === undefined ? [] : [pane.document]
  );
}
