/**
 * The one-at-a-time asks the firmware store makes of a pane's worker — a
 * buffer's bytes, what a part of the image is, a rebuild plan — and what
 * becomes of the promise when the answer cannot come.
 *
 * Each is a promise held in a slot of its own, one per pane, and two things can
 * take the answer away: a second ask, which supersedes the first, and the tree
 * moving under it, where the reply is dropped on arrival because it carries a
 * job the store has left behind. Neither may leave a caller waiting for ever —
 * an update whose parent was read again would hold its modal open with nothing
 * coming.
 *
 * The worker is faked, and answers only what a case tells it to.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FITReport } from "@/firmware/fit/fitTable";
import type { FirmwareWorkerRequest, JobId } from "@/workers/protocol";

/** Every request the store has sent, in order. */
let posted: FirmwareWorkerRequest[] = [];
/**
 * The listeners the store put on its worker, to answer through. Not cleared
 * between cases: the store keeps one worker per pane for the life of the
 * module, and with it the listener it registered once.
 */
const listeners: ((event: { data: unknown }) => void)[] = [];

/** Every worker the store made, each with the listeners it was given and what it was sent. */
const fakeWorkers: FakeWorker[] = [];

class FakeWorker {
  readonly own: ((event: { data: unknown }) => void)[] = [];
  readonly sent: FirmwareWorkerRequest[] = [];
  constructor() {
    fakeWorkers.push(this);
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (type === "message") {
      listeners.push(listener);
      this.own.push(listener);
    }
  }
  removeEventListener(): void {}
  terminate(): void {}
  postMessage(request: FirmwareWorkerRequest): void {
    posted.push(request);
    this.sent.push(request);
  }
}

/** The worker `request` was sent to, answering through its own listeners alone. */
const workerOf = (request: FirmwareWorkerRequest | undefined) => {
  const worker = fakeWorkers.find((one) => request !== undefined && one.sent.includes(request));
  if (worker === undefined) throw new Error("no worker was sent that");
  return (response: unknown) => {
    for (const listener of worker.own) listener({ data: response });
  };
};

