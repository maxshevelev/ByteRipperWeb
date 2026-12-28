import { describe, expect, it } from "vitest";
import stylesheet from "@/app/app.css?raw";

function ruleBody(selector: string): string {
  const at = stylesheet.indexOf(`\n${selector} {`);
  if (at < 0) return "";
  return stylesheet.slice(stylesheet.indexOf("{", at) + 1, stylesheet.indexOf("\n}", at));
}

// At the panel's least width "Local" and "Overview" were cut to "Lo…" and "Overvi…".
// @web-only the stylesheet's own; upstream's control is AppKit's
describe("the minimap's modes", () => {
  it("never shorten their titles", () => {
    const item = ruleBody(".minimap-modes .tab-strip-item");
    expect(item).toContain("flex: none;");
    expect(item).toContain("font-size: 10px;");
    expect(item).not.toContain("ellipsis");
    expect(ruleBody(".minimap-modes")).toContain("flex: none;");
  });

  it("give no room to the progress", () => {
    expect(ruleBody(".minimap-head")).toContain("position: relative;");
    expect(ruleBody(".minimap-progress")).toContain("position: absolute;");
  });
});
