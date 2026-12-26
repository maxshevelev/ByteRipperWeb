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

  // The popover off a call draws the function's mark under the pane too: its colours and its
  // symbol's size are the pane's; its side is the popover title's.
  it("stand at the popover title's size before a called function's name", () => {
    expect(ruleBody(".code-function-popover-mark")).toContain(
      "--code-nav-mark: calc(round(1.2em, 1px) + 3px);"
    );
    expect(ruleBody(".tool-panel-popover-title-row")).toContain("display: flex;");
    // A long name is cut short with an ellipsis rather than by the panel's edge.
    const title = ruleBody(".tool-panel-popover-title-row > .tool-panel-popover-title");
    expect(title).toContain("flex: 0 1 auto;");
    expect(title).toContain("min-width: 0;");
  });
});

// The description's sections are the navigator's rows on another ground: a row filled with the
// navigator's own ground shows as a box around its words.
// @web-only the stylesheet's half of `SectionColumnView`
describe("the description's column of sections", () => {
  it("draws its rows on the column's own fill, and the section being read as the selection", () => {
    const column = ruleBody(".code-description-sections");
    expect(column).toContain("--code-nav-ground: color-mix(");
    expect(column).toContain("background: var(--code-nav-ground);");
    expect(ruleBody(".code-nav-row")).toContain("background: var(--code-nav-ground,");
    expect(
      ruleBody(":is(.code-navigator, .code-description-sections) .code-nav-row[data-selected]")
    ).toContain("background: var(--nav-selection);");
  });
});

// The code stands clear of the name over it, with no line between them. The two insets are the
// ones `CodePane.tsx` counts its rows from (`C_TOP_INSET`, `DIFF_TOP_INSET`).
// @web-only the stylesheet's half of upstream's `codeStack.spacing` and `textContainerInset`
describe("the gap over the code", () => {
  it("is the header's and the text's own, with no rule", () => {
    const header = ruleBody(".code-header");
    expect(header).toContain("padding: 4px 12px 8px;");
    expect(header).not.toContain("border-bottom");
    expect(stylesheet).toContain(".code-c {\n  padding-block: 8px;");
    expect(ruleBody(".code-c.code-diff")).toContain("padding-block: 12px;");
  });

  it("is the same over the New plate and under it", () => {
    expect(ruleBody(".code-new-mark-banner")).toContain("margin: 0 12px 8px;");
    expect(ruleBody(".code-stale")).toContain("padding: 0 12px 8px;");
    expect(ruleBody(".code-stale")).not.toContain("border-bottom");
  });

  it("is 12 at the sides, the code's text 13 further in and an instruction's 4", () => {
    expect(ruleBody(".code-area")).toContain("margin-inline: 12px;");
    expect(stylesheet).toMatch(/\.code-c-line,\n\.code-listing-row \{[^}]*padding-left: 13px;/);
    expect(stylesheet).toContain("\n.code-listing-row {\n  padding-left: 4px;");
  });

  it("leaves none between the list's edge and the dump's bar", () => {
    expect(ruleBody(".code-pane")).toContain(
      "grid-template-columns: var(--code-navigator-width, 340px) 0 minmax(320px, 1fr);"
    );
  });
});

// One font at one weight: the bytes are drawn off the page, where a smoothing asked for here does
// not reach, so the page asks for none and all of it has the system's.
// @web-only upstream draws all of its text through AppKit
describe("the weight of the page's type", () => {
  it("is the bytes' own", () => {
    expect(stylesheet).not.toMatch(/font-smoothing\s*:/);
  });
});

// @web-only the stylesheet's half of the switch over the navigator, an NSSegmentedControl upstream
describe("the navigator's tabs", () => {
  // @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel
  it("have what a tab found on a line 24 tall over its rule, 4 under the switch", () => {
    expect(ruleBody(".code-lists")).toContain("margin: 6px 8px 4px;");
    expect(ruleBody('.code-readiness[data-hidden="tab"]')).toContain("margin-bottom: 0;");
    for (const line of [".code-interfaces-summary", ".code-search-summary"]) {
      expect(ruleBody(line)).toContain("padding: 5px 8px;");
      expect(ruleBody(line)).toContain("line-height: 14px;");
    }
  });

  it("stand in a column that narrows with the list, whatever is in it", () => {
    expect(ruleBody(".code-navigator")).toContain("grid-template-columns: minmax(0, 1fr);");
  });

  it("are one width, a glyph's as a word's", () => {
    const equal = stylesheet.indexOf(".code-lists:not(:has(> :nth-child(7))) > button {");
    expect(equal).toBeGreaterThan(0);
    expect(stylesheet.slice(equal, stylesheet.indexOf("}", equal))).toContain("flex: 1 1 0;");
    expect(ruleBody(".code-lists .code-lists-glyph")).not.toContain("flex: none;");
  });
});

