import { describe, expect, it } from "vitest";
import { AnalysisProfile } from "@/core/codeAnalysis/analysisProfile";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { CodeExplanation } from "@/core/codeAnalysis/codeExplanation";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { ModuleRecords, moduleRecord, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { encodeUtf8 } from "@/core/text/utf";
import {
  emptyListText,
  navigatorTabs,
  oneLine,
  POST_COLUMNS,
  postCodeCell,
  postCodeText,
  postColumnTitle,
  STRING_COLUMNS,
  statusCodeText,
  stringColumnTitle,
  stringText,
} from "@/ui/code/codeNavigatorLists";
import { CodePaneController } from "@/ui/code/codePaneController";
import { CodeRecordSection } from "@/ui/code/codeRecordSection";
import { CodeRecordSectionState } from "@/ui/code/codeRecordSectionState";

/**
 * The navigator's Strings, POST and Status lists: the switch over them, what a row says, and
 * where a row chosen goes.
 */

const manifest = (kind = "TE"): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

const ARTIFACT = {
  script_version: 2,
  ghidra: "12.1.2",
  program: { image_base: "0x0" },
  strings: [{ address: "0x220", type: "string", value: "ABC" }],
  post_codes: [{ address: "0x221", function: "0x220", port: "0x80", text: "OUT 0x80, AL" }],
  status_code_calls: [
    {
      address: "0x222",
      function: "0x220",
      text: "call [ebx+0x10]",
      context: ["ReportStatusCode"],
    },
  ],
  functions: [
    {
      entry: "0x220",
      name: "FUN_00000220",
      callers: ["0x355"],
      callees: ["0x355"],
      instructions: [
        { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
        { address: "0x221", bytes: "57", mnemonic: "PUSH", text: "PUSH EDI" },
      ],
    },
    {
      entry: "0x355",
      name: "entry",
      c: "return 0;",
      instructions: [
        {
          address: "0x355",
          bytes: "8B 54 24 08",
          mnemonic: "MOV",
          text: "MOV EDX,dword ptr [ESP + 0x8]",
        },
      ],
    },
  ],
};

const pane = (json: unknown, ranges: ModuleRange[] = [], kind = "TE") =>
  new CodePaneController(
    manifest(kind),
    CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(json)), teModule()),
    { selectRange: (range) => ranges.push(range) }
  );

const half = (range: ModuleRange | undefined) =>
  range === undefined ? undefined : [range.start, range.end];

/** What the row says, as the one line upstream's `navigatorRowText` reads. */
const rowText = (view: CodePaneController, row: number): string => {
  const state = view.state;
  switch (state.list) {
    case "strings": {
      const entry = view.artifact.strings[state.listedStrings[row] ?? -1];
      return entry === undefined ? "" : stringText(view.model, entry);
    }
    case "postCodes": {
      const entry = view.artifact.postCodes[state.listedPostCodes[row] ?? -1];
      return entry === undefined ? "" : postCodeText(view.model, entry);
    }
    case "statusCodes": {
      const entry = view.artifact.statusCodeCalls[state.listedStatusCodes[row] ?? -1];
      return entry === undefined ? "" : statusCodeText(view.model, entry);
    }
    default:
      return "";
  }
};

