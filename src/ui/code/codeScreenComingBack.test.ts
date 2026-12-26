import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { textQuery } from "@/core/find/textFindContent";
import { LocalizedText } from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import type { CodeScreenState, Workspace } from "@/core/workspace/workspace";
import {
  codeScreenInFront,
  codeScreenOf,
  codeScreenRecord,
  openedCodeScreen,
  showsCode,
} from "@/state/codeScreen";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { openCodePart } from "@/state/openLinkedPart";
import type { PaneId } from "@/state/paneId";
import {
  barFor,
  closeSearch,
  editQuery,
  openSearch,
  searchStore,
  setSearchedCode,
} from "@/state/searchStore";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { toolSelectionAllowed } from "@/state/toolController";
import { snapshotWorkspace } from "@/state/workspace/workspaceRecorder";
import { restoreFrom } from "@/state/workspace/workspaceRestorer";
import {
  closePane,
  closePart,
  openEmptyInPane,
  type PartId,
  paneState,
  setPaneCode,
  WORKSPACE_SURFACE,
  workspaceStore,
} from "@/state/workspaceStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { CodeSearchPlaces } from "@/ui/code/codePaneController";
import { paneFor } from "@/ui/code/codeScreenWiring";

/**
 * A code screen written down by the workspace and put back by a relaunch, its pane drawn as
 * `CodeScreenView` draws it: the place, ASM or C, the line each function was left at and the
 * Search tab come back with it.
 *
 * @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests
 */

const PARENT = Uint8Array.from({ length: 0x1000 }, () => 0x77);
const MODULE = Uint8Array.from({ length: 0x100 }, () => 0x90);

const oneFunction = (entry: string, name: string, c: string): string =>
  JSON.stringify({
    script_version: 2,
    ghidra: "12.1.2",
    functions: [
      {
        entry,
        name,
        c,
        instructions: [{ address: entry, bytes: "90", mnemonic: "NOP", text: "NOP" }],
      },
    ],
  });

const manifestOf = (data: string, rev?: number): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8(data)),
    size: data.length,
    mediaType: "application/json",
  },
  source: {},
  analyzedAt: "2026-12-25T00:00:00Z",
  stats: AnalysisStats.make(),
  reading: rev === undefined ? undefined : { project: "p", rev },
});

/**
 * The shell's client over a store holding `data`'s analysis, or — `reads: false` — one whose
 * analysis is out of reach, as a store moved away is.
 */
function shell(data: string, manifest: AnalysisManifest, reads = true): CodeAnalyses {
  const artifact = async () => {
    if (!reads) throw new Error("No such object in the store.");
    return CodeArtifact.fromData(encodeUtf8(data));
  };
  return {
    available: true,
    index: new CodeAnalysisIndex([manifest]),
    object: () => Promise.reject(new Error("not asked")),
    artifact,
    functions: () => Promise.reject(new Error("not asked")),
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: () => Promise.reject(new Error("not asked")),
    guidRegistry: () => Promise.resolve(GuidRegistry.make()),
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: {
      record: () => Promise.reject(new Error("not asked")),
      nodes: () => Promise.reject(new Error("not asked")),
      parts: () => Promise.reject(new Error("not asked")),
    },
    restore: async () => ({ manifest, artifact: await artifact() }),
  };
}

const codec = () =>
  new ReadOnlyPartCodec(
    MODULE,
    LocalizedText.of("This cannot be put back"),
    LocalizedText.of("A code analysis is a snapshot; edit the dump and analyze the module again.")
  );

/** A keeper that gives every kept content back as the bytes it was given. */
const keeperOf = (bytes: Uint8Array) =>
  ({
    bytesOf: async () => bytes,
    adopt: async () => ({ joins: [], undoneJoins: [] }),
    keep: async () => undefined,
    forgetReadBacks: async () => undefined,
    takeHistoriesLost: async () => [],
  }) as unknown as KeptContentClient;

beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

