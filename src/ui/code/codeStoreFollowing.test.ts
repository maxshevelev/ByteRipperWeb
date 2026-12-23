import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { CodeAnalysisLocation } from "@/core/codeAnalysis/codeAnalysisLocation";
import { ANALYSIS_UNREACHABLE } from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { RemoteStoreFailure } from "@/core/codeAnalysis/remoteStore";
import { LocalizedText } from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import {
  giveCodeScreenDependencies,
  openedCodeScreen,
  showsCode,
  storedReading,
} from "@/state/codeScreen";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { openCodePart } from "@/state/openLinkedPart";
import { bringPane } from "@/state/workspace/paneTransfer";
import {
  closePane,
  closePart,
  openEmptyInPane,
  type PaneId,
  type PartId,
  paneState,
  setPaneCode,
  workspaceStore,
} from "@/state/workspaceStore";
import { CODE_RANGE_ZONE, clearZones, zonesFor } from "@/state/zoneStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { recipeSummary } from "@/ui/code/CodePane";
import { codeStoreChanged, joinScreenSeams, paneFor } from "@/ui/code/CodeScreenView";
import { type CodePaneController, NO_COMPARISON } from "@/ui/code/codePaneController";
import { CodeRevisionSeen, SeenRecord } from "@/ui/code/codeRevisionSeen";

/**
 * A Code panel follows its analysis: published again, the panel open over the dump draws the new
 * reading in the pane it has, where the reader was.
 */

const PARENT = Uint8Array.from({ length: 0x400 }, (_, index) => index & 0xff);
const MODULE = Uint8Array.from({ length: 0x100 }, () => 0x90);

const artifactData = (functions: readonly (readonly [string, string])[]): string =>
  `{"script_version":2,"ghidra":"12.1.2","functions":[${functions
    .map(
      ([entry, name]) =>
        `{"entry":"${entry}","name":"${name}","c":"return 0;","instructions":[{"address":"${entry}","bytes":"90","mnemonic":"NOP","text":"NOP"}]}`
    )
    .join(",")}]}`;

const manifestOf = (
  data: string,
  rev?: number,
  recipe = "code-v2-ghidra-12.1.2"
): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei", kind: "TE" },
  recipe: { id: recipe, exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8(data)),
    size: data.length,
    mediaType: "application/json",
  },
  source: {},
  analyzedAt: "2026-12-21T00:00:00Z",
  stats: AnalysisStats.make(),
  reading: rev === undefined ? undefined : { project: "p", rev },
});

/**
 * The shell's client over a store holding `stored`, each artifact read from its text. An artifact
 * it holds no text of is refused as the shell refuses it: the store's failure said through
 * `analysisProblem`, or the marker of a server that could not be reached.
 */
function shell(
  stored: readonly AnalysisManifest[],
  texts: readonly string[],
  options: {
    readonly failure?: unknown;
    readonly artifact?: (manifest: AnalysisManifest) => Promise<CodeArtifact>;
  } = {}
): CodeAnalyses {
  const byDigest = new Map(texts.map((text) => [SHA256Digest.of(encodeUtf8(text)).hex, text]));
  const failure =
    options.failure ??
    new RemoteStoreFailure({ kind: "refused", status: 404, message: "no such object", rights: [] });
  return {
    available: true,
    index: new CodeAnalysisIndex([...stored]),
    object: () => Promise.reject(new Error("not asked")),
    artifact:
      options.artifact ??
      (async (manifest) => {
        const text = byDigest.get(manifest.artifact.sha256.hex);
        if (text === undefined) {
          throw new Error(
            CodeAnalysisLocation.analysisProblem(failure, true) ?? ANALYSIS_UNREACHABLE
          );
        }
        return CodeArtifact.fromData(encodeUtf8(text));
      }),
    functions: () => Promise.reject(new Error("not asked")),
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: () => Promise.reject(new Error("not asked")),
    restore: () => Promise.reject(new Error("not asked")),
    guidRegistry: () => Promise.resolve(GuidRegistry.make()),
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: {
      record: () => Promise.reject(new Error("not asked")),
      nodes: () => Promise.reject(new Error("not asked")),
      parts: () => Promise.reject(new Error("not asked")),
    },
  };
}

const codec = () =>
  new ReadOnlyPartCodec(
    MODULE,
    LocalizedText.of("This cannot be put back"),
    LocalizedText.of("A code analysis is a snapshot; edit the dump and analyze the module again.")
  );

beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

afterEach(() => {
  installCodeAnalyses();
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
});

