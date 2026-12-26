import { L } from "@/core/localization/localization";

/**
 * The steps a restore goes through, in order.
 *
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.Step
 */
export const RESTORE_STEPS = ["files", "changes", "parts", "windows"] as const;

/** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.Step */
export type RestoreStep = (typeof RESTORE_STEPS)[number];

/** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.Step.title */
export function restoreStepTitle(step: RestoreStep): string {
  switch (step) {
    case "files":
      return L("Opening the files");
    case "changes":
      return L("Reading back the unsaved changes");
    case "parts":
      return L("Opening the parts, the panels and the code");
    case "windows":
      return L("Arranging the windows");
  }
}

/** "3 of 7", for a step counted in things rather than in bytes; nothing for one thing or none. */
export function restoreCount(done: number, total: number): string | undefined {
  return total > 1 ? L("%1$@ of %2$@", String(done), String(total)) : undefined;
}

/**
 * How a restore stands, as a page tells the shell and the shell tells the window over the app:
 * no words, which the window says in the app's language.
 *
 * @web-only the restore runs in every tab's page, and the window over the app is the shell's
 */
export interface RestoreStanding {
  readonly step: RestoreStep;
  /** How many things of the step are done, of `total`; a step of 0 is measured by `fraction`. */
  readonly done: number;
  readonly total: number;
  /** How much of the step is done, 0 to 1. */
  readonly fraction: number;
  /** The document being worked on. */
  readonly item: string;
  readonly finished: boolean;
  /** For the changes, measured in bytes: how many there are to read, to weigh tabs by. */
  readonly bytes?: number | undefined;
}

/**
 * How far a restore has got: the steps it goes through, how many of each are done, and what it is
 * working on now. What the window over the app shows; the restore reports here whether a window
 * is up or not.
 *
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress
 */
export class RestoreProgress {
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.step */
  private stepNow: RestoreStep = "files";
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.fraction */
  private fractionNow = 0;
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.count */
  private countNow: string | undefined;
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.item */
  private itemNow = "";
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.isFinished */
  private finishedNow = false;
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.onChange */
  onChange: (() => void) | undefined;
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.done */
  private doneNow = 0;
  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.total */
  private totalNow = 0;
  /** The bytes the changes step reads, told with it. @web-only see `RestoreStanding.bytes` */
  private bytesNow: number | undefined;

  get step(): RestoreStep {
    return this.stepNow;
  }

  get fraction(): number {
    return this.fractionNow;
  }

  get count(): string | undefined {
    return this.countNow;
  }

  get item(): string {
    return this.itemNow;
  }

  get isFinished(): boolean {
    return this.finishedNow;
  }

  /**
   * The next step, of `total` things; 0 when it is measured by `fraction`.
   *
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.begin
   */
  begin(step: RestoreStep, total = 0, bytes?: number): void {
    this.stepNow = step;
    this.totalNow = total;
    this.doneNow = 0;
    this.fractionNow = 0;
    this.itemNow = "";
    this.bytesNow = bytes;
    this.countNow = restoreCount(0, total);
    this.onChange?.();
  }

  /**
   * `name` is being worked on.
   *
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.working
   */
  working(name: string): void {
    if (name === this.itemNow) return;
    this.itemNow = name;
    this.onChange?.();
  }

  /**
   * One more thing of the step is done.
   *
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.advance
   */
  advance(): void {
    if (this.doneNow >= this.totalNow) return;
    this.doneNow += 1;
    this.fractionNow = this.doneNow / this.totalNow;
    if (this.totalNow > 1) this.countNow = restoreCount(this.doneNow, this.totalNow);
    this.onChange?.();
  }

  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.report */
  report(fraction: number): void {
    this.fractionNow = Math.min(Math.max(fraction, 0), 1);
    this.onChange?.();
  }

  /** @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress.finish */
  finish(): void {
    this.finishedNow = true;
    this.onChange?.();
  }

  /** How it stands, for the shell. @web-only see `RestoreStanding` */
  standing(): RestoreStanding {
    return {
      step: this.stepNow,
      done: this.doneNow,
      total: this.totalNow,
      fraction: this.fractionNow,
      item: this.itemNow,
      finished: this.finishedNow,
      ...(this.bytesNow === undefined ? {} : { bytes: this.bytesNow }),
    };
  }
}

/**
 * What the work reports through: the document it reads, and how many more bytes of it. Reaches
 * the progress about once a percent, and only while the changes are its step.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRestorer.swift#WorkspaceRestorer.reporter
 * @upstream ByteRipperApp/Workspace/WorkspaceRestorer.swift#ByteCounter
 * @upstream-differs counted here, where upstream hands the rate to a `BackgroundOperation`
 */
export function restoreReporter(
  progress: RestoreProgress,
  total: number
): (name: string, count: number) => void {
  let read = 0;
  let told = -1;
  return (name, count) => {
    if (progress.step !== "changes") return;
    progress.working(name);
    read += count;
    const fraction = read / Math.max(total, 1);
    if (fraction - told < 0.01 && fraction < 1) return;
    told = fraction;
    progress.report(fraction);
  };
}
