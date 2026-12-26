import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type KeptContent, WORKSPACE_VERSION } from "@/core/workspace/workspace";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { snapshotWorkspace } from "@/state/workspace/workspaceRecorder";
import { restoreFrom } from "@/state/workspace/workspaceRestorer";
import {
  closePane,
  closePart,
  openKeptUntitledInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

const content: KeptContent = {
  id: "kept",
  base: { kind: "bytes", file: "kept.bin", serial: 0, hash: "" },
  head: 0,
  nextSerial: 1,
};

/** A keeper that keeps everything as one content and reads it back as `bytes`. */
const keeper = (bytes: Uint8Array) =>
  ({
    apply: async () => undefined,
    adopt: async () => ({ joins: [], undoneJoins: [] }),
    keep: async () => content,
    hold: async () => undefined,
    bytesOf: async () => bytes,
    forgetReadBacks: async () => undefined,
    takeHistoriesLost: async () => [],
  }) as unknown as KeptContentClient;

const clear = () => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
};

beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});
afterEach(clear);

describe("bytes nobody is to change, written down and restored (G162)", () => {
  // A catalogue module's tab is kept once a part is open over it, and the module is still
  // nobody's to change — in the tab and in a panel.
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testReadOnlyBytesComeBackReadOnly
  it("come back read-only, in the tab and in a panel; others do not", async () => {
    const bytes = Uint8Array.of(1, 2, 3, 4);
    await openKeptUntitledInPane("a", new Blob([bytes]), "PeiCore", false, undefined, true);
    openPart(Uint8Array.of(5, 6), "Module", undefined, false, true, true);
    openPart(Uint8Array.of(7, 8), "Part");
    const { workspace } = await snapshotWorkspace(keeper(bytes));
    const [module, part] = workspace.tab.fragments.map((one) => one.pane.document);
    expect(workspace.tab.panes[0]?.document).toMatchObject({ untitled: { readOnly: true } });
    expect(module).toMatchObject({ untitled: { readOnly: true } });
    expect(part?.kind === "untitled" && "readOnly" in part.untitled, "written for no other").toBe(
      false
    );

    clear();
    await restoreFrom({ workspace, leftAt: 0, handles: {} }, false, keeper(bytes));
    expect(paneState("a")?.readOnly).toBe(true);
    const parts = workspaceStore.getSnapshot().dock.panels.map((id) => paneState(`part:${id}`));
    expect(parts.map((one) => one?.name)).toEqual(["Module", "Part"]);
    expect(parts.map((one) => one?.readOnly === true)).toEqual([true, false]);
  });

  // A part whose parent did not come back opens as its own changes: read-only if it was.
  // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.openWorkspaceOrphan
  // @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.openWorkspaceLooseFragment
  it("come back read-only as a part with no way home, in a panel and in a pane", async () => {
    const orphan = (readOnly: boolean) => ({
      kind: "part" as const,
      part: {
        parent: "gone",
        sourceStart: 0,
        sourceEnd: 2,
        name: "Module",
        size: 2,
        edits: {
          content,
          name: "Module",
          size: 2,
          dirty: true,
          ...(readOnly ? { readOnly: true as const } : {}),
        },
      },
    });
    const pane = (id: string, readOnly: boolean) => ({
      id,
      document: orphan(readOnly),
      selectionStart: 0,
      selectionEnd: 0,
      inputRegion: "hex" as const,
      insertMode: false,
      topOffset: 0,
    });
    await restoreFrom(
      {
        workspace: {
          version: WORKSPACE_VERSION,
          tab: {
            panes: [pane("a", true)],
            activePane: 0,
            surface: { minimapVisible: false },
            fragments: [
              { pane: pane("p", true), surface: { minimapVisible: false } },
              { pane: pane("q", false), surface: { minimapVisible: false } },
            ],
          },
        },
        leftAt: 0,
        handles: {},
      },
      false,
      keeper(Uint8Array.of(9, 9))
    );
    expect(paneState("a")?.readOnly).toBe(true);
    const parts = workspaceStore
      .getSnapshot()
      .dock.panels.map((id) => paneState(`part:${id}`)?.readOnly === true);
    expect(parts).toEqual([true, false]);
  });

  it("a record an earlier build wrote, with no word of it, comes back as before", async () => {
    const bytes = Uint8Array.of(1, 2);
    await restoreFrom(
      {
        workspace: {
          version: WORKSPACE_VERSION,
          tab: {
            panes: [
              {
                id: "a",
                document: {
                  kind: "untitled",
                  untitled: { content, name: "Old", size: 2, dirty: false },
                },
                selectionStart: 0,
                selectionEnd: 0,
                inputRegion: "hex",
                insertMode: false,
                topOffset: 0,
              },
            ],
            activePane: 0,
            surface: { minimapVisible: false },
            fragments: [],
          },
        },
        leftAt: 0,
        handles: {},
      },
      false,
      keeper(bytes)
    );
    expect(paneState("a")?.name).toBe("Old");
    expect(paneState("a")?.readOnly).toBeUndefined();
  });
});
