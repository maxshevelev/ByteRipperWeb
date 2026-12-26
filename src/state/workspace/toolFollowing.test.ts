import { beforeEach, describe, expect, it, vi } from "vitest";
import { activate } from "@/state/toolController";
import { toolFollowing } from "@/state/workspace/paneTransfer";
import {
  closePane,
  closePart,
  openEmptyInPane,
  openPart,
  PANE_IDS,
  partPane,
  setActivePane,
  WORKSPACE_SURFACE,
  workspaceStore,
} from "@/state/workspaceStore";

vi.mock("@/tools/registry", () => ({
  toolById: (id: string) =>
    id === STUB ? { id, title: id, summary: "", View: () => null } : undefined,
}));

const STUB = "dev.maxik.tool.stub";

beforeEach(() => {
  activate(undefined, WORKSPACE_SURFACE);
  for (const pane of PANE_IDS) closePane(pane);
  for (const part of workspaceStore.getSnapshot().dock.panels) closePart(partPane(part));
});

/**
 * The tool-module that goes on in a tab made for a pane: the one reading it, and nothing for a
 * pane it is not reading.
 */
describe("the tool a pane torn off takes with it", () => {
  // @upstream ByteRipperTests/ToolSessionTests.swift#ToolSessionTests.testAPaneTornOffTakesItsToolModuleToTheNewTab
  it("is the tab's, when it reads that pane", () => {
    openEmptyInPane("a");
    openEmptyInPane("b");
    setActivePane("a");
    activate(STUB, WORKSPACE_SURFACE);

    expect(toolFollowing("a")).toBe(STUB);
    expect(toolFollowing("b")).toBeUndefined();
  });

  it("is a panel's own, for a part's panel", () => {
    openEmptyInPane("a");
    const part = openPart(Uint8Array.of(1, 2, 3), "body.bin");
    activate(STUB, part);

    expect(toolFollowing(part)).toBe(STUB);
  });

  it("is nothing where no tool is open", () => {
    openEmptyInPane("a");

    expect(toolFollowing("a")).toBeUndefined();
  });
});
