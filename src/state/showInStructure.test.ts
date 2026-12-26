import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetToolArrival,
  navigateBack,
  navigateForward,
  navigationHistory,
  recordJump,
  showNotesLeaving,
} from "@/state/navigationStore";
import { takeShowItemAt } from "@/state/opensTopLevelRows";
import { showInStructure } from "@/state/showInStructure";
import { activate, sessionOn, toolController } from "@/state/toolController";
import {
  closePane,
  foldParts,
  openEmptyInPane,
  PANE_IDS,
  setActivePane,
  syncNotesPanel,
} from "@/state/workspaceStore";

const ME = "dev.maxik.tool.me-analyzer";
const UEFI = "dev.maxik.tool.uefi-structure";
const FIT = "dev.maxik.tool.fit";

vi.mock("@/tools/registry", () => ({
  toolById: (id: string) =>
    id === ME || id === UEFI || id === FIT
      ? { id, title: id, summary: "", View: () => null }
      : undefined,
}));

function startOver() {
  navigationHistory.removeAll();
  forgetToolArrival();
}

const session = () => sessionOn(toolController.getSnapshot(), "panes");

beforeEach(() => {
  activate(undefined);
  for (const pane of PANE_IDS) closePane(pane);
  startOver();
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

  /** From the ME Analyzer on the pane, as Unlock FD's dialog does it. */
  function fromMe() {
    activate(ME);
    showInStructure("a", 0);
    expect(session().activeIdentifier).toBe(UEFI);
  }
  function back() {
    navigateBack();
    return session().activeIdentifier;
  }

  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testBackAfterShowInStructureOpensThePanelItLeft
  it("is undone by Back, which opens the panel it left, and only over that step", () => {
    openEmptyInPane("a");
    setActivePane("a");
    fromMe();
    expect(session().openedByHistory).toBe(false);
    expect(back()).toBe(ME);
    expect(session().boundPane).toBe("a");
    // The row it comes up with leaves the dump where Back put it.
    expect(session().openedByHistory).toBe(true);
    navigateForward();
    expect(session().activeIdentifier).toBe(UEFI);
    expect(back()).toBe(ME);

    // An ordinary jump between two such steps opens nothing.
    startOver();
    fromMe();
    recordJump("a", { top: 0x40 });
    fromMe();
    expect(back()).toBe(ME);
    // The jump: the tool was changed by hand.
    expect(back()).toBe(ME);

    // The same step made twice is one way back.
    startOver();
    fromMe();
    fromMe();
    expect(navigationHistory.backStack).toHaveLength(1);
    expect(back()).toBe(ME);

    // Through the annotations, whose Back comes to the marked place.
    startOver();
    fromMe();
    syncNotesPanel(true);
    showNotesLeaving("a");
    expect(back()).toBe(UEFI);
    syncNotesPanel(false);
    expect(back()).toBe(ME);
  });

  // @web-only the annotations are a panel over the panes, which the reader can fold
  it("is still undone by Back after a note, the annotations folded by hand", () => {
    openEmptyInPane("a");
    setActivePane("a");
    fromMe();
    syncNotesPanel(true);
    showNotesLeaving("a");
    foldParts();
    expect(back()).toBe(ME);
    syncNotesPanel(false);
  });

  it("leaves a tool the reader has closed or changed since as it is", () => {
    openEmptyInPane("a");
    setActivePane("a");
    fromMe();
    activate(undefined);
    expect(back()).toBeUndefined();

    startOver();
    fromMe();
    activate(FIT);
    expect(back()).toBe(FIT);
  });
});
