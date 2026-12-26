import { L } from "@/core/localization/localization";
import { type AppVersion, parseAppVersion } from "@/core/updates/appVersion";
import { isNewerRelease, type Release, type ReleaseSource } from "@/core/updates/releases";
import { isUpdateCheckDue, shouldOfferRelease } from "@/core/updates/updateOffer";
import { ReleaseCheckError } from "@/platform/net/githubReleases";

/** What the page supplies to the checker; see `UpdateChecker`. */
export interface UpdateCheckerOptions {
  /** Where the question is asked — read at every check, so a test can swap it. */
  readonly source: () => ReleaseSource;
  /**
   * Where the version skipped, the release waiting to be offered, and when the
   * last check answered or failed are kept; `undefined` keeps nothing. Shared by
   * every window and tab of the app, so one daily request and one offer of what
   * it found serve them all. Asked
   * when it is needed: a page's storage may be refused at any time.
   */
  readonly storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined;
  readonly running: () => AppVersion | undefined;
  /**
   * The build as the reader is told it: "ByteRipper 0.10-4". Said even for a
   * build with no version to compare (`running` answers `undefined`).
   */
  readonly runningName: () => string;
  readonly now?: (() => number) | undefined;
  /**
   * Whether the app is in front: upstream's active application is, in a page,
   * the tab that is showing and holds the focus.
   */
  readonly isActive: () => boolean;
  /**
   * Whether something already holds the reader — an open dialog. The offer is
   * not stacked over it; it waits.
   */
  readonly isBusy: () => boolean;
  /**
   * Runs a scheduled check in its turn, after any another page of the app is making. None where a
   * page is alone.
   *
   * @web-only upstream's app has one updater, and here each page has a checker of its own
   */
  readonly inTurn?: ((check: () => Promise<void>) => Promise<unknown>) | undefined;
  /** Shows the offer; settles when it is answered. */
  readonly present: (release: Release, running: AppVersion) => void | Promise<void>;
  /** Tells the answer of a check someone asked for: a title and a sentence. */
  readonly inform: (title: string, text: string, outcome?: "problem") => void | Promise<void>;
}

/**
 * The storage key holding the version the reader skipped.
 *
 * @web-only Sparkle's `SUSkippedVersion` upstream
 */
export const SKIPPED_VERSION_KEY = "UpdateSkippedVersion";

/**
 * The storage keys holding when a check last answered, and when one last
 * failed — milliseconds since the epoch. Every window, tab and reload is a
 * checker of its own, and they share one day.
 *
 * @web-only Sparkle's `SULastCheckTime` upstream
 */
export const LAST_CHECK_KEY = "UpdateLastCheck";
export const CHECK_FAILED_KEY = "UpdateCheckFailedAt";

/**
 * The storage key holding a release a check found and has not offered yet: whichever window
 * comes forward first offers it.
 *
 * @web-only upstream's one app comes forward as one, and here the window that checked from behind
 * may not be the one brought forward
 */
export const PENDING_RELEASE_KEY = "UpdatePendingRelease";

/**
 * Asks github.com whether a newer version is published and offers it, unless the
 * reader skipped it (`shouldOfferRelease`) — and answers **Check for Update…**,
 * which asks now and answers every way.
 *
 * The offer is the update dialog with the version, the opening paragraph of its
 * release notes — the same paragraph the landing screen shows — and the way to
 * it: the desktop build installs it, anything else opens its page.
 *
 * A scheduled check that fails says nothing, as the landing screen's does:
 * offline is the normal state of a bench.
 *
 * What the page supplies — whether it is in front, whether a dialog is up, how
 * a dialog is shown, where the skipped version is kept — is handed in, so the
 * rules can be tested without a page (`updateStore.ts` hands in the real ones).
 *
 * @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController
 * @upstream-differs upstream hands all of it to Sparkle, which runs on macOS only: the schedule,
 * the skipped version and the windows are this project's own code here, to Sparkle's rules. The
 * release notes in full are lost by it: the offer carries their opening paragraph
 */
export class UpdateChecker {
  private readonly options: UpdateCheckerOptions;
  private readonly now: () => number;

  private checking = false;
  /**
   * Check for Update… is waiting for its answer: a scheduled check that gets
   * the same answer leaves it to that one to show.
   */
  private askedByHand = false;
  private presentingDialog = false;
  /** The request both kinds of check share while it runs. */
  private answer: Promise<Release | undefined> | undefined;
  /** What the storage would not take, so a page refused one still keeps its day and its skip. */
  private readonly unkept = new Map<string, string>();

