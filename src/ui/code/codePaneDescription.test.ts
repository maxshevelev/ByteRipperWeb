import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * The module's description in the code pane: the book that shows it in place of the code, its
 * sections, its links to the code and the way back.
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

/** Upstream's long caller: FUN_00000220 calls `entry` at 0x300. */
const ARTIFACT = JSON.stringify({
  script_version: 2,
  ghidra: "12.1.2",
  program: { image_base: "0x0" },
  functions: [
    {
      entry: "0x220",
      name: "FUN_00000220",
      c: "void FUN_00000220(void)\n{\n  entry();\n}\n",
      instructions: [
        { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
        {
          address: "0x221",
          bytes: "E8 00",
          mnemonic: "CALL",
          text: "CALL 0x00000300",
          references: [{ to: "0x300", type: "UNCONDITIONAL_CALL" }],
        },
      ],
    },
    {
      entry: "0x300",
      name: "entry",
      c: "void entry(void)\n{\n}\n",
      instructions: [{ address: "0x300", bytes: "C3", mnemonic: "RET", text: "RET" }],
    },
  ],
});

const SAMPLE = `# CpuPei

Initialises the **CPU** in PEI; *probably* AMD's.

## Interfaces

| Interface | Kind |
|---|---|
| gEfiPeiStallPpiGuid | consumes |

## Flow

1. [The caller](0x220) runs first.
   - then \`entry\` returns
2. See <https://example.com> and [a file](notes.md).`;

/** A pane on `entry`, its description scrolled where the test says. */
function describedPane(): { view: CodePaneController; scroll: { y: number } } {
  const view = new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(ARTIFACT), teModule())
  );
  view.selectFunction(1);
  const scroll = { y: 0 };
  view.readDescriptionScroll = () => scroll.y;
  return { view, scroll };
}

