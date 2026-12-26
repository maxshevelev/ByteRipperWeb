import { describe, expect, it, vi } from "vitest";
import type { Bookmark } from "@/core/bookmarks/bookmarkStore";
import type { PaneState } from "@/core/workspace/workspace";
import type { OpenedFile } from "@/platform/files/openedFile";
import type { PaneId } from "@/state/paneId";
import {
  handoverHash,
  handoverOfHash,
  type PaneChannel,
  type PaneHolder,
  type PaneOffer,
  paneTransferPeer,
  type TakenPane,
} from "@/state/workspace/paneTransfer";

vi.mock("@/state/workspace/workspaceRestorer", () => ({
  adoptMovedSession: async () => undefined,
}));

// `Design/DESKTOP_WINDOWS.md`, D5: a pane carried between the desktop shell's windows, over a
// channel the windows share.

/** Channels joined into one bus, as `BroadcastChannel`s of one name are: a post reaches the rest. */
function bus(): () => PaneChannel {
  const members = new Set<{ listeners: Set<(event: { data: unknown }) => void> }>();
  return () => {
    const me = { listeners: new Set<(event: { data: unknown }) => void>() };
    members.add(me);
    return {
      postMessage(data) {
        for (const other of members) {
          if (other === me) continue;
          for (const listener of [...other.listeners]) queueMicrotask(() => listener({ data }));
        }
      },
      addEventListener: (_type, listener) => me.listeners.add(listener),
      removeEventListener: (_type, listener) => me.listeners.delete(listener),
      close: () => members.delete(me),
    };
  };
}

const marks: Bookmark[] = [{ row: 0x40, name: "Boot block" }];

/** A window whose panes answer as `answers` says, recording what it was asked. */
function holder(answers: Partial<Record<PaneId, TakenPane>> = {}) {
  const asked: [PaneId, boolean][] = [];
  const left: PaneId[] = [];
  const own: PaneHolder = {
    async offer(slot, copy): Promise<PaneOffer> {
      asked.push([slot, copy]);
      return {
        taken: answers[slot] ?? { kind: "refused", reason: "gone" },
        letGo: () => {
          left.push(slot);
          return true;
        },
      };
    },
    marks: () => marks,
  };
  return { own, asked, left };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a pane carried between windows", () => {
  it("is announced to the other windows while it is dragged, and forgotten when it is put down", async () => {
    const join = bus();
    const source = paneTransferPeer(join(), holder().own);
    const other = paneTransferPeer(join(), holder().own);
    const heard: unknown[] = [];
    other.onRemoteChange(() => heard.push(other.remote()));
    source.announce({ slot: "b", name: "bios.bin", size: 16 });
    await settle();
    expect(other.remote()).toEqual({ from: source.me, slot: "b", name: "bios.bin", size: 16 });
    source.announceEnd();
    await settle();
    expect(other.remote()).toBeUndefined();
    expect(heard).toHaveLength(2);
  });

  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testDroppingOnAnotherWindowsPaneMovesIntoThatSlot
  it("is handed over by the window it is in when another takes it", async () => {
    const join = bus();
    const pane = { id: "a" } as unknown as PaneState;
    const file = { name: "bios.bin" } as unknown as OpenedFile;
    const handed = {
      kind: "pane",
      session: "s-1",
      pane,
      name: "bios.bin",
      file,
      untitled: false,
      writable: true,
      saved: true,
      sources: { next: 0, records: [] },
      marks,
    } as const;
    const source = holder({ a: handed });
    const sourcePeer = paneTransferPeer(join(), source.own);
    const target = paneTransferPeer(join(), holder().own);
    const taken = await target.take(sourcePeer.me, "a", false);
    expect(source.asked).toEqual([["a", false]]);
    expect(taken).toEqual(handed);
  });

  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testOptionDroppingOnTheStripCopiesIntoTheNewTab
  it("is copied rather than taken when Option asks for a copy", async () => {
    const join = bus();
    const content = new Blob([new Uint8Array([1, 2, 3])]);
    const source = holder({ b: { kind: "copy", content, name: "ec.bin", marks } });
    const sourcePeer = paneTransferPeer(join(), source.own);
    const target = paneTransferPeer(join(), holder().own);
    const taken = await target.take(sourcePeer.me, "b", true);
    expect(source.asked).toEqual([["b", true]]);
    expect(taken.kind).toBe("copy");
  });

  it("is asked of the window that has it, and no other", async () => {
    const join = bus();
    const first = holder({ a: { kind: "copy", content: new Blob([]), name: "x", marks } });
    const second = holder();
    const firstPeer = paneTransferPeer(join(), first.own);
    paneTransferPeer(join(), second.own);
    const asker = paneTransferPeer(join(), holder().own);
    await asker.take(firstPeer.me, "a", true);
    expect(first.asked).toHaveLength(1);
    expect(second.asked).toHaveLength(0);
  });

  it("stays where it is when its window keeps it", async () => {
    const join = bus();
    const source = holder({ a: { kind: "refused", reason: "gone" } });
    const sourcePeer = paneTransferPeer(join(), source.own);
    const target = paneTransferPeer(join(), holder().own);
    expect(await target.take(sourcePeer.me, "a", false)).toEqual({
      kind: "refused",
      reason: "gone",
    });
  });

  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testAFileDroppedOnTheStripOpensInANewTab
  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testTheTornOffTabTakesTheSourceWindowsMarks
  it("brings files dropped on the strip, and the marks of the window they were dropped in", async () => {
    const join = bus();
    const source = paneTransferPeer(join(), holder().own);
    const files = [{ name: "bios.bin" }, { name: "ec.bin" }] as unknown as OpenedFile[];
    const ask = source.offerFiles(files);
    const opened = paneTransferPeer(join(), holder().own);
    const collected = await opened.collect(source.me, ask);
    expect(collected.files).toEqual(files);
    expect(collected.marks).toEqual(marks);
    // Collected once: a second ask finds nothing left.
    expect((await opened.collect(source.me, ask)).files).toEqual([]);
  });
});

