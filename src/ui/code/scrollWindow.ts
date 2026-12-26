import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** The rows drawn at least on each side of those on screen. */
const LEAST_OVERSCAN = 12;

/**
 * The rows `[first, last)` of `count` to draw: those on screen and a screenful on each side. The
 * browser scrolls before the page draws, so a quick scroll shows rows not asked for yet.
 *
 * @web-only an `NSTableView` and an `NSTextView` draw their own visible part
 */
export function rowsToDraw(
  scrollTop: number,
  height: number,
  row: number,
  count: number
): { readonly first: number; readonly last: number } {
  const spare = Math.max(LEAST_OVERSCAN, Math.ceil(height / row));
  const last = Math.min(count, Math.ceil((scrollTop + height) / row) + spare);
  return { first: Math.max(0, Math.min(last, Math.floor(scrollTop / row) - spare)), last };
}

/**
 * Where a scroller of rows `before` high scrolled to `scrollTop` stands once its rows are `after`
 * high: the row at the top stays at the top, as far into it as it was. The first row stands `inset`
 * below the text's top, which no row height changes.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
 */
export function topRowKept(scrollTop: number, before: number, after: number, inset = 0): number {
  if (scrollTop <= inset) return scrollTop;
  const below = scrollTop - inset;
  const row = Math.floor(below / before);
  const into = (below - row * before) / before;
  return inset + (row + into) * after;
}

/**
 * Keeps the row at the top of a scroller of rows `lineHeight` high at the top when the height
 * changes — the code's size or its line spacing — as the listing's table keeps its `topRow`. The
 * place is the one the scroll last stood at: the view's own may already be cut short by the new
 * height.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
 */
export function useTopRowKept(
  scroller: React.RefObject<HTMLElement | null>,
  scrollTop: number,
  setScrollTop: (top: number) => void,
  lineHeight: number,
  inset = 0
): void {
  const laidOut = useRef(lineHeight);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another row height alone
  useLayoutEffect(() => {
    const before = laidOut.current;
    laidOut.current = lineHeight;
    const element = scroller.current;
    if (element === null || before === lineHeight) return;
    element.scrollTop = topRowKept(scrollTop, before, lineHeight, inset);
    setScrollTop(element.scrollTop);
  }, [lineHeight]);
}

/**
 * Where a scroller of drawn-while-visible rows stands, and how high it is.
 *
 * The scroller may come and go while its component stays — a message or an empty list is shown in
 * its place — so the one measured is looked up after every render, not once on mount.
 *
 * @web-only an `NSScrollView` knows its own visible part
 */
export function useScrollWindow(scroller: React.RefObject<HTMLElement | null>): {
  readonly scrollTop: number;
  readonly height: number;
  /** How wide the scroller's inside is; nothing until it is measured. */
  readonly width: number;
  readonly setScrollTop: (top: number) => void;
  readonly onScroll: (event: React.UIEvent<HTMLElement>) => void;
} {
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [width, setWidth] = useState(0);
  const measured = useRef<{ element: HTMLElement; observer: ResizeObserver } | undefined>(
    undefined
  );
  useLayoutEffect(() => {
    const element = scroller.current;
    if (measured.current?.element === (element ?? undefined)) return;
    measured.current?.observer.disconnect();
    measured.current = undefined;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      setHeight(element.clientHeight);
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    measured.current = { element, observer };
    setHeight(element.clientHeight);
    setWidth(element.clientWidth);
    setScrollTop(element.scrollTop);
  });
  useLayoutEffect(
    () => () => {
      measured.current?.observer.disconnect();
      measured.current = undefined;
    },
    []
  );
  return {
    scrollTop,
    height,
    width,
    setScrollTop,
    // Drawn in the frame of the scroll itself, not in a later one.
    onScroll: (event) => {
      const top = event.currentTarget.scrollTop;
      flushSync(() => setScrollTop(top));
    },
  };
}
