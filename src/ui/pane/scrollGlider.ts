import {
  glideIsFinished,
  glidePosition,
  planScrollGlide,
  type ScrollGlide,
} from "@/render/hexGrid/scrollGlide";

/**
 * The pane a glide moves: read fresh each time, because the layout and the viewport change
 * under it.
 */
export interface GlidedPane {
  /** The top of the viewport in content pixels, or undefined while the pane is not laid out. */
  top(): number | undefined;
  viewportHeight(): number;
  /**
   * Moves the pane and reports it, the way any move of the pane's own does — so the other pane
   * of a comparison follows through the link, frame by frame. `onFrame` says the move is made
   * inside an animation frame already, where a paint asked for the next frame would show it one
   * frame late: the pane paints at once instead.
   */
  moveTo(top: number, onFrame: boolean): void;
}

/** The frames and the time a glide runs on: the browser's, or a test's. */
export interface GlideClock {
  /** Milliseconds. */
  now(): number;
  requestFrame(step: () => void): number;
  cancelFrame(handle: number): void;
  setTimer(done: () => void, ms: number): number;
  clearTimer(handle: number): void;
}

/** How many glide frames are moving a pane at this moment, across every pane's glider. */
let stepping = 0;

const browserClock: GlideClock = {
  now: () => performance.now(),
  requestFrame: (step) => requestAnimationFrame(() => step()),
  cancelFrame: (handle) => cancelAnimationFrame(handle),
  setTimer: (done, ms) => window.setTimeout(done, ms),
  clearTimer: (handle) => window.clearTimeout(handle),
};

/**
 * The glide under way: its plan, when it began, and the position it last set — read back from
 * the pane, which may round it to the pixel grid.
 *
 * @upstream ByteRipperApp/Hex/HexView.swift#HexView.RunningGlide
 */
interface RunningGlide {
  readonly plan: ScrollGlide;
  readonly began: number;
  lastSetTop: number;
}

/**
 * Drives a pane's glides on animation frames: the half of upstream's hex view that runs the
 * curve `scrollGlide.ts` plans.
 *
 * One per pane. Whether a scroll glides at all is the caller's to say — a centred reveal asked
 * for by a Find bar step or a difference arrow, with Reduce Motion off — and every other move
 * of the pane, by the reader or by the other pane of a comparison, stops a glide where it is.
 *
 * @web-only upstream's hex view runs the glide itself, on its display link; a pane here is a
 * component, and the driver is kept apart so it can be tested without one
 */
export class ScrollGlider {
  /**
   * Whether a glide's frame is moving a pane right now: a pane the link moves with it — the
   * other of a comparison — is on that frame too, and paints at once rather than on the next.
   */
  static get isStepping(): boolean {
    return stepping > 0;
  }

  private readonly pane: GlidedPane;
  private readonly clock: GlideClock;

  /** @upstream ByteRipperApp/Hex/HexView.swift#HexView.scrollGlide */
  private running: RunningGlide | undefined;
  /** @upstream ByteRipperApp/Hex/HexView.swift#HexView.scrollGlideLink */
  private frame: number | undefined;
  /** @upstream ByteRipperApp/Hex/HexView.swift#HexView.scrollGlideDeadline */
  private deadline: number | undefined;

  constructor(pane: GlidedPane, clock: GlideClock = browserClock) {
    this.pane = pane;
    this.clock = clock;
  }

  /**
   * Whether a glide is under way.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.isGlidingForTests
   */
  get isGliding(): boolean {
    return this.running !== undefined;
  }

  /**
   * Where the pane will stand once the glide under way is over; undefined when nothing glides.
   * What the history, the workspace and the test for "already on screen" read, so a step taken
   * while rows still glide past is a step from where the pane was going, not from a frame on the
   * way.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.settledVisibleByteRange
   */
  get settledTop(): number | undefined {
    return this.running?.plan.target;
  }

