import { analytics } from "@/core/analytics/analytics";
import type { SettingsState } from "@/core/analytics/analyticsEvent";
import { allAnnotations } from "@/state/agent/agentAnnotationStore";
import { agentService } from "@/state/agent/agentService";
import { favoritesStore } from "@/state/favoritesStore";
import { settingsStore, themeAppearance } from "@/state/settingsStore";
import { recordUsage } from "@/state/usageStatistics";
import { currentProject } from "@/state/workspace/projectRecords";
import { workspaceStore } from "@/state/workspaceStore";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";

/**
 * The usage statistics' two reports a workspace's page makes on its own, rather than as the user
 * acts: the settings in force, once a launch, and the summary of the agent's tool calls
 * (`Design/ANALYTICS.md` upstream). Apart from `usageStatistics` so that module stays one the
 * stores can record through without importing the agent service.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics
 */

/**
 * How often the agent's tool calls go as a summary, when there were any since the last one; the
 * rest go as the page goes.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.agentSummaryInterval
 */
export const AGENT_SUMMARY_INTERVAL = 10 * 60 * 1000;

/** The desktop shell's word on whether a thing once a launch is still to be done; none in a browser. */
function firstOfLaunch(key: string): boolean {
  const once = (globalThis as { byteripperDesktop?: { firstOfLaunch?: (key: string) => boolean } })
    .byteripperDesktop?.firstOfLaunch;
  return once === undefined ? true : once(key);
}

/**
 * The settings as the statistics send them. What this edition has not got is left out: the
 * browser has no session to restore, no agent, no project and no Code panel, so neither its New
 * marks; the readiness circle's switch is not sent yet.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.sendSettingsState
 * @upstream-differs the settings the edition lacks are left out rather than sent made up
 */
export function settingsStateNow(
  shell: boolean,
  systemDark: boolean = typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches
): SettingsState {
  const settings = settingsStore.getSnapshot();
  const workspace = workspaceStore.getSnapshot();
  const agent = agentService.isAvailable ? agentService.store.getSnapshot() : undefined;
  const notes = allAnnotations();
  const folder = favoritesStore.getSnapshot().folder;
  return {
    languageExplicit: settings.language !== "system",
    theme: settings.theme,
    appearance: themeAppearance(settings.theme) ?? (systemDark ? "dark" : "light"),
    ...(shell ? { sessionRestore: settings.restoresWorkspace } : {}),
    ...(agent === undefined
      ? {}
      : {
          agentEnabled: agent.enabled,
          agentEdits: agent.editsAllowed,
          agentLaunchesApp: agent.launchesApp,
          agentKeptDumps: agent.backgroundFileLimit,
        }),
    ...(shell ? { newMarks: CodeRevisionSeen.tracksNewMarks() } : {}),
    layout: workspace.layout === "sideBySide" ? "left_right" : "top_bottom",
    wordSize: workspace.wordSize,
    warnShiftingEdits: workspace.confirmShiftingEdits,
    undoHistoryMiB: settings.undoHistoryMiB,
    undoSteps: settings.undoSteps,
    patternsScope: folder === undefined ? "local" : "shared",
    patternsCount: favoritesStore.getSnapshot().favorites.length,
    notesByPerson: notes.filter((one) => one.author === "person").length,
    notesByAgent: notes.filter((one) => one.author === "agent").length,
    ...(shell ? { projectOpen: currentProject() !== undefined } : {}),
  };
}

let settingsStateSent = false;

/**
 * The settings in force, sent once a launch, after the workspace is back (`settings_state`): in a
 * browser once a tab, in the desktop shell by the first window of the launch.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.sendSettingsState
 */
export async function sendSettingsState(shell: boolean): Promise<void> {
  // Once a page however often the window comes up — React's strict mode mounts it twice.
  if (settingsStateSent) return;
  settingsStateSent = true;
  await analytics.configured;
  if (!analytics.isEnabled || !firstOfLaunch("settings_state")) return;
  recordUsage({ kind: "settingsState", state: settingsStateNow(shell) });
}

/**
 * The agent's calls, taken from the service and sent as a summary: every ten minutes when there
 * were any, and as the page goes. Only where there is an agent — the desktop shell.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.start
 * @upstream-differs the service counts in the shell's main process, and every window of the
 * workspace takes what it has counted; whichever takes it sends it
 */
export function startAgentCallSummary(): () => void {
  if (!agentService.isAvailable) return () => undefined;
  const send = () => {
    for (const { tool, client, calls } of agentService.usageCalls()) {
      analytics.countAgentCall(tool, client, calls);
    }
    if (analytics.hasAgentCalls) analytics.sendAgentCalls();
  };
  const timer = setInterval(send, AGENT_SUMMARY_INTERVAL);
  addEventListener("pagehide", send);
  return () => {
    clearInterval(timer);
    removeEventListener("pagehide", send);
  };
}
