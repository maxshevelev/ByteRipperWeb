import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/App";
import { OwnWindow } from "@/app/OwnWindow";
import { RestoreProgressWindow, restoreWindowBridge } from "@/app/RestoreProgressWindow";
import { ShellToolbar, shellToolbarBridge } from "@/app/ShellToolbar";
import { ownWindowKind } from "@/platform/desktop/desktopWindows";
import { installOpfsJournals } from "@/platform/files/opfsJournalStore";
import { loadBundledMapsInPage } from "@/platform/mapData/bundledMaps";
import { loadRestoresWorkspace } from "@/state/settingsStore";
import { settleWorkspaceIdentity } from "@/state/workspace/workspaceIdentity";
import { restoreSettings } from "@/state/workspaceStore";
import { publishFieldMenu, publishTabColors, publishTabWords } from "@/ui/shell/desktopMenu";
import { installShortcutKeys } from "@/ui/shell/shortcutKeys";
import "@/ui/theme/theme.css";
import "@/app/app.css";
import { followCodeAnalysisIndex } from "@/state/codeAnalysisIndex";
import { followCodeAnalysis } from "@/state/codeAnalysisStore";
import { startUsageStatistics } from "@/state/usageStatistics";

const found = document.getElementById("root");
if (!found) throw new Error("index.html is missing its #root element");
const host: HTMLElement = found;

// The desktop shell's one toolbar for a window (Design/DESKTOP_TABS.md, T8): the settings — the
// theme, the language — and the toolbar, nothing of a workspace.
const toolbarBridge = shellToolbarBridge();
if (toolbarBridge !== undefined) {
  document.documentElement.setAttribute("data-shell-toolbar", "");
  void restoreSettings().finally(() =>
    createRoot(host).render(
      <StrictMode>
        <ShellToolbar bridge={toolbarBridge} />
      </StrictMode>
    )
  );
}

// The window the desktop shell shows over the app while a restore runs: the settings — the theme,
// the language — and how the restore stands, nothing of a workspace.
const restoreBridge = restoreWindowBridge();
if (restoreBridge !== undefined) {
  document.documentElement.setAttribute("data-restore-window", "");
  void restoreSettings().finally(() =>
    createRoot(host).render(
      <StrictMode>
        <RestoreProgressWindow bridge={restoreBridge} />
      </StrictMode>
    )
  );
}

// The remembered preferences first, so the dump is never drawn at the default
// size and then again at the chosen one. Reading them never fails: a browser
// that will not persist answers with the defaults.
// And which workspace this tab is — a fresh tab may take up one left by a tab since closed — before
// anything kept under it is read (`Design/WORKSPACE.md`).
// One of the app's own windows in the desktop shell holds no workspace at all (D7).
// Every document's undo history keeps the bytes of its changes on disk, not in memory.
// And the compiled maps, which the page reads too: the ME panel's Configuration tab and its
// FPF and strap groups are named through them, from the analysis the worker sends.
if (toolbarBridge === undefined && restoreBridge === undefined) startPage();

function startPage() {
  installOpfsJournals();
  // The keys, for the workspace and the app's own windows and tabs alike, before anything is drawn.
  installShortcutKeys();

  const own = ownWindowKind();
  // The workspace's page and the Analysis Server's tab: a tab with a dock is the workspace's shell.
  const docks = own === undefined || own === "analysisServer";
  // Every one of them settled before the first render, whichever of the others failed: a page drawn
  // before its maps are in names nothing through them, and keeps the empty answer it drew.
  const settled = Promise.allSettled([
    restoreSettings(),
    loadBundledMapsInPage(),
    own === undefined
      ? loadRestoresWorkspace().then((restores) => settleWorkspaceIdentity(restores))
      : undefined,
  ]);
  void settled.then((results) => {
    for (const result of results) if (result.status === "rejected") console.error(result.reason);
    // Anonymous usage statistics, unless switched off in Settings ▸ General — from every page
    // of the app, as upstream counts from its one process: a workspace's, and in the desktop
    // shell the help's own window, which counts the pages it shows, and the Agent, Annotations
    // and CPUID Lookup tabs, whose ? buttons, menu and keys are counted where they are used.
    void startUsageStatistics();
    // The shell's code-analysis client, heard by a workspace's page and by the tabs of the app's
    // own, whose toolbar carries the analysis server's cloud too; a browser has none.
    if (own !== "help") followCodeAnalysis();
    // Its index, for the UEFI tree's code badges: a page with a dock alone draws a tree.
    if (docks) followCodeAnalysisIndex();
    // In the language the settings chose, which is the one the page draws in.
    publishFieldMenu();
    publishTabColors();
    publishTabWords();
    createRoot(host).render(<StrictMode>{docks ? <App /> : <OwnWindow kind={own} />}</StrictMode>);
  });
}
