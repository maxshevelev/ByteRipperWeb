import { analytics } from "@/core/analytics/analytics";
import type { AnalyticsEvent, ToolRoute } from "@/core/analytics/analyticsEvent";
import { currentLanguage } from "@/core/localization/localization";
import { PostHogSink } from "@/platform/analytics/postHogSink";
import { inDesktopShell } from "@/platform/desktop/desktopFiles";
import { recentFilesStore } from "@/state/recentFilesStore";
import {
  languageStore,
  loadSendsUsageStatistics,
  onSettingsFromOtherWindows,
  rememberSendsUsageStatistics,
} from "@/state/settingsStore";
import { createStore } from "@/state/store";
import { workspaceStore } from "@/state/workspaceStore";
import { appVersionText } from "@/ui/shell/appVersion";

/**
 * The app's side of the anonymous usage statistics (`Design/ANALYTICS.md` upstream): where they
 * go, and what tells this edition's apart.
 *
 * Sent unless switched off in Settings ▸ General; a build with no project token, the dev server
 * and a page served from this machine send nothing.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics
 */

/**
 * The PostHog project's token (`phc_…`). Public by PostHog's design — it can only send events,
 * not read them. Empty: statistics are off.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.projectToken
 */
const PROJECT_TOKEN: string = "phc_oAgeUoiUcPhX7ETgzCFYx3FRpREqwWgi4WcDcap9AJoY";

/**
 * The project's ingestion host: the EU cloud.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.host
 */
const HOST = "https://eu.i.posthog.com";

/**
 * What the edition is called in the statistics: `web` in a browser, `windows` in the desktop
 * shell.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.edition
 */
export function edition(): "web" | "windows" {
  return inDesktopShell() ? "windows" : "web";
}

/** The Settings switch, as it stands: on until the switch-off is read. */
export const usageStatisticsStore = createStore<boolean>(true);

/**
 * Whether this page may send at all: not the dev server — its runs, its errors and the
 * commands tried while developing are not anybody's use of the app — and not a page served
 * from this machine (the owner's decision, 2026-12-10). The gate still runs, so the switch and
 * the events are tried the same either way.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.buildSends
 * @upstream-differs upstream's Debug build is the web's dev server; a page served from this
 * machine is the web's own addition, and the empty token is checked here too
 */
export function sendsFrom(
  location: { readonly protocol: string; readonly hostname: string },
  dev: boolean
): boolean {
  if (dev || PROJECT_TOKEN === "") return false;
  const host = location.hostname.toLowerCase();
  return !(
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1"
  );
}

/** The page's origin when it is a web one; the address of a page opened from disk is its folders. */
function webOrigin(): string | undefined {
  return location.protocol === "https:" || location.protocol === "http:"
    ? location.origin
    : undefined;
}

/**
 * The names of the files this page knows — open in its panes, or opened lately — which an
 * exception's message must not carry.
 */
function knownNames(): string[] {
  const { panes } = workspaceStore.getSnapshot();
  const open = [panes.a?.name, panes.b?.name].filter((name): name is string => name !== undefined);
  return [...open, ...recentFilesStore.getSnapshot().rows.map((row) => row.name)];
}

/** The switch as turned before the gate was set up, if it was. */
let switchedAtLaunch: boolean | undefined;

/**
 * Called once as every page of the app starts — a workspace's, and in the desktop shell the
 * help's own window and the Agent, Annotations and CPUID Lookup tabs — so what is used there is
 * counted where it is used, as upstream counts from its one process. Reads the switch, then sets
 * the gate up — with somewhere to send to only where this page may send.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.start
 */
export async function startUsageStatistics(): Promise<void> {
  const loaded = await loadSendsUsageStatistics();
  // A switch turned while the kept one was being read is the newer word.
  const enabled = switchedAtLaunch ?? loaded;
  usageStatisticsStore.update(() => enabled);
  const sink = sendsFrom(location, import.meta.env.DEV)
    ? new PostHogSink(PROJECT_TOKEN, HOST, () => ({ origin: webOrigin(), names: knownNames() }))
    : undefined;
  analytics.configure({
    sink,
    enabled,
    superProperties: {
      edition: edition(),
      app_language: currentLanguage(),
      // The release, as upstream's SDK adds it of itself; posthog-js names only its own.
      $app_version: appVersionText(),
    },
  });
  // Switched in another tab or window of the app: this page's gate follows, so its SDK stops
  // and forgets as well, rather than keep the identifier the other one discarded.
  onSettingsFromOtherWindows(() => {
    void loadSendsUsageStatistics().then((on) => {
      usageStatisticsStore.update(() => on);
      if (on && !analytics.isEnabled) sink?.followOtherPage();
      analytics.setEnabled(on);
    });
  });
  // The interface's language changes without a relaunch here.
  languageStore.subscribe(() => analytics.setSuperProperties({ app_language: currentLanguage() }));
}

/**
 * The Settings switch, turned: kept, and sending starts or stops at once.
 *
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#UsageStatisticsSettingsViewController.changed
 */
export function setSendsUsageStatistics(on: boolean): void {
  switchedAtLaunch = on;
  rememberSendsUsageStatistics(on);
  usageStatisticsStore.update(() => on);
  analytics.setEnabled(on);
}

/** Reports `event`, unless the reader switched the statistics off. */
export function recordUsage(event: AnalyticsEvent): void {
  analytics.record(event);
}

/** How the tool being chosen now was reached, while a menu row runs. */
let toolRouteNow: ToolRoute | undefined;

/**
 * Runs a row of a menu that may choose a tool — `via` says from where: the toolbar's Tools
 * pull-down, the menu, the key — so `tool_opened` says it.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.isInMenuBar
 * @upstream-differs the row's runner says where it was, rather than the item's menu being walked
 * up to the menu bar
 */
export function runningRowFrom<T>(via: ToolRoute, body: () => T): T {
  const was = toolRouteNow;
  toolRouteNow = via;
  try {
    return body();
  } finally {
    toolRouteNow = was;
  }
}

/**
 * How the tool being chosen was reached: the menu unless a runner said otherwise.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.toolRoute
 */
export function toolRoute(): ToolRoute {
  return toolRouteNow ?? "menu";
}
