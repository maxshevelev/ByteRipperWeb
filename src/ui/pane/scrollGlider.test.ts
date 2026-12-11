import { describe, expect, it } from "vitest";
import { APPROACH } from "@/render/hexGrid/scrollGlide";
import { type GlideClock, ScrollGlider } from "@/ui/pane/scrollGlider";
import { type LinkedScroller, ScrollLink } from "@/ui/pane/scrollLink";

/**
 * Ported from `ScrollGlideTests.swift`, the half that drives a pane. Upstream runs a window with
 * real panes and waits on the display link; here the glider is handed a clock that moves only
 * when the test moves it, and panes that are content positions — joined through a real
 * `ScrollLink`, as `HexPane` joins them, so a pane's move is mirrored to the other one.
 */

const ROW_HEIGHT = 20;
const VIEWPORT = 600;
const BYTES_PER_ROW = 16;
const FRAME_MS = 16;

/** Frames and timers that run only when {@link advance} says time has passed. */
function fakeClock() {
  let now = 0;
  let nextHandle = 1;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { due: number; done: () => void }>();
  const counts = { frames: () => frames.size, timers: () => timers.size };
  const clock: GlideClock = {
    now: () => now,
    requestFrame: (step) => {
      const handle = nextHandle++;
      frames.set(handle, step);
      return handle;
    },
    cancelFrame: (handle) => frames.delete(handle),
    setTimer: (done, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { due: now + ms, done });
      return handle;
    },
    clearTimer: (handle) => timers.delete(handle),
  };
  /** Lets `ms` pass, a frame at a time — or with no frames at all, as in a tab not drawn. */
  const advance = (ms: number, drawn = true): void => {
    const until = now + ms;
    while (now < until) {
      now = Math.min(until, now + FRAME_MS);
      for (const [handle, timer] of [...timers]) {
        if (timer.due > now) continue;
        timers.delete(handle);
        timer.done();
      }
      if (!drawn) continue;
      const due = [...frames];
      frames.clear();
      for (const [, step] of due) step();
    }
  };
  return { clock, advance, counts };
}

/**
 * A pane over a file of `size` bytes, joined to `link`. A move of its own is reported, as
 * `HexPane.scrollPaneTo` reports it; a move the link makes is not. The browser rounds an
 * assigned offset to the pixel, and so does this.
 */
function pane(link: ScrollLink, id: string, size: number, clock: GlideClock) {
  const contentHeight = Math.ceil(size / BYTES_PER_ROW) * ROW_HEIGHT;
  const state = { top: 0, viewport: VIEWPORT, onFrameMoves: 0, linkMovesOnFrame: 0 };
  const maxTopOf = () => Math.max(0, contentHeight - state.viewport);
  const place = (top: number) => {
    state.top = Math.round(Math.min(Math.max(top, 0), maxTopOf()));
  };
  let glider: ScrollGlider | undefined;
  const scroller: LinkedScroller = {
    rowHeight: () => ROW_HEIGHT,
    position: () => ({ top: state.top, left: 0 }),
    extent: () => ({ maxTop: maxTopOf(), maxLeft: 0, viewportHeight: state.viewport }),
    moveTo: (position) => {
      place(position.top);
      if (ScrollGlider.isStepping) state.linkMovesOnFrame += 1;
    },
    settledTop: () => glider?.settledTop,
  };
  link.register(id, scroller);
  glider = new ScrollGlider(
    {
      top: () => state.top,
      viewportHeight: () => state.viewport,
      moveTo: (top, onFrame) => {
        if (onFrame) state.onFrameMoves += 1;
        place(top);
        link.report(id);
      },
    },
    clock
  );
  /** The top that centres the row holding `offset`, clamped: `HexPane.centreRow`'s. */
  const centredTop = (offset: number) => {
    const rowMid = Math.floor(offset / BYTES_PER_ROW) * ROW_HEIGHT + ROW_HEIGHT / 2;
    return Math.min(Math.max(0, rowMid - state.viewport / 2), maxTopOf());
  };
  /** The reader's own scroll: the wheel, the thumb. */
  const scrollByHand = (top: number) => {
    place(top);
    link.report(id);
  };
  return { state, glider, centredTop, scrollByHand };
}