/** A Code panel open over a dump in pane A, its pane drawn as `CodeScreenView` draws it. */
async function openPanel(manifest: AnalysisManifest, data: string) {
  openEmptyInPane("a", "bios.bin");
  await paneState("a")?.document.insert(0, PARENT);
  const part = await openCodePart({
    parent: "a",
    name: "CpuPei body",
    source: [0x100, 0x200],
    manifest,
    artifact: CodeArtifact.fromData(encodeUtf8(data)),
    codec: codec(),
  });
  if (part === undefined) throw new Error("the Code panel should open");
  const code = paneState(part)?.code;
  if (!showsCode(code)) throw new Error("the panel should be Code");
  const pane = paneFor(code.screen, MODULE, {
    pane: part,
    origin: undefined,
    onSelectRange: () => undefined,
    onPointBytes: () => undefined,
    onRevealRange: () => undefined,
  });
  return { part: part as PartId, pane };
}

/** The tab as a module's code screen: its one pane, the module's bytes, drawn as Code. */
async function openTab(manifest: AnalysisManifest, data: string) {
  openEmptyInPane("a", "SecCore ▸ PE32");
  await paneState("a")?.document.insert(0, MODULE);
  const screen = openedCodeScreen(manifest, CodeArtifact.fromData(encodeUtf8(data)));
  setPaneCode("a", { kind: "screen", screen });
  const pane = paneFor(screen, MODULE, {
    pane: "a",
    origin: undefined,
    onSelectRange: () => undefined,
    onPointBytes: () => undefined,
    onRevealRange: () => undefined,
  });
  return { pane };
}