(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const {
  analyzePaneMe,
  askFirmwarePart,
  askUefiAgent,
  closeFirmware,
  editPaneFit,
  expandFirmwareNode,
  expandFirmwareNodeAndWait,
  firmwareStore,
  fixPaneFitChecksum,
  heldPaneFit,
  noteFirmwareOperations,
  openFirmware,
  reachFirmwarePaths,
  readCodeDependencies,
  readPaneFit,
  readSpaceBytes,
} = await import("@/state/firmwareStore");
const { editingHooks, openInPane, workspaceStore } = await import("@/state/workspaceStore");
const { contentStamp } = await import("@/state/toolEdits");

const reply = (response: unknown) => {
  for (const listener of listeners) listener({ data: response });
};

// Every ask carries a job id; the language, which is not an ask, does not.
const sent = (kind: string) =>
  posted.filter(
    (request): request is Extract<FirmwareWorkerRequest, { id: JobId }> =>
      request.kind === kind && "id" in request
  );

/** The pane, with a tree the worker has answered for: asks go out only then. */
async function readyPane(): Promise<void> {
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

beforeEach(async () => {
  posted = [];
  vi.useRealTimers();
  workspaceStore.update((state) => ({ ...state, panes: { a: undefined, b: undefined } }));
  await readyPane();
});

describe("an ask whose answer cannot come", () => {
  it("is settled when the tree moves under it", async () => {
    const asked = askFirmwarePart("a", { range: [0, 8] });
    expect(sent("firmwareLayout")).toHaveLength(1);

    // A re-parse: the reply to the question above would carry a job the store
    // has left behind, and be dropped on arrival.
    openFirmware("a", new Blob([new Uint8Array(0x80)]));

    await expect(asked).resolves.toEqual({ layout: { kind: "image" }, rebuild: undefined });
  });

  // Two asks at once are each answered with their own bytes, whichever comes back first: an
  // agent's two calls on one dump, or a panel's command beside one.
  it("answers two asks at once, each with its own bytes", async () => {
    const first = readSpaceBytes("a", [0x10]);
    const second = readSpaceBytes("a", [0x20]);
    const asks = sent("firmwareSpaceBytes");
    expect(asks).toHaveLength(2);
    expect(asks[0]?.id).not.toBe(asks[1]?.id);
    reply({ kind: "firmwareSpaceBytes", id: asks[1]?.id, bytes: new Uint8Array([2]) });
    reply({ kind: "firmwareSpaceBytes", id: asks[0]?.id, bytes: new Uint8Array([1]) });
    await expect(first).resolves.toEqual(new Uint8Array([1]));
    await expect(second).resolves.toEqual(new Uint8Array([2]));
  });

  // A read that failed in the worker ends that ask alone; the tree and the other ask stand.
  it("ends only the ask whose read failed", async () => {
    const failing = readSpaceBytes("a", [0x10]);
    const other = readSpaceBytes("a", [0x20]);
    const asks = sent("firmwareSpaceBytes");
    reply({ kind: "firmwareFailed", id: asks[0]?.id, problem: "no" });
    await expect(failing).resolves.toBeUndefined();
    expect(firmwareStore.getSnapshot().panes.a?.status).toBe("ready");
    reply({ kind: "firmwareSpaceBytes", id: asks[1]?.id, bytes: new Uint8Array([2]) });
    await expect(other).resolves.toEqual(new Uint8Array([2]));
  });

  // A tree replaced, or the pane closed, answers its own asks with nothing, and only its own.
  it("answers a pane's asks with nothing when its tree moves or it closes", async () => {
    const before = readSpaceBytes("a", [0x10]);
    noteFirmwareOperations("a", []);
    await expect(before).resolves.toBeUndefined();
    const closing = readSpaceBytes("a", [0x10]);
    closeFirmware("a");
    await expect(closing).resolves.toBeUndefined();
  });

  /** Pane B with a tree, and A's and B's job counters brought to the same number. */
  async function twoPanesAtOneNumber(): Promise<void> {
    openInPane("b", {
      name: "other.bin",
      size: 0x100,
      lastModified: 0,
      source: new Blob([new Uint8Array(0x100)]),
    });
    openFirmware("b", new Blob([new Uint8Array(0x100)]));
    const openB = sent("openFirmware").at(-1);
    workerOf(openB)({
      kind: "firmwareRoots",
      id: openB?.id,
      size: 0x100,
      roots: [],
      diagnostics: [],
    });
    // Each ask takes the next job of its pane: the one behind asks until the two are level.
    for (let at = 0; at < 50; at++) {
      posted = [];
      const probeA = readSpaceBytes("a", [0]);
      const probeB = readSpaceBytes("b", [0]);
      const [askA, askB] = sent("firmwareSpaceBytes");
      workerOf(askA)({ kind: "firmwareSpaceBytes", id: askA?.id, bytes: new Uint8Array([0]) });
      workerOf(askB)({ kind: "firmwareSpaceBytes", id: askB?.id, bytes: new Uint8Array([0]) });
      await soon(Promise.all([probeA, probeB]));
      if (askA?.id === askB?.id) return;
      const behind = (askA?.id ?? 0) < (askB?.id ?? 0) ? "a" : "b";
      for (let gap = Math.abs((askA?.id ?? 0) - (askB?.id ?? 0)); gap > 0; gap--) {
        posted = [];
        const step = readSpaceBytes(behind, [0]);
        const ask = sent("firmwareSpaceBytes")[0];
        workerOf(ask)({ kind: "firmwareSpaceBytes", id: ask?.id, bytes: new Uint8Array([0]) });
        await soon(step);
      }
    }
    throw new Error("the two panes' jobs never had the same number");
  }

  /** `promise`, or a failure when it has not settled in half a second. */
  const soon = <T>(promise: Promise<T>): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error("never answered")), 500)),
    ]);

  // Two panes' workers count their jobs each for itself: asks with the same number in A and B are
  // each answered by their own worker, with their own bytes.
  it("keeps two panes' asks of the same number apart", async () => {
    await twoPanesAtOneNumber();
    posted = [];
    const a = readSpaceBytes("a", [0x10]);
    const b = readSpaceBytes("b", [0x20]);
    const [askA, askB] = sent("firmwareSpaceBytes");
    expect(askA?.id).toBe(askB?.id);
    workerOf(askB)({ kind: "firmwareSpaceBytes", id: askB?.id, bytes: new Uint8Array([2]) });
    workerOf(askA)({ kind: "firmwareSpaceBytes", id: askA?.id, bytes: new Uint8Array([1]) });
    await expect(soon(a)).resolves.toEqual(new Uint8Array([1]));
    await expect(soon(b)).resolves.toEqual(new Uint8Array([2]));
  });

  // A failure in B carrying the number of A's ask is B's: A's ask stands, and B's parse fails.
  it("leaves another pane's ask alone on a failure of the same number", async () => {
    await twoPanesAtOneNumber();
    posted = [];
    const a = readSpaceBytes("a", [0x10]);
    const askA = sent("firmwareSpaceBytes")[0];
    openFirmware("b", new Blob([new Uint8Array(0x100)]));
    const reopen = sent("openFirmware").at(-1);
    // B's parse took the next job of B, which is the number of A's ask: the counters were level.
    expect(reopen?.id).toBe(askA?.id);
    workerOf(reopen)({ kind: "firmwareFailed", id: reopen?.id, problem: "B is broken" });
    expect(firmwareStore.getSnapshot().panes.b?.status).toBe("failed");
    workerOf(askA)({ kind: "firmwareSpaceBytes", id: askA?.id, bytes: new Uint8Array([3]) });
    await expect(soon(a)).resolves.toEqual(new Uint8Array([3]));
  });

  /**
   * An ask of one kind does not supersede an ask of another. The pane's job
   * counter is shared by every kind, and gating each reply on it threw away the
   * answer to a question nothing had replaced: the ME panel's analysis was
   * still running when the panel asked the same image for its file names, so
   * the analysis's reply was dropped, its waiter was never settled, and
   * "Reading ME…" stayed on screen for ever. Measured on a CSME 16 dump, whose
   * FTBL volume is what makes the panel ask for names at all.
   */
  it("is not superseded by an ask of another kind", async () => {
    const analysis = analyzePaneMe("a", "db", undefined, undefined);
    const ask = sent("meAnalyze").at(-1);
    if (ask === undefined) throw new Error("the analysis should have been sent");

    // The panel asks the same image something else while the analysis runs.
    readSpaceBytes("a", [0x10]);

    // The analysis's own reply still belongs to it.
    reply({
      kind: "meAnalyze",
      id: ask.id,
      regionOffset: 0,
      analysis: undefined,
      problem: "nothing here",
    });
    await expect(analysis).resolves.toMatchObject({ problem: "nothing here" });
  });
});

