import {
  desktopWorkspace,
  type ShellProject,
  windowLaunch,
} from "@/platform/desktop/desktopWindows";
import { confirmClose, stopConfirmingClose } from "@/state/closingWindow";
import { settingsStore } from "@/state/settingsStore";
import { unsavedPanes, unsavedPanesLostToLeaving } from "@/state/unsavedWork";
import { startOpenOnce } from "@/state/workspace/openOnce";
import {
  askToSaveSession,
  discardSessionForProject,
  followProject,
  projectSaved,
  sessionHoldsAnything,
  stopAskingToSaveSession,
} from "@/state/workspace/projects";
import { workspaceId } from "@/state/workspace/workspaceIdentity";
import {
  keepsSession,
  leaveWorkspace,
  onSessionLeftAlone,
  recordWorkspace,
  removeKeptFolder,
  type WaitingLack,
} from "@/state/workspace/workspaceRecorder";
import {
  allWorkspaceRecords,
  readWorkspaceRecord,
  removeWorkspaceRecord,
  writeWorkspaceRecord,
} from "@/state/workspace/workspaceRecords";

/**
 * This window's part in the desktop shell's one workspace over every window
 * (`Design/DESKTOP_WINDOWS.md`, D2). The shell keeps the windows front to back with their frames
 * and ids; the page tells it which workspace it is and whether it records it, writes its last
 * snapshot when the app quits and says whether it holds work it must ask about, and forgets the
 * record of a window closed for good.
 *
 * Called by the shell through the page's own window — as a menu command is — since the shell asks
 * and waits for the answer: `executeJavaScript` hands back what the function's promise settles to.
 *
 * @web-only a browser tab is one workspace of its own; the shell's windows are one
 */

/** What the shell calls on the window of a page with a dock (`desktop/windows.cjs`, `call`). */
interface ClosingAnswers {
  quit(): Promise<{ readonly asks: boolean }>;
  /**
   * How many documents closing this window alone would ask about.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab.unsavedDocumentCount
   */
  unsaved(): number;
  /**
   * The questions themselves, in the window; `keeping`, but for what the workspace holds.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab.confirmClose
   */
  confirmClose(keeping: boolean): Promise<boolean>;
  /** No answer to them is waited for any more. */
  stopConfirming(): void;
  /** Asked while a question waits for the person: the page is there. */
  isThere(): boolean;
  /** Everything asked about before the session goes, unsaved work included. */
  confirmDiscard(): Promise<boolean>;
}

/** And of a page of the workspace. */
interface ShellAnswers extends ClosingAnswers {
  /** The tab is closing, or stays after all: it records nothing on its way out. */
  leaves(on: boolean): Promise<void>;
  forget(id: string): Promise<void>;
  keepCarried(id: string): Promise<void>;
  holdsAnything(): boolean;
  askSaveSession(): Promise<"save" | "discard" | "cancel">;
  discard(): Promise<void>;
  projectChanged(
    project: ShellProject | null,
    fromSession: boolean,
    back?: boolean
  ): Promise<boolean | { readonly lacks: WaitingLack }>;
  projectSaved(): Promise<void>;
}

/**
 * The quit's question to this window: its last snapshot written, and whether it holds work the
 * workspace could not keep, which the shell then has it ask about (`confirmClose`) before any
 * window goes.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.recordFinal
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.askBeforeQuitting
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.askToClose
 */
export async function answerQuit(): Promise<{ readonly asks: boolean }> {
  await recordWorkspace(true).catch(() => false);
  return { asks: unsavedPanesLostToLeaving().length > 0 };
}

/**
 * A window closed while others stay has left the workspace: its record and what it kept go.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
 * @upstream-differs a window gone is not in upstream's next snapshot; here its own record is a
 *   record of its own, removed by a window that stays
 */
export async function forgetWorkspace(id: string): Promise<void> {
  if (id === workspaceId()) return;
  await removeWorkspaceRecord(id);
  await removeKeptFolder(id);
}

