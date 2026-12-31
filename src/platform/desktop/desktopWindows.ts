import type { RestoreStanding } from "@/core/workspace/restoreProgress";
import type { CatalogPanelState, Workspace } from "@/core/workspace/workspace";
import type { ProjectBridge } from "@/platform/files/projectFolder";

/**
 * The desktop shell's windows, as the page in one of them sees them (`Design/DESKTOP_WINDOWS.md`):
 * which workspace this window's launch hands it, and the page's word back on which it is. The
 * shell keeps the windows front to back with their frames and ids; each page keeps its own tab.
 *
 * @web-only a browser tab is one workspace of its own (D11); the shell's windows are one workspace
 */

/** What a window's launch hands its page. */
export interface WindowLaunch {
  /** The workspace the window restores; nothing for a new window, which makes its own. */
  readonly id?: string | undefined;
  /**
   * Whether the window may take up the workspace left most recently that no window holds — the
   * one window a launch opens when the structure names none, which a session from before there
   * were several windows comes back in. A window opened with File ▸ New Window never does.
   */
  readonly adopt: boolean;
  /** The workspaces the app still holds, handed to one window: what any other record was is gone. */
  readonly keep?: readonly string[] | undefined;
  /**
   * When the launch began, beside `keep`: a record written since — by a tab of this launch — is
   * not one the launch can have left out, and stays.
   */
  readonly keptBefore?: number | undefined;
  /**
   * What the window was opened to take up from the one it was torn off from (D5): a pane, or the
   * files dropped on its New Window strip (`paneTransfer.ts`, `Handover`).
   */
  readonly handover?: unknown;
  /** The project the app has open, which this window is one of (D3). */
  readonly project?: ShellProject | undefined;
  /** Which of the app's own windows this is (D7); nothing for a window of the workspace. */
  readonly own?: OwnWindowKind | undefined;
  /** The app's own window is a tab beside the workspace's (the annotations), not a window. */
  readonly tab?: boolean;
  /** What the app's own window is to show first, as the page that opened it named it. */
  readonly show?: unknown;
}

/**
 * The app's own windows in the desktop shell (`Design/DESKTOP_WINDOWS.md`, D7): the help book, the
 * annotations, the agent's log and Intel CPUID Lookup, one of each, which a browser holds as
 * panels of the dock, and the analysis server's catalogue, which a browser has none of.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController
 * @upstream ByteRipperApp/CPUIDLookup/CPUIDLookupWindowController.swift#CPUIDLookupWindowController
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController
 * @upstream-differs the kinds as data; upstream has a controller class per window
 */
export type OwnWindowKind = "help" | "notes" | "agent" | "cpuid" | "analysisServer";

/** What the shell's preload script exposes for the app's own windows. */
export interface DesktopOwnWindowsBridge {
  open(kind: OwnWindowKind, message?: unknown): void;
  onShow(callback: (message: unknown) => void): () => void;
  /**
   * Tells the shell what this tab of the app shows, which the workspace keeps: the Annotations'
   * cards selected, or the Analysis Server's Code panels. Settles once the shell has it.
   */
  setState?(
    state:
      | { readonly cards: readonly string[] }
      | { readonly codePanels: readonly CatalogPanelState[] }
  ): Promise<void>;
  /**
   * Tells the shell whether Settings is up in this tab: without a token the Analysis Server's tab
   * closes, but not from under the dialog the token is entered in.
   *
   * @web-only upstream's Settings is a window of its own, which no tab takes with it
   */
  setSettingsUp?(up: boolean): void;
  /** Closes this page's window, as its title bar's close does. */
  close(): void;
}

let installedOwn: { readonly bridge: DesktopOwnWindowsBridge | undefined } | undefined;

/** The shell's own windows, where the page runs in it; nothing in a browser. */
export function desktopOwnWindows(): DesktopOwnWindowsBridge | undefined {
  if (installedOwn !== undefined) return installedOwn.bridge;
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { own?: DesktopOwnWindowsBridge } }).byteripperDesktop
    ?.own;
}

/** Stands `bridge` in for the shell's own windows, or with nothing puts the shell's back. */
export function installDesktopOwnWindowsForTesting(bridge?: DesktopOwnWindowsBridge | null): void {
  installedOwn = bridge === undefined ? undefined : { bridge: bridge ?? undefined };
}

