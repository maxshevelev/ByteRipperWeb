import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { LocalizedText } from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import type { CodeScreenState, Workspace } from "@/core/workspace/workspace";
import {
  codeBadge,
  codeComingBack,
  codeScreenRecord,
  onCodeScreenPlace,
  readCodeScreenFrom,
  showsCode,
} from "@/state/codeScreen";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { openCodePart } from "@/state/openLinkedPart";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { paneClosed, panesSwapped } from "@/state/toolController";
import { adoptTaken, bringPane, thisWindow } from "@/state/workspace/paneTransfer";
import { snapshotWorkspace } from "@/state/workspace/workspaceRecorder";
import { restoreFrom } from "@/state/workspace/workspaceRestorer";
import {
  closePane,
  closePart,
  openEmptyInPane,
  type PartId,
  paneState,
  setPaneCode,
  swapPanes,
  workspaceStore,
} from "@/state/workspaceStore";
import {
  CODE_RANGE_ZONE,
  clearCodeRange,
  clearZones,
  publishZones,
  zonesFor,
} from "@/state/zoneStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import type { DependencyOutline } from "@/tools/dependencyOutline";

/**
 * A Code panel in the fragment dock (`Design/CODE_ANALYSIS_CLIENT.md`, stage 6): opened read-only
 * under the `Code` badge, carried to another pane as Code, written down and put back by a relaunch
 * — at the latest reading the store holds — and, where no analysis is to be had, its part's bytes
 * with the panel kept written down.
 *
 * @web-only the stage's done-when, at the level of the stores; upstream's are window tests
 */

const PARENT = Uint8Array.from({ length: 0x400 }, (_, index) => index & 0xff);
const MODULE = PARENT.slice(0x100, 0x200);

const artifactOf = (name: string) =>
  CodeArtifact.fromData(
    encodeUtf8(
      `{"script_version":2,"ghidra":"12.1.2","functions":[{"entry":"0x0","name":"${name}","instructions":[{"address":"0x0","bytes":"90","text":"NOP"}]}]}`
    )
  );

const manifestAt = (rev: number): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "SecCore", kind: "PE32" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8(`artifact ${rev}`)),
    size: 1,
    mediaType: "application/json",
  },
  source: {},
  analyzedAt: "2026-12-18T00:00:00Z",
  stats: AnalysisStats.make(),
  reading: { project: "p", rev },
});

/**
 * The shell's client: the store holding `stored`, each artifact named after its revision, and the
 * page's index `indexed` — the same, unless it has not been answered yet.
 */
