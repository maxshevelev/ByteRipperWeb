import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installDesktopOwnWindowsForTesting,
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { marksFor } from "@/state/bookmarksStore";
import { confirmStore } from "@/state/confirmStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PartId } from "@/state/paneId";
import { startShellTab } from "@/state/workspace/shellWorkspace";
import { closePart, openPart, paneState, workspaceStore } from "@/state/workspaceStore";
import {
  ANALYSIS_SERVER_TAB,
  takeKeyboardToCatalogue,
} from "@/ui/analysisServer/analysisServerTab";
import { AppShell } from "@/ui/shell/AppShell";

// It reads its tints from the page's style, which a drawing to a string has none of.
vi.mock("@/ui/dialogs/SegmentsDialog", () => ({ SegmentsDialog: () => null }));

/** What the shell calls on the page (`desktop/windows.cjs`). */
interface Answers {
  quit(): Promise<{ asks: boolean }>;
  unsaved(): number;
  confirmClose(keeping: boolean): Promise<boolean>;
  isThere(): boolean;
}

const page = globalThis as { window?: unknown; __byteripperShell?: Answers };
const asked = () => confirmStore.getSnapshot().asked;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let hadWindow: unknown;
beforeEach(() => {
  hadWindow = page.window;
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({
    launch: () => ({ adopt: false, own: "analysisServer", tab: true }),
    hold: () => {},
  });
});

afterEach(() => {
  page.window = hadWindow;
  installDesktopWorkspaceForTesting();
  installDesktopOwnWindowsForTesting();
  resetWindowLaunchForTesting();
  for (const one of asked()) one.answer(false);
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({ ...state, parts: {}, dock: EMPTY_DOCK }));
});

describe("the Analysis Server tab as a tab with a dock", () => {
  it("has the catalogue where the panes stand, and nothing of a dump's tab", () => {
    installDesktopOwnWindowsForTesting({ open: () => {}, onShow: () => () => {}, close: () => {} });
    const html = renderToStaticMarkup(<AppShell tab={ANALYSIS_SERVER_TAB} />);
    expect(html).toContain('class="analysis-server"');
    for (const ofADump of ["empty-state", "hex-pane", "minimap", 'class="toolbar"']) {
      expect(html).not.toContain(ofADump);
    }
    expect(renderToStaticMarkup(<AppShell />)).toContain("empty-state");
  });

  // @upstream-differs a panel's marks of its own come with the panels (11e); the tab has none
  it("has no marks for a panel that is a part of nothing", () => {
    const part = openPart(new Uint8Array(16), "module");
    expect(marksFor(part)).toBeUndefined();
    installDesktopWorkspaceForTesting();
    resetWindowLaunchForTesting();
    expect(marksFor(part)).toBeDefined();
  });

  describe("asked whether it may go", () => {
    let stop: () => void;
    let answers: Answers;
    let part: PartId;
    beforeEach(() => {
      page.window = globalThis;
      stop = startShellTab();
      answers = page.__byteripperShell as Answers;
      part = openPart(new Uint8Array(16), "module");
    });
    afterEach(() => stop());

    /**
     * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testAnEditedPanelIsAskedAboutBeforeTheTabCloses
     */
    it("asks about an edited panel, and Cancel keeps the tab", async () => {
      await paneState(part)?.document.overwrite(0, Uint8Array.from([9]));
      expect(answers.unsaved()).toBe(1);
      expect(await answers.quit()).toEqual({ asks: true });
      const closing = answers.confirmClose(false);
      await settled();
      expect(answers.isThere()).toBe(true);
      expect(asked()).toHaveLength(1);
      asked()[0]?.answer(false);
      expect(await closing).toBe(false);
      expect(paneState(part)).toBeDefined();
      const again = answers.confirmClose(true);
      await settled();
      asked()[0]?.answer(true);
      expect(await again).toBe(true);
    });

    /**
     * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testACleanPanelIsNotAskedAbout
     */
    it("asks nothing about a clean one", async () => {
      expect(answers.unsaved()).toBe(0);
      expect(await answers.quit()).toEqual({ asks: false });
      expect(await answers.confirmClose(false)).toBe(true);
      expect(asked()).toHaveLength(0);
    });

    it("answers nothing once it has stopped", () => {
      stop();
      expect(page.__byteripperShell).toBeUndefined();
    });
  });

  it("gives the keyboard back to the tree, where one shows", () => {
    const looked: string[] = [];
    let focused = 0;
    const real = globalThis.document;
    (globalThis as { document?: unknown }).document = {
      querySelector: (selector: string) => {
        looked.push(selector);
        return { focus: () => focused++ };
      },
    };
    try {
      takeKeyboardToCatalogue();
    } finally {
      (globalThis as { document?: unknown }).document = real;
    }
    expect(focused).toBe(1);
    expect(looked[0]).toContain(":not([data-hidden])");
  });
});
