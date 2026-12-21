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
