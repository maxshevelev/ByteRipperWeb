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
   * Where the version offered last is kept; `undefined` keeps nothing. Asked
   * when it is needed: a page's storage may be refused at any time.
   */
  readonly storage: () => Pick<Storage, "getItem" | "setItem"> | undefined;
  readonly running: () => AppVersion | undefined;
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
  readonly inform: (title: string, text: string) => void | Promise<void>;
}

/**
 * The storage key holding the last version offered.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.offeredVersionKey
 */
export const OFFERED_VERSION_KEY = "UpdateOfferedVersion";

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

  private lastCheckAt: number | undefined;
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
    return this.lastCheckAt;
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
    let text: string | null | undefined;
    try {
      text = this.options.storage()?.getItem(OFFERED_VERSION_KEY);
    } catch {
      return undefined;
    }
    return text == null ? undefined : parseAppVersion(text);
  }

  /** @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.appBecameActive */
  appBecameActive(): void {
    void this.offerPendingIfActive();
    this.checkIfDue();
  }

  /**
   * An offer that waited, and a check, when the app is in front and the last
   * answer is a day old.
   *
   * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.checkIfDue
   */
  checkIfDue(): void {
    void this.offerPendingIfActive();
    if (!this.options.isActive() || !isUpdateCheckDue(this.lastCheckAt, this.now())) return;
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
        return;
      }
      this.lastCheckAt = this.now();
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
   */
  async checkNow(): Promise<void> {
    const running = this.options.running();
    if (this.presentingDialog || this.askedByHand || running === undefined) return;
    this.askedByHand = true;
    try {
      let answer: Release | undefined;
      try {
        answer = await this.latestAnswer();
      } catch (error) {
        if (this.presentingDialog) return;
        await this.showing(() =>
          this.options.inform(L("Could Not Check for Updates"), checkFailure(error))
        );
        return;
      }
      this.lastCheckAt = this.now();
      if (this.presentingDialog) return;
      if (answer === undefined || !isNewerRelease(answer, running)) {
        await this.showing(() =>
          this.options.inform(
            L("No Update Available"),
            L("%1$@ is the latest version.", `ByteRipper ${running.text}`)
          )
        );
        return;
      }
      const release = answer;
      this.pendingRelease = undefined;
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

  /** @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateChecker.offerPendingIfActive */
  private async offerPendingIfActive(): Promise<void> {
    const release = this.pendingRelease;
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
    // Recorded before the dialog: the answer does not matter, the version has
    // been offered.
    this.recordOffered(release);
    await this.showing(() => this.options.present(release, running));
  }

  private recordOffered(release: Release): void {
    try {
      this.options.storage()?.setItem(OFFERED_VERSION_KEY, release.version.text);
    } catch {
      // A browser that keeps nothing offers again on the next launch.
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