function emptyWindow(): void {
  closeSearch(WORKSPACE_SURFACE);
  setSearchedCode(WORKSPACE_SURFACE, undefined);
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
}

afterEach(() => {
  installCodeAnalyses();
  emptyWindow();
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
});

/** The pane drawing the code `pane` shows, as `CodeScreenView` draws it. */
function drawn(pane: PaneId) {
  const code = paneState(pane)?.code;
  if (!showsCode(code)) throw new Error("the pane should be Code");
  return paneFor(code.screen, MODULE, {
    pane,
    origin: undefined,
    onSelectRange: () => undefined,
    onPointBytes: () => undefined,
    onRevealRange: () => undefined,
  });
}

/** A Code panel open over a dump in pane A. */
async function openPanel(data: string, manifest: AnalysisManifest): Promise<PartId> {
  openEmptyInPane("a", "bios.bin");
  await paneState("a")?.document.insert(0, PARENT);
  const part = await openCodePart({
    parent: "a",
    name: "SecCore ▸ PE32",
    source: [0x100, 0x200],
    manifest,
    artifact: CodeArtifact.fromData(encodeUtf8(data)),
    codec: codec(),
  });
  if (part === undefined) throw new Error("the Code panel should open");
  return part as PartId;
}

/** The tab as the module's code screen: its one pane, the module's bytes, drawn as Code. */
async function openTab(data: string, manifest: AnalysisManifest, name: string): Promise<void> {
  openEmptyInPane("a", name);
  await paneState("a")?.document.insert(0, MODULE);
  const screen = openedCodeScreen(manifest, CodeArtifact.fromData(encodeUtf8(data)));
  setPaneCode("a", { kind: "screen", screen });
}

/** `workspace` put back into an empty window, its kept contents read as `bytes`. */
async function relaunch(workspace: Workspace, bytes: Uint8Array) {
  emptyWindow();
  workspaceStore.update((state) => ({ ...state, alert: undefined }));
  await restoreFrom({ workspace, leftAt: 0, handles: {} }, false, keeperOf(bytes));
  return workspaceStore.getSnapshot().alert;
}

