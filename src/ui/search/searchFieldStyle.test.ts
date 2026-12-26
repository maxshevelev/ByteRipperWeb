import { describe, expect, it } from "vitest";
import stylesheet from "@/app/app.css?raw";

const FIELDS = [
  ".find-input",
  ".tool-pattern-input",
  ".uefi-search-field",
  ".microcode-search",
  ".settings-shortcuts-filter",
  ".help-search",
  ".code-navigator-filter",
];

// @web-only the stylesheet's one size for a field that searches; upstream's are all NSSearchField
describe("the search fields", () => {
  it("are all one size, set by one rule", () => {
    const shared = stylesheet.indexOf(`\n${FIELDS.join(",\n")} {`);
    expect(shared).toBeGreaterThan(0);
    const body = stylesheet.slice(shared, stylesheet.indexOf("\n}", shared));
    expect(body).toContain("height: 22px;");
    expect(body).toContain("font-size: 13px;");
    // No field sets a size of its own after it.
    for (const field of FIELDS) {
      for (const [, own] of stylesheet.matchAll(new RegExp(`\\n\\${field} \\{([^}]*)\\}`, "g"))) {
        if (own?.includes("height: 22px;")) continue;
        expect(own, field).not.toMatch(/\b(height|font|font-size|padding):/);
      }
    }
  });
});
