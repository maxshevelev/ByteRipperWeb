import { describe, expect, it } from "vitest";
import { EMPTY_DETAIL, field, type NodeDetail } from "@/tools/toolDetail";
import {
  detailHasRows,
  detailSplitProps,
  handFocusOnFold,
  isFolded,
} from "@/ui/toolPanel/detailFold";

const rows: NodeDetail = { ...EMPTY_DETAIL, title: "Microcode", fields: [field("Size", "0x1000")] };
const nothing: NodeDetail = { ...EMPTY_DETAIL, title: "Nothing more to show for this row." };

describe("the details fold away while they have nothing to show", () => {
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolDetailPaneTests.swift#ToolDetailPaneTests.testThePaneFoldsAwayWhileItHasNothingToShow
  // @upstream ByteRipperTests/FITToolFlowTests.swift#FITToolFlowTests.testTheDetailIsFoldedUntilARowIsSelected
  it("folds with nothing chosen or nothing to list, and opens at its share with rows", () => {
    const start = detailSplitProps(2 / 3, false, EMPTY_DETAIL);
    expect(start["data-detail-empty"]).toBe("");
    expect(start.style.gridTemplateRows).toBe("minmax(0, 1fr) 0 0");

    const filled = detailSplitProps(2 / 3, false, rows);
    expect(filled["data-detail-empty"]).toBeUndefined();
    expect(filled.style.gridTemplateRows).toBe(
      `minmax(0, ${2 / 3}fr) 6px minmax(0, ${1 - 2 / 3}fr)`
    );

    // A row with only a title — its placeholder — has nothing to list.
    expect(detailHasRows(nothing)).toBe(false);
    expect(detailSplitProps(2 / 3, false, nothing)["data-detail-empty"]).toBe("");

    // The large view is the card's own fold, not this one.
    const large = detailSplitProps(2 / 3, true, nothing);
    expect(large["data-detail-large"]).toBe("");
    expect(large["data-detail-empty"]).toBeUndefined();
    expect(large.style.gridTemplateRows).toBe("minmax(0, 1fr) 0 0");
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolDetailPaneTests.swift#ToolDetailPaneTests.testAFlightBackOntoNothingFoldsThePane
  it("stays folded once the card is back on a row with nothing to show, and keeps its share", () => {
    expect(detailSplitProps(0.6, false, EMPTY_DETAIL)["data-detail-empty"]).toBe("");
    expect(detailSplitProps(0.6, false, rows).style.gridTemplateRows).toBe(
      `minmax(0, 0.6fr) 6px minmax(0, ${1 - 0.6}fr)`
    );
  });
});

describe("the card flying back", () => {
  // The card closed onto a row with nothing to show flies into the pane, which is folded only
  // once it has landed.
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.foldWhileEmpty
  it("holds the fold for nothing to show until the card has landed", () => {
    const flying = detailSplitProps(0.6, false, EMPTY_DETAIL, true);
    expect(flying["data-detail-empty"]).toBeUndefined();
    expect(flying.style.gridTemplateRows).toBe(`minmax(0, 0.6fr) 6px minmax(0, ${1 - 0.6}fr)`);
    expect(detailSplitProps(0.6, false, EMPTY_DETAIL, false)["data-detail-empty"]).toBe("");
  });
});

/** An element as far as the hand-off asks of it. */
function element(attributes: readonly string[], inside?: object): Element {
  return {
    hasAttribute: (name: string) => attributes.includes(name),
    contains: (other: unknown) => other === inside,
    closest: () => inside ?? null,
  } as unknown as Element;
}

describe("the keyboard in details that fold away", () => {
  /** @web-only a folded pane is display: none here, and the focus in it would be lost */
  it("goes to the table when it was in the details, and stays put elsewhere", () => {
    const detail = {};
    const split = element(["data-detail-empty"], detail);
    let handed = 0;
    expect(handFocusOnFold(split, element([], detail), () => (handed += 1))).toBe(true);
    expect(handed).toBe(1);

    // In the table, or in the details of another panel: left where it is.
    expect(handFocusOnFold(split, element([]), () => (handed += 1))).toBe(false);
    expect(handFocusOnFold(split, element([], {}), () => (handed += 1))).toBe(false);
    expect(handFocusOnFold(null, element([], detail), () => (handed += 1))).toBe(false);
    expect(handed).toBe(1);
  });

  /** @web-only */
  it("knows either fold off the split", () => {
    expect(isFolded(element(["data-detail-empty"]))).toBe(true);
    expect(isFolded(element(["data-detail-large"]))).toBe(true);
    expect(isFolded(element([]))).toBe(false);
    expect(isFolded(null)).toBe(false);
  });
});
