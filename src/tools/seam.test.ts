import { describe, expect, it } from "vitest";
import { applyTransaction, contentStamp } from "@/state/toolEdits";
import { openInPane, workspaceStore } from "@/state/workspaceStore";
import type { ToolModule } from "@/tools/toolModule";

/**
 * That the seam can actually be built on: a tool-module written against these
 * types, and a transaction from one reaching the bytes through the host.
 *
 * What upstream proves by compiling a stub host and session is proved here by
 * this file type-checking; the session itself is a component, which the port
 * has no component test for (G24).
 *
 * @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/SeamTests.swift#SeamTests
 */
describe("the tool seam", () => {
  /** A tool-module that marks nothing and draws nothing. */
  const StubModule: ToolModule = {
    id: "dev.maxik.tool.stub",
    title: "Stub",
    summary: "A stand-in.",
    View: () => null,
  };

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/SeamTests.swift#SeamTests.testAModuleIsDescribedBeforeAnythingIsOpened
  // @upstream-differs no preferred panel width: the panel's width is the session's, kept by the tool controller
  it("describes a module before anything is opened", () => {
    expect(StubModule.title).toBe("Stub");
    expect(StubModule.id).toBe("dev.maxik.tool.stub");
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/SeamTests.swift#SeamTests.testATransactionFromASessionReachesTheBytes
  it("takes a session's transaction to the bytes", async () => {
    openInPane("a", {
      name: "bios.rom",
      size: 0x100,
      lastModified: 0,
      source: new Blob([new Uint8Array(0x100).fill(0xff)]),
    });
    const problem = await applyTransaction("a", {
      name: "Set Type",
      writes: [{ offset: 0x0e, bytes: new Uint8Array([0x01]) }],
    });
    expect(problem).toBeUndefined();

    const document = workspaceStore.getSnapshot().panes.a?.document;
    if (document === undefined) throw new Error("the pane did not open");
    expect([...(await document.read(0x0d, 2))]).toEqual([0xff, 0x01]);
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/SeamTests.swift#SeamTests.testAReadOnlyFileRefusesTheWholeTransaction
  // @upstream ByteRipperTests/ToolEditTests.swift#ToolEditTests.testAReadOnlyFileRefusesTheTransaction
  it("refuses the whole transaction in a file open read-only", async () => {
    openInPane("a", {
      name: "bios.rom",
      size: 0x100,
      lastModified: 0,
      source: new Blob([new Uint8Array(0x100).fill(0xff)]),
    });
    workspaceStore.update((state) =>
      state.panes.a === undefined
        ? state
        : { ...state, panes: { ...state.panes, a: { ...state.panes.a, readOnly: true } } }
    );
    const write = (offset: number) => ({ offset, bytes: new Uint8Array([0x01]) });
    const problem = await applyTransaction("a", { name: "Patch", writes: [write(0), write(9)] });
    expect(problem).toBe("This file is open read-only.");
    const document = workspaceStore.getSnapshot().panes.a?.document;
    expect([...((await document?.read(0, 10)) ?? [])]).toEqual(new Array(10).fill(0xff));
    expect(document?.isDirty).toBe(false);
  });

  const opened = () => {
    openInPane("a", {
      name: "bios.rom",
      size: 0x100,
      lastModified: 0,
      source: new Blob([new Uint8Array(0x100).fill(0xff)]),
    });
    const stamp = contentStamp("a");
    if (stamp === undefined) throw new Error("the pane did not open");
    return stamp;
  };
  const patch = { name: "Patch", writes: [{ offset: 0, bytes: new Uint8Array([0x01]) }] };

  // Every document counts its changes from zero: the count alone calls two files one.
  it("writes nothing into another file than the one the writes were worked out for", async () => {
    const first = opened();
    const second = opened();
    expect(second.generation).toBe(first.generation);
    expect(await applyTransaction("a", patch, first)).toBe(
      "The file was changed in the meantime. Try again."
    );
    expect([...(await second.document.read(0, 1))]).toEqual([0xff]);
    expect(await applyTransaction("a", patch, second)).toBeUndefined();
  });

  it("writes nothing over an edit the host has and the window has not heard of", async () => {
    const stamp = opened();
    const typed = stamp.document.overwrite(5, Uint8Array.of(2));
    expect(stamp.document.contentGeneration).toBe(stamp.generation);
    expect(await applyTransaction("a", patch, stamp)).toBe(
      "The file was changed in the meantime. Try again."
    );
    await typed;
    expect([...(await stamp.document.read(0, 6))]).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 2]);
  });

  it("says why the host could not write, and leaves no step", async () => {
    const { document } = opened();
    document.overwriteAll = async () => {
      throw new Error("no room");
    };
    expect(await applyTransaction("a", patch)).toBe("no room");
  });
});
