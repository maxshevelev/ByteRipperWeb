import { describe, expect, it } from "vitest";
import {
  layOutToolButtons,
  TOOL_BADGE_MINIMUM_WIDTH,
  type ToolButtonItem,
  type ToolButtonSlot,
  toolButtonItem,
  toolButtonRowWidth,
  toolButtonWidths,
} from "@/ui/toolPanel/toolButtonWidths";

// @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests
describe("ToolButtonRow", () => {
  const badge: ToolButtonItem = { natural: 60, minimum: 32 };
  const wide: ToolButtonItem = { natural: 90, minimum: 32 };
  const glyph: ToolButtonItem = { natural: 18, minimum: 18 };

  const widths = (items: readonly ToolButtonItem[], width: number) =>
    toolButtonWidths(items, 4, width);

  const expectWidths = (got: readonly number[], expected: readonly number[]) => {
    expect(got.length, `${got}`).toBe(expected.length);
    for (const [index, value] of expected.entries()) expect(got[index]).toBeCloseTo(value, 2);
  };

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests.testWithRoomEveryButtonHasItsOwnWidth
  it("with room every button has its own width", () => {
    expectWidths(widths([badge, wide, glyph], 176), [60, 90, 18]);
    expectWidths(widths([badge, wide, glyph], 500), [60, 90, 18]);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests.testBadgesShrinkInProportionAndGlyphsDoNot
  it("badges shrink in proportion and glyphs do not", () => {
    expectWidths(widths([badge, wide, glyph], 146), [48, 72, 18]);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests.testABadgeAtItsMinimumLeavesTheRestToTheOthers
  it("a badge at its minimum leaves the rest to the others", () => {
    expectWidths(widths([badge, wide, glyph], 98), [32, 40, 18]);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests.testButtonsLeaveFromTheRight
  it("buttons leave from the right", () => {
    expectWidths(widths([badge, wide, glyph], 88), [33.6, 50.4]);
    expectWidths(widths([badge, wide, glyph], 50), [50]);
    expectWidths(widths([badge, wide, glyph], 20), []);
    expectWidths(widths([], 20), []);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolButtonRowTests.swift#ToolButtonRowTests.testAButtonWithoutRoomIsHiddenAndComesBack
  // @upstream-differs the row's slots stand for its buttons, and a button the panel has no use for
  //   is one it does not list (`setShown`): the word measured at 70 px, the glyphs 22 px
  it("a button without room is hidden and comes back", () => {
    const word = toolButtonItem(70);
    const last = toolButtonItem(undefined);
    const slots: ToolButtonSlot[] = [
      { hidden: false, style: { width: "" } },
      { hidden: false, style: { width: "" } },
    ];
    const lay = (width: number) => layOutToolButtons(slots, [word, last], 4, width);
    lay(200);
    expect(slots.map((slot) => slot.hidden)).toEqual([false, false]);
    expect(slots.map((slot) => slot.style.width)).toEqual(["70px", "22px"]);
    lay(40);
    expect(slots.map((slot) => slot.hidden)).toEqual([false, true]);
    expect(Number.parseFloat(slots[0]?.style.width ?? "")).toBeLessThanOrEqual(40);
    lay(200);
    expect(slots.map((slot) => slot.hidden)).toEqual([false, false]);
    expect(slots[0]?.style.width).toBe("70px");
  });

  it("a badge narrower than the minimum does not shrink; the row is as wide as its buttons", () => {
    expect(toolButtonItem(20)).toEqual({ natural: 20, minimum: 20 });
    expect(toolButtonItem(80)).toEqual({ natural: 80, minimum: TOOL_BADGE_MINIMUM_WIDTH });
    expect(toolButtonRowWidth([badge, wide, glyph], 4)).toBe(176);
    expect(toolButtonRowWidth([], 4)).toBe(0);
  });
});