  constructor(options: UpdateCheckerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  /** When a source last answered; `undefined` until one has. */
  get lastCheck(): number | undefined {
    return this.readTime(LAST_CHECK_KEY);
  }

  /** When a check last could not be made; `undefined` when none has failed since. */
  get lastFailure(): number | undefined {
    return this.readTime(CHECK_FAILED_KEY);
  }

  /**
   * One of this checker's dialogs is on screen: a check finishing meanwhile
   * must not put a second one over it.
   */
  get presenting(): boolean {
    return this.presentingDialog;
  }

  /**
   * A release found while the app was behind another window or busy with a
   * dialog, offered when it comes forward or on the next tick. Read from the storage
   * every window shares: one that another window has offered since is no longer
   * waiting here.
   */
  get pending(): Release | undefined {
    return this.readPending();
  }

  /** The version the reader skipped; none once **Check for Update…** has been asked. */
  get skippedVersion(): AppVersion | undefined {
    const text = this.read(SKIPPED_VERSION_KEY);
    return text === undefined ? undefined : parseAppVersion(text);
  }

  /** **Skip This Version**: neither it nor an older one is offered by a scheduled check again. */
  skip(release: Release): void {
    this.write(SKIPPED_VERSION_KEY, release.version.text);
  }

  appBecameActive(): void {
    void this.offerPendingIfActive();
    this.checkIfDue();
  }

  /**
   * An offer that waited, and a check when the last answer is a day old — in front or not: a
   * window left running for days is still asked, and what it finds waits for the focus.
   */
  checkIfDue(): void {
    void this.offerPendingIfActive();
    if (this.isDue) void this.check(true);
  }

  private get isDue(): boolean {
    return isUpdateCheckDue(this.lastCheck, this.now(), this.lastFailure);
  }

  /** What waits to be offered was found by another page of the app, or by this one. */
  offerWaiting(): void {
    void this.offerPendingIfActive();
  }

  /**
   * Asks the source and offers what it answers, if that is to be offered: at a launch whatever the
   * day, or only when the day is over (`ifDue`). One page of the app asks at a time: what another
   * has just been answered is not asked again.
   */
  async check(ifDue = false): Promise<void> {
    if (this.checking || this.askedByHand) return;
    this.checking = true;
    const wanted = this.now();
    let found = false;
    try {
      const ask = async () => {
        if (ifDue ? !this.isDue : (this.lastCheck ?? 0) > wanted) return;
        found = await this.askAndKeep();
      };
      await (this.options.inTurn?.(ask) ?? ask());
      if (found) await this.offerPendingIfActive();
    } finally {
      this.checking = false;
    }
  }

  /** Asks the source, and keeps what it answers to be offered; whether there is anything. */
  private async askAndKeep(): Promise<boolean> {
    // Only an answer starts the day: a check that could not be made — a
    // bench offline at launch — is tried again on the next tick.
    let answer: Release | undefined;
    try {
      answer = await this.latestAnswer();
    } catch {
      this.recordFailure();
      return false;
    }
    this.recordAnswer();
    // Check for Update… was chosen while this one waited: it has the same
    // answer and shows it.
    if (this.askedByHand) return false;
    if (
      answer === undefined ||
      !shouldOfferRelease(answer, this.options.running(), this.skippedVersion)
    ) {
      return false;
    }
    this.writePending(answer);
    return true;
  }

  /**
   * Check for Update…: asked now, whatever the day, and answered either way —
   * a newer version is offered even if it was skipped, and the skip is forgotten,
   * since this time someone asked.
   *
   * With one of these dialogs already on screen, or the same question already
   * asked by hand, it does nothing: the answer is on its way or in front of the
   * reader.
   *
   * @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.checkForUpdates
   * @upstream-differs a build with no version to compare is told "no update"
   * rather than nothing: someone asked, and a command that does nothing reads
   * as broken
   */
  async checkNow(): Promise<void> {
    if (this.presentingDialog || this.askedByHand) return;
    const running = this.options.running();
    const noUpdate = () =>
      this.showing(() =>
        this.options.inform(
          L("No Update Available"),
          L("%1$@ is the latest version.", this.options.runningName())
        )
      );
    // A build with no version to compare is answered rather than ignored.
    if (running === undefined) {
      await noUpdate();
      return;
    }
    this.askedByHand = true;
    this.write(SKIPPED_VERSION_KEY, undefined);
    try {
      let answer: Release | undefined;
      try {
        answer = await this.latestAnswer();
      } catch (error) {
        this.recordFailure();
        if (this.presentingDialog) return;
        await this.showing(() =>
          this.options.inform(L("Could Not Check for Updates"), checkFailure(error), "problem")
        );
        return;
      }
      this.recordAnswer();
      if (this.presentingDialog) return;
      if (answer === undefined || !isNewerRelease(answer, running)) {
        await noUpdate();
        return;
      }
      const release = answer;
      this.writePending(undefined);
      await this.showing(() => this.options.present(release, running));
    } finally {
      this.askedByHand = false;
    }
  }

  /**
   * The newest release, asked once for any number of callers waiting at the
   * same time — asked again rather than answered by what is held, since the
   * point of the daily question is today's answer. One not answered in time has failed: the
   * pages of the app ask in turn, and the next one's question waits for this one's end.
   */
  private latestAnswer(): Promise<Release | undefined> {
    if (this.answer !== undefined) return this.answer;
    const task = answeredInTime(this.options.source().latestRelease({ refresh: true }));
    this.answer = task;
    const done = () => {
      if (this.answer === task) this.answer = undefined;
    };
    task.then(done, done);
    return task;
  }

  /** Shows one dialog, and marks that one is on screen while it is. */
  private async showing(body: () => void | Promise<void>): Promise<void> {
    this.presentingDialog = true;
    try {
      await body();
    } finally {
      this.presentingDialog = false;
    }
  }

  private async offerPendingIfActive(): Promise<void> {
    const release = this.pending;
    const running = this.options.running();
    if (
      this.presentingDialog ||
      release === undefined ||
      !this.options.isActive() ||
      this.options.isBusy() ||
      running === undefined
    ) {
      return;
    }
    // Taken before the dialog, so no other window offers it as well.
    this.writePending(undefined);
    // Asked again of the storage every window shares: the version may have been
    // skipped, or this build replaced by it, while the offer waited.
    if (!shouldOfferRelease(release, running, this.skippedVersion)) return;
    await this.showing(() => this.options.present(release, running));
  }

  /** The release found and not offered yet, as every window reads it. */
  private readPending(): Release | undefined {
    const text = this.read(PENDING_RELEASE_KEY);
    if (text === undefined) return undefined;
    try {
      const kept = JSON.parse(text) as {
        version?: unknown;
        page?: unknown;
        assets?: unknown;
        body?: unknown;
      };
      const version = typeof kept.version === "string" ? parseAppVersion(kept.version) : undefined;
      if (version === undefined || typeof kept.page !== "string" || !Array.isArray(kept.assets)) {
        return undefined;
      }
      const assets = kept.assets.filter(
        (one): one is { name: string; url: string } =>
          typeof one?.name === "string" && typeof one?.url === "string"
      );
      return {
        version,
        page: kept.page,
        assets,
        ...(typeof kept.body === "string" ? { body: kept.body } : {}),
      };
    } catch {
      return undefined;
    }
  }

  private writePending(release: Release | undefined): void {
    this.write(
      PENDING_RELEASE_KEY,
      release === undefined
        ? undefined
        : JSON.stringify({
            version: release.version.text,
            page: release.page,
            assets: release.assets.map(({ name, url }) => ({ name, url })),
            body: release.body,
          })
    );
  }

  /** Only an answer starts the day, and it clears a failure. */
  private recordAnswer(): void {
    this.write(LAST_CHECK_KEY, String(this.now()));
    this.write(CHECK_FAILED_KEY, undefined);
  }

  private recordFailure(): void {
    this.write(CHECK_FAILED_KEY, String(this.now()));
  }

  private readTime(key: string): number | undefined {
    const text = this.read(key);
    const time = text === undefined ? Number.NaN : Number(text);
    return Number.isFinite(time) ? time : undefined;
  }

  private read(key: string): string | undefined {
    const unkept = this.unkept.get(key);
    if (unkept !== undefined) return unkept;
    try {
      return this.options.storage()?.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private write(key: string, value: string | undefined): void {
    this.unkept.delete(key);
    try {
      const storage = this.options.storage();
      if (value === undefined) storage?.removeItem(key);
      else if (storage === undefined) this.unkept.set(key, value);
      else storage.setItem(key, value);
    } catch {
      // Refused: kept for as long as the page is open, and asked again on the next launch.
      if (value !== undefined) this.unkept.set(key, value);
    }
  }
}

/**
 * How long a source has to answer: past the shell's own limit (`latestRelease` in
 * `desktop/update.cjs`), so that one's reason is heard first.
 */
export const ANSWER_LIMIT_MS = 40_000;

/** `answer`, or a failure once `ANSWER_LIMIT_MS` has passed without it. */
function answeredInTime<T>(answer: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error("no answer in time")), ANSWER_LIMIT_MS);
    answer.then(resolve, reject).finally(() => clearTimeout(late));
  });
}

/**
 * What to tell a person whose check failed, for the reason it failed: a network
 * that is down is theirs to look at, a limit that is spent only has to wait, and
 * an answer that is an error is GitHub's own trouble.
 *
 * @web-only Sparkle's own error windows upstream
 */
export function checkFailure(error: unknown, now: number = Date.now()): string {
  if (error instanceof ReleaseCheckError) {
    if (error.kind === "rateLimit") {
      const minutes =
        error.retryAt === undefined
          ? undefined
          : Math.max(1, Math.ceil((error.retryAt - now) / 60_000));
      return minutes === undefined
        ? L("GitHub is limiting requests from this network for now. Try again in about an hour.")
        : L(
            "GitHub is limiting requests from this network for now. Try again in %1$@ minutes.",
            String(minutes)
          );
    }
    if (error.kind === "status") {
      return L("github.com answered %1$@. Try again in a few minutes.", String(error.status ?? ""));
    }
  }
  return L("github.com could not be reached. Check the internet connection and try again.");
}
