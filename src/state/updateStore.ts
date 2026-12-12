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
import { UpdateChecker } from "@/state/updateChecker";
import { reportAlert, workspaceStore } from "@/state/workspaceStore";
import { appNameAndVersion, runningVersion } from "@/ui/shell/appVersion";
import { type DesktopBridge, desktopBridge, type UpdateProgress } from "@/ui/shell/desktopMenu";

/**
 * Whether a newer build has been published, and the desktop build's way of
 * moving to it.
 *
 * Three questions share one source. The landing screen asks quietly, once a
 * day at most, and says nothing when anything goes wrong — offline is the
 * normal state of a bench. The update offer asks at launch and daily while the
 * window is in front, and offers each newer version once (`updateChecker`).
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
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.shared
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
  present: (release) => presentOffer(release),
  inform: (title, text, outcome) => informOnce(title, text, outcome),
});

/**
 * The offer, with the opening paragraph of its notes. Shown at once: the shell's
 * answer carries only the tag, so the notes come from the landing screen's own
 * question when it has the same release, and are filled in when they arrive — a
 * request that stalls must not hold the offer, or the checker's dialog flag, back.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.showOffer
 * @upstream-differs the desktop build's dialog installs the release, as Check for Update… did
 * before; elsewhere it opens its page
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
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.showAnswer
 */
async function informOnce(title: string, text: string, outcome?: "problem"): Promise<void> {
  reportAlert(title, text, outcome);
  const shown = workspaceStore.getSnapshot().alert;
  await until(workspaceStore, (state) => state.alert !== shown);
}

/** Settles once `done` holds of the store's state. */
function until<T>(store: Store<T>, done: (state: T) => boolean): Promise<void> {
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
 * Checks now — the launch — and from then on whenever a day has passed: on an
 * hourly tick, in front or not, and on coming forward. What it finds is offered
 * when a window of the app is in front with no dialog up. Answers the way to stop.
 *
 * Only where an update is offered at all (`updatesOffered`): a hosted page is
 * replaced by loading it again, so it is offered nothing.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.start
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.stop
 * @upstream-differs coming forward is the tab becoming visible or the window taking the focus;
 * and a hosted page runs no schedule
 */
export function startUpdateChecks(): () => void {
  if (!updatesOffered()) return () => {};
  const forward = () => updateChecker.appBecameActive();
  const onVisibility = () => {
    if (document.visibilityState === "visible") forward();
  };
  window.addEventListener("focus", forward);
  document.addEventListener("visibilitychange", onVisibility);
  const tick = window.setInterval(() => updateChecker.checkIfDue(), 60 * 60 * 1000);
  void updateChecker.check();
  return () => {
    window.removeEventListener("focus", forward);
    document.removeEventListener("visibilitychange", onVisibility);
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
 * do not need.
 *
 * @web-only upstream is an installed program, which always has an update to offer
 */
export function updatesOffered(): boolean {
  return (
    desktopBridge() !== undefined ||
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

/** The reader said no, or asked for nothing more. */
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
