import { describe, expect, it } from "vitest";
import { indexProblemWords } from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { explanationOfGlobal, explanationOfName } from "@/core/codeAnalysis/codeExplanation";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeNode, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { CodeUsageNames, type CodeUsagePart, CodeUsages } from "@/core/codeAnalysis/codeUsages";
import type { CodeIndexNodes } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import type { CodeIndexSource } from "@/tools/codeAnalysisSource";
import { CodePaneController } from "@/ui/code/codePaneController";
import { CodeReaderState } from "@/ui/code/codeReaderState";

/**
 * The pane reads its reading's code index from the store in the background: a bar says how far
 * it has got, an index that cannot be read is said in the dump bar, a new revision reads only the
 * functions' usages it has not read — and the module's other code, the index's nodes, is listed
 * ahead of the functions and shown as C when chosen.
 */

/** Holds the reads of functions' usages until it is opened. */
class Gate {
  private open = false;
  private waiting: (() => void)[] = [];
  readonly asked: string[][] = [];

  async pass(names: readonly SHA256Digest[]): Promise<void> {
    this.asked.push(names.map((name) => name.hex).sort());
    if (this.open) return;
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  release(): void {
    this.open = true;
    for (const resolve of this.waiting) resolve();
    this.waiting = [];
  }
}

const C = "void ReadLid(void)\n{\n  gPowerState = 1;\n  if (gPowerState != 0) Off();\n}\n";

function indexArtifact(offC = "void Off(void)\n{\n}\n"): CodeArtifact {
  const spans: unknown[][] = [];
  for (let at = C.indexOf("gPowerState"); at !== -1; at = C.indexOf("gPowerState", at + 1)) {
    spans.push([at, "gPowerState".length, "global", "0x80000"]);
  }
  spans.push([C.indexOf("Off"), 3, "function", "0x300"]);
  return CodeArtifact.fromData(
    encodeUtf8(
      JSON.stringify({
        script_version: 13,
        ghidra: "12.2",
        symbols: [
          { address: "0x80000", name: "gPowerState", type: "UINT8", source: "USER_DEFINED" },
        ],
        blocks: [
          { name: "ram", start: "0x80000", end: "0x80FFF", executable: false, initialized: false },
        ],
        functions: [
          {
            entry: "0x220",
            name: "ReadLid",
            c: C,
            c_spans: spans,
            instructions: [{ address: "0x220", bytes: "56", text: "PUSH ESI" }],
          },
          {
            entry: "0x300",
            name: "Off",
            c: offC,
            instructions: [{ address: "0x300", bytes: "C3", text: "RET" }],
          },
        ],
      })
    )
  );
}

const manifest = (name: string): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: {
    sha256: SHA256Digest.of(new Uint8Array(0x1000)),
    size: 0x1000,
    name: "Ec",
    kind: "EC",
  },
  recipe: { id: "code-v13", exporter: 13, ghidra: "12.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8(name)), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-11-30T00:00:00+00:00",
  stats: AnalysisStats.make(),
});

/** The index a store would make of `artifact`, each function's usages named by its C. */
function source(artifact: CodeArtifact, gate: Gate): CodeIndexSource {
  const nodes = CodeNodes.withModuleBytes(artifact, undefined);
  const names = CodeUsageNames.of(artifact, nodes);
  const parts = new Map<string, CodeUsagePart>();
  const functions = artifact.functions.map((fn) => {
    const name = SHA256Digest.of(encodeUtf8(`${fn.entry.value}${fn.c ?? ""}`));
    parts.set(name.hex, CodeUsages.partOfFunction(fn));
    return { entry: fn.entry, usages: name };
  });
  const record: CodeIndexRecord = {
    version: CodeIndexRecord.currentVersion,
    artifact: SHA256Digest.of(new Uint8Array()),
    registry: "none",
    functions,
    nodes: SHA256Digest.of(encodeUtf8("nodes")),
  };
  const indexNodes: CodeIndexNodes = {
    version: CodeIndexRecord.currentVersion,
    nodes,
    usages: CodeUsages.partOfNodes(nodes, names),
  };
  return {
    record: async () => record,
    nodes: async () => indexNodes,
    parts: async (asked) => {
      await gate.pass(asked);
      const wanted = new Set(asked.map((name) => name.hex));
      return new Map([...parts].filter(([name]) => wanted.has(name)));
    },
  };
}

/** A source that cannot be read, saying so in `words`. */
const unreadable = (words: string): CodeIndexSource => ({
  record: () => Promise.reject(new Error(words)),
  nodes: () => Promise.reject(new Error(words)),
  parts: async () => new Map(),
});

const OLDER = indexProblemWords(new CodeAnalysisError({ kind: "objectMissing", text: "a" }));

function pane(artifact: CodeArtifact = indexArtifact()): CodePaneController {
  const view = new CodePaneController(
    manifest("a"),
    CodeModel.withModuleBytes(artifact, new Uint8Array(0x1000))
  );
  view.workShownAfter = 0;
  return view;
}