describe("the navigator's switch", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAUEFIModuleKeepsTodaysTabs
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAModuleWithNoProfileKeepsTodaysTabs
  it("keeps the built-in six for a UEFI module and for one with no profile", () => {
    const today = ["functions", "strings", "postCodes", "statusCodes", "interfaces", "search"];
    const words = (tabs: ReturnType<typeof navigatorTabs>) =>
      tabs.map((tab) => (tab.kind === "list" ? tab.list : tab.kind));
    expect(words(navigatorTabs(AnalysisProfile.derive("TE", undefined)))).toEqual(today);
    expect(words(navigatorTabs(undefined))).toEqual(today);
    expect(AnalysisProfile.derive(undefined, undefined)).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAnITEECImageHasItsRecordSectionsInPlaceOfInterfacesAndPOST
  it("puts an ITE EC image's record sections in place of Interfaces and POST", () => {
    const all = navigatorTabs(AnalysisProfile.derive("EC", "ite-nds32"));
    const tabs = all.map((tab) => (tab.kind === "list" ? tab.list : tab.kind));
    expect(tabs[0]).toBe("functions");
    expect(tabs).not.toContain("strings");
    expect(tabs).not.toContain("statusCodes");
    // Search stays last.
    expect(tabs.at(-1)).toBe("search");
    expect(tabs).not.toContain("interfaces");
    expect(tabs).not.toContain("postCodes");
    const records = all.slice(1, -1).map((tab) => (tab.kind === "record" ? tab.id : "?"));
    expect(records).toEqual([
      "irq_map",
      "host_commands",
      "ec_ram",
      "smbus_peers",
      "gpio",
      "eflash_area",
    ]);
    expect(all[1]).toEqual({ kind: "record", id: "irq_map", title: "Interrupts", symbol: "bolt" });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testRecordTitlesAreTheAppsAndAnUnknownIdFallsBack
  it("titles every record in the app's words, and an unknown id in the profile's", () => {
    for (const record of AnalysisProfile.catalogue.flatMap((profile) =>
      AnalysisProfile.addedPanelRecords(profile)
    )) {
      expect(CodeRecordSection.title(record.id, "-"), record.id).toBe(record.title);
    }
    expect(CodeRecordSection.title("future_kind", "Future kind")).toBe("Future kind");
  });
});

describe("the navigator's tabs in the pane", () => {
  const ecManifest = (): AnalysisManifest => {
    const base = manifest("EC");
    return {
      ...base,
      module: {
        ...base.module,
        ec: {
          family: "ite-nds32",
          extent: 16,
          extentSource: "crt0",
          sliceSize: 16,
          rawSHA256: "",
          masked: [],
          chipRead: false,
        },
      },
    };
  };
  const ecPane = () =>
    new CodePaneController(
      ecManifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(ARTIFACT)), teModule()),
      { selectRange: () => undefined }
    );
  const words = (view: CodePaneController) =>
    view.navigatorTabs.map((tab) =>
      tab.kind === "list" ? tab.list : tab.kind === "record" ? tab.id : tab.kind
    );
  const sectionLine = (view: CodePaneController) => {
    const selected = view.recordPanel.selected;
    return selected === undefined
      ? undefined
      : view.recordPanel.listText({ kind: "row", row: selected });
  };
  const pick = (view: CodePaneController, text: string) => {
    const section = view.recordPanel;
    const found = section.tableRows.find(
      (item) => item.kind === "row" && section.listText(item) === text
    );
    if (found?.kind !== "row") throw new Error(text);
    section.choose(found.row);
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAUEFIPaneDrawsTodaysSwitch
  it("draws a UEFI pane's switch as before", () => {
    const view = pane(ARTIFACT);
    expect(words(view)).toEqual([
      "functions",
      "strings",
      "postCodes",
      "statusCodes",
      "interfaces",
      "search",
    ]);
    expect(view.shownSegment).toBe(0);
    expect(view.hasRecordSections).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAnECPaneShowsARecordSectionsHonestEmptyState
  it("shows an EC pane's record section, honestly empty", () => {
    const view = ecPane();
    expect(view.navigatorTabs.length).toBe(8);
    view.showRecordSection("ec_ram");
    expect(view.shownRecordSection).toBe("ec_ram");
    expect(view.shownSegment).toBe(3);
    expect(view.showsNavigatorTab).toBe(true);
    expect(view.recordPanel.shownTitle).toBe("EC RAM");
    expect(view.recordPanel.shownEmptyText).toBe(CodeRecordSectionState.emptyText);
    // The Search tab takes its place, and the lists come back after.
    view.showSearchTab(true);
    expect(view.shownRecordSection).toBeUndefined();
    view.showSearchTab(false);
    view.selectList("functions");
    expect(view.shownSegment).toBe(0);
    // Interfaces hides a record, and a record hides Interfaces and Search.
    view.chooseNavigatorTab(1);
    expect(view.shownRecordSection).toBe("irq_map");
    view.showInterfacesTab(true);
    expect(view.shownRecordSection).toBeUndefined();
    view.showRecordSection("gpio");
    expect(view.showsInterfacesTab).toBe(false);
    expect(view.showsSearchTab).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testAnECSwitchNamesItsRecordTabsInWords
  it("names an EC switch's record tabs in words", () => {
    const view = ecPane();
    const tabs = view.navigatorTabs.slice(1, -1);
    expect(
      tabs.map((tab) => (tab.kind === "record" ? CodeRecordSection.tabWord(tab.id) : "?"))
    ).toEqual(["IRQ", "Host", "RAM", "SMBus", "GPIO", "Data"]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testANewRevisionKeepsTheRecordTabInFront
  it("keeps the record tab in front through a new revision, with the new rows", () => {
    const view = ecPane();
    view.showRecordSection("irq_map");
    const segment = view.shownSegment;
    const section = view.recordPanel;
    const next: AnalysisManifest = {
      ...view.manifest,
      reading: { project: "p", rev: 2, records: { irq_map: "complete" } },
    };
    view.adoptReading(next, view.model);
    view.setModuleRecords(
      new ModuleRecords(
        new Map([
          [
            "irq_map",
            moduleRecord("complete", { rows: [new Map([["irq", RecordValue.string("4")]])] }),
          ],
        ])
      )
    );
    // The tab the reader chose stays.
    expect(view.shownRecordSection).toBe("irq_map");
    expect(view.shownSegment).toBe(segment);
    // The section is not rebuilt.
    expect(view.recordPanel).toBe(section);
    expect(view.manifest.reading?.rev).toBe(2);
    expect(section.shownRows.length).toBe(1);
  });

  // @web-only the app's read of the rows: a reading the pane has left is let go
  it("reads the records for the reading on screen only", async () => {
    const view = ecPane();
    let answer: (records: ModuleRecords | undefined) => void = () => undefined;
    view.loadModuleRecords(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    view.adoptReading({ ...view.manifest }, view.model);
    answer(
      new ModuleRecords(
        new Map([
          [
            "gpio",
            moduleRecord("complete", { rows: [new Map([["pin", RecordValue.string("GPA3")]])] }),
          ],
        ])
      )
    );
    await Promise.resolve();
    view.showRecordSection("gpio");
    expect(view.recordPanel.shownRows.length).toBe(0);

    view.loadModuleRecords(
      async () =>
        new ModuleRecords(
          new Map([
            [
              "gpio",
              moduleRecord("complete", { rows: [new Map([["pin", RecordValue.string("GPA3")]])] }),
            ],
          ])
        )
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.recordPanel.shownRows.length).toBe(1);

    // A UEFI pane has no record tables to read.
    let asked = false;
    pane(ARTIFACT).loadModuleRecords(async () => {
      asked = true;
      return undefined;
    });
    expect(asked).toBe(false);
  });

  // @web-only the register registry's pins, read once the GPIO record is there, and the
  // explanation's link to a pin's row
  it("writes a GPIO bit's pin from the registry and opens its row from a pin", async () => {
    const view = ecPane();
    let asked = 0;
    view.loadModuleRecords(
      async () =>
        new ModuleRecords(
          new Map([
            [
              "gpio",
              moduleRecord("complete", { rows: [new Map([["pin", RecordValue.string("GPF0")]])] }),
            ],
          ])
        ),
      async () => {
        asked += 1;
        return new Map([["GPF0", { pin: "85", source: "boardview: pin 85" }]]);
      }
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toBe(1);
    view.showRecordSection("gpio");
    const row = view.recordPanel.shownRows[0];
    if (row === undefined) throw new Error("no row");
    expect(view.recordPanel.listText({ kind: "row", row })).toContain("GPF0(85)");

    // A bit of a GPIO port links to its pin's row; a pin the review has no row for, to nothing.
    view.showRecordSection(undefined);
    const explained = { name: "GPDRF", subject: { kind: "constant" }, pin: "GPF0" };
    const open = view.explanationPin(explained as unknown as CodeExplanation);
    expect(open).toBeTypeOf("function");
    open?.("GPF0");
    expect(view.shownRecordSection).toBe("gpio");
    expect(view.recordPanel.selected).toBe(row);
    expect(
      view.explanationPin({ ...explained, pin: "GPF1" } as unknown as CodeExplanation)
    ).toBeUndefined();

    // No GPIO record, no registry asked.
    asked = 0;
    ecPane().loadModuleRecords(
      async () => new ModuleRecords(new Map()),
      async () => {
        asked += 1;
        return new Map();
      }
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testEachTabKeepsItsSelectionAcrossSwitches
  it("keeps each tab's selection across switches", () => {
    const view = ecPane();
    const row = (entries: [string, string][]) =>
      new Map(entries.map(([key, value]) => [key, RecordValue.string(value)]));
    view.setModuleRecords(
      new ModuleRecords(
        new Map([
          [
            "irq_map",
            moduleRecord("complete", {
              rows: [
                row([
                  ["irq", "4"],
                  ["purpose", "tick"],
                ]),
                row([
                  ["irq", "5"],
                  ["purpose", "kbc"],
                ]),
              ],
            }),
          ],
          [
            "gpio",
            moduleRecord("complete", {
              rows: [
                row([
                  ["pin", "GPA3"],
                  ["function", "LED"],
                ]),
                row([
                  ["pin", "GPJ5"],
                  ["function", "Lid"],
                ]),
              ],
            }),
          ],
        ])
      )
    );
    view.selectFunction(0);
    const chosen = view.selectedFunction;
    view.showRecordSection("irq_map");
    pick(view, "IRQ 5  kbc");
    view.showRecordSection("gpio");
    pick(view, "GPJ5  Lid");
    view.showRecordSection(undefined);
    view.selectList("functions");
    expect(view.selectedFunction).toBe(chosen);
    view.showRecordSection("irq_map");
    expect(sectionLine(view)).toBe("IRQ 5  kbc");
    view.showRecordSection("gpio");
    expect(sectionLine(view)).toBe("GPJ5  Lid");
    // Its details too.
    expect(view.recordPanel.shownDetails.length).toBeGreaterThan(0);
    view.showRecordSection(undefined);
    expect(view.selectedFunction).toBe(chosen);
    view.showRecordSection("irq_map");
    expect(sectionLine(view)).toBe("IRQ 5  kbc");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorTabsTests.swift#CodeNavigatorTabsTests.testTheFunctionsListIsHiddenUnderEveryTab
  it("hides the functions list under every tab", () => {
    const view = ecPane();
    expect(view.showsNavigatorTab).toBe(false);
    view.showRecordSection("irq_map");
    expect(view.showsNavigatorTab).toBe(true);
    view.showSearchTab(true);
    expect(view.showsNavigatorTab).toBe(true);
    view.showSearchTab(false);
    // Back to the list.
    expect(view.showsNavigatorTab).toBe(false);
    view.showRecordSection("gpio");
    expect(view.showsNavigatorTab).toBe(true);
    view.showRecordSection(undefined);
    expect(view.showsNavigatorTab).toBe(false);

    const uefi = pane(ARTIFACT);
    uefi.showInterfacesTab(true);
    expect(uefi.showsNavigatorTab).toBe(true);
    uefi.showInterfacesTab(false);
    expect(uefi.showsNavigatorTab).toBe(false);
  });
});

describe("the navigator's lists", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheNavigatorListsStringsPostAndStatus
  it("lists the strings, the POST codes and the status calls, each putting its place on screen", () => {
    const ranges: ModuleRange[] = [];
    const view = pane(ARTIFACT, ranges);

    view.selectList("strings");
    expect(view.state.rowCount).toBe(1);
    expect(view.listRow).toBe(0);
    expect(view.artifact.strings[view.state.listedStrings[0] ?? -1]?.value).toBe("ABC");
    // The value and its terminator.
    expect(half(ranges.at(-1))).toEqual([0x68, 0x6c]);

    view.selectList("postCodes");
    expect(view.state.rowCount).toBe(1);
    expect(view.artifact.postCodes[view.state.listedPostCodes[0] ?? -1]?.text).toBe("OUT 0x80, AL");
    expect(half(ranges.at(-1))).toEqual([0x69, 0x6a]);

    view.selectList("statusCodes");
    expect(view.state.rowCount).toBe(1);
    expect(view.artifact.statusCodeCalls[view.state.listedStatusCodes[0] ?? -1]?.text).toBe(
      "call [ebx+0x10]"
    );
    expect(half(ranges.at(-1))).toEqual([0x6a, 0x6b]);

    view.selectList("functions");
    expect(view.state.rowCount).toBe(2);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPostCodeGoesToTheCallThatSendsIt
  it("goes from a POST code to the call that sends it, in the listing and in the C", () => {
    const c = "void Caller(void)\n{\n  Halt(0x20320120);\n  Halt(0x10195);\n}\n";
    const first = c.indexOf("Halt");
    const second = c.indexOf("Halt", first + 4);
    const json = {
      script_version: 5,
      ghidra: "12.1.2",
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "Caller",
          c,
          c_sites: [
            [first, 4, "0x221"],
            [second, 4, "0x222"],
          ],
          instructions: [
            { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
            { address: "0x221", bytes: "E8", mnemonic: "CALL", text: "CALL 0x355" },
            { address: "0x222", bytes: "E8", mnemonic: "CALL", text: "CALL 0x355" },
          ],
        },
        {
          entry: "0x355",
          name: "Halt",
          c: "void Halt(int Code)\n{\n}\n",
          instructions: [{ address: "0x355", bytes: "EE", mnemonic: "OUT", text: "OUT DX,EAX" }],
        },
      ],
      post_codes: [
        {
          address: "0x221",
          function: "0x220",
          port: "0x80",
          value: "0x20320120",
          width: 4,
          via: [{ function: "0x355", name: "Halt" }],
          text: "CALL 0x355",
        },
        {
          address: "0x222",
          function: "0x220",
          port: "0x80",
          value: "0x10195",
          width: 4,
          via: [{ function: "0x355", name: "Halt" }],
          text: "CALL 0x355",
        },
        {
          address: "0x355",
          function: "0x355",
          port: "0x80",
          width: 4,
          unresolved: "value-computed",
          via: [],
          text: "OUT DX,EAX",
        },
      ],
    };
    const ranges: ModuleRange[] = [];
    const view = pane(json, ranges);
    view.restore(undefined, 0, undefined, true);

    view.selectList("postCodes");
    expect(view.state.rowCount).toBe(3);
    // By value, the unknown last.
    expect([0, 1, 2].map((row) => rowText(view, row))).toEqual([
      "0x00010195  Caller",
      "0x20320120  Caller",
      "Value unknown  Halt",
    ]);
    // The call that sends it.
    expect(view.state.selectedLine?.instruction.address.value).toBe(0x222n);
    expect(view.selectedFunction?.name).toBe("Caller");
    // The call in the C.
    expect(view.cSelection).toEqual({ start: second, length: 4 });
    // The list stays in front.
    expect(view.state.list).toBe("postCodes");
    // The call's bytes.
    expect(half(ranges.at(-1))).toEqual([0x6a, 0x6b]);

    // Aligned columns under headers.
    expect(POST_COLUMNS.map(postColumnTitle)).toEqual([
      "Code",
      "Function",
      "Through",
      "Call address",
    ]);
    const entry = (row: number) => view.artifact.postCodes[view.state.listedPostCodes[row] ?? -1];
    const cell = (row: number, column: (typeof POST_COLUMNS)[number]) => {
      const at = entry(row);
      return at === undefined ? undefined : postCodeCell(view.model, at, column);
    };
    expect(cell(1, "code")).toBe("0x20320120");
    expect(cell(1, "function")).toBe("Caller");
    expect(cell(1, "via")).toBe("Halt");
    // As the panel shows addresses: the byte in the module.
    expect(cell(1, "address")).toBe("0x69");
    expect(cell(2, "code")).toBe("Value unknown");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testStringsAreATableOfOneLineRows
  it("writes a string on one line, its breaks as C writes them", () => {
    const json = {
      script_version: 5,
      ghidra: "12.1.2",
      program: { image_base: "0x0" },
      strings: [{ address: "0x220", type: "string", value: "\n!!!! IA32 Exception\tType\r\n" }],
      functions: [
        {
          entry: "0x220",
          name: "F",
          instructions: [{ address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" }],
        },
      ],
    };
    const view = pane(json);
    view.selectList("strings");
    expect(STRING_COLUMNS.map(stringColumnTitle)).toEqual(["Location", "Text"]);
    expect(rowText(view, 0)).toBe("0x68  \\n!!!! IA32 Exception\\tType\\r\\n");
    expect(oneLine("a\u001Bb ")).toBe("a\\x1Bb\\u2028");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnEmptyListSaysWhy
  it("says why a list is empty", () => {
    const view = pane(ARTIFACT);
    view.selectList("statusCodes");
    expect(view.state.rowCount).toBe(1);
    view.filter("nothing like this");
    expect(view.state.rowCount).toBe(0);
    expect(emptyListText(view.state.list, view.state.searchText !== "")).toBe(
      "Nothing matches the search."
    );

    const bare = pane({
      script_version: 5,
      ghidra: "12.1.2",
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "F",
          instructions: [{ address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" }],
        },
      ],
    });
    bare.selectList("statusCodes");
    expect(emptyListText(bare.state.list, false)).toContain("32-bit PEI");
    bare.selectList("strings");
    expect(emptyListText(bare.state.list, false)).toBe("The analysis found none in this module.");
    bare.selectList("functions");
    expect(bare.state.rowCount).toBe(1);
  });
});
