import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController } from "@/ui/code/codePaneController";
import { CodeReviewReadinessBar } from "@/ui/code/codeReviewReadiness";

/**
 * The readiness strip between the list's switch and the rows: the review's groups, each as wide
 * as its share of the module's functions.
 */

const MODULE = teModule();

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei", kind: "TE" },
  recipe: { id: "code", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-12-21T00:00:00+00:00",
  stats: AnalysisStats.make(),
});

describe("the readiness strip", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodeReadinessBarTests.testTheStripDividesItsWidthByTheCounts
  it("divides its width by the counts", () => {
    expect(CodeReviewReadinessBar.widths([3, 1], 40)).toEqual([30, 10]);
    expect(CodeReviewReadinessBar.widths([1, 1, 2], 40)).toEqual([10, 10, 20]);
    expect(CodeReviewReadinessBar.widths([], 40)).toEqual([]);

    // 552 functions: two of them would be a tenth of a point; each still shows, and the strip is
    // still exactly as wide as its room.
    const widths = CodeReviewReadinessBar.widths([2, 550], 100);
    expect(widths[0]).toBeCloseTo(1, 3);
    expect(widths.reduce((sum, each) => sum + each, 0)).toBeCloseTo(100, 3);
    expect(widths[1]).toBeGreaterThan(widths[0] ?? 0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodeReadinessBarTests.testTheStripSaysItsCountsInWords
  it("says its counts in words", () => {
    const words = CodeReviewReadinessBar.words([
      { group: "full", count: 3 },
      { group: "decompiled", count: 523 },
    ]);
    expect(words).toBe("Fully reviewed 3, Decompiler only 523");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePanelShowsTheStripForTheFunctionsOnly
  it("is shown for the functions only, every group the module has functions in", () => {
    const artifact = CodeArtifact.fromData(
      encodeUtf8(`{"script_version":8,"program":{"image_base":"0x0"},
       "functions":[
        {"entry":"0x100","name":"Done","review_level":"full","instructions":[]},
        {"entry":"0x200","name":"Partly","review_level":"partial","instructions":[]},
        {"entry":"0x300","name":"FUN_00000300","review_level":"decompiled","instructions":[]},
        {"entry":"0x400","name":"FUN_00000400","review_level":"decompiled","instructions":[]},
        {"entry":"0x500","name":"External","review_level":"no_body","instructions":[]}]}`)
    );
    const view = new CodePaneController(manifest(), CodeModel.withModuleBytes(artifact, MODULE));
    expect(view.navigatorReadinessIsShown).toBe(true);
    expect(view.navigatorReadiness.map((each) => each.group)).toEqual([
      "full",
      "partial",
      "decompiled",
      "noBody",
    ]);
    expect(view.navigatorReadiness.map((each) => each.count)).toEqual([1, 1, 2, 1]);

    view.selectList("strings");
    // The strip speaks about the functions.
    expect(view.navigatorReadinessIsShown).toBe(false);
  });
});
