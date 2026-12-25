import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentCancelled, AgentToolError, CancelSource } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { memoryStore, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";
import * as Test from "@/firmware/testing/testImage";
import { agentShell } from "@/state/agent/agentShell";
import { codeScreenPane, codeScreenRecord, openedCodeScreen, showsCode } from "@/state/codeScreen";
import { setFocusedCodePane } from "@/state/focusedCodePane";
import {
  canNavigateBack,
  canNavigateForward,
  navigateBack,
  navigateForward,
  recordJump,
} from "@/state/navigationStore";
import { openCodePart } from "@/state/openLinkedPart";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import {
  closePart,
  foldParts,
  isSlot,
  type PartId,
  paneState,
  raisePart,
  setPaneCode,
  workspaceStore,
} from "@/state/workspaceStore";
import { type CodeAnalyses, codeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { codeOpeningCodec } from "@/tools/uefi/uefiCodeOpening";
import type { CodePaneController } from "@/ui/code/codePaneController";
import { paneFor } from "@/ui/code/codeScreenWiring";

/**
 * `open_code` (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10c): a module's Code panel opened over the
 * dump where the agent points, or the open one moved there, answered once the code is on screen.
 *
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests
 * @upstream-differs the store is the app's reader over a store in memory, written as the server
 * writes one; the panel's pane is drawn as `CodeScreenView` draws it once the panel is up, there
 * being no React here (`drawingPanels`)
 */

const agent = setUpFirmwareAgent({ readsCode: true });

// The suite's store and dump, as `CodeAgentTests` sets them up.
const recipe = {
  id: "code-v4-ghidra-12.1.2",
  exporter: 4,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};
const MODULE = teModule();
const DIGEST = SHA256Digest.of(MODULE);
// @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.artifact
const ARTIFACT = `{"script_version":5,"ghidra":"12.1.2","program":{"image_base":"0x0","language":"x86:LE:32:default"},
   "post_codes":[
    {"address":"0x221","function":"0x220","port":"0x80","value":"0x2F9","width":4,
     "via":[{"function":"0x230","name":"entry"}],"text":"PUSH EDI"},
    {"address":"0x230","function":"0x230","port":"0x80","value":null,"width":4,
     "unresolved":"value-computed","via":[],"text":"RET"},
    {"address":"0x220","function":"0x220","port":"0x80","value":"0x23B","width":4,"via":[],"text":"PUSH ESI"}],
   "functions":[
    {"entry":"0x220","name":"FUN_00000220","name_source":"DEFAULT","instructions":[
      {"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"},
      {"address":"0x221","bytes":"57","mnemonic":"PUSH","text":"PUSH EDI"}]},
    {"entry":"0x230","name":"entry","name_source":"IMPORTED","c":"void entry(void)\\n{\\n}\\n",
     "instructions":[{"address":"0x230","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`;

/** The app's reader over `store`, as the shell's client is over its mirror. */
async function readerOver(store: ContentStore): Promise<CodeAnalyses> {
  const refused = () => Promise.reject(new Error("not asked"));
  return {
    available: true,
    index: await CodeAnalysisIndex.load(store),
    object: (digest) => store.object(digest),
    artifact: (manifest) => store.artifactToShow(manifest),
    functions: (entries, digest) => store.functions(entries, digest),
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: refused,
    restore: refused,
    guidRegistry: () => store.guidRegistry(),
    libraryIndex: () => store.libraryIndex(),
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: {
      record: (artifact, module) => store.codeIndex(artifact, module),
      nodes: (record) => store.codeIndexNodes(record),
      parts: (names) => store.functionUsageParts(names),
    },
  };
}

// @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.setUp
async function withTheAnalysis(): Promise<void> {
  const store = await memoryStore();
  await writeAnalysis(
    store,
    {
      sha256: DIGEST,
      size: MODULE.length,
      name: "CpuPei",
      kind: "TE",
      language: "x86:LE:32:default",
      imageBase: "0x0",
    },
    recipe,
    encodeUtf8(ARTIFACT)
  );
  installCodeAnalyses(await readerOver(store));
}

/**
 * The analysis as a cut artifact gives it, each function's code read when it is shown — through
 * `read`, which a case holds back or fails.
 */
function cutAnalysis(read: (entries: ReadonlySet<bigint> | undefined) => Promise<CodeFunction[]>) {
  const whole = CodeArtifact.fromData(ARTIFACT);
  const skeleton = CodeArtifact.fromData(
    JSON.stringify({
      ...JSON.parse(ARTIFACT),
      functions: whole.functions.map((fn) => ({
        entry: fn.entry.description,
        name: fn.name,
        size: fn.size,
        fingerprint: CodeArtifact.fingerprint(fn.name, fn.signature, fn.c),
      })),
    })
  );
  const reader = codeAnalyses();
  installCodeAnalyses({
    ...reader,
    artifact: () => Promise.resolve(skeleton),
    functions: (entries) => read(entries),
  });
  return whole;
}

// @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.image
const image = () =>
  Test.image({
    volume: Test.volume({
      files: [
        Test.sectionedFile({
          type: 0x06,
          sections: [Test.section({ type: 0x12, body: MODULE })],
        }),
      ],
    }),
  });

const list = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const field = (value: Json | undefined, ...path: string[]): Json | undefined => {
  let at = value;
  for (const step of path) at = member(at ?? null, step);
  return at;
};

/** The image node `code_modules` finds the module at. */
// @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.moduleNode
async function moduleNode(): Promise<string> {
  const answer = (await agent.call("code_modules")).json;
  const modules = list(field(answer, "modules"));
  expect(modules.length).toBe(1);
  return String(field(modules[0], "node"));
}

/** `open_code`'s answer, which must not be a refusal. */
async function answer(values: { [key: string]: Json }): Promise<Json> {
  const answered = await agent.call("open_code", values);
  if (answered.isError) throw new Error(`refused: ${answered.text}`);
  return answered.json ?? null;
}

const settle = async () => {
  for (let at = 0; at < 20; at++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** The panel that is up, by its part. */
const expanded = (): PartId | undefined => {
  const panel = workspaceStore.getSnapshot().dock.expanded;
  return panel === undefined ? undefined : `part:${panel}`;
};

/** The code pane drawing part `part`'s screen. */
const codePane = (part: PartId | undefined): CodePaneController | undefined => {
  const code = part === undefined ? undefined : paneState(part)?.code;
  return showsCode(code) ? codeScreenPane(code.screen) : undefined;
};

/**
 * Draws the Code panel that is up as `CodeScreenView` draws it, a turn after it is raised: its
 * pane over the module's bytes. `held` keeps a panel from being drawn while it is true.
 */
// @web-only the panel's half: the view makes the pane once the panel is on screen
let drawsPanels = true;
let stopDrawing: (() => void) | undefined;
beforeEach(() => {
  drawsPanels = true;
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
  const draw = () => {
    const part = expanded();
    const code = part === undefined ? undefined : paneState(part)?.code;
    if (!drawsPanels || part === undefined || !showsCode(code)) return;
    if (codeScreenPane(code.screen) !== undefined) return;
    paneFor(code.screen, MODULE, {
      pane: part,
      origin: undefined,
      onSelectRange: () => undefined,
      onPointBytes: () => undefined,
      onRevealRange: () => undefined,
    });
  };
  stopDrawing = workspaceStore.subscribe(() => setTimeout(draw, 0));
  // As the shell brings a pane forward: a part's panel raised, the stage cleared for a slot.
  agentShell.bringForward = (pane) => (isSlot(pane) ? foldParts() : raisePart(pane));
});

afterEach(() => {
  stopDrawing?.();
  agentShell.bringForward = undefined;
  setFocusedCodePane(undefined);
  installCodeAnalyses();
  vi.unstubAllGlobals();
});

describe("open_code", () => {
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testOpenCodeOpensThePanelAtAFunctionAndRaisesItAgain
  it("opens the panel at a function and raises it again", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const opened = await answer({ node, function: "entry" });
    const panel = expanded();
    const pane = codePane(panel);
    expect(pane?.selectedFunction?.name).toBe("entry");
    expect(field(opened, "function")).toBe("entry");
    const document = String(field(opened, "document"));

    // The panel is a document code_query reads by its id.
    const read = (await agent.call("code_query", { document })).json;
    expect(field(read, "document")).toBe(document);

    // Asked again, at another place: the same panel, moved there.
    await answer({ node, address: "0x221" });
    expect(workspaceStore.getSnapshot().dock.panels.length).toBe(1);
    expect(codePane(panel)?.selectedInstruction?.address.description).toBe("0x221");
    expect(codePane(panel)?.selectedFunction?.name).toBe("FUN_00000220");

    const unknown = await agent.call("open_code", { node, function: "nowhere" });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toBe('No function "nowhere" in this analysis. `code_query` lists them.');
  });

  // The panel is a document like any part: listed, and the focus while it is up.
  // @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
  it("answers the panel as a document, and the focus while it is up", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const document = String(field(await answer({ node }), "document"));
    const listed = list(field((await agent.call("documents")).json, "documents"));
    expect(listed.map((one) => field(one, "id"))).toContain(document);
    expect(field((await agent.call("focus")).json, "document")).toBe(document);
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testOpenCodeCanLandOnTheDecompiledC
  it("can land on the decompiled C", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const opened = await answer({ node, function: "entry", view: "c" });
    const pane = codePane(expanded());
    expect(pane?.showsC).toBe(true);
    expect(pane?.selectedFunction?.name, "the place did not move").toBe("entry");
    expect(field(opened, "view")).toBe("c");

    // The same panel, asked for the other side.
    const document = String(field(opened, "document"));
    const again = await answer({ document, view: "asm" });
    expect(pane?.showsC).toBe(false);
    expect(field(again, "view")).toBe("asm");

    const wrong = await agent.call("open_code", { node, view: "text" });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toBe('`view` is "c" or "asm", not "text".');
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testBackAndForwardWalkTheCodeInFront
  // @upstream-differs the base's form (`controller.navigateBack()`), which the web's commands are
  it("walks the code in front with Back and Forward", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    await answer({ node, function: "entry" });
    const pane = codePane(expanded());
    pane?.goTo({ function: CodeAddress.fromHex("0x220") });
    expect(pane?.selectedFunction?.name).toBe("FUN_00000220");

    // No pane has the keyboard.
    setFocusedCodePane(undefined);
    expect(canNavigateBack()).toBe(true);
    navigateBack();
    expect(pane?.selectedFunction?.name, "back in the code, not in the dump").toBe("entry");
    expect(canNavigateForward()).toBe(true);
    navigateForward();
    expect(pane?.selectedFunction?.name).toBe("FUN_00000220");
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testBackLeavesTheCodePanelAndForwardReturnsToIt
  // @upstream-differs the pane given the keyboard, and giving it up as its panel is put away, as
  // the view does (`CodePane`)
  it("leaves the panel with Back past the code's jumps, and returns to it with Forward", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    recordJump("a");
    await answer({ node, function: "entry" });
    const panel = expanded();
    const pane = codePane(panel);
    if (pane === undefined) throw new Error("the panel should be drawn");
    pane.goTo({ function: CodeAddress.fromHex("0x220") });
    setFocusedCodePane(pane);

    navigateBack();
    expect(pane.selectedFunction?.name).toBe("entry");
    expect(pane.canGoBack).toBe(false);
    for (let at = 0; at < 4 && expanded() !== undefined && canNavigateBack(); at++) navigateBack();
    expect(expanded(), "a place in the dump puts the panel away").toBeUndefined();
    setFocusedCodePane(undefined, pane);

    for (let at = 0; at < 4 && expanded() === undefined && canNavigateForward(); at++) {
      navigateForward();
    }
    expect(expanded(), "the panel is back").toBe(panel);
    expect(pane.canGoForward).toBe(true);
    navigateForward();
    expect(pane.selectedFunction?.name, "and its own jump after it").toBe("FUN_00000220");
  });

  // An agent's move is a jump, as a link's is: the person's place is one Back away, and `view`
  // alone moves nothing.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("leaves the person's place one Back away", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const opened = await answer({ node, function: "entry" });
    const pane = codePane(expanded());
    if (pane === undefined) throw new Error("the panel should be drawn");
    const document = String(field(opened, "document"));
    await answer({ document, view: "asm" });
    expect(pane.selectedFunction?.name).toBe("entry");
    await answer({ document, address: "0x221" });
    expect(pane.selectedInstruction?.address.description).toBe("0x221");
    expect(pane.canGoBack).toBe(true);
    pane.goBack();
    expect(pane.selectedFunction?.name).toBe("entry");
  });

  // What opens is what Open with Code opens: nothing to take back, and the panel the workspace
  // keeps is an ordinary Code panel.
  // @web-only the edits and the workspace are the page's own
  it("leaves the undo alone and keeps the panel as any Code panel", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    await answer({ node, function: "entry" });
    expect(paneState("a")?.document.canUndo).toBe(false);
    const part = expanded();
    if (part === undefined) throw new Error("the panel should be up");
    expect(paneState(part)?.document.canUndo).toBe(false);
    expect(codeScreenRecord(paneState(part)?.code)?.manifest).toContain('"name":"CpuPei"');
  });

  // Two calls for the same panel at once are both answered, and move the one panel.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("answers two calls for the same panel at once", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const document = String(field(await answer({ node }), "document"));
    const [first, second] = await Promise.all([
      answer({ document, function: "entry" }),
      answer({ document, address: "0x221" }),
    ]);
    expect(workspaceStore.getSnapshot().dock.panels.length).toBe(1);
    expect(field(first, "document")).toBe(document);
    expect(field(second, "address")).toBe("0x221");
  });

  // A Code panel that is not up is brought forward, and answered once it is drawn.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("brings a folded panel forward and answers once it is drawn", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const opened = await answer({ node, function: "entry" });
    const panel = expanded();
    foldParts();
    expect(expanded()).toBeUndefined();
    const again = await answer({ node, address: "0x221" });
    expect(expanded()).toBe(panel);
    expect(field(again, "document")).toBe(field(opened, "document"));
    expect(field(again, "address")).toBe("0x221");
  });

  // The answer waits for the function's code, and comes when it is here — at the instruction.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.confirm
  it("answers once the function's code is read", async () => {
    await withTheAnalysis();
    let release: (() => void) | undefined;
    const whole = cutAnalysis(
      (entries) =>
        new Promise((resolve) => {
          release = () =>
            resolve(whole.functions.filter((fn) => entries?.has(fn.entry.value) ?? true));
        })
    );
    agent.open(image());
    const node = await moduleNode();
    let answered: Json | undefined;
    const call = answer({ node, address: "0x221" }).then((json) => {
      answered = json;
    });
    for (let at = 0; at < 50 && release === undefined; at++) await settle();
    expect(release, "the function's code is asked for").toBeDefined();
    expect(answered).toBeUndefined();
    release?.();
    await call;
    expect(field(answered, "address")).toBe("0x221");
    expect(field(answered, "function")).toBe("FUN_00000220");
  });

  // A read that fails is answered with what stands in the way, not a wait that never ends.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.confirm
  it("refuses an address whose code cannot be read", async () => {
    await withTheAnalysis();
    cutAnalysis(() => Promise.reject(new Error("the store is gone")));
    agent.open(image());
    const node = await moduleNode();
    const refused = await agent.call("open_code", { node, address: "0x221" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(
      "The code at 0x221 cannot be read now: the analysis store does not give it."
    );
  });

  // A new reading that takes the pane while the call waits for a function's code answers it.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.adoptReading
  it("is answered when a new reading takes the pane first", async () => {
    await withTheAnalysis();
    let asked = 0;
    // The store never answers: the code the call waits for does not come.
    const whole = cutAnalysis(() => {
      asked += 1;
      return new Promise(() => undefined);
    });
    agent.open(image());
    const node = await moduleNode();
    const opened = await answer({ node });
    const pane = codePane(expanded());
    if (pane === undefined) throw new Error("the panel should be drawn");
    let said: { isError: boolean; text: string } | undefined;
    const call = agent
      .call("open_code", { document: String(field(opened, "document")), address: "0x221" })
      .then((result) => {
        said = result;
      });
    await settle();
    expect(asked, "the function's code is asked for").toBeGreaterThan(0);
    expect(pane.isWaitingForCode(CodeAddress.fromHex("0x221") ?? new CodeAddress(0n))).toBe(true);
    expect(said).toBeUndefined();
    pane.adoptReading(pane.manifest, CodeModel.withModuleBytes(whole, MODULE));
    await call;
    expect(said?.isError).toBe(false);
    expect(field(JSON.parse(said?.text ?? "null"), "address")).toBe("0x221");
  });

  // The pane is made with the panel, seen or not: a panel put away before it was ever drawn is
  // answered all the same.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codePaneView
  it("answers a panel put away before it was drawn", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    drawsPanels = false;
    const folding = workspaceStore.subscribe(() => {
      if (expanded() !== undefined) foldParts();
    });
    try {
      const opened = await answer({ node, function: "entry" });
      expect(field(opened, "function")).toBe("entry");
      expect(expanded()).toBeUndefined();
    } finally {
      folding();
    }
  });

  // Two modules opened at once: each its own panel, the second putting the first away, and
  // both answered at their places.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("answers two modules opened at once", async () => {
    await withTheAnalysis();
    const other = teModule();
    other[0xff] = 1;
    const store = await memoryStore();
    for (const [bytes, name] of [
      [MODULE, "CpuPei"],
      [other, "CpuDxe"],
    ] as const) {
      await writeAnalysis(
        store,
        {
          sha256: SHA256Digest.of(bytes),
          size: bytes.length,
          name,
          kind: "TE",
          language: "x86:LE:32:default",
          imageBase: "0x0",
        },
        recipe,
        encodeUtf8(ARTIFACT)
      );
    }
    installCodeAnalyses(await readerOver(store));
    drawsPanels = false;
    agent.open(
      Test.image({
        volume: Test.volume({
          files: [MODULE, other].map((body) =>
            Test.sectionedFile({ type: 0x06, sections: [Test.section({ type: 0x12, body })] })
          ),
        }),
      })
    );
    const modules = list(field((await agent.call("code_modules")).json, "modules"));
    expect(modules.length).toBe(2);
    const [first, second] = await Promise.all(
      modules.map((one) => answer({ node: String(field(one, "node")), function: "entry" }))
    );
    expect(workspaceStore.getSnapshot().dock.panels.length).toBe(2);
    expect(field(first, "document")).not.toBe(field(second, "document"));
    expect([field(first, "module"), field(second, "module")].sort()).toEqual(["CpuDxe", "CpuPei"]);
    for (const one of [first, second]) expect(field(one, "function")).toBe("entry");
  });

  // Two places in one module asked at once: one panel, and each answer at the place it asked.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("answers two places of one module asked at once, each at its own", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const [first, second] = await Promise.all([
      answer({ node, function: "entry" }),
      answer({ node, function: "0x220" }),
    ]);
    expect(workspaceStore.getSnapshot().dock.panels.length).toBe(1);
    expect(field(first, "function")).toBe("entry");
    expect(field(second, "function")).toBe("FUN_00000220");
  });

  // A second opening asked while the first is under way goes to its own place too, the panel's
  // pane not made yet.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
  it("opens at the second place when two openings are asked at once", async () => {
    await withTheAnalysis();
    agent.open(image());
    await moduleNode();
    drawsPanels = false;
    const analyses = codeAnalyses();
    const manifest = analyses.index.newest(DIGEST);
    if (manifest === undefined) throw new Error("the analysis should be listed");
    const artifact = await analyses.artifact(manifest);
    const opening = (at: string) =>
      openCodePart({
        parent: "a",
        name: "CpuPei",
        source: [0, MODULE.length],
        manifest,
        artifact,
        codec: codeOpeningCodec({ bytes: MODULE }),
        location: { function: CodeAddress.fromHex(at) },
      });
    const [first, second] = await Promise.all([opening("0x230"), opening("0x220")]);
    expect(second).toBe(first);
    const code = first === undefined ? undefined : paneState(first)?.code;
    if (!showsCode(code)) throw new Error("the panel should be Code");
    const pane = paneFor(code.screen, MODULE, {
      pane: first as PartId,
      origin: undefined,
      onSelectRange: () => undefined,
      onPointBytes: () => undefined,
      onRevealRange: () => undefined,
    });
    expect(pane.selectedFunction?.name).toBe("FUN_00000220");
  });

  // The module's bytes that cannot be read are said, not waited for.
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.Failure.text
  it("refuses a panel whose bytes cannot be read", async () => {
    await withTheAnalysis();
    agent.open(image());
    await moduleNode();
    drawsPanels = false;
    const analyses = codeAnalyses();
    const manifest = analyses.index.newest(DIGEST);
    if (manifest === undefined) throw new Error("the analysis should be listed");
    const part = await openCodePart({
      parent: "a",
      name: "CpuPei",
      source: [0, MODULE.length],
      manifest,
      artifact: await analyses.artifact(manifest),
      codec: codeOpeningCodec({ bytes: MODULE }),
    });
    const held = part === undefined ? undefined : paneState(part);
    if (part === undefined || held === undefined) throw new Error("the panel should be open");
    expect(codePane(part)).toBeUndefined();
    vi.spyOn(held.document, "read").mockRejectedValue(new Error("the session host is gone"));
    const document = agent.service.desk.placeOf(part)?.id ?? "";
    const said = await agent.call("open_code", { document, function: "entry" });
    expect(said.isError).toBe(true);
    expect(said.text).toBe("Those bytes could not be read.");
  });

  // A pane the view draws while the call reads the bytes stays the view's: a move after it still
  // brings the dump to the function.
  // @web-only upstream's pane is made with its panel; here the view and the call may both make it
  it("keeps the view's pane when the view draws it while the bytes are read", async () => {
    await withTheAnalysis();
    agent.open(image());
    await moduleNode();
    drawsPanels = false;
    const analyses = codeAnalyses();
    const manifest = analyses.index.newest(DIGEST);
    if (manifest === undefined) throw new Error("the analysis should be listed");
    const part = await openCodePart({
      parent: "a",
      name: "CpuPei",
      source: [0, MODULE.length],
      manifest,
      artifact: await analyses.artifact(manifest),
      codec: codeOpeningCodec({ bytes: MODULE }),
    });
    const held = part === undefined ? undefined : paneState(part);
    if (part === undefined || held === undefined) throw new Error("the panel should be open");
    expect(codePane(part)).toBeUndefined();
    const revealed: unknown[] = [];
    vi.spyOn(held.document, "read").mockImplementation(async () => {
      const code = paneState(part)?.code;
      if (!showsCode(code)) throw new Error("the panel should show code");
      // The view draws the panel meanwhile, tied to the dump.
      paneFor(code.screen, MODULE, {
        pane: part,
        origin: undefined,
        onSelectRange: () => undefined,
        onPointBytes: () => undefined,
        onRevealRange: (range) => revealed.push(range),
      });
      return MODULE.slice();
    });
    const document = agent.service.desk.placeOf(part)?.id ?? "";
    const said = await agent.call("open_code", { document, function: "entry" });
    expect(said.isError).toBe(false);
    expect(revealed.length).toBeGreaterThan(0);
  });

  // A call that waits for code the store does not give ends when the panel closes, and when the
  // call is withdrawn.
  // @web-only upstream's view outlives its panel, and its task's cancellation ends the wait
  it("ends a wait for code when the panel closes or the call is withdrawn", async () => {
    await withTheAnalysis();
    cutAnalysis(() => new Promise(() => undefined));
    agent.open(image());
    const node = await moduleNode();
    const document = String(field(await answer({ node }), "document"));
    const tool = agent.service.codeTools?.tools().find((one) => one.name === "open_code");
    if (tool === undefined) throw new Error("open_code should be served");
    const run = (signal: CancelSource) =>
      tool.run({
        tool: tool.name,
        arguments: new AgentArguments({ document, address: "0x221" }),
        progress: () => {},
        signal: signal.signal,
      });

    const withdrawn = new CancelSource();
    const cancelled = run(withdrawn).catch((error: unknown) => error);
    await settle();
    withdrawn.cancel();
    expect(await cancelled).toBeInstanceOf(AgentCancelled);

    const closing = run(new CancelSource()).catch((error: unknown) => error);
    await settle();
    const part = expanded();
    if (part === undefined) throw new Error("the panel should be up");
    closePart(part);
    const closed = await closing;
    expect(closed).toBeInstanceOf(AgentToolError);
    expect((closed as Error).message).toMatch(
      /^No open document has the id d\d+\. Call `documents`/
    );
  });

  // A code screen in a slot is the tab's only while the tab shows it: with a comparison open it is
  // none, drawn before or not, and the call asks for the node.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.leaveCodeScreenForComparison
  for (const drawnBefore of [false, true]) {
    it(`takes a slot's code screen for none while a comparison is open${drawnBefore ? ", drawn before" : ""}`, async () => {
      await withTheAnalysis();
      agent.open(MODULE, "a", "CpuPei");
      const analyses = codeAnalyses();
      const manifest = analyses.index.newest(DIGEST);
      if (manifest === undefined) throw new Error("the analysis should be listed");
      const screen = openedCodeScreen(manifest, await analyses.artifact(manifest));
      setPaneCode("a", { kind: "screen", screen });
      const pane = drawnBefore
        ? paneFor(screen, MODULE, {
            pane: "a",
            origin: undefined,
            onSelectRange: () => undefined,
            onPointBytes: () => undefined,
            onRevealRange: () => undefined,
          })
        : undefined;
      pane?.goTo({ function: CodeAddress.fromHex("0x230") });
      agent.open(new Uint8Array(0x40), "b", "other.bin");
      const document = agent.service.desk.placeOf("a")?.id ?? "";
      const said = await agent.call("open_code", { document, function: "0x220" });
      expect(said.isError).toBe(true);
      expect(said.text).toMatch(/^Give the module's image `node` in CpuPei \(d\d+\) — /);
      expect(pane?.selectedFunction?.name).toBe(drawnBefore ? "entry" : undefined);
      expect(drawnBefore || codeScreenPane(screen) === undefined).toBe(true);
    });
  }

  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
  it("refuses a dump with no node, and names the way on", async () => {
    await withTheAnalysis();
    agent.open(image(), "a", "bios.bin");
    await moduleNode();
    const said = await agent.call("open_code", {});
    expect(said.isError).toBe(true);
    expect(said.text).toMatch(
      /^Give the module's image `node` in bios\.bin \(d\d+\) — `code_modules` lists them — or a Code panel as `document`\.$/
    );
  });

  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.location
  it("refuses an address outside the function given", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const said = await agent.call("open_code", { node, function: "entry", address: "0x221" });
    expect(said.text).toBe("0x221 is in FUN_00000220, not in the function given.");
    const nowhere = await agent.call("open_code", { node, address: "0x9999" });
    expect(nowhere.text).toBe(
      'No instruction at 0x9999 in this analysis: give an address `code_query` lists under "instructions".'
    );
  });
});

