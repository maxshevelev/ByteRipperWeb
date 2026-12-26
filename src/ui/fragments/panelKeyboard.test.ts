import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * While a panel is up, what it covers does not have the keyboard, and a panel folded with nothing
 * behind it to take the keyboard still loses it.
 *
 * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests
 */

/** Enough of an element for the shell's row of children: its class, its sibling, inertness. */
class FakeElement {
  inert = false;
  previousElementSibling: FakeElement | null = null;
  blurred = false;
  /** The part of it the dock lies over, when that is not the whole. */
  dockArea: FakeElement | null = null;
  readonly classList: { contains: (name: string) => boolean };
  private readonly inPanel: boolean;
  constructor(name: string, inPanel = false) {
    this.classList = { contains: (one: string) => one === name };
    this.inPanel = inPanel;
  }
  closest(selector: string): FakeElement | null {
    return selector === ".fragment-panel-host" && this.inPanel ? this : null;
  }
  querySelector(selector: string): FakeElement | null {
    return selector === "[data-dock-over]" ? this.dockArea : null;
  }
  blur(): void {
    this.blurred = true;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// Imported once, before any test: the view is a large module, and its first import under a full
// run's load outlasts a test's time. What it asks of an element it asks when called.
const view = await import("@/ui/fragments/FragmentPanelView");

async function load() {
  vi.stubGlobal("HTMLElement", FakeElement);
  return view;
}

/** The shell's children in order, the host last; their siblings linked as the page links them. */
function shell(...names: string[]): FakeElement[] {
  const row = names.map((name) => new FakeElement(name));
  row.forEach((element, at) => {
    element.previousElementSibling = row[at - 1] ?? null;
  });
  return row;
}

describe("what a raised panel covers", () => {
  // @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testACoveredViewHandsTheKeyboardBackToThePanel
  it("is everything in the shell before the panel but the toolbar", async () => {
    const { coveredBy } = await load();
    const [, findBar, tool, workspace, minimap, host] = shell(
      "toolbar",
      "find-bar",
      "tool-panel",
      "app-workspace",
      "minimap",
      "fragment-panel-host"
    );

    const covered = coveredBy(host as unknown as HTMLElement);

    expect(covered).toEqual([minimap, workspace, tool, findBar]);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loadView
  it("is the tree and the card in the Analysis Server's tab, its state line left alone", async () => {
    const { coveredBy } = await load();
    const [, workspace, host] = shell("toolbar", "app-workspace", "fragment-panel-host");
    const area = new FakeElement("analysis-server-body");
    if (workspace !== undefined) workspace.dockArea = area;

    expect(coveredBy(host as unknown as HTMLElement)).toEqual([area]);
  });

  // What another hand made inert is not this panel's to give back.
  it("leaves out what is already inert", async () => {
    const { coveredBy } = await load();
    const [, findBar, workspace, host] = shell(
      "toolbar",
      "find-bar",
      "app-workspace",
      "fragment-panel-host"
    );
    if (findBar !== undefined) findBar.inert = true;

    expect(coveredBy(host as unknown as HTMLElement)).toEqual([workspace]);
  });
});

describe("a panel folded with nothing to take the keyboard", () => {
  // @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testWithNoCatalogueShownAFoldedPanelStillLosesTheKeyboard
  it("still loses it", async () => {
    const { releaseKeyboardFromPanels } = await load();
    const inPanel = new FakeElement("hex-scroller", true);
    vi.stubGlobal("document", { activeElement: inPanel });

    releaseKeyboardFromPanels();

    expect(inPanel.blurred).toBe(true);
  });

  it("leaves the keyboard alone where it is not in a panel", async () => {
    const { releaseKeyboardFromPanels } = await load();
    const outside = new FakeElement("hex-scroller", false);
    vi.stubGlobal("document", { activeElement: outside });

    releaseKeyboardFromPanels();

    expect(outside.blurred).toBe(false);
  });
});
