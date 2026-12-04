import { describe, expect, it } from "vitest";
import stylesheet from "@/app/app.css?raw";
import { gridColumns } from "@/ui/toolPanel/ToolDetail";

/**
 * A table's wrapping column — what an EC event means — read off the tracks the table asks
 * of the grid and the stylesheet's rule for its cells, the browser doing the layout.
 *
 * @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testAWrappingColumnKeepsTheTableWithinThePanel
 * @upstream-differs the tracks and the rule are what is checked, where upstream lays the table
 * out in a window of 420 points
 */
describe("a table's wrapping column", () => {
  it("cuts the last column short in a table without one", () => {
    expect(gridColumns(3, undefined)).toBe("max-content max-content minmax(0, max-content)");
  });

  it("gives way by wrapping, while every other column keeps its widest cell", () => {
    expect(gridColumns(4, 2)).toBe("max-content max-content minmax(auto, max-content) max-content");
  });

  it("wraps its words, and is never narrower than a few words a line", () => {
    const rule = /\.tool-detail-grid-cell\[data-wraps\] \{([^}]*)\}/.exec(stylesheet)?.[1] ?? "";
    expect(rule).toContain("min-width: calc(80em / 11)");
    expect(rule).toContain("overflow-wrap: anywhere");
  });
});
