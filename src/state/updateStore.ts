import { L } from "@/core/localization/localization";
import { compareAppVersions, parseAppVersion } from "@/core/updates/appVersion";
import {
  type Release,
  type ReleaseAnnouncement,
  type ReleaseSource,
  releaseToAnnounce,
} from "@/core/updates/releases";
import {
  GitHubReleases,
  HeldReleases,
  ReleaseCheckError,
  storedRelease,
} from "@/platform/net/githubReleases";
import { createStore, type Store } from "@/state/store";
import { PENDING_RELEASE_KEY, UpdateChecker } from "@/state/updateChecker";
import { reportAlert, workspaceStore } from "@/state/workspaceStore";
import { appNameAndVersion, runningVersion } from "@/ui/shell/appVersion";
import { type DesktopBridge, desktopBridge, type UpdateProgress } from "@/ui/shell/desktopMenu";

/**
 * Whether a newer build has been published, and the desktop build's way of
 * moving to it.
 *
 * Three questions share one source. The landing screen asks quietly, once a
 * day at most, and says nothing when anything goes wrong — offline is the
 * normal state of a bench. The update offer asks at launch and then daily, and
 * offers a newer version until it is installed or skipped (`updateChecker`).
 * **Check for Update…** is a person asking: it asks again, and answers every
 * way it can, including "you have the newest" and "could not reach
 * github.com", because the person is waiting for one.
 *
 * Installing is the desktop shell's: a page cannot replace the program that
 * runs it. The page asks, the shell downloads and checks the file and runs it
 * when the window has closed (`desktop/main.cjs`).
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.announceRelease
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.releases
 * @upstream-differs upstream only announces; this edition's desktop build can also install, on request
 */

export type UpdateAsk =
  /** A newer build exists; asking whether to move to it. */
  | { readonly phase: "available"; readonly release: Release }
  /** The shell is fetching it, and says how far it has got. */
  | { readonly phase: "installing"; readonly release: Release; readonly progress: UpdateProgress };

export const updateStore = createStore<{ readonly ask: UpdateAsk | undefined }>({
  ask: undefined,
});

/**
 * The desktop shell asks for the page: its request is not the page's. A page's
 * fetch to `api.github.com` is one of sixty an hour for its network and has to
 * be allowed by GitHub's CORS rules; the shell follows the release page's own
 * redirect (`desktop/update.cjs`), which has neither limit.
 */
async function askShell(bridge: DesktopBridge): Promise<Release | undefined> {
  let latest: Awaited<ReturnType<DesktopBridge["latestRelease"]>>;
  try {
    latest = await bridge.latestRelease();
  } catch {
    throw new ReleaseCheckError("network");
  }
  if (latest !== undefined && "failed" in latest) throw new ReleaseCheckError("network");
  const version = latest === undefined ? undefined : parseAppVersion(latest.tag);
  if (latest === undefined || version === undefined) return undefined;
  return { version, page: latest.page, assets: [] };
}

const shell = desktopBridge();
let source: ReleaseSource =
  shell === undefined ? new GitHubReleases() : new HeldReleases(() => askShell(shell));

/** Where the check is asked: the app's own source, and a stub in a test about it. */
export function setReleaseSource(next: ReleaseSource): void {
  source = next;
}

/**
 * The newer release the landing screen announces, or nothing: the build
 * running is not newer than itself, and a build made after the newest release
 * was published is not told to go back to the older one.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.announceRelease
 */
export const checkForNewerRelease = async (): Promise<Release | undefined> => {
  const announcement = await releaseToAnnounce(source, runningVersion());
  return announcement === undefined || announcement.isRunningBuild
    ? undefined
    : announcement.release;
};

/**
 * The announcement the landing screen's notes are drawn from, asked the
 * page's own way: the page fetches github.com's API, whose answer carries the
 * release's body — the shell's redirect, which the check above uses, carries
 * only the tag. Held one request a day like the check, and asked in the
 * background: it answers when it answers, and nothing is printed while it has
 * not. In the desktop shell this is the page's fetch, not the shell's — the
 * notes are not the update, so they take the page's allowance rather than
 * spending the shell's.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.announceRelease
 * @upstream-differs upstream draws the line and the notes from one source; the
 * notes here come from the page's own API answer, because the shell's redirect
 * carries no body
 */
const notesSource: ReleaseSource = new GitHubReleases(
  undefined,
  undefined,
  storedRelease("byteripper.releaseNotes")
);

