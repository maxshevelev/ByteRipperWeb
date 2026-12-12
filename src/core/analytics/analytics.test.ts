import { describe, expect, it } from "vitest";
import { Analytics, type AnalyticsSink } from "@/core/analytics/analytics";
import {
  type AnalyticsValue,
  agentClient,
  countBucket,
  eventName,
  eventProperties,
  fileSizeBucket,
  isWellFormed,
} from "@/core/analytics/analyticsEvent";

class RecordingSink implements AnalyticsSink {
  started: Record<string, AnalyticsValue>[] = [];
  stopped = 0;
  captured: [string, Record<string, AnalyticsValue>][] = [];
  start(superProperties: Record<string, AnalyticsValue>) {
    this.started.push(superProperties);
  }
  stop() {
    this.stopped++;
  }
  capture(name: string, properties: Record<string, AnalyticsValue>) {
    this.captured.push([name, properties]);
  }
}

/** A gate over `sink`, on, as one never switched off is. */
function gate(sink: AnalyticsSink | undefined, enabled = true): Analytics {
  const analytics = new Analytics();
  analytics.configure({ sink, enabled, superProperties: {} });
  return analytics;
}

describe("the usage statistics' gate", () => {
  // @web-only a page's gate is set up after the kept switch is read, so what it does as it starts
  // waits for `configured`
  it("drops what is recorded before it is set up, and says when it is", async () => {
    const sink = new RecordingSink();
    const analytics = new Analytics();
    let configured = false;
    void analytics.configured.then(() => {
      configured = true;
    });
    analytics.record({ kind: "toolOpened", tool: "dev.maxik.tool.fit", via: "menu" });
    await Promise.resolve();
    expect(configured).toBe(false);
    analytics.configure({ sink, enabled: true, superProperties: {} });
    await analytics.configured;
    expect(configured).toBe(true);
    analytics.record({ kind: "toolOpened", tool: "dev.maxik.tool.me", via: "menu" });
    expect(sink.captured.map(([, properties]) => properties.tool)).toEqual(["dev.maxik.tool.me"]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testSentUnlessSwitchedOff
  it("sends unless switched off", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    expect(analytics.isEnabled).toBe(true);
    analytics.record({ kind: "toolOpened", tool: "dev.maxik.tool.fit", via: "menu" });
    expect(sink.captured.map(([name]) => name)).toEqual(["tool_opened"]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testSwitchingOffStopsSendingAndForgets
  it("stops sending and forgets when switched off, and starts again when switched on", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    sink.started = [];
    analytics.setEnabled(false);
    expect(sink.stopped).toBe(1);
    analytics.record({ kind: "findUsed", findKind: "smart" });
    expect(sink.captured).toEqual([]);

    analytics.setEnabled(true);
    expect(sink.started.length).toBe(1);
    analytics.record({ kind: "findUsed", findKind: "smart" });
    expect(sink.captured.length).toBe(1);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testSettingTheSameValueAgainDoesNothing
  it("does nothing when set to what it is", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    sink.started = [];
    analytics.setEnabled(true);
    expect(sink.started).toEqual([]);
    expect(sink.stopped).toBe(0);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testConfigureStartsUnlessSwitchedOff
  it("starts when configured, unless switched off", () => {
    const sink = new RecordingSink();
    gate(sink).setSuperProperties({ edition: "web" });
    expect(sink.started).toEqual([{}, { edition: "web" }]);

    const off = new RecordingSink();
    const analytics = gate(off, false);
    analytics.setSuperProperties({ app_language: "de" });
    expect(off.started).toEqual([]);
    // Switched on later, it starts with what it was told meanwhile.
    analytics.setEnabled(true);
    expect(off.started).toEqual([{ app_language: "de" }]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testWithoutASinkNothingHappens
  it("does nothing without a sink", () => {
    const analytics = gate(undefined);
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.record({ kind: "findUsed", findKind: "pattern" });
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testACommandRepeatedQuicklyCountsOnce
  it("counts a command repeated within two seconds once", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    let time = 0;
    analytics.now = () => time;
    analytics.record({ kind: "commandUsed", command: "menu.edit.find-next", via: "key" });
    time += 1000;
    analytics.record({ kind: "commandUsed", command: "menu.edit.find-next", via: "key" });
    time += 1500;
    // Still within two seconds of the last.
    analytics.record({ kind: "commandUsed", command: "menu.edit.find-next", via: "key" });
    analytics.record({ kind: "commandUsed", command: "menu.edit.undo", via: "key" });
    time += 3000;
    analytics.record({ kind: "commandUsed", command: "menu.edit.undo", via: "menu" });
    expect(sink.captured.map(([, properties]) => properties.command)).toEqual([
      "menu.edit.find-next",
      "menu.edit.undo",
      "menu.edit.undo",
    ]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAnythingButAnIdentifierIsDropped
  it("drops anything but an identifier", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    analytics.record({ kind: "commandUsed", command: "Edit ▸ Find", via: "menu" });
    analytics.record({ kind: "commandUsed", command: "dev.maxik.tool.fit", via: "menu" });
    analytics.record({ kind: "toolOpened", tool: "/Users/someone/dump.bin", via: "menu" });
    analytics.record({ kind: "toolOpened", tool: "a".repeat(65), via: "menu" });
    expect(sink.captured).toEqual([]);
  });
});

describe("the usage statistics' events", () => {
  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testTheEventsCarryTheContractsNamesAndValues
  it("carry the contract's names and values", () => {
    expect(
      eventProperties({ kind: "commandUsed", command: "menu.edit.find", via: "menu" })
    ).toEqual({ command: "menu.edit.find", via: "menu" });
    const opened = { kind: "fileOpened", size: "up_to_16mb", comparing: true } as const;
    expect(eventName(opened)).toBe("file_opened");
    expect(eventProperties(opened)).toEqual({ size: "up_to_16mb", comparing: true });
    expect(eventProperties({ kind: "findUsed", findKind: "code" })).toEqual({ kind: "code" });
    expect(eventName({ kind: "commandUsed", command: "menu.edit.find", via: "key" })).toBe(
      "command_used"
    );
    expect(eventName({ kind: "toolOpened", tool: "dev.maxik.tool.fit", via: "menu" })).toBe(
      "tool_opened"
    );
    expect(eventName({ kind: "findUsed", findKind: "smart" })).toBe("find_used");
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testSizeBucketsFollowTheChipSizesInclusively
  it("bucket sizes by the chip sizes, inclusively", () => {
    const mib = 1024 * 1024;
    expect(fileSizeBucket(0)).toBe("up_to_1mb");
    expect(fileSizeBucket(128 * 1024)).toBe("up_to_1mb");
    expect(fileSizeBucket(mib)).toBe("up_to_1mb");
    expect(fileSizeBucket(mib + 1)).toBe("up_to_4mb");
    expect(fileSizeBucket(8 * mib)).toBe("up_to_8mb");
    expect(fileSizeBucket(16 * mib)).toBe("up_to_16mb");
    expect(fileSizeBucket(32 * mib)).toBe("up_to_32mb");
    expect(fileSizeBucket(32 * mib + 1)).toBe("over_32mb");
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testNothingIsRecordedWhileTheAppActsForAnAgent
  it("records nothing while the app acts for an agent", async () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    analytics.withoutRecording(() => {
      analytics.record({ kind: "fileOpened", size: "up_to_1mb", comparing: false });
      analytics.withoutRecording(() => analytics.record({ kind: "findUsed", findKind: "smart" }));
      analytics.record({ kind: "findUsed", findKind: "pattern" });
    });
    expect(sink.captured).toEqual([]);
    // An asynchronous open keeps the gate shut until it settles.
    let settle = () => {};
    const open = analytics.withoutRecording(
      () => new Promise<void>((resolve) => (settle = resolve))
    );
    analytics.record({ kind: "findUsed", findKind: "smart" });
    settle();
    await open;
    analytics.record({ kind: "findUsed", findKind: "code" });
    expect(sink.captured.map(([, properties]) => properties.kind)).toEqual(["code"]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAToolActionCarriesOnlyWhatItWasGiven
  it("a tool action carries only what it was given", () => {
    expect(
      eventProperties({ kind: "toolAction", tool: "dev.maxik.tool.fit", action: "add_microcode" })
    ).toEqual({ tool: "dev.maxik.tool.fit", action: "add_microcode" });
    expect(
      eventProperties({
        kind: "toolAction",
        tool: "dev.maxik.tool.uefi-structure",
        action: "filter",
        option: "empty_padding",
        on: true,
      })
    ).toEqual({
      tool: "dev.maxik.tool.uefi-structure",
      action: "filter",
      option: "empty_padding",
      on: true,
    });
    expect(
      eventProperties({ kind: "toolOpened", tool: "dev.maxik.tool.fit", via: "toolbar" })
    ).toEqual({ tool: "dev.maxik.tool.fit", via: "toolbar" });
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAToolActionWithAnythingButIdentifiersIsDropped
  it("drops a tool action with anything but identifiers", () => {
    const tool = "dev.maxik.tool.uefi-structure";
    expect(
      isWellFormed({ kind: "toolAction", tool, action: "node_search", option: "8C8CE578-8A3D" })
    ).toBe(false);
    expect(isWellFormed({ kind: "toolAction", tool, action: "Search DXE" })).toBe(false);
    expect(isWellFormed({ kind: "toolAction", tool, action: "node_search" })).toBe(true);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAHelpPageCarriesItsIdAndRoute
  it("a help page carries its id and route", () => {
    expect(eventName({ kind: "helpPageViewed", page: "usage-statistics", via: "button" })).toBe(
      "help_page_viewed"
    );
    expect(eventProperties({ kind: "helpPageViewed", page: "term.fpt", via: "search" })).toEqual({
      page: "term.fpt",
      via: "search",
    });
    expect(eventName({ kind: "helpTermViewed", term: "fpt" })).toBe("help_term_viewed");
    expect(eventProperties({ kind: "helpTermViewed", term: "fpt" })).toEqual({ term: "fpt" });
    expect(isWellFormed({ kind: "helpPageViewed", page: "Usage Statistics", via: "menu" })).toBe(
      false
    );
    expect(isWellFormed({ kind: "helpTermViewed", term: "UTFL field" })).toBe(false);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testASearchCarriesWhatItWasTakenAsAndWhereItFound
  it("a search carries what it was taken as and where it found", () => {
    expect(eventProperties({ kind: "findUsed", findKind: "pattern", masked: true })).toEqual({
      kind: "pattern",
      masked: true,
    });
    expect(
      eventProperties({ kind: "findUsed", findKind: "smart", smartAs: "text", encoding: "utf16le" })
    ).toEqual({ kind: "smart", smart_as: "text", encoding: "utf16le" });
    expect(
      eventProperties({ kind: "findUsed", findKind: "smart", smartAs: "hex", encoding: "none" })
        .encoding
    ).toBe("none");
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testStepsAndResultClicksInARunCountOnce
  it("counts steps and result clicks in a run once", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    let time = 1_000_000;
    analytics.now = () => time;
    analytics.record({ kind: "findStep", direction: "next" });
    time += 1000;
    analytics.record({ kind: "findStep", direction: "next" });
    analytics.record({ kind: "findStep", direction: "previous" });
    analytics.record({ kind: "searchResults", action: "row_clicked" });
    analytics.record({ kind: "searchResults", action: "row_clicked" });
    analytics.record({ kind: "searchResults", action: "shown" });
    analytics.record({ kind: "searchResults", action: "shown" });
    time += 3000;
    analytics.record({ kind: "findStep", direction: "next" });
    expect(sink.captured.map(([name]) => name)).toEqual([
      "find_step",
      "find_step",
      "search_results",
      "search_results",
      "search_results",
      "find_step",
    ]);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAgentCallsGoAsOneSummaryPerToolAndClient
  it("sends the agent's calls as one summary per tool and client", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    for (let i = 0; i < 3; i++) analytics.countAgentCall("uefi_find", "claude-code");
    analytics.countAgentCall("read", "codex");
    analytics.countAgentCall("Read Bytes", "codex");
    expect(sink.captured).toEqual([]);
    analytics.sendAgentCalls();
    expect(sink.captured.map(([, properties]) => properties)).toEqual([
      { tool: "read", calls: 1, client: "codex" },
      { tool: "uefi_find", calls: 3, client: "claude-code" },
    ]);
    expect(analytics.hasAgentCalls).toBe(false);
    analytics.sendAgentCalls();
    expect(sink.captured.length).toBe(2);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAgentCallsAreNotKeptWhileSwitchedOff
  it("keeps no agent calls while switched off", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    analytics.countAgentCall("read", "other");
    analytics.setEnabled(false);
    analytics.countAgentCall("read", "other");
    expect(analytics.hasAgentCalls).toBe(false);
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testAClientIsNamedOnlyByItsKind
  it("names a client only by its kind", () => {
    expect(agentClient("claude-code")).toBe("claude-code");
    expect(agentClient("codex-mcp-client")).toBe("codex");
    expect(agentClient("cursor-vscode")).toBe("cursor");
    expect(agentClient("my-own-client")).toBe("other");
    expect(agentClient(undefined)).toBe("other");
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testCountsAreExactUpToTen
  it("counts exactly up to ten", () => {
    expect(countBucket(0)).toBe("0");
    expect(countBucket(10)).toBe("10");
    expect(countBucket(11)).toBe("over_10");
  });

  // @upstream Packages/Analytics/Tests/AnalyticsTests/AnalyticsTests.swift#AnalyticsTests.testTheSettingsStateCarriesTheContractsNames
  it("the settings state carries the contract's names", () => {
    const event = {
      kind: "settingsState",
      state: {
        languageExplicit: true,
        theme: "system",
        appearance: "dark",
        sessionRestore: true,
        agentEnabled: true,
        agentEdits: false,
        agentLaunchesApp: false,
        agentKeptDumps: 4,
        reviewReadiness: true,
        newMarks: true,
        layout: "left_right",
        wordSize: 1,
        warnShiftingEdits: true,
        undoHistoryMiB: 256,
        undoSteps: 0,
        patternsScope: "shared",
        patternsCount: 25,
        notesByPerson: 3,
        notesByAgent: 0,
        projectOpen: false,
      },
    } as const;
    const properties = eventProperties(event);
    expect(eventName(event)).toBe("settings_state");
    expect(Object.keys(properties).length).toBe(20);
    expect(properties.theme).toBe("system");
    expect(properties.patterns_count).toBe("over_10");
    expect(properties.notes_by_person).toBe("3");
    expect(properties.word_size).toBe(1);
  });

  // @web-only a setting the edition has not got is left out, not sent made up
  it("leaves out the settings an edition has not got", () => {
    const properties = eventProperties({
      kind: "settingsState",
      state: {
        languageExplicit: false,
        theme: "light",
        appearance: "light",
        layout: "top_bottom",
        wordSize: 4,
        patternsCount: 2,
        notesByPerson: 0,
        notesByAgent: 0,
      },
    });
    expect(Object.keys(properties).sort()).toEqual([
      "appearance",
      "language_explicit",
      "layout",
      "notes_by_agent",
      "notes_by_person",
      "patterns_count",
      "theme",
      "word_size",
    ]);
  });

  // @web-only the shell's service counts the calls in its own process, and a page takes them
  it("takes a number of calls at once, and none that is not one", () => {
    const sink = new RecordingSink();
    const analytics = gate(sink);
    analytics.countAgentCall("read", "codex", 4);
    analytics.countAgentCall("read", "codex", 2);
    analytics.countAgentCall("read", "codex", 0);
    analytics.countAgentCall("read", "codex", 1.5);
    analytics.sendAgentCalls();
    expect(sink.captured.map(([, properties]) => properties.calls)).toEqual([6]);
  });
});
