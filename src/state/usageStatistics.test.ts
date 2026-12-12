import { describe, expect, it } from "vitest";
import { type AnalyticsSink, analytics } from "@/core/analytics/analytics";
import type { AnalyticsValue } from "@/core/analytics/analyticsEvent";
import {
  edition,
  recordUsage,
  runningRowFrom,
  sendsFrom,
  setSendsUsageStatistics,
  toolRoute,
  usageStatisticsStore,
} from "@/state/usageStatistics";

/**
 * The app's side of the usage statistics: the Settings switch, and where a page may send from.
 * The gate itself is tested in `src/core/analytics`.
 */
class RecordingSink implements AnalyticsSink {
  started = 0;
  stopped = 0;
  captured: [string, Record<string, AnalyticsValue>][] = [];
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
  capture(name: string, properties: Record<string, AnalyticsValue>) {
    this.captured.push([name, properties]);
  }
}

function configured(): RecordingSink {
  const sink = new RecordingSink();
  analytics.configure({ sink, enabled: true, superProperties: { edition: edition() } });
  analytics.now = () => 0;
  return sink;
}

describe("the usage statistics, the app's side", () => {
  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testTheGeneralTabSwitchesStatisticsOnAndOff
  it("the switch turns them off and on, and says so", () => {
    const sink = configured();
    setSendsUsageStatistics(false);
    expect(usageStatisticsStore.getSnapshot()).toBe(false);
    expect(sink.stopped).toBe(1);
    setSendsUsageStatistics(true);
    expect(usageStatisticsStore.getSnapshot()).toBe(true);
    expect(sink.started).toBe(2);
  });

  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testAMenuCommandIsCountedByItsIdentifierOnly
  it("counts a menu command by its identifier only", () => {
    const sink = configured();
    recordUsage({ kind: "commandUsed", command: "menu.file.open", via: "menu" });
    recordUsage({ kind: "commandUsed", command: "m:File:bios.bin", via: "menu" });
    expect(sink.captured).toEqual([["command_used", { command: "menu.file.open", via: "menu" }]]);
  });

  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testNothingIsCountedWhenSwitchedOff
  it("counts nothing while switched off", () => {
    const sink = configured();
    setSendsUsageStatistics(false);
    recordUsage({ kind: "toolOpened", tool: "dev.maxik.tool.fit", via: "menu" });
    expect(sink.captured).toEqual([]);
    setSendsUsageStatistics(true);
  });

  // @web-only where a page may send from
  it("sends from a released build only, never from a development one or this network", () => {
    const released = { dev: false, version: "0.12-1", unpackagedShell: false };
    const hosted = { protocol: "https:", hostname: "maxshevelev.github.io" };
    expect(sendsFrom(hosted, released)).toBe(true);
    expect(sendsFrom({ protocol: "app:", hostname: "byteripper" }, released)).toBe(true);
    expect(sendsFrom({ protocol: "file:", hostname: "" }, released)).toBe(true);
    // The dev server, the development preview and the shell run from the source tree.
    expect(sendsFrom(hosted, { ...released, dev: true })).toBe(false);
    expect(sendsFrom(hosted, { ...released, version: "0.12-1-dev" })).toBe(false);
    expect(
      sendsFrom(
        { protocol: "app:", hostname: "byteripper" },
        { ...released, unpackagedShell: true }
      )
    ).toBe(false);
    for (const hostname of [
      "localhost",
      "LOCALHOST",
      "bench.localhost",
      "127.0.0.1",
      "[::1]",
      "192.168.0.95",
      "10.0.0.7",
      "172.20.1.1",
      "admins-imac",
      "admins-imac.local",
      "[fd00::1]",
    ]) {
      expect(sendsFrom({ protocol: "http:", hostname }, released)).toBe(false);
    }
    expect(sendsFrom({ protocol: "https:", hostname: "172.32.0.1" }, released)).toBe(true);
  });

  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testAToolsRowOfTheToolbarPullDownIsAToolNotACommand
  it("says which way a tool was chosen, the menu unless a runner says otherwise", () => {
    expect(toolRoute()).toBe("menu");
    expect(runningRowFrom("toolbar", () => toolRoute())).toBe("toolbar");
    expect(runningRowFrom("key", () => runningRowFrom("toolbar", () => toolRoute()))).toBe(
      "toolbar"
    );
    expect(toolRoute()).toBe("menu");
  });
});

describe("a toolbar button, in the statistics", () => {
  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testAToolbarButtonCountsAsItsCommandFromTheToolbar
  it("counts as its command from the toolbar, and the Annotations button as the window opened", async () => {
    const { recordToolbarCommand } = await import("@/ui/shell/toolbarState");
    const sink = configured();
    recordToolbarCommand("notes");
    expect(sink.captured).toEqual([
      ["command_used", { command: "menu.window.notes", via: "toolbar" }],
      ["note_action", { action: "window_opened" }],
    ]);
  });

  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testAToolbarActionIsNamedByTheMenuBarsCommand
  it("is named by the menu bar's command, and one no command shares is not counted", async () => {
    const { recordToolbarCommand } = await import("@/ui/shell/toolbarState");
    const sink = configured();
    recordToolbarCommand("back");
    recordToolbarCommand("wordSize");
    recordToolbarCommand("agent");
    recordToolbarCommand("menu");
    expect(sink.captured).toEqual([
      ["command_used", { command: "menu.view.back", via: "toolbar" }],
    ]);
  });
});
