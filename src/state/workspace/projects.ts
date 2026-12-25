import { L } from "@/core/localization/localization";
import {
  desktopProject,
  type ProjectRefusal,
  type ShellProject,
} from "@/platform/desktop/desktopWindows";
import { ProjectFolder } from "@/platform/files/projectFolder";
import { type ClosingHost, closeHoldingSomething, windowClosingHost } from "@/state/closingPanels";
import { askConfirm, closingUnsaved } from "@/state/confirmStore";
import { isSlot, PANE_IDS } from "@/state/paneId";
import { createStore } from "@/state/store";
import { leaveWithoutAsking, unsavedPanes } from "@/state/unsavedWork";
import {
  currentProject,
  loadRecentProjects,
  projectsStore,
} from "@/state/workspace/projectRecords";
import {
  discardSession,
  letGoForGood,
  recordInto,
  recordWorkspace,
  waitingSaved,
  workspaceRecorderPaused,
} from "@/state/workspace/workspaceRecorder";
import { notesPanelIsUp, paneState, reportAlert, workspaceStore } from "@/state/workspaceStore";

/**
 * Projects (`Design/DESKTOP_WINDOWS.md`, D3): every window of the app kept in a folder the person
 * names, `.brw`, and switched between as one.
 *
 * A project is the app's, as upstream's: one open at a time, holding every window. The desktop
 * shell keeps its folder and carries out the commands — opening one replaces every window, saving
 * as one has every window record into it, closing one leaves one empty window — and asks each
 * window's page what only the page knows: whether it holds anything, whether to save the session
 * as a project, what may be lost (`shellWorkspace.ts`). While a project is open everything is
 * recorded into it, so leaving it asks nothing.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift
 * @upstream-differs the shell's main process holds the project and its windows; a page records its
 * own window into it
 */

/**
 * Whether projects are offered: in the desktop shell, which keeps them, and not in a browser.
 *
 * @web-only the owner's decision: a browser cannot open a project's files again by itself
 */
export const canKeepProjects = (): boolean => desktopProject() !== undefined;

/** The question the session without a project is asked before a project replaces it. */
export const projectQuestionStore = createStore<{
  readonly ask: ((answer: "save" | "discard" | "cancel") => void) | undefined;
}>({ ask: undefined });

/** The name a new project is offered: the open one's, or a word for it. */
const suggestedName = () => projectsStore.getSnapshot().current?.name ?? L("Project");

/** What the shell said it could not do, said here. */
function report(refusal: ProjectRefusal): void {
  const name = refusal.name ?? "";
  if (refusal.error === "unreadable")
    reportAlert(L("The project could not be read."), name, "problem");
  if (refusal.error === "unwritable")
    reportAlert(L("The project could not be written."), name, "problem");
  // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.openProject
  if (refusal.error === "newer") {
    reportAlert(
      L("The project was saved by a newer version of ByteRipper. Open it in that version."),
      name,
      "problem"
    );
  }
  if (refusal.error === "tooOld") {
    reportAlert(
      L("The project was saved by an early version of ByteRipper that this one cannot read."),
      name,
      "problem"
    );
  }
}

/**
 * File ▸ Save as Project…: every window — the session, or the open project — written into a new
 * project, which is then the one open.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveAsProject
 */
// help: menu.file.save-as-project
export async function saveAsProject(): Promise<void> {
  const answer = await desktopProject()?.saveAs(suggestedName());
  if (answer !== undefined) report(answer);
  await loadRecentProjects();
}

/**
 * File ▸ Open Project…: a folder holding a project — or a folder holding one project folder —
 * opened in place of every window.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openProject
 * @upstream-differs a command of its own: the shell's Open… panel picks files, not folders
 */
// help: menu.file.open-project
export async function openProjectFromPicker(): Promise<void> {
  const answer = await desktopProject()?.open(undefined, suggestedName());
  if (answer !== undefined) report(answer);
}

/**
 * File ▸ Open Recent Project ▸ a project, by its folder's path.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.openRecentProject
 */
export async function openRecentProject(path: string): Promise<void> {
  const answer = await desktopProject()?.open(path, suggestedName());
  if (answer !== undefined) report(answer);
}

/**
 * File ▸ Close Project: the project left as it is — everything in it is written already — and one
 * empty window in place of its windows.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeProject
 */
// help: menu.file.close-project
export async function closeProject(): Promise<void> {
  if (currentProject() === undefined) return;
  await desktopProject()?.close();
}

