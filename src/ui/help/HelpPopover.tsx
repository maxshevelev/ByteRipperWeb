/**
 * What every help popover does around its words: shows itself off the button
 * the reader pressed, closes when the reader is done with it, and lets go of
 * everything it held once it has closed.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController
 * @upstream-differs upstream's is an `NSPopover` off a view; here it is a
 * popover in the browser's top layer, placed under the button that opened it —
 * a browser has no popover with an arrow. Following the size needs nothing
 * here: the words are set by the stylesheet, which lays an open popover out
 * again by itself
 */

import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";

/** What the window outside a popover is kept from while it is open: every press, every scroll. */
const HELD_OUTSIDE = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "auxclick",
  "dblclick",
  "contextmenu",
  "wheel",
  "touchstart",
  "touchmove",
] as const;

/** What follows a press that closed a popover, and is the press's still: kept from the window. */
const AFTER_THE_PRESS = ["click", "auxclick", "contextmenu"] as const;

/**
 * Holds the window while the popover is open, as a modal popover does: outside it nothing
 * scrolls and nothing is pressed — the table it was opened from stays where the reader was
 * reading — and the one thing a press outside does is close it. That press is the popover's
 * whole: what would follow it — the click, the menu — reaches nothing behind it either.
 *
 * Listening starts on the next turn of the event loop: the press that opened it is still on its
 * way up, and would otherwise close it again at once. Returns what lets go of the listeners,
 * which the popover calls when it closes: left listening, every popover a reader had opened
 * would still be holding the window after it had gone.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController.popoverDidClose
 * @upstream-differs upstream's popover is transient, and a press outside it goes on to what it
 * was on; here the popover is modal by the owner's decision (2026-11-08): outside it, only the
 * press that closes it is answered
 */
export function holdHelpPopover(
  events: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  isInside: (target: EventTarget | null) => boolean,
  onClose: () => void
): () => void {
  const options = { capture: true, passive: false } as const;
  const hold = (event: Event) => {
    if (isInside(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "pointerdown") {
      swallowWhatFollows(events);
      onClose();
    }
  };
  const timer = setTimeout(() => {
    for (const type of HELD_OUTSIDE) events.addEventListener(type, hold, options);
  }, 0);
  return () => {
    clearTimeout(timer);
    for (const type of HELD_OUTSIDE) events.removeEventListener(type, hold, options);
  };
}

/**
 * Keeps the click, or the menu, that ends a press which closed a popover from what is behind
 * it: the popover has gone by the time it comes, and nothing is left holding the window.
 */
function swallowWhatFollows(
  events: Pick<EventTarget, "addEventListener" | "removeEventListener">
): void {
  const options = { capture: true } as const;
  const done = () => {
    clearTimeout(timer);
    for (const type of AFTER_THE_PRESS) events.removeEventListener(type, swallow, options);
    events.removeEventListener("pointerdown", done, options);
  };
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    done();
  };
  for (const type of AFTER_THE_PRESS) events.addEventListener(type, swallow, options);
  // The next press is a press of its own; a press that never ends in a click lets go too.
  events.addEventListener("pointerdown", done, options);
  const timer = setTimeout(done, 1000);
}

