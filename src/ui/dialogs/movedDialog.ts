import { type PointerEvent, type RefObject, useCallback, useEffect, useRef } from "react";

/** How far a dialog stands from where it came up. */
export interface Offset {
  readonly x: number;
  readonly y: number;
}

/** A dialog's box in the window, and the window's size. */
export interface Placed {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The offset nearest to `wanted` that leaves the whole dialog in the window. `home` is its box where
 * it came up. One larger than the window keeps its top left corner, where the title is, in it.
 */
export function offsetInWindow(wanted: Offset, home: Placed, window: Size): Offset {
  const within = (at: number, start: number, length: number, room: number) =>
    Math.max(-start, Math.min(at, room - length - start));
  return {
    x: within(wanted.x, home.left, home.width, window.width),
    y: within(wanted.y, home.top, home.height, window.height),
  };
}

const HOME: Offset = { x: 0, y: 0 };

/**
 * Lets a dialog be moved inside the window by its title row, as a window is by its title bar: a
 * question may stand over the very bytes it asks about. It comes up in its own place every time.
 *
 * It is moved by its insets, not by a transform: a transformed box would become the ground its
 * menus are placed on, and they are placed by the window's coordinates.
 *
 * @web-only upstream's are sheets, fixed to their window, and windows, which the system moves
 */
export function useMovedDialog(ref: RefObject<HTMLDialogElement | null>, open: boolean) {
  const offset = useRef<Offset>(HOME);

  const place = useCallback(
    (next: Offset) => {
      const element = ref.current;
      if (element === null) return;
      if (next.x === offset.current.x && next.y === offset.current.y) return;
      offset.current = next;
      const moved = next.x !== 0 || next.y !== 0;
      element.style.inset = moved ? `${next.y}px ${-next.x}px ${-next.y}px ${next.x}px` : "";
      if (moved) element.style.setProperty("--moved-down", `${next.y}px`);
      else element.style.removeProperty("--moved-down");
    },
    [ref]
  );

  /** The dialog's box as it is now, put back to where it came up. */
  const home = useCallback((): Placed | undefined => {
    const box = ref.current?.getBoundingClientRect();
    if (box === undefined) return undefined;
    const { x, y } = offset.current;
    return { left: box.left - x, top: box.top - y, width: box.width, height: box.height };
  }, [ref]);

  // A moved dialog is kept in the window when either of them changes size.
  useEffect(() => {
    const element = ref.current;
    if (!open || element === null) return;
    const keepIn = () => {
      const box = home();
      const { x, y } = offset.current;
      if (box === undefined || (x === 0 && y === 0)) return;
      place(offsetInWindow({ x, y }, box, windowSize()));
    };
    const sizes = new ResizeObserver(keepIn);
    sizes.observe(element);
    window.addEventListener("resize", keepIn);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", keepIn);
      place(HOME);
    };
  }, [ref, open, home, place]);

  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      // The `?` and the cross in the row are pressed, not dragged.
      if (event.button !== 0 || (event.target as Element).closest("button, a") !== null) return;
      const box = home();
      if (box === undefined) return;
      const row = event.currentTarget;
      const from = { x: event.clientX - offset.current.x, y: event.clientY - offset.current.y };
      const move = (to: globalThis.PointerEvent) => {
        if (to.pointerId !== event.pointerId) return;
        place(
          offsetInWindow({ x: to.clientX - from.x, y: to.clientY - from.y }, box, windowSize())
        );
      };
      const end = (last: globalThis.PointerEvent) => {
        if (last.pointerId !== event.pointerId) return;
        row.removeEventListener("pointermove", move);
        row.removeEventListener("lostpointercapture", end);
      };
      row.setPointerCapture(event.pointerId);
      row.addEventListener("pointermove", move);
      row.addEventListener("lostpointercapture", end);
    },
    [home, place]
  );
}

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });
