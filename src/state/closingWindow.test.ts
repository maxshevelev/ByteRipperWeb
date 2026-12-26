import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionView } from "@/core/session/sessionView";
import { windowClosingHost } from "@/state/closingPanels";
import { confirmClose, stopConfirmingClose } from "@/state/closingWindow";
import { confirmStore } from "@/state/confirmStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PartId } from "@/state/paneId";
import {
  closePart,
  openEmptyInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

/** What the workspace holds as it is now. */
const held = new Set<SessionView>();
vi.mock("@/state/workspace/workspaceRecorder", () => ({
  workspaceHolds: (document: SessionView) => held.has(document),
}));

const asked = () => confirmStore.getSnapshot().asked;
const document = (pane: "a" | PartId) => {
  const slot = paneState(pane);
  if (slot === undefined) throw new Error("the pane should be open");
  return slot.document;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let part: PartId;
beforeEach(async () => {
  openEmptyInPane("a", "dump.bin");
  await document("a").insert(0, Uint8Array.from([1, 2, 3]));
  part = openPart(new Uint8Array(0x80), "part");
  await document(part).overwrite(0, Uint8Array.from([0xff]));
});

afterEach(() => {
  held.clear();
  for (const one of asked()) one.answer(false);
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
  }));
});

// `keeping`: what a quit passes over, and a tab closed on its own does not.
describe("closing a window that a workspace keeps", () => {
  /**
   * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testQuittingAsksThisTabAndIsAnsweredWhenCancelled
   */
  it("asks a quit nothing about what the workspace holds as it is", async () => {
    held.add(document("a"));
    held.add(document(part));
    expect(await confirmClose(true)).toBe(true);
    expect(paneState(part)).toBeDefined();
  });

  it("asks a quit about the rest, and answers when it is cancelled", async () => {
    held.add(document("a"));
    const closing = confirmClose(true);
    await settled();
    expect(asked().map((one) => one.message)).toEqual(["The unsaved edits in part will be lost."]);
    asked()[0]?.answer(false);
    expect(await closing).toBe(false);
    expect(paneState(part)).toBeDefined();
  });

  it("asks a tab closing on its own about all of it", async () => {
    held.add(document("a"));
    held.add(document(part));
    const closing = confirmClose();
    await settled();
    asked()[0]?.answer(true);
    await settled();
    expect(asked().map((one) => one.message)).toEqual([
      "The unsaved edits in dump.bin will be lost.",
    ]);
    asked()[0]?.answer(true);
    expect(await closing).toBe(true);
  });
});

it("asks about the files alone once the panels were walked", async () => {
  const closing = confirmClose(false, (withdrawn) => ({
    ...windowClosingHost(withdrawn),
    panels: () => [],
  }));
  await settled();
  expect(asked().map((one) => one.message)).toEqual([
    "The unsaved edits in dump.bin will be lost.",
  ]);
  asked()[0]?.answer(true);
  expect(await closing).toBe(true);
});

// Exit chosen while a tab's ✕ is asking there, or a page that hung under its question asked again.
describe("a window asked again while its questions are up", () => {
  it("puts them once, and both hear the answer", async () => {
    const first = confirmClose();
    await settled();
    const second = confirmClose(true);
    await settled();
    expect(asked()).toHaveLength(1);
    asked()[0]?.answer(false);
    expect(await first).toBe(false);
    expect(await second).toBe(false);
  });

  it("asks a tab closing what a quit's walk passed over", async () => {
    held.add(document("a"));
    const quitting = confirmClose(true);
    await settled();
    const closing = confirmClose();
    asked()[0]?.answer(true);
    expect(await quitting).toBe(true);
    await settled();
    expect(asked().map((one) => one.message)).toEqual([
      "The unsaved edits in dump.bin will be lost.",
    ]);
    asked()[0]?.answer(false);
    expect(await closing).toBe(false);
  });
});

