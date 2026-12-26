/**
 * The pane's own reading of its ME region, and who pays for it.
 *
 * Analysing the region is the most expensive read the application makes, and
 * two panels present it — the ME Analyzer and the UEFI Structure's grafted
 * sub-tree (G57). Upstream keeps one analysis on the pane so the second panel
 * costs nothing (`PaneUEFIState.meAnalysis`); here it is kept in the firmware
 * store, keyed by what it was read against.
 *
 * The worker is faked, and answers only what a case tells it to.
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import { analysisWith, efsVolumeFixture } from "@/tools/meaTesting";
import type { FirmwareWorkerRequest, JobId } from "@/workers/protocol";

let posted: FirmwareWorkerRequest[] = [];
/** Never cleared: the store keeps one worker per pane for the module's life. */
const listeners: ((event: { data: unknown }) => void)[] = [];

class FakeWorker {
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (type === "message") listeners.push(listener);
  }
  removeEventListener(): void {}
  terminate(): void {}
  postMessage(request: FirmwareWorkerRequest): void {
    posted.push(request);
  }
}

(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const {
  analyzePaneMe,
  heldPaneMe,
  closeFirmware,
  fileNamesPaneMe,
  noteFirmwareContentChange,
  noteFirmwareOperations,
  openFirmware,
} = await import("@/state/firmwareStore");
const { editingHooks, openInPane, workspaceStore } = await import("@/state/workspaceStore");

const reply = (response: unknown) => {
  for (const listener of listeners) listener({ data: response });
};

// Every ask carries a job id; the language, which is not an ask, does not.
const sent = (kind: string) =>
  posted.filter(
    (request): request is Extract<FirmwareWorkerRequest, { id: JobId }> =>
      request.kind === kind && "id" in request
  );

/** The one thing a names ask can be answered with: nothing found for any file. */
const fileNamesResponse = (id: number) => ({
  kind: "meFileNames",
  id,
  mfs: undefined,
  efs: undefined,
  config: undefined,
});

/** Answers the names ask that is outstanding, as the worker would. */
function answerFileNames(): void {
  const ask = sent("meFileNames").at(-1);
  if (ask === undefined) throw new Error("a names ask should have been sent");
  reply(fileNamesResponse(ask.id));
}

/** Answers the ME ask that is outstanding, as the worker would. */
function answerAnalysis(analysis?: FirmwareAnalysis): void {
  const ask = sent("meAnalyze").at(-1);
  if (ask === undefined) throw new Error("an analysis should have been asked for");
  reply({
    kind: "meAnalyze",
    id: ask.id,
    regionOffset: 0x1000,
    analysis,
    problem: analysis === undefined ? "no ME region" : undefined,
  });
}

/** An analysis with a Huffman module to check, which the dictionaries read more of. */
const wantingDictionaries = (): FirmwareAnalysis =>
  analysisWith({
    codePartition: {
      name: "FTPR",
      offset: 0x1000,
      headerVersion: 2,
      headerLength: 0x14,
      numModules: 1,
      checksumValid: true,
      modules: [{ name: "pm", offset: 0x100, size: 0x100, isHuffman: true }],
      extensions: [],
    },
  });

/** The pane, with a tree the worker has answered for: asks go out only then. */
function readyPane(): void {
  openInPane("a", {
    name: "dump.bin",
    size: 0x100,
    lastModified: 0,
    source: new Blob([new Uint8Array(0x100)]),
  });
  openFirmware("a", new Blob([new Uint8Array(0x100)]));
  const open = sent("openFirmware").at(-1);
  if (open === undefined) throw new Error("the parse should have been sent");
  reply({ kind: "firmwareRoots", id: open.id, size: 0x100, roots: [], diagnostics: [] });
  posted = [];
}

beforeEach(() => {
  posted = [];
  // The pane goes and its reading with it, so each case starts with an empty
  // cache — as a reader who set the tool to None and came back would.
  closeFirmware("a");
  workspaceStore.update((state) => ({ ...state, panes: { a: undefined, b: undefined } }));
  readyPane();
});

describe("the pane's ME analysis", () => {
  it("is read once for the same bytes and the same database", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis();
    await expect(first).resolves.toMatchObject({ regionOffset: 0x1000 });
    expect(sent("meAnalyze")).toHaveLength(1);

    // The second panel asks the same question and is answered from the pane.
    await expect(analyzePaneMe("a", "MEA.dat", undefined, undefined)).resolves.toMatchObject({
      regionOffset: 0x1000,
    });
    expect(sent("meAnalyze")).toHaveLength(1);
  });

  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testTwoAsksForOneRegionReadItOnce
  it("answers two panels asking at once with one reading", async () => {
    const one = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    const two = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    expect(sent("meAnalyze")).toHaveLength(1);

    answerAnalysis();

    await expect(one).resolves.toMatchObject({ regionOffset: 0x1000 });
    await expect(two).resolves.toMatchObject({ regionOffset: 0x1000 });
  });

  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testAnEditInsideTheRegionDropsTheReadingInFlight
  it("is read again once the bytes have moved", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis();
    await first;

    const document = workspaceStore.getSnapshot().panes.a?.document;
    if (document === undefined) throw new Error("pane A should be open");
    await document.overwrite(0, new Uint8Array([1]));

    void analyzePaneMe("a", "MEA.dat", undefined, undefined);
    expect(sent("meAnalyze")).toHaveLength(2);
  });

  // The analysis reads the descriptor as well, which End of Manufacturing depends on, and with no
  // region known it read the whole file: here any edit drops it, wherever it is.
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testAnEditOfTheDescriptorDropsTheCachedAnalysis
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testAnyEditDropsAnAnalysisOfTheWholeFile
  // @upstream-differs an edit outside both the descriptor and the region drops it too: the key is
  //   the content's generation, not the ranges that were read
  it.each([
    ["the descriptor", 0x18],
    ["the end of the file", 0x3f],
  ])("is read again once %s is edited", async (_, at) => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis();
    await first;
    expect(heldPaneMe("a", "MEA.dat", undefined, undefined)).toBeDefined();
    await workspaceStore.getSnapshot().panes.a?.document.overwrite(at, new Uint8Array([1]));
    expect(heldPaneMe("a", "MEA.dat", undefined, undefined)).toBeUndefined();
  });

  // The key counts a document's changes, and a document that has just been
  // replaced counts from zero again — so the cache has to go with the content
  // rather than wait for a key that will never stop matching.
  it("is read again when the pane's content is replaced outright", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis();
    await first;

    noteFirmwareContentChange("a", { kind: "reloaded" });

    void analyzePaneMe("a", "MEA.dat", undefined, undefined);
    expect(sent("meAnalyze")).toHaveLength(2);
  });

  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testANewDatabaseDropsTheCachedAnalysis
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testANewDatabaseMakesTheUEFIPanelReadTheRegionAgain
  // The gesture the whole chain exists for: a file dropped on "Replace current
  // file", which is the same call as opening one into the pane. The document is
  // new and counts its changes from zero again, so nothing about the key says
  // the reading is stale — the reload the open sends is what says it.
  it("is read again when a file is opened over the one it read", async () => {
    editingHooks.onContentChange = noteFirmwareOperations;
    try {
      const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
      answerAnalysis();
      await first;

      openInPane("a", {
        name: "other.bin",
        size: 0x40,
        lastModified: 0,
        source: new Blob([new Uint8Array(0x40)]),
      });
      // The open goes to the worker through the same delivery, and the tree is
      // ready again once it answers.
      for (let turn = 0; turn < 8; turn++) await Promise.resolve();
      const parse = sent("openFirmware").at(-1);
      if (parse === undefined) throw new Error("the open should have been re-parsed");
      reply({ kind: "firmwareRoots", id: parse.id, size: 0x40, roots: [], diagnostics: [] });

      void analyzePaneMe("a", "MEA.dat", undefined, undefined);
      expect(sent("meAnalyze")).toHaveLength(2);
    } finally {
      editingHooks.onContentChange = undefined;
    }
  });

  it("is read again against a newer database", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis();
    await first;

    void analyzePaneMe("a", "MEA.dat — newer", undefined, undefined);
    expect(sent("meAnalyze")).toHaveLength(2);
  });

  // The dictionaries change what the analysis says of a Huffman module, and they
  // land out of step with the image and the database — a reading made before
  // they arrived must not stand as the answer to the question that now includes
  // them. Same for the FileTable, which changes which files an FTBL volume reads.
  it("is read again when the Huffman dictionaries land", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis(wantingDictionaries());
    await first;

    void analyzePaneMe("a", "MEA.dat", "Huffman.dat", undefined);
    expect(sent("meAnalyze")).toHaveLength(2);
  });

  it("is read again when the FileTable lands", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis(analysisWith({ efsVolume: efsVolumeFixture() }));
    await first;

    void analyzePaneMe("a", "MEA.dat", undefined, "FileTable.dat");
    expect(sent("meAnalyze")).toHaveLength(2);
  });

  // But a file the analysis has nothing to read with is no new question: an image with no
  // Huffman module and no FTBL volume is the same reading with them as without, and asking it
  // again with them — the files are fetched side by side, so they land anyway — read the whole
  // region again for nothing.
  it("is not read again for a data file the analysis has no use for", async () => {
    const first = analyzePaneMe("a", "MEA.dat", undefined, undefined);
    answerAnalysis(analysisWith());
    await first;

    await analyzePaneMe("a", "MEA.dat", "Huffman.dat", "FileTable.dat");
    expect(sent("meAnalyze")).toHaveLength(1);
  });

  // And the re-read, once it has landed, is the answer the second panel is
  // handed: the same four inputs are one question, so the UEFI sub-tree asking
  // after the dictionaries and the table are in hand is answered from the pane
  // rather than reading the region a second time.
  it("answers the second panel from a reading made with the data files in hand", async () => {
    const first = analyzePaneMe("a", "MEA.dat", "Huffman.dat", "FileTable.dat");
    answerAnalysis();
    await expect(first).resolves.toMatchObject({ regionOffset: 0x1000 });
    expect(sent("meAnalyze")).toHaveLength(1);

    await expect(
      analyzePaneMe("a", "MEA.dat", "Huffman.dat", "FileTable.dat")
    ).resolves.toMatchObject({ regionOffset: 0x1000 });
    expect(sent("meAnalyze")).toHaveLength(1);
  });
});