const thePanel = (): PartId | undefined => {
  const panel = workspaceStore.getSnapshot().dock.panels[0];
  return panel === undefined ? undefined : `part:${panel}`;
};

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 400 && !condition(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("a code screen coming back with the workspace", () => {
  // Where each function was left in its code is part of the screen: the workspace keeps it per
  // function, and the panel opens at that line, not at the function's top.
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testAWorkspaceKeepsWhereEachFunctionWasLeft
  it("keeps where each function was left", async () => {
    const body = Array.from({ length: 60 }, (_, index) => `  Step${index + 1}();\n`).join("");
    const data = oneFunction("0x100", "Long", `void Long(void)\n{\n${body}}\n`);
    const manifest = manifestOf(data, 24);
    installCodeAnalyses(shell(data, manifest));
    const part = await openPanel(data, manifest);
    const pane = drawn(part);
    pane.restoreTopLines({ "0x100": 20 });
    expect(pane.topLinePositions["0x100"], "the pane reads the function from line 20").toBe(20);

    const { workspace } = await snapshotWorkspace();
    expect(await relaunch(workspace, PARENT), "nothing to say").toBeUndefined();
    const restored = thePanel();
    if (restored === undefined) throw new Error("the panel should come back");
    expect(drawn(restored).topLinePositions["0x100"], "the workspace kept the line").toBe(20);
  });

  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testCodePanelComesBackAsCode
  // @upstream-differs the panel's frame against the dock is the page's layout, which no store
  // test lays out
  it("brings a Code panel back as Code, on its function and its C", async () => {
    const data = oneFunction("0x0", "entry", "return 0;");
    const manifest = manifestOf(data);
    installCodeAnalyses(shell(data, manifest));
    const part = await openPanel(data, manifest);
    drawn(part).restore(undefined, 0, 0, true);
    const { workspace } = await snapshotWorkspace();
    const saved = workspace.tab.fragments[0]?.code;
    expect(saved?.selectedFunction).toBe(0);
    expect(saved?.place?.function, "the place is kept by address as well").toBeDefined();
    expect(saved?.showsC).toBe(true);

    expect(await relaunch(workspace, PARENT), "nothing to say").toBeUndefined();
    const restored = thePanel();
    if (restored === undefined) throw new Error("the code panel came back, not a plain part");
    const pane = drawn(restored);
    expect(pane.showsC).toBe(true);
    expect(pane.selectedFunction?.name).toBe("entry");
    expect(toolSelectionAllowed(restored)).toBe(false);
    expect(codeScreenInFront(restored), "no map over it either").toBe(true);
  });

  // A record a hand or a fault has been in: what is wrong in it is passed over, the panel is not.
  it.each([
    ["place", null],
    ["place", { function: 7, instruction: [] }],
    ["topLines", null],
    ["topLines", { "0x0": "twenty" }],
    ["search", null],
    ["search", 5],
  ])("draws a Code panel whose record is damaged at %s: %j", async (field, value) => {
    const data = oneFunction("0x0", "entry", "return 0;");
    const manifest = manifestOf(data);
    installCodeAnalyses(shell(data, manifest));
    const part = await openPanel(data, manifest);
    drawn(part).restore(undefined, 0, 0, true);
    const { workspace } = await snapshotWorkspace();
    const [fragment] = workspace.tab.fragments;
    const code = { ...fragment?.code, [field]: value };
    const damaged = {
      ...workspace,
      tab: { ...workspace.tab, fragments: [{ ...fragment, code }] },
    } as unknown as Workspace;

    expect(await relaunch(damaged, PARENT), "nothing to say").toBeUndefined();
    const restored = thePanel();
    if (restored === undefined) throw new Error("the panel should come back");
    const pane = drawn(restored);
    expect(pane.showsC, "the rest of the record holds").toBe(true);
    expect(pane.selectedFunction?.name).toBe("entry");
    expect(pane.topLinePositions).toEqual({});
    expect(pane.showsSearchTab).toBe(false);
  });

  it("takes no function or instruction from a record that names none by number", async () => {
    const data = oneFunction("0x0", "entry", "return 0;");
    installCodeAnalyses(shell(data, manifestOf(data)));
    const { code } = paneState(await openPanel(data, manifestOf(data))) ?? {};
    if (!showsCode(code)) throw new Error("the panel is a code screen");
    const record = {
      manifest: "",
      showsC: true,
      selectedFunction: "first",
      selectedInstruction: {},
    };
    const { kept } = codeScreenOf(record as unknown as CodeScreenState, code.screen);
    expect(kept.selectedFunction).toBeUndefined();
    expect(kept.selectedInstruction).toBeUndefined();
  });

  // A tab torn off from the dock is a code screen too, and comes back as one rather than as an
  // ordinary tab of the same bytes.
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testACodeTabComesBackAsCode
  it("brings a code tab back as Code, and keeps it written down while it cannot", async () => {
    const data = oneFunction("0x0", "entry", "return 1;");
    const manifest = manifestOf(data);
    installCodeAnalyses(shell(data, manifest));
    await openTab(data, manifest, "code-tab");
    drawn("a").restore(undefined, 0, 0, true);
    const { workspace } = await snapshotWorkspace();
    expect(workspace.tab.code).toBeDefined();

    expect(await relaunch(workspace, MODULE), "nothing to say").toBeUndefined();
    expect(showsCode(paneState("a")?.code), "the tab is still a code screen").toBe(true);
    expect(drawn("a").showsC).toBe(true);
    expect(drawn("a").selectedFunction?.name).toBe("entry");

    // The analysis out of reach: the tab opens as bytes, the warning says why, and what is
    // written next still holds the panel.
    installCodeAnalyses(shell(data, manifest, false));
    const refused = await relaunch(workspace, MODULE);
    expect(showsCode(paneState("a")?.code)).toBe(false);
    // The warning names it, and says why.
    expect(refused?.message).toContain("Opened without their code panel.");
    expect(refused?.message).toContain("code-tab");
    expect(refused?.message).toContain("No such object in the store.");
    const without = (await snapshotWorkspace()).workspace;
    expect(without.tab.code, "the next launch can still bring it back").toEqual(workspace.tab.code);
    // A comparison is an ordinary one: neither a held record nor a screen is the tab's then.
    // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.heldCode
    openEmptyInPane("b", "beside.bin");
    expect((await snapshotWorkspace()).workspace.tab.code).toBeUndefined();
    closePane("b");

    installCodeAnalyses(shell(data, manifest));
    expect(await relaunch(without, MODULE), "nothing to say").toBeUndefined();
    expect(showsCode(paneState("a")?.code), "and does").toBe(true);
    // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.currentCodeScreen
    openEmptyInPane("b", "beside.bin");
    expect(
      (await snapshotWorkspace()).workspace.tab.code,
      "written while the tab shows it"
    ).toBeUndefined();
    closePane("b");
    expect((await snapshotWorkspace()).workspace.tab.code).toBeDefined();

    // Another file in that pane is no longer what the panel was about.
    openEmptyInPane("a", "other");
    await paneState("a")?.document.insert(0, Uint8Array.of(1, 2, 3));
    expect((await snapshotWorkspace()).workspace.tab.code).toBeUndefined();
  });

  // A code tab's searches come back: the bar over the code open with its pattern, and the
  // Search tab in front with its search run again, its rules and its places in the field.
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testACodeTabsSearchesComeBack
  // @upstream-differs the bar keeps its own pattern: the web keeps no find pasteboard, which
  // upstream's Search tab writes "Status" to and every field takes it from
  it("brings a code tab's searches back", async () => {
    const data = oneFunction("0x0", "entry", "return Status;");
    const manifest = manifestOf(data);
    installCodeAnalyses(shell(data, manifest));
    await openTab(data, manifest, "code-search");
    const code = drawn("a");
    setSearchedCode(WORKSPACE_SURFACE, code);
    openSearch(WORKSPACE_SURFACE);
    editQuery("return", WORKSPACE_SURFACE);
    code.showSearchInFunctions(barFor(searchStore.getSnapshot(), WORKSPACE_SURFACE).query);
    code.setSearchTabQuery({ text: "Status", caseSensitive: true, wholeWord: true });
    code.searchPlaces = CodeSearchPlaces.code;
    code.searchAllFunctions(textQuery("Status", true, true));
    await until(() => code.searchItems.length > 0);
    const { workspace } = await snapshotWorkspace();
    expect(workspace.tab.code?.search).toEqual({
      pattern: "Status",
      caseSensitive: true,
      wholeWord: true,
      scope: "functions",
      places: ["code"],
    });
    expect(workspace.tab.surface.findPattern?.text, "the bar over the code, as any bar").toBe(
      "return"
    );

    expect(await relaunch(workspace, MODULE), "nothing to say").toBeUndefined();
    const restored = drawn("a");
    expect(restored.showsSearchTab).toBe(true);
    await until(() => restored.searchItems.length > 0);
    expect(
      restored.searchItems.map((item) => item.name),
      "the search ran again"
    ).toEqual(["entry"]);
    expect(restored.searchRecord()?.places).toEqual(["code"]);
    expect(restored.searchTabQuery).toEqual({
      text: "Status",
      caseSensitive: true,
      wholeWord: true,
    });
    const bar = barFor(searchStore.getSnapshot(), WORKSPACE_SURFACE);
    expect(bar.open, "the bar is back over the code").toBe(true);
    expect(bar.query).toBe("return");
    expect(codeScreenRecord(paneState("a")?.code)?.search).toEqual(workspace.tab.code?.search);
  });
});
