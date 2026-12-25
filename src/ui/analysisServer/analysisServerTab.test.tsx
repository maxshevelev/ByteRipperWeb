import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installDesktopOwnWindowsForTesting,
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { confirmStore } from "@/state/confirmStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PartId } from "@/state/paneId";
import { startShellTab } from "@/state/workspace/shellWorkspace";
import { closePart, openPart, paneState, workspaceStore } from "@/state/workspaceStore";
import {
  recordServerPanels,
  resetAnalysisServerForTesting,
} from "@/ui/analysisServer/analysisServerController";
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
  unsaved(): Promise<number>;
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
    for (const ofADump of ["empty-state", "hex-pane", "minimap"]) {
      expect(html).not.toContain(ofADump);
    }
    expect(renderToStaticMarkup(<AppShell />)).toContain("empty-state");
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
      expect(await answers.unsaved()).toBe(1);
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
      expect(await answers.unsaved()).toBe(0);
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

describe("the tab's panels in the session", () => {
  const codePanels = [
    {
      module: "ab".repeat(32),
      code: { manifest: "{}", showsC: true },
      bookmarks: [{ row: 16, name: "entry" }],
      isRaised: true,
    },
  ];
  const said: unknown[] = [];
  let stops: (() => void)[] = [];
  const install = (show?: unknown) => {
    resetWindowLaunchForTesting();
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false, own: "analysisServer", tab: true, show }) as never,
      hold: () => {},
    });
    installDesktopOwnWindowsForTesting({
      open: () => {},
      onShow: () => () => {},
      close: () => {},
      setState: async (state) => {
        said.push(state);
      },
    });
  };
  const start = () => stops.push(ANALYSIS_SERVER_TAB.start?.() ?? (() => {}));
  beforeEach(() => {
    vi.useFakeTimers();
    said.length = 0;
    resetAnalysisServerForTesting();
  });
  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    resetAnalysisServerForTesting();
    vi.useRealTimers();
  });

  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreAppTabs
  it("are the launch's, kept while the server is away, and told only as they change", async () => {
    install({ codePanels });
    // React runs an effect twice in development: the panels come back once.
    start();
    stops.pop()?.();
    start();
    await vi.advanceTimersByTimeAsync(10_000);
    // Without a server none is at hand: the record is as it was, and nothing is said over it.
    expect(said).toEqual([]);
    await recordServerPanels();
    expect(said).toEqual([]);
    openPart(new Uint8Array(16), "module");
    await vi.advanceTimersByTimeAsync(2000);
    // Another panel is up: the one that waits comes as a pill.
    expect(said).toEqual([{ codePanels: [{ ...codePanels[0], isRaised: false }] }]);
    stops.pop()?.();
    start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(said, "started again, it knows what it told").toHaveLength(1);
  });

  it("are not told before the session's are back, or once the tab has stopped", async () => {
    install({ codePanels });
    await recordServerPanels();
    expect(said).toEqual([]);
    start();
    for (const stop of stops) stop();
    stops = [];
    openPart(new Uint8Array(16), "module");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(said).toEqual([]);
  });

  it("are none for a tab the person opened, and are said as a quit is answered", async () => {
    install();
    start();
    await vi.advanceTimersByTimeAsync(4000);
    expect(said).toEqual([]);
    vi.useRealTimers();
    page.window = globalThis;
    let recorded = 0;
    const stop = startShellTab(async () => {
      recorded += 1;
      throw new Error("the shell is going");
    });
    const answers = page.__byteripperShell as Answers;
    expect(await answers.quit()).toEqual({ asks: false });
    expect(recorded).toBe(1);
    stop();
    expect(ANALYSIS_SERVER_TAB.record).toBe(recordServerPanels);
  });
});
