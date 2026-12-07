import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Room made before a row opens, the same in every tree of a tool panel — the UEFI Structure,
 * the ME Analyzer's Full Info and the FIT table: a row whose rows would open below what is seen
 * is held shut while the table scrolls, smoothly, to where they will be, and opens once the
 * table stands still. A scroll made while the rows slid in would show them over a moving table.
 *
 * The rows that slide and fade are `useTreeMotion`'s (treeMotion.ts); this is only the scroll
 * that goes before them.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.shouldExpand
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.opensAfterMakingRoom
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.makeRoom
 */

/**
 * Where the scroller has to stand for a row and the rows it is about to show to be in view —
 * as many as fit, without taking the row itself off the top — or `undefined` when they are in
 * view already.
 *
 * Positions are in the scroller's content: `rowTop` is where the row stands in what scrolls, and
 * the column header, `headerHeight` tall, lies over the top of what is seen.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.roomMove
 */
export function roomTarget(options: {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly headerHeight: number;
  readonly rowTop: number;
  readonly rowHeight: number;
  /** How tall the row's rows will stand once open. */
  readonly childrenHeight: number;
}): number | undefined {
  const { scrollTop, clientHeight, headerHeight, rowTop, rowHeight, childrenHeight } = options;
  const seenTop = scrollTop + headerHeight;
  const seenHeight = clientHeight - headerHeight;
  const bottom = rowTop + rowHeight + childrenHeight;
  let top = seenTop;
  if (bottom > seenTop + seenHeight) top = bottom - seenHeight;
  if (rowTop < top) top = rowTop;
  if (Math.abs(top - seenTop) < 1) return undefined;
  return Math.max(0, scrollTop + (top - seenTop));
}

/** Where `row` stands in what `scroller` scrolls. */
export function rowTopIn(scroller: HTMLElement, row: HTMLElement): number {
  return (
    row.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    scroller.clientTop +
    scroller.scrollTop
  );
}

/**
 * The scroll that goes before an opening, for the tree whose `scroller` is given.
 *
 * `openWithRoom` opens at once when there is nothing to scroll for (`target` undefined), when
 * asked to (`immediately`: an Alt-click opening everything under the row, too many rows to make
 * room for). Otherwise the list grows by `room` — it has to be long enough to scroll to where
 * the rows will be, and a scroll asked for in the same turn as the growth would not find it —
 * and the scroll starts once it has; the row opens when the scroll ends, and the room is given
 * back. The list adds `reserve` to its height. Under reduced motion the scroll jumps rather than
 * glides.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.opensAfterMakingRoom
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolOutlineMotion.swift#ToolOutlineMotion.makeRoom
 * @upstream-differs a second opening asked for during the scroll opens at once beside the first, rather
 * than queuing for a scroll of its own
 */
export function useRoomBeforeOpening(scroller: RefObject<HTMLElement | null>): {
  readonly reserve: number;
  readonly openWithRoom: (options: {
    readonly target: number | undefined;
    readonly room: number;
    readonly open: () => void;
    readonly immediately?: boolean;
  }) => void;
} {
  const [reserve, setReserve] = useState(0);
  const [pending, setPending] = useState<{ readonly target: number; readonly open: () => void }>();
  /**
   * The opening still waiting for its scroll. A second one asked for meanwhile does not drop it:
   * both open at once, with no second scroll.
   */
  const waiting = useRef<(() => void) | undefined>(undefined);
  const flushWaiting = useCallback(() => {
    const open = waiting.current;
    waiting.current = undefined;
    open?.();
  }, []);

  const openWithRoom = useCallback(
    (options: {
      readonly target: number | undefined;
      readonly room: number;
      readonly open: () => void;
      readonly immediately?: boolean;
    }) => {
      const element = scroller.current;
      const { target, open } = options;
      // A second opening while one waits for its scroll: the first opens, and the second opens
      // at once with it — its target was measured before the first one's rows went in above it.
      const interrupted = waiting.current !== undefined;
      flushWaiting();
      if (
        interrupted ||
        options.immediately === true ||
        element === null ||
        target === undefined ||
        Math.abs(target - element.scrollTop) < 1
      ) {
        open();
        return;
      }
      waiting.current = open;
      setReserve(Math.max(0, options.room));
      setPending({ target, open });
    },
    [scroller, flushWaiting]
  );

  useLayoutEffect(() => {
    const element = scroller.current;
    if (pending === undefined || element === null) return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      element.removeEventListener("scrollend", finish);
      clearTimeout(fallback);
      setPending(undefined);
      setReserve(0);
      if (waiting.current === pending.open) flushWaiting();
    };
    element.addEventListener("scrollend", finish);
    // Where no `scrollend` is sent, a smooth scroll's longest run.
    const fallback = window.setTimeout(finish, 700);
    const smooth = !reducedMotion();
    element.scrollTo({ top: pending.target, behavior: smooth ? "smooth" : "auto" });
    if (!smooth) finish();
    return () => {
      element.removeEventListener("scrollend", finish);
      clearTimeout(fallback);
    };
  }, [pending, scroller, flushWaiting]);

  return { reserve, openWithRoom };
}

const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