function shell(
  stored: AnalysisManifest[],
  options: { readonly reads?: boolean; readonly indexed?: AnalysisManifest[] } = {}
): CodeAnalyses {
  const reads = options.reads ?? true;
  const artifact = async (manifest: AnalysisManifest) => {
    if (!reads) throw new Error("No such object in the store.");
    return artifactOf(`rev ${manifest.reading?.rev}`);
  };
  return {
    available: true,
    index: new CodeAnalysisIndex(options.indexed ?? stored),
    object: () => Promise.reject(new Error("not asked")),
    artifact,
    functions: () => Promise.reject(new Error("not asked")),
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: () => Promise.reject(new Error("not asked")),
    guidRegistry: () => Promise.reject(new Error("not asked")),
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: {
      record: () => Promise.reject(new Error("not asked")),
      nodes: () => Promise.reject(new Error("not asked")),
      parts: () => Promise.reject(new Error("not asked")),
    },
    // The main process's answer, from the store itself: the analysis under the saved key now.
    restore: async (saved) => {
      const manifest =
        stored.find(
          (one) =>
            one.module.sha256.equals(saved.module.sha256) && one.recipe.id === saved.recipe.id
        ) ?? saved;
      return { manifest, artifact: await artifact(manifest) };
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
  // No page draws here: a restore waiting for the grid to lay out waits a frame at a time.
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

async function dumpInA(): Promise<void> {
  openEmptyInPane("a", "bios.bin");
  await paneState("a")?.document.insert(0, PARENT);
}

async function codePanel(manifest = manifestAt(24)): Promise<PartId> {
  const part = await openCodePart({
    parent: "a",
    name: "SecCore ▸ PE32",
    source: [0x100, 0x200],
    manifest,
    artifact: artifactOf("entry"),
    codec: codec(),
  });
  if (part === undefined) throw new Error("the Code panel should open");
  return part;
}

/** A keeper that gives every kept content back as the parent's bytes. */
const keeper = {
  bytesOf: async () => PARENT,
  adopt: async () => ({ joins: [], undoneJoins: [] }),
  keep: async () => undefined,
  forgetReadBacks: async () => undefined,
  takeHistoriesLost: async () => [],
} as unknown as KeptContentClient;

/** `workspace` put back into an empty window. */
async function relaunch(workspace: Workspace): Promise<void> {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  await restoreFrom({ workspace, leftAt: 0, handles: {} }, false, keeper);
}

const thePanel = (): PartId | undefined => {
  const panel = workspaceStore.getSnapshot().dock.panels[0];
  return panel === undefined ? undefined : `part:${panel}`;
};

describe("opening a Code panel", () => {
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testACodePartOpensReadOnlyWithItsPane
  // @upstream-differs no code pane beside the bytes yet, nor its zones, minimap and tool strip
  // rules (G140): the panel is the part's bytes under the Code badge
  it("opens read-only over its parent, under the Code badge", async () => {
    await dumpInA();
    const part = await codePanel();
    const pane = paneState(part);
    expect(pane?.origin?.codec).toBeInstanceOf(ReadOnlyPartCodec);
    expect(pane?.origin?.parent).toBe("a");
    expect(pane?.document.size).toBe(MODULE.length);
    expect(showsCode(pane?.code)).toBe(true);
    expect(codeBadge()).toEqual({
      text: "Code",
      explanation:
        "This panel reads the module's stored code analysis. Its bytes are a read-only snapshot.",
      symbolName: "ellipsis.curlybraces",
    });
    // Asked again for the same module, the open panel is raised.
    expect(await codePanel()).toBe(part);
    expect(workspaceStore.getSnapshot().dock.panels).toHaveLength(1);
  });

  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codePanel
  it("opens one panel for two quick askings, and takes up one held as its bytes", async () => {
    await dumpInA();
    const [first, second] = await Promise.all([codePanel(), codePanel()]);
    expect(second).toBe(first);
    expect(workspaceStore.getSnapshot().dock.panels).toHaveLength(1);
    // One that came back as its bytes is the same module's panel, made Code again.
    const record = codeScreenRecord(paneState(first)?.code);
    if (record === undefined) throw new Error("the panel should have a record");
    setPaneCode(first, { kind: "held", record });
    expect(await codePanel()).toBe(first);
    expect(showsCode(paneState(first)?.code)).toBe(true);
    expect(workspaceStore.getSnapshot().dock.panels).toHaveLength(1);
  });
});

describe("a Code panel carried", () => {
  // A code screen is the tab's whole view: let go on pane B it becomes pane A, so that the tab
  // writes it down once it shows it alone; the dump beside it, never saved, stays as pane B, and
  // a comparison is an ordinary one.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptPanel
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.currentCodeScreen
  it("arrives on pane B as pane A's Code screen, which the tab writes down alone", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    const part = await codePanel();
    await bringPane(undefined, part, "b", false);
    const moved = paneState("a")?.code;
    expect(showsCode(moved)).toBe(true);
    if (!showsCode(moved)) return;
    expect(moved.screen.manifest.reading?.rev).toBe(24);
    expect(paneState("b")?.name).toBe("bios.bin");
    expect(workspaceStore.getSnapshot().activePane).toBe("a");
    expect((await snapshotWorkspace()).workspace.tab.code).toBeUndefined();
    closePane("b");
    const { workspace } = await snapshotWorkspace();
    expect(workspace.tab.code?.manifest).toBe(codeScreenRecord(moved)?.manifest);
  });

  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptCopy
  it("goes as Code in a copy too", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    const part = await codePanel();
    await bringPane(undefined, part, "b", true);
    expect(showsCode(paneState("a")?.code)).toBe(true);
    expect(showsCode(paneState(part)?.code)).toBe(true);
  });

  it("from another window, is read again from the store, and says why when it cannot be", async () => {
    const record: CodeScreenState = {
      manifest: swiftJSONString(AnalysisManifest.encode(manifestAt(24))),
      showsC: true,
    };
    const copy = {
      kind: "copy" as const,
      content: new Blob([MODULE]),
      name: "SecCore ▸ PE32",
      marks: [],
    };
    // Published again since that window opened it: the screen arrives at the store's reading.
    installCodeAnalyses(shell([manifestAt(25)]));
    await adoptTaken("a", { ...copy, code: record });
    const arrived = paneState("a")?.code;
    expect(showsCode(arrived) && arrived.screen.manifest.reading?.rev).toBe(25);
    closePane("a");

    installCodeAnalyses(shell([manifestAt(24)], { reads: false }));
    await adoptTaken("a", { ...copy, code: record });
    expect(paneState("a")?.code).toEqual({ kind: "held", record });
    const alert = workspaceStore.getSnapshot().alert;
    expect(alert?.message).toContain("Opened without their code panel.");
    expect(alert?.message).toContain("No such object in the store.");
  });
  // The dependency expression found for a panel goes with it into a tab of another window.
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testTheDependencyExpressionGoesWithTheCode
  // @upstream-differs the other window reads the screen again from the store, so the expression
  // goes beside its record; a new analysis there keeps it as one in the same window does, which
  // "keeps the dependency expression across a new revision" holds
  it("from another window, keeps the dependency expression it showed", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    const outline: DependencyOutline = { conditions: [{ kind: "always" }] };
    const part = await openCodePart({
      parent: "a",
      name: "SecCore ▸ PE32",
      source: [0x100, 0x200],
      manifest: manifestAt(24),
      artifact: artifactOf("entry"),
      codec: codec(),
      dependencies: outline,
    });
    if (part === undefined) throw new Error("the Code panel should open");
    const taken = await thisWindow.take(part, true);
    expect(taken.kind === "copy" && taken.dependencies).toEqual(outline);
    closePane("a");
    await adoptTaken("a", taken);
    const arrived = paneState("a")?.code;
    expect(showsCode(arrived) && arrived.screen.dependencies).toEqual(outline);
  });
});

