import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The origin-private file system, in memory: a join writes a snapshot of the image it made there
// and the pane reads that from then on. Without one the pane keeps its old file, and a revert that
// reads the pane's file would pass for the wrong reason.
vi.mock("@/platform/files/opfsScratchStore", async () => {
  const { RecordingScratchStore } = await import("@/core/testing/support");
  return {
    OpfsScratchStore: class extends RecordingScratchStore {
      static isAvailable(): boolean {
        return true;
      }

      // A `Blob`, as the browser's is: the snapshot crosses from the session host to the page.
      override async write(content: AsyncIterable<Uint8Array>) {
        const written = await super.write(content);
        return new Blob([await written.slice(0, written.size).arrayBuffer()]);
      }
    },
  };
});

// A handle a test can make is an object of functions, which no port clones; the page's line to its
// host carries them here without cloning (as `savePane.test.ts` does).
vi.stubGlobal(
  "MessageChannel",
  class {
    readonly port1: { onmessage?: (event: { data: unknown }) => void } & Record<string, unknown>;
    readonly port2: { onmessage?: (event: { data: unknown }) => void } & Record<string, unknown>;
    constructor() {
      const end = () => ({}) as { onmessage?: (event: { data: unknown }) => void };
      const one = end();
      const two = end();
      const to = (other: typeof one) => (data: unknown) =>
        setTimeout(() => other.onmessage?.({ data }));
      this.port1 = Object.assign(one, { postMessage: to(two), close: () => undefined });
      this.port2 = Object.assign(two, { postMessage: to(one), close: () => undefined });
    }
  }
);

const { ChunkCache } = await import("@/core/storage/chunkCache");
const { FileBackedStorage } = await import("@/core/storage/fileBackedStorage");
const { EMPTY_DOCK } = await import("@/state/fragmentDock");
const { askBeforeJoin } = await import("@/state/joinQuestions");
const { openGivenPart } = await import("@/state/testing/givenParts");
const { redoLast, undoLast } = await import("@/state/undoRouter");
const { setCurrentUndoLimits, DEFAULT_UNDO_LIMITS } = await import("@/core/edit/undoJournal");
const { bringPane } = await import("@/state/workspace/paneTransfer");
const { snapshotWorkspace } = await import("@/state/workspace/workspaceRecorder");
const {
  closePart,
  isDetached,
  joinIntoPane,
  openEmptyInPane,
  openInPane,
  paneState,
  revertPane,
  savePane,
  workspaceStore,
} = await import("@/state/workspaceStore");
const { revertItem } = await import("@/ui/shell/paneMenus");

import type { OpenedFile } from "@/platform/files/openedFile";
import type { ConfirmQuestion } from "@/state/confirmStore";
import type { JoinDonor } from "@/state/joinQuestions";
import type { PaneId } from "@/state/paneId";

/**
 * What a join leaves behind it: an image no file on disk holds until it is saved, which Revert
 * cannot take back to a file — a part goes back to the bytes it was taken out with — and which the
 * next join does not ask about; and the questions before it, answered about the document they
 * named and no other.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.revertToOriginal
 */

beforeEach(() => {
  workspaceStore.update((state) => ({
    ...state,
    capabilities: { canSaveInPlace: true, canWriteDroppedFiles: true, canPickDirectory: true },
  }));
});

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    activePane: "a",
  }));
  vi.unstubAllGlobals();
});

const file = (name: string, bytes: readonly number[], path?: string): OpenedFile => ({
  name,
  size: bytes.length,
  lastModified: 0,
  source: new Blob([new Uint8Array(bytes)]),
  ...(path === undefined ? {} : { path }),
});

const range = (count: number, from = 0) =>
  Array.from({ length: count }, (_, at) => (from + at) & 0xff);

/** Joins `bytes` onto `position` of `pane`, as `joinInto` does once its questions are answered. */
function joinFile(pane: PaneId, bytes: readonly number[], position: "start" | "end" = "end") {
  const donor = file("donor.bin", bytes);
  return joinIntoPane({
    pane,
    source: new FileBackedStorage(donor.source, new ChunkCache()),
    sourceName: donor.name,
    position,
  });
}

const bytesOf = async (pane: PaneId): Promise<number[]> => {
  const slot = paneState(pane);
  if (slot === undefined) return [];
  return [...(await slot.document.read(0, slot.document.size))];
};