const visible = (link: ScrollLink, id: string) => link.visibleRange(id, BYTES_PER_ROW);
const contains = (range: { start: number; end: number } | undefined, offset: number) =>
  range !== undefined && offset >= range.start && offset < range.end;

describe("a pane gliding to a place", () => {
  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testAFarRevealJumpsCloseAndGlidesTheRest
  it("jumps close to a far place and glides the rest", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    expect(a.glider.isGliding).toBe(true);
    const started = a.state.top;
    expect(started, "the way down is not shown").toBeGreaterThan(0);
    advance(600);
    expect(a.glider.isGliding).toBe(false);
    expect(
      Math.abs(a.state.top - started - APPROACH * VIEWPORT),
      "the last stretch was glided, from above"
    ).toBeLessThanOrEqual(1);
    expect(contains(visible(link, "a"), 800_000)).toBe(true);
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testARevealOutsideAGlideStillJumps
  it("jumps when the reveal is not one that glides", () => {
    const { clock } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), false);
    expect(a.glider.isGliding).toBe(false);
    expect(contains(visible(link, "a"), 800_000)).toBe(true);
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testTheReadersScrollStopsAGlide
  it("stops where the reader's own scroll takes it", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(4000), true);
    expect(a.glider.isGliding).toBe(true);
    a.scrollByHand(50);
    advance(600);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top, "the reader's place is kept").toBe(50);
  });

  it("stops when the other pane is scrolled, which the link carries over", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    const b = pane(link, "b", 1 << 20, clock);
    a.glider.scroll(a.centredTop(4000), true);
    advance(FRAME_MS);
    b.scrollByHand(50);
    advance(600);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top).toBe(50);
  });

  /**
   * Next Difference glides only the reader's pane; the other follows. With the second file
   * shorter and the step landing on its end, the reader's pane still ends with the place
   * centred, not at the shorter file's clamped end. (That the other pane is asked for no scroll
   * of its own is `RevealRequest.scrolls`, and `TypingController.moveCaretTo`'s test.)
   */
  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testNextDifferenceCentresTheReadersPaneWhenTheOtherFileIsShorter
  it("centres the reader's pane when the other file is shorter", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const reader = pane(link, "a", 1 << 20, clock);
    const other = pane(link, "b", 600_000, clock);
    reader.glider.scroll(reader.centredTop(600_000), true);
    advance(600);
    expect(reader.glider.isGliding).toBe(false);
    const rowMid = Math.floor(600_000 / BYTES_PER_ROW) * ROW_HEIGHT + ROW_HEIGHT / 2;
    expect(
      Math.abs(reader.state.top + VIEWPORT / 2 - rowMid),
      "the place is centred in the reader's pane"
    ).toBeLessThanOrEqual(ROW_HEIGHT);
    expect(contains(visible(link, "b"), 600_000 - 1), "the other follows to its own end").toBe(
      true
    );
    expect(other.state.top).toBeLessThan(reader.state.top);
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testAPlaceKeptMidGlideIsWhereTheGlideGoes
  it("keeps, mid-glide, the place the glide goes to", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    advance(FRAME_MS * 3);
    expect(a.glider.isGliding).toBe(true);
    const settled = link.settledVisibleRange("a", BYTES_PER_ROW)?.start;
    expect(visible(link, "a")?.start, "a frame on the way").not.toBe(settled);
    advance(600);
    expect(settled, "the history keeps where the view stands, not a frame on the way").toBe(
      visible(link, "a")?.start
    );
  });

  it("ends on its place, on time, in a tab that draws no frames", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    const target = a.centredTop(800_000);
    a.glider.scroll(target, true);
    advance(600, false);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top).toBe(Math.round(target));
  });

  it("turns toward a new place from where it is, and leaves alone one going to the same", () => {
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(8000), true);
    advance(FRAME_MS * 2);
    const midway = a.state.top;
    a.glider.scroll(a.centredTop(8000), true);
    expect(a.state.top, "the same place: nothing restarts").toBe(midway);
    a.glider.scroll(a.centredTop(7000), true);
    expect(a.glider.settledTop).toBe(a.centredTop(7000));
    expect(a.state.top, "turned from where it stood").toBe(midway);
    advance(600);
    expect(a.state.top).toBe(Math.round(a.centredTop(7000)));
  });
  it("lands on its place when the viewport changes under it", () => {
    // A resize mid-glide fits the pane — here a few pixels off where the glide left it — which
    // the next frame would take for the reader's own scroll and stop short. Adopted, the glide
    // goes on to the same row, centred in the viewport as it now is (`HexPane.keepingGlide`).
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    advance(FRAME_MS * 2);
    a.state.viewport = 400;
    a.state.top += 7;
    a.glider.adopt(a.centredTop(800_000));
    advance(600);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top).toBe(Math.round(a.centredTop(800_000)));
    expect(contains(visible(link, "a"), 800_000)).toBe(true);
  });

  it("is let go, not adopted, when someone else moved it before the re-layout", () => {
    // The other pane scrolled through the link, then a resize fits this one: the re-layout reads
    // `isUntouched` first, and a pane taken by someone else is let go where it is — the fit must
    // not make that move look like the glide's own (`HexPane.keepingGlide`).
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    const b = pane(link, "b", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    advance(FRAME_MS * 2);
    expect(a.glider.isUntouched).toBe(true);
    b.scrollByHand(50);
    expect(a.glider.isUntouched).toBe(false);
    const untouched = a.glider.isUntouched;
    a.state.viewport = 400;
    if (untouched) a.glider.adopt(a.centredTop(800_000));
    else a.glider.end();
    advance(600);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top, "the reader's place is kept").toBe(50);
  });

  it("adopts nothing when no glide runs", () => {
    const { clock } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.adopt(5000);
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top).toBe(0);
  });

  it("leaves neither a frame nor a timer behind when the pane goes away", () => {
    const { clock, advance, counts } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    advance(FRAME_MS);
    expect(counts.frames()).toBe(1);
    expect(counts.timers()).toBe(1);
    a.glider.end();
    expect(a.glider.isGliding).toBe(false);
    expect(counts.frames()).toBe(0);
    expect(counts.timers()).toBe(0);
  });

  it("moves on its frames as frames, the other pane with it", () => {
    // Each step is painted on the frame it is made in, by the pane and by the one the link
    // moves; only the jump that starts a far glide is made off a frame.
    const { clock, advance } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    const b = pane(link, "b", 1 << 20, clock);
    a.glider.scroll(a.centredTop(800_000), true);
    expect(a.state.onFrameMoves).toBe(0);
    expect(b.state.linkMovesOnFrame).toBe(0);
    advance(FRAME_MS * 3);
    expect(a.state.onFrameMoves).toBe(3);
    expect(b.state.linkMovesOnFrame).toBe(3);
    expect(ScrollGlider.isStepping).toBe(false);
  });

  it("keeps one frame going when a step's own move turns the glide", () => {
    // A move made by a frame that sets off a new glide — a reveal answering the scroll — must
    // not leave the old glide's frame running beside the new one's.
    const { clock, advance, counts } = fakeClock();
    const link = new ScrollLink();
    const a = pane(link, "a", 1 << 20, clock);
    let turned = false;
    const stop = link.onChange(() => {
      if (turned || !ScrollGlider.isStepping) return;
      turned = true;
      a.glider.scroll(a.centredTop(790_000), true);
    });
    a.glider.scroll(a.centredTop(800_000), true);
    advance(FRAME_MS);
    expect(turned).toBe(true);
    expect(counts.frames()).toBe(1);
    advance(600);
    stop();
    expect(a.glider.isGliding).toBe(false);
    expect(a.state.top).toBe(Math.round(a.centredTop(790_000)));
  });
});
