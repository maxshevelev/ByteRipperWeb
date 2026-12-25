import type { SessionView } from "@/core/session/sessionView";
import { askChoice, askConfirm, closingUnreturnedPart, closingUnsaved } from "@/state/confirmStore";
import { forgetPartMinimap } from "@/state/minimapStore";
import { type PartId, partPane } from "@/state/paneId";
import { hasSomethingToLose, refreshPartChanges } from "@/state/partChanges";
import { type UpdateOutcome, updateInParent } from "@/state/partUpdate";
import { paneClosed } from "@/state/toolController";
import { forgetTransientMessage } from "@/state/transientMessageStore";
import { closePart, workspaceStore } from "@/state/workspaceStore";
import { scrollLink } from "@/ui/pane/scrollLink";

/**
 * What a close asks of the panels of the tab, as the tab goes: each panel holding something a close
 * would lose, innermost first, asked what closing it alone asks of its own bytes.
 */

/** What the walk needs of a panel: its document and, for a part, its link. */
export interface ClosingPanel<D extends { readonly isDirty: boolean } = SessionView> {
  readonly name: string;
  readonly document: D;
  readonly origin?: ClosingOrigin<D> | undefined;
}

/** What the walk asks of a part's link. */
export interface ClosingOrigin<D> {
  readonly partName: string;
  readonly parentName: string;
  /** The parent's document, while it is open. */
  readonly parentView: unknown;
  hasChanges(child: D): Promise<boolean>;
}

/** The answers to a part with bytes its parent has not got back. */
export type UnreturnedAnswer = "update" | "close" | "cancel";

/** The tab the walk runs over, and the questions it asks there. */
export interface ClosingHost<D extends { readonly isDirty: boolean } = SessionView> {
  /** The panels of the tab, in the dock's order. */
  panels(): readonly PartId[];
  panel(id: PartId): ClosingPanel<D> | undefined;
  /** The panel whose document is `parent`, if the tab holds it. */
  holding(parent: unknown): PartId | undefined;
  /** Put “…” back into …? — Update in Parent, Close Anyway or Cancel. */
  askUnreturned(origin: ClosingOrigin<D>): Promise<UnreturnedAnswer>;
  /** The question before a document with nowhere to put its bytes back goes. */
  askUnsaved(name: string): Promise<boolean>;
  /** Update in Parent, finished — written, refused or backed out of. */
  updateInParent(id: PartId): Promise<unknown>;
  close(id: PartId): void;
}

/**
 * Every panel of the tab, parts before the panels they came out of: a part put back into another
 * panel has to find that panel still open, and the panel it lands in is then asked about the bytes
 * it has just been handed.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.innermostFirst
 */
export function innermostFirst<D extends { readonly isDirty: boolean }>(
  host: ClosingHost<D>
): PartId[] {
  const panels = host.panels();
  const depth = (id: PartId, seen = 0): number => {
    const parent = host.panel(id)?.origin?.parentView;
    const above = parent === undefined ? undefined : host.holding(parent);
    if (seen >= panels.length || above === undefined) return seen;
    return depth(above, seen + 1);
  };
  const depths = new Map(panels.map((id) => [id, depth(id)]));
  // Array.prototype.sort is stable: panels as deep as each other keep the dock's order.
  return [...panels].sort((a, b) => (depths.get(b) ?? 0) - (depths.get(a) ?? 0));
}

/**
 * Asks about every panel holding something a close would lose, innermost first, and answers `true`
 * once none is left. A cancelled question stops the run and answers `false`, with everything still
 * open left open.
 *
 * The next panel is picked after each one goes rather than listed up front, because a panel put
 * back into another hands that one bytes it did not have — and the panel that has just been handed
 * them is then asked about them in its turn. Panels with nothing to lose are left where they are:
 * closing them here would throw them away for nothing if the question about the files is then
 * cancelled.
 *
 * Stopped by `stopped` — nobody waits for the answer any more — it asks and closes nothing further,
 * whatever it was waiting for, and answers `false`.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.closeHoldingSomething
 */
export async function closeHoldingSomething<D extends { readonly isDirty: boolean }>(
  host: ClosingHost<D>,
  kept: (panel: ClosingPanel<D>) => boolean = () => false,
  stopped?: AbortSignal | undefined
): Promise<boolean> {
  for (;;) {
    let next: PartId | undefined;
    for (const id of innermostFirst(host)) {
      const panel = host.panel(id);
      if (panel !== undefined && !kept(panel) && (await hasSomethingToLose(panel))) {
        next = id;
        break;
      }
    }
    if (next === undefined) return true;
    if (!(await askAndClose(host, next, stopped))) return false;
  }
}

/**
 * What closing a panel asks of its own bytes, and then the closing; whether the panel really went.
 * A part holding bytes its parent has not got back is offered Update in Parent; a document with
 * nowhere to put its bytes back gets the ordinary question.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.askAndClose
 */
async function askAndClose<D extends { readonly isDirty: boolean }>(
  host: ClosingHost<D>,
  id: PartId,
  stopped: AbortSignal | undefined
): Promise<boolean> {
  const isStopped = () => stopped?.aborted === true;
  const panel = host.panel(id);
  if (panel === undefined) return true;
  const origin = panel.origin;
  if (origin !== undefined && (await origin.hasChanges(panel.document))) {
    const answer = await host.askUnreturned(origin);
    if (answer === "cancel" || isStopped()) return false;
    if (answer === "update") {
      await host.updateInParent(id);
      if (isStopped()) return false;
      return closeIfPutBack(host.panel(id), () => host.close(id));
    }
  }
  if (panel.document.isDirty && origin === undefined && !(await host.askUnsaved(panel.name))) {
    return false;
  }
  if (isStopped()) return false;
  host.close(id);
  return true;
}

/**
 * Closes the panel only if the bytes really did go back. An update can be refused, and it says so
 * in an alert of its own; closing anyway would throw away the bytes the reader has just been told
 * could not be put back. A panel that stays is asked about again, so its pill says it still holds
 * them. Whether the panel went.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.closeIfPutBack
 */
export async function closeIfPutBack<D extends { readonly isDirty: boolean }>(
  panel: Pick<ClosingPanel<D>, "document" | "origin"> | undefined,
  close: () => void
): Promise<boolean> {
  if (panel?.origin !== undefined && (await panel.origin.hasChanges(panel.document))) {
    void refreshPartChanges();
    return false;
  }
  close();
  return true;
}

/**
 * Update in Parent as the walk runs it: once the bytes went back, the walk asks its next question
 * only when the note saying so is answered. A refusal stops the walk, so its alert is left up.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.askAndClose
 * @upstream-differs a page lays its dialogs one over the other, so the next question would hide
 * the note, where upstream's note is a sheet on the window and the question an alert beside it
 */
async function updateThenLetTheNoteBeRead(id: PartId): Promise<UpdateOutcome> {
  const outcome = await updateInParent(id);
  if (outcome.kind === "updated") await alertAnswered();
  return outcome;
}

/** Settles once no alert is up: at once, or when the one up now is answered. */
function alertAnswered(): Promise<void> {
  return new Promise((resolve) => {
    if (workspaceStore.getSnapshot().alert === undefined) {
      resolve();
      return;
    }
    const stop = workspaceStore.subscribe(() => {
      if (workspaceStore.getSnapshot().alert !== undefined) return;
      stop();
      resolve();
    });
  });
}

/**
 * The window's panels as the walk asks them: the dock's, the parts' documents and links, the app's
 * questions, taken off the screen once `withdrawn` says so, and the update and the close the
 * panel's own commands run.
 *
 * @web-only what the walk is handed of a tab, so that it runs over another tab's panels as well
 */
export function windowClosingHost(withdrawn?: AbortSignal | undefined): ClosingHost {
  const parts = () => workspaceStore.getSnapshot().parts;
  return {
    panels: () => workspaceStore.getSnapshot().dock.panels.map(partPane),
    panel: (id) => parts()[id],
    holding: (parent) =>
      (Object.keys(parts()) as PartId[]).find((id) => parts()[id]?.document === parent),
    askUnreturned: async (origin) => {
      const answer = await askChoice(
        closingUnreturnedPart(origin.partName, origin.parentName),
        withdrawn
      );
      return answer === "confirm" ? "update" : answer === "other" ? "close" : "cancel";
    },
    askUnsaved: (name) => askConfirm(closingUnsaved(name), withdrawn),
    updateInParent: updateThenLetTheNoteBeRead,
    // What closing a panel by its cross lets go of in the page's stores, as `closeWithWarning` does.
    close: (id) => {
      paneClosed(id);
      scrollLink.forget(id);
      forgetTransientMessage(id);
      forgetPartMinimap(id);
      closePart(id);
    },
  };
}
