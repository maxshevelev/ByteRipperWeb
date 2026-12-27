import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateTool } from "@/ui/shell/activateTool";

const at = vi.hoisted(() => ({ pane: undefined as string | undefined, given: [] as string[] }));

vi.mock("@/state/toolController", () => ({
  toolController: { getSnapshot: () => undefined },
  sessionOn: () => ({ boundPane: at.pane }),
  activate: (identifier: string | undefined) => {
    at.pane = identifier === undefined ? undefined : "a";
  },
}));
vi.mock("@/state/workspaceStore", () => ({ frontSurface: () => "panes" }));
vi.mock("@/state/usageStatistics", () => ({ recordUsage: () => {}, toolRoute: () => "menu" }));
vi.mock("@/state/toolNavigation", () => ({
  focusToolChoice: (pane: string) => at.given.push(`panel ${pane}`) > 0,
}));

describe("a tool panel picked", () => {
  class Element {
    focus() {
      at.given.push("dump");
    }
  }

  beforeEach(() => {
    at.pane = undefined;
    at.given = [];
    vi.stubGlobal("HTMLElement", Element);
    const body = {};
    vi.stubGlobal("document", { body, activeElement: body, querySelector: () => new Element() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Picking a panel from Tools, the toolbar or its shortcut gives it the keyboard, so the arrow
  // keys walk its rows at once; None gives it back to the dump.
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testThePickedPanelTakesTheKeyboardAndNoneGivesItBack
  // @upstream-differs which of the two is given the keyboard, with no window to give it in
  it("takes the keyboard, and None gives it back to the dump", () => {
    activateTool("uefi-structure");
    expect(at.given).toEqual(["panel a"]);
    activateTool(undefined);
    expect(at.given).toEqual(["panel a", "dump"]);
  });
});