// G58: the names are kept by the pane the way the analysis is. The ask is a
// function of the analysis (the volumes and config record IDs it carries) and
// the FileTable it is looked up in, both of which are functions of the same four
// inputs the analysis is keyed by, so a re-ask is answered from the pane rather
// than re-sending — and re-parsing — the largest of the databases.
describe("the pane's ME names (G58)", () => {
  // The cache keys on the generation, the four data-file inputs and the ask
  // itself; the volumes go by identity, so they can be absent and the ask still
  // stands on its record IDs.
  const ask = (
    fileTableText: string | undefined = "FileTable.dat",
    configIDs: readonly number[] = [0x1000_3500]
  ) =>
    fileNamesPaneMe("a", {
      mfs: undefined,
      efs: undefined,
      configIDs,
      platform: 4,
      dictionary: 0x0a,
      databaseText: "MEA.dat",
      huffmanText: undefined,
      fileTableText,
    });

  it("is looked up once for the same bytes and the same data files", async () => {
    const first = ask();
    answerFileNames();
    await expect(first).resolves.toMatchObject({ kind: "meFileNames" });
    expect(sent("meFileNames")).toHaveLength(1);

    // The second panel asks the same question and is answered from the pane.
    await expect(ask()).resolves.toMatchObject({ kind: "meFileNames" });
    expect(sent("meFileNames")).toHaveLength(1);
  });

  it("is looked up again once the bytes have moved", async () => {
    const first = ask();
    answerFileNames();
    await first;

    const document = workspaceStore.getSnapshot().panes.a?.document;
    if (document === undefined) throw new Error("pane A should be open");
    await document.overwrite(0, new Uint8Array([1]));

    void ask();
    expect(sent("meFileNames")).toHaveLength(2);
  });

  it("is looked up again against a newer FileTable", async () => {
    const first = ask();
    answerFileNames();
    await first;

    void ask("FileTable.dat — newer");
    expect(sent("meFileNames")).toHaveLength(2);
  });

  // The four inputs alone are not the question. A panel's names effect runs the
  // moment a data file lands — with the analysis still on screen, while the
  // re-reading that file asked for is still in the worker — so the answer to
  // the old analysis' ask would otherwise be filed under the new inputs and
  // handed to the analysis those inputs belong to.
  it("is looked up again for a different analysis under the same data files", async () => {
    const first = ask();
    answerFileNames();
    await first;

    void ask("FileTable.dat", [0x1000_3500, 0x1000_3600]);
    expect(sent("meFileNames")).toHaveLength(2);
  });

  it("is dropped with the pane, so a replaced file starts from nothing", async () => {
    const first = ask();
    answerFileNames();
    await first;

    noteFirmwareContentChange("a", { kind: "reloaded" });

    void ask();
    expect(sent("meFileNames")).toHaveLength(2);
  });

  // And two panels asking at once join one lookup, the way the analysis does.
  it("answers two panels asking at once with one lookup", async () => {
    const one = ask();
    const two = ask();
    expect(sent("meFileNames")).toHaveLength(1);

    answerFileNames();

    await expect(one).resolves.toMatchObject({ kind: "meFileNames" });
    await expect(two).resolves.toMatchObject({ kind: "meFileNames" });
  });
});
