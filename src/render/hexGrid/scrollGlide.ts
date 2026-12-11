/**
 * How the dump scrolls to a place a search or a difference step lands on: not a
 * jump, which loses the reader — where did the rows go, up or down? — but a
 * short glide that ends on the place.
 *
 * A near place, within {@link HONEST_REACH} viewports, is scrolled to the whole
 * way: every row between passes by. A far one cannot be — a match a megabyte
 * away is thousands of screens — so the glide starts {@link APPROACH} viewports
 * short of it, on the side it is reached from, and covers only that last
 * stretch: the reader sees the rows arrive from the direction the place lies
 * in, which is what the motion is for.
 *
 * Pure: the pane asks for a plan and for the position at a moment, and drives
 * the frames itself (`ScrollGlider`).
 *
 * Ease-out, near or far: the rows start at speed and slow to the place, so the
 * motion answers the key at once and the eye settles on where it ends.
 *
 * Positions are the pane's content pixels (`PaneScroller.top`); times are
 * seconds, as upstream's are.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide
 */
export interface ScrollGlide {
  /**
   * Where the motion visibly starts: the current position for a near place;
   * {@link APPROACH} viewports short of the target for a far one.
   *
   * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.start
   */
  readonly start: number;
  /** @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.target */
  readonly target: number;
  /** In seconds. @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.duration */
  readonly duration: number;
}

/**
 * Within this many viewports the scroll is shown whole.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.honestReach
 */
export const HONEST_REACH = 3;

/**
 * How many viewports of a far way are shown.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.approach
 */
export const APPROACH = 1.5;

/**
 * The shortest and longest glides, in seconds. Short enough that a key held
 * through the matches is never kept waiting; long enough to be seen.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.shortestDuration
 */
export const SHORTEST_DURATION = 0.18;
/** @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.longestDuration */
export const LONGEST_DURATION = 0.32;

/**
 * The glide from `origin` to `target`, both the pane's top in content pixels,
 * in a viewport `viewport` pixels high. Undefined when there is nothing to
 * show: no distance, or no viewport.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.plan
 */
export function planScrollGlide(
  origin: number,
  target: number,
  viewport: number
): ScrollGlide | undefined {
  const distance = Math.abs(target - origin);
  if (!(distance > 0.5) || !(viewport > 0)) return undefined;
  const screens = distance / viewport;
  if (screens <= HONEST_REACH) {
    const duration = Math.min(LONGEST_DURATION, SHORTEST_DURATION + 0.05 * screens);
    return { start: origin, target, duration };
  }
  // From the side the target lies on: coming down to it, the rows rise into
  // place from below, so the glide starts above it.
  const direction = target > origin ? 1 : -1;
  return { start: target - direction * APPROACH * viewport, target, duration: LONGEST_DURATION };
}

/**
 * The position `elapsed` seconds in; the target once the glide is over.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.position
 */
export function glidePosition(glide: ScrollGlide, elapsed: number): number {
  if (!(glide.duration > 0)) return glide.target;
  const t = Math.min(Math.max(elapsed / glide.duration, 0), 1);
  const eased = 1 - (1 - t) ** 3;
  return glide.start + (glide.target - glide.start) * eased;
}

/**
 * Whether `elapsed` seconds see the glide through.
 *
 * @upstream ByteRipperApp/Hex/ScrollGlide.swift#ScrollGlide.isFinished
 */
export const glideIsFinished = (glide: ScrollGlide, elapsed: number): boolean =>
  elapsed >= glide.duration;
