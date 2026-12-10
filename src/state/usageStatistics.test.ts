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
  it("sends from a served page, never from the dev server or this machine", () => {
    expect(sendsFrom({ protocol: "https:", hostname: "maxshevelev.github.io" }, false)).toBe(true);
    expect(sendsFrom({ protocol: "app:", hostname: "byteripper" }, false)).toBe(true);
    expect(sendsFrom({ protocol: "file:", hostname: "" }, false)).toBe(true);
    expect(sendsFrom({ protocol: "https:", hostname: "maxshevelev.github.io" }, true)).toBe(false);
    for (const hostname of ["localhost", "LOCALHOST", "bench.localhost", "127.0.0.1", "[::1]"]) {
      expect(sendsFrom({ protocol: "http:", hostname }, false)).toBe(false);
    }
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