export const releaseAnnouncementForNotes = (): Promise<ReleaseAnnouncement | undefined> =>
  releaseToAnnounce(notesSource, runningVersion());

/**
 * The window's update checker: the scheduled offer and **Check for Update…**,
 * one request for both.
 *
 * @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.shared
 */
export const updateChecker = new UpdateChecker({
  source: () => source,
  storage: () => (typeof window === "undefined" ? undefined : window.localStorage),
  running: runningVersion,
  runningName: appNameAndVersion,
  isActive: () =>
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    document.hasFocus(),
  // An open `<dialog>` is upstream's modal panel or sheet: the offer waits for it to close.
  isBusy: () => typeof document !== "undefined" && document.querySelector("dialog[open]") !== null,
  inTurn: (check) => inTurnInApp(check),
  present: (release) => presentOffer(release),
  inform: (title, text, outcome) => informOnce(title, text, outcome),
});

/**
 * The offer, with the opening paragraph of its notes. Shown at once: the shell's
 * answer carries only the tag, so the notes come from the landing screen's own
 * question when it has the same release, and are filled in when they arrive — a
 * request that stalls must not hold the offer, or the checker's dialog flag, back.
 *
 * @web-only Sparkle's own window upstream
 */
async function presentOffer(release: Release): Promise<void> {
  updateStore.update((state) => ({ ...state, ask: { phase: "available", release } }));
  if (release.body === undefined) {
    void notesSource
      .latestRelease()
      .catch(() => undefined)
      .then((notes) => {
        if (notes?.body === undefined) return;
        if (compareAppVersions(notes.version, release.version) !== 0) return;
        updateStore.update((state) =>
          // Only into the question still asked about this release.
          state.ask?.phase === "available" && state.ask.release === release
            ? { ...state, ask: { phase: "available", release: { ...release, body: notes.body } } }
            : state
        );
      });
  }
  await until(updateStore, (state) => state.ask === undefined);
}

/**
 * The answer of a check someone asked for, as the window's alert; settles when
 * the alert is dismissed.
 *
 * @web-only Sparkle's own window upstream
 */
async function informOnce(title: string, text: string, outcome?: "problem"): Promise<void> {
  reportAlert(title, text, outcome);
  const shown = workspaceStore.getSnapshot().alert;
  await until(workspaceStore, (state) => state.alert !== shown);
}

/** Settles once `done` holds of the store's state. */
export function until<T>(store: Store<T>, done: (state: T) => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (done(store.getSnapshot())) {
      resolve();
      return;
    }
    const stop = store.subscribe(() => {
      if (!done(store.getSnapshot())) return;
      stop();
      resolve();
    });
  });
}

/**
 * Runs `check` under a lock every window and tab of the desktop app shares, so no two of them ask
 * at once; a page that goes in the middle of it lets the lock go. A copy kept on disk is a page of
 * its own. A lock the browser refuses is a check not made, asked again on the next tick.
 *
 * @web-only upstream's app is one process with one updater (`started`)
 */
async function inTurnInApp(check: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (desktopBridge() === undefined || locks === undefined) return check();
  await locks.request(CHECK_LOCK, check).catch(() => undefined);
}

const CHECK_LOCK = "byteripper-update-check";

/**
 * Whether this page is the one its launch checks from. The desktop app is launched once and has
 * many windows, tabs and reloads: the first to get here has the check, and the rest keep to the
 * daily one. A copy kept on disk is launched by opening it in a tab, and a reload is not a launch.
 *
 * @web-only upstream's app is one process with one updater (`started`)
 */
function isLaunch(): boolean {
  const once = desktopBridge()?.firstOfLaunch;
  if (once !== undefined) return once("update_check");
  try {
    if (window.sessionStorage.getItem(LAUNCH_CHECKED_KEY) !== null) return false;
    window.sessionStorage.setItem(LAUNCH_CHECKED_KEY, "1");
  } catch {
    // A browser that keeps nothing takes every load for a launch.
  }
  return true;
}

const LAUNCH_CHECKED_KEY = "UpdateLaunchChecked";

