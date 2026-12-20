import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import type { CodeToken } from "@/core/codeAnalysis/codeSyntax";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { sameSymbol, symbolOf, symbolRanges } from "@/ui/code/codeNavigationRules";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * A name in the code: a click highlights its every occurrence, in the C and in the listing, and
 * Find Next and Find Previous step through them.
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

/** Upstream's `spannedArtifact`: a function with a parameter, a local, a global and a call. */
function spannedArtifact(): string {
  const c =
    "int FUN_00000220(int Count)\n{\n  int Total;\n  Total = Count;\n" +
    "  Total = Total + gValue;\n  entry();\n  return Total;\n}\n";
  const spans: unknown[][] = [];
  const span = (name: string, kind: string, target?: string) => {
    let from = 0;
    for (;;) {
      const found = c.indexOf(name, from);
      if (found < 0) return;
      spans.push([found, name.length, kind, ...(target === undefined ? [] : [target])]);
      from = found + name.length;
    }
  };
  span("Count", "parameter");
  span("Total", "local");
  span("gValue", "global", "0x230");
  span("entry", "function", "0x222");
  span("int", "type");
  return JSON.stringify({
    script_version: 4,
    ghidra: "12.1.2",
    program: { image_base: "0x0" },
    functions: [
      {
        entry: "0x220",
        name: "FUN_00000220",
        c,
        c_spans: spans,
        instructions: [
          { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
          {
            address: "0x221",
            bytes: "E8 00",
            mnemonic: "CALL",
            text: "CALL 0x00000222",
            references: [{ to: "0x222", type: "UNCONDITIONAL_CALL" }],
          },
        ],
      },
      {
        entry: "0x222",
        name: "entry",
        c: "void entry(void)\n{\n}\n",
        instructions: [{ address: "0x222", bytes: "C3", mnemonic: "RET", text: "RET" }],
      },
    ],
  });
}

const pane = () =>
  new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(spannedArtifact()), teModule())
  );

/** Where `name` stands in the C on screen, searched from after `after`. */
function at(view: CodePaneController, name: string, after = ""): number {
  const c = view.cText().text;
  const base = after === "" ? 0 : c.indexOf(after);
  return c.indexOf(name, base);
}

const highlighted = (view: CodePaneController) => {
  const c = view.cText().text;
  return view
    .highlightedRangesInC()
    .map((range) => c.slice(range.start, range.start + range.length));
};

