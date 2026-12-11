/**
 * What the help reports to the usage statistics (`Design/ANALYTICS.md`): the pages the user opens
 * and how, and nothing the help shows by itself.
 *
 * @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnalyticsSink, analytics } from "@/core/analytics/analytics";
import type { AnalyticsValue } from "@/core/analytics/analyticsEvent";
import { TOPIC, termId, termLink, topicLink } from "@/core/help/helpIds";
import {
  installDesktopOwnWindowsForTesting,
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import {
  closeHelp,
  countHelpTermShown,
  goToHelp,
  helpBack,
  helpForward,
  helpStatisticsId,
  showHelp,
  startHelpWindow,
} from "@/state/helpStore";
import { workspaceStore } from "@/state/workspaceStore";

let captured: [string, Record<string, AnalyticsValue>][] = [];
const sink: AnalyticsSink = {
  start: () => undefined,
  stop: () => undefined,
  capture: (name, properties) => {
    captured.push([name, properties]);
  },
};
const pages = () => captured.filter(([name]) => name === "help_page_viewed").map(([, p]) => p);

beforeEach(() => {
  captured = [];
  analytics.configure({ sink, enabled: true, superProperties: {} });
});

afterEach(() => {
  closeHelp();
  analytics.configure({ sink: undefined, enabled: true, superProperties: {} });
  installDesktopOwnWindowsForTesting();
  installDesktopWorkspaceForTesting();
  resetWindowLaunchForTesting();
  workspaceStore.update((state) => ({ ...state, dock: EMPTY_DOCK, helpPanel: undefined }));
});

describe("the help's statistics", () => {
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests.testAQuestionMarkCountsItsPageAsReachedByAButton
  it("count a ? button's page as reached by a button", () => {
    showHelp(topicLink(TOPIC.colors), "button");
    expect(pages()).toEqual([{ page: "colors", via: "button" }]);
  });

  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests.testTheOverviewTheWindowOpensOnIsNotCounted
  it("do not count the page the help opens on by itself", () => {
    // The page an address names as the page loads, or where the reader left off.
    showHelp();
    showHelp(topicLink(TOPIC.colors));
    expect(captured).toEqual([]);
  });

  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests.testATermPageAndBackAreCountedWithTheirRoutes
  it("count a term's page and Back with their routes", () => {
    showHelp();
    goToHelp(termLink(termId("fpt")), "link");
    helpBack();
    helpForward();
    expect(pages()).toEqual([
      { page: "term.fpt", via: "link" },
      { page: "overview", via: "history" },
      { page: "term.fpt", via: "history" },
    ]);
  });

  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests.testARowChosenInTheContentsOrTheSearchSaysWhich
  it("say whether a row was chosen in the contents or the search", () => {
    goToHelp(topicLink(TOPIC.colors), "contents");
    goToHelp(topicLink(TOPIC.recipeChecksums), "search");
    expect(pages()).toEqual([
      { page: "colors", via: "contents" },
      { page: "recipe-checksums", via: "search" },
    ]);
  });

  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpStatisticsTests.swift#HelpStatisticsTests.testATermPopoverCountsItsTerm
  it("count a term popover's term", () => {
    countHelpTermShown(termId("fpt"));
    expect(captured).toEqual([["help_term_viewed", { term: "fpt" }]]);
  });

  it("name a topic by its id and a term as term.<id>", () => {
    expect(helpStatisticsId(topicLink(TOPIC.usageStatistics))).toBe("usage-statistics");
    expect(helpStatisticsId(termLink(termId("fpt")))).toBe("term.fpt");
  });

  /** In the desktop shell the page is shown, and counted, in the help's own window. */
  it("count in the shell's help window, with the route the asking window gave", () => {
    const asked: unknown[] = [];
    installDesktopOwnWindowsForTesting({
      open: (kind, message) => asked.push([kind, message]),
      onShow: () => () => undefined,
      close: () => undefined,
    });
    showHelp(topicLink(TOPIC.colors), "menu");
    expect(asked).toEqual([["help", { link: topicLink(TOPIC.colors), via: "menu" }]]);
    expect(captured).toEqual([]);

    let shown: ((message: unknown) => void) | undefined;
    installDesktopOwnWindowsForTesting({
      open: () => undefined,
      onShow: (callback) => {
        shown = callback;
        return () => undefined;
      },
      close: () => undefined,
    });
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false, own: "help" }),
      hold: () => undefined,
    });
    const stop = startHelpWindow({ link: topicLink(TOPIC.colors), via: "menu" });
    shown?.({ link: topicLink(TOPIC.settings), via: "button" });
    // A window restored at launch is handed no route, and a route that is none is dropped.
    shown?.({ link: topicLink(TOPIC.bookmarks) });
    shown?.({ link: topicLink(TOPIC.saving), via: "elsewhere" });
    expect(pages()).toEqual([
      { page: "colors", via: "menu" },
      { page: "settings", via: "button" },
    ]);
    stop();
  });
});
