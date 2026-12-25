import { afterEach, expect, it, vi } from "vitest";
import { ChunkCache } from "@/core/storage/chunkCache";
import { FileBackedStorage } from "@/core/storage/fileBackedStorage";
import type { OpenedFile } from "@/platform/files/openedFile";
import { operationStore } from "@/state/operationStore";
import { clearSources } from "@/state/segmentSources";
import { joinIntoPane, openInPane, setActivePane, workspaceStore } from "@/state/workspaceStore";
import { saveAllPieces } from "@/ui/segments/segmentCommands";

/**
 * Save All as Separate Files shows its writing in the status line of the pane it is about — not
 * the active one, which is another pane, or the dump behind a panel.
 *
 * @upstream ByteRipperTests/SegmentSaveTests.swift#SegmentSaveTests
 */

const seen = vi.hoisted(() => ({ during: [] as string[] }));

vi.mock("@/platform/files/capabilities", async (original) => ({
  ...(await original<typeof import("@/platform/files/capabilities")>()),
  detectFileCapabilities: () => ({ canPickDirectory: false }),
}));

vi.mock("@/platform/files/partSinks", async (original) => ({
  ...(await original<typeof import("@/platform/files/partSinks")>()),
  // The archive is written nowhere; what is asked is which pane shows the writing meanwhile.
  zipSink: () => ({
    open: async () => {
      const shown = operationStore.getSnapshot();
      seen.during = Object.entries(shown)
        .filter(([, operation]) => operation !== undefined)
        .map(([pane]) => pane);
      return { write: async () => undefined, finish: async () => undefined };
    },
    commit: async () => undefined,
    discard: async () => undefined,
  }),
}));

const file = (name: string, bytes: Uint8Array<ArrayBuffer>): OpenedFile => ({
  name,
  size: bytes.length,
  lastModified: 0,
  source: new Blob([bytes]),
});

afterEach(() => {
  clearSources("a");
  clearSources("b");
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    activePane: "a",
  }));
});

it("shows the writing in the pane whose segments are written", async () => {
  openInPane("a", file("other.bin", new Uint8Array(16).fill(0x11)));
  openInPane("b", file("chip1.bin", new Uint8Array(16).fill(0xaa)));
  const donor = file("chip2.bin", new Uint8Array(8).fill(0xbb));
  await joinIntoPane({
    pane: "b",
    source: new FileBackedStorage(donor.source, new ChunkCache()),
    sourceName: donor.name,
    position: "end",
    sourceFile: donor,
  });
  setActivePane("a");

  await saveAllPieces("b", async () => true);

  expect(seen.during).toEqual(["b"]);
});