describe("a Code panel written down and put back", () => {
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testACodePanelComesBackAtTheLatestReading
  // @upstream-differs no function chosen to compare, until the code pane (G140)
  it("comes back as Code at the latest reading the store holds", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    await codePanel();
    const { workspace } = await snapshotWorkspace();
    const written = workspace.tab.fragments[0]?.code;
    expect(written?.showsC).toBe(true);
    expect(JSON.parse(written?.manifest ?? "{}").reading.rev).toBe(24);

    // Published again while the app was closed.
    installCodeAnalyses(shell([manifestAt(25)]));
    await relaunch(workspace);

    const part = thePanel();
    expect(part).toBeDefined();
    if (part === undefined) return;
    const code = paneState(part)?.code;
    expect(showsCode(code)).toBe(true);
    if (!showsCode(code)) return;
    expect(code.screen.manifest.reading?.rev).toBe(25);
    expect(code.screen.artifact.functions[0]?.name).toBe("rev 25");
    expect(paneState(part)?.origin?.codec).toBeInstanceOf(ReadOnlyPartCodec);
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
  });

  it("comes back as Code while the page's index has not been answered yet", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    await codePanel();
    const { workspace } = await snapshotWorkspace();

    // At launch the index is still empty; the store, read by the main process, is not.
    installCodeAnalyses(shell([manifestAt(25)], { indexed: [] }));
    await relaunch(workspace);
    const part = thePanel();
    if (part === undefined) throw new Error("the part should come back");
    const code = paneState(part)?.code;
    expect(showsCode(code) && code.screen.manifest.reading?.rev).toBe(25);
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
  });

  it("brings a tab that is a code screen back as one", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    await bringPane(undefined, await codePanel(), "b", false);
    // Written while the tab shows it alone: the dump it came out of closed beside it.
    closePane("b");
    const { workspace } = await snapshotWorkspace();
    expect(workspace.tab.code).toBeDefined();

    await relaunch(workspace);
    const code = paneState("a")?.code;
    expect(showsCode(code)).toBe(true);
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
  });

  it("reads in a browser as the part's bytes, the panel kept written down", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    await codePanel();
    const { workspace } = await snapshotWorkspace();
    const record = workspace.tab.fragments[0]?.code;

    installCodeAnalyses();
    await relaunch(workspace);

    const part = thePanel();
    if (part === undefined) throw new Error("the part should come back");
    expect(paneState(part)?.document.size).toBe(MODULE.length);
    expect(showsCode(paneState(part)?.code)).toBe(false);
    // Nothing said: a browser shows no code anywhere.
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
    const again = await snapshotWorkspace();
    expect(again.workspace.tab.fragments[0]?.code).toEqual(record);
  });

  it("opens as its part's bytes where the artifact is missing, and says why", async () => {
    installCodeAnalyses(shell([manifestAt(24)]));
    await dumpInA();
    await codePanel();
    const { workspace } = await snapshotWorkspace();

    installCodeAnalyses(shell([manifestAt(24)], { reads: false }));
    await relaunch(workspace);

    const part = thePanel();
    if (part === undefined) throw new Error("the part should come back");
    expect(paneState(part)?.document.size).toBe(MODULE.length);
    expect(showsCode(paneState(part)?.code)).toBe(false);
    const alert = workspaceStore.getSnapshot().alert;
    expect(alert?.message).toContain("Opened without their code panel.");
    expect(alert?.message).toContain("SecCore ▸ PE32");
    expect(codeScreenRecord(paneState(part)?.code)).toEqual(workspace.tab.fragments[0]?.code);
  });

  it("brings a tab that was a code screen back as one", async () => {
    const record: CodeScreenState = {
      manifest: swiftJSONString(AnalysisManifest.encode(manifestAt(24))),
      showsC: false,
      selectedFunction: 0,
    };
    const back = await codeComingBack(record, shell([manifestAt(24)]));
    expect(back.reason).toBeUndefined();
    expect(codeScreenRecord(back.code)).toEqual(record);
    const broken = await codeComingBack({ manifest: "{", showsC: true }, shell([]));
    expect(broken.code).toEqual({ kind: "held", record: { manifest: "{", showsC: true } });
    expect(broken.reason).toBe("The saved description of the analysis could not be read.");
  });
});

