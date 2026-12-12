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
   * Where the version offered last, and when the last check answered or
   * failed, are kept; `undefined` keeps nothing. Shared by every window and
   * tab of the app, so one offer and one daily request serve them all. Asked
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
  /** Shows the offer; settles when it is answered. */
  readonly present: (release: Release, running: AppVersion) => void | Promise<void>;
  /** Tells the answer of a check someone asked for: a title and a sentence. */
  readonly inform: (title: string, text: string, outcome?: "problem") => void | Promise<void>;
}

/**
 * The storage key holding the last version offered.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.offeredVersionKey
 */
export const OFFERED_VERSION_KEY = "UpdateOfferedVersion";

/**
 * The storage keys holding when a check last answered, and when one last
 * failed — milliseconds since the epoch.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.lastCheck
 * @upstream-differs kept in storage rather than in the one running app: every
 * window, tab and reload is a checker of its own, and they share one day
 */
export const LAST_CHECK_KEY = "UpdateLastCheck";
export const CHECK_FAILED_KEY = "UpdateCheckFailedAt";

/**
 * The storage key holding a release a check found and has not offered yet: whichever window
 * comes forward first offers it.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.pending
 * @upstream-differs kept where every window reads it: upstream's one app comes forward as one,
 * and here the window that checked from behind may not be the one brought forward
 */
export const PENDING_RELEASE_KEY = "UpdatePendingRelease";

/**
 * Asks github.com whether a newer version is published and offers it, once per
 * version (`shouldOfferRelease`) — and answers **Check for Update…**, which
 * asks now and answers every way.
 *
 * The offer is the update dialog with the version, the opening paragraph of its
 * release notes — the same paragraph the landing screen shows — and the way to
 * it: the desktop build installs it, anything else opens its page.
 *
 * A scheduled check that fails says nothing, as the landing screen's does:
 * offline is the normal state of a bench.
 *
 * What the page supplies — whether it is in front, whether a dialog is up, how
 * a dialog is shown, where the offered version is kept — is handed in, so the
 * rules can be tested without a page (`updateStore.ts` hands in the real ones).
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.init
 * @upstream-differs a dialog here does not block: `present` and `inform` answer
 * a promise that settles when the dialog is gone, where upstream's `runModal`
 * returns then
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
  private pendingRelease: Release | undefined;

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
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.presenting
   */
  get presenting(): boolean {
    return this.presentingDialog;
  }

  /**
   * A release found while the app was behind another window or busy with a
   * dialog, offered when it comes forward or on the next tick.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.pending
   */
  get pending(): Release | undefined {
    return this.pendingRelease;
  }

  /** @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.offeredVersion */
  get offeredVersion(): AppVersion | undefined {
    const text = this.read(OFFERED_VERSION_KEY);
    return text === undefined ? undefined : parseAppVersion(text);
  }

  /** @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.appBecameActive */
  appBecameActive(): void {
    void this.offerPendingIfActive();
    this.checkIfDue();
  }

  /**
   * An offer that waited, and a check when the last answer is a day old — in front or not: a
   * window left running for days is still asked, and what it finds waits for the focus.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.checkIfDue
   */
  checkIfDue(): void {
    void this.offerPendingIfActive();
    if (!isUpdateCheckDue(this.lastCheck, this.now(), this.lastFailure)) return;
    void this.check();
  }

  /**
   * Asks the source and offers what it answers, if that is to be offered.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.check
   */
  async check(): Promise<void> {
    if (this.checking || this.askedByHand) return;
    this.checking = true;
    try {
      // Only an answer starts the day: a check that could not be made — a
      // bench offline at launch — is tried again on the next tick.
      let answer: Release | undefined;
      try {
        answer = await this.latestAnswer();
      } catch {
        this.recordFailure();
        return;
      }
      this.recordAnswer();
      // Check for Update… was chosen while this one waited: it has the same
      // answer and shows it.
      if (this.askedByHand) return;
      if (
        answer === undefined ||
        !shouldOfferRelease(answer, this.options.running(), this.offeredVersion)
      ) {
        return;
      }
      this.pendingRelease = answer;
      this.writePending(answer);
      await this.offerPendingIfActive();
    } finally {
      this.checking = false;
    }
  }

  /**
   * Check for Update…: asked now, whatever the day, and answered either way —
   * a newer version is offered even if it was offered before, since this time
   * someone asked.
   *
   * With one of these dialogs already on screen, or the same question already
   * asked by hand, it does nothing: the answer is on its way or in front of the
   * reader.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.checkNow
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
      this.pendingRelease = undefined;
      this.writePending(undefined);
      this.recordOffered(release);
      await this.showing(() => this.options.present(release, running));
    } finally {
      this.askedByHand = false;
    }
  }

  /**
   * The newest release, asked once for any number of callers waiting at the
   * same time — asked again rather than answered by what is held, since the
   * point of the daily question is today's answer.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.latestAnswer
   */
  private latestAnswer(): Promise<Release | undefined> {
    if (this.answer !== undefined) return this.answer;
    const task = this.options.source().latestRelease({ refresh: true });
    this.answer = task;
    const done = () => {
      if (this.answer === task) this.answer = undefined;
    };
    task.then(done, done);
    return task;
  }

  /**
   * Shows one dialog, and marks that one is on screen while it is.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.showing
   */
  private async showing(body: () => void | Promise<void>): Promise<void> {
    this.presentingDialog = true;
    try {
      await body();
    } finally {
      this.presentingDialog = false;
    }
  }

  /**
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.offerPendingIfActive
   * @upstream-differs asks the shared storage again before it offers: upstream's
   * one app has one checker, and here every window and tab has its own
   */
  private async offerPendingIfActive(): Promise<void> {
    const release = this.pendingRelease ?? this.readPending();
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
    this.pendingRelease = undefined;
    this.writePending(undefined);
    // Asked again of the storage every window shares: another window may have
    // offered it while this one waited behind it.
    if (!shouldOfferRelease(release, running, this.offeredVersion)) return;
    // Recorded before the dialog: the answer does not matter, the version has
    // been offered.
    this.recordOffered(release);
    await this.showing(() => this.options.present(release, running));
  }

  private recordOffered(release: Release): void {
    this.write(OFFERED_VERSION_KEY, release.version.text);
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
    try {
      return this.options.storage()?.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private write(key: string, value: string | undefined): void {
    try {
      const storage = this.options.storage();
      if (value !== undefined) storage?.setItem(key, value);
      else storage?.removeItem(key);
    } catch {
      // A browser that keeps nothing asks and offers again on the next launch.
    }
  }
}

/**
 * What to tell a person whose check failed, for the reason it failed: a network
 * that is down is theirs to look at, a limit that is spent only has to wait, and
 * an answer that is an error is GitHub's own trouble.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.failure
 * @upstream-differs says how many minutes the limit has left when GitHub said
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
