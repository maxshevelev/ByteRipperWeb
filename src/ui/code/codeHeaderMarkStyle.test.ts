import { describe, expect, it } from "vitest";
import stylesheet from "@/app/app.css?raw";

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(selector: string): string {
  const at = stylesheet.indexOf(`\n${selector} {`);
  if (at < 0) return "";
  const open = stylesheet.indexOf("{", at);
  return stylesheet.slice(open + 1, stylesheet.indexOf("\n}", open));
}

// The header over the code draws the navigator's marks — the function's review mark, a library's
// badge, a node's kind — outside the navigator. Their colours and their symbols' sizes are the
// whole pane's, or the header's marks are drawn without a colour or a size and cannot be seen.
// @web-only the stylesheet's scope of the marks; upstream's marks are images
describe("the marks over the code", () => {
  it("take their colours from the pane, not from the navigator alone", () => {
    const pane = ruleBody(".code-pane");
    for (const colour of ["function", "orange", "red", "gray", "blue", "green", "teal"]) {
      expect(pane).toContain(`--nav-color-${colour}:`);
    }
    expect(ruleBody(".code-navigator")).not.toContain("--nav-color-function:");
  });

  it("size their symbols wherever they stand in the pane", () => {
    expect(stylesheet).toContain(".code-pane .code-mark > svg {");
    expect(stylesheet).not.toContain(".code-navigator .code-mark > svg {");
  });
});
