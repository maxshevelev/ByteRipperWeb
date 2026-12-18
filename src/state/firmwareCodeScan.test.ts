/**
 * Which nodes have code, as the firmware store carries it between the UEFI panel and the pane's
 * worker: the scan it asks for, the turns it keeps, and the branches it opens for the analyses.
 *
 * The worker is faked, and answers only what a case tells it to.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FirmwareWorkerRequest, JobId } from "@/workers/protocol";

/** Every request the store has sent, in order. */
let posted: FirmwareWorkerRequest[] = [];
/**
 * The listeners the store put on the worker it made last. A pane closed lets its worker go and
 * the next opening makes another, which counts its jobs from the start again: a reply goes to the
 * worker that is the pane's, as a real one's does.
 */
let listeners: ((event: { data: unknown }) => void)[] = [];

class FakeWorker {
  private readonly own: ((event: { data: unknown }) => void)[] = [];
  constructor() {
    listeners = this.own;
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (type === "message") this.own.push(listener);
  }
  removeEventListener(): void {}
  terminate(): void {}
  postMessage(request: FirmwareWorkerRequest): void {
    posted.push(request);
  }
}

(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const {
  closeFirmware,
  firmwareStore,
  noteFirmwareOperations,
  openFirmware,
  reachCodeSources,
  scanFirmwareCode,
} = await import("@/state/firmwareStore");
const { editingHooks, openInPane, workspaceStore } = await import("@/state/workspaceStore");

const reply = (response: unknown) => {
  for (const listener of listeners) listener({ data: response });
};

const sent = <Kind extends FirmwareWorkerRequest["kind"]>(kind: Kind) =>
  posted.filter(
    (request): request is Extract<FirmwareWorkerRequest, { kind: Kind; id: JobId }> =>
      request.kind === kind && "id" in request
  );

const codeModules = () => firmwareStore.getSnapshot().panes.a?.codeModules;

const DIGEST = "ab".repeat(32);
const OTHER = "cd".repeat(32);

/** Opens `name` in the pane and answers its parse: the tree is ready, and its job is returned. */
function readyPane(name = "dump.bin"): JobId {
  editingHooks.onContentChange = undefined;
  openInPane("a", {
    name,
    size: 0x100,
    lastModified: 0,
    source: new Blob([new Uint8Array(0x100)]),
  });
  openFirmware("a", new Blob([new Uint8Array(0x100)]));
  editingHooks.onContentChange = noteFirmwareOperations;
  const open = sent("openFirmware").at(-1);
  if (open === undefined) throw new Error("the parse should have been sent");
  reply({ kind: "firmwareRoots", id: open.id, size: 0x100, roots: [], diagnostics: [] });
  posted = [];
  return open.id;
}

/** An edit delivered to the tree and answered: the worker holds another tree. */
async function edited(): Promise<void> {
  noteFirmwareOperations("a", [{ kind: "overwrite", at: 0x10, count: 1 }]);
  await vi.advanceTimersByTimeAsync(400);
  const invalidate = sent("firmwareInvalidate").at(-1);
  if (invalidate === undefined) throw new Error("the edit should have been delivered");
  reply({ kind: "firmwareInvalidated", id: invalidate.id, size: 0x100, roots: [] });
  posted = [];
}

beforeEach(() => {
  posted = [];
  vi.useFakeTimers();
  workspaceStore.update((state) => ({ ...state, panes: { a: undefined, b: undefined } }));
  closeFirmware("a");
  readyPane();
});

describe("the code scan", () => {
  // @web-only G138's done-when on the real path: with no module to look for, the worker is asked
  // nothing, and nothing is badged
  it("asks the worker nothing for an empty mirror", () => {
    scanFirmwareCode("a", []);
    expect(sent("firmwareCodeScan")).toEqual([]);
    expect(codeModules()?.size ?? 0).toBe(0);
  });

  // @web-only the modules looked for start the scan over only when they change
  it("starts over only for other modules", () => {
    scanFirmwareCode("a", [[DIGEST, 32]]);
    scanFirmwareCode("a", [[DIGEST, 32]]);
    scanFirmwareCode("a", [[OTHER, 32]]);
    expect(sent("firmwareCodeScan").map((request) => request.restart)).toEqual([true, false, true]);
  });

  // @web-only a turn adds to what is held; a turn that starts over replaces it
  it("merges turns, and replaces them on a restart", () => {
    const tree = sent("openFirmware").at(-1)?.id;
    scanFirmwareCode("a", [[DIGEST, 32]]);
    const id = sent("firmwareCodeScan")[0]?.id ?? tree;
    reply({
      kind: "firmwareCodeScan",
      id,
      restart: true,
      found: [["0.1", DIGEST]],
      hashed: 1,
      done: false,
    });
    reply({
      kind: "firmwareCodeScan",
      id,
      restart: false,
      found: [["0.2", DIGEST]],
      hashed: 1,
      done: true,
    });
    expect([...(codeModules() ?? [])]).toEqual([
      ["0.1", DIGEST],
      ["0.2", DIGEST],
    ]);
    reply({
      kind: "firmwareCodeScan",
      id,
      restart: true,
      found: [["0.3", OTHER]],
      hashed: 1,
      done: true,
    });
    expect([...(codeModules() ?? [])]).toEqual([["0.3", OTHER]]);
  });

  // @web-only a turn of the tree the store has left behind is dropped on arrival
  it("drops a turn of an earlier tree", () => {
    scanFirmwareCode("a", [[DIGEST, 32]]);
    const stale = sent("firmwareCodeScan")[0]?.id;
    readyPane("other.bin");
    reply({
      kind: "firmwareCodeScan",
      id: stale,
      restart: true,
      found: [["0.1", DIGEST]],
      hashed: 1,
      done: true,
    });
    expect(codeModules()?.size ?? 0).toBe(0);
  });

  // @web-only an edit takes every badge away until the scan finds the modules again
  it("forgets what was found when the tree is invalidated", async () => {
    scanFirmwareCode("a", [[DIGEST, 32]]);
    const id = sent("firmwareCodeScan")[0]?.id;
    reply({
      kind: "firmwareCodeScan",
      id,
      restart: true,
      found: [["0.1", DIGEST]],
      hashed: 1,
      done: true,
    });
    expect(codeModules()?.size).toBe(1);
    await edited();
    expect(codeModules()?.size ?? 0).toBe(0);
  });

  // @web-only a pane closed forgets its modules: a file opened next starts the scan over
  it("starts over in a pane closed and opened again", () => {
    scanFirmwareCode("a", [[DIGEST, 32]]);
    closeFirmware("a");
    readyPane();
    scanFirmwareCode("a", [[DIGEST, 32]]);
    expect(sent("firmwareCodeScan").at(-1)?.restart).toBe(true);
  });
});

describe("the branches the analyses name", () => {
  const SOURCES = [[0, 6, 4, 0, 0, 205, 2]] as const;
  const reaches = () => sent("firmwareReach");

  // @web-only the source nodes are opened, so a module in a compressed volume is in the tree
  it("are opened, once for a tree", () => {
    reachCodeSources("a", SOURCES);
    expect(reaches().map((request) => request.paths)).toEqual([SOURCES]);
    reachCodeSources("a", SOURCES);
    expect(reaches()).toHaveLength(1);
    reachCodeSources("a", []);
    expect(reaches()).toHaveLength(1);
  });

  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
  // @upstream-differs the refresh after `.invalidated`: an edit that read the image again shut
  // the branches, and the unchanged modules inside are reached, and badged, again
  it("are opened again after an edit", async () => {
    reachCodeSources("a", SOURCES);
    await edited();
    reachCodeSources("a", SOURCES);
    expect(reaches().map((request) => request.paths)).toEqual([SOURCES]);
  });

  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
  // @upstream-differs the refresh after a new reading: another file in the same pane is reached
  it("are opened in another file opened in the same pane", () => {
    reachCodeSources("a", SOURCES);
    readyPane("other.bin");
    reachCodeSources("a", SOURCES);
    expect(reaches().map((request) => request.paths)).toEqual([SOURCES]);
  });
});
