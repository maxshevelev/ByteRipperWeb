import { afterEach, describe, expect, it, vi } from "vitest";
import { WORKSPACE_VERSION, type Workspace } from "@/core/workspace/workspace";
import { HANDLE_ANSWER_MS } from "@/platform/files/handleAnswer";
import { restoreFrom, workspaceRestoreStore } from "@/state/workspace/workspaceRestorer";

/**
 * A restored tab whose file's handle never answers — every handle kept under Electron 44.5.0 did
 * so under 44.12.2 — waits for a click, as one whose handle needs asking does: it is not given up,
 * so its empty tab is not recorded over the workspace that names the file (2026-12-10).
 */
describe("a restore whose handle does not answer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for a click with the file named, rather than giving the file up", async () => {
    vi.useFakeTimers();
    const silent = {
      kind: "file",
      name: "ME 7.bin",
      queryPermission: () => new Promise<PermissionState>(() => {}),
      getFile: () => new Promise<File>(() => {}),
    } as unknown as FileSystemFileHandle;
    const workspace = {
      version: WORKSPACE_VERSION,
      tab: {
        panes: [
          {
            document: {
              kind: "file",
              file: { name: "ME 7.bin", size: 8, modified: 1, handle: "a" },
            },
            selectionStart: 0,
            selectionEnd: 0,
            inputRegion: "hex",
            insertMode: false,
            topOffset: 0,
          },
          undefined,
        ],
        activePane: 0,
        surface: { minimapVisible: false, findCaseSensitive: false },
        fragments: [],
      },
    } as unknown as Workspace;
    const restored = restoreFrom(
      { workspace, leftAt: 0, handles: { a: silent } },
      false,
      undefined
    );
    await vi.advanceTimersByTimeAsync(HANDLE_ANSWER_MS);
    await restored;
    expect(workspaceRestoreStore.getSnapshot().waiting).toEqual(["ME 7.bin"]);
  });
});
