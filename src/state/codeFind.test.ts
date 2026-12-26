import { afterEach, describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { textQuery } from "@/core/find/textFindContent";
import { L } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import {
  clearCodeFindHistory,
  codeFindHistoryStore,
  mostRecentCodeQuery,
  recordCodeFindHistory,
  recordCodeQuery,
} from "@/state/codeFindHistory";
import { noticeStore } from "@/state/noticeStore";
import type { SurfaceId } from "@/state/paneId";
import {
  barFor,
  closeSearch,
  codeFindCount,
  editQuery,
  openSearch,
  pickCodeQuery,
  runSearch,
  searchStore,
  setCaseSensitive,
  setSearchedCode,
  setWholeWord,
  showSearchInFunctions,
  showsSearchableCode,
  stageCodeSelection,
  stepSearch,
} from "@/state/searchStore";
import { CodePaneController } from "@/ui/code/codePaneController";
import { codeMenuRows } from "@/ui/search/patternMenu";

declare const setTimeout: (callback: (value?: unknown) => void, ms?: number) => unknown;

/**
 * The Find bar over a code pane: Return and ⌘G find in the C of the function on screen, step
 * through it and wrap; the count follows; the code keeps its own recent queries.
 */

const SURFACE = "part:code" as SurfaceId;

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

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
    ],
  });

/** Upstream's `codeTab`: a code pane on a surface, its bar opened. */
function codeTab(): CodePaneController {
  const code = new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(artifact()), teModule())
  );
  code.selectFunction(0);
  setSearchedCode(SURFACE, code);
  openSearch(SURFACE);
  return code;
}

async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`never: ${what}`);
}

/** Types into the bar and presses Return. */
function press(text: string, direction: "forward" | "backward" = "forward"): void {
  editQuery(text, SURFACE);
  runSearch(text, direction, SURFACE);
}

const bar = () => barFor(searchStore.getSnapshot(), SURFACE);

afterEach(() => {
  closeSearch(SURFACE);
  setSearchedCode(SURFACE, undefined);
  setCaseSensitive(false, SURFACE);
  setWholeWord(false, SURFACE);
  clearCodeFindHistory();
});

