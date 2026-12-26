import { afterEach, expect, it } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PaneId } from "@/state/paneId";
import {
  closePart,
  openEmptyInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";
import { selectBlockIn } from "@/ui/dialogs/selectBlockCommand";

/**
 * Select Block… sets the block in the pane it was opened for and shows it there: under a panel,
 * the panel's part, not the tab's active pane behind it (upstream 0e7dd8a5).
 *
 * @upstream ByteRipperTests/SelectBlockSheetTests.swift#SelectBlockSheetTests
 */

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    activePane: "a",
  }));
});

it("selects and reveals the block in the pane it was set in", async () => {
  openEmptyInPane("a", "bios.bin");
  const file = paneState("a")?.document;
  await file?.insert(0, new Uint8Array(0x100));
  const part = openPart(new Uint8Array(0x40), "part");
  const revealed: [PaneId, number][] = [];

  await selectBlockIn(part, 0x10, 0x20, (pane, offset) => revealed.push([pane, offset]));

  expect(revealed).toEqual([[part, 0x10]]);
  expect(paneState(part)?.document.selection).toMatchObject({ start: 0x10, end: 0x20 });
  expect(file?.selection.end).toBe(file?.selection.start);
});
