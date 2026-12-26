import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogPanelState } from "@/core/workspace/workspace";

const launch: { show?: { codePanels?: readonly CatalogPanelState[] } } = {};
const told: Promise<void>[] = [];

vi.mock("@/platform/desktop/desktopWindows", async (actual) => ({
  ...(await actual<typeof import("@/platform/desktop/desktopWindows")>()),
  windowLaunch: () => launch,
  desktopOwnWindows: () => undefined,
}));
vi.mock("@/state/agent/agentWindows", async (actual) => ({
  ...(await actual<typeof import("@/state/agent/agentWindows")>()),
  restoringHere: (done: Promise<void>) => told.push(done),
}));

const { analysisServerController, resetAnalysisServerForTesting, startAnalysisServerWindow } =
  await import("@/ui/analysisServer/analysisServerController");

const panel: CatalogPanelState = {
  module: "ab".repeat(32),
  code: { manifest: "{}", showsC: true },
  bookmarks: [],
  isRaised: true,
};

// The Analysis Server's tab brings its Code panels back at a launch (11g): an agent's call waits
// for them as for a dump's tab's restore (`Runner.restoring`), their first reading through.
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreAppTabs
describe("the analysis server's tab bringing its panels back", () => {
  afterEach(() => {
    resetAnalysisServerForTesting();
    told.length = 0;
    delete launch.show;
  });

  it("tells the agent's window it is restoring until the panels' first reading is through", () => {
    launch.show = { codePanels: [panel] };
    const stop = startAnalysisServerWindow();
    try {
      const { session } = analysisServerController();
      expect(session.panelsReading).toBeDefined();
      expect(told).toHaveLength(1);
      expect(told[0]).toBe(session.panelsReading);
    } finally {
      stop();
    }
  });

  it("holds nothing when there is nothing to bring back", async () => {
    const stop = startAnalysisServerWindow();
    try {
      expect(told).toHaveLength(1);
      await expect(told[0]).resolves.toBeUndefined();
    } finally {
      stop();
    }
  });
});