export function HelpPopover({
  anchor,
  label,
  onClose,
  children,
}: {
  /** The button it hangs from, so it opens where the reader clicked. */
  readonly anchor: HTMLElement | null;
  /** What the popover is about, for a reader who cannot see it. */
  readonly label: string;
  /**
   * Closes the popover: the owner stops rendering it.
   *
   * @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController.close
   */
  readonly onClose: () => void;
  /**
   * The popover's words, a `HelpPopoverLayout`.
   *
   * @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController.makeContent
   */
  readonly children: ReactNode;
}) {
  const popover = useRef<HTMLDivElement>(null);
  useKeyboardWatch();
  const opener = useRef(anchor);
  opener.current = anchor;

  // Closed — by Escape, by ✕, by a press outside — it hands the focus back to the button that
  // opened it, as a popover does, rather than to the page: the reader's keyboard goes on from
  // where it was. Only the focus it held, or that its going dropped: focus the reader has
  // since put elsewhere stays there.
  //
  // @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController.popoverDidClose
  useLayoutEffect(() => {
    const element = popover.current;
    return () => {
      // Once it has gone from the page: an effect taken down and set up again around a
      // popover that stays (React's development check does) leaves the focus where it is.
      queueMicrotask(() => {
        if (element?.isConnected === true) return;
        const button = opener.current;
        const focused = document.activeElement;
        const dropped = focused === null || focused === document.body;
        // Ringed only when the keyboard closed it: a popover put away with the mouse leaves the
        // button looking as it did before it was pressed.
        if (dropped && button?.isConnected === true) {
          button.focus({ preventScroll: true, focusVisible: keyboardLast } as FocusOptions);
        }
      });
    };
  }, []);

  // Shown in the browser's top layer, as an NSPopover is a window of its own over everything:
  // nothing it opens inside — a panel's scroller, the microcode form, which is modal — cuts it
  // off at its own edges. Modeless: the reader keeps what is behind it.
  //
  // @upstream Packages/HelpUI/Sources/HelpUI/HelpPopoverController.swift#HelpPopoverController.present
  useLayoutEffect(() => {
    const element = popover.current;
    if (element === null) return;
    if (typeof element.showPopover === "function" && !element.matches(":popover-open")) {
      element.showPopover();
      // The reader asked for the word they were on and wants to read it from the top: the
      // focus lands on the popover itself, and the words start at theirs.
      element.focus({ preventScroll: true });
      element.querySelector(".help-popover-body")?.scrollTo(0, 0);
    }
    const follow = () => {
      if (anchor !== null) place(element, anchor);
    };
    follow();
    // It stands in the window's coordinates, so it follows its button when what holds the
    // button scrolls or the window changes size.
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    const release = holdHelpPopover(
      document,
      // The button it hangs from is outside it: a press on it closes it, as any other does.
      (target) => target instanceof Node && element.contains(target),
      onClose
    );
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      release();
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={popover}
      role="dialog"
      popover="manual"
      className="help-popover"
      // A modal popover's keys are its own: none reaches the table behind it, and Escape —
      // which the panel behind would fold itself on — closes it.
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
      tabIndex={-1}
      aria-label={label}
    >
      {children}
    </div>
  );
}

/** The gap kept between the popover and the window's edges. */
const EDGE = 8;

/**
 * Under the button that opened it — or over it, where the window has more room above the
 * button than under it and the words do not fit under — and pulled back inside the window
 * when the button is near its right edge: a popover half off the window is one whose
 * sentence cannot be read. The room it is given is the room on its side of the button, which
 * the stylesheet takes into the cap beside its own 80%.
 */
function place(element: HTMLElement, anchor: HTMLElement): void {
  const at = anchor.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const below = height - at.bottom - 4 - EDGE;
  const above = at.top - 4 - EDGE;
  // As tall as its words ask, held only by the stylesheet's own cap: the height it wants.
  element.style.removeProperty("--help-popover-room");
  const wanted = element.offsetHeight;
  const up = wanted > below && above > below;
  element.style.setProperty("--help-popover-room", `${Math.max(0, up ? above : below)}px`);
  const tall = element.offsetHeight;
  element.style.top = `${up ? at.top - 4 - tall : at.bottom + 4}px`;
  // The width comes from the box itself, not from a number in here that a change to the
  // stylesheet would forget.
  element.style.left = `${Math.max(EDGE, Math.min(at.left, width - element.offsetWidth - EDGE))}px`;
}

/** Whether the last thing the reader did was a key rather than a press of the pointer. */
let keyboardLast = false;
let watching = false;

/**
 * Starts telling keys from presses, once for the page: what decides whether the button a
 * popover hands the focus back to is ringed.
 *
 * @web-only AppKit rings a control only under full keyboard access; a page's script focus
 * is ringed by the browser's own guess, which counts the popover's own focus as a key's
 */
function useKeyboardWatch(): void {
  useEffect(() => {
    if (watching) return;
    watching = true;
    window.addEventListener("keydown", () => (keyboardLast = true), true);
    window.addEventListener("pointerdown", () => (keyboardLast = false), true);
  }, []);
}
