import { describe, expect, it } from "vitest";
import {
  appTabToolbarItems,
  identicalBadgeAfter,
  paneLayoutOffer,
  TOOLBAR_DEFAULT_ITEMS,
  type ToolbarContext,
  toolbarItemEnabled,
  toolbarItems,
} from "@/ui/shell/toolbarModel";

/** The toolbar — upstream's `ToolbarItemsTests`, `ToolbarValidationTests` and `ToolsToolbarTests` where they are about the model. */

const context = (overrides: Partial<ToolbarContext> = {}): ToolbarContext => ({
  activeOpen: false,
  comparison: false,
  minimapAllowed: true,
  toolsAllowed: true,
  navigation: { previousDifference: false, nextDifference: false },
  history: { back: false, forward: false },
  ...overrides,
});

describe("the toolbar's items", () => {
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheToolbarIsTwoGroupsSplitByTheFlexibleSpace
  // @upstream ByteRipperTests/MinimapTests.swift#MinimapTests.testToolbarPinsMinimapToggleAtFarRight
  // @upstream-differs upstream's default set has the Annotations item after Segments; the web has
  // no such button, its Annotations pill is in the dock
  it("are two groups split by the flexible space", () => {
    expect(TOOLBAR_DEFAULT_ITEMS).toEqual([
      "tools",
      "space",
      "historyNavigation",
      "space",
      "goTo",
      "find",
      "segments",
      "space",
      "wordSize",
      "flexibleSpace",
      "diffNavigation",
      "space",
      "help",
      "space",
      "paneLayout",
      "space",
      "toggleMinimap",
    ]);
    expect(toolbarItems(false, false)).toEqual([
      "tools",
      "space",
      "historyNavigation",
      "space",
      "goTo",
      "find",
      "segments",
      "space",
      "wordSize",
      "flexibleSpace",
      "space",
      "help",
      "space",
      "paneLayout",
      "space",
      "toggleMinimap",
    ]);
  });

  // The insert-mode toggle is gone from the toolbar (§24.2): the mode is the one
  // readout a pane's status line carries in a box of its own, and a click on it
  // flips the mode of the pane it is drawn in — a second control in the window
  // chrome showing the same state, and changing it for the active pane rather
  // than the clicked one, is one place too many to look.
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheToolbarCarriesNoInsertModeButton
  it("carry no insert-mode button", () => {
    // Neither shown nor offered: the web has no customization sheet, so the
    // allowed list is TOOLBAR_DEFAULT_ITEMS and the assertion is over both.
    const ids: readonly string[] = [...TOOLBAR_DEFAULT_ITEMS, ...toolbarItems(true, false)];
    expect(ids).not.toContain("insertMode");
  });

  /**
   * The book is there whatever the workspace holds, which is why the item has
   * nothing to validate and nothing to hide behind.
   */
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheHelpPullDownCarriesTheHelpMenu
  it("carry the help in both modes, beside the pane arrangement", () => {
    for (const items of [toolbarItems(false, false), toolbarItems(true, false)]) {
      expect(items).toContain("help");
      expect(items[items.indexOf("help") + 2]).toBe("paneLayout");
    }
  });

  // @upstream ByteRipperTests/ToolsToolbarTests.swift#ToolsToolbarTests.testToolsIsTheLeftmostItem
  it("start with Tools, and a space after it", () => {
    expect(toolbarItems(false, false).slice(0, 2)).toEqual(["tools", "space"]);
  });

  // @upstream ByteRipperTests/ToolbarValidationTests.swift#ToolbarValidationTests.testTheDifferenceBlockIsOnlyInTheToolbarInComparisonMode
  // @upstream ByteRipperTests/ToolbarValidationTests.swift#ToolbarValidationTests.testDifferentFilesKeepTheArrowsNotTheBadge
  it("carry the difference block only in a comparison, in the plaque's slot", () => {
    expect(toolbarItems(false, false)).not.toContain("diffNavigation");
    expect(toolbarItems(true, false)).toEqual(TOOLBAR_DEFAULT_ITEMS);
    expect(toolbarItems(true, false)).not.toContain("filesIdentical");
  });

  // @upstream ByteRipperTests/ToolbarValidationTests.swift#ToolbarValidationTests.testIdenticalFilesShowTheBadgeInsteadOfTheArrows
  it("put the badge in the block's place for identical files", () => {
    const items = toolbarItems(true, true);
    expect(items).not.toContain("diffNavigation");
    expect(items.indexOf("filesIdentical")).toBe(TOOLBAR_DEFAULT_ITEMS.indexOf("diffNavigation"));
  });
});

