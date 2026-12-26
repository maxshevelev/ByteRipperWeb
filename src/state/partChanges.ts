import { editStore } from "@/state/editStore";
import type { PartId } from "@/state/paneId";
import { createStore } from "@/state/store";
import { SETTLE_DELAY } from "@/state/useSettledEdits";
import { type PaneState, workspaceStore } from "@/state/workspaceStore";

/**
 * Which parts of the window hold something a close would lose — bytes their parent has not got
 * back, or, for a part with no parent, its own unsaved edits — kept known, so that a question that
 * has to be answered at once (the browser's before the tab goes, the dot on a pill) reads it rather
 * than asking the session host.
 */

/** What is asked of a panel: its document and, for a part, its link. */
interface Losable<D extends { readonly isDirty: boolean }> {
  readonly document: D;
  readonly origin?: { hasChanges(child: D): Promise<boolean> } | undefined;
}

/**
 * Whether closing `panel` without a word would lose something: bytes its parent has not got back,
 * or an edit to a part with nowhere to put it. Exactly the two cases closing a panel asks about.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.hasSomethingToLose
 */
export async function hasSomethingToLose<D extends { readonly isDirty: boolean }>(
  panel: Losable<D> | undefined
): Promise<boolean> {
  if (panel === undefined) return false;
  if (panel.origin !== undefined) return panel.origin.hasChanges(panel.document);
  return panel.document.isDirty;
}

interface PartChanges {
  /** The parts that held something to lose when last asked. */
  readonly held: ReadonlySet<PartId>;
  /** The content generation each part's document was asked at. */
  readonly askedAt: ReadonlyMap<PartId, number>;
}

export const partChangesStore = createStore<PartChanges>({ held: new Set(), askedAt: new Map() });

/**
 * Whether `part` holds something to lose, as far as is known now. A part edited since it was last
 * asked about counts as holding until the answer comes — a part with a parent whatever its own
 * file says, since saving it to a file of its own puts nothing back: the door asks now, and an
 * answer a keystroke old must not let unsaved work go without a word. A part not asked about yet
 * counts by its own unsaved edits.
 */
export function holdsSomethingToLose(part: PartId, slot: PaneState): boolean {
  const { held, askedAt } = partChangesStore.getSnapshot();
  const asked = askedAt.get(part);
  if (asked === undefined) return held.has(part) || slot.document.isDirty;
  if (slot.document.contentGeneration > asked) {
    return slot.origin !== undefined || slot.document.isDirty;
  }
  return held.has(part);
}

let asking: Promise<void> | undefined;
let askAgain = false;

/** Asks every part of the window again, one run at a time; a run asked for during one follows it. */
export function refreshPartChanges(): Promise<void> {
  if (asking !== undefined) {
    askAgain = true;
    return asking;
  }
  asking = (async () => {
    do {
      askAgain = false;
      const held = new Set<PartId>();
      const askedAt = new Map<PartId, number>();
      for (const [id, slot] of Object.entries(workspaceStore.getSnapshot().parts)) {
        const part = id as PartId;
        askedAt.set(part, slot.document.contentGeneration);
        // A part that cannot be asked counts as holding: the question is the safe side of not
        // knowing, and one part's failure must not leave every other part unanswered.
        try {
          if (await hasSomethingToLose(slot)) held.add(part);
        } catch {
          held.add(part);
        }
      }
      partChangesStore.update(() => ({ held, askedAt }));
    } while (askAgain);
  })().finally(() => {
    asking = undefined;
  });
  return asking;
}

/**
 * Keeps the answer current: asked again once the edits settle — the link reads both sides, and a
 * part is megabytes — and at once when a part opens or closes, or a part's parent changes or
 * closes, wherever it is shown: a part put back has changes again once its parent no longer holds
 * what was put back.
 *
 * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.observeParent
 * @web-only upstream asks these questions on the change notification itself, where the same answer
 * costs a native SHA-256 over bytes already in memory (`useSettledEdits`)
 */
export function watchPartChanges(delay: number = SETTLE_DELAY): () => void {
  let version = editStore.getSnapshot().version;
  let parts = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshPartChanges(), delay);
  };
  // Each part's parent heard, the part's own dock marking its pill: the parent may be in another
  // window, whose edits move nothing here.
  const parents = new Map<PartId, { origin: unknown; stop: () => void }>();
  const followParents = () => {
    const now = workspaceStore.getSnapshot().parts;
    for (const [part, followed] of parents) {
      if (now[part]?.origin !== followed.origin) {
        followed.stop();
        parents.delete(part);
      }
    }
    for (const [id, slot] of Object.entries(now)) {
      const part = id as PartId;
      if (slot.origin === undefined || parents.has(part)) continue;
      const stop = slot.origin.onParentChanged(() => void refreshPartChanges());
      parents.set(part, { origin: slot.origin, stop });
    }
  };
  const stopEdits = editStore.subscribe(() => {
    const now = editStore.getSnapshot().version;
    if (now === version) return;
    version = now;
    settled();
  });
  const stopParts = workspaceStore.subscribe(() => {
    const now = Object.keys(workspaceStore.getSnapshot().parts).join(",");
    followParents();
    if (now === parts) return;
    parts = now;
    void refreshPartChanges();
  });
  parts = Object.keys(workspaceStore.getSnapshot().parts).join(",");
  followParents();
  void refreshPartChanges();
  return () => {
    clearTimeout(timer);
    stopEdits();
    stopParts();
    for (const followed of parents.values()) followed.stop();
    parents.clear();
  };
}