/**
 * The shell's question to this window before a project replaces the session: Save…, Don't Save or
 * Cancel, asked in this window, the one the command came from.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.askToSaveSessionAsProject
 */
export async function askToSaveSession(): Promise<"save" | "discard" | "cancel"> {
  const answer = await new Promise<"save" | "discard" | "cancel">((resolve) =>
    projectQuestionStore.update(() => ({ ask: resolve }))
  );
  projectQuestionStore.update(() => ({ ask: undefined }));
  return answer;
}

/**
 * Don't Save: everything this window has to ask before its session can go — the panels holding
 * something a close would lose, innermost first, each asked what closing it asks (a part with bytes
 * its parent has not got back offered Update in Parent), then its files. Answers whether every one
 * may go; a question cancelled stops there, with what is still open left open.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.askToClose
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmClose
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.confirmClose
 */
export async function confirmDiscardingSession(
  host: ClosingHost = windowClosingHost()
): Promise<boolean> {
  if (!(await closeHoldingSomething(host))) return false;
  return confirmClosingFiles();
}

/**
 * The window's files with unsaved changes, each asked about.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmClosingFiles
 * @upstream-differs one question a file, and no Save among the answers (`closingUnsaved`), where
 *   upstream asks one Save, Don't Save or Cancel naming them all
 */
async function confirmClosingFiles(): Promise<boolean> {
  for (const one of unsavedPanes()) {
    if (!isSlot(one.pane)) continue;
    if (!(await askConfirm(closingUnsaved(one.name)))) return false;
  }
  return true;
}

/** The session this window kept, discarded for a project; the window goes without asking again. */
export async function discardSessionForProject(): Promise<void> {
  leaveWithoutAsking();
  await discardSession();
}

/**
 * Whether this window holds anything a project would keep: a file, a panel, or the Annotations
 * panel up.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.sessionHoldsAnything
 */
export function sessionHoldsAnything(): boolean {
  const state = workspaceStore.getSnapshot();
  return (
    PANE_IDS.some((slot) => paneState(slot) !== undefined) ||
    Object.keys(state.parts).length > 0 ||
    notesPanelIsUp(state)
  );
}

/**
 * Records this window into `project` from now on — or, nothing, into its session — as the shell
 * says the app's project changed: saved as a new one, or `back` to where it was when the new one
 * could not be written. The session the window kept before is discarded only once the shell says
 * the project holds it (`projectSaved`), as upstream discards it after the project is on disk.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.switchTo
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveSession
 */
export async function followProject(
  project: ShellProject | null | undefined,
  fromSession: boolean,
  back = false
): Promise<boolean> {
  enterProject(project ?? undefined, back);
  let wrote = await recordWorkspace(true);
  // A pane taken over from another window holds the recorder still for a moment: the window is
  // recorded once it is through, rather than answering that it could not be. One held longer — a
  // restore the person's click began — is a window that could not record.
  for (let waited = 0; !wrote && !back && workspaceRecorderPaused() && waited < PAUSE_WAIT_MS; ) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_STEP_MS));
    waited += PAUSE_STEP_MS;
    wrote = await recordWorkspace(true);
  }
  sessionLeftFor = project && fromSession && wrote ? project.path : undefined;
  await loadRecentProjects();
  return wrote;
}

/** How long a switch waits for the recorder held still, and how often it looks. */
const PAUSE_WAIT_MS = 5000;
const PAUSE_STEP_MS = 50;

/** The project this window's session was recorded into, to be discarded once it is written. */
let sessionLeftFor: string | undefined;

/**
 * The shell wrote the project the window was saved into: the session it kept before is that
 * project now, and goes; and what the switch let go stays gone.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveSession
 */
export async function projectSaved(): Promise<void> {
  letGoForGood();
  waitingSaved();
  const left = sessionLeftFor;
  sessionLeftFor = undefined;
  if (left !== undefined && currentProject()?.id === left) await discardSession();
}

/**
 * This window, one of `project`'s — or of none — from now on; `back` to where it was before a
 * switch that did not hold, with what that switch let go.
 */
export function enterProject(project: ShellProject | undefined, back = false): void {
  const bridge = desktopProject();
  if (project === undefined || bridge === undefined) {
    recordInto(undefined, back);
    return;
  }
  recordInto({ id: project.path, folder: new ProjectFolder(project.name, bridge) }, back);
}
