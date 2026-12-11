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
 * Sent unless switched off in Settings ▸ General, and only by a released build (`sendsFrom`).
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

/** What a page knows of the build it is part of. */
export interface BuildKind {
  /** Served by Vite's dev server. */
  readonly dev: boolean;
  /** The version the landing screen signs off with; a development build's ends in `-dev`. */
  readonly version: string;
  /** The desktop shell run from the source tree (`npm start`), not from an installed build. */
  readonly unpackagedShell: boolean;
}

/**
 * Whether this page may send at all: only a released build counts as use (the owner's
 * decisions, 2026-12-10 and 2026-12-11). Not the dev server, not the development preview (both
 * sign off `-dev`), not the shell run from the source tree, and not a page served from this
 * machine or its local network — their runs, their errors and the commands tried while
 * developing are not anybody's use of the app. The gate still runs, so the switch and the
 * events are tried the same either way.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.buildSends
 * @upstream-differs upstream's Debug build is the web's dev server, its preview and the shell
 * run from source; a page served locally is the web's own addition, and the empty token is
 * checked here too
 */
export function sendsFrom(
  location: { readonly protocol: string; readonly hostname: string },
  build: BuildKind
): boolean {
  if (build.dev || build.unpackagedShell || PROJECT_TOKEN === "") return false;
  if (/-dev$/i.test(build.version)) return false;
  const web = location.protocol === "http:" || location.protocol === "https:";
  return !(web && servedLocally(location.hostname));
}

/**
 * Whether `hostname` names this machine or one on its local network: loopback, a private or
 * link-local address, a local-only domain, or a bare machine name (`admins-imac`).
 */
function servedLocally(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "" || !host.includes(".")) return true;
  if (/\.(localhost|local|lan|internal|home\.arpa)$/.test(host)) return true;
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ipv4 !== null) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    );
  }
  return host.includes(":") && (host === "::1" || /^f[cde]/.test(host));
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
  const sink = sendsFrom(location, {
    dev: import.meta.env.DEV,
    version: appVersionText(),
    // Read off the bridge here: `desktopMenu` records through this module.
    unpackagedShell:
      (globalThis as { byteripperDesktop?: { development?: boolean } }).byteripperDesktop
        ?.development === true,
  })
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