describe("the Find bar over code", () => {
  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testTheBarOfACodeTabStandsOverTheCode
  it("stands over the code", () => {
    const code = codeTab();
    expect(bar().open).toBe(true);
    expect(code.isFindBarShown).toBe(true);
    expect(searchStore.getSnapshot().codeSurfaces[SURFACE]).toBe(true);
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testReturnAndFindNextStepThroughTheCAndWrap
  it("finds with Return, steps with Find Next and wraps", async () => {
    const code = codeTab();
    setWholeWord(true, SURFACE);
    press("Status");
    await waitUntil(() => code.findSelection === "Status", "on the first match");
    await waitUntil(() => codeFindCount(code.finder) === L("%1$@ of %2$@", "1", "4"), "the count");
    expect(codeFindHistoryStore.getSnapshot()[0]?.pattern).toBe("Status");

    for (let ordinal = 2; ordinal <= 4; ordinal += 1) {
      stepSearch("forward", SURFACE);
      await waitUntil(
        () => codeFindCount(code.finder) === L("%1$@ of %2$@", `${ordinal}`, "4"),
        `step to ${ordinal}`
      );
    }
    stepSearch("forward", SURFACE);
    await waitUntil(
      () => codeFindCount(code.finder) === L("%1$@ of %2$@", "1", "4"),
      "wrapped to the first"
    );
    expect(code.findSelection).toBe("Status");
    expect(noticeStore.getSnapshot().current).toBeDefined();
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testNothingFoundIsSaidInTheCount
  it("says Not Found in the count", async () => {
    const code = codeTab();
    press("NoSuchName");
    await waitUntil(() => codeFindCount(code.finder) === L("Not found"), "not found");
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testASearchThatFindsNothingLetsTheOldMatchGo
  it("lets the old match go when a search finds nothing", async () => {
    const code = codeTab();
    press("status");
    await waitUntil(() => code.findSelection === "Status", "found, case folded");
    setCaseSensitive(true, SURFACE);
    press("status");
    await waitUntil(() => codeFindCount(code.finder) === L("Not found"), "not found");
    expect(code.findSelection).toBeUndefined();
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testDoneTakesTheBarAway
  it("goes with Done, and the showing with it", async () => {
    const code = codeTab();
    press("Read");
    await waitUntil(() => code.findSelection === "Read", "found");
    closeSearch(SURFACE);
    expect(bar().open).toBe(false);
    expect(code.isFindBarShown).toBe(false);
    expect(code.finder.highlightedMatches).toBeUndefined();
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testUseSelectionForFindTakesTheSelectedC
  it("takes the selected C for Use Selection for Find", async () => {
    const code = codeTab();
    press("Check");
    await waitUntil(() => code.findSelection === "Check", "found");
    editQuery("something else", SURFACE);
    expect(stageCodeSelection(SURFACE)).toBe(true);
    expect(bar().query).toBe("Check");
  });
});

describe("the code's recent queries", () => {
  // @upstream ByteRipperTests/CodeFindBarProfileTests.swift#CodeFindBarProfileTests.testCodeKeepsItsOwnRecents
  it("are the code's own", async () => {
    const code = codeTab();
    setWholeWord(true, SURFACE);
    press("Status");
    await waitUntil(() => code.findSelection === "Status", "found");
    expect(codeFindHistoryStore.getSnapshot()).toEqual([
      { pattern: "Status", caseSensitive: false, wholeWord: true },
    ]);
    expect(searchStore.getSnapshot().history.map((entry) => entry.pattern)).not.toContain("Status");
    const rows = codeMenuRows(codeFindHistoryStore.getSnapshot());
    expect(rows.some((row) => row.kind === "entry" && row.pattern === "Status")).toBe(true);
    expect(rows.some((row) => row.kind === "command" && row.key === "manageFavorites")).toBe(false);
  });

  // @upstream ByteRipperTests/CodeFindBarProfileTests.swift#CodeFindBarProfileTests.testPickingARecentLoadsItsRulesAndRunsIt
  it("load their rules and run when picked", async () => {
    const code = codeTab();
    pickCodeQuery({ pattern: "Read", caseSensitive: true, wholeWord: true }, SURFACE);
    expect(bar().query).toBe("Read");
    expect(bar().caseSensitive).toBe(true);
    expect(bar().wholeWord).toBe(true);
    await waitUntil(() => code.findSelection === "Read", "ran");
    // A pick records nothing: the history is what was typed.
    expect(codeFindHistoryStore.getSnapshot()).toEqual([]);
  });

  // @upstream ByteRipperTests/CodeFindBarProfileTests.swift#CodeFindBarProfileTests.testOpeningOffersTheLastCodeQuery
  it("offer the last code query on opening", () => {
    recordCodeQuery({ pattern: "gBS", caseSensitive: false, wholeWord: false });
    codeTab();
    expect(bar().query).toBe("gBS");
  });

  it("keep one entry per text, the latest rules winning", () => {
    const first = recordCodeFindHistory([], {
      pattern: "A",
      caseSensitive: false,
      wholeWord: false,
    });
    const again = recordCodeFindHistory(first, {
      pattern: "A",
      caseSensitive: true,
      wholeWord: true,
    });
    expect(again).toEqual([{ pattern: "A", caseSensitive: true, wholeWord: true }]);
    expect(
      recordCodeFindHistory(again, { pattern: "A", caseSensitive: true, wholeWord: true })
    ).toBe(again);
  });
});

describe("Find in All Functions", () => {
  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testFindInAllFunctionsSearchesWithTheBarsPattern
  it("searches every function with the bar's pattern", async () => {
    const code = codeTab();
    editQuery("Status", SURFACE);
    showSearchInFunctions(SURFACE);
    expect(code.showsSearchTab).toBe(true);
    // One pattern for the function and for every function.
    expect(code.searchTabQuery.text).toBe("Status");
    expect(code.searchFieldFocus).toBe(1);
    // Return in the field: a search to be kept once it finds.
    const query = textQuery("Status", false, false);
    code.searchToRecord = query;
    code.searchAllFunctions(query);
    await waitUntil(() => code.searchItems.length > 0, "listed");
    expect(code.searchItems[0]?.name).toBe("First");
    // A row per occurrence, four on one line.
    expect(code.searchItems[0]?.hits.length).toBe(4);
    await waitUntil(() => mostRecentCodeQuery()?.pattern === "Status", "kept");
  });

  // @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.showSearchInFunctions
  it("takes the selected C first, and the last code search into an empty field", () => {
    const code = codeTab();
    code.selectInC({ start: 9, length: 4 });
    editQuery("Check", SURFACE);
    showSearchInFunctions(SURFACE);
    expect(code.searchTabQuery.text).toBe("Read");

    closeSearch(SURFACE);
    const other = codeTab();
    closeSearch(SURFACE);
    recordCodeQuery({ pattern: "Old", caseSensitive: false, wholeWord: false });
    showSearchInFunctions(SURFACE);
    expect(other.searchTabQuery.text).toBe("Old");
    // What the field holds stays.
    other.setSearchTabQuery({ text: "Mine" });
    showSearchInFunctions(SURFACE);
    expect(other.searchTabQuery.text).toBe("Mine");
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testTheBarsPatternIsTheSearchTabs
  it("puts the bar's pattern in the Search tab's field", async () => {
    const code = codeTab();
    showSearchInFunctions(SURFACE);
    press("Check");
    expect(code.searchTabQuery.text).toBe("Check");
  });

  // @upstream ByteRipperTests/CodeFindBarTests.swift#CodeFindBarTests.testFindInAllFunctionsIsOffOverADump
  it("is off over a dump", () => {
    expect(showsSearchableCode(SURFACE)).toBe(false);
    codeTab();
    expect(showsSearchableCode(SURFACE)).toBe(true);
  });
});
