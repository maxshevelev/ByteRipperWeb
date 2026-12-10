import { afterEach, describe, expect, it } from "vitest";
import { type AnalyticsSink, analytics } from "@/core/analytics/analytics";
import type { AnalyticsValue } from "@/core/analytics/analyticsEvent";
import { toolRoute } from "@/state/usageStatistics";
import type { MenuEntry } from "@/ui/shell/menuModel";
import { encodeMenu } from "@/ui/shell/toolbarState";

class RecordingSink implements AnalyticsSink {
  captured: [string, Record<string, AnalyticsValue>][] = [];
  start() {}
  stop() {}
  capture(name: string, properties: Record<string, AnalyticsValue>) {
    this.captured.push([name, properties]);
  }
}

describe("the toolbar's pull-downs, counted", () => {
  afterEach(() => analytics.configure({ sink: undefined, enabled: true, superProperties: {} }));

  // @upstream ByteRipperTests/UsageStatisticsTests.swift#UsageStatisticsTests.testAToolsRowOfTheToolbarPullDownIsAToolNotACommand
  it("runs a Tools row as a tool chosen from the toolbar, not as a command", () => {
    const sink = new RecordingSink();
    analytics.configure({ sink, enabled: true, superProperties: {} });
    let route: string | undefined;
    const entries: MenuEntry[] = [
      {
        label: "FIT",
        command: "menu.tools.dev.maxik.tool.fit",
        onSelect: () => (route = toolRoute()),
      },
    ];
    const actions = new Map<string, () => void>();
    encodeMenu("tools", entries, actions);
    actions.get("tools:0")?.();
    expect(route).toBe("toolbar");
    expect(sink.captured).toEqual([]);

    // Any other pull-down's row is a command of the menu.
    encodeMenu("help", [{ label: "Help", command: "menu.help.book", onSelect: () => {} }], actions);
    actions.get("help:0")?.();
    expect(sink.captured).toEqual([["command_used", { command: "menu.help.book", via: "menu" }]]);
  });
});
