import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleOrigin } from "@/core/codeAnalysis/models";
import { CodeReadinessDisplay } from "@/tools/codeReadinessDisplay";
import { ROW_MARK_TINT } from "@/tools/toolRowMarkStyle";
import {
  CODE_READINESS,
  CODE_READINESS_SYMBOL,
  codeBadgeSymbol,
  type RowRole,
  roleMark,
  roleTooltip,
  type ToolRowMarks,
} from "@/tools/toolRowMarks";
import { RowCodeBadge, rowCodeBadge, rowMarksBadges } from "@/ui/toolPanel/RowMarks";
import {
  originBadgeToolTip,
  originBadgeWord,
  ToolPanelOriginBadge,
} from "@/ui/toolPanel/ToolPanelOriginBadge";

/**
 * The code badge after a module's name, its origin word and the readiness switch — upstream's
 * `ToolRowMarksTests`' code half, decided in functions and read off the markup, where upstream
 * reads a dressed cell.
 */

/** The page's storage, kept in memory: Node has none of its own. */
function memoryStorage(): Storage {
  const held = new Map<string, string>();
  return {
    get length() {
      return held.size;
    },
    clear: () => held.clear(),
    getItem: (key) => held.get(key) ?? null,
    key: (index) => [...held.keys()][index] ?? null,
    removeItem: (key) => void held.delete(key),
    setItem: (key, value) => void held.set(key, value),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const image = (readiness: (typeof CODE_READINESS)[number]): RowRole => ({
  kind: "codeAnalysis",
  readiness,
});
const moduleRow = (readiness: (typeof CODE_READINESS)[number]): RowRole => ({
  kind: "codeAnalysisModule",
  readiness,
});

describe("the code badge", () => {
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testTheCodeBadgeStandsAfterTheName
  it("stands after the name, not in a leading slot", () => {
    const marks: ToolRowMarks = { roles: [image("complete")] };
    expect(rowMarksBadges(marks)).toEqual([]);
    expect(rowCodeBadge(marks)).toEqual({
      symbol: CODE_READINESS_SYMBOL.complete,
      label: roleTooltip(image("complete")),
    });
    // The reviewed function's colour.
    expect(ROW_MARK_TINT.codeAnalysis).toBe("codeReviewed");
    const html = renderToStaticMarkup(<RowCodeBadge marks={marks} />);
    expect(html).toContain('data-mark="codeAnalysis"');
    expect(html).toContain('data-symbol="circle.fill"');
    expect(html).toContain(`aria-label="${roleTooltip(image("complete"))}"`);
    // Gone with the marks.
    expect(rowCodeBadge(undefined)).toBeUndefined();
    expect(renderToStaticMarkup(<RowCodeBadge marks={undefined} />)).toBe("");
  });

  // @web-only the three circles differ in what is filled, not only in colour
  it("draws each grade as a shape of its own", () => {
    const shapes = CODE_READINESS.map((readiness) =>
      renderToStaticMarkup(<RowCodeBadge marks={{ roles: [image(readiness)] }} />).replace(
        /data-symbol="[^"]*"|aria-label="[^"]*"|title="[^"]*"/g,
        ""
      )
    );
    expect(new Set(shapes).size).toBe(3);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testTheReadinessCircleFollowsTheSetting
  it("follows the readiness switch", () => {
    expect(CodeReadinessDisplay.showsReadiness()).toBe(true);
    let told = 0;
    const stop = CodeReadinessDisplay.observe(() => {
      told += 1;
    });
    CodeReadinessDisplay.set(false);
    expect(told).toBe(1);
    for (const role of [image("mechanical"), image("complete")]) {
      expect(codeBadgeSymbol(role)).toBe(CodeReadinessDisplay.plainSymbol);
      const badge = rowCodeBadge({ roles: [role] });
      // The image's row still says an analysis is stored, with no grade in the words.
      expect(badge).toBeDefined();
      expect(badge?.label).not.toContain("review");
    }
    for (const readiness of CODE_READINESS) {
      expect(codeBadgeSymbol(moduleRow(readiness))).toBeUndefined();
      // The module's row wears no code mark.
      expect(rowCodeBadge({ roles: [moduleRow(readiness)] })).toBeUndefined();
    }

    CodeReadinessDisplay.set(true);
    for (const readiness of CODE_READINESS) {
      expect(codeBadgeSymbol(image(readiness))).toBe(CODE_READINESS_SYMBOL[readiness]);
      expect(codeBadgeSymbol(moduleRow(readiness))).toBe(CODE_READINESS_SYMBOL[readiness]);
    }
    expect(rowCodeBadge({ roles: [image("partial")] })?.label).toContain("review");
    expect(codeBadgeSymbol({ kind: "partlyProtected" })).toBeUndefined();
    stop();
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testTheBadgeOnAModuleFileSaysItIsTheModule
  it("says on a module's file that the file is the module", () => {
    const badge = rowCodeBadge({ roles: [moduleRow("complete")] });
    expect(badge?.label).toBe(roleTooltip(moduleRow("complete")));
    expect(badge?.label).not.toBe(roleTooltip(image("complete")));
    for (const readiness of CODE_READINESS)
      expect(roleMark(moduleRow(readiness))).toBe("codeAnalysis");
  });
});

describe("the origin", () => {
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testTheOriginIsAFramedWordAfterTheCodeBadge
  it("is a framed word, dashed where it was inferred", () => {
    const established: ModuleOrigin = {
      category: "edk2_modified",
      confidence: "established",
      vendor: "Insyde",
    };
    const html = renderToStaticMarkup(<ToolPanelOriginBadge origin={established} />);
    expect(html).toContain(">EDK2*</span>");
    expect(html).not.toContain("data-inferred");
    expect(originBadgeToolTip(established)).toContain("Insyde");

    const inferred: ModuleOrigin = { category: "vendor", confidence: "inferred", vendor: "Lenovo" };
    const dashed = renderToStaticMarkup(<ToolPanelOriginBadge origin={inferred} />);
    expect(dashed).toContain(">Lenovo</span>");
    expect(dashed).toContain('data-inferred=""');

    // Unknown draws nothing, nor does a row with no origin.
    expect(renderToStaticMarkup(<ToolPanelOriginBadge origin={{ category: "unknown" }} />)).toBe(
      ""
    );
    expect(renderToStaticMarkup(<ToolPanelOriginBadge origin={undefined} />)).toBe("");
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testEachCategoryHasItsWord
  it("has a word for each category", () => {
    expect(
      (["edk2", "edk2_modified", "amd", "intel", "vendor", "unknown"] as const).map((category) =>
        originBadgeWord({ category, confidence: "established" })
      )
    ).toEqual(["EDK2", "EDK2*", "AMD", "Intel", "Vendor", undefined]);
  });
});
