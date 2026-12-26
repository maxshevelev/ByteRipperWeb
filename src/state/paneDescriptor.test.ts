import { afterEach, describe, expect, it, vi } from "vitest";
import { type MeCleaningPlan, readPaneDescriptor } from "@/state/firmwareStore";
import { closePane, openEmptyInPane, paneState } from "@/state/workspaceStore";

afterEach(() => closePane("a"));

describe("the descriptor read back after Unlock FD", () => {
  // @web-only upstream writes and reads back in one go, so no other file can come in between
  it("is not another file's, opened in the pane meanwhile", async () => {
    openEmptyInPane("a");
    const written = paneState("a")?.document;
    if (written === undefined) throw new Error("no document");
    const plan: MeCleaningPlan = { writes: [], over: { document: written } };
    const own = vi.spyOn(written, "read");
    await readPaneDescriptor("a", plan);
    expect(own).toHaveBeenCalledTimes(1);

    closePane("a");
    openEmptyInPane("a");
    const other = paneState("a")?.document;
    if (other === undefined) throw new Error("no document");
    expect(other).not.toBe(written);
    const read = vi.spyOn(other, "read");
    expect(await readPaneDescriptor("a", plan)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
});
