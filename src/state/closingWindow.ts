import {
  type ClosingHost,
  type ClosingPanel,
  closeHoldingSomething,
  windowClosingHost,
} from "@/state/closingPanels";
import { askConfirm, closingUnsaved } from "@/state/confirmStore";
import { isSlot } from "@/state/paneId";
import { type UnsavedPane, unsavedPanes, unsavedPanesLostToLeaving } from "@/state/unsavedWork";
import { workspaceHolds } from "@/state/workspace/workspaceRecorder";

/**
 * What a window asks before it goes: closed on its own, with the app, or with its project — the
 * same questions, over less where the workspace keeps the rest.
 */

/** The walk going on, whether it leaves out what the workspace holds, and what stops it. */
let walking:
  | {
      readonly keeping: boolean;
      readonly agreed: Promise<boolean>;
      readonly stop: AbortController;
    }
  | undefined;

/**
 * Everything this window has to ask before it can go — the panels holding something a close would
 * lose, innermost first, each asked what closing it asks (a part with bytes its parent has not got
 * back offered Update in Parent), then its files. Answers whether every one may go; a question
 * cancelled stops there, with what is still open left open. With `keeping`, what the workspace
 * holds as it is now is not asked about: a quit brings it back (`Design/WORKSPACE.md`).
 *
 * Asked again while its questions are up — Exit under a tab's ✕ — it is that walk; one that left
 * out what the workspace holds is followed by the rest, where the rest is asked for, and one that
 * was stopped, by a walk of its own.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmClose
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.confirmClose
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.mayClose
 */
export async function confirmClose(
  keeping = false,
  hostFor: (withdrawn: AbortSignal) => ClosingHost = windowClosingHost
): Promise<boolean> {
  const before = walking;
  if (before !== undefined) {
    const agreed = await before.agreed;
    if (before.stop.signal.aborted) return confirmClose(keeping, hostFor);
    if (!agreed) return false;
    return before.keeping && !keeping ? confirmClose(keeping, hostFor) : true;
  }
  const stop = new AbortController();
  const agreed = walk(keeping, hostFor(stop.signal), stop.signal);
  walking = { keeping, agreed, stop };
  try {
    return await agreed;
  } finally {
    walking = undefined;
  }
}

/**
 * Nobody waits for the walk's answer any more — the command it was asked for was cancelled by a
 * quit, or the shell has asked in the page's stead: its question comes off the screen, and it asks
 * about and closes nothing further.
 *
 * @web-only the shell's commands run in another process, which may give up on a page's answer
 */
export function stopConfirmingClose(): void {
  walking?.stop.abort();
}

async function walk(keeping: boolean, host: ClosingHost, stopped: AbortSignal): Promise<boolean> {
  const kept = (panel: ClosingPanel) => keeping && workspaceHolds(panel.document);
  if (!(await closeHoldingSomething(host, kept, stopped))) return false;
  const agreed = await confirmClosingFiles(
    keeping ? unsavedPanesLostToLeaving : unsavedPanes,
    stopped
  );
  return agreed && !stopped.aborted;
}

/**
 * The window's files with unsaved changes, each asked about.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmClosingFiles
 * @upstream-differs one question a file, and no Save among the answers (`closingUnsaved`), where
 *   upstream asks one Save, Don't Save or Cancel naming them all
 */
async function confirmClosingFiles(
  unsaved: () => readonly UnsavedPane[],
  stopped: AbortSignal
): Promise<boolean> {
  for (const one of unsaved()) {
    if (!isSlot(one.pane)) continue;
    if (!(await askConfirm(closingUnsaved(one.name), stopped))) return false;
  }
  return true;
}
