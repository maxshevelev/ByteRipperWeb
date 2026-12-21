import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/state/settingsStore";
import {
  codeFontsFor,
  codeLineHeight,
  commentFontSize,
  commentFontStack,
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
});