describe("Back and Forward in the toolbar", () => {
  // @upstream ByteRipperTests/NavigationHistoryTests.swift#NavigationHistoryFlowTests.testTheMenuItemsAndTheToolbarFollowTheHistory
  it("sit between the Tools pull-down and Go To, set apart by spaces", () => {
    const items = toolbarItems(false, false);
    expect(items.slice(0, 5)).toEqual(["tools", "space", "historyNavigation", "space", "goTo"]);
  });

  it("follow whether there is anywhere to go", () => {
    expect(toolbarItemEnabled("navigateBack", context())).toBe(false);
    expect(toolbarItemEnabled("navigateForward", context())).toBe(false);
    const there = context({ history: { back: true, forward: false } });
    expect(toolbarItemEnabled("navigateBack", there)).toBe(true);
    expect(toolbarItemEnabled("navigateForward", there)).toBe(false);
  });
});

describe("the difference plaque", () => {
  // The last determined answer holds while a rebuild runs.
  // @upstream ByteRipperTests/ToolbarValidationTests.swift#ToolbarValidationTests.testRebuildInFlightKeepsTheLastDeterminedPlaque
  it("keeps its last determined state while a comparison is running", () => {
    let identical = identicalBadgeAfter(false, { status: "ready", differingBytes: 0 });
    expect(identical).toBe(true);

    identical = identicalBadgeAfter(identical, { status: "scanning", differingBytes: 0 });
    expect(identical).toBe(true);

    identical = identicalBadgeAfter(identical, { status: "ready", differingBytes: 12 });
    expect(identical).toBe(false);
  });
});

describe("what each item can do", () => {
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheDocumentCommandsFollowTheActivePane
  // @upstream ByteRipperTests/ToolsToolbarTests.swift#ToolsToolbarTests.testTheItemIsDisabledWithNoFileOpen
  it("gives the document commands and Tools a dump to act on", () => {
    for (const id of ["goTo", "find", "segments", "tools"] as const) {
      expect(toolbarItemEnabled(id, context())).toBe(false);
      expect(toolbarItemEnabled(id, context({ activeOpen: true }))).toBe(true);
    }
  });

  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheWordSizeButtonIsAlwaysEnabled
  it("leaves the word size live on an empty window", () => {
    expect(toolbarItemEnabled("wordSize", context())).toBe(true);
  });

  // With no file open there is no map to draw: the toggle is grey until one is.
  // @upstream ByteRipperTests/MinimapTests.swift#MinimapTests.testViewMenuCarriesTheMinimapToggle
  it("greys the minimap toggle out with no file open", () => {
    expect(toolbarItemEnabled("toggleMinimap", context())).toBe(false);
    expect(toolbarItemEnabled("toggleMinimap", context({ activeOpen: true }))).toBe(true);
  });

  // A code screen has no map: the toggle is grey over one.
  // @upstream ByteRipperTests/FragmentMinimapTests.swift#FragmentMinimapTests.testTheToggleShowsTheStateOfTheMapInFront
  it("greys the minimap toggle out over a code screen", () => {
    expect(
      toolbarItemEnabled("toggleMinimap", context({ activeOpen: true, minimapAllowed: false }))
    ).toBe(false);
  });

  // @upstream ByteRipperTests/ToolbarValidationTests.swift#ToolbarValidationTests.testTheArrowsFollowTheCaretsPositionInTheComparison
  it("lights each arrow only where it has somewhere to go", () => {
    const ahead = context({
      comparison: true,
      navigation: { previousDifference: false, nextDifference: true },
    });
    expect(toolbarItemEnabled("nextDifference", ahead)).toBe(true);
    expect(toolbarItemEnabled("previousDifference", ahead)).toBe(false);
  });

  // The icon and the tooltip name the arrangement the click produces, and there
  // is nothing to arrange with one pane.
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testThePaneLayoutIconNamesTheArrangementItWillProduce
  it("offers the other arrangement, and only with two panes", () => {
    expect(toolbarItemEnabled("paneLayout", context({ activeOpen: true }))).toBe(false);
    expect(toolbarItemEnabled("paneLayout", context({ comparison: true }))).toBe(true);
    expect(paneLayoutOffer("sideBySide")).toEqual({
      next: "stacked",
      label: "Stack Panes",
      toolTip: "Stack the panes",
    });
    expect(paneLayoutOffer("stacked")).toEqual({
      next: "sideBySide",
      label: "Side-by-Side Panes",
      toolTip: "Place the panes side by side",
    });
  });
});