describe("the module's description", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDescriptionIsDrawnWithItsLinks
  it("is drawn with its table, its list's markers and its links", () => {
    const { view } = describedPane();
    view.setModuleDescription(SAMPLE);
    view.showDescription(true);
    expect(view.showsDescription).toBe(true);
    expect(view.showsC).toBe(true);
    const text = view.description.shownText;
    expect(text.startsWith("CpuPei\nInitialises the CPU in PEI")).toBe(true);
    expect(text.includes("|")).toBe(false);
    expect(text.includes("1.\tThe caller runs first.")).toBe(true);
    const cell = view.description.document.paragraphs.find((each) =>
      each.runs.some((run) => run.text === "gEfiPeiStallPpiGuid")
    );
    expect(cell?.cell).toBeDefined();
    const linkAt = (words: string) => view.description.linkAt(text.indexOf(words))?.link;
    const caller = linkAt("The caller");
    expect(caller?.kind === "code" ? caller.address.description : undefined).toBe("0x220");
    const entry = linkAt("entry");
    expect(entry?.kind === "code" ? entry.address.description : undefined).toBe("0x300");
    const web = linkAt("https://example.com");
    expect(web?.kind === "web" ? new URL(web.url).host : undefined).toBe("example.com");
    expect(linkAt("a file")).toBeUndefined();
    expect(view.description.placeholderText).toBe("");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAModuleWithoutADescriptionSaysSo
  it("says when the module has none", () => {
    const { view } = describedPane();
    view.showDescription(true);
    expect(view.description.placeholderText).toBe("");
    view.setModuleDescription(undefined);
    expect(view.description.placeholderText.startsWith("No description of this module yet")).toBe(
      true
    );
    expect(view.description.shownText).toBe("");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADescriptionWithoutHeadingsHasNoSectionColumn
  it("has no column of sections without headings", () => {
    const { view } = describedPane();
    view.setModuleDescription("Only a paragraph.");
    view.showDescription(true);
    expect(view.descriptionSectionTitles).toEqual([]);
    expect(view.showsSectionColumn).toBe(false);
    expect(view.headerShowsFunction).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderGoesThroughTheDescriptionsSections
  it("lists its sections beside it, and a section gone to is a step Back returns from", () => {
    const { view, scroll } = describedPane();
    const filler = Array.from({ length: 40 }, (_, at) => `Line ${at} of the section.`).join("\n\n");
    view.setModuleDescription(
      `# Module\n\n${filler}\n\n## How it works\n\n${filler}\n\n## Interfaces\n\n${filler}\n\n### Order\n\nShort.`
    );
    expect(view.headerShowsFunction).toBe(true);
    expect(view.showsSectionColumn).toBe(false);

    view.showDescription(true);
    expect(view.headerShowsFunction).toBe(false);
    expect(view.showsSectionColumn).toBe(true);
    expect(view.descriptionSectionTitles).toEqual(["How it works", "Interfaces", "Order"]);

    // The view scrolls where it is asked; the section's heading flashes.
    view.goToDescriptionSection(1);
    expect(view.descriptionScroll).toMatchObject({ kind: "section", index: 1 });
    expect(view.lastFlash?.kind).toBe("description");
    scroll.y = 900;
    view.goToDescriptionSection(2);
    expect(view.descriptionScroll).toMatchObject({ kind: "section", index: 2 });
    scroll.y = 1400;

    view.goBack();
    expect(view.showsDescription).toBe(true);
    expect(view.descriptionScroll).toMatchObject({ kind: "offset", y: 900 });

    view.showDescription(false);
    expect(view.headerShowsFunction).toBe(true);
    expect(view.showsSectionColumn).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testALinkInTheDescriptionLeadsToTheCodeAndBackReturns
  it("leads to the code by a link, and Back returns to it where it was scrolled", () => {
    const { view, scroll } = describedPane();
    view.setModuleDescription(`${SAMPLE}${"\n\nMore words.".repeat(60)}`);
    view.showDescription(true);
    scroll.y = 40;
    const at = view.description.shownText.indexOf("The caller");
    expect(view.followDescriptionLink(at)).toBe(true);
    expect(view.showsDescription).toBe(false);
    expect(view.showsC).toBe(true);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");

    view.goBack();
    expect(view.showsDescription).toBe(true);
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.descriptionScroll).toMatchObject({ kind: "offset", y: 40 });
    // The link followed flashes on the way back.
    expect(view.lastFlash).toMatchObject({
      kind: "description",
      range: { start: at, length: "The caller".length },
    });
    view.goForward();
    expect(view.showsDescription).toBe(false);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheCarriedHistoryKeepsTheDescriptionOnScreen
  it("is kept on screen by a carried history, scrolled where it was, when its text comes later", () => {
    const long = `${SAMPLE}${"\n\nMore words.".repeat(60)}`;
    const { view: first, scroll } = describedPane();
    first.setModuleDescription(long);
    first.showDescription(true);
    scroll.y = 40;
    const carried = first.carriedHistory;

    const { view: second } = describedPane();
    second.adoptHistory(carried);
    expect(second.showsDescription).toBe(true);
    second.setModuleDescription(long);
    expect(second.descriptionScroll).toMatchObject({ kind: "offset", y: 40 });
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.takeKeyboard
  it("hands the keyboard to the code a link opened, once it is drawn", () => {
    const { view } = describedPane();
    view.setModuleDescription(SAMPLE);
    view.showDescription(true);
    expect(view.claimsKeyboard()).toBe(false);
    view.followDescriptionLink(view.description.shownText.indexOf("The caller"));
    expect(view.claimsKeyboard()).toBe(true);
    expect(view.claimsKeyboard()).toBe(false);
  });

  it("lets the flash and the section gone to be shown once, not again when drawn anew", () => {
    const { view } = describedPane();
    view.setModuleDescription("# Module\n\n## One\n\nText.\n\n## Two\n\nMore.");
    view.showDescription(true);
    view.goToDescriptionSection(1);
    const ask = view.descriptionScroll;
    // The heading's flash belongs to the ask: the view scrolls to the heading, not to the flash.
    expect(ask?.kind === "section" ? ask.flash : undefined).toBe(view.lastFlash?.serial);
    view.showDescription(false);
    expect(view.lastFlash).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testFollowingTheFunctionOnScreenFromTheDescriptionCanBeUndone
  it("follows the function on screen as a move Back undoes", () => {
    const { view } = describedPane();
    view.setModuleDescription(SAMPLE);
    view.showDescription(true);
    const at = view.description.shownText.indexOf("entry");
    expect(view.followDescriptionLink(at)).toBe(true);
    expect(view.showsDescription).toBe(false);
    expect(view.canGoBack).toBe(true);
    view.goBack();
    expect(view.showsDescription).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testChoosingAFunctionLeavesTheDescription
  it("gives way to the code of a function chosen in the list", () => {
    const { view } = describedPane();
    view.setModuleDescription(SAMPLE);
    view.showDescription(true);
    const row = view.state.functionRows.findIndex(
      (each) => each.kind === "function" && each.index === 0
    );
    view.chooseRow(row);
    expect(view.showsDescription).toBe(false);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBookTogglesTheDescriptionAndCloseEndsIt
  it("is shown and hidden by the book, the code coming back on the side it was left on", () => {
    const { view } = describedPane();
    view.setModuleDescription("# Module\n\nText.");
    view.modeChanged(false);
    expect(view.showsDescription).toBe(false);

    view.clickDescriptionButton();
    expect(view.showsDescription).toBe(true);
    expect(view.headerShowsFunction).toBe(false);

    view.clickDescriptionButton();
    expect(view.showsDescription).toBe(false);
    expect(view.showsC).toBe(false);
    expect(view.headerShowsFunction).toBe(true);

    view.clickDescriptionButton();
    // The round button in its corner closes it.
    view.showDescription(false);
    expect(view.showsDescription).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBookSaysWhetherThereIsADescriptionAndWhetherItIsOpen
  it("is shown by a book that says whether there is one and whether it is open", () => {
    const { view } = describedPane();
    expect(view.hasDescription).toBe(false);
    expect(view.descriptionButtonIsEnabled).toBe(false);
    expect(view.descriptionButtonSymbol).toBe("book.closed");
    view.clickDescriptionButton();
    expect(view.showsDescription).toBe(false);

    view.setModuleDescription("  \n");
    expect(view.descriptionButtonIsEnabled).toBe(false);
    view.setModuleDescription("# Module\n\nText.");
    expect(view.descriptionButtonIsEnabled).toBe(true);
    expect(view.descriptionButtonSymbol).toBe("text.book.closed");

    view.clickDescriptionButton();
    expect(view.showsDescription).toBe(true);
    expect(view.descriptionButtonSymbol).toBe("book");
    view.clickDescriptionButton();
    expect(view.descriptionButtonSymbol).toBe("text.book.closed");

    view.setModuleDescription(undefined);
    expect(view.descriptionButtonIsEnabled).toBe(false);
    expect(view.descriptionButtonSymbol).toBe("book.closed");
  });

  // @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodePaneView.loadModuleDescription
  it("opens on the description for a screen with no place, once read", async () => {
    const { view } = describedPane();
    view.loadModuleDescription(async () => DescriptionTexts.make("# Module\n\nText."), {
      showsC: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.showsDescription).toBe(true);

    // A screen with a place to return to keeps the code; so does the reader's own choice.
    const { view: placed } = describedPane();
    placed.loadModuleDescription(async () => DescriptionTexts.make("# Module"), {
      showsC: true,
      selectedFunction: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(placed.showsDescription).toBe(false);
    expect(placed.hasDescription).toBe(true);

    const { view: chosen } = describedPane();
    chosen.loadModuleDescription(async () => DescriptionTexts.make("# Module"), { showsC: true });
    chosen.modeChanged(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chosen.showsDescription).toBe(false);
  });
});

describe("the description's side of a search", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheDescriptionIsSearchedWhileItIsOpen
  it("searches the description while it is open, its matches drawn there", async () => {
    const { view } = describedPane();
    view.setModuleDescription("# CpuPei\n\nReads the Status of the CPU.");
    view.showDescription(true);
    view.showFindBar();
    view.prepareForFind();
    expect(view.findSide).toBe("description");
    const outcome = await view.finder.find(
      [{ text: "status", caseSensitive: false, wholeWord: false }],
      0,
      "forward"
    );
    expect(outcome.kind).toBe("found");
    for (let tries = 0; tries < 200 && view.finder.matches?.isComplete !== true; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(view.findMatchRangesInDescription().length).toBe(1);
    expect(view.findMatchRangesInC()).toEqual([]);
  });
});

const FIND_ARTIFACT = JSON.stringify({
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

function findPane(shown: AnalysisManifest = manifest()): CodePaneController {
  const view = new CodePaneController(
    shown,
    CodeModel.withModuleBytes(CodeArtifact.fromData(FIND_ARTIFACT), teModule())
  );
  view.selectFunction(0);
  return view;
}

async function waitForSearch(view: CodePaneController): Promise<void> {
  for (let tries = 0; tries < 400 && view.isSearchingAll; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const STATUS = { text: "Status", caseSensitive: true, wholeWord: true };

describe("the Search tab over the description", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheSearchTabSearchesTheDescriptionToo
  it("searches the description with the functions, listed first", async () => {
    const view = findPane();
    view.setModuleDescription("# CpuPei\n\nReads the Status of the CPU.");
    view.searchAllFunctions(STATUS);
    await waitForSearch(view);
    expect(view.searchItems.map((item) => item.name)).toEqual(["CpuPei", "First", "Second"]);
    expect(view.searchItems[0]?.hits.map((hit) => hit.lineText)).toEqual([
      "Reads the Status of the CPU.",
    ]);
    expect(view.searchItems[0]?.detail).toBe(L("Description"));
    expect(view.searchItems[0]?.origin).toBeUndefined();
    expect(view.searchSummary).toBe(
      L("%1$@ results in %2$@ functions and the description", "6", "2")
    );

    // Its occurrence opens the description on the match.
    const hit = view.searchItems[0]?.hits[0];
    expect(hit).toBeDefined();
    if (hit !== undefined) view.openSearchHit({ kind: "description" }, hit);
    expect(view.showsDescription).toBe(true);
    const selected = view.descriptionSelection;
    const text = view.description.shownText;
    expect(
      selected === undefined ? "" : text.slice(selected.start, selected.start + selected.length)
    ).toBe("Status");
    expect(view.descriptionPlateRange).toEqual(selected);
    // A press in the description gives the selection back to the reader.
    view.descriptionPressed();
    expect(view.descriptionSelection).toBeUndefined();

    view.chooseSearchPlaces(2 | 4);
    await waitForSearch(view);
    expect(view.searchItems.map((item) => item.name)).toEqual(["First", "Second"]);
    view.chooseSearchPlaces(1);
    await waitForSearch(view);
    expect(view.searchItems.map((item) => item.name)).toEqual(["CpuPei"]);
    expect(view.searchSummary).toBe(L("1 result in the description"));
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testTheDescriptionRowWearsTheModulesOrigin
  it("puts the module's origin before the description's name", async () => {
    const placed = manifest();
    const view = findPane({
      ...placed,
      reading: { rev: 1, origin: { category: "edk2", confidence: "established" } },
    } as AnalysisManifest);
    view.setModuleDescription("# CpuPei\n\nReads the Status of the CPU.");
    view.searchAllFunctions({ text: "Status", caseSensitive: true, wholeWord: false });
    await waitForSearch(view);
    expect(view.searchItems[0]?.origin?.category).toBe("edk2");
    expect(view.searchItems[0]?.detail).toBe(L("Description"));
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testAnOccurrenceOpensItsFunctionOnTheMatch
  it("gives way to the code for an occurrence in a function", async () => {
    const view = findPane();
    view.searchAllFunctions({ text: "Status", caseSensitive: true, wholeWord: false });
    await waitForSearch(view);
    view.setModuleDescription("# CpuPei");
    await waitForSearch(view);
    view.showDescription(true);
    const first = view.searchItems.find((item) => item.name === "First");
    const hit = first?.hits[0];
    if (first !== undefined && hit !== undefined) view.openSearchHit(first.target, hit);
    expect(view.showsDescription).toBe(false);
    expect(view.selectedFunction?.name).toBe("First");
    const selection = view.cSelection;
    const c = view.cText().text;
    expect(
      selection === undefined ? "" : c.slice(selection.start, selection.start + selection.length)
    ).toBe("Status");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneFindTests.swift#CodePaneFindTests.testADescriptionThatArrivesLaterIsSearched
  it("searches a description that arrives after the search, unless the places leave it out", async () => {
    const view = findPane();
    view.searchAllFunctions(STATUS);
    await waitForSearch(view);
    expect(view.searchItems.map((item) => item.name)).not.toContain("CpuPei");
    view.setModuleDescription("# CpuPei\n\nReads the Status of the CPU.");
    await waitForSearch(view);
    expect(view.searchItems[0]?.name).toBe("CpuPei");

    const narrow = findPane();
    narrow.chooseSearchPlaces(2 | 4);
    narrow.searchAllFunctions(STATUS);
    await waitForSearch(narrow);
    const before = narrow.searchItems.map((item) => item.name);
    narrow.setModuleDescription("# CpuPei\n\nReads the Status of the CPU.");
    await waitForSearch(narrow);
    expect(narrow.searchItems.map((item) => item.name)).toEqual(before);
  });
});
