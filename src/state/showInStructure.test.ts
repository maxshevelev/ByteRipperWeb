import { beforeEach, describe, expect, it, vi } from "vitest";
import { navigationHistory } from "@/state/navigationStore";
import { takeShowItemAt } from "@/state/opensTopLevelRows";
import { showInStructure } from "@/state/showInStructure";
import { activate, sessionOn, toolController } from "@/state/toolController";
import { closePane, openEmptyInPane, PANE_IDS, setActivePane } from "@/state/workspaceStore";

const ME = "dev.maxik.tool.me-analyzer";
const UEFI = "dev.maxik.tool.uefi-structure";

vi.mock("@/tools/registry", () => ({
  toolById: (id: string) =>
    id === ME || id === UEFI ? { id, title: id, summary: "", View: () => null } : undefined,
}));

const session = () => sessionOn(toolController.getSnapshot(), "panes");

beforeEach(() => {
  activate(undefined);
  for (const pane of PANE_IDS) closePane(pane);
});

describe("showing an item in the UEFI Structure", () => {
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testShowInStructureOpensTheItemsDetailsLarge
  // @upstream-differs the half without a window: the panel takes the wish, chooses the row and opens
  // the large view, which is seen in the shell
  it("opens on the pane it was asked for, not on the active one, with the item's details large", () => {
    openEmptyInPane("a");
    openEmptyInPane("b");
    setActivePane("a");
    activate(ME);
    expect(session().boundPane).toBe("a");
    const record = vi.spyOn(navigationHistory, "record");

    showInStructure("b", 0);

    expect(session().activeIdentifier).toBe(UEFI);
    expect(session().boundPane).toBe("b");
    expect(takeShowItemAt("b")).toMatchObject({ start: 0, focus: true, enlarged: true });
    // One step, and the table's: Back gives the keyboard to a table.
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[0]).toMatchObject({ isToolStep: true });
    record.mockRestore();
  });
});