/** An answer the test gives when it chooses. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("a Code panel carried into a slot of the window", () => {
  /** An EC flash image: flat, its addresses its offsets. */
  const FLASH = (() => {
    const bytes = new Uint8Array(0x1000);
    bytes[0] = 0x02;
    bytes.fill(0xa5, 0x40, 0x46);
    bytes[0x4a] = 0x5a;
    bytes[0x4b] = 0x5a;
    bytes[0x4c] = 0xaa;
    bytes[0x4e] = 0x55;
    bytes[0x4f] = 0x55;
    return bytes;
  })();
  const DATA = JSON.stringify({
    script_version: 13,
    ghidra: "12.2",
    program: { language: "NDS32:LE:32:default" },
    blocks: [{ name: "flash", start: "0x0", end: "0xFFF", executable: true, initialized: true }],
    functions: [
      {
        entry: "0x220",
        name: "FanSet",
        c: "void FanSet(void)\n{\n}\n",
        instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
      },
      {
        entry: "0x240",
        name: "StepDelay",
        c: "void StepDelay(void)\n{\n}\n",
        instructions: [{ address: "0x240", bytes: "C3", text: "RET" }],
      },
    ],
  });
  const MANIFEST: AnalysisManifest = {
    ...manifestOf(DATA, 24),
    module: { sha256: SHA256Digest.of(FLASH), size: FLASH.length, name: "Ec", kind: "EC" },
  };
  const seamsOn = (pane: PaneId, selected: number[] = []) => ({
    pane,
    origin: undefined,
    onSelectRange: (range: { readonly start: number }) => void selected.push(range.start),
    onPointBytes: () => undefined,
    onRevealRange: () => undefined,
  });

  // The screen keeps its pane, which is joined again to where it is shown: a function's zone and
  // a selection go to the slot, not to the panel that closed.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  // @web-only the panel's half: `CodeScreenView` joins the pane as it is drawn in the slot
  /** A Code panel over the image in pane A, its pane drawn and its first function its zone. */
  async function openFlashPanel(data = DATA) {
    const manifest =
      data === DATA ? MANIFEST : { ...manifestOf(data, 24), module: MANIFEST.module };
    installCodeAnalyses(shell([manifest], [data]));
    openEmptyInPane("a", "ec.bin");
    await paneState("a")?.document.insert(0, FLASH);
    const part = await openCodePart({
      parent: "a",
      name: "Ec",
      source: [0, FLASH.length],
      manifest,
      artifact: CodeArtifact.fromData(encodeUtf8(data)),
      codec: new ReadOnlyPartCodec(
        FLASH,
        LocalizedText.of("This cannot be put back"),
        LocalizedText.of("A code analysis is a snapshot.")
      ),
    });
    if (part === undefined) throw new Error("the Code panel should open");
    const panel = paneState(part)?.code;
    if (!showsCode(panel)) throw new Error("the panel should be Code");
    const pane = paneFor(panel.screen, FLASH, seamsOn(part));
    pane.selectFunction(0);
    expect(zonesFor(part).focus, "the panel's own zone").toBe(CODE_RANGE_ZONE);
    return { part: part as PartId, panel, pane };
  }

  /** The panel carried into pane B of this window, which makes it the tab's pane A. */
  async function carried(part: PartId) {
    await bringPane(undefined, part, "b", false);
    const code = paneState("a")?.code;
    if (!showsCode(code)) throw new Error("the slot should be Code");
    return code.screen;
  }

  /** A function selected and an instruction chosen land on pane A, and nothing on the part. */
  function landsOnTheSlot(pane: CodePaneController, part: PartId, selected: readonly number[]) {
    pane.selectFunction(1);
    expect(zonesFor("a").focus).toBe(CODE_RANGE_ZONE);
    expect(zonesFor("a").zones[0]?.start).toBe(0x240);
    expect(zonesFor(part).zones).toEqual([]);
    pane.selectInstruction(0);
    expect(selected).toEqual([0x220]);
    clearZones("a");
  }

  // The screen keeps its pane, which is joined again to where it is shown: a function's zone and
  // a selection go to the slot, not to the panel that closed.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  // @web-only the panel's half: `CodeScreenView` joins the pane as it is drawn in the slot
  it("sends its zone and its selections to the slot", async () => {
    const { part, panel, pane } = await openFlashPanel();
    const screen = await carried(part);
    expect(screen).toBe(panel.screen);
    const selected: number[] = [];
    joinScreenSeams(pane, seamsOn("a", selected));
    landsOnTheSlot(pane, part, selected);
  });

  // A new revision draws a new screen in the same pane; carried after it, the pane is still
  // joined again to the slot.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.replaceCodeScreen
  // @web-only the panel's half: `CodeScreenView` joins the pane as it is drawn in the slot
  it("does so after a new revision too", async () => {
    const { part, panel, pane } = await openFlashPanel();
    const again = DATA.replace("StepDelay", "StepDelayed");
    installCodeAnalyses(
      shell(
        [
          {
            ...manifestOf(again, 25),
            module: MANIFEST.module,
          },
        ],
        [again]
      )
    );
    await codeStoreChanged(part);
    const redrawn = paneState(part)?.code;
    if (!showsCode(redrawn)) throw new Error("the panel should stay Code");
    expect(redrawn.screen).not.toBe(panel.screen);

    const screen = await carried(part);
    const selected: number[] = [];
    // As `CodeScreenView` draws the screen in the slot: the same pane, joined to it.
    expect(paneFor(screen, FLASH, seamsOn("a", selected))).toBe(pane);
    landsOnTheSlot(pane, part, selected);
  });

  // A copy is a screen of its own, drawn by a pane of its own from where the panel stood: the two
  // go their own way from there.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptCopy
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.screen
  // @web-only the panel's half: `CodeScreenView` draws the copy's screen in the slot
  it("copied, is a screen of its own at the place the panel shows", async () => {
    const { part, panel, pane } = await openFlashPanel();
    pane.selectFunction(1);
    // StepDelay left with no comparison: a choice the copy shows too.
    pane.chooseRevisionMenuTag(NO_COMPARISON);
    const stepDelay = 0x240n;
    expect(pane.keptComparisons.get(stepDelay)).toEqual({ kind: "noComparison" });
    await bringPane(undefined, part, "b", true);
    const copy = paneState("a")?.code;
    if (!showsCode(copy)) throw new Error("the slot should be Code");
    expect(copy.screen).not.toBe(panel.screen);
    expect(copy.screen.kept.selectedFunction).toBe(1);
    const copied = paneFor(copy.screen, FLASH, seamsOn("a"));
    expect(copied).not.toBe(pane);
    expect(copied.selectedFunction?.name).toBe("StepDelay");
    expect(copied.keptComparisons.get(stepDelay)).toEqual({ kind: "noComparison" });

    copied.selectFunction(0);
    copied.chooseRevisionMenuTag(NO_COMPARISON);
    expect(copied.keptComparisons.get(0x220n)).toEqual({ kind: "noComparison" });
    expect(pane.keptComparisons.has(0x220n), "the panel's comparisons stay its own").toBe(false);
    expect(pane.selectedFunction?.name, "the panel stays where it was").toBe("StepDelay");
    expect(zonesFor("a").zones[0]?.start).toBe(0x220);
    expect(zonesFor(part).zones[0]?.start, "the panel's zone stays its own").toBe(0x240);
    clearZones("a");
    clearZones(part);
  });

  /** Four functions over the image, two of them calling the one that calls the fourth. */
  const CALLS = JSON.stringify({
    script_version: 13,
    ghidra: "12.2",
    program: { language: "NDS32:LE:32:default" },
    blocks: [{ name: "flash", start: "0x0", end: "0xFFF", executable: true, initialized: true }],
    functions: [
      ["0x220", "A", [], ["0x260"]],
      ["0x240", "B", [], ["0x260"]],
      ["0x260", "Shared", ["0x220", "0x240"], ["0x280"]],
      ["0x280", "Leaf", ["0x260"], []],
    ].map(([entry, name, callers, callees]) => ({
      entry,
      name,
      callers,
      callees,
      c: `void ${name}(void)\n{\n}\n`,
      instructions: [{ address: entry, bytes: "C3", text: "RET" }],
    })),
  });

  /** The call tree around Shared, its place under B opened. */
  async function openedUnderB() {
    const opened = await openFlashPanel(CALLS);
    opened.pane.selectFunction(2);
    opened.pane.setFunctionOrder("calls");
    opened.pane.toggleCalls([1, 2]);
    const entries = opened.pane.openCallEntries;
    expect(entries.length).toBeGreaterThan(0);
    return { ...opened, entries };
  }

  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.screen
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
  // @web-only the panel's half: `CodeScreenView` draws the copy's screen in the slot
  it("copied, keeps the call tree's open places", async () => {
    const { part, entries } = await openedUnderB();
    await bringPane(undefined, part, "b", true);
    const copy = paneState("a")?.code;
    if (!showsCode(copy)) throw new Error("the slot should be Code");
    const copied = paneFor(copy.screen, FLASH, seamsOn("a"));
    expect(copied.openCallEntries).toEqual(entries);
    clearZones("a");
    clearZones(part);
  });

  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.replaceCodeScreen
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.redrawCodeScreen
  it("keeps the call tree's open places across a new revision", async () => {
    const { part, pane, entries } = await openedUnderB();
    const again = CALLS.replace('"Leaf"', '"LeafRenamed"');
    installCodeAnalyses(shell([{ ...manifestOf(again, 25), module: MANIFEST.module }], [again]));
    await codeStoreChanged(part);
    const redrawn = paneState(part)?.code;
    expect(showsCode(redrawn) && redrawn.screen.manifest.reading?.rev).toBe(25);
    expect(pane.openCallEntries).toEqual(entries);
    clearZones(part);
  });
});

