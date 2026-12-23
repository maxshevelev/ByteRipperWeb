import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptContentClient } from "@/state/sessions/keptContent";
import { settingsStore } from "@/state/settingsStore";
import { recordWorkspace } from "@/state/workspace/workspaceRecorder";

// A snapshot begun while another is being committed clears what the keeper names before that
// commit removes what no snapshot names — a carried file's among them. One record at a time.

afterEach(() => {
  vi.restoreAllMocks();
  settingsStore.update((state) => ({ ...state, restoresWorkspace: false }));
});

describe("the workspace's records", () => {
  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.record
  it("are written one at a time, a snapshot never begun inside another's commit", async () => {
    settingsStore.update((state) => ({ ...state, restoresWorkspace: true }));
    const steps: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let commits = 0;
    vi.spyOn(KeptContentClient.prototype, "beginSnapshot").mockImplementation(async () => {
      steps.push("begin");
    });
    vi.spyOn(KeptContentClient.prototype, "hasPending").mockImplementation(async () => true);
    vi.spyOn(KeptContentClient.prototype, "commit").mockImplementation(async () => {
      commits += 1;
      steps.push(`commit ${commits}`);
      if (commits === 1) await held;
      steps.push(`committed ${commits}`);
      return { edits: [] } as never;
    });
    const first = recordWorkspace();
    const second = recordWorkspace(true);
    await vi.waitFor(() => expect(steps).toContain("commit 1"));
    release();
    await Promise.all([first, second]);
    expect(steps).toEqual(["begin", "commit 1", "committed 1", "begin", "commit 2", "committed 2"]);
  });
});
