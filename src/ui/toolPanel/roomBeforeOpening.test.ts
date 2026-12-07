import { describe, expect, it } from "vitest";
import { roomTarget } from "@/ui/toolPanel/roomBeforeOpening";

/**
 * Where a tree scrolls before a row opens. A view of 110 px with a 22 px header shows four rows
 * of 22 under it; rows stand at `22 + index * 22` in what scrolls.
 */
const view = { scrollTop: 0, clientHeight: 110, headerHeight: 22, rowHeight: 22 };
const rowTop = (index: number) => 22 + index * 22;

describe("room before opening", () => {
  // A row whose rows would open past the bottom of the view asks for a scroll first; one whose
  // rows fit does not.
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolOutlineMotionTests.swift#ToolOutlineMotionTests.testRoomIsMadeOnlyForRowsThatWouldOpenOffScreen
  it("is made only for rows that would open off screen", () => {
    // Row 3's five rows would open past the view.
    expect(roomTarget({ ...view, rowTop: rowTop(3), childrenHeight: 5 * 22 })).toBeDefined();
    // Row 0's one row fits.
    expect(roomTarget({ ...view, rowTop: rowTop(0), childrenHeight: 22 })).toBeUndefined();
  });

  // The rows about to open are measured by their own heights: a tall child that does not fit
  // brings the row to the top, and no further.
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolOutlineMotionTests.swift#ToolOutlineMotionTests.testRoomCountsTheDelegatesHeightsUnlessTheCountIsGiven
  it("counts the rows' own heights, and takes the row no further than the top", () => {
    expect(roomTarget({ ...view, rowTop: rowTop(1), childrenHeight: 20 })).toBeUndefined();
    // The row goes to the top of what is seen: under the header.
    expect(roomTarget({ ...view, rowTop: rowTop(1), childrenHeight: 200 })).toBe(rowTop(1) - 22);
  });

  it("scrolls just far enough for rows that fit, and never above the start", () => {
    // Row 3 and two rows: the bottom of the second at 22 + 6 * 22 = 154, the view's at 110.
    expect(roomTarget({ ...view, rowTop: rowTop(3), childrenHeight: 2 * 22 })).toBe(154 - 110);
    // A row above what is seen comes down to the top.
    expect(roomTarget({ ...view, scrollTop: 200, rowTop: rowTop(2), childrenHeight: 22 })).toBe(
      rowTop(2) - 22
    );
  });
});
