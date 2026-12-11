import { describe, expect, it } from "vitest";
import {
  APPROACH,
  glideIsFinished,
  glidePosition,
  LONGEST_DURATION,
  planScrollGlide,
  SHORTEST_DURATION,
} from "@/render/hexGrid/scrollGlide";

/**
 * Ported from `ScrollGlideTests.swift`, the plan half: the numbers are upstream's own. The half
 * that drives a pane is `src/ui/pane/scrollGlider.test.ts`.
 */
describe("the glide's plan", () => {
  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testANearPlaceIsScrolledToTheWholeWay
  it("scrolls to a near place the whole way", () => {
    const glide = planScrollGlide(1000, 2500, 600);
    expect(glide).toBeDefined();
    if (glide === undefined) return;
    expect(glide.start, "every row between passes by").toBe(1000);
    expect(glide.target).toBe(2500);
    expect(glide.duration).toBeGreaterThanOrEqual(SHORTEST_DURATION);
    expect(glide.duration).toBeLessThanOrEqual(LONGEST_DURATION);
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testAFarPlaceShowsOnlyTheLastStretchFromItsSide
  it("shows only the last stretch of a far place, from its side", () => {
    expect(planScrollGlide(0, 600_000, 600)?.start, "coming down: starts above the place").toBe(
      600_000 - APPROACH * 600
    );
    expect(planScrollGlide(600_000, 1200, 600)?.start, "coming up: starts below it").toBe(
      1200 + APPROACH * 600
    );
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testNothingToGlideWhenAlreadyThere
  it("has nothing to glide when already there, or with no viewport", () => {
    expect(planScrollGlide(500, 500.2, 600)).toBeUndefined();
    expect(planScrollGlide(0, 500, 0)).toBeUndefined();
  });

  // @upstream ByteRipperTests/ScrollGlideTests.swift#ScrollGlideTests.testTheMotionEasesOut
  it("eases out", () => {
    const glide = planScrollGlide(0, 1000, 600);
    expect(glide).toBeDefined();
    if (glide === undefined) return;
    expect(glidePosition(glide, 0)).toBe(0);
    const firstQuarter = glidePosition(glide, glide.duration / 4);
    const lastQuarter = 1000 - glidePosition(glide, (glide.duration * 3) / 4);
    expect(firstQuarter, "fast at first").toBeGreaterThan(400);
    expect(lastQuarter, "slow on arrival").toBeLessThan(30);
    expect(glidePosition(glide, glide.duration)).toBe(1000);
    expect(glidePosition(glide, glide.duration * 2)).toBe(1000);
    expect(glideIsFinished(glide, glide.duration)).toBe(true);
  });
});