// Close Project cancelled by a quit, or a page that hung under its question: nobody waits for the
// walk's answer, and it closes nothing for a command that is over.
describe("a walk nobody waits for any more", () => {
  it("takes its question down and closes nothing", async () => {
    const closing = confirmClose();
    await settled();
    expect(asked()).toHaveLength(1);
    stopConfirmingClose();
    expect(await closing).toBe(false);
    expect(asked()).toHaveLength(0);
    expect(paneState(part)).toBeDefined();
  });

  it("goes no further after an update or an answer it was waiting for", async () => {
    const real = windowClosingHost;
    for (const wait of ["update", "unreturned", "putBack", "unsaved"] as const) {
      let go: (() => void) | undefined;
      const held = new Promise<void>((resolve) => {
        go = resolve;
      });
      const closed: string[] = [];
      let updated = 0;
      const origin = {
        partName: "zone",
        parentName: "bios.bin",
        parentView: undefined,
        hasChanges: async () => true,
      };
      const closing = confirmClose(false, (withdrawn) => {
        const host = real(withdrawn);
        return {
          ...host,
          panel: (id) => {
            const panel = host.panel(id);
            return panel === undefined || wait === "unsaved" ? panel : { ...panel, origin };
          },
          askUnreturned: async () => {
            if (wait !== "update") await held;
            return wait === "unreturned" ? "close" : "update";
          },
          askUnsaved: async () => {
            await held;
            return true;
          },
          updateInParent: async () => {
            updated++;
            origin.hasChanges = async () => false;
            await held;
          },
          close: (id) => closed.push(id),
        };
      });
      await settled();
      stopConfirmingClose();
      go?.();
      expect(await closing, wait).toBe(false);
      expect(closed, wait).toEqual([]);
      expect(updated, wait).toBe(wait === "update" ? 1 : 0);
      expect(asked(), wait).toHaveLength(0);
    }
  });

  it("is followed by a walk of its own, for a quit that asks", async () => {
    const closing = confirmClose(true);
    await settled();
    const first = asked()[0]?.id;
    stopConfirmingClose();
    const quitting = confirmClose(true);
    expect(await closing).toBe(false);
    await settled();
    expect(asked()).toHaveLength(1);
    expect(asked()[0]?.id).not.toBe(first);
    asked()[0]?.answer(false);
    expect(await quitting).toBe(false);
  });

  it.each([true, false])("agrees to nothing once stopped, the file kept %s", async (kept) => {
    let answer: ((changed: boolean) => void) | undefined;
    const changed = new Promise<boolean>((resolve) => {
      answer = resolve;
    });
    if (kept) held.add(document("a"));
    const closing = confirmClose(true, (withdrawn) => {
      const host = windowClosingHost(withdrawn);
      const origin = {
        partName: "zone",
        parentName: "bios.bin",
        parentView: undefined,
        hasChanges: () => changed,
      };
      return {
        ...host,
        panel: (id) => {
          const panel = host.panel(id);
          return panel === undefined ? undefined : { ...panel, origin };
        },
      };
    });
    await settled();
    stopConfirmingClose();
    held.add(document(part));
    answer?.(false);
    await settled();
    expect(asked()).toHaveLength(0);
    expect(await closing).toBe(false);
  });

  it("asks about no file once stopped", async () => {
    const closing = confirmClose(false, (withdrawn) => ({
      ...windowClosingHost(withdrawn),
      panels: () => [],
    }));
    await settled();
    expect(asked()).toHaveLength(1);
    stopConfirmingClose();
    expect(await closing).toBe(false);
    expect(asked()).toHaveLength(0);
  });

  it("stopped with no walk going on, stops none that comes after", async () => {
    stopConfirmingClose();
    const closing = confirmClose();
    await settled();
    expect(asked()).toHaveLength(1);
    asked()[0]?.answer(false);
    expect(await closing).toBe(false);
  });
});
