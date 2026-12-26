import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openCatalogModule } from "@/core/codeAnalysis/catalogModuleOpening";
import { keptPanel } from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  type AnalysisRecipe,
  AnalysisStats,
  type ModuleIdentity,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { RemoteStoreFailure } from "@/core/codeAnalysis/remoteStore";
import { memoryStore, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";
import type { CatalogPanelState } from "@/core/workspace/workspace";
import {
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { SessionPanels } from "@/state/analysisServer/sessionPanels";
import { bookmarksIn, bookmarksStore, marksFor } from "@/state/bookmarksStore";
import { readCodeScreenFrom, showsCode } from "@/state/codeScreen";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { openCatalogueCode } from "@/state/openLinkedPart";
import type { PartId } from "@/state/paneId";
import { closePart, foldParts, paneState, raisePart, workspaceStore } from "@/state/workspaceStore";
import type { CatalogPanelRead } from "@/tools/codeAnalysisSource";

/**
 * The Analysis Server tab's panels are written with the session and come back.
 *
 * @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests
 * @upstream-differs the store is read by the main process's own function (`keptPanel`), called
 * here as the page's bridge calls it; the agent's cases are in `agentCataloguePanels.test.ts`
 */

const RECIPE: AnalysisRecipe = {
  id: "code-v2-ghidra-12.1.2",
  exporter: 2,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};
const bytesOf = (fill: number) => new Uint8Array(0x100).fill(fill);
const identity = (fill: number, name: string): ModuleIdentity => ({
  sha256: SHA256Digest.of(bytesOf(fill)),
  size: 0x100,
  name,
  kind: "TE",
  language: "x86:LE:32:default",
  imageBase: "0x0",
});
const artifactOf = (name: string) =>
  encodeUtf8(`{"script_version":2,"ghidra":"12.1.2","functions":[
    {"entry":"0x0","name":"entry","c":"return ${name};","instructions":[
      {"address":"0x0","bytes":"90","mnemonic":"NOP","text":"NOP"}]},
    {"entry":"0x10","name":"Second","c":"return 1;","instructions":[
      {"address":"0x10","bytes":"90","mnemonic":"NOP","text":"NOP"}]}]}`);

let store: ContentStore;
/** Puts the module's analysis in the store, and its bytes when `withBytes`. */
async function put(fill: number, name: string, withBytes = true): Promise<SHA256Digest> {
  await writeAnalysis(store, identity(fill, name), RECIPE, artifactOf(name));
  if (withBytes) await store.putObject(bytesOf(fill));
  return identity(fill, name).sha256;
}

/** The manifest of an analysis the store does not hold. */
const gone = (fill: number, name = "CpuPei") =>
  swiftJSONString(
    AnalysisManifest.encode({
      schema: 1,
      module: identity(fill, name),
      recipe: RECIPE,
      artifact: {
        sha256: SHA256Digest.of(encodeUtf8("gone")),
        size: 4,
        mediaType: "application/json",
      },
      source: {},
      analyzedAt: "2026-10-25T15:00:00+00:00",
      stats: AnalysisStats.make(),
    })
  );
const kept = (fill: number, more: Partial<CatalogPanelState> = {}): CatalogPanelState => ({
  module: identity(fill, "").sha256.hex,
  code: { manifest: gone(fill), showsC: true },
  bookmarks: [],
  isRaised: false,
  ...more,
});

const identityDigest = (hex: string): SHA256Digest => {
  const digest = SHA256Digest.fromHex(hex);
  if (digest === undefined) throw new Error("not a digest");
  return digest;
};

/** As the page asks the main process, and reads what it answers. */
async function read(state: CatalogPanelState): Promise<CatalogPanelRead> {
  const told = await keptPanel(store, identityDigest(state.module), state.code.manifest);
  if (!told.atHand) return told;
  const { analysis, ...rest } = told;
  if (analysis === undefined) return rest;
  return {
    ...rest,
    analysis: {
      manifest: AnalysisManifest.decode(readJSON(analysis.manifest), "$"),
      artifact: CodeArtifact.fromData(analysis.artifact),
    },
  };
}

let answered = true;
const makeTab = (given = read) =>
  new SessionPanels({
    read: given,
    storeHasAnswered: () => answered,
    stateIsKnown: async () => {},
  });
const settle = async (tab: SessionPanels) => {
  while (tab.panelsReading !== undefined) await tab.panelsReading;
};
const panels = () =>
  workspaceStore.getSnapshot().dock.panels.map((panel) => `part:${panel}` as PartId);
const raised = () => {
  const { expanded } = workspaceStore.getSnapshot().dock;
  return expanded === undefined ? undefined : `part:${expanded}`;
};
const nameOf = (part: PartId | undefined) => part && paneState(part)?.name;
const rowsOf = (part: PartId) => bookmarksIn(bookmarksStore.getSnapshot(), part).map((m) => m.row);
const closeAll = () => {
  for (const part of panels()) closePart(part);
};
async function openPanel(module: SHA256Digest): Promise<PartId> {
  const opening = await openCatalogModule(store, module);
  if (!opening.ok) throw new Error(opening.failure);
  return openCatalogueCode({ ...opening, artifact: CodeArtifact.fromData(opening.artifact) });
}

beforeEach(async () => {
  store = await memoryStore();
  answered = true;
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({
    launch: () => ({ adopt: false, own: "analysisServer", tab: true }),
    hold: () => {},
  });
});

afterEach(() => {
  closeAll();
  workspaceStore.update((state) => ({ ...state, parts: {}, dock: EMPTY_DOCK }));
  installDesktopWorkspaceForTesting();
  resetWindowLaunchForTesting();
});

describe("the panels of the Analysis Server's tab in the session", () => {
  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testTwoPanelsComeBackWithTheirMarksAndTheOneThatWasUp
  it("come back with their marks, and the one that was up", async () => {
    const [first, second] = [await put(0x90, "CpuPei"), await put(0x91, "PeiCore")];
    const tab = makeTab();
    const a = await openPanel(first);
    await openPanel(second);
    marksFor(a)?.store.toggle(0x20);
    const code = paneState(a)?.code;
    if (!showsCode(code)) throw new Error("no screen");
    // Where the reader went in the pane drawing it.
    readCodeScreenFrom(code.screen, () => ({
      place: { function: "0x10", instruction: "0x10" },
      showsC: false,
    }));
    raisePart(a);
    const written = tab.sessionPanels();
    expect(written?.map((one) => one.module)).toEqual([first.hex, second.hex]);
    expect(written?.map((one) => one.isRaised)).toEqual([true, false]);

    closeAll();
    const again = makeTab();
    again.restorePanels(JSON.parse(JSON.stringify(written)));
    await settle(again);
    const ids = panels();
    expect(ids.map(nameOf)).toEqual(["CpuPei", "PeiCore"]);
    expect(raised()).toBe(ids[0]);
    expect(ids.map(rowsOf)).toEqual([[0x20], []]);
    expect(paneState(ids[0] as PartId)).toMatchObject({ readOnly: true, fromCatalogue: true });
    expect(again.sessionPanels()).toEqual(written);
    // What is written names the module and its analysis, and nothing of the server.
    expect(Object.keys(written?.[0] ?? {}).sort()).toEqual([
      "bookmarks",
      "code",
      "isRaised",
      "module",
    ]);
  });

  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testAPanelNotAtHandIsKeptUntilTheServerAnswersAndComesAsAPill
  it("wait for the server where the module is not at hand, and come as a pill", async () => {
    const module = await put(0x90, "CpuPei", false);
    const other = await put(0x91, "PeiCore");
    const state = kept(0x90, { bookmarks: [{ row: 0x20, name: "" }], isRaised: true });
    const tab = makeTab();
    tab.restorePanels([state]);
    await settle(tab);
    expect(panels()).toEqual([]);
    expect(tab.sessionPanels()).toEqual([state]);
    expect(tab.sessionPanels(), "a second snapshot has it too").toEqual([state]);
    // The reader is in another panel when the server answers.
    const up = await openPanel(other);
    expect(tab.sessionPanels()?.map((one) => one.isRaised)).toEqual([true, false]);
    await store.putObject(bytesOf(0x90));
    tab.openWaitingPanels();
    await settle(tab);
    expect(panels()).toHaveLength(2);
    expect(raised(), "it comes as a pill").toBe(up);
    expect(tab.waitingPanels).toEqual([]);
    const restored = panels()[1] as PartId;
    expect(rowsOf(restored)).toEqual([0x20]);
    expect(showsCode(paneState(restored)?.code)).toBe(true);
    expect(tab.sessionPanels()?.[1]?.module).toBe(module.hex);
  });

  it("come as a pill once fetched, though nothing is up and it was", async () => {
    await put(0x90, "CpuPei", false);
    store.objectSource = async () => bytesOf(0x90);
    const tab = makeTab();
    tab.restorePanels([kept(0x90, { isRaised: true })]);
    await settle(tab);
    expect(panels()).toHaveLength(1);
    expect(raised()).toBeUndefined();
  });

  it("come as a pill when tried again, though the bytes are here and it was up", async () => {
    await put(0x90, "CpuPei", false);
    const tab = makeTab();
    tab.restorePanels([kept(0x90, { isRaised: true })]);
    await settle(tab);
    await store.putObject(bytesOf(0x90));
    tab.openWaitingPanels();
    await settle(tab);
    expect(panels()).toHaveLength(1);
    expect(raised()).toBeUndefined();
  });

  it("do not come over what the reader raised meanwhile", async () => {
    await put(0x90, "CpuPei");
    const other = await put(0x91, "PeiCore");
    const tab = makeTab();
    tab.restorePanels([kept(0x90, { isRaised: true })]);
    const up = await openPanel(other);
    await settle(tab);
    expect(panels()).toHaveLength(2);
    expect(raised()).toBe(up);
  });

  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testClosingTheTabDropsWhatIsStillWaiting
  it("are waited for no more once the tab closes", async () => {
    await put(0x90, "CpuPei", false);
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    tab.dropWaitingPanels();
    await store.putObject(bytesOf(0x90));
    tab.openWaitingPanels();
    await settle(tab);
    expect(panels()).toEqual([]);
    expect(tab.sessionPanels()).toBeUndefined();
  });

  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testClosingTheTabWhileAPanelIsReadOpensNothing
  it("open nothing when the tab closes while one is read", async () => {
    await put(0x90, "CpuPei");
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    const reading = tab.panelsReading;
    tab.dropWaitingPanels();
    await reading;
    expect(panels()).toEqual([]);
  });

  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testAModuleWhoseAnalysisIsGoneOpensAsBytesAndKeepsItsRecord
  it("open as bytes where the analysis is gone, and keep their record", async () => {
    await store.putObject(bytesOf(0x90));
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    const part = panels()[0] as PartId;
    expect(paneState(part)?.code).toBeUndefined();
    expect(nameOf(part)).toBe("CpuPei");
    expect(tab.sessionPanels()).toEqual([kept(0x90)]);
    // Closed, it is not kept alive.
    closePart(part);
    expect(tab.sessionPanels()).toBeUndefined();
  });

  // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testAModuleOpenedMeanwhileIsNotOpenedTwice
  it("are one panel, once, for a module the reader opened meanwhile", async () => {
    const module = await put(0x90, "CpuPei", false);
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    await store.putObject(bytesOf(0x90));
    await openPanel(module);
    expect(tab.sessionPanels()).toHaveLength(1);
    tab.openWaitingPanels();
    await settle(tab);
    expect(panels()).toHaveLength(1);
    expect(tab.waitingPanels).toEqual([]);
  });

  // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#CodeRestoreFailure.mayComeBack
  it("wait where the server gave no answer about the analysis", async () => {
    await store.putObject(bytesOf(0x90));
    store.objectSource = async () => {
      throw new RemoteStoreFailure({ kind: "unreachable", text: "no route" });
    };
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    expect(panels()).toEqual([]);
    expect(tab.sessionPanels()).toEqual([kept(0x90)]);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.storeHasAnswered
  it.each([
    ["before the read", false, true],
    ["after it", true, false],
  ])("wait where whoever keeps the analyses had not answered %s", async (_when, before, after) => {
    await store.putObject(bytesOf(0x90));
    answered = before;
    const tab = makeTab(async (state) => {
      const found = await read(state);
      answered = after;
      return found;
    });
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    expect(panels()).toEqual([]);
    expect(tab.sessionPanels()).toEqual([kept(0x90)]);
  });

  it("do not come back over bytes that are not the module's, or a question refused", async () => {
    store.object = async () => bytesOf(0x91);
    const tab = makeTab();
    tab.restorePanels([kept(0x90)]);
    await settle(tab);
    const refused = makeTab(async () => {
      throw new Error("refused");
    });
    refused.restorePanels([kept(0x91)]);
    await settle(refused);
    expect(panels()).toEqual([]);
    expect(tab.waitingPanels).toHaveLength(1);
    expect(refused.waitingPanels).toHaveLength(1);
  });

  it("are read one after another, and again when asked for meanwhile", async () => {
    const asked: string[] = [];
    let under = 0;
    const tab = makeTab(async (state) => {
      under += 1;
      expect(under).toBe(1);
      asked.push(state.module);
      await Promise.resolve();
      under -= 1;
      return { atHand: false };
    });
    const states = [kept(0x90), kept(0x91)];
    tab.restorePanels(states);
    tab.restorePanels(states);
    tab.openWaitingPanels();
    await settle(tab);
    const modules = states.map((one) => one.module);
    expect(asked).toEqual([...modules, ...modules]);
    expect(tab.waitingPanels).toEqual(states);
  });

  it("keep the marks within the module's bytes, each at its row", async () => {
    await put(0x90, "CpuPei");
    const tab = makeTab();
    const mark = (row: number, name = "") => ({ row, name });
    tab.restorePanels([kept(0x90, { bookmarks: [mark(0x23, "loop"), mark(0x100)] })]);
    await settle(tab);
    const part = panels()[0] as PartId;
    expect(bookmarksIn(bookmarksStore.getSnapshot(), part)).toEqual([mark(0x20, "loop")]);
    expect(tab.sessionPanels()?.[0]?.bookmarks).toEqual([mark(0x20, "loop")]);
  });

  it("are named by their module's digest where the manifest does not read", async () => {
    await store.putObject(bytesOf(0x90));
    const tab = makeTab();
    const state = kept(0x90, { code: { manifest: "{", showsC: true } });
    tab.restorePanels([state]);
    await settle(tab);
    expect(nameOf(panels()[0])).toBe(state.module);
    expect(tab.sessionPanels()).toEqual([state]);
  });

  it("are not written for a part of a dump, or for a tab with none", async () => {
    const tab = makeTab();
    expect(tab.sessionPanels()).toBeUndefined();
    const module = await put(0x90, "CpuPei");
    const part = await openPanel(module);
    foldParts();
    expect(tab.sessionPanels()?.map((one) => one.isRaised)).toEqual([false]);
    workspaceStore.update((state) => {
      const pane = state.parts[part];
      if (pane === undefined) throw new Error("no panel");
      return {
        ...state,
        parts: {
          ...state.parts,
          [part]: { ...pane, origin: { release: () => undefined } as never },
        },
      };
    });
    expect(tab.sessionPanels()).toBeUndefined();
  });
});
