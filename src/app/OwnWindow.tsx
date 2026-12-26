import { useEffect, useState } from "react";
import { agentTabTitle } from "@/core/agent/agentStatus";
import { L } from "@/core/localization/localization";
import {
  desktopOwnWindows,
  type OwnWindowKind,
  windowLaunch,
} from "@/platform/desktop/desktopWindows";
import { restoreAnnotations } from "@/state/agent/agentAnnotationStore";
import { agentService } from "@/state/agent/agentService";
import { shareAnnotationsAcrossWindows, startNotesWindow } from "@/state/agent/annotationWindows";
import { startCpuidLookupWindow } from "@/state/cpuidLookupStore";
import { startHelpWindow } from "@/state/helpStore";
import { languageStore } from "@/state/settingsStore";
import { startUpdateChecks } from "@/state/updateStore";
import { useStore } from "@/state/useStore";
import { followProjects } from "@/state/workspace/projectRecords";
import { startShellAppTab } from "@/state/workspace/shellWorkspace";
import { AgentWindow } from "@/ui/agent/AgentWindow";
import { CpuidLookupPanel } from "@/ui/cpuidLookup/CpuidLookupPanel";
import { AppTabDropZone } from "@/ui/drag/AppTabDropZone";
import { HelpPanel } from "@/ui/help/HelpPanel";
import { NoteFormDialog } from "@/ui/notes/NoteFormDialog";
import { NotesPanel } from "@/ui/notes/NotesPanel";
import { SettingsDialog, type SettingsTab } from "@/ui/settings/SettingsDialog";
import { AppDialogs } from "@/ui/shell/AppDialogs";
import { ContextMenuHost } from "@/ui/shell/ContextMenu";
import { AppTabToolbar } from "@/ui/shell/Toolbar";

/**
 * One of the app's own windows in the desktop shell — the help book, the annotations, the agent's
 * log, Intel CPUID Lookup — which a browser tab holds as a panel of its dock (`Design/DESKTOP_WINDOWS.md`, D7). The
 * page holds no workspace: only what the kind shows. The Analysis Server's tab, which has a dock,
 * is `AppShell`'s (`analysisServerTab.tsx`).
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpWindowController.swift#HelpWindowController
 * @upstream-differs a page of its own in the window, the kind named by the window's launch
 */
export function OwnWindow({ kind }: { readonly kind: Exclude<OwnWindowKind, "analysisServer"> }) {
  // Everything here is built from words, so a language changed in any window rebuilds it.
  const language = useStore(languageStore);
  const agent = useStore(agentService.store);
  // Settings, opened from the menu or the Agent tab's button, as the page's own dialog.
  const [settings, setSettings] = useState<SettingsTab | "closed">("closed");
  const tab = windowLaunch()?.tab === true;

  // What the agent service is doing, which the toolbar's Agent button shows on every tab, and
  // — on the Agent tab — the calls it has taken. The service is the app's, run apart from every
  // page (`desktop/agent.cjs`): a page only shows it.
  useEffect(() => {
    agentService.follow(kind === "agent");
  }, [kind]);

  // A tab beside the dumps keeps the app running once their tabs have closed, and tidies the
  // records the last of them leaves (`startShellAppTab`). The help is a window apart, which does not.
  useEffect(() => (tab && kind !== "help" ? startShellAppTab() : undefined), [tab, kind]);
  // The project the app has open and the recent ones, for File's commands over it.
  useEffect(() => (tab && kind !== "help" ? followProjects(true) : undefined), [tab, kind]);

  // The app's daily check for a newer version, which any of its tabs may ask and offer.
  useEffect(
    () => (tab && kind !== "help" ? startUpdateChecks(Promise.resolve()) : undefined),
    [tab, kind]
  );

  useEffect(() => {
    if (kind === "help") return startHelpWindow(windowLaunch()?.show);
    if (kind === "notes") {
      // What was kept, then the other windows' annotations, which they hand a window that asks.
      void restoreAnnotations().then(shareAnnotationsAcrossWindows);
      return startNotesWindow(windowLaunch()?.show);
    }
    if (kind === "cpuid") return startCpuidLookupWindow();
    if (kind === "agent") void agentService.loadRelay();
    return undefined;
  }, [kind]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the title is words, which the language changes
  useEffect(() => {
    document.title =
      kind === "help"
        ? L("ByteRipper Help")
        : kind === "notes"
          ? L("Annotations")
          : kind === "cpuid"
            ? L("Intel CPUID Lookup")
            : // The Agent tab's title says the connections (upstream's `tabTitle`).
              agentTabTitle({
                available: agentService.isAvailable,
                failure: agent.failure,
                running: agent.running,
                connections: agent.connections,
              });
  }, [kind, language, agent.failure, agent.running, agent.connections]);

  // ⌘W / Ctrl+W closes the window, as File ▸ Close Window does a window of the workspace: the menu
  // bar a Mac shows over this window is the workspace window's, whose commands are its own.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "w") {
        event.preventDefault();
        desktopOwnWindows()?.close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="own-window" key={language}>
      {kind === "help" ? <HelpPanel /> : null}
      {/* A tab beside the dumps (upstream's, 2026-12-09): the window's toolbar shows the dumps'
          items while it is the tab in front, what acts on a dump disabled. */}
      {tab && kind !== "help" ? (
        <AppTabToolbar kind={kind} onSettings={() => setSettings("general")} />
      ) : null}
      {kind === "agent" ? <AgentWindow inTab onSettings={() => setSettings("agent")} /> : null}
      {kind === "cpuid" ? (
        <>
          <CpuidLookupPanel />
          {/* The table's right-click menu: Look Up CPUID, the three copies. */}
          <ContextMenuHost />
        </>
      ) : null}
      {kind === "notes" ? (
        <>
          <NotesPanel />
          <NoteFormDialog />
        </>
      ) : null}
      <SettingsDialog
        open={settings !== "closed"}
        tab={settings === "closed" ? undefined : settings}
        onClose={() => setSettings("closed")}
      />
      {/* What the app's own commands show, given in this tab. */}
      {tab && kind !== "help" ? <AppDialogs /> : null}
      {/* A dropped file opens in a new tab beside this one. */}
      {tab && kind !== "help" ? <AppTabDropZone /> : null}
    </div>
  );
}