// New as upstream's `PartBadgeView` draws it: the word in the accent on a wash of it, no line round
// it, at the row's trailing edge.
// @web-only the stylesheet's half of `CodeNavigatorCell.showsBadge`
describe("the New badge", () => {
  it("is a washed capsule at the row's end", () => {
    const badge = ruleBody(".code-nav-badge");
    expect(badge).toContain("background: color-mix(in srgb, currentColor 25%, transparent);");
    expect(badge).not.toContain("border:");
    expect(ruleBody(".code-nav-node:has(> .code-nav-badge)")).toContain("flex: 1 1 auto;");
    expect(ruleBody(".code-nav-cell")).toContain("flex: 1 1 auto;");
  });
});

// What stands on the accent's fill is a row chosen in a list that has the keyboard, and no other:
// AppKit draws a cell's template images and its text in the selection's ink only for an emphasised
// background, in light and in dark. A list without the keyboard, and the call tree's node, keep the
// colours of the page.
// @web-only the stylesheet's half of `CodeNavigatorCell.backgroundStyle`
describe("a chosen row of the navigator's table", () => {
  const emphasised =
    ':where(.code-nav-table:not([data-selection="node"]), .code-nav-tree-scroll):where(:focus-within)\n' +
    "  .code-nav-row[data-selected]\n  ";
  const row = ":is(.code-nav-cell, .code-nav-cell [data-tone], .help-button, .tool-row-mark)";

  it("draws its readiness circle and its words in the selection's ink", () => {
    expect(ruleBody(emphasised + row)).toContain("color: inherit;");
    expect(ruleBody(`${emphasised}.code-nav-badge`)).toContain("color: inherit;");
  });

  it("changes a mark and a colour on the accent's fill alone", () => {
    // Every rule that starts at the chosen row itself, whatever has the keyboard.
    const anywhere = [...stylesheet.matchAll(/\n(\.code-nav-row\[data-selected\][^{]*) \{/g)];
    expect(anywhere.map((match) => match[1])).toEqual([
      // A symbol's cut-out is the ground it stands on, which the row's fill always is.
      ".code-nav-row[data-selected] .code-mark > svg [data-cut]",
    ]);
  });
});

// @web-only a browser rings what holds the focus; an outline view's selection says it upstream
describe("a tree of the navigator that holds the keyboard", () => {
  it("has no ring of its own", () => {
    expect(stylesheet).toContain("\n.code-nav-tree {\n  padding: 4px 0;\n  outline: none;\n}");
  });
});

// The badge row takes the field's place, and the places' line keeps its room though it is hidden.
// @web-only the stylesheet's half of `CodeSearchPanel.buildUsageRow`
describe("the usages over the search tab's tree", () => {
  it("leave the rule under them where a search has it", () => {
    expect(ruleBody(".code-search-usages")).toContain("height: 50px;");
    expect(ruleBody(".code-search-query")).toContain("padding: 4px 8px 0;");
    expect(ruleBody(".code-search-places")).toContain("padding: 5px 8px;");
  });
});

// @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.detailPadding
describe("a row whose words wrap", () => {
  it("is set on the font's own line, not on the page's", () => {
    const cell = ruleBody(".code-nav-cell[data-wraps]");
    expect(cell).toContain("line-height: round(1.25em, 1px);");
    expect(cell).toContain("padding-top: 2px;");
  });
});

/** Every rule of the stylesheet: its selectors, one by one, and its body. */
function rules(): { selectors: string[]; body: string }[] {
  const found: { selectors: string[]; body: string }[] = [];
  const pattern = /(^|\n)([^{}@/][^{}]*?)\s*\{([^{}]*)\}/g;
  for (let match = pattern.exec(stylesheet); match !== null; match = pattern.exec(stylesheet)) {
    const selectors = (match[2] ?? "")
      .split(",")
      .map((each) => each.replace(/\/\*[\s\S]*?\*\//g, "").trim());
    found.push({ selectors, body: match[3] ?? "" });
  }
  return found;
}

// A node shown has only C, so the ASM/C switch is hidden over it; the function list's order
// buttons stay where they are.
// @web-only the stylesheet's half of `syncModeToSelection`; upstream hides an AppKit control
describe("the ASM/C switch over a node", () => {
  it("is hidden when `hidden`, and the order buttons never are", () => {
    const all = rules();
    const hidden = all.filter((rule) => rule.selectors.includes(".code-mode[hidden]"));
    expect(hidden.length).toBe(1);
    expect(hidden[0]?.selectors).toEqual([".code-mode[hidden]"]);
    expect(hidden[0]?.body).toContain("display: none;");
    for (const rule of all.filter((each) => each.selectors.includes(".code-order button"))) {
      expect(rule.body).not.toContain("display: none");
    }
    for (const button of [".code-order button", ".code-mode button"]) {
      expect(ruleBody(button)).toContain("display: inline-flex;");
    }
  });
});

// A Code panel takes the keyboard while it still rises from below the window's edge: a frame the
// browser may scroll, `hidden` included, jumps up to it and back.
// @web-only a view that takes the keyboard scrolls nothing in AppKit
describe("the window's frame", () => {
  it("never scrolls to what takes the keyboard below its edge", () => {
    expect(ruleBody(".app-shell")).toContain("overflow: clip;");
  });
});