/**
 * The FIT table the pane keeps, so a panel built again finds it rather than
 * reading it again. The panel's half — opening on the kept table with no
 * "Reading…" — is upstream's flow test; this is the store's half under it.
 *
 * @upstream ByteRipperTests/FITToolFlowTests.swift#FITToolFlowTests.testComingBackToThePanelShowsTheTableItKept
 * @upstream-differs the pane's keeping and dropping, without the panel: the port has no component test runner (G24)
 */
describe("the FIT table the pane keeps", () => {
  /** A report the store keeps by identity; what is in it is the worker's business. */
  const report = () => ({ rows: [] }) as unknown as FITReport;

  /** Asks for the table and has the worker answer with `found`. */
  async function readTable(found: FITReport): Promise<void> {
    const read = readPaneFit("a");
    const ask = sent("fitRead").at(-1);
    if (ask === undefined) throw new Error("the read should have been sent");
    reply({ kind: "fitReport", id: ask.id, report: found });
    await read;
  }

  const document = () => {
    const held = workspaceStore.getSnapshot().panes.a?.document;
    if (held === undefined) throw new Error("the pane did not open");
    return held;
  };

  it("keeps the table it read, for the next panel", async () => {
    const table = report();
    await readTable(table);
    expect(heldPaneFit("a")).toBe(table);
  });

  it("drops it on an edit", async () => {
    await readTable(report());
    await document().overwrite(0x10, new Uint8Array([0xff]));
    expect(heldPaneFit("a")).toBeUndefined();
  });

  it("keeps nothing from a read an edit overtook", async () => {
    const read = readPaneFit("a");
    const ask = sent("fitRead").at(-1);
    if (ask === undefined) throw new Error("the read should have been sent");
    await document().overwrite(0x10, new Uint8Array([0xff]));
    reply({ kind: "fitReport", id: ask.id, report: report() });
    await read;
    expect(heldPaneFit("a")).toBeUndefined();
  });

  it("drops it when another file is opened into the pane", async () => {
    await readTable(report());
    // A replaced document counts from zero again, so the key alone would still match.
    editingHooks.onContentChange = noteFirmwareOperations;
    try {
      openInPane("a", {
        name: "other.bin",
        size: 0x100,
        lastModified: 0,
        source: new Blob([new Uint8Array(0x100)]),
      });
      expect(heldPaneFit("a")).toBeUndefined();
    } finally {
      editingHooks.onContentChange = undefined;
    }
  });
});