/** Which of the app's own windows this page is, or nothing for a window of the workspace. */
export function ownWindowKind(): OwnWindowKind | undefined {
  return windowLaunch()?.own;
}

/**
 * Whether this page's tab holds files of its own: every tab with a dock but the Analysis Server's,
 * whose panels lie over the catalogue. What is asked there about its files is answered "none".
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.filePanes
 */
export const tabHoldsFiles = (): boolean => ownWindowKind() !== "analysisServer";

/** A project as the shell names it: its folder's path, and its name. */
export interface ShellProject {
  readonly path: string;
  readonly name: string;
}

/** Why the shell could not do what a project command asked. */
export interface ProjectRefusal {
  /**
   * Why the project was not opened or saved: unreadable, unwritable, a newer build's, or older
   * than any this build reads.
   *
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceMigration.swift#WorkspaceMigration.Failure
   */
  readonly error?: "unreadable" | "unwritable" | "newer" | "tooOld" | undefined;
  readonly name?: string | undefined;
  /**
   * What a tab waiting for its click could not be saved without: the tab's files, as it names
   * them, and the document whose kept content is gone (G147).
   *
   * @web-only upstream's restore never waits for a click
   */
  readonly lacks?: { readonly tab: readonly string[]; readonly file: string } | undefined;
}

/**
 * The shell's projects (`Design/DESKTOP_WINDOWS.md`, D3): the folder of the one the app has open,
 * kept by the main process, and the commands that open, save and close one — each replacing or
 * re-recording every window.
 */
export interface DesktopProjectBridge extends ProjectBridge {
  /** The workspace this window restores from the project it was opened with, once. */
  window(): Promise<Workspace | undefined>;
  open(path: string | undefined, suggestedName: string): Promise<ProjectRefusal>;
  saveAs(suggestedName: string): Promise<{ readonly ok: boolean } & ProjectRefusal>;
  close(): Promise<void>;
  recent(): Promise<readonly ShellProject[]>;
  clearRecent(): Promise<void>;
  /** The project the app has open now, or nothing: what a tab of the app's own is told by. */
  current?(): Promise<ShellProject | null>;
  /** Hears that the project open, or the list of recent ones, is another now. */
  onChanged?(callback: () => void): () => void;
}

let installedProject: { readonly bridge: DesktopProjectBridge | undefined } | undefined;

/** The shell's projects, where the page runs in it; nothing in a browser. */
export function desktopProject(): DesktopProjectBridge | undefined {
  if (installedProject !== undefined) return installedProject.bridge;
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { project?: DesktopProjectBridge } }).byteripperDesktop
    ?.project;
}

/** Stands `bridge` in for the shell's projects, or with nothing puts the shell's back. */
export function installDesktopProjectForTesting(bridge?: DesktopProjectBridge | null): void {
  installedProject = bridge === undefined ? undefined : { bridge: bridge ?? undefined };
}

/** Brings this window forward, in the desktop shell; nothing in a browser. */
export function desktopWindowFocus(): (() => void) | undefined {
  if (typeof window === "undefined") return undefined;
  const bridge = (window as { byteripperDesktop?: { focusWindow?: () => void } }).byteripperDesktop;
  return bridge?.focusWindow === undefined ? undefined : () => bridge.focusWindow?.();
}

/**
 * Files dropped from another app bring the app forward with the window they fell on, so the
 * keyboard works in it at once: a drop by itself leaves the app it came from in front. A page in a
 * browser cannot raise its browser, so there it only asks for the page's focus.
 *
 * @upstream ByteRipperApp/DragDrop/DragDrop.swift#DropFocus
 * @upstream ByteRipperApp/DragDrop/DragDrop.swift#DropFocus.take
 * @upstream-differs no source to test: a page hears a drag of its own as one of its own kinds
 *   (`dragCarried`), so every drop of files is one from another app
 */
export function takeDropFocus(): void {
  if (typeof window === "undefined") return;
  const bridge = (window as { byteripperDesktop?: { takeDropFocus?: () => void } })
    .byteripperDesktop;
  if (bridge?.takeDropFocus !== undefined) bridge.takeDropFocus();
  else window.focus();
}