/**
 * A window closed while it carried what its restore could not open: its record keeps that, with
 * nothing open — what was open went with the window, asked about as it closed — and its kept
 * content stays in its folder, for the next launch to open the window again. A record that carries
 * nothing yet, written before its restore was, is left as it stands: rather kept than lost.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
 * @upstream-differs upstream's carry is the app's and outlives every window; here it is a window's
 *   record, which another window's page rewrites
 */
export async function keepCarried(id: string): Promise<void> {
  if (id === workspaceId()) return;
  const record = await readWorkspaceRecord(id);
  const unopened = record?.workspace.unopened;
  if (record === undefined || unopened === undefined || unopened.length === 0) return;
  await writeWorkspaceRecord(id, {
    ...record,
    workspace: {
      version: record.workspace.version,
      tab: {
        panes: [undefined, undefined],
        activePane: 0,
        surface: { minimapVisible: false },
        fragments: [],
      },
      unopened,
    },
    leftAt: Date.now(),
  });
}

/**
 * The records of windows the app no longer holds, gone: the launch said which it still does, and
 * when it began (`before`). A record written since is a tab's of this launch — one a restore
 * opened apart, say — that the launch could not name, and stays.
 */
export async function forgetWorkspacesExcept(
  keep: readonly string[],
  before = Number.POSITIVE_INFINITY
): Promise<void> {
  const held = new Set([...keep, workspaceId()]);
  for (const { id, record } of await allWorkspaceRecords()) {
    if (!held.has(id) && record.leftAt < before) await forgetWorkspace(id);
  }
}

/**
 * A tab of the app's own with a dock joins the shell: it holds no workspace and records nothing,
 * but what its panels hold is asked about before it closes, and before the app goes.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.tabsWithPanels
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.windowShouldClose
 */
export function startShellTab(): () => void {
  const hooks = window as typeof window & { __byteripperShell?: ClosingAnswers };
  hooks.__byteripperShell = {
    quit: async () => ({ asks: unsavedPanesLostToLeaving().length > 0 }),
    unsaved: () => unsavedPanes().length,
    confirmClose,
    stopConfirming: stopConfirmingClose,
    isThere: () => true,
    confirmDiscard: () => confirmClose(),
  };
  return () => {
    delete hooks.__byteripperShell;
  };
}

/**
 * Nobody waits for the answer to this window's question any more: whichever is up comes down — a
 * window's about what it would lose, or whether to save the session as a project (G147).
 *
 * @web-only the shell's commands run in another process, which may give up on a page's answer
 */
export function stopWorkspaceQuestions(): void {
  stopConfirmingClose();
  stopAskingToSaveSession();
}

/** Joins the shell's workspace: says which this window is, and answers the shell's questions. */
export function startShellWorkspace(): () => void {
  const bridge = desktopWorkspace();
  if (bridge === undefined) return () => {};
  const hooks = window as typeof window & { __byteripperShell?: ShellAnswers };
  hooks.__byteripperShell = {
    quit: answerQuit,
    unsaved: () => unsavedPanes().length,
    confirmClose,
    stopConfirming: stopWorkspaceQuestions,
    isThere: () => true,
    leaves: leaveWorkspace,
    forget: forgetWorkspace,
    keepCarried,
    holdsAnything: sessionHoldsAnything,
    askSaveSession: askToSaveSession,
    confirmDiscard: () => confirmClose(),
    discard: discardSessionForProject,
    projectChanged: followProject,
    projectSaved,
  };
  const leaveOpenOnce = startOpenOnce();
  // Whether the window keeps its session: the switch, unless the session is a newer build's —
  // which also decides whether closing the last window is a quit and whether quitting asks.
  // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.keepsWindowsAtQuit
  let holds = keepsSession();
  bridge.hold(workspaceId(), holds);
  const resend = () => {
    const now = keepsSession();
    if (now === holds) return;
    holds = now;
    bridge.hold(workspaceId(), holds);
  };
  const stop = settingsStore.subscribe(resend);
  const stopHearing = onSessionLeftAlone(resend);
  const launch = windowLaunch();
  if (launch?.keep !== undefined && settingsStore.getSnapshot().restoresWorkspace) {
    void forgetWorkspacesExcept(launch.keep, launch.keptBefore);
  }
  return () => {
    stop();
    stopHearing();
    leaveOpenOnce();
    delete hooks.__byteripperShell;
  };
}
