import { describe, expect, it } from "vitest";
import { indexProblemWords } from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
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
  // @upstream-differs the bar and the nodes only: Show Usages comes with the Search tab (8e3b)
  it("says in the bar that the index is being read, and takes its nodes when it is in", async () => {
    const artifact = indexArtifact();
    const view = pane(artifact);
    const gate = new Gate();
    view.indexSource = source(artifact, gate);
    expect(view.isIndexing).toBe(true);
    expect(view.shownWork?.words).toBe("Loading index…");
    expect(view.state.nodes.nodes).toEqual([]);

    gate.release();
    await settled(view);
    expect(view.shownWork).toBeUndefined();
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

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneIndexTests.swift#CodePaneIndexTests.testBackReturnsToTheSameNodeAfterANewIndexRenumbersThem
  it("goes Back to the same node after a new index numbers them otherwise", () => {
    const view = pane();
    view.indexNowForTests();
    const nodes = view.state.nodes;
    const variables = nodes.nodes.findIndex((node) => node.kind === "variable");
    view.state.toggleKindExpanded("variable");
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
});

/** The Code tab's other code ahead of the functions. */

function nodesArtifact(): CodeArtifact {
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
  {"entry": "0x220", "name": "ReadLid", "c": "void ReadLid(void)\\n{\\n    x = GPIO_GPDRB.ACIN;\\n}\\n",
   "instructions": [{"address": "0x220", "bytes": "56", "text": "PUSH ESI"}]}]}`)
  );
}

function nodesPane(): CodePaneController {
  const view = new CodePaneController(
    manifest("a"),
    CodeModel.withModuleBytes(nodesArtifact(), new Uint8Array(0x1000))
  );
  view.indexNowForTests();
  view.state.toggleKindExpanded("type");
  view.state.toggleKindExpanded("variable");
  return view;
}

describe("the module's other code", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testTheKindsHeadTheListClosedAndOpenOnAClickOrASearch
  it("heads the list with the kinds, closed, opened by a click or a search", () => {
    const artifact = nodesArtifact();
    const state = new CodeReaderState(
      CodeModel.withModuleBytes(artifact, undefined),
      CodeNodes.withModuleBytes(artifact, undefined)
    );
    expect(state.functionRows.slice(0, 3)).toEqual([
      { kind: "nodeKind", nodeKind: "type" },
      { kind: "nodeKind", nodeKind: "peripheral" },
      { kind: "nodeKind", nodeKind: "variable" },
    ]);
    expect(state.rowOfFunction(0)).toBe(3);
    expect(state.groupCount(0)).toBe(1);
    state.toggleKindExpanded("peripheral");
    expect(state.functionRow(2)).toEqual({ kind: "node", index: 1 });
    expect(state.nodes.nodes[1]?.name).toBe("GPIO");
    expect(state.rowOfFunction(0)).toBe(4);
    state.toggleKindExpanded("peripheral");
    state.search("gpower");
    expect(state.functionRows).toEqual([
      { kind: "nodeKind", nodeKind: "variable" },
      { kind: "node", index: 2 },
    ]);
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
