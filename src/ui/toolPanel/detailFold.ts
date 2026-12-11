import { type CSSProperties, type RefObject, useLayoutEffect, useRef } from "react";
import type { NodeDetail } from "@/tools/toolDetail";

/**
 * Whether a detail has rows to show rather than its placeholder.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.hasRows
 */
export function detailHasRows(detail: NodeDetail): boolean {
  return detail.fields.length > 0;
}

/** What a panel's split of its table and its details is dressed with. */
export interface DetailSplitProps {
  readonly "data-detail-large": "" | undefined;
  readonly "data-detail-empty": "" | undefined;
  readonly style: CSSProperties;
}

/**
 * The split of a panel's table over its details: the table's `share` of the height above the
 * divider and the details under it — or the table alone, the divider and the details folded
 * away, while the details stand large in their card on the right of the window, or while there
 * is nothing to show in them: no row selected, or a row with nothing to list. They open again
 * at the share they had when rows come, as the share is the panel's and is never touched by a
 * fold.
 *
 * A fold for nothing to show is no fold while the card is out, whose own fold the details are
 * in then, nor while the card is `returning` — flying back into the pane, which must be there for
 * it to land in; the card landed on a row with nothing to show leaves them folded, and their
 * share is the panel's still.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.foldWhileEmpty
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.isFoldedWhileEmpty
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.emptyLayout
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.onRowsChanged
 * @upstream-differs worked out from the details on every render, where upstream's pane is told
 * when its list is emptied or filled and keeps the splitter's policy aside while it is folded:
 * here the share is the panel's state, which a fold never changes
 */
// help: panel.detail-quick-look
export function detailSplitProps(
  share: number,
  large: boolean,
  detail: NodeDetail,
  returning = false
): DetailSplitProps {
  const empty = !large && !returning && !detailHasRows(detail);
  return {
    "data-detail-large": large ? "" : undefined,
    "data-detail-empty": empty ? "" : undefined,
    style: {
      gridTemplateRows:
        large || empty
          ? "minmax(0, 1fr) 0 0"
          : `minmax(0, ${share}fr) 6px minmax(0, ${1 - share}fr)`,
    },
  };
}

/**
 * Hands the keyboard to the table when the details fold away with it inside them: a folded pane
 * is not drawn, and the focus in it would be lost — the arrow keys moving nothing. True when it
 * was handed on.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.attach
 * @upstream-differs upstream's folded pane keeps its views in the window; here it is `display: none`
 */
export function handFocusOnFold(
  split: Element | null,
  active: Element | null,
  focusTable: () => void
): boolean {
  if (split === null || active === null) return false;
  const detail = active.closest(".tool-detail");
  if (detail === null || !split.contains(detail)) return false;
  focusTable();
  return true;
}

/** Whether the split's details are folded away, for nothing to show or for the large card. */
export const isFolded = (split: Element | null): boolean =>
  split !== null &&
  (split.hasAttribute("data-detail-empty") || split.hasAttribute("data-detail-large"));

/**
 * `handFocusOnFold` each time the details of the split under `split` fold — for nothing to show,
 * or for the large card. Read off the split after each render, so a panel that works out its
 * fold after its hooks — where it draws the split — needs nothing more than the ref.
 */
export function useFocusLeavesFold(split: RefObject<Element | null>, focusTable: () => void): void {
  const wasFolded = useRef(false);
  useLayoutEffect(() => {
    const folded = isFolded(split.current);
    if (folded && !wasFolded.current) {
      handFocusOnFold(split.current, document.activeElement, focusTable);
    }
    wasFolded.current = folded;
  });
}