describe("a name's occurrences", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickHighlightsTheNamesOccurrences
  it("highlights a name's every occurrence on a click", () => {
    const view = pane();
    expect(view.clickC(at(view, "Total", "return"), false)).toBe(false);
    expect(view.highlightedSymbol).toEqual({ kind: "variable", name: "Total" });
    expect(highlighted(view)).toEqual(Array(5).fill("Total"));

    expect(view.clickC(at(view, "Count", "Total ="), false)).toBe(false);
    expect(highlighted(view)).toEqual(["Count", "Count"]);

    // ⌘-click on a variable selects its definition.
    expect(view.clickC(at(view, "Total", "return"), true)).toBe(true);
    expect(view.cSelection).toEqual({ start: at(view, "Total"), length: 5 });
    expect(view.clickC(at(view, "Count", "Total ="), true)).toBe(true);
    expect(view.cSelection).toEqual({ start: at(view, "Count"), length: 5 });
    expect(highlighted(view)).toEqual(["Count", "Count"]);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");

    expect(view.clickC(at(view, "int"), false)).toBe(false);
    expect(view.highlightedSymbol).toBeUndefined();
    expect(highlighted(view)).toEqual([]);

    // A plain click on a call highlights it and stays.
    expect(view.clickC(at(view, "entry", "gValue"), false)).toBe(false);
    expect(view.highlightedSymbol).toEqual({
      kind: "target",
      link: { kind: "function", index: 1 },
    });
    expect(highlighted(view)).toEqual(["entry"]);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
    const call = view.listing()[1];
    expect(
      call?.highlighted.map((range) => call.text.slice(range.start, range.start + range.length))
    ).toHaveLength(1);

    // ⌘-click goes there, and a function stays highlighted across the jump.
    expect(view.clickC(at(view, "entry", "gValue"), true)).toBe(true);
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.highlightedSymbol).toEqual({
      kind: "target",
      link: { kind: "function", index: 1 },
    });

    // A local is its function's own: going elsewhere drops it.
    view.goBack();
    expect(view.clickC(at(view, "Total"), false)).toBe(false);
    view.goForward();
    expect(view.highlightedSymbol).toBeUndefined();

    view.goBack();
    expect(view.clickC(at(view, "gValue"), false)).toBe(false);
    expect(highlighted(view)).toEqual(["gValue"]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHighlightedNamesUsesAreSteppedThrough
  it("steps through the highlighted name's uses", () => {
    const view = pane();
    const wraps: boolean[] = [];
    view.onWrapOccurrences = (forward) => wraps.push(forward);
    expect(view.occurrenceCounterText).toBeUndefined();
    expect(view.answersFindNext).toBe(false);

    const c = view.cText().text;
    const last = c.lastIndexOf("Total");
    expect(view.clickC(last, false)).toBe(false);
    expect(view.occurrenceCounterText).toBe("5 of 5");
    expect(view.answersFindNext).toBe(true);

    view.goToOccurrence(true);
    expect(view.cSelection).toEqual({ start: c.indexOf("Total"), length: 5 });
    expect(view.occurrenceCounterText).toBe("1 of 5");
    expect(wraps).toEqual([true]);
    view.goToOccurrence(true);
    expect(view.occurrenceCounterText).toBe("2 of 5");
    view.goToOccurrence(false);
    view.goToOccurrence(false);
    expect(view.cSelection).toEqual({ start: last, length: 5 });
    expect(wraps).toEqual([true, false]);

    view.highlight(undefined);
    expect(view.occurrenceCounterText).toBeUndefined();
    expect(view.answersFindNext).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAStepInTheListingSelectsTheRow
  it("selects the row on a step in the listing", () => {
    const view = pane();
    view.showDecompiledC(false);
    view.highlight({ kind: "target", link: { kind: "function", index: 1 } });
    expect(view.occurrenceCounterText).toBe("1");
    view.goToOccurrence(true);
    expect(view.selectedInstruction?.address.value).toBe(0x221n);
    expect(view.occurrenceCounterText).toBe("1 of 1");
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickListing
  it("highlights a reference clicked in the listing, and clears it on a row without one", () => {
    const view = pane();
    view.showDecompiledC(false);
    const call = view.listing()[1];
    const link = call?.tokens.find((token) => token.link !== undefined)?.link;
    expect(link).toEqual({ kind: "function", index: 1 });
    expect(view.clickListing(link, false, call?.global)).toBe(false);
    expect(view.occurrenceCounterText).toBe("1 of 1");
    expect(view.clickListing(undefined, false, 0)).toBe(false);
    expect(view.highlightedSymbol).toBeUndefined();
  });
});

describe("what a token names", () => {
  // @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeSymbolMatch.symbol
  it("takes a linked name by where it leads, a variable by name, and nothing else", () => {
    const text = "Total gValue g2 int LAB_1";
    const token = (
      start: number,
      length: number,
      kind: CodeToken["kind"],
      link?: CodeToken["link"]
    ) => ({ start, length, kind, link }) as CodeToken;
    expect(symbolOf(token(0, 5, "local"), text)).toEqual({ kind: "variable", name: "Total" });
    const global = token(6, 6, "global", { kind: "function", index: 3 });
    const other = token(13, 2, "global", { kind: "function", index: 3 });
    expect(sameSymbol(symbolOf(global, text), symbolOf(other, text))).toBe(true);
    expect(symbolOf(token(16, 3, "type"), text)).toBeUndefined();
    expect(symbolOf(token(20, 5, "label"), text)).toEqual({
      kind: "named",
      token: "label",
      name: "LAB_1",
    });
    expect(symbolRanges({ kind: "variable", name: "Total" }, [token(0, 5, "local")], text)).toEqual(
      [{ start: 0, length: 5 }]
    );
  });
});

describe("the Code panel's context menus", () => {
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.cMenu
  it("offers Jump to Definition at a call, Show in Dump on data, and Copy on the word", () => {
    const view = pane();
    const call = at(view, "entry", "gValue");
    const onCall = view.cMenu(call);
    expect(onCall?.jump).toEqual({ function: 1, range: { start: call, length: 5 } });
    expect(onCall?.select).toEqual({ start: call, length: 5 });
    expect(onCall?.copy).toBe(true);

    const global = at(view, "gValue");
    expect(view.cMenu(global)?.showInDump).toEqual(expect.objectContaining({ kind: "bytes" }));

    // A word no token covers is selected as a word; the selection clicked stays.
    const word = at(view, "return");
    expect(view.cMenu(word + 2)?.select).toEqual({ start: word, length: 6 });
    const line = { start: word, length: 12 };
    expect(view.cMenu(word + 8, line)?.select).toEqual(line);

    // Off a word, no menu.
    expect(view.cMenu(at(view, "{"))).toBeUndefined();
    // The function's own name leads nowhere: no Jump to Definition there.
    expect(view.cMenu(at(view, "FUN_00000220"))?.jump).toBeUndefined();
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.fill
  it("copies a function's name and switches the call tree's paths from a row", () => {
    const view = pane();
    expect(view.rowMenu(0)?.name).toBe("FUN_00000220");
    expect(view.rowMenu(0)?.paths).toBeUndefined();
    expect(view.copyableFunctionName).toBe("FUN_00000220");
    view.setFunctionOrder("calls");
    const row = view.state.functionRow(0) === undefined ? -1 : 0;
    expect(view.rowMenu(row)?.paths).toBe("only");
    view.showOnlyWay(row);
    expect(view.state.showsOnlyOpenWay).toBe(true);
    expect(view.rowMenu(row)?.paths).toBe("all");
  });
});
