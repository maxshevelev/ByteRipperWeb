import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type KeptContent,
  type KeptJoin,
  type PaneState,
  WORKSPACE_VERSION,
} from "@/core/workspace/workspace";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { restoreFrom } from "@/state/workspace/workspaceRestorer";
import {
  closePane,
  closePart,
  isDetached,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";
import { revertItem } from "@/ui/shell/paneMenus";

/**
 * An image a join made, written down and restored: the pane comes back as that image — detached,
 * no saved copy, nothing to write back to — whether or not the file the join came from is found
 * again; a pane the record says was saved since comes back as its file. A record written before
 * the mark was says it by the joins it keeps.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.isUntitled
 */

const content: KeptContent = {
  id: "image",
  base: { kind: "file", serial: 0 },
  head: 1,
  nextSerial: 2,
};

/** A join whose file is nowhere now: its mark cannot be made again. */
const lostJoin: KeptJoin = {
  serial: 1,
  file: { path: "/dumps/gone.bin", name: "gone.bin", size: 4, modified: 0 },
  name: "dump.bin",
  readOnly: false,
};

/** The file the pane reads as, behind a handle the record names. */
const handle = {
  kind: "file",
  name: "dump-2.bin",
  queryPermission: async () => "granted",
  getFile: async () => new File([new Uint8Array(8)], "dump-2.bin", { lastModified: 0 }),
} as unknown as FileSystemFileHandle;

const pane = (joined: boolean | undefined): PaneState => ({
  id: "a",
  document: {
    kind: "file",
    file: { name: "dump-2.bin", size: 8, modified: 0, handle: "h" },
  },
  kept: content,
  selectionStart: 0,
  selectionEnd: 0,
  inputRegion: "hex",
  insertMode: false,
  topOffset: 0,
  ...(joined === undefined ? {} : { joined }),
});

/** A keeper whose kept changes lay over the file, with `joins` on their history. */
const keeper = (joins: readonly KeptJoin[]) =>
  ({
    apply: async () => undefined,
    adopt: async () => ({ joins, undoneJoins: [] }),
    keep: async () => undefined,
    hold: async () => undefined,
    bytesOf: async () => new Uint8Array(8),
    forgetReadBacks: async () => undefined,
    takeHistoriesLost: async () => [],
  }) as unknown as KeptContentClient;

async function restore(joined: boolean | undefined, joins: readonly KeptJoin[]) {
  await restoreFrom(
    {
      workspace: {
        version: WORKSPACE_VERSION,
        tab: {
          panes: [pane(joined)],
          activePane: 0,
          surface: { minimapVisible: false },
          fragments: [],
        },
      },
      leftAt: 0,
      handles: { h: handle },
    },
    false,
    keeper(joins)
  );
}

beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

afterEach(() => {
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

describe("an image a join made, restored", () => {
  it("comes back as one, though the file it was joined from is not found", async () => {
    await restore(true, [lostJoin]);
    expect(paneState("a")?.name).toBe("dump-2.bin");
    expect(isDetached("a")).toBe(true);
    expect(paneState("a")?.saved).toBeUndefined();
    expect(paneState("a")?.writable).toBe(false);
    expect(revertItem(paneState("a")).enabled, "nothing on disk to revert it to").toBe(false);
  });

  it("comes back as its file when the record says it was saved since", async () => {
    await restore(false, [lostJoin]);
    expect(isDetached("a")).toBe(false);
    expect(paneState("a")?.saved).toBeDefined();
  });

  it("is told by its joins in a record written before the mark was", async () => {
    await restore(undefined, [lostJoin]);
    expect(isDetached("a")).toBe(true);
    await restore(undefined, []);
    expect(isDetached("a")).toBe(false);
  });
});