/** What the shell's preload script exposes for this. */
export interface DesktopWorkspaceBridge {
  launch(): WindowLaunch | null;
  /**
   * Says which workspace the window is, whether it records it, and with `leftOut` that it holds
   * nothing to be written down.
   */
  hold(id: string, restores: boolean, leftOut?: boolean): void;
  /**
   * Copies the window's workspace, as it was saved, into the `Before restore` folder beside the
   * structure before the restore reads it — unless the copy there is of a launch whose restore did
   * not open everything. Answers where this window's copy is, when there is one. Missing from a
   * shell built before it.
   *
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.copyBeforeRestore
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.copyBeforeRestoreURL
   */
  copyBeforeRestore?(id: string, workspace: unknown): Promise<string | undefined>;
  /**
   * Says how the window's restore went: the copy of a launch that did not open everything is kept
   * until one does. Missing from a shell built before it.
   *
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.noteRestore
   */
  noteRestore?(id: string, openedEverything: boolean): void;
  /**
   * Says whether the window carries what its restore could not open: a tab that does is not
   * forgotten when it closes, but kept with nothing open and opened again at the next launch.
   * Missing from a shell built before it.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
   */
  carries?(id: string, carrying: boolean): void;
  /**
   * Says whether the window's record is still being restored — a restore running, or waiting for
   * the person's click (`waiting`): closed then, the tab is kept with its record whole, and the next
   * launch restores it. Save as Project waits for a restore running, not for a click. The shell
   * takes a tab made for a record as restoring until this says otherwise. Missing from a shell
   * built before it.
   *
   * @web-only a tab closed in the middle of its own restore; upstream's restore is the app's, done
   *   before any window can close
   */
  restoring?(id: string, on: boolean, waiting: boolean): void;
  /**
   * How the window's restore stands, for the one window the shell shows over the app while a
   * restore runs: told as it goes, from its first step to its end. Missing from a shell built
   * before it.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRestorer.swift#WorkspaceRestorer.progress
   * @upstream-differs every tab's page tells its own, and the shell takes them together
   */
  restoreProgress?(id: string, standing: RestoreStanding): void;
  /**
   * Once the window over the app is down — at once when there is none — so that the warning about
   * what did not open comes after it. Missing from a shell built before it.
   *
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.close
   */
  restoreShown?(): Promise<void>;
  /**
   * Opens a tab of its own, behind the others, for workspace `id`, which carries what a restore
   * had no free slot for — seeded with `workspace` in a project. Whether one was made. Missing
   * from a shell built before it.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   */
  openCarried?(id: string, workspace?: Workspace): Promise<boolean>;
}

let installed: { readonly bridge: DesktopWorkspaceBridge | undefined } | undefined;

/** The shell's half, where the page runs in it; nothing in a browser. */
export function desktopWorkspace(): DesktopWorkspaceBridge | undefined {
  if (installed !== undefined) return installed.bridge;
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { workspace?: DesktopWorkspaceBridge } })
    .byteripperDesktop?.workspace;
}

/** Stands `bridge` in for the shell's, or with nothing puts the shell's back. */
export function installDesktopWorkspaceForTesting(bridge?: DesktopWorkspaceBridge | null): void {
  installed = bridge === undefined ? undefined : { bridge: bridge ?? undefined };
}

let launched: WindowLaunch | undefined;

/** This window's launch, asked of the shell once. */
export function windowLaunch(): WindowLaunch | undefined {
  if (launched !== undefined) return launched;
  const answer = desktopWorkspace()?.launch() ?? undefined;
  if (answer !== undefined && answer !== null) launched = answer;
  return launched;
}

/** Forgets the launch asked, for a test. */
export function resetWindowLaunchForTesting(): void {
  launched = undefined;
}

/** One batch of files the system handed the app, as the shell gave it to this window. */
export interface HandedPaths {
  /** The files' full paths, in the order handed. */
  readonly paths: readonly string[];
  /** Whether this window was made for them, or by the launch they started — a window they may take. */
  readonly atHand: boolean;
}

/**
 * The files the system handed the app — dropped on its shortcut, opened from Explorer or with
 * Open With — that the shell gave this window (`desktop/handedFiles.cjs`).
 *
 * @web-only a page in a browser is handed no files by the system
 */
export interface DesktopHandedBridge {
  /** What was handed to this window and not yet taken. */
  take(): Promise<readonly HandedPaths[]>;
  /** Calls `callback` when more is handed; answers the means to stop. */
  onHanded(callback: () => void): () => void;
}

/** The shell's handed files, where the page runs in it; nothing in a browser. */
export function desktopHanded(): DesktopHandedBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { handed?: DesktopHandedBridge } }).byteripperDesktop
    ?.handed;
}