describe("a Code panel's choices written down", () => {
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.captureCodeScreenState
  it("writes down what the pane drawing the screen has chosen, not what it opened at", async () => {
    await dumpInA();
    const part = await codePanel();
    const code = paneState(part)?.code;
    if (code === undefined || code.kind !== "screen") throw new Error("the panel should be Code");
    const opened = codeScreenRecord(code);
    expect(opened?.selectedFunction).toBeUndefined();
    readCodeScreenFrom(code.screen, () => ({
      selectedFunction: 2,
      selectedInstruction: 5,
      showsC: false,
      topLines: { "0x1000": 7 },
    }));
    const record = codeScreenRecord(code);
    expect(record).toMatchObject({ selectedFunction: 2, selectedInstruction: 5, showsC: false });
    expect(record?.topLines).toEqual({ "0x1000": 7 });
    expect(record?.manifest).toBe(opened?.manifest);
  });

  // A link to the code from the UEFI tree's run-time data opens the panel at the address it names,
  // and moves one already open there.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openCode
  it("opens the code at a place, and moves an open panel there", async () => {
    await dumpInA();
    const at = { address: new CodeAddress(0n) };
    const open = () =>
      openCodePart({
        parent: "a",
        name: "SecCore ▸ PE32",
        source: [0x100, 0x200],
        manifest: manifestAt(24),
        artifact: artifactOf("entry"),
        codec: codec(),
        location: at,
      });
    const part = await open();
    if (part === undefined) throw new Error("the Code panel should open");
    const code = paneState(part)?.code;
    if (code === undefined || code.kind !== "screen") throw new Error("the panel should be Code");
    expect(code.screen.kept).toMatchObject({
      selectedFunction: 0,
      selectedInstruction: 0,
      place: { instruction: "0x0" },
    });
    const went: unknown[] = [];
    onCodeScreenPlace(code.screen, (location) => went.push(location));
    expect(await open()).toBe(part);
    expect(went).toEqual([at]);
  });
});

