import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/state/settingsStore";
import {
  navigatorHeaderHeight,
  rowAtTop,
  scrollTopAtRowHeight,
} from "@/ui/code/CodeNavigatorTable";
import {
  codeFontsFor,
  codeLineHeight,
  commentFontSize,
  commentFontStack,
  navigatorMarkSide,
  navigatorRowHeight,
  navigatorSize,
  titleOriginBadgeSize,
  titleReadinessSide,
} from "@/ui/code/codeFonts";

/** The code's type and line, as Settings has them. */
describe("the code's fonts", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheCReadsAtTheListingsPitchInTheSettingsFont
  it("draws a line of the code at the font's own line times the spacing", () => {
    expect(codeLineHeight(16, 1.3)).toBe(21);
    // Settings ▸ Code Line Spacing: 1.0 sets the lines solid, at the font's own line.
    expect(codeLineHeight(16, 1)).toBe(16);
    const fonts = codeFontsFor({ ...DEFAULT_SETTINGS, fontFamily: "Menlo" });
    expect(fonts.code).toContain('"Menlo"');
    expect(fonts.codeSize).toBe(13);
    expect(fonts.line).toBe(21);
    expect(codeFontsFor({ ...DEFAULT_SETTINGS, codeLineSpacing: 1 }).line).toBe(16);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheCodeFollowsTheZoom
  it("follows the font size, the comments a point under the code", () => {
    expect(codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 18 }).codeSize).toBe(18);
    expect(codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 18 }).commentSize).toBe(17);
    expect(commentFontSize(13, -4)).toBe(9);
    expect(commentFontSize(9, -4)).toBe(6);
  });

  it("sets the comments in the family Settings names, else the system's", () => {
    expect(commentFontStack("")).toMatch(/^system-ui, /);
    expect(commentFontStack("Georgia")).toMatch(/^"Georgia", /);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheTabFollowsTheZoom
  // @upstream-differs the sizes the pane sets for the lists' rule, where upstream reads a cell's
  // font back; the row's height is measured from the font as upstream's is
  it("sets the navigator's lists a step and a half under the code, and follows it", () => {
    const small = codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 13 });
    expect(small.navigatorSize).toBe(11.5);
    expect(small.navigatorRow).toBe(19);
    const large = codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 18 });
    expect(large.navigatorSize).toBe(16.5);
    expect(large.navigatorSize).toBeGreaterThan(small.navigatorSize);
    expect(large.navigatorRow).toBeGreaterThan(small.navigatorRow);
    // Never under the zoom's smallest size.
    expect(navigatorSize(9)).toBe(9);
  });

  it("keeps the row at the top of a list, and the part of it that showed, at a new size", () => {
    expect(scrollTopAtRowHeight(10 * 20 + 5, 20, 24)).toBe(10 * 24 + 6);
    expect(scrollTopAtRowHeight(0, 19, 25)).toBe(0);
  });

  // @web-only a tab's tree, its rows wrapping, finds the row at its top from their bottoms, so
  // the row is at the top again at a new size (`CodeNavigatorTreePanel.reloadKeepingPlace`)
  it("finds the row at the top of a tree whose rows wrap", () => {
    const bottoms = [19, 57, 76, 133, 152];
    const bottomOf = (row: number) => bottoms[row] ?? 0;
    expect(rowAtTop(bottoms.length, bottomOf, 0)).toBe(0);
    expect(rowAtTop(bottoms.length, bottomOf, 19)).toBe(1);
    expect(rowAtTop(bottoms.length, bottomOf, 60)).toBe(2);
    expect(rowAtTop(bottoms.length, bottomOf, 100)).toBe(3);
    // Scrolled past the last, the last.
    expect(rowAtTop(bottoms.length, bottomOf, 500)).toBe(4);
    expect(rowAtTop(0, bottomOf, 0)).toBeUndefined();
  });

  it("measures a row, the header over a table and a mark from the navigator's font", () => {
    expect(navigatorRowHeight(13.7)).toBe(19);
    expect(navigatorHeaderHeight(19)).toBe(19);
    expect(navigatorHeaderHeight(12)).toBe(17);
    expect(navigatorMarkSide(11.5)).toBe(15);
    expect(navigatorMarkSide(16.5)).toBe(20);
  });

  // @web-only the titles over the code and in the navigator's head, and the stale banner, at
  // upstream's `ToolPanelFont.title` and `body`: the sizes the pane sets for the page's rule
  it("sets the titles a point over the code and the banner at its size, and follows it", () => {
    const small = codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 13 });
    expect(small.titleSize).toBe(14);
    expect(small.bodySize).toBe(13);
    const large = codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 18 });
    expect(large.titleSize).toBe(19);
    expect(large.bodySize).toBe(18);
    // The dump bar's words two under the code, never under 9.
    expect(small.recipeSize).toBe(11);
    expect(large.recipeSize).toBe(16);
    expect(codeFontsFor({ ...DEFAULT_SETTINGS, fontSize: 10 }).recipeSize).toBe(9);
    // The title's marks, scaled to it, and the mark before the function's name a navigator
    // mark at the title's size.
    expect(titleReadinessSide(14)).toBe(11);
    expect(titleOriginBadgeSize(14)).toBe(11);
    expect(navigatorMarkSide(14)).toBe(17);
  });
});
