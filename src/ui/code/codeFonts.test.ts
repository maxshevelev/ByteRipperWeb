import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/state/settingsStore";
import { navigatorHeaderHeight, scrollTopAtRowHeight } from "@/ui/code/CodeNavigatorTable";
import {
  codeFontsFor,
  codeLineHeight,
  commentFontSize,
  commentFontStack,
  navigatorMarkSide,
  navigatorRowHeight,
  navigatorSize,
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

  it("measures a row, the header over a table and a mark from the navigator's font", () => {
    expect(navigatorRowHeight(13.7)).toBe(19);
    expect(navigatorHeaderHeight(19)).toBe(19);
    expect(navigatorHeaderHeight(12)).toBe(17);
    expect(navigatorMarkSide(11.5)).toBe(15);
    expect(navigatorMarkSide(16.5)).toBe(20);
  });
});
