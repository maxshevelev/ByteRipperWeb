import { groupTitle } from "@/ui/code/codeNavigatorMarks";
import type { FunctionGroup } from "@/ui/code/codeReaderState";

/** A segment of the strip: a review group, and how many functions it holds. */
export interface ReadinessSegment {
  readonly group: FunctionGroup;
  readonly count: number;
}

/**
 * The review's groups in the order the strip draws them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionGroup
 */
const GROUPS: readonly FunctionGroup[] = [
  "full",
  "partial",
  "decompiled",
  "library",
  "noBody",
  "stub",
  "unknown",
];

/**
 * The band between the list's switch and the rows: one narrow strip whose colours are the
 * review's groups, each as wide as its share of the module's functions. The module's readiness at
 * a glance, in the colours the group headings wear — a module nobody has touched is a red strip
 * with a sliver of teal, one that is done is the other way round.
 *
 * The strip is 4 points tall with a small margin above and below, and the view says in words what
 * its colours are to a reader who cannot see them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar
 */
export const CodeReviewReadinessBar = {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.stripHeight */
  stripHeight: 4,
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.padding */
  padding: 3,
  /**
   * What the view takes, and what it takes with no strip to draw.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.height
   */
  get height(): number {
    return this.stripHeight + 2 * this.padding;
  },

  /**
   * The counts as the strip's segments: a group with no functions takes no room.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.show
   * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.segments
   */
  segments(counts: ReadonlyMap<FunctionGroup, number>): ReadinessSegment[] {
    return GROUPS.flatMap((group) => {
      const count = counts.get(group) ?? 0;
      return count > 0 ? [{ group, count }] : [];
    });
  },

  /**
   * How wide each segment of `counts` is in `width`: proportional, and no group so small that its
   * colour cannot be seen — a one-function group keeps a point, taken from the widest.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.widths
   */
  widths(counts: readonly number[], width: number): number[] {
    const total = counts.reduce((sum, count) => sum + count, 0);
    if (!(total > 0 && width > 0)) return counts.map(() => 0);
    const widths = counts.map((count) => (count / total) * width);
    const minimum = Math.min(1, width / counts.length);
    // The smallest first, so a point taken from a wide neighbour never makes that neighbour too
    // small in turn.
    for (let pass = 0; pass < counts.length; pass++) {
      if (!widths.some((each) => each < minimum)) continue;
      let smallest: number | undefined;
      for (const [at, each] of widths.entries()) {
        if (each < minimum && (smallest === undefined || each < (widths[smallest] ?? 0))) {
          smallest = at;
        }
      }
      if (smallest === undefined) break;
      const needed = minimum - (widths[smallest] ?? 0);
      // `max(by:)` keeps the last of equals.
      let widest: number | undefined;
      for (const [at, each] of widths.entries()) {
        if (at === smallest || each <= minimum) continue;
        if (widest === undefined || each >= (widths[widest] ?? 0)) widest = at;
      }
      if (widest === undefined) break;
      widths[widest] = (widths[widest] ?? 0) - needed;
      widths[smallest] = minimum;
    }
    return widths;
  },

  /**
   * The colours in words, for the reader who cannot see the strip.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.words
   */
  words(segments: readonly ReadinessSegment[]): string {
    return segments.map((segment) => `${groupTitle(segment.group)} ${segment.count}`).join(", ");
  },
};
