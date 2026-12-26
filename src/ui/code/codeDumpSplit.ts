/**
 * The split between the code and the module's bytes under it: how tall the bytes stand, a drag on
 * the dump bar moving the divider, and whether the bytes are shown — what the bar's button says.
 * Not kept: every Code panel opens with the bytes at their own height, as upstream's does.
 */

/**
 * The bytes' height under the code, as a panel opens and as the bar's button brings them back.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hexDumpHeight
 */
export const HEX_DUMP_HEIGHT = 220;

/**
 * How long the bytes take to fold away or come back from the bar's button, in milliseconds: the
 * split's own animation.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.setHexDumpVisible
 */
export const HEX_DUMP_FOLD_MS = 200;

/**
 * The height the button asks for: the bytes' own when they are to be shown, none when folded.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.setHexDumpVisible
 */
export function hexDumpHeightFor(visible: boolean): number {
  return visible ? HEX_DUMP_HEIGHT : 0;
}

/**
 * The bytes' height after a drag that began at `start` and has gone `rise` pixels up: the divider
 * follows the pointer, from the bottom — the bytes folded — to the top of the code, which may go
 * down to nothing. A drag on bytes that were hidden pulls them up.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeDumpBar.mouseDragged
 * @upstream-differs `most` is what the code's text leaves, the header and the dump bar staying in
 * sight: upstream's divider takes the split's whole height, and the code pane goes under it with
 * its header and bar
 */
export function hexDumpHeightDragged(start: number, rise: number, most: number): number {
  return Math.min(Math.max(start + rise, 0), Math.max(most, 0));
}

/**
 * Whether the bytes are shown: what the button follows after a drag, the bytes having any height
 * left.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hexDumpVisible
 */
export function isHexDumpVisible(height: number): boolean {
  return height > 0.5;
}

/** What on the bar takes a press of its own: a control, never the drag. */
const CONTROLS = "button, select, input, a, [role='button'], [role='menu']";

/**
 * Whether a press on `target` starts the divider's drag: the bar is a handle of it, less what takes
 * a click of its own — its buttons, the revision's picker. Its words and its progress strip pass
 * the press on to the drag.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeDumpBar.handleRects
 * @upstream Packages/CodeView/Sources/CodeView/CodeListingViews.swift#CodeDumpBar.mouseDown
 */
export function startsHexDumpDrag(target: Element | null, bar: Element): boolean {
  if (target === null || !bar.contains(target)) return false;
  const control = target.closest(CONTROLS);
  return control === null || !bar.contains(control);
}
