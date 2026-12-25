import { recordJump } from "@/state/navigationStore";
import type { PaneId } from "@/state/paneId";
import { paneState } from "@/state/workspaceStore";

/**
 * The block Select Block… was given, set in the pane the form was opened for: the jump recorded,
 * the bytes selected and the block's start shown mid-pane — in that pane, not in the active one,
 * nor in the dump behind a panel.
 *
 * The block is shown by scrolling to its start, not by moving the caret there: a caret move would
 * collapse the selection just made.
 *
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.selectBlock
 * @upstream ByteRipperApp/Hex/HexView.swift#HexView.revealOffsetCentered
 */
export function selectBlockIn(
  pane: PaneId,
  start: number,
  end: number,
  reveal: (pane: PaneId, offset: number, moveCaret: false) => void
): Promise<void> | undefined {
  const slot = paneState(pane);
  if (slot === undefined) return undefined;
  recordJump(pane);
  const selected = slot.typing.setSelection(start, end);
  reveal(pane, start, false);
  return selected;
}
