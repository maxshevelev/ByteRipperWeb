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
import { CodePaneController, CodeSearchPlaces } from "@/ui/code/codePaneController";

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

async function waitForSearch(view: CodePaneController): Promise<void> {
  for (let tries = 0; tries < 400 && view.isSearchingAll; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const results = (view: CodePaneController) =>
  view.searchItems.map((item) => ({
    function: item.name,
    lines: item.hits.map((hit) => hit.lineText),
  }));

describe("the Search tab", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheSearchTabListsEveryFunctionsOccurrences
  it("lists every function's occurrences", async () => {
    const view = pane();
    let finished: [string, boolean] | undefined;
    view.onSearchAllFinished = (query, found) => {
      finished = [query.text, found];
    };
    view.searchAllFunctions(textQuery("Status", true, true));
    expect(view.showsSearchTab).toBe(true);
    await waitForSearch(view);
    expect(results(view).map((each) => each.function)).toEqual(["First", "Second"]);
    expect(results(view)[0]?.lines.length).toBe(4);
    expect(results(view)[1]?.lines).toEqual(["return Status;"]);
    expect(view.searchSummary).toBe("5 results in 2 functions");
    expect(finished).toEqual(["Status", true]);

    view.searchAllFunctions(textQuery("NoSuchName"));
    await waitForSearch(view);
    expect(view.searchItems).toEqual([]);
    expect(view.searchSummary).toBe("No results");
    expect(finished?.[1]).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testAnOccurrenceOpensItsFunctionOnTheMatch
  it("opens an occurrence's function on the match", async () => {
    const view = pane();
    view.showDecompiledC(false);
    view.searchAllFunctions(textQuery("Status", true));
    await waitForSearch(view);
    const second = view.searchItems[1];
    if (second === undefined) throw new Error("no second group");
    view.openSearchHit(second.target, second.hits[0]);
    expect(view.selectedFunction?.name).toBe("Second");
    expect(view.showsC).toBe(true);
    expect(view.findSelection).toBe("Status");
    const flash = view.lastFlash;
    expect(flash?.kind === "c" ? flash.range.start : undefined).toBe(7);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testAnOpenedFunctionShowsEveryOccurrenceInGrey
  it("shows every occurrence of an opened function in grey", async () => {
    const view = pane();
    view.searchAllFunctions(textQuery("Status", true, true));
    await waitForSearch(view);
    const [first, second] = view.searchItems;
    if (first === undefined || second === undefined) throw new Error("no groups");
    view.openSearchHit(first.target, undefined);
    expect(painted(view)).toEqual(["Status", "Status", "Status", "Status"]);
    view.openSearchHit(second.target, undefined);
    expect(view.selectedFunction?.name).toBe("Second");
    expect(painted(view).length).toBe(1);

    // An occurrence: it is selected, and the others are grey around it.
    view.openSearchHit(first.target, first.hits[1]);
    expect(view.selectedFunction?.name).toBe("First");
    expect(view.findSelection).toBe("Status");
    expect(view.findPlateRange).toEqual({ start: 17, length: 6 });
    expect(painted(view).length).toBe(3);
    view.openSearchHit(second.target, second.hits[0]);
    expect(view.findPlateRange).toEqual({ start: 7, length: 6 });

    view.searchAllFunctions(textQuery(""));
    expect(painted(view)).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheSearchTabSearchesTheDescriptionToo
  it("narrows the search to the code or the comments, and says when nothing is ticked", async () => {
    const view = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(
        CodeArtifact.fromData(
          JSON.stringify({
            script_version: 2,
            ghidra: "12.1.2",
            program: { image_base: "0x0" },
            functions: [
              {
                entry: "0x220",
                name: "First",
                c: "/* Status here */\nreturn Status;",
                instructions: [
                  { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
                ],
              },
            ],
          })
        ),
        teModule()
      )
    );
    view.selectFunction(0);
    view.searchAllFunctions(textQuery("Status", true));
    await waitForSearch(view);
    expect(results(view)[0]?.lines).toEqual(["/* Status here */", "return Status;"]);
    view.chooseSearchPlaces(CodeSearchPlaces.code);
    await waitForSearch(view);
    expect(results(view)[0]?.lines).toEqual(["return Status;"]);
    expect(painted(view)).toEqual(["Status"]);
    view.chooseSearchPlaces(CodeSearchPlaces.comments);
    await waitForSearch(view);
    expect(results(view)[0]?.lines).toEqual(["/* Status here */"]);
    view.chooseSearchPlaces(0);
    await waitForSearch(view);
    expect(view.searchItems).toEqual([]);
    expect(view.searchSummary).toBe("Tick where to search");
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.listChanged
  it("stands over the lists in place of the Interfaces tab, and gives them back", () => {
    const view = pane();
    view.showInterfacesTab(true);
    view.chooseSearchTab();
    expect(view.showsSearchTab).toBe(true);
    expect(view.showsInterfacesTab).toBe(false);
    expect(view.searchFieldFocus).toBe(1);
    view.showInterfacesTab(true);
    expect(view.showsSearchTab).toBe(false);
  });
});

describe("the Search tab with the screen", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheSearchTabComesBackOnAnotherPane
  it("comes back on another pane, its search run again", async () => {
    const view = pane();
    expect(view.searchRecord()).toBeUndefined();
    view.chooseSearchPlaces(CodeSearchPlaces.code | CodeSearchPlaces.comments);
    view.searchAllFunctions(textQuery("Status", true, true));
    await waitForSearch(view);
    const record = view.searchRecord();
    expect(record).toEqual({
      pattern: "Status",
      caseSensitive: true,
      wholeWord: true,
      scope: "functions",
      places: ["code", "comments"],
    });
    if (record === undefined) throw new Error("no record");

    const next = pane();
    next.restoreSearchTab(record);
    await waitForSearch(next);
    expect(next.showsSearchTab).toBe(true);
    expect(next.searchTabQuery).toEqual(textQuery("Status", true, true));
    expect(next.searchRecord()).toEqual(record);
    expect(results(next).map((each) => each.function)).toEqual(
      results(view).map((each) => each.function)
    );

    const empty = pane();
    empty.restoreSearchTab({
      caseSensitive: false,
      wholeWord: false,
      scope: "description",
      places: ["description"],
    });
    expect(empty.showsSearchTab).toBe(true);
    expect(empty.searchRecord()?.places).toEqual(["description"]);
    view.showSearchTab(false);
    expect(view.searchRecord()).toBeUndefined();
  });

  // @upstream ByteRipperTests/WorkspaceSearchPlacesTests.swift#WorkspaceSearchPlacesTests.testPlacesAreKeptByNameWithTheNearestScope
  it("keeps the places by name with the nearest scope", () => {
    const { all, description, code, comments } = CodeSearchPlaces;
    expect(CodePaneController.searchPlaceNames(all)).toEqual(["description", "code", "comments"]);
    expect(CodePaneController.searchPlaceNames(comments)).toEqual(["comments"]);
    expect(CodePaneController.searchScope(all)).toBe("everywhere");
    expect(CodePaneController.searchScope(description)).toBe("description");
    expect(CodePaneController.searchScope(code)).toBe("functions");
    expect(CodePaneController.searchScope(description | comments)).toBe("everywhere");
    expect(CodePaneController.searchScope(code | comments)).toBe("functions");
    expect(CodePaneController.searchScope(0)).toBe("everywhere");
  });

  // @upstream ByteRipperTests/WorkspaceSearchPlacesTests.swift#WorkspaceSearchPlacesTests.testPlacesComeBackAndAnOldScopeReadsAsItsPlaces
  it("reads the places back, and an old scope as its places", () => {
    const places = (scope: string, names: string[] | undefined) =>
      CodePaneController.searchPlaces({
        pattern: "x",
        caseSensitive: false,
        wholeWord: false,
        scope,
        places: names,
      });
    const { all, description, code, comments } = CodeSearchPlaces;
    expect(places("functions", ["description", "comments"])).toBe(description | comments);
    expect(places("everywhere", [])).toBe(0);
    expect(places("everywhere", undefined)).toBe(all);
    expect(places("functions", undefined)).toBe(code | comments);
    expect(places("description", undefined)).toBe(description);
    expect(places("something else", undefined)).toBe(all);
  });
});