async function settled(view: CodePaneController): Promise<void> {
  for (let tries = 0; view.isIndexing; tries++) {
    if (tries > 500) throw new Error("the index was never taken in");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const global = { kind: "global", address: new CodeAddress(0x80000n) } as const;

/** The usages the tab lists: each category, its places and their lines. */
const usageResults = (view: CodePaneController) =>
  view.usageCategories.map((category) => ({
    category: category.title,
    places: category.groups.map((group) => ({
      name: group.name,
      lines: group.hits.map((hit) => hit.lineText),
    })),
  }));

/** The badge and the name in place of the search field. */
const usageToken = (view: CodePaneController) =>
  view.usageName === undefined ? undefined : `Usages: ${view.usageName}`;

const added: CodeNode = {
  kind: "type",
  name: "AAA_NEW",
  c: "typedef UINT8 AAA_NEW;",
  level: "full",
  gaps: [],
  address: undefined,
};

describe("the code index", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testShowUsagesWaitsForTheIndexAndTheBarSaysItIsBeingRead
  it("lists Show Usages once the index is in, the bar saying it is being read", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    const gate = new Gate();
    view.indexSource = source(artifact, gate);
    expect(view.isIndexing).toBe(true);
    expect(view.shownWork?.words).toBe("Loading index…");
    // No node is made here.
    expect(view.state.nodes.nodes).toEqual([]);

    view.showUsages([global], "gPowerState");
    expect(usageToken(view)).toBe("Usages: gPowerState");
    // Nothing listed before the index is here.
    expect(usageResults(view)).toEqual([]);
    expect(view.searchSummary).toBe("Loading index…");

    gate.release();
    await settled(view);
    expect(view.shownWork).toBeUndefined();
    expect(usageResults(view).map((each) => each.category)).toEqual([
      "Defined",
      "Written by",
      "Read by",
    ]);
    expect(usageResults(view)[0]?.places[0]?.name).toBe("Variables");
    // The nodes are the index's.
    expect(view.state.nodes.nodes.length).toBeGreaterThan(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testAnIndexThatCannotBeReadIsSaidInTheDumpBar
  it("says in the dump bar that the index cannot be read", async () => {
    const view = pane();
    view.indexSource = unreadable(OLDER);
    await settled(view);
    expect(view.shownProblem).toBe("No code index: the analysis server is older than this app.");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testAnIndexOfAnotherVersionSaysSo
  it("says an index of another version so", () => {
    expect(
      indexProblemWords(
        new CodeAnalysisError({
          kind: "indexVersion",
          found: 1,
          expected: CodeIndexRecord.currentVersion,
        })
      )
    ).toBe(
      "No code index: the analysis server and this app are of different versions. Update the older of the two."
    );
  });

  // @web-only the shell says what a page may be told; upstream's panel reads the store itself
  it("says why an object of the index does not decode, and nothing of a copy", () => {
    expect(
      indexProblemWords(
        new CodeAnalysisError({
          kind: "objectUnreadable",
          text: "ab",
          type: "CodeIndexNodes",
          reason: "why",
        })
      )
    ).toBe("The code index could not be read: object ab cannot be read as CodeIndexNodes: why");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testAnIndexThatFailedIsReadWhenTheServerAnswers
  it("reads an index that failed when the server answers, and keeps one taken in", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    view.indexSource = unreadable(OLDER);
    await settled(view);
    expect(view.shownProblem).toBeDefined();
    const gate = new Gate();
    gate.release();
    view.readIndexAgain(source(artifact, gate));
    await settled(view);
    expect(view.shownProblem).toBeUndefined();
    expect(view.state.nodes.nodes.length).toBeGreaterThan(0);
    view.readIndexAgain(unreadable(OLDER));
    expect(view.isIndexing).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testAServerThatAnswersDuringAFailingReadIsAskedAfterIt
  it("asks a server that answers during a failing read after it", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    const failing = new Gate();
    view.indexSource = {
      record: async (asked) => {
        await failing.pass([asked]);
        throw new Error(OLDER);
      },
      nodes: () => Promise.reject(new Error(OLDER)),
      parts: async () => new Map(),
    };
    const gate = new Gate();
    gate.release();
    view.readIndexAgain(source(artifact, gate));
    failing.release();
    await settled(view);
    await settled(view);
    expect(view.shownProblem).toBeUndefined();
    expect(view.state.nodes.nodes.length).toBeGreaterThan(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testANewRevisionReadsOnlyTheUsagesItHasNotRead
  it("reads in a new revision only the usages it has not read", async () => {
    const first = indexArtifact();
    const view = pane(first);
    const gate = new Gate();
    gate.release();
    view.indexSource = source(first, gate);
    await settled(view);
    expect(gate.asked[0]?.length).toBe(2);

    const second = indexArtifact("void Off(void)\n{\n  return;\n}\n");
    view.adoptReading(manifest("b"), CodeModel.withModuleBytes(second, undefined));
    view.indexSource = source(second, gate);
    await settled(view);
    expect(gate.asked.length).toBe(2);
    expect(gate.asked[1]?.length).toBe(1);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testANodeTheNewIndexLacksGivesTheFunctionsCBack
  it("gives the function's C back when the new index lacks the node", () => {
    const view = pane();
    view.indexNowForTests();
    const variables = view.state.nodes.nodes.findIndex((node) => node.kind === "variable");
    expect(variables).toBeGreaterThanOrEqual(0);
    view.selectFunction(0);
    view.selectNode(variables);
    expect(view.cText().text).toContain("UINT8 gPowerState");
    view.indexNowForTests(CodeNodes.make([], new Set()));
    expect(view.state.node).toBeUndefined();
    expect(view.cText().text).toContain("ReadLid");
  });

  // With the node goes what it did to the bar: the ASM/C switch is back, and so is the listing the
  // reader had chosen before it.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testANodeTheNewIndexLacksGivesTheModeSwitchBack
  it("gives the ASM/C switch back when the new index lacks the node", () => {
    const view = pane();
    view.indexNowForTests();
    const variables = view.state.nodes.nodes.findIndex((node) => node.kind === "variable");
    expect(variables).toBeGreaterThanOrEqual(0);
    view.selectFunction(0);
    view.showDecompiledC(false);
    view.selectNode(variables);
    expect(view.modeControlHidden, "a node has only C").toBe(true);
    view.indexNowForTests(CodeNodes.make([], new Set()));
    expect(view.state.node).toBeUndefined();
    expect(view.modeControlHidden).toBe(false);
    expect(view.showsC, "the ASM the reader had chosen").toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testBackReturnsToTheSameNodeAfterANewIndexRenumbersThem
  it("goes Back to the same node after a new index numbers them otherwise", () => {
    const view = pane();
    view.indexNowForTests();
    const nodes = view.state.nodes;
    const variables = nodes.nodes.findIndex((node) => node.kind === "variable");
    view.state.showOrder("groups");
    view.selectFunction(0);
    view.chooseRow(view.state.rowOfNode(variables) ?? -1);
    expect(view.state.node).toBe(variables);
    view.chooseRow(view.state.rowOfFunction(1) ?? -1);
    expect(view.state.function).toBe(1);
    view.indexNowForTests(
      CodeNodes.make([added, ...nodes.nodes], nodes.registerNames, nodes.groups)
    );
    view.goBack();
    const node = view.state.node;
    expect(node).toBeDefined();
    expect(view.state.nodes.nodes[node ?? -1]?.name).toBe(nodes.nodes[variables]?.name);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testUsagesListedBeforeANewIndexOpenTheSameNode
  it("opens the same node from usages listed before a new index", () => {
    const view = pane();
    view.indexNowForTests();
    const nodes = view.state.nodes;
    view.showUsages([global], "gPowerState");
    view.indexNowForTests(
      CodeNodes.make([added, ...nodes.nodes], nodes.registerNames, nodes.groups)
    );
    const defined = view.usageCategories[0]?.groups[0];
    if (defined === undefined) throw new Error("nothing defined");
    view.openSearchHit(defined.target, undefined);
    const node = view.state.node;
    expect(node).toBeDefined();
    expect(view.state.nodes.nodes[node ?? -1]?.kind).toBe("variable");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testAReaderOnANodeStaysOnItInTheNextReading
  it("keeps a reader on a node on it in the next reading, Back leading where it led", () => {
    const view = pane();
    view.indexNowForTests();
    const nodes = view.state.nodes;
    const variables = nodes.nodes.findIndex((node) => node.kind === "variable");
    view.state.showOrder("groups");
    view.selectFunction(1);
    view.chooseRow(view.state.rowOfFunction(0) ?? -1);
    view.chooseRow(view.state.rowOfNode(variables) ?? -1);
    expect(view.state.node).toBe(variables);
    const history = view.carriedHistory;
    const second = indexArtifact("void Off(void)\n{\n  return;\n}\n");
    view.adoptReading(manifest("b"), CodeModel.withModuleBytes(second, new Uint8Array(0x1000)));
    view.selectFunction(0);
    view.adoptHistory(history);
    view.indexNowForTests(
      CodeNodes.make([added, ...nodes.nodes], nodes.registerNames, nodes.groups)
    );
    const node = view.state.node;
    expect(node, "still on the node").toBeDefined();
    expect(view.state.nodes.nodes[node ?? -1]?.name).toBe(nodes.nodes[variables]?.name);
    view.goBack();
    expect(view.state.node).toBeUndefined();
    expect(view.state.function).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testUsagesOnScreenWaitForTheNextReadingsIndex
  it("lists usages on screen again from the next reading's index", async () => {
    const first = indexArtifact();
    const view = pane(first);
    const gate = new Gate();
    gate.release();
    view.indexSource = source(first, gate);
    await settled(view);
    view.showUsages([global], "gPowerState");
    expect(usageResults(view)).not.toEqual([]);
    const second = indexArtifact("void Off(void)\n{\n  return;\n}\n");
    view.adoptReading(manifest("b"), CodeModel.withModuleBytes(second, new Uint8Array(0x1000)));
    // Nothing listed by the old numbering.
    expect(usageResults(view)).toEqual([]);
    expect(usageToken(view)).toBe("Usages: gPowerState");
    view.indexSource = source(second, gate);
    await settled(view);
    expect(usageResults(view).map((each) => each.category)).toEqual([
      "Defined",
      "Written by",
      "Read by",
    ]);
  });
});

/** FUN_00000220 calls entry; entry's C names itself in its signature. */
function selfNamedArtifact(): CodeArtifact {
  return CodeArtifact.fromData(
    encodeUtf8(
      JSON.stringify({
        script_version: 4,
        ghidra: "12.1.2",
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x220",
            name: "FUN_00000220",
            c: "void FUN_00000220(void)\n{\n  entry();\n}\n",
            c_spans: [
              [5, 12, "function", "0x220"],
              [28, 5, "function", "0x222"],
            ],
            instructions: [
              {
                address: "0x220",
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
            callers: ["0x220"],
            c: "void entry(void)\n{\n}\n",
            c_spans: [
              [5, 5, "function", "0x222"],
              [0, 4, "type"],
            ],
            instructions: [{ address: "0x222", bytes: "C3", mnemonic: "RET", text: "RET" }],
          },
        ],
      })
    )
  );
}

describe("a function's name", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionsNameOffersShowUsages
  it("offers Show Usages in the C and in the header", () => {
    const view = pane(selfNamedArtifact());
    view.indexNowForTests();
    view.selectFunction(1);
    const c = view.cText().text;
    const own = view.cMenu(c.indexOf("entry"));
    expect(own?.jump).toBeUndefined();
    expect(own?.usages).toEqual({
      kind: "now",
      subject: { kind: "function", address: new CodeAddress(0x222n) },
      name: "entry",
    });
    // The name under the pointer is selected.
    expect(own?.select).toEqual({ start: c.indexOf("entry"), length: 5 });
    const word = view.cMenu(c.indexOf("void"));
    expect(word?.usages).toBeUndefined();
    expect(word?.copy).toBe(true);
    // Nothing to offer off a word.
    expect(view.cMenu(c.indexOf("{"))).toBeUndefined();
    expect(view.headerMenu()).toBeTypeOf("function");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheFunctionsOwnNameShowsItsUsages
  it("lists its usages on ⌘-click on the function's own name", () => {
    const view = pane(selfNamedArtifact());
    view.indexNowForTests();
    view.selectFunction(1);
    const signature = view.cText().text.indexOf("entry");
    expect(view.clickC(signature, true)).toBe(true);
    expect(usageToken(view)).toBe("Usages: entry");
    // No jump was made.
    expect(view.canGoBack).toBe(false);
    expect(view.highlightedSymbol).toEqual({
      kind: "target",
      link: { kind: "function", index: 1 },
    });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACallsMenuJumpsToTheDefinition
  it("leads a call's menu with Jump to Definition, then Show Usages", () => {
    const view = pane(selfNamedArtifact());
    view.indexNowForTests();
    view.selectFunction(0);
    const c = view.cText().text;
    const call = { start: c.indexOf("entry"), length: 5 };
    const menu = view.cMenu(call.start);
    expect(menu?.jump).toEqual({ function: 1, range: call });
    expect(menu?.usages?.kind).toBe("now");
    // The function's own name is no call.
    const signature = view.cMenu(c.indexOf("FUN_00000220"));
    expect(signature?.jump).toBeUndefined();
    expect(signature?.usages?.kind).toBe("now");

    if (menu?.jump === undefined) throw new Error("no jump");
    view.jumpToDefinition(menu.jump.function, menu.jump.range);
    expect(view.state.function).toBe(1);
    view.goBack();
    // Back returns to the call.
    expect(view.lastFlash).toEqual(expect.objectContaining({ kind: "c", range: call }));
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.showUsagesChosen
  it("asks again once the index is here when chosen while it was read, if still there", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    view.selectFunction(0);
    const gate = new Gate();
    view.indexSource = source(artifact, gate);
    const choice = view.cMenu(view.cText().text.indexOf("gPowerState"))?.usages;
    expect(choice?.kind).toBe("pending");
    if (choice === undefined) throw new Error("no choice");
    view.chooseUsages(choice);
    // A choice made elsewhere goes nowhere.
    view.chooseUsages({ ...choice, place: "elsewhere" } as typeof choice);
    gate.release();
    await settled(view);
    expect(usageToken(view)).toBe("Usages: gPowerState");
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.hit
  it("lists a usage's line without its indentation", () => {
    const hit = CodePaneController.usageHit({
      kind: "write",
      place: { kind: "node", index: 0 },
      range: { start: 10, end: 13 },
      lineText: "  \tabc = 1;",
      rangeInLine: { start: 3, end: 6 },
      line: 2,
    });
    expect(hit).toEqual({
      range: { start: 10, end: 13 },
      line: 2,
      lineText: "abc = 1;",
      rangeInLine: { start: 0, end: 3 },
    });
  });
});

describe("Show Usages", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeUsagesTabTests.testTheUsagesOfAGlobalAreListedByCategoryUnderAToken
  it("lists a global's usages by category under a token", () => {
    const view = pane();
    view.indexNowForTests();
    view.showUsages([global], "gPowerState");
    expect(usageToken(view)).toBe("Usages: gPowerState");
    expect(view.showsSearchTab).toBe(true);
    const results = usageResults(view);
    expect(results.map((each) => each.category)).toEqual(["Defined", "Written by", "Read by"]);
    expect(results[0]?.places[0]?.name).toBe("Variables");
    expect(results[1]?.places[0]?.lines).toEqual(["gPowerState = 1;"]);
    expect(results[2]?.places[0]?.name).toBe("ReadLid");

    view.showUsages([{ kind: "function", address: new CodeAddress(0x300n) }], "Off");
    expect(usageResults(view).map((each) => each.category)).toEqual(["Defined", "Called by"]);

    // The right-click menu on a name offers the same.
    view.selectFunction(0);
    const place = view.cText().text.indexOf("gPowerState = 1");
    const usages = view.cMenu(place)?.usages;
    expect(usages).toEqual({ kind: "now", subject: global, name: "gPowerState" });

    view.cancelUsages();
    // The search is back, the keyboard in its field.
    expect(usageToken(view)).toBeUndefined();
    expect(view.shownUsages).toBeUndefined();
    expect(view.searchFieldFocus).toBe(1);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeUsagesTabTests.testEndingTheUsagesGivesTheSearchBack
  it("gives the search back when they end, and to a search of the module", () => {
    const view = pane();
    view.showUsages([{ kind: "type", name: "T" }], "T");
    expect(usageToken(view)).toBe("Usages: T");
    view.endUsages();
    expect(usageToken(view)).toBeUndefined();
    view.showUsages([{ kind: "type", name: "T" }], "T");
    view.showSearchInFunctions("x");
    expect(usageToken(view)).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeUsagesTabTests.testTheUsagesOfDataAtAnAddressAreItsFieldsOrItsGlobals
  it("takes the usages of data at an address for its fields or its globals", () => {
    const artifact = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 13,
          ghidra: "12.2",
          symbols: [
            { address: "0x80400", name: "gEcRam", type: "EC_RAM", source: "USER_DEFINED" },
            { address: "0x80000", name: "gPowerState", type: "UINT8", source: "USER_DEFINED" },
            { address: "0x80100", name: "gFanMode", type: "FAN_MODE", source: "USER_DEFINED" },
          ],
          types: [
            {
              name: "EC_RAM",
              kind: "typedef",
              size: 0x100,
              c: "typedef struct _EC_RAM {\n    UINT8 Fan;\n} EC_RAM;",
            },
            { name: "FAN_MODE", kind: "typedef", size: 1, c: "typedef UINT8 FAN_MODE;" },
          ],
          functions: [
            {
              entry: "0x220",
              name: "F",
              c: "void F(void)\n{\n}\n",
              instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
            },
          ],
        })
      )
    );
    const view = pane(artifact);
    view.indexNowForTests();
    const at = (value: bigint) => new CodeAddress(value);
    view.showUsagesOfDataAt(at(0x8042an), 1, "Fan");
    expect(view.shownUsages?.subjects).toEqual([{ kind: "field", type: "EC_RAM", offset: 0x2a }]);
    expect(view.shownUsages?.name).toBe("EC_RAM.Fan");
    // The first field too.
    view.showUsagesOfDataAt(at(0x80400n), 1, "HostCmd");
    expect(view.shownUsages?.subjects).toEqual([{ kind: "field", type: "EC_RAM", offset: 0 }]);
    view.showUsagesOfDataAt(at(0x80000n), 1, "gPowerState");
    expect(view.shownUsages?.subjects).toEqual([{ kind: "global", address: at(0x80000n) }]);
    // A scalar typedef is the global.
    view.showUsagesOfDataAt(at(0x80100n), 1, "gFanMode");
    expect(view.shownUsages?.subjects).toEqual([{ kind: "global", address: at(0x80100n) }]);
    // A row two bytes wide: every field it spans.
    view.showUsagesOfDataAt(at(0x80400n), 2, "HostCmd");
    expect(view.shownUsages?.subjects).toEqual([
      { kind: "field", type: "EC_RAM", offset: 0 },
      { kind: "field", type: "EC_RAM", offset: 1 },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodeNavigationTests.testEveryRowOfTheCodeListHasTheSameCommands
  it("offers Copy Name, Show Usages and Add Annotation… on every row but a heading", () => {
    const artifact = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 13,
          ghidra: "12.2",
          program: { language: "NDS32:LE:32:default" },
          functions: [
            {
              entry: "0x220",
              name: "SetFan",
              c: "void SetFan(void)\n{\n}\n",
              instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
            },
          ],
        })
      )
    );
    const node = (kind: CodeNode["kind"], name: string, c: string, address?: bigint): CodeNode => ({
      kind,
      name,
      c,
      level: "full",
      gaps: [],
      address: address === undefined ? undefined : new CodeAddress(address),
    });
    const nodes = [
      node(
        "type",
        "FAN",
        "typedef struct _FAN {\n    /* 0x00 */ UINT8 Duty;\n} /* size 0x1 */ FAN;"
      ),
      node(
        "peripheral",
        "PWM",
        "volatile UINT8 Dcr0; /* at 0xF000 */\nvolatile UINT8 Dcr1; /* at 0xF001 */",
        0xf000n
      ),
      node(
        "variable",
        "Fan",
        "UINT8 gDuty; /* at 0x80000 */\nUINT8 gRpm; /* at 0x80001 */",
        0x80000n
      ),
      node(
        "constant",
        "FAN_MODE",
        "typedef enum _FAN_MODE {\n    FanOff = 0,\n    FanOn = 1\n} FAN_MODE;"
      ),
      node(
        "constant",
        "FanTable",
        "const UINT8 FanTable[2] = { /* at 0x800 */\n    1, 2\n};",
        0x800n
      ),
    ];
    const view = pane(artifact);
    view.onAnnotate = () => undefined;
    view.indexNowForTests(CodeNodes.make(nodes, new Set(), []));
    view.state.showOrder("groups");
    for (const kind of ["type", "peripheral", "variable", "constant"] as const) {
      if (!view.state.isKindExpanded(kind)) view.state.toggleKindExpanded(kind);
    }
    const seen = new Set<number>();
    let functions = 0;
    for (let row = 0; row < view.state.rowCount; row += 1) {
      const item = view.state.functionRow(row);
      if (item === undefined) throw new Error("no row");
      const menu = view.rowMenu(row);
      if (item.kind !== "function" && item.kind !== "node") {
        expect(menu).toBeUndefined();
        continue;
      }
      expect(menu?.usages).toBeTypeOf("function");
      expect(menu?.annotate).toBeTypeOf("function");
      if (item.kind === "node") seen.add(item.index);
      else functions += 1;
    }
    expect(seen).toEqual(new Set(nodes.map((_, at) => at)));
    expect(functions).toBe(1);

    const globals = (addresses: bigint[]) =>
      addresses.map((value) => ({ kind: "global", address: new CodeAddress(value) }));
    const key = (at: number) => CodeNodes.key(nodes[at] as CodeNode);
    expect(view.subjectsOfRecord(key(0))).toEqual([{ kind: "type", name: "FAN" }]);
    expect(view.subjectsOfRecord(key(1))).toEqual(globals([0xf000n, 0xf001n]));
    expect(view.subjectsOfRecord(key(2))).toEqual(globals([0x80000n, 0x80001n]));
    expect(new Set(view.subjectsOfRecord(key(3)).map((each) => JSON.stringify(each)))).toEqual(
      new Set(
        [
          { kind: "type", name: "FAN_MODE" },
          { kind: "constant", name: "FanOff" },
          { kind: "constant", name: "FanOn" },
        ].map((each) => JSON.stringify(each))
      )
    );
    expect(view.subjectsOfRecord(key(4))).toEqual(globals([0x800n]));
    view.showUsagesOfRecord(key(2), "Fan");
    expect(usageToken(view)).toBe("Usages: Fan");
    // Both variables.
    expect(usageResults(view)[0]?.places[0]?.lines.length).toBe(2);
  });
});

/** The Code tab's other code. */

function nodesArtifact(body = "x = GPIO_GPDRB.ACIN;"): CodeArtifact {
  return CodeArtifact.fromData(
    encodeUtf8(`{"script_version": 13, "ghidra": "12.2",
 "blocks": [{"name": "flash", "start": "0x0", "end": "0xFFF", "executable": true, "initialized": true},
            {"name": "ram", "start": "0x80000", "end": "0x80FFF", "executable": false, "initialized": false},
            {"name": "regs", "start": "0xF00000", "end": "0xF0FFFF", "executable": false, "initialized": false}],
 "symbols": [{"address": "0xF01601", "name": "GPIO_GPDRB", "type": "GPDRB_X", "source": "USER_DEFINED"},
             {"address": "0x80000", "name": "gPowerState", "type": "UINT8", "source": "USER_DEFINED"}],
 "types": [{"name": "GPDRB_X", "path": "/GPDRB_X", "kind": "typedef", "size": 1,
            "c": "typedef struct _GPDRB_X {\\n    UINT8 ACIN : 1; // adapter present\\n} GPDRB_X;"}],
 "functions": [
  {"entry": "0x220", "name": "ReadLid", "c": "void ReadLid(void)\\n{\\n    ${body}\\n}\\n",
   "instructions": [{"address": "0x220", "bytes": "56", "text": "PUSH ESI"}]}]}`)
  );
}

function nodesPane(artifact = nodesArtifact()): CodePaneController {
  const view = new CodePaneController(
    manifest("a"),
    CodeModel.withModuleBytes(artifact, new Uint8Array(0x1000))
  );
  view.indexNowForTests();
  return view;
}

describe("the module's other code", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testByAddressOnlyFunctionsAreListedAndByGroupsThePeripheralsHeadTheList
  it("lists functions alone by address; by groups the peripherals head the list, closed", () => {
    const artifact = nodesArtifact();
    const state = new CodeReaderState(
      CodeModel.withModuleBytes(artifact, undefined),
      CodeNodes.withModuleBytes(artifact, undefined)
    );
    const node = (index: number) => ({ kind: "node", index });
    const only = { kind: "function", index: 0, level: 0 };
    expect(state.functionOrder).toBe("address");
    expect(state.functionRows).toEqual([only]);
    state.search("gpower");
    expect(state.functionRows, "a variable is not a function").toEqual([]);
    state.search("");

    state.showOrder("groups");
    const peripherals = { kind: "nodeKind", nodeKind: "peripheral" };
    expect(state.functionRows).toEqual([peripherals, node(0), node(2), only]);
    expect(state.groupCount(0)).toBe(1);
    state.toggleKindExpanded("peripheral");
    expect(state.functionRow(1)).toEqual(node(1));
    expect(state.nodes.nodes[1]?.name).toBe("GPIO");
    expect(state.rowOfFunction(0)).toBe(4);
    state.toggleKindExpanded("peripheral");
    state.search("gpio");
    expect(state.functionRows, "a search opens the peripherals").toContainEqual(node(1));
    state.search("gpower");
    expect(state.functionRows, "a search finds a variable in its group").toEqual([node(2)]);
    state.search("");
    state.selectNode(2);
    expect(state.node).toBe(2);
    state.selectFunction(0);
    expect(state.node).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testAChosenNodeShowsItsCAndARegisterReadsBrownInAFunctionsC
  it("shows a chosen node's C, and a register in a function's C in the peripherals' colour", () => {
    const view = new CodePaneController(
      manifest("a"),
      CodeModel.withModuleBytes(nodesArtifact(), new Uint8Array(0x1000))
    );
    view.indexNowForTests();
    view.selectNode(1);
    expect(view.cText().text).toContain("#define GPIO_GPDRB (*(volatile GPDRB_X *)0xF01601)");
    view.selectFunction(0);
    const shown = view.cText();
    const at = shown.text.indexOf("GPIO_GPDRB");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(shown.kind === "code" && shown.tokens.find((token) => token.start === at)?.kind).toBe(
      "register"
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testANodeKeepsItsRowAndBackAndTheCallTreeReturnToTheFunction
  it("keeps the node's row chosen; Back and the call tree give the function's C back", () => {
    const view = nodesPane();
    view.state.showOrder("groups");
    const row = view.state.rowOfNode(0) ?? -1;
    view.chooseRow(row);
    expect(view.state.node).toBe(0);
    expect(view.chosenRows).toEqual([row]);
    view.goBack();
    expect(view.state.node).toBeUndefined();
    expect(view.cText().text).toContain("ReadLid");

    view.setFunctionOrder("calls");
    view.selectNode(0);
    view.chooseRow(view.state.rowOfFunction(0) ?? -1);
    expect(view.state.node).toBeUndefined();
    expect(view.cText().text).toContain("ReadLid");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testAHitIsSelectedInTheComparison
  it("selects a hit in a function shown as a comparison in the comparison's current side", () => {
    const view = nodesPane(nodesArtifact("y = 1;\\n    gPowerState = 2;"));
    view.selectFunction(0);
    view.markRevisionChange(nodesArtifact(), 7);
    view.setComparisonRevision(7, nodesArtifact());
    expect(view.showsRevisionDiff).toBe(true);
    const c = view.model.functions[0]?.c ?? "";
    const word = c.indexOf("gPowerState");
    view.openSearchHit(
      { kind: "function", index: 0 },
      {
        range: { start: word, end: word + 11 },
        line: 3,
        lineText: "gPowerState = 2;",
        rangeInLine: { start: 0, end: 11 },
      }
    );
    // The comparison stays.
    expect(view.showsRevisionDiff).toBe(true);
    const selected = view.diffView.selectedRange;
    const shown = view.diffView.shownText;
    expect(shown.slice(selected.start, selected.start + selected.length)).toBe("gPowerState");
    // The yellow stays on it while the selection does, as on a hit in the C.
    expect(view.diffPlateRange).toEqual(selected);
    view.diffView.select({ start: selected.start, length: 0 });
    expect(view.diffPlateRange).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testTheComparisonHasThePanesMenu
  it("gives the comparison the pane's menu", () => {
    const view = nodesPane(nodesArtifact("y = 1;\\n    gPowerState = 2;"));
    view.selectFunction(0);
    view.markRevisionChange(nodesArtifact(), 7);
    view.setComparisonRevision(7, nodesArtifact());
    view.indexNowForTests();
    expect(view.showsRevisionDiff).toBe(true);
    const shown = view.diffView.shownText;
    const text = (range: { start: number; length: number } | undefined) =>
      range === undefined ? undefined : shown.slice(range.start, range.start + range.length);
    // The function's own name in its signature: an indexed name of the revision on screen.
    const name = shown.indexOf("ReadLid");
    const menu = view.diffMenu(name + 1);
    expect(menu?.usages).toBeDefined();
    expect(text(menu?.select)).toBe("ReadLid");
    const old = shown.indexOf("x = GPIO_GPDRB.ACIN");
    expect(view.diffMenu(old, { start: old, length: 4 })).toEqual({
      select: { start: old, length: 4 },
      copy: true,
    });
    // Nothing to offer, no menu at all.
    expect(view.diffMenu(old + 1)).toBeUndefined();
    // Right-clicked, a word is selected, on either revision's lines.
    expect(view.diffMenu(old + 5)).toEqual({ select: { start: old + 4, length: 10 }, copy: true });
    expect(text(view.diffMenu(old + 5)?.select)).toBe("GPIO_GPDRB");
    // The word is selected in the diff, then the name a menu opened on.
    view.selectInDiff(view.diffMenu(old + 5)?.select);
    expect(text(view.diffView.selectedRange)).toBe("GPIO_GPDRB");
    view.selectInDiff(view.diffMenu(name + 1)?.select);
    expect(text(view.diffView.selectedRange)).toBe("ReadLid");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testAGroupsVariablesAreCalledVariables
  it("calls a group's variables Variables", () => {
    const grouped: CodeNode = {
      kind: "variable",
      name: "TickJobDue",
      c: "UINT8 gTickJobDue;",
      level: "full",
      gaps: [],
      address: undefined,
      grouping: "review",
      group: "TickJobDue",
    };
    expect(CodePaneController.shownName(grouped)).toBe("Variables");
    expect(CodeNodes.key(grouped)).toBe("variable:TickJobDue");
    const rest: CodeNode = {
      kind: "variable",
      name: "Other variables",
      c: "",
      level: "full",
      gaps: [],
      address: undefined,
      grouping: "rest",
    };
    expect(CodePaneController.shownName(rest)).toBe("Other variables");
    expect(CodePaneController.shownName({ ...rest, name: "Variables 2" })).toBe("Variables 2");
    const type: CodeNode = {
      kind: "type",
      name: "HOST_CMD",
      c: "",
      level: "full",
      gaps: [],
      address: undefined,
    };
    expect(CodePaneController.shownName(type)).toBe("HOST_CMD");
  });
});

describe("a definition from the code index", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodeNavigationTests.testATablesNamesLeadWhereAFunctionsDo
  // @upstream-differs the usage marks, the popover's foot order and the row menus' items are the
  // components', tested there
  it("leads a table's names where a function's do", () => {
    const artifact = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 13,
          ghidra: "12.2",
          program: { language: "NDS32:LE:32:default" },
          blocks: [
            { name: "flash", start: "0x0", end: "0xFFF", executable: true, initialized: true },
          ],
          symbols: [
            { address: "0x800", name: "PwrSeqTable", type: "PWR_STEP[2]", source: "USER_DEFINED" },
          ],
          types: [
            {
              name: "PWR_STEP",
              path: "/PWR_STEP",
              kind: "struct",
              size: 8,
              c: "typedef struct _PWR_STEP {\n    /* 0x00 */ PWR_FN * Step;\n    /* 0x04 */ UINT32 Delay;\n} /* size 0x8 */ PWR_STEP;",
            },
          ],
          functions: [
            {
              entry: "0x220",
              name: "GpioEnableSyson",
              c: "void GpioEnableSyson(void)\n{\n}\n",
              instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
            },
          ],
        })
      )
    );
    const view = pane(artifact);
    view.indexNowForTests(
      CodeNodes.of(artifact, (address, count) =>
        address.value === 0x800n && count === 16
          ? new Uint8Array([0x20, 0x02, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
          : undefined
      )
    );
    const nodes = view.state.nodes.nodes;
    const table = nodes.findIndex((node) => node.c.includes("GpioEnableSyson"));
    expect(table).toBeGreaterThanOrEqual(0);
    view.selectNode(table);
    // The header names the node.
    expect(view.state.nodes.nodes[view.state.node ?? -1]?.name).toBe("PwrSeqTable");
    const shown = view.cText();
    if (shown.kind !== "code") throw new Error("no C");
    const fn = shown.text.indexOf("GpioEnableSyson");
    // The table's entry is a link.
    expect(shown.tokens.find((token) => token.start === fn)?.link).toEqual({
      kind: "function",
      index: 0,
    });

    // ⌘-click on the type goes to its definition, as on a call; Back returns.
    const type = shown.text.indexOf("PWR_STEP");
    expect(view.clickC(type + 1, true)).toBe(true);
    const typeNode = nodes.findIndex((node) => node.kind === "type" && node.name === "PWR_STEP");
    expect(view.state.node).toBe(typeNode);
    // The definition's name is selected.
    const selected = view.cSelection;
    expect(selected === undefined ? undefined : view.cTextOf(selected)).toBe("PWR_STEP");
    // The definition's own name leads nowhere further: it is the place clicked.
    const own = view.cText().text.lastIndexOf("PWR_STEP");
    expect(view.definitionAt(own)).toBeUndefined();
    view.goBack();
    expect(view.state.node).toBe(table);
    // Back returns to the name clicked.
    const back = view.cSelection;
    expect(back === undefined ? undefined : view.cTextOf(back)).toBe("PWR_STEP");

    view.showUsages([{ kind: "function", address: new CodeAddress(0x220n) }], "GpioEnableSyson");
    const results = usageResults(view);
    expect(results.map((each) => each.category)).toEqual(["Defined", "Referenced by"]);
    expect(results[1]?.places[0]?.name).toBe(nodes[table]?.name);

    // The table's popover leads to where it is defined, beside its usages.
    view.selectFunction(0);
    const explained = explanationOfGlobal(view.model, new CodeAddress(0x800n));
    if (explained === undefined) throw new Error("not explained");
    const go = view.explanationDefinition(explained);
    expect(go).toBeTypeOf("function");
    expect(view.explanationUsages(explained)).toBeTypeOf("function");
    go?.();
    // The table's node, where its first line defines it.
    expect(view.state.node).toBe(table);

    // A type's popover lists its usages too.
    const ofType = explanationOfName(view.model, "PWR_STEP", "type", undefined);
    if (ofType === undefined) throw new Error("type not explained");
    expect(view.explanationUsages(ofType)).toBeTypeOf("function");

    // An annotation on a record heads its C, and what stands in the C is still found under it;
    // the card's double-click opens the record.
    const key = CodeNodes.key(nodes[table] as CodeNode);
    view.selectFunction(0);
    view.setNotes([
      { id: "a1", title: "Order", note: "S5 to S0.", location: { record: key }, byPerson: true },
    ]);
    view.goTo({ record: key });
    expect(view.state.node).toBe(table);
    const noted = view.cText().text;
    expect(noted.startsWith("// ◆ a1 Order — S5 to S0.\n\n")).toBe(true);
    expect(view.usageTarget(noted.indexOf("GpioEnableSyson"))?.subject).toEqual({
      kind: "function",
      address: new CodeAddress(0x220n),
    });
    view.state.showOrder("groups");
    const kind = nodes[table]?.kind;
    if (kind !== undefined && !view.state.isKindExpanded(kind)) view.state.toggleKindExpanded(kind);
    const row = Array.from({ length: view.state.rowCount }, (_, at) => at).find((at) => {
      const item = view.state.functionRow(at);
      return item?.kind === "node" && item.index === table;
    });
    expect(row).toBeDefined();
    expect(view.rowMenu(row ?? -1)?.notes.map((note) => note.title)).toContain("Order");
    view.setNotes([]);
    // The note gone, the C is drawn without it.
    expect(view.cText().text.includes("◆")).toBe(false);

    // Notes coming or going leave nothing of the record's C selected, where it would cover other
    // characters now.
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.setNotes
    const chosen = () => {
      const range = view.cSelection;
      return range === undefined ? "" : view.cTextOf(range);
    };
    const note = {
      id: "a1",
      title: "Order",
      note: "",
      location: { record: key },
      byPerson: true,
    };
    view.selectInC({ start: 0, length: 6 });
    const first = chosen();
    expect(first.length).toBe(6);
    view.setNotes([note, { ...note, id: "a2" }]);
    expect(chosen()).toBe("");
    const past = view.cText().text.indexOf(first);
    view.selectInC({ start: past, length: 6 });
    expect(chosen()).toBe(first);
    view.setNotes([]);
    expect(chosen()).toBe("");
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickC
  it("waits for the index to make a ⌘-click on a name it has to place", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    view.selectFunction(0);
    const gate = new Gate();
    view.indexSource = source(artifact, gate);
    const at = view.cText().text.indexOf("gPowerState");
    expect(view.clickC(at, true)).toBe(true);
    expect(view.state.node).toBeUndefined();
    gate.release();
    await settled(view);
    // The global's definition: the Variables node.
    const node = view.state.node;
    expect(view.state.nodes.nodes[node ?? -1]?.kind).toBe("variable");
  });
});