/** A file behind a handle a Save As can write; `savePane.test.ts` has the whole of one. */
function diskFile(name: string) {
  let content = new Uint8Array(0);
  const handle = {
    kind: "file",
    name,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    getFile: async () => new File([content.slice()], name),
    createWritable: async () => {
      let swap = new Uint8Array(0);
      return {
        write: async (chunk: Uint8Array | { position: number; data: Uint8Array }) => {
          const data = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk.data);
          const at = chunk instanceof Uint8Array ? swap.length : chunk.position;
          const grown = new Uint8Array(Math.max(swap.length, at + data.length));
          grown.set(swap);
          grown.set(data, at);
          swap = grown;
        },
        truncate: async (size: number) => {
          swap = swap.slice(0, size);
        },
        close: async () => {
          content = swap;
        },
        abort: async () => undefined,
      };
    },
  } as unknown as FileSystemFileHandle;
  return { handle, bytes: () => [...content] };
}

describe("Revert after a join", () => {
  // A part's Revert to Original goes back to the bytes the part was taken out with, which its
  // link keeps — not to its file, which the join replaced with a snapshot of the image.
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.revertToOriginal
  it("takes a part back to the bytes it was taken out with", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, Uint8Array.from(range(0x2000)));
    const taken = range(4096, 0x10);
    const part = await openGivenPart({
      parent: "a",
      bytes: Uint8Array.from(taken),
      name: "zone",
      source: [0x10, 0x10 + 4096],
    });

    await joinFile(part, range(100, 0x80));
    expect(paneState(part)?.document.size).toBe(4196);
    expect(paneState(part)?.file.size, "the join's snapshot is the part's file").toBe(4196);
    expect(revertItem(paneState(part))).toEqual({ title: "Revert to Original", enabled: true });

    await revertPane(part);

    expect(paneState(part)?.document.size).toBe(4096);
    expect(await bytesOf(part)).toEqual(taken);
    expect(paneState(part)?.document.isDirty).toBe(false);
    expect(paneState(part)?.origin, "the bytes are still the part's").toBeDefined();
  });

  // An image a join made of a file is untitled to upstream: nothing on disk to revert it to.
  // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.validateRevert
  it("has nothing to take a joined file pane back to", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await paneState("a")?.document.overwrite(0, Uint8Array.of(0xff));
    expect(revertItem(paneState("a")).enabled).toBe(true);

    await joinFile("a", range(4, 0xa0));

    expect(revertItem(paneState("a"))).toEqual({ title: "Revert to Saved", enabled: false });
    await revertPane("a");
    expect(paneState("a")?.document.size, "nothing was reverted").toBe(20);
  });
});

describe("the questions and the document they were about", () => {
  /** Answers with the verb, after `meanwhile` has happened while the question was up. */
  const answeringAfter = (meanwhile: () => void) => {
    const asked: ConfirmQuestion[] = [];
    return {
      asked,
      ask: async (question: ConfirmQuestion) => {
        asked.push(question);
        meanwhile();
        return true;
      },
    };
  };

  async function joinAsked(
    pane: PaneId,
    donor: JoinDonor,
    bytes: readonly number[],
    ask: (question: ConfirmQuestion) => Promise<boolean>
  ) {
    if (!(await askBeforeJoin(pane, "end", donor, ask))) return;
    await joinFile(pane, bytes);
  }

  // The answer was about dump.bin; another file opened into the pane meanwhile is not joined into.
  it("joins nothing into a document opened into the pane while it was asked", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await paneState("a")?.document.overwrite(0, Uint8Array.of(0xff));
    const donor = file("donor.bin", [0xa0, 0xa1]);
    const { asked, ask } = answeringAfter(() =>
      openInPane("a", file("victim.bin", range(8), "/bench/victim.bin"))
    );

    await joinAsked("a", { kind: "file", file: donor }, [0xa0, 0xa1], ask);

    expect(asked).toHaveLength(1);
    expect(paneState("a")?.name).toBe("victim.bin");
    expect(paneState("a")?.document.size).toBe(8);
  });

  // The same for the pane the bytes come from: the question named what it held.
  it("joins nothing when the source pane holds another document after the answer", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await paneState("a")?.document.overwrite(0, Uint8Array.of(0xff));
    openInPane("b", file("donor.bin", range(4, 0xa0), "/bench/donor.bin"));
    const { asked, ask } = answeringAfter(() =>
      openInPane("b", file("other.bin", range(6, 0xc0), "/bench/other.bin"))
    );

    await joinAsked("a", { kind: "pane", pane: "b" }, range(6, 0xc0), ask);

    expect(asked).toHaveLength(1);
    expect(paneState("a")?.document.size).toBe(16);
  });
});