describe("a Code panel's code read as it is shown", () => {
  const json = (entry: string, name: string, code: boolean) => {
    const c = `void ${name}(void) { }`;
    const body = code
      ? `"c":"${c}","instructions":[{"address":"${entry}","bytes":"C3","mnemonic":"RET","text":"RET"}]`
      : `"fingerprint":"${CodeArtifact.fingerprint(name, undefined, c)}"`;
    return `{"entry":"${entry}","name":"${name}","size":1,${body}}`;
  };
  const cut = (name: string, code: boolean) =>
    `{"script_version":9,"program":{"image_base":"0x0"},"functions":[${json("0x0", name, code)}]}`;

  // The loader is the reading's: a new reading's function is never asked of the artifact before,
  // which may have another function at that entry.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testANewReadingDoesNotAskTheLoaderOfTheOneBefore
  // @upstream-differs the pane's one loader asks the store for the artifact of the reading the
  // pane holds when it asks, where upstream's is the artifact's own and is given again with the
  // reading: so it is stated over the panel, where the loader is made
  it("asks a new reading's function of the new reading's artifact", async () => {
    const before = cut("Alpha", false);
    const later = cut("Gamma", false);
    const whole = new Map([
      [
        SHA256Digest.of(encodeUtf8(before)).hex,
        CodeArtifact.fromData(encodeUtf8(cut("Alpha", true))),
      ],
      [
        SHA256Digest.of(encodeUtf8(later)).hex,
        CodeArtifact.fromData(encodeUtf8(cut("Gamma", true))),
      ],
    ]);
    const asked: string[] = [];
    const reading = (stored: AnalysisManifest, text: string): CodeAnalyses => ({
      ...shell([stored], [text]),
      functions: async (_entries, artifact) => {
        asked.push(artifact.hex);
        return [...(whole.get(artifact.hex)?.functions ?? [])];
      },
    });
    const first = manifestOf(before, 24);
    installCodeAnalyses(reading(first, before));
    const { part, pane } = await openPanel(first, before);
    pane.selectFunction(0);
    for (let at = 0; at < 20; at++) await Promise.resolve();
    expect(pane.cText().text).toContain("void Alpha(void)");
    expect(asked).toEqual([first.artifact.sha256.hex]);

    const second = manifestOf(later, 25);
    installCodeAnalyses(reading(second, later));
    await codeStoreChanged(part);
    for (let at = 0; at < 20; at++) await Promise.resolve();
    expect(pane.model.functions.map((fn) => fn.name)).toEqual(["Gamma"]);
    expect(asked.slice(1).every((hex) => hex === second.artifact.sha256.hex)).toBe(true);
    expect(pane.cText().text, "the old artifact's code is not the new one's").not.toContain(
      "Alpha"
    );
    expect(pane.cText().text).toContain("void Gamma(void)");
  });
});

