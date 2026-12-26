import { describe, expect, it } from "vitest";
import {
  HEX_DUMP_HEIGHT,
  hexDumpHeightDragged,
  hexDumpHeightFor,
  isHexDumpVisible,
  startsHexDumpDrag,
} from "@/ui/code/codeDumpSplit";

/** The split between the code and the bytes: the bar drags it, the button folds it. */
describe("the bytes under the code", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDumpBarDragsTheDividerAndPullsHiddenBytesUp
  it("moves the divider with a drag on the bar, and pulls hidden bytes up", () => {
    expect(hexDumpHeightDragged(HEX_DUMP_HEIGHT, 40, 600)).toBe(HEX_DUMP_HEIGHT + 40);
    const folded = hexDumpHeightFor(false);
    expect(folded).toBe(0);
    const pulled = hexDumpHeightDragged(folded, 120, 600);
    expect(pulled).toBe(120);
    expect(isHexDumpVisible(pulled)).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testDraggingTheDividerToTheBottomTurnsTheButtonOff
  it("folds the bytes at the bottom, and the button brings them back at their own height", () => {
    const bottom = hexDumpHeightDragged(HEX_DUMP_HEIGHT, -500, 600);
    expect(bottom).toBe(0);
    expect(isHexDumpVisible(bottom)).toBe(false);
    expect(hexDumpHeightFor(true)).toBe(220);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDumpBarsButtonsAreNotPartOfTheHandle
  // @upstream-differs asked of the element pressed, where upstream works out the bar's free stretches
  it("leaves the bar's buttons their clicks", () => {
    const parts: unknown[] = [];
    const bar = { contains: (part: unknown) => parts.includes(part) } as unknown as Element;
    const part = (control?: Element) => {
      const made = { closest: () => control ?? null } as unknown as Element;
      parts.push(made);
      return made;
    };
    const button = part();
    expect(startsHexDumpDrag(part(), bar)).toBe(true);
    expect(startsHexDumpDrag(part(button), bar)).toBe(false);
    expect(startsHexDumpDrag(null, bar)).toBe(false);
  });

  it("stops at the top of the code", () => {
    expect(hexDumpHeightDragged(HEX_DUMP_HEIGHT, 900, 600)).toBe(600);
  });
});