  /**
   * Scrolls the pane to `top`: gliding when `glide` says so, at once otherwise. A glide already
   * going there is left alone; one going elsewhere turns toward the new place from where the
   * pane is now.
   *
   * A move at once is made even when the pane is already there: it reports the position, which
   * is what a centred reveal always did here.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.scrollVertically
   * @upstream-differs whether to glide is the caller's argument rather than a static scope
   * (`HexView.gliding`), since the reveal that asks for it arrives as a request, not a call
   */
  scroll(top: number, glide: boolean): void {
    const current = this.pane.top();
    if (current === undefined) return;
    const running = this.running;
    if (running !== undefined && Math.abs(running.plan.target - top) <= 0.5) return;
    const plan = glide ? planScrollGlide(current, top, this.pane.viewportHeight()) : undefined;
    if (plan === undefined) {
      this.end();
      this.pane.moveTo(top, false);
      return;
    }
    // A far place: the way up to the last stretch is not shown.
    if (Math.abs(plan.start - current) > 0.5) this.pane.moveTo(plan.start, false);
    this.running = {
      plan,
      began: this.clock.now(),
      lastSetTop: this.pane.top() ?? plan.start,
    };
    if (this.frame === undefined) this.frame = this.clock.requestFrame(this.step);
    // A tab that is not drawn has no frames: the glide still ends on its place, on time.
    if (this.deadline !== undefined) this.clock.clearTimer(this.deadline);
    this.deadline = this.clock.setTimer(this.finish, (plan.duration + 0.05) * 1000);
  }

  /**
   * Whether a glide runs and the pane still stands where its last frame put it — nobody else has
   * moved it since. What a re-layout reads before it fits the pane, so that only the glide's own
   * place is carried through it (`adopt`).
   */
  get isUntouched(): boolean {
    const running = this.running;
    const top = this.pane.top();
    return running !== undefined && top !== undefined && Math.abs(top - running.lastSetTop) <= 0.5;
  }

  /**
   * The pane fitted itself under a glide — a resize, a change of measure — and stands where it
   * does for that reason, not because someone took it: the glide carries on from there, toward
   * `target` (where the place now is at the new measure, which a different viewport moves).
   * Nothing when no glide runs.
   *
   * @web-only upstream's clip keeps its origin through a resize, and the glide's next frame finds
   * it where it left it; a pane here settles back under the link's position, which moves it
   */
  adopt(target: number): void {
    const running = this.running;
    const top = this.pane.top();
    if (running === undefined || top === undefined) return;
    running.lastSetTop = top;
    if (Math.abs(running.plan.target - target) > 0.5) this.scroll(target, true);
  }

  /**
   * Stops the glide where the pane stands: the pane is going away, or something else has taken
   * it.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.endScrollGlide
   */
  end(): void {
    if (this.frame !== undefined) this.clock.cancelFrame(this.frame);
    this.frame = undefined;
    if (this.deadline !== undefined) this.clock.clearTimer(this.deadline);
    this.deadline = undefined;
    this.running = undefined;
  }

  /** @upstream ByteRipperApp/Hex/HexView.swift#HexView.stepScrollGlide */
  private readonly step = (): void => {
    this.frame = undefined;
    const glide = this.running;
    const top = this.pane.top();
    if (glide === undefined || top === undefined) {
      this.end();
      return;
    }
    // Moved by someone else since the last frame — the reader's wheel, or the other pane of a
    // comparison: let go rather than fight it.
    if (Math.abs(top - glide.lastSetTop) > 0.5) {
      this.end();
      return;
    }
    const elapsed = (this.clock.now() - glide.began) / 1000;
    if (glideIsFinished(glide.plan, elapsed)) {
      this.finish();
      return;
    }
    stepping += 1;
    try {
      this.pane.moveTo(glidePosition(glide.plan, elapsed), true);
    } finally {
      stepping -= 1;
    }
    // The move turned the glide elsewhere, or ended it: that glide owns the frames now.
    if (this.running !== glide) return;
    glide.lastSetTop = this.pane.top() ?? glide.lastSetTop;
    this.frame = this.clock.requestFrame(this.step);
  };

  /**
   * Puts the pane on the glide's place and stops — unless the pane has been moved by someone
   * else meanwhile, whose place it then keeps.
   *
   * @upstream ByteRipperApp/Hex/HexView.swift#HexView.finishScrollGlide
   */
  private readonly finish = (): void => {
    const glide = this.running;
    const top = this.pane.top();
    if (glide !== undefined && top !== undefined) {
      const untouched = Math.abs(top - glide.lastSetTop) <= 0.5;
      if (untouched && Math.abs(top - glide.plan.target) > 0.5) {
        // On a frame when the last frame finds the glide over; on a timer in a tab not drawn.
        const onFrame = this.frame === undefined;
        stepping += onFrame ? 1 : 0;
        try {
          this.pane.moveTo(glide.plan.target, onFrame);
        } finally {
          stepping -= onFrame ? 1 : 0;
        }
      }
    }
    this.end();
  };
}