// The pane stays where it is until the window it goes to shows it: a window that goes, hangs or is
// closed on the way loses nothing and leaves nothing twice.
describe("a pane on its way between windows", () => {
  const pane = (name: string) =>
    ({
      kind: "pane",
      session: name,
      name,
      file: { name },
      untitled: true,
      writable: false,
      saved: false,
      sources: { next: 0, records: [] },
      marks,
    }) as unknown as TakenPane;
  const pair = () => {
    const join = bus();
    const source = holder({ "part:1": pane("part") });
    return {
      join,
      source,
      from: paneTransferPeer(join(), source.own),
      to: paneTransferPeer(join(), holder().own),
    };
  };

  it("is let go once the other window shows it, and no sooner", async () => {
    const { source, from, to } = pair();
    const taken = await to.take(from.me, "part:1", false);
    await settle();
    expect(source.left).toEqual([]);
    const withdrawn = vi.fn();
    to.arrived(taken, withdrawn);
    await settle();
    expect(source.left).toEqual(["part:1"]);
    await settle();
    expect(withdrawn).not.toHaveBeenCalled();
  });

  it("asked for by two windows at once goes to one of them, the later, and not to both", async () => {
    const { join, source, from, to } = pair();
    const late = paneTransferPeer(join(), holder().own);
    const [first, second] = await Promise.all([
      to.take(from.me, "part:1", false),
      late.take(from.me, "part:1", false),
    ]);
    expect(first).toEqual({ kind: "refused", reason: "gone" });
    expect(second.kind).toBe("pane");
    const kept = vi.fn();
    late.arrived(second, kept);
    await settle();
    await settle();
    expect(source.left).toEqual(["part:1"]);
    expect(kept).not.toHaveBeenCalled();
    // Nothing is left on its way: neither window waits before it goes.
    const waited = vi.fn();
    void from.settled(1000).then(waited);
    void to.settled(1000).then(waited);
    await settle();
    expect(waited).toHaveBeenCalledTimes(2);
  });

  // Two quick clicks on Open in New Tab: upstream's second finds no panel, and makes no tab.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.moveToNewTab
  it("has one window made for it, until it has gone or that window never came", async () => {
    vi.useFakeTimers();
    try {
      const { source, from, to } = pair();
      const next = () => vi.advanceTimersByTimeAsync(0);
      expect(from.expect(from.me, "part:1")).toBe(true);
      expect(from.expect(from.me, "part:1"), "before the new window asks").toBe(false);
      expect(from.expect(from.me, "part:1", true), "a copy is another matter").toBe(true);
      expect(from.expect(from.me, "part:2"), "and so is another pane").toBe(true);
      const taking = to.take(from.me, "part:1", false);
      await next();
      const taken = await taking;
      expect(from.expect(from.me, "part:1"), "handed over, not shown yet").toBe(false);
      to.arrived(taken, vi.fn());
      await next();
      expect(source.left).toEqual(["part:1"]);
      expect(from.expect(from.me, "part:1"), "gone, its place is free").toBe(true);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(from.expect(from.me, "part:1"), "a window that never came").toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is copied for two windows at once, each its own", async () => {
    const { join, from, to } = pair();
    const late = paneTransferPeer(join(), holder().own);
    const taken = await Promise.all([
      to.take(from.me, "part:1", true),
      late.take(from.me, "part:1", true),
    ]);
    expect(taken.map((one) => one.kind)).toEqual(["pane", "pane"]);
  });

  it("asked for by two windows is the later one's, and the earlier takes it off again", async () => {
    const { join, source, from, to } = pair();
    const late = paneTransferPeer(join(), holder().own);
    const first = await to.take(from.me, "part:1", false);
    const second = await late.take(from.me, "part:1", false);
    const [withdrawn, kept] = [vi.fn(), vi.fn()];
    to.arrived(first, withdrawn);
    await settle();
    await settle();
    expect(withdrawn).toHaveBeenCalledOnce();
    expect(source.left).toEqual([]);
    late.arrived(second, kept);
    await settle();
    await settle();
    expect(source.left).toEqual(["part:1"]);
    expect(kept).not.toHaveBeenCalled();
  });

  it("a copy on its way takes nothing from the pane's own", async () => {
    const { source, from, to } = pair();
    const taken = await to.take(from.me, "part:1", false);
    await to.take(from.me, "part:1", true);
    to.arrived(taken, () => {});
    await settle();
    expect(source.left).toEqual(["part:1"]);
  });

  it("keeps its window waiting until it has landed, from the making of the new one on", async () => {
    const { from, to } = pair();
    const settled = vi.fn();
    await from.settled(1000).then(settled);
    expect(settled).toHaveBeenCalledOnce();
    from.expect(from.me, "part:1");
    void from.settled(1000).then(settled);
    const taken = await to.take(from.me, "part:1", false);
    await settle();
    expect(settled).toHaveBeenCalledOnce();
    to.arrived(taken, () => {});
    await settle();
    await settle();
    expect(settled).toHaveBeenCalledTimes(2);
  });

  it("is waited for no longer than a window takes to answer: its target may be gone", async () => {
    vi.useFakeTimers();
    try {
      const { from, to } = pair();
      const taken = to.take(from.me, "part:1", false);
      await vi.advanceTimersByTimeAsync(10);
      await taken;
      let landed = false;
      const settled = from.settled(60_000).then(() => {
        landed = true;
      });
      await vi.advanceTimersByTimeAsync(14_000);
      expect(landed).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(landed).toBe(true);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

  it("is said to be expected to the window it is in, by a third that had the drop", async () => {
    const { from, to } = pair();
    to.expect(from.me, "part:1");
    await settle();
    const settled = vi.fn();
    void from.settled(20).then(settled);
    await settle();
    expect(settled).not.toHaveBeenCalled();
    // The window made for it never asks: no longer than its limit.
    await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
  });

  it("is waited for by the window it goes into, too", async () => {
    const { from, to } = pair();
    const taken = await to.take(from.me, "part:1", false);
    const settled = vi.fn();
    void to.settled(1000).then(settled);
    await settle();
    expect(settled).not.toHaveBeenCalled();
    to.arrived(taken, () => {});
    await settle();
    expect(settled).toHaveBeenCalledOnce();
  });

  it("refused holds nobody up", async () => {
    const { from, to } = pair();
    await to.take(from.me, "b", false);
    const settled = vi.fn();
    void from.settled(1000).then(settled);
    void to.settled(1000).then(settled);
    await settle();
    expect(settled).toHaveBeenCalledTimes(2);
  });
});

// A pane sent on to a new browser tab: the tab is opened with the handover in its address, and
// takes the pane up from the tab that opened it (Open in New Tab).
describe("the handover a new tab is opened with", () => {
  it("comes back from the address as it went in", () => {
    const handover = { kind: "pane", from: "w-1", slot: "part:3", copy: false } as const;
    expect(handoverOfHash(handoverHash(handover))).toEqual(handover);
  });

  it("carries files offered for a new tab, and the annotation they were opened for", () => {
    const handover = {
      kind: "files",
      from: "w-1",
      ask: "k-2",
      place: { kind: "annotation", id: "a3" },
    } as const;
    expect(handoverOfHash(handoverHash(handover))).toEqual(handover);
    const range = { ...handover, place: { kind: "range", start: 0x10, end: 0x14 } } as const;
    expect(handoverOfHash(handoverHash(range))).toEqual(range);
  });

  it("is nothing for an address that does not carry one, or carries something else", () => {
    expect(handoverOfHash("")).toBeUndefined();
    expect(handoverOfHash("#help/workspace")).toBeUndefined();
    expect(handoverOfHash("#handover=%7Bbroken")).toBeUndefined();
    expect(
      handoverOfHash(`#handover=${encodeURIComponent('{"kind":"files","from":"w"}')}`)
    ).toBeUndefined();
    expect(
      handoverOfHash(
        `#handover=${encodeURIComponent('{"kind":"files","from":"w","ask":"k","place":{"kind":"range","start":4,"end":2}}')}`
      )
    ).toBeUndefined();
    expect(
      handoverOfHash(`#handover=${encodeURIComponent('{"kind":"other","from":"w","ask":"k"}')}`)
    ).toBeUndefined();
  });
});