describe("a Code panel following the store", () => {
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testAnOpenCodePanelFollowsARepublishedReading
  it("draws a republished reading on the same function by address", async () => {
    const before = artifactData([
      ["0x0", "entry"],
      ["0x10", "FUN_00000010"],
    ]);
    const after = artifactData([
      ["0x0", "entry"],
      ["0x8", "FUN_00000008"],
      ["0x10", "LoadMicrocode"],
    ]);
    const first = manifestOf(before);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    pane.selectFunction(1);
    expect(pane.selectedFunction?.name).toBe("FUN_00000010");

    installCodeAnalyses(shell([manifestOf(after, 1)], [after]));
    await codeStoreChanged(part);

    // The panel drew the new reading, on the function it was on although its index moved.
    expect(pane.selectedFunction?.name).toBe("LoadMicrocode");
    const code = paneState(part)?.code;
    expect(showsCode(code) && code.screen.manifest.reading?.rev).toBe(1);
  });

  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.replaceCodeScreen
  it("changes only the data of a panel: the pane and the tab in front stay", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 24);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    pane.showInterfacesTab(true);

    installCodeAnalyses(shell([manifestOf(after, 25)], [after]));
    await codeStoreChanged(part);

    const code = paneState(part)?.code;
    if (!showsCode(code)) throw new Error("the panel should stay Code");
    expect(code.screen.manifest.reading?.rev).toBe(25);
    // The code pane is not rebuilt: the screen drawn next is drawn by the same one.
    expect(
      paneFor(code.screen, MODULE, {
        pane: part,
        origin: undefined,
        onSelectRange: () => undefined,
        onPointBytes: () => undefined,
        onRevealRange: () => undefined,
      })
    ).toBe(pane);
    expect(pane.selectedFunction?.name).toBe("SecStartup");
    expect(pane.showsInterfacesTab).toBe(true);
    expect(pane.manifest.reading?.rev).toBe(25);
  });

  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeStoreChanged
  it("leaves a screen whose analysis is unchanged, or gone, as it is", async () => {
    const data = artifactData([["0x0", "entry"]]);
    const first = manifestOf(data, 3);
    installCodeAnalyses(shell([first], [data]));
    const { part } = await openPanel(first, data);
    const shown = paneState(part)?.code;

    await codeStoreChanged(part);
    expect(paneState(part)?.code).toBe(shown);

    installCodeAnalyses(shell([], []));
    await codeStoreChanged(part);
    expect(paneState(part)?.code).toBe(shown);
  });

  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testACodeTabFollowsARepublishedReading
  it("draws a tab that is a code screen from a republished reading", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 24);
    installCodeAnalyses(shell([first], [before]));
    const { pane } = await openTab(first, before);
    // The reader's tab: a new revision is data, not a new screen.
    pane.showInterfacesTab(true);

    installCodeAnalyses(shell([manifestOf(after, 25)], [after]));
    await codeStoreChanged("a");

    const code = paneState("a")?.code;
    if (!showsCode(code)) throw new Error("the tab should stay Code");
    expect(code.screen.manifest.reading?.rev).toBe(25);
    expect(pane.selectedFunction?.name).toBe("SecStartup");
    // The code pane is not rebuilt.
    expect(
      paneFor(code.screen, MODULE, {
        pane: "a",
        origin: undefined,
        onSelectRange: () => undefined,
        onPointBytes: () => undefined,
        onRevealRange: () => undefined,
      })
    ).toBe(pane);
    expect(pane.showsInterfacesTab).toBe(true);
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.recipeLoadFailed
  // @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.analysisProblem
  it("keeps the analysis it has when the new one cannot be read, and says why", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    const shown = paneState(part)?.code;

    // The store lists the new reading, and the server does not hold its code.
    installCodeAnalyses(shell([manifestOf(after, 2)], [before]));
    await codeStoreChanged(part);

    expect(paneState(part)?.code).toBe(shown);
    expect(pane.manifest.reading?.rev).toBe(1);
    expect(pane.shownProblem).toBe("The server does not hold the code of this analysis.");

    // A server that could not be reached says nothing in the dump bar: the cloud shows it.
    installCodeAnalyses(
      shell([manifestOf(after, 2)], [before], {
        failure: new RemoteStoreFailure({ kind: "unreachable", text: "gone" }),
      })
    );
    await codeStoreChanged(part);
    expect(paneState(part)?.code).toBe(shown);
    expect(pane.analysisProblem).toBeUndefined();
  });

  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testAnotherRecipeRedrawsTheSamePanel
  // @upstream-differs the other recipe's analysis comes as the store's later reading of the module,
  // which the panel follows (`storedReading`); upstream's test hands it to `redrawCode` directly
  it("draws another recipe's analysis in the same panel", async () => {
    const one = artifactData([["0x0", "first"]]);
    const two = artifactData([["0x0", "second"]]);
    const first = manifestOf(one, 1);
    installCodeAnalyses(shell([first], [one]));
    const { part, pane } = await openPanel(first, one);
    const expanded = workspaceStore.getSnapshot().dock.expanded;
    expect(pane.manifest.recipe.id).toBe("code-v2-ghidra-12.1.2");

    const newer = manifestOf(two, 2, "code-v3-ghidra-12.2");
    const second: AnalysisManifest = {
      ...newer,
      recipe: { id: "code-v3-ghidra-12.2", exporter: 3, ghidra: "12.2", script: "ExportCode.java" },
    };
    installCodeAnalyses(shell([first, second], [one, two]));
    await codeStoreChanged(part);
    expect(pane.manifest.recipe.id).toBe("code-v3-ghidra-12.2");
    expect(recipeSummary(pane.manifest)).toBe("code-v3 · Ghidra 12.2");
    expect(pane.selectedFunction?.name).toBe("second");
    expect(workspaceStore.getSnapshot().dock.expanded).toBe(expanded);
  });

  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testARedrawKeepsWhereTheReaderWentMeanwhile
  // @upstream-differs the other reading comes as the store's later revision of the module, which
  // the panel follows by itself, where upstream's test asks the panel to draw another recipe
  it("opens the new reading where the reader went while the store answered", async () => {
    const before = artifactData([
      ["0x0", "first"],
      ["0x10", "other"],
    ]);
    const after = artifactData([
      ["0x0", "second"],
      ["0x10", "other"],
    ]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    expect(pane.selectedFunction?.name).toBe("first");
    pane.showDecompiledC(true);
    const answer = deferred<CodeArtifact>();
    installCodeAnalyses(shell([manifestOf(after, 2)], [], { artifact: () => answer.promise }));
    const redraw = codeStoreChanged(part);
    // Before the store has answered.
    pane.selectFunction(1);
    pane.showDecompiledC(false);
    answer.resolve(CodeArtifact.fromData(encodeUtf8(after)));
    await redraw;
    expect(pane.manifest.reading?.rev).toBe(2);
    // The reader is not put back.
    expect(pane.selectedFunction?.name).toBe("other");
    expect(pane.showsC).toBe(false);
  });

  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testTheDependencyExpressionGoesWithTheCode
  it("keeps the dependency expression across a new revision", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    const outline = { conditions: [{ kind: "always" as const }] };
    const opened = paneState(part)?.code;
    if (!showsCode(opened)) throw new Error("the panel should be Code");
    giveCodeScreenDependencies(opened.screen, outline);
    installCodeAnalyses(shell([manifestOf(after, 2)], [after]));
    await codeStoreChanged(part);
    expect(pane.manifest.reading?.rev).toBe(2);
    expect(pane.dependencies).toEqual(outline);
    const now = paneState(part)?.code;
    expect(showsCode(now) && now.screen.dependencies).toEqual(outline);
  });

  // Several looks at the store while it answers: each asks, the last is the one drawn, and the
  // reader's moves meanwhile are kept.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeStoreChanged
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.codeRedraws
  it("asks for every change that comes while the store answers, and draws the last once", async () => {
    const before = artifactData([
      ["0x0", "entry"],
      ["0x10", "other"],
    ]);
    const after = artifactData([
      ["0x0", "SecStartup"],
      ["0x10", "other"],
    ]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    const answers: ((artifact: CodeArtifact) => void)[] = [];
    installCodeAnalyses(
      shell([manifestOf(after, 2)], [], {
        artifact: () => new Promise<CodeArtifact>((resolve) => answers.push(resolve)),
      })
    );
    const drawn: unknown[] = [];
    const stop = workspaceStore.subscribe(() => {
      const code = paneState(part)?.code;
      if (drawn.at(-1) !== code) drawn.push(code);
    });
    // The same reading, asked for three times; the reader moves on between the asks.
    const asks = [codeStoreChanged(part)];
    pane.selectFunction(1);
    asks.push(codeStoreChanged(part), codeStoreChanged(part));
    expect(answers.length).toBe(3);
    // The earlier asks' answers, whenever they come, are let go.
    for (const answer of answers) answer(CodeArtifact.fromData(encodeUtf8(after)));
    await Promise.all(asks);
    stop();
    expect(drawn.length).toBe(1);
    expect(pane.manifest.reading?.rev).toBe(2);
    expect(pane.selectedFunction?.name).toBe("other");
    // Asked again once drawn, the store holds nothing newer: nothing is asked.
    await codeStoreChanged(part);
    expect(answers.length).toBe(3);
  });

  // Two analyses asked for one after the other: the later one stays, whichever the store answers
  // first; a failure of the earlier one, coming late, says nothing on the pane.
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testTheAnalysisAskedForLastIsTheOneShown
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.Entry.redraws
  // @upstream-differs the second analysis is the store's later revision, which the panel follows by
  // itself, where upstream's test asks the panel to draw each of two recipes ten times
  it("draws the analysis asked for last, whichever the store answers first", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const two = artifactData([["0x0", "Two"]]);
    const three = artifactData([["0x0", "Three"]]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    const asked: {
      rev: number | undefined;
      answer: (artifact: CodeArtifact) => void;
      fail: (error: Error) => void;
    }[] = [];
    const hanging = (manifest: AnalysisManifest) =>
      new Promise<CodeArtifact>((answer, fail) =>
        asked.push({ rev: manifest.reading?.rev, answer, fail })
      );
    installCodeAnalyses(shell([manifestOf(two, 2)], [], { artifact: hanging }));
    const earlier = codeStoreChanged(part);
    installCodeAnalyses(shell([manifestOf(three, 3)], [], { artifact: hanging }));
    const later = codeStoreChanged(part);
    // The later one is asked at once, not after the earlier one's answer.
    expect(asked.map((each) => each.rev)).toEqual([2, 3]);
    asked[1]?.answer(CodeArtifact.fromData(encodeUtf8(three)));
    await later;
    expect(pane.manifest.reading?.rev).toBe(3);
    expect(pane.selectedFunction?.name).toBe("Three");
    // The earlier answer, after the later one's: let go.
    asked[0]?.answer(CodeArtifact.fromData(encodeUtf8(two)));
    await earlier;
    expect(pane.manifest.reading?.rev).toBe(3);

    // Again, the earlier one failing late.
    const four = artifactData([["0x0", "Four"]]);
    const five = artifactData([["0x0", "Five"]]);
    asked.length = 0;
    installCodeAnalyses(shell([manifestOf(four, 4)], [], { artifact: hanging }));
    const failing = codeStoreChanged(part);
    installCodeAnalyses(shell([manifestOf(five, 5)], [], { artifact: hanging }));
    const drawn = codeStoreChanged(part);
    asked[1]?.answer(CodeArtifact.fromData(encodeUtf8(five)));
    await drawn;
    asked[0]?.fail(new Error("The server does not hold the code of this analysis."));
    await failing;
    expect(pane.manifest.reading?.rev).toBe(5);
    expect(pane.analysisProblem).toBeUndefined();
  });

  // A new screen in the pane is asked for at once, while an ask for the screen before still waits.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.Entry.redraws
  it("asks for a new screen in the pane without waiting for the one before", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    const hung = deferred<CodeArtifact>();
    installCodeAnalyses(shell([manifestOf(after, 2)], [], { artifact: () => hung.promise }));
    const old = codeStoreChanged(part);
    // Another screen given to the pane meanwhile, drawn by a pane of its own.
    const other = openedCodeScreen(first, CodeArtifact.fromData(encodeUtf8(before)));
    setPaneCode(part, { kind: "screen", screen: other });
    const drawing = paneFor(other, MODULE, {
      pane: part,
      origin: undefined,
      onSelectRange: () => undefined,
      onPointBytes: () => undefined,
      onRevealRange: () => undefined,
    });
    installCodeAnalyses(shell([manifestOf(after, 2)], [after]));
    await codeStoreChanged(part);
    expect(drawing.manifest.reading?.rev).toBe(2);
    hung.resolve(CodeArtifact.fromData(encodeUtf8(after)));
    await old;
    expect(pane.manifest.reading?.rev).toBe(1);
  });

  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.redrawCodeScreen
  it("draws nothing over a pane that went, or took another screen, while the store answered", async () => {
    const before = artifactData([["0x0", "entry"]]);
    const after = artifactData([["0x0", "SecStartup"]]);
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);

    // Another screen given to the pane meanwhile.
    const answer = deferred<CodeArtifact>();
    installCodeAnalyses(shell([manifestOf(after, 2)], [], { artifact: () => answer.promise }));
    const redraw = codeStoreChanged(part);
    const other = openedCodeScreen(first, CodeArtifact.fromData(encodeUtf8(before)));
    setPaneCode(part, { kind: "screen", screen: other });
    answer.resolve(CodeArtifact.fromData(encodeUtf8(after)));
    await redraw;
    const code = paneState(part)?.code;
    expect(showsCode(code) && code.screen).toBe(other);
    expect(pane.manifest.reading?.rev).toBe(1);

    // The pane closed meanwhile, the store failing: no throw, nothing said.
    const { part: again, pane: second } = await openPanel(first, before);
    const failing = deferred<CodeArtifact>();
    installCodeAnalyses(shell([manifestOf(after, 2)], [], { artifact: () => failing.promise }));
    const gone = codeStoreChanged(again);
    closePart(again);
    failing.reject(new Error("The server does not hold the code of this analysis."));
    await expect(gone).resolves.toBeUndefined();
    expect(second.analysisProblem).toBeUndefined();
  });
});

