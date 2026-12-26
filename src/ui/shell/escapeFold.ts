import { foldParts, workspaceStore } from "@/state/workspaceStore";
import { aDialogIsUp } from "@/ui/dialogs/Dialog";

/**
 * Escape folds the panel that is up.
 *
 * Escape means "let me see what is behind this", so it folds the panel into its pill rather than
 * closing it: nothing is lost, and the pill is right there to bring it back.
 *
 * On the bubble phase, and never over an event something else has already answered — a rename
 * field, an open menu, the find bar's own pattern field — nor under a dialog: the key is the
 * dialog's, which the browser closes on it unless the press is taken first. That is upstream's
 * responder chain written out: there the key reaches the window only after the view it was pressed
 * in has declined it, and a sheet over the window takes it before the window does.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.cancelOperation
 */
export function foldOnEscape(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault">,
  dialogUp: () => boolean = aDialogIsUp,
  fold: () => void = foldParts
): void {
  if (event.key !== "Escape" || event.defaultPrevented || dialogUp()) return;
  if (workspaceStore.getSnapshot().dock.expanded === undefined) return;
  event.preventDefault();
  fold();
}
