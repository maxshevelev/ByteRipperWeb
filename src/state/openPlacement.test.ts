import { describe, expect, it } from "vitest";
import {
  openTogether,
  planCompare,
  planFill,
  planHandedFiles,
  planOpen,
} from "@/state/openPlacement";
import type { SlotId } from "@/state/paneId";

/**
 * Ported from upstream's `OpenPlacementTests` and `OpenIntoActivePaneTests`: ⌘O
 * and Open Recent replace the active pane; Compare with… goes to the pane the
 * active one is compared with.
 */

describe("a file handed to the window", () => {
  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenPlacementTests.testWithNoPanesOccupiedTheFirstTwoFilesFillBothPanes
   */
  it("fills both slots with the first two files when nothing is open", () => {
    expect(planFill("a", false, false, 3)).toEqual({ slots: ["a", "b"], ignoredCount: 1 });
    expect(planFill("a", false, false, 1)).toEqual({ slots: ["a"], ignoredCount: 0 });
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenPlacementTests.testWithPane1OccupiedTheFileGoesToPane2
   */
  it("goes to the free slot, and ignores the rest", () => {
    expect(planFill("a", true, false, 2)).toEqual({ slots: ["b"], ignoredCount: 1 });
    expect(planFill("b", false, true, 2)).toEqual({ slots: ["a"], ignoredCount: 1 });
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenPlacementTests.testWithBothPanesOccupiedTheFileReplacesTheActiveOne
   */
  it("replaces the active slot when both are occupied", () => {
    expect(planFill("b", true, true, 2)).toEqual({ slots: ["b"], ignoredCount: 1 });
    expect(planFill("a", true, true, 1)).toEqual({ slots: ["a"], ignoredCount: 0 });
  });
});

describe("Open… and Open Recent", () => {
  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenIntoActivePaneTests.testOpenReplacesTheActivePaneEvenWhenTheOtherIsFree
   */
  it("replaces the active slot even when the other is free", () => {
    expect(planOpen("a", true, false, 3)).toEqual({ slots: ["a"], ignoredCount: 2 });
    expect(planOpen("b", true, true, 1)).toEqual({ slots: ["b"], ignoredCount: 0 });
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenIntoActivePaneTests.testOpenWithNothingOpenStillFillsBothPanes
   */
  it("still fills both slots when nothing is open", () => {
    expect(planOpen("a", false, false, 2)).toEqual({ slots: ["a", "b"], ignoredCount: 0 });
  });
});

describe("Compare with…", () => {
  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#OpenIntoActivePaneTests.testCompareGoesToTheOtherPane
   */
  it("goes to the other slot", () => {
    const slot = (active: "a" | "b", a: boolean, b: boolean) =>
      planCompare(active, a, b, 1).slots[0];
    expect(slot("a", true, false)).toBe("b"); // the free slot
    expect(slot("b", false, true)).toBe("a"); // the free slot
    expect(slot("a", true, true)).toBe("b"); // the one that is not active
    expect(slot("b", true, true)).toBe("a"); // the one that is not active
  });

  it("is a plain open with nothing open", () => {
    expect(planCompare("a", false, false, 2)).toEqual({ slots: ["a", "b"], ignoredCount: 0 });
  });
});

/** Files the system hands over: dropped on the shortcut, opened from Explorer. */
describe("files handed to the app", () => {
  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#HandedFilesPlacementTests.testHandedFilesOpenInANewWindow
   */
  it("open in a new window, one to look at or two to compare", () => {
    expect(planHandedFiles(1, false, false)).toBe("newWindow");
    expect(planHandedFiles(2, false, false)).toBe("newWindow");
    expect(planHandedFiles(3, false, false)).toBe("newWindow");
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#HandedFilesPlacementTests.testAFileOpenAlreadyComesForward
   */
  it("bring forward the window of a file open already, but a pair opens as a comparison", () => {
    expect(planHandedFiles(1, true, false)).toBe("bringForward");
    expect(planHandedFiles(1, true, true)).toBe("bringForward");
    expect(planHandedFiles(2, true, false)).toBe("newWindow");
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#HandedFilesPlacementTests.testALaunchsEmptyWindowTakesTheFiles
   */
  it("go into the empty window the launch they started made", () => {
    expect(planHandedFiles(2, false, true)).toBe("windowAtHand");
  });

  /**
   * @upstream ByteRipperTests/OpenPlacementTests.swift#HandedFilesPlacementTests.testANewWindowComparesTheFirstTwo
   */
  it("are placed in their window as in any empty one: two compared, a third not opened", () => {
    expect(planFill("a", false, false, 3)).toEqual({ slots: ["a", "b"], ignoredCount: 1 });
  });
});

describe("files opened together into an empty tab", () => {
  /** A tab that opens what `opens` lets it, and keeps what it was told. */
  function emptyTab(opens: (file: string) => boolean = () => true) {
    const panes: Partial<Record<SlotId, string>> = {};
    const told = { ignored: 0, active: undefined as SlotId | undefined };
    const tab = {
      open: async (slot: SlotId, file: string) => {
        if (!opens(file)) return false;
        panes[slot] = file;
        return true;
      },
      ignored: (count: number) => {
        told.ignored = count;
      },
      activate: (slot: SlotId) => {
        told.active = slot;
      },
    };
    return { panes, told, tab };
  }

  /**
   * The empty tab, the strip over a dump and the zone place files alike: two side by side, a
   * third left out, File A active.
   *
   * @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testEveryWayInPlacesFilesAlike
   */
  it("places two side by side, leaves the third out and makes File A active", async () => {
    const { panes, told, tab } = emptyTab();
    await openTogether(["one", "two", "three"], tab);
    expect(panes).toEqual({ a: "one", b: "two" });
    expect(told).toEqual({ ignored: 1, active: "a" });
  });

  /**
   * A file that stays where it is open does not keep the other from opening.
   *
   * @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testTheSecondFileOpensWhenTheFirstStaysElsewhere
   */
  it("opens the second file in File A when the first stays elsewhere", async () => {
    const { panes, told, tab } = emptyTab((file) => file !== "held");
    await openTogether(["held", "other"], tab);
    expect(panes).toEqual({ a: "other" });
    expect(told).toEqual({ ignored: 0, active: "a" });
  });

  it("makes no pane active when nothing opened, and still says what was left out", async () => {
    const { panes, told, tab } = emptyTab(() => false);
    await openTogether(["gone", "held", "third"], tab);
    expect(panes).toEqual({});
    expect(told).toEqual({ ignored: 1, active: undefined });
  });
});