/**
 * Checks once the session is back — the launch — and from then on whenever a day has passed: on
 * an hourly tick, in front or not, and on coming forward. What it finds is offered when a window
 * of the app is in front with no dialog up. Every tab of the app may ask, a dump's and the app's
 * own, one at a time (`inTurnInApp`); the tab in front offers. Answers the way to stop.
 *
 * `restored` settles when the restore is over; the warning about what could not be restored, if
 * there is one, is waited for too, so the offer does not come up behind it or over it.
 *
 * Only where an update is offered at all (`updatesOffered`): a hosted page is
 * replaced by loading it again, so it is offered nothing.
 *
 * @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.start
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.startUpdateChecks
 * @upstream-differs coming forward is the tab becoming visible or the window taking the focus;
 * and a hosted page runs no schedule
 */
export function startUpdateChecks(restored: Promise<void>): () => void {
  if (!updatesOffered()) return () => {};
  let stopped = false;
  let stop = () => {};
  void restored
    .then(() => until(workspaceStore, (state) => state.alert === undefined))
    .then(() => {
      if (!stopped) stop = runUpdateChecks();
    });
  return () => {
    stopped = true;
    stop();
  };
}

function runUpdateChecks(): () => void {
  const forward = () => updateChecker.appBecameActive();
  const onVisibility = () => {
    if (document.visibilityState === "visible") forward();
  };
  window.addEventListener("focus", forward);
  document.addEventListener("visibilitychange", onVisibility);
  // Found by a tab behind this one, which cannot offer it.
  const onFound = (event: StorageEvent) => {
    if (event.key === PENDING_RELEASE_KEY && event.newValue !== null) updateChecker.offerWaiting();
  };
  window.addEventListener("storage", onFound);
  const tick = window.setInterval(() => updateChecker.checkIfDue(), 60 * 60 * 1000);
  if (isLaunch()) void updateChecker.check();
  else updateChecker.checkIfDue();
  return () => {
    window.removeEventListener("focus", forward);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("storage", onFound);
    window.clearInterval(tick);
  };
}

/**
 * File ▸ Check for Update…: a person asking, and told the answer either way.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.checkForUpdate
 */
export const checkForUpdate = (): Promise<void> => updateChecker.checkNow();

/**
 * Whether this window has an update to be offered at all. The desktop build
 * installs one, and a page kept on disk is replaced by downloading the next;
 * a hosted page is replaced by loading it again — the site serves the newest
 * release — so offering it one would only send the reader to a download they
 * do not need. Nor the shell run from the source tree: a build made on a
 * developer's machine does not offer to replace itself with a published one.
 *
 * @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.isAvailable
 * @upstream-differs a hosted page has no updater either
 */
export function updatesOffered(): boolean {
  const bridge = desktopBridge();
  return (
    (bridge !== undefined && bridge.development !== true) ||
    (typeof location !== "undefined" && location.protocol === "file:")
  );
}

/** The landing screen's Update: asks before it downloads and restarts. */
export function offerUpdate(release: Release): void {
  updateStore.update((state) => ({ ...state, ask: { phase: "available", release } }));
}

/** Cancel while the file comes down. */
export function cancelInstall(): void {
  desktopBridge()?.cancelUpdate();
}

/** **Skip This Version**: not offered again, until someone asks with Check for Update…. */
export function skipUpdate(release: Release): void {
  updateChecker.skip(release);
  dismissUpdate();
}

/** **Remind Me Later**: the next check offers it again. */
export function dismissUpdate(): void {
  updateStore.update((state) => ({ ...state, ask: undefined }));
}

/**
 * The reader said yes. An installed desktop build hands the release to the
 * shell; anything else — a page, a portable `.exe` — opens the release's page,
 * where the download is.
 */
export async function acceptUpdate(release: Release): Promise<void> {
  const bridge = desktopBridge();
  if (bridge === undefined || !bridge.canInstallUpdate) {
    dismissUpdate();
    window.open(release.page, "_blank", "noopener");
    return;
  }
  const show = (progress: UpdateProgress) =>
    updateStore.update((state) => ({ ...state, ask: { phase: "installing", release, progress } }));
  show({ phase: "preparing" });
  const stopListening = bridge.onUpdateProgress(show);
  const result = await bridge.installUpdate(release.version.text);
  stopListening();
  dismissUpdate();
  if (result.status === "cancelled") return;
  reportAlert(
    L("The Update Could Not Be Installed"),
    result.reason === "checksum"
      ? L("The downloaded file does not match the release's checksum, so it was not run.")
      : result.reason === "download"
        ? L("The update could not be downloaded. Check the internet connection and try again.")
        : L("This release has no installer for Windows. Its page has the download."),
    "problem"
  );
}