describe("the Agent button", () => {
  // Between the help book and the pane arrangement, while the agent service is switched on.
  // @upstream ByteRipperTests/ToolbarItemsTests.swift#ToolbarItemsTests.testTheAgentButtonFollowsTheServiceSwitch
  it("is there only while the service is on, after the help", () => {
    expect(toolbarItems(false, false)).not.toContain("agentWindow");
    const items = toolbarItems(false, false, true);
    const at = items.indexOf("agentWindow");
    expect(items.slice(at - 2, at + 3)).toEqual([
      "help",
      "space",
      "agentWindow",
      "space",
      "paneLayout",
    ]);
  });
});

describe("the analysis server's cloud", () => {
  // Right after the help book while a server is chosen, before the Agent button when that is
  // there too — on a dump's tab and on a tab of the app's own alike — and gone with the server.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudStandsBetweenHelpAndTheAgentButton
  // @upstream-differs the items worked out for each state, where upstream inserts the item into a
  // toolbar on screen; that every item fits the window's opening width is not measured here
  it("stands between the help book and the Agent button", () => {
    const right = (ids: readonly string[]): string[] => ids.slice(ids.indexOf("help"));
    const appTab = (agent: boolean, server: boolean): string[] =>
      right(appTabToolbarItems(agent, true, server).map((one) => one.id));

    expect(appTab(true, false).slice(0, 3)).toEqual(["help", "space", "agentWindow"]);
    expect(appTab(true, true).slice(0, 5)).toEqual([
      "help",
      "space",
      "analysisServer",
      "space",
      "agentWindow",
    ]);
    expect(appTab(false, true).slice(0, 3)).toEqual(["help", "space", "analysisServer"]);
    expect(appTab(false, true)).not.toContain("agentWindow");
    expect(
      appTabToolbarItems(false, false, true).find((one) => one.id === "analysisServer")?.enabled
    ).toBe(true);

    // Over its dock the same bar acts on the panel in front, and Tools not on a code screen.
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.validateToolbarItem
    const acting = (pane: ToolbarContext) =>
      appTabToolbarItems(false, true, true, pane)
        .filter((one) => one.enabled && one.id !== "space" && one.id !== "flexibleSpace")
        .map((one) => one.id);
    const always = ["historyNavigation", "notes", "help", "analysisServer"];
    expect(acting(context())).toEqual(always);
    expect(acting(context({ activeOpen: true }))).toEqual([
      "tools",
      "historyNavigation",
      "goTo",
      "find",
      "segments",
      ...always.slice(1),
    ]);
    expect(acting(context({ activeOpen: true, toolsAllowed: false }))).not.toContain("tools");

    expect(toolbarItems(false, false)).not.toContain("analysisServer");
    const main = toolbarItems(false, false, false, false, true);
    expect(right(main).slice(0, 5)).toEqual([
      "help",
      "space",
      "analysisServer",
      "space",
      "paneLayout",
    ]);
    expect(right(toolbarItems(false, false, true, false, true)).slice(0, 7)).toEqual([
      "help",
      "space",
      "analysisServer",
      "space",
      "agentWindow",
      "space",
      "paneLayout",
    ]);
  });
});