describe("the code screen's zone", () => {
  const codeZone = {
    zones: [{ id: CODE_RANGE_ZONE, name: "entry", start: 0, end: 4 }],
    focus: CODE_RANGE_ZONE,
  };
  const toolZone = {
    zones: [{ id: "uefi.node", name: "Volume", start: 0, end: 4 }],
    focus: "uefi.node",
  };

  // The zone goes with the panel, as upstream's `close` takes it before the dock lets the panel go.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.close
  // @web-only the stores' half; upstream's is the window's
  it("goes when the Code panel closes", async () => {
    await dumpInA();
    const part = await codePanel();
    publishZones(part, codeZone);
    expect(zonesFor(part).focus).toBe(CODE_RANGE_ZONE);
    closePart(part);
    expect(zonesFor(part).zones).toEqual([]);
  });

  // Another document in a pane that was a code screen ends the screen, and its zone with it; a
  // tool's map is left alone.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.apply
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.clearCodeRange
  // @web-only the stores' half; upstream's is the window's
  it("goes when the code screen's pane takes another document or closes, and a tool's stays", async () => {
    await dumpInA();
    const part = await codePanel();
    const code = paneState(part)?.code;
    setPaneCode("a", code);
    publishZones("a", codeZone);
    expect(zonesFor("a").focus).toBe(CODE_RANGE_ZONE);
    openEmptyInPane("a", "other.bin");
    expect(zonesFor("a").zones, "another document").toEqual([]);

    await paneState("a")?.document.insert(0, PARENT);
    setPaneCode("a", code);
    publishZones("a", codeZone);
    expect(zonesFor("a").focus).toBe(CODE_RANGE_ZONE);
    closePane("a");
    expect(zonesFor("a").zones, "the pane closed").toEqual([]);

    await dumpInA();
    setPaneCode("a", code);
    publishZones("a", toolZone);
    expect(zonesFor("a").focus).toBe("uefi.node");
    openEmptyInPane("a", "again.bin");
    expect(zonesFor("a").focus, "a tool's map is not the code screen's").toBe("uefi.node");
    clearCodeRange("a");
    expect(zonesFor("a").focus).toBe("uefi.node");
  });

  /** A code screen in pane A with its zone, and a second file in B. */
  async function codeScreenBesideAFile() {
    await dumpInA();
    const code = paneState(await codePanel())?.code;
    setPaneCode("a", code);
    publishZones("a", codeZone);
    openEmptyInPane("b", "second.bin");
    await paneState("b")?.document.insert(0, PARENT);
    return code;
  }

  // The panes change places, and the code screen's zone goes with its file, as upstream's lives in
  // the file's `PaneViewModel`.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.swapPanes
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.zones
  // @web-only the stores' half; upstream's zones move with the object that holds them
  it("goes with its file when the panes swap", async () => {
    await codeScreenBesideAFile();
    panesSwapped();
    swapPanes();
    expect(zonesFor("b").focus, "the code screen's file is in B").toBe(CODE_RANGE_ZONE);
    expect(zonesFor("a").zones, "A holds the second file").toEqual([]);
    clearZones("a");
    clearZones("b");
  });

  // Pane A closed beside a second file: the second file moves into A, the code screen closes in
  // B, and nothing of its zone is left on the file now in A — the shell's order for a close.
  // @upstream ByteRipperApp/Window/WindowViewModel.swift#WindowViewModel.closePane
  // @web-only the stores' half; upstream's zones move with the object that holds them
  it("leaves nothing on the other file when its pane A closes", async () => {
    await codeScreenBesideAFile();
    panesSwapped();
    swapPanes();
    paneClosed("b");
    closePane("b");
    expect(paneState("a")?.name).toBe("second.bin");
    expect(zonesFor("a").zones).toEqual([]);
    expect(zonesFor("b").zones).toEqual([]);
  });

  // Two code screens swap their zones; a tool's map stays with its slot when no code screen's
  // comes into it.
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.zones
  // @web-only the stores' half; a tool publishes and clears its zones by its own slot
  it("swaps with another code screen's, and leaves a tool's where it is", async () => {
    const code = await codeScreenBesideAFile();
    setPaneCode("b", code);
    const other = {
      zones: [{ id: CODE_RANGE_ZONE, name: "other", start: 4, end: 8 }],
      focus: CODE_RANGE_ZONE,
    };
    publishZones("b", other);
    swapPanes();
    expect(zonesFor("a").zones[0]?.name).toBe("other");
    expect(zonesFor("b").zones[0]?.name).toBe("entry");

    publishZones("a", toolZone);
    publishZones("b", toolZone);
    swapPanes();
    expect(zonesFor("a").focus).toBe("uefi.node");
    expect(zonesFor("b").focus).toBe("uefi.node");
    clearZones("a");
    clearZones("b");
  });
});