/**
 * The lazy tree's driver, as the store holds it: what is waiting on a branch, and
 * what an edit does to the wait.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests
 * @upstream-differs the expansion runs in the worker and the waiting in the store: these are the store's half
 */
describe("a branch being read", () => {
  /** A tree whose one root is a container nobody has opened. */
  function withAClosedRoot(): void {
    const open = sent("openFirmware").at(-1);
    openFirmware("a", new Blob([new Uint8Array(0x100)]));
    const parse = sent("openFirmware").at(-1);
    if (parse === undefined || parse === open) throw new Error("the parse should have been sent");
    reply({
      kind: "firmwareRoots",
      id: parse.id,
      size: 0x100,
      roots: [
        {
          id: [0],
          kind: "volume",
          name: "Volume",
          header: [0, 0x48],
          body: [0x48, 0x100],
          tail: [0x100, 0x100],
          isFixed: false,
          space: [],
          isErased: false,
          isExpandable: true,
          childDepth: 1,
          children: [],
        },
      ],
      diagnostics: [],
    });
    posted = [];
  }

  // An edit lands while a branch is still being read. Whoever asked for it is
  // answered rather than left waiting — a search suspended on that branch would
  // otherwise hang for the life of the session.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testAnEditAnswersWhoeverWasWaitingOnTheWorkItDropped
  it("answers whoever was waiting on a branch an edit dropped", async () => {
    withAClosedRoot();
    let answered = false;
    const waiting = expandFirmwareNodeAndWait("a", [0]).then(() => {
      answered = true;
    });
    expect(firmwareStore.getSnapshot().panes.a?.expanding.has("0")).toBe(true);

    // The edit's news: the tree comes back with the branch closed again.
    const ask = sent("firmwareChildren").at(-1);
    if (ask === undefined) throw new Error("the branch should have been asked for");
    reply({
      kind: "firmwareInvalidated",
      id: ask.id,
      size: 0x100,
      roots: firmwareStore.getSnapshot().panes.a?.roots ?? [],
    });
    await waiting;

    expect(answered).toBe(true);
    expect(firmwareStore.getSnapshot().panes.a?.expanding.size).toBe(0);
  });

  // A branch is a question about the tree, which an ask of another kind does not supersede: an
  // ME analysis asked while the BIOS region of a CSME 13 dump was being read took a job of its
  // own, the branch's reply was dropped as stale, and the row stayed on "Loading…" for good.
  it("takes a branch's reply that arrives after an ask of another kind", () => {
    withAClosedRoot();
    expandFirmwareNode("a", [0]);
    const ask = sent("firmwareChildren").at(-1);
    if (ask === undefined) throw new Error("the branch should have been asked for");
    void analyzePaneMe("a", "db", undefined, undefined);
    void readSpaceBytes("a", [0x10]);

    reply({ kind: "firmwareChildren", id: ask.id, node: [0], children: [], diagnostics: [] });

    const pane = firmwareStore.getSnapshot().panes.a;
    expect(pane?.expanding.size).toBe(0);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testASecondExpandWhileOneIsInFlightCoalescesOntoIt
  it("folds a second ask for a branch into the one already running", () => {
    withAClosedRoot();
    expandFirmwareNode("a", [0]);
    expandFirmwareNode("a", [0]);
    expect(sent("firmwareChildren")).toHaveLength(1);
  });
});

describe("a module's dependency expression asked of the parent's tree", () => {
  const module = { digest: "00", size: 16, source: {} };
  /** Lets the ask get past the tree's readiness. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  // @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
  it("is answered with nothing when the parent's tree is closed meanwhile", async () => {
    await readyPane();
    const asked = readCodeDependencies("a", module, "dump.bin");
    await settle();
    expect(sent("firmwareCodeDependencies")).toHaveLength(1);
    closeFirmware("a");
    await expect(asked).resolves.toBeUndefined();
  });

  // @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
  it("is not looked for once the panel no longer wants it, nor taken when it comes", async () => {
    await readyPane();
    await expect(
      readCodeDependencies("a", module, "dump.bin", () => false)
    ).resolves.toBeUndefined();
    expect(sent("firmwareCodeDependencies")).toHaveLength(0);

    let wanted = true;
    const asked = readCodeDependencies("a", module, "dump.bin", () => wanted);
    await settle();
    const ask = sent("firmwareCodeDependencies")[0];
    if (ask === undefined) throw new Error("the ask should have been sent");
    wanted = false;
    reply({ kind: "firmwareCodeDependencies", id: ask.id, dependencies: { conditions: [] } });
    await expect(asked).resolves.toBeUndefined();
  });

  it("leaves an agent's question to a closed tree answered", async () => {
    await readyPane();
    const asked = askUefiAgent("a", {
      query: "uefi_tree",
      values: {},
      answerBound: 0,
      contentVersion: 0,
    });
    closeFirmware("a");
    await expect(asked).resolves.toMatchObject({ kind: "agentUefi", error: expect.any(String) });
  });
});

// The branches an agent's answer or the panel's code scan reach for: a second request asks for
// the first one's paths as well, and its answer lets both go — never the first before the tree
// it asked for has come, and never no one.
// @web-only the page's copy of the worker's tree
describe("branches reached for", () => {
  const settled = (promise: Promise<void>) => {
    const told = { done: false };
    void promise.then(() => {
      told.done = true;
    });
    return told;
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("lets two requests at once go together with the second's answer, for both paths", async () => {
    const first = settled(reachFirmwarePaths("a", [[0, 1]]));
    const second = settled(reachFirmwarePaths("a", [[0, 2]]));
    const asks = sent("firmwareReach");
    expect(asks).toHaveLength(2);
    expect((asks[1] as { paths: unknown }).paths).toEqual([
      [0, 1],
      [0, 2],
    ]);
    await tick();
    expect(first.done).toBe(false);

    // The first request's answer is a superseded job's, and dropped.
    reply({ kind: "firmwareReach", id: asks[0]?.id, roots: [] });
    await tick();
    expect(first.done).toBe(false);
    expect(second.done).toBe(false);

    reply({ kind: "firmwareReach", id: asks[1]?.id, roots: [] });
    await tick();
    expect(first.done).toBe(true);
    expect(second.done).toBe(true);

    // The next request asks only for its own.
    void reachFirmwarePaths("a", [[0, 3]]);
    expect((sent("firmwareReach").at(-1) as { paths: unknown }).paths).toEqual([[0, 3]]);
  });

  it("leaves no one waiting when the worker fails, the tree moves or the pane closes", async () => {
    const failed = settled(reachFirmwarePaths("a", [[0, 1]]));
    reply({ kind: "firmwareFailed", id: sent("firmwareReach").at(-1)?.id, problem: "broken" });
    await tick();
    expect(failed.done).toBe(true);

    await readyPane();
    const moved = settled(reachFirmwarePaths("a", [[0, 1]]));
    openFirmware("a", new Blob([new Uint8Array(0x80)]));
    await tick();
    expect(moved.done).toBe(true);

    await readyPane();
    const closed = settled(reachFirmwarePaths("a", [[0, 1]]));
    closeFirmware("a");
    await tick();
    expect(closed.done).toBe(true);
  });
});

/** What was worked out for one content is written over that content alone. */
describe("a change to the FIT", () => {
  const CHANGED = "The file was changed in the meantime. Try again.";
  const document = () => {
    const held = workspaceStore.getSnapshot().panes.a?.document;
    if (held === undefined) throw new Error("the pane did not open");
    return held;
  };
  /** Another file of the same size: its count is from zero, as the last one's was. */
  const openAnother = () =>
    openInPane("a", {
      name: "other.bin",
      size: 0x100,
      lastModified: 0,
      source: new Blob([new Uint8Array(0x100)]),
    });
  const fix = { name: "Fix FIT Checksum", writes: [{ offset: 0x20, bytes: Uint8Array.of(0xaa) }] };
  const byte = async () => (await document().read(0x20, 1))[0];

  const planned = async (meanwhile: () => void) => {
    const editing = editPaneFit("a", { kind: "remove", index: 1 });
    await vi.waitFor(() => expect(sent("fitEdit")).toHaveLength(1));
    reply({
      kind: "fitEdit",
      id: sent("fitEdit")[0]?.id,
      name: "Remove Microcode",
      writes: fix.writes,
      problem: undefined,
      summary: "Removed.",
      outcomeKind: "removed",
      landed: undefined,
    });
    meanwhile();
    return editing;
  };

  it("is written over the file it was planned for", async () => {
    expect((await planned(() => {})).kind).toBe("removed");
    expect(await byte()).toBe(0xaa);
  });

  it("is not written into another file opened meanwhile", async () => {
    expect((await planned(openAnother)).problem).toBe(
      "It changed while the update was being worked out. Nothing was written."
    );
    expect(await byte()).toBe(0);
  });

  it("is not written over an edit on its way", async () => {
    const done = await planned(() => void document().overwrite(1, Uint8Array.of(1)));
    expect(done.problem).toBe(CHANGED);
    expect(await byte()).toBe(0);
  });

  it("is not planned for a row chosen in another file", async () => {
    const asked = { document: document() };
    openAnother();
    const done = await editPaneFit("a", { kind: "remove", index: 1 }, () => false, asked);
    expect(done.problem).toBe(CHANGED);
    expect(sent("fitEdit")).toEqual([]);
  });

  const read = async () => {
    const report = { rows: [] } as unknown as FITReport;
    const reading = readPaneFit("a");
    reply({ kind: "fitReport", id: sent("fitRead").at(-1)?.id, report });
    await reading;
    return report;
  };

  it("puts the checksum right only over the bytes the table was read of", async () => {
    const first = await read();
    openAnother();
    expect(contentStamp("a")?.generation).toBe(0);
    expect(await fixPaneFitChecksum("a", first, fix)).toBe(CHANGED);
    expect(await byte()).toBe(0);

    const second = await read();
    await document().overwrite(0, Uint8Array.of(1));
    expect(await fixPaneFitChecksum("a", second, fix)).toBe(CHANGED);
    expect(await byte()).toBe(0);

    expect(await fixPaneFitChecksum("a", await read(), fix)).toBeUndefined();
    expect(await byte()).toBe(0xaa);
  });

  it("puts no checksum right from a table read behind an edit", async () => {
    editingHooks.onContentChange = noteFirmwareOperations;
    try {
      await document().overwrite(0, Uint8Array.of(1));
      // The change waits out its delay: the worker answers of the bytes before it.
      const behind = await read();
      expect(await fixPaneFitChecksum("a", behind, fix)).toBe(CHANGED);
      expect(await byte()).toBe(0);
    } finally {
      editingHooks.onContentChange = undefined;
    }
  });
});