describe("code_query's live", () => {
  // `live` and `unpublished_writes` come from the Ghidra the setting names, asked through the app
  // with the call's signal; with no server to ask, both are left out.
  // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.init
  // @upstream-differs asked of the main process through the app (`CodeAnalyses.ghidraLive`)
  it("is the server's Ghidra's, asked with the call's signal", async () => {
    await withTheAnalysis();
    const reader = codeAnalyses();
    const query = { module: DIGEST.hex, what: "functions" };
    const without = (await agent.call("code_query", query)).json as Json;
    expect(member(without, "live")).toBeUndefined();
    const asked: { module: string; signal: unknown }[] = [];
    let live: boolean | undefined = true;
    installCodeAnalyses({
      ...reader,
      ghidraLive: async (module, signal) => {
        asked.push({ module: module.hex, signal });
        return live;
      },
    });
    const behind = (await agent.call("code_query", query)).json as Json;
    expect(member(behind, "live")).toBe(true);
    expect(member(behind, "unpublished_writes")).toBe(true);
    live = undefined;
    const closed = (await agent.call("code_query", query)).json as Json;
    expect(member(closed, "live")).toBe(false);
    expect(asked.map((one) => one.module)).toEqual([DIGEST.hex, DIGEST.hex]);
    expect(asked[0]?.signal).toHaveProperty("aborted", false);
  });
});