describe("an image a join made, saved", () => {
  // Upstream asks `isUntitled`, which a save turns false: the saved image's edits are asked about.
  // @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.confirmJoinWithUnsavedChanges
  it("is asked about its unsaved edits after a Save As", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await joinFile("a", range(4, 0xa0));
    expect(isDetached("a")).toBe(true);
    const disk = diskFile("joined.bin");
    vi.stubGlobal("showSaveFilePicker", async () => disk.handle);

    const outcome = await savePane("a", true);

    expect(outcome.kind).toBe("savedAs");
    expect(disk.bytes()).toHaveLength(20);
    expect(isDetached("a")).toBe(false);
    await paneState("a")?.document.overwrite(0, Uint8Array.of(0xee));
    const asked: string[] = [];
    await askBeforeJoin("a", "end", { kind: "file", file: file("x.bin", [1]) }, async (q) => {
      asked.push(q.title);
      return false;
    });
    expect(asked).toEqual(["Join with unsaved changes?"]);
  });

  // Undone, the join gives the file back, which a disk file holds; redone, the image again.
  it("is attached again when the join is undone, and detached when it is redone", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await joinFile("a", range(4, 0xa0));
    await joinFile("a", range(2, 0xb0));
    expect(isDetached("a")).toBe(true);

    await undoLast("a", false);
    expect(isDetached("a"), "the first join's image is still no file").toBe(true);
    await undoLast("a", false);
    expect(isDetached("a")).toBe(false);
    expect(paneState("a")?.name).toBe("dump.bin");

    await redoLast("a");
    expect(isDetached("a")).toBe(true);
  });
});

describe("what an undo of a join gives back", () => {
  afterEach(() => setCurrentUndoLimits(DEFAULT_UNDO_LIMITS));

  // Saved between the joins, the image is a file: undoing the second join gives that file back.
  it("gives back the file a Save As made of the image, clean", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await joinFile("a", range(4, 0xa0));
    const disk = diskFile("image.bin");
    vi.stubGlobal("showSaveFilePicker", async () => disk.handle);
    expect((await savePane("a", true)).kind).toBe("savedAs");
    await joinFile("a", range(2, 0xb0));
    expect(isDetached("a")).toBe(true);

    await undoLast("a", false);

    expect(paneState("a")?.name).toBe("image.bin");
    expect(paneState("a")?.document.isDirty).toBe(false);
    expect(isDetached("a")).toBe(false);
  });

  // The first join's step gone past the history's bounds, its image is still no file.
  it("leaves an unsaved image detached when the join before it can no longer be undone", async () => {
    setCurrentUndoLimits({ transactions: 1 });
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await joinFile("a", range(4, 0xa0));
    await joinFile("a", range(2, 0xb0));

    await undoLast("a", false);

    expect(paneState("a")?.document.size).toBe(20);
    expect(isDetached("a")).toBe(true);
    expect(revertItem(paneState("a")).enabled, "nothing on disk to revert it to").toBe(false);
  });
});

describe("an image a join made, written down", () => {
  it("is written as one, and a saved one as its file", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    openInPane("b", file("other.bin", range(16), "/bench/other.bin"));
    await joinFile("a", range(4, 0xa0));

    const { workspace } = await snapshotWorkspace();

    expect(workspace.tab.panes[0]?.joined).toBe(true);
    expect(workspace.tab.panes[1]?.joined).toBe(false);
  });
});

describe("an image a join made, carried", () => {
  it("is still one in the pane it is carried to", async () => {
    // No page draws here: the place it lands at waits a frame at a time.
    vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await joinFile("a", range(4, 0xa0));

    await bringPane(undefined, "a", "b", false);

    expect(paneState("b")?.document.size).toBe(20);
    expect(isDetached("b")).toBe(true);
  });
});

describe("a part saved to a file, then joined", () => {
  // Upstream's join leaves the part untitled with its origin: Revert to Original is offered.
  // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.canRevertToOriginal
  it("offers Revert to Original, and goes back to the bytes it was taken out with", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, Uint8Array.from(range(0x100)));
    const taken = range(0x40, 0x10);
    const part = await openGivenPart({
      parent: "a",
      bytes: Uint8Array.from(taken),
      name: "zone",
      source: [0x10, 0x50],
    });
    const disk = diskFile("zone.bin");
    vi.stubGlobal("showSaveFilePicker", async () => disk.handle);
    expect((await savePane(part, true)).kind).toBe("savedAs");
    expect(paneState(part)?.untitled).toBe(false);

    await joinFile(part, range(8, 0xc0));

    expect(revertItem(paneState(part))).toEqual({ title: "Revert to Original", enabled: true });
    await revertPane(part);
    expect(await bytesOf(part)).toEqual(taken);
  });
});
