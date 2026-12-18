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
import type { TextFindIndexer } from "@/core/find/textFindContent";
import { textQuery } from "@/core/find/textFindContent";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController } from "@/ui/code/codePaneController";

declare const setTimeout: (callback: (value?: unknown) => void, ms?: number) => unknown;

/**
 * The code panel's side of a search: the search reads the C of the function on screen, and its
 * matches are drawn in the C.
 */

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

/** Upstream's two functions: one that says `Status` four times, one that says it once. */
const artifact = () =>
  JSON.stringify({
    script_version: 2,
    ghidra: "12.1.2",
    program: { image_base: "0x0" },
    functions: [
      {
        entry: "0x220",
        name: "First",
        c: "Status = Read(); Status = Check(Status); return Status;",
        instructions: [{ address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" }],
      },
      {
        entry: "0x355",
        name: "Second",
        c: "return Status;",
        instructions: [{ address: "0x355", bytes: "57", mnemonic: "PUSH", text: "PUSH EDI" }],
      },
    ],
  });

function pane(): CodePaneController {
  const view = new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(artifact()), teModule())
  );
  view.selectFunction(0);
  return view;
}

async function waitForIndex(finder: TextFindIndexer): Promise<void> {
  for (let tries = 0; tries < 200 && finder.matches?.isComplete !== true; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const painted = (view: CodePaneController) => {
  const c = view.cText().text;
  return view.findMatchRangesInC().map((range) => c.slice(range.start, range.start + range.length));
};

describe("the code pane's search", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testASearchShowsTheCInPlaceOfTheListing
  it("shows the C in place of the listing for a search", () => {
    const view = pane();
    view.showDecompiledC(false);
    expect(view.showsC).toBe(false);
    view.showFindBar();
    view.prepareForFind();
    expect(view.showsC).toBe(true);
    expect(view.findSide).toBe("c");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testMatchesAreDrawnInTheCAndTheMatchIsSelected
  it("draws the matches in the C and selects the match", async () => {
    const view = pane();
    view.showFindBar();
    view.prepareForFind();
    const query = textQuery("Status", true, true);
    const outcome = await view.finder.find([query], 0, "forward");
    expect(outcome.kind).toBe("found");
    if (outcome.kind !== "found") return;
    await waitForIndex(view.finder);
    expect(painted(view)).toEqual(Array(4).fill("Status"));
    view.showFindMatch(outcome.range);
    const c = view.cText().text;
    const selection = view.cSelection;
    expect(selection === undefined ? "" : c.slice(selection.start, selection.start + 6)).toBe(
      "Status"
    );
    expect(view.findSelection).toBe("Status");
    expect(view.findPlateRange).toEqual(view.cSelection);
    // The match under the yellow has no grey of its own.
    expect(painted(view)).toHaveLength(3);

    // The selection moved off: the yellow goes.
    view.clickC(0, false);
    view.cSelection = undefined;
    expect(view.findPlateRange).toBeUndefined();
    view.showFindMatch(outcome.range);
    expect(view.findPlateRange).not.toBeUndefined();

    view.hideFindBar();
    expect(view.findPlateRange).toBeUndefined();
    expect(view.findMatchRangesInC()).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testAnotherFunctionIsSearchedAgain
  it("searches another function again", async () => {
    const view = pane();
    view.showFindBar();
    view.prepareForFind();
    const query = textQuery("Status", true, true);
    await view.finder.find([query], 0, "forward");
    await waitForIndex(view.finder);
    expect(view.finder.matches?.total).toBe(4);

    view.selectFunction(1);
    await waitForIndex(view.finder);
    expect(view.finder.matches?.query).toEqual(query);
    expect(view.finder.matches?.total).toBe(1);
    expect(painted(view)).toEqual(["Status"]);
  });

  it("lets go of the match it selected when a search finds nothing", async () => {
    const view = pane();
    view.showFindBar();
    view.prepareForFind();
    const outcome = await view.finder.find([textQuery("Read")], 0, "forward");
    if (outcome.kind !== "found") throw new Error("not found");
    view.showFindMatch(outcome.range);
    expect(view.findSelection).toBe("Read");
    view.dropSelectedFindMatch();
    expect(view.findSelection).toBeUndefined();
    expect(view.findAnchor("forward")).toBe(outcome.range.start);
  });
});