describe("the reading a screen follows", () => {
  const data = artifactData([["0x0", "entry"]]);
  const other = artifactData([["0x0", "renamed"]]);

  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeStoreChanged
  it("follows the reading to a later revision under another recipe", () => {
    const shown = manifestOf(data, 4);
    const newer = manifestOf(other, 5, "code-v3-ghidra-12.1.2");
    const index = new CodeAnalysisIndex([shown, newer]);
    expect(storedReading(index, shown)?.recipe.id).toBe("code-v3-ghidra-12.1.2");
  });

  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeStoreChanged
  it("takes a new reading over the same artifact as a revision to show", () => {
    const shown = manifestOf(data, 4);
    const described = manifestOf(data, 5);
    expect(storedReading(new CodeAnalysisIndex([described]), shown)?.reading?.rev).toBe(5);
  });

  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeStoreChanged
  it("names nothing while the store holds the same analysis, or none", () => {
    const shown = manifestOf(data, 4);
    expect(storedReading(new CodeAnalysisIndex([shown]), shown)).toBeUndefined();
    expect(storedReading(CodeAnalysisIndex.empty, shown)).toBeUndefined();
  });
});

describe("a Code panel's New marks, from the store", () => {
  /** One function F at 0x100 named `name`, its C `c`. */
  const oneFunction = (c: string, name = "F", signature?: string): string =>
    JSON.stringify({
      script_version: 2,
      ghidra: "12.1.2",
      functions: [
        {
          entry: "0x100",
          name,
          ...(signature === undefined ? {} : { signature }),
          c,
          instructions: [{ address: "0x100", bytes: "90", mnemonic: "NOP", text: "NOP" }],
        },
      ],
    });

  /** Waits for `ready`, a step of the event loop at a time, as long as a reader would. */
  async function until(ready: () => boolean): Promise<void> {
    for (let step = 0; step < 100 && !ready(); step += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  const held = new Map<string, string>();
  beforeAll(() => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
      removeItem: (key: string) => void held.delete(key),
      key: (index: number) => [...held.keys()][index] ?? null,
      get length() {
        return held.size;
      },
    });
  });
  afterEach(() => held.clear());

  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testAFunctionMarkedNewShowsTheComparisonItStandsFor
  it("shows the comparison a function marked New stands for", async () => {
    const before = oneFunction("void F(void)\n{\n  Old();\n}\n");
    const after = oneFunction("void F(void)\n{\n  New();\n}\n");
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    pane.selectFunction(0);
    pane.modeChanged(true);

    installCodeAnalyses(shell([manifestOf(after, 2)], [after]));
    await codeStoreChanged(part);

    expect(pane.manifest.reading?.rev).toBe(2);
    expect(pane.newMarks.map((mark) => mark.entry.value)).toEqual([0x100n]);
    await until(() => pane.showsRevisionDiff);
    expect(pane.showsRevisionDiff).toBe(true);
  });

  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testAPlateSaysWhyAFunctionIsNewWhenTheCodeDidNotChange
  it("says on a plate why a function is New when its code did not change", async () => {
    const body = "void F(void)\n\n{\n  A();\n}\n";
    const before = oneFunction(body, "FUN_0012AB40", "void FUN_0012AB40(void)");
    const after = oneFunction(body, "PspSmmFatalError", "void PspSmmFatalError(UINT32 ErrorCode)");
    const first = manifestOf(before, 1);
    installCodeAnalyses(shell([first], [before]));
    const { part, pane } = await openPanel(first, before);
    pane.selectFunction(0);
    pane.modeChanged(true);

    installCodeAnalyses(shell([manifestOf(after, 2)], [after]));
    await codeStoreChanged(part);

    await until(() => pane.newBannerIsShown);
    expect(pane.newBannerIsShown).toBe(true);
    expect(pane.showsRevisionDiff).toBe(false);
  });

  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testNewMarksComeBackAfterARestart
  it("puts the New marks back up after a restart", async () => {
    const oldCode = "void Long(void)\n{\n  Old();\n}\n";
    const newCode = "void Long(void)\n{\n  New();\n}\n";
    const old = oneFunction(oldCode, "Long");
    const now = oneFunction(newCode, "Long");
    const manifest = manifestOf(now, 2);
    const digest = (text: string) => SHA256Digest.of(encodeUtf8(text));
    // Revision 1 is what the reader last saw, and 2 is what the store holds now.
    const store = shell([manifest], [now]);
    installCodeAnalyses({
      ...store,
      reviewHistory: () =>
        Promise.resolve({
          schema: 1,
          module: manifest.module.sha256,
          revisions: [
            {
              rev: 1,
              review: digest("review"),
              artifact: digest(old),
              recordedAt: "2026-12-20T00:00:00Z",
            },
            {
              rev: 2,
              review: digest("review 2"),
              artifact: manifest.artifact.sha256,
              recordedAt: "2026-12-21T00:00:00Z",
            },
          ],
        }),
      revisionCode: (artifact) =>
        artifact.hex === digest(old).hex
          ? Promise.resolve(CodeArtifact.fromData(encodeUtf8(old)))
          : Promise.reject(new Error("no such revision")),
    });
    // The records the last launch left: the function was seen at r1, as it read then.
    CodeRevisionSeen.save(
      new Map([
        ["0x100", { revision: 1, fingerprint: SeenRecord.fingerprint("Long", undefined, oldCode) }],
      ]),
      manifest.module.sha256,
      manifest.recipe.id
    );
    CodeRevisionSeen.write();

    const { pane } = await openPanel(manifest, now);
    pane.modeChanged(true);
    await until(() => pane.newMarks.length > 0);
    expect(pane.newMarks.map((mark) => mark.entry.value)).toEqual([0x100n]);
    await until(() => pane.showsRevisionDiff);
    expect(pane.showsRevisionDiff).toBe(true);
  });
});
