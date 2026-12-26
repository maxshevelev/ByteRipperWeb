import type { JoinPosition } from "@/core/document/binaryDocument";
import { L } from "@/core/localization/localization";
import type { OpenedFile } from "@/platform/files/openedFile";
import {
  askConfirm,
  type ConfirmQuestion,
  joiningItself,
  joiningWithUnsavedChanges,
} from "@/state/confirmStore";
import type { PaneId } from "@/state/paneId";
import { holdsFile } from "@/state/workspace/openOnce";
import { isDetached, paneState } from "@/state/workspaceStore";

/**
 * What a join is fed from: a file — picked, or dropped on a band — a pane of this window, or a
 * pane carried in from another window or tab, which can never be the pane it joins into.
 */
export type JoinDonor =
  | { readonly kind: "file"; readonly file: OpenedFile }
  | { readonly kind: "pane"; readonly pane: PaneId }
  | { readonly kind: "carried" };

/**
 * The questions a join asks before it is made, one at a time, and whether both were answered with
 * the join's verb. First whether it was meant at all — a file joined into the pane that already
 * holds it, a pane into itself, doubles the content, which on a bench is far more often a slip
 * than a wish — then what it does to edits not yet saved. A pane no file holds — untitled, a part,
 * an image a join made — is not asked about its edits: there is no saved state to diverge from.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.confirmSelfJoin
 */
export async function askBeforeJoin(
  pane: PaneId,
  position: JoinPosition,
  donor: JoinDonor,
  ask: (question: ConfirmQuestion) => Promise<boolean> = askConfirm
): Promise<boolean> {
  const slot = paneState(pane);
  if (slot === undefined) return false;
  const verb = position === "start" ? L("Insert") : L("Append");
  const itself =
    donor.kind === "pane"
      ? donor.pane === pane
        ? slot.name
        : undefined
      : donor.kind === "file" && (await holdsFile(slot, donor.file))
        ? donor.file.name
        : undefined;
  // A question waits for its answer while the rest of the app goes on: a file opened into the
  // pane meanwhile, or into the pane the bytes come from, is not the document the question was
  // about, and an answer given about one is no leave to join into the other.
  // @upstream-differs upstream's question is a sheet that holds its window until answered
  const document = slot.document;
  const donorDocument = donor.kind === "pane" ? paneState(donor.pane)?.document : undefined;
  const unchanged = () =>
    paneState(pane)?.document === document &&
    (donor.kind !== "pane" || paneState(donor.pane)?.document === donorDocument);
  const answered = async (question: ConfirmQuestion) => (await ask(question)) && unchanged();
  if (itself !== undefined && !(await answered(joiningItself(itself, verb)))) return false;
  if (slot.document.isDirty && !isDetached(pane)) {
    return answered(joiningWithUnsavedChanges(slot.name, verb));
  }
  return true;
}
