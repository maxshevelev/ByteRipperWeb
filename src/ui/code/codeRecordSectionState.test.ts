import { describe, expect, it } from "vitest";
import { AnalysisProfile, ProfileRecord } from "@/core/codeAnalysis/analysisProfile";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { ModuleRecords, type RecordRow, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { LEGION_NM_D562 } from "@/firmware/ecRuntimeData/ecEventTable";
import { ECRuntimeLayout, readECRuntimeData } from "@/firmware/ecRuntimeData/ecRuntimeData";
import { ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import { groupCell } from "@/ui/code/CodeRecordPanel";
import { CodeRecordSection } from "@/ui/code/codeRecordSection";
import {
  CodeRecordSectionState,
  type DetailsLink,
  type RecordListItem,
} from "@/ui/code/codeRecordSectionState";

/**
 * A record section: a narrow list of key and label, branches where the record groups its rows,
 * the selected row's details under it, the legend over it and the filter at its foot — read
 * without a window, from the section's state.
 *
 * @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests
 */

const profile = AnalysisProfile.ecIteNds32;

const records = (object: Record<string, unknown>) =>
  ModuleRecords.of(JSON.stringify({ records: object }));

/** The section showing `id`, the records of `object` in it. */
function panel(object: Record<string, unknown>, id: string): CodeRecordSectionState {
  const state = new CodeRecordSectionState();
  state.setRecords(records(object), undefined, profile);
  state.show(id, id);
  return state;
}

const lines = (state: CodeRecordSectionState) =>
  state.tableRows.map((item) => state.listText(item));

/** The data row whose line is `text`. */
function row(state: CodeRecordSectionState, text: string): RecordRow {
  const found = state.tableRows.find(
    (item): item is Extract<RecordListItem, { kind: "row" }> =>
      item.kind === "row" && state.listText(item) === text
  );
  if (found === undefined) throw new Error(`no row ${text}: ${lines(state).join(" | ")}`);
  return found.row;
}

const select = (state: CodeRecordSectionState, text: string) => state.choose(row(state, text));

const selectedLine = (state: CodeRecordSectionState) => {
  const selected = state.selected;
  return selected === undefined ? undefined : state.listText({ kind: "row", row: selected });
};

/** The links of the details, each with what following it does. */
const links = (state: CodeRecordSectionState) =>
  (state.details?.entries ?? []).flatMap((entry) => entry.links ?? []);

// The store's form: hex numbers as text, as the owner's recordValue writes them.
const ram = {
  status: "partial",
  note: "the battery block is not read yet",
  rows: [
    {
      offset: "0x2A",
      width: "2",
      name: "FAN",
      writer: "host",
      meaning: "Fan speed. Little-endian.",
      accessed_by: ["0x1400"],
      confidence: "inference",
      note: "named by its use",
    },
    {
      offset: "0x10",
      width: "1",
      name: "STATE",
      label: "Power state",
      writer: "EC",
      meaning: "power state",
      accessed_by: ["0x1200", "0x1300"],
      confidence: "established",
    },
    {
      offset: "0x09",
      width: "1",
      name: "A",
      writer: "EC",
      meaning: "a",
      confidence: "established",
    },
  ],
};

const commands = {
  status: "partial",
  note: "Commands on the three port pairs.",
  rows: [
    {
      ports: "68/6C",
      mode: "flash",
      cmd: "0x10",
      handler: "0x1700",
      effect: "enter flash",
      confidence: "established",
    },
    {
      ports: "62/66",
      mode: "normal",
      cmd: "0x81",
      handler: "0x1600",
      effect: "write EC RAM",
      ec_ram: ["0x2A"],
      confidence: "established",
    },
    {
      ports: "62/66",
      mode: "normal",
      cmd: "0x80",
      handler: "0x1500",
      effect: "read EC RAM",
      data_in: "1 byte: offset",
      ec_ram: ["0x2A"],
      confidence: "inference",
      note: "from the ACPI spec",
    },
    {
      ports: "68/6C",
      mode: "normal",
      cmd: "0x10",
      handler: "0x1800",
      effect: "set mode",
      confidence: "established",
    },
    {
      ports: "68/6C",
      mode: "normal",
      cmd: "0x59",
      sub: "0x02",
      handler: "0x1900",
      label: "Fan full speed",
      effect: "fan to full speed",
      confidence: "established",
    },
    {
      ports: "68/6C",
      mode: "normal",
      cmd: "0x59",
      handler: "0x1910",
      effect: "fan control",
      confidence: "established",
    },
  ],
};

const flash = {
  status: "complete",
  rows: [
    {
      address: "0x2A600",
      size: "0x100",
      format: "bytes",
      writers: ["0x5000"],
      label: "Shipping flag",
      meaning: "Battery shipping-mode flag.",
      confidence: "established",
      host_commands: [{ ports: "68/6C", cmd: "0x10", mode: "normal" }],
    },
  ],
};

const longCommands = {
  status: "partial",
  rows: [
    {
      ports: "62/66",
      mode: "normal",
      cmd: "0x81",
      handler: "0x1600",
      effect: "Write to the auxiliary keyboard output buffer and raise its interrupt",
      confidence: "established",
    },
    {
      ports: "62/66",
      mode: "normal",
      cmd: "0x80",
      handler: "0x1500",
      label: "Shipping mode flag of the battery pack",
      effect: "x",
      confidence: "inference",
      note: "from the ACPI spec",
    },
    {
      ports: "68/6C",
      mode: "flash",
      cmd: "0x10",
      handler: "0x1700",
      effect: "Enter flash mode",
      confidence: "established",
      note: "seen in the update tool",
    },
  ],
};

describe("a record section's list", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testEachRecordWritesItsKeyAndLabel
  it("writes each record's key and label", () => {
    const ramPanel = panel({ ec_ram: ram }, "ec_ram");
    // Numbers as text sort as numbers; a wider field is its range; no label: the first sentence.
    expect(lines(ramPanel)).toEqual(["0x09  a", "0x10  Power state", "0x2A–0x2B  Fan speed"]);

    const host = panel({ host_commands: commands }, "host_commands");
    // By command, then subcommand, flash after normal; never a command merged across ports.
    expect(lines(host)).toEqual([
      "",
      "",
      "0x80  read EC RAM",
      "0x81  write EC RAM",
      "",
      "0x10  set mode",
      "0x10  enter flash",
      "0x59  fan control",
      "0x59/0x02  Fan full speed",
    ]);
    expect(host.drawing(row(host, "0x10  enter flash")).tag).toBe(
      CodeRecordSection.valueTitle("flash")
    );

    const irq = panel(
      {
        irq_map: {
          status: "complete",
          rows: [
            {
              irq: 24,
              handler: "0x1200",
              source: "kbc",
              source_status: "firmware",
              enabled_by_firmware: false,
              purpose: "keyboard input",
              confidence: "established",
            },
            {
              irq: "4",
              handler: "0x1300",
              source: "timer",
              source_status: "firmware",
              enabled_by_firmware: true,
              purpose: "tick",
              confidence: "established",
            },
          ],
        },
      },
      "irq_map"
    );
    expect(irq.shownGroups.map((group) => group.title)).toEqual(
      ["Enabled", "Not enabled"].map((each) => CodeRecordSection.valueTitle(each))
    );
    expect(lines(irq)).toEqual(["", "IRQ 4  tick", "", "IRQ 24  keyboard input"]);
    // An interrupt the firmware leaves off reads in grey.
    expect(irq.drawing(row(irq, "IRQ 24  keyboard input")).off).toBe(true);
    expect(irq.drawing(row(irq, "IRQ 4  tick")).off).toBe(false);

    const smbus = panel(
      {
        smbus_peers: {
          status: "complete",
          rows: [
            {
              channel: "A",
              address: "0x0B",
              device: "battery",
              pec: true,
              commands: [],
              confidence: "established",
            },
            {
              channel: "B",
              address: "mailbox",
              device: "host",
              commands: [],
              confidence: "established",
              note: "through the mailbox",
            },
          ],
        },
      },
      "smbus_peers"
    );
    expect(smbus.shownGroups.map((group) => group.title)).toEqual(
      ["Channel A", "Channel B"].map((each) =>
        each.replace("Channel", CodeRecordSection.columnTitle("Channel"))
      )
    );
    expect(lines(smbus)).toEqual(["", "0x0B  battery", "", "mailbox  host"]);
    expect(smbus.drawing(row(smbus, "0x0B  battery")).tag).toBe("PEC");

    const gpio = panel(
      {
        gpio: {
          status: "complete",
          rows: [
            {
              pin: "GPJ5",
              direction: "in",
              function: "Lid switch.",
              group: "input",
              confidence: "established",
            },
            { pin: "GPA3", direction: "out", function: "Power LED.", confidence: "established" },
          ],
        },
      },
      "gpio"
    );
    // A pin with no group stands under Other.
    expect(gpio.shownGroups.map((group) => group.value)).toEqual(["input", "other"]);
    expect(lines(gpio)).toEqual(["", "GPJ5  Lid switch", "", "GPA3  Power LED"]);
    // The direction as a word, and no arrow.
    const lid = gpio.drawing(row(gpio, "GPJ5  Lid switch"));
    expect([lid.key, lid.tag, lid.label]).toEqual(["GPJ5", "IN", "Lid switch"]);
    expect(lid.mark).toBeUndefined();
    const led = gpio.drawing(row(gpio, "GPA3  Power LED"));
    expect([led.key, led.tag, led.label]).toEqual(["GPA3", "OUT", "Power LED"]);

    // With the board's net: the net, then the label; the function is the pointer's.
    const named = panel(
      {
        gpio: {
          status: "complete",
          rows: [
            {
              pin: "GPA4",
              net: "EC_FAN2_PWM",
              label: "Fan 2 PWM",
              direction: "out",
              function: "Driven high at start.",
              confidence: "established",
            },
          ],
        },
      },
      "gpio"
    );
    const pwm = named.drawing(row(named, "GPA4  EC_FAN2_PWM: Fan 2 PWM"));
    expect([pwm.key, pwm.tag, pwm.label]).toEqual(["GPA4", "OUT", "EC_FAN2_PWM: Fan 2 PWM"]);
    expect(pwm.tooltip).toBe("Driven high at start.");
    // The net in bold, the rest not.
    expect(pwm.net).toBe("EC_FAN2_PWM");

    const flashPanel = panel({ eflash_area: flash }, "eflash_area");
    expect(lines(flashPanel)).toEqual(["0x2A600  Shipping flag"]);
    expect(flashPanel.shownGroups).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAChipReadsValuesStandInTheFlashAreaRows
  it("stands a chip read's values in the flash area rows, and lists the log's records", () => {
    const bytes = new Uint8Array(ECRuntimeLayout.chipSize).fill(0xff);
    bytes[ECRuntimeLayout.bootRetries] = 3;
    bytes.set([0, 0xfc, 0, 0, 4, 0x20, 0x41, 0], 0x2b800);
    const runtime = readECRuntimeData(bytes, LEGION_NM_D562);
    if (runtime === undefined) throw new Error("no run-time data read");
    const rows = {
      status: "complete",
      rows: [
        {
          address: "0x2A600",
          size: "0x1",
          format: "UINT8",
          writers: ["0x5000"],
          label: "Boot retries",
          meaning: "Retry counter.",
          confidence: "established",
        },
        {
          address: "0x2B800",
          size: "0x80",
          format: "EFLASH_EVENT_LOG_RECORD[32]",
          writers: ["0x5000"],
          label: "Event log",
          meaning: "The log.",
          confidence: "established",
        },
      ],
    };
    const state = panel({ eflash_area: rows }, "eflash_area");
    // No chip read, no values.
    expect(lines(state)).toEqual(["0x2A600  Boot retries", "0x2B800  Event log"]);
    state.setRuntime(ecRuntimeReport(runtime, true, "en"));
    expect(lines(state)).toEqual([
      "0x2A600  3  Boot retries",
      "0x2B800  2 of 32 records written  Event log",
    ]);
    select(state, "0x2A600  3  Boot retries");
    expect(state.shownDetails[0]?.name).toBe("In this dump");
    expect(state.shownDetails[0]?.value).toBe("3");
    expect(
      state.shownDetails[1]?.value.startsWith("The BIOS did not confirm the last power-ons.")
    ).toBe(true);
    select(state, "0x2B800  2 of 32 records written  Event log");
    expect(state.shownEvents.length).toBe(2);
    expect(state.shownEvents[1]?.startsWith("2. 0x20 The GPU stopped answering")).toBe(true);
    // The UEFI tree's table: its columns, its rows, its note, and each event's (i) linking to the
    // code that writes the log.
    const log = state.shownEventLog;
    expect(log?.columns).toEqual(["#", "Event", "Meaning", "Data"]);
    expect(log?.rows[1]?.map((cell) => cell.text)).toEqual([
      "2.",
      "0x20",
      "The GPU stopped answering temperature reads in S0",
      "Processor 65 °C",
    ]);
    expect(log?.note).toBe("2 of 32 records written");
    expect(log?.rowInfo?.[0]?.links?.length).toBe(1);
    // The note says it once.
    expect(state.shownDetails.some((each) => each.name === "What it means")).toBe(false);
    expect(log?.rows[0]?.map((cell) => cell.text)).toEqual([
      "1.",
      "0xFC",
      "EC start after power reached the EC, or the second record of one start (probably)",
      "",
    ]);
    // @web-only an event's link opens the code that writes the log, as the field's own link does;
    // and a dump that is not a chip read takes it all away again
    const opened: bigint[] = [];
    state.onOpenAddress = (address) => opened.push(address.value);
    const link = log?.rowInfo?.[0]?.links?.[0];
    expect(link?.text).toBe(`${CodeRecordSection.columnTitle("Writers")}: 0x5000`);
    state.followLink(link?.target as DetailsLink);
    expect(opened).toEqual([0x5000n]);
    state.setRuntime(undefined);
    expect(lines(state)).toEqual(["0x2A600  Boot retries", "0x2B800  Event log"]);
    expect(state.shownEventLog).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAnEcRamFieldShowsItsUsagesFromTheMenu
  it("shows an EC RAM field's usages from its menu, and lists no code for it in the details", () => {
    const state = panel({ ec_ram: ram, host_commands: commands }, "ec_ram");
    const asked: [CodeAddress, string][] = [];
    state.onShowUsages = (address, _width, name) => asked.push([address, name]);
    const fan = row(state, "0x2A–0x2B  Fan speed");
    state.choose(fan);
    expect(
      state.shownDetails.some((each) => each.name === CodeRecordSection.columnTitle("Accessed by"))
    ).toBe(false);
    expect(state.offersUsages(fan)).toBe(true);
    expect(state.usageTarget(fan)?.address.equals(new CodeAddress(0x8042an))).toBe(true);
    expect(state.usageTarget(fan)?.name).toBe("FAN");
    // The row spans two bytes.
    expect(state.usageTarget(fan)?.width).toBe(2);
    state.showUsages(fan);
    expect(asked.map(([address]) => address.value)).toEqual([0x8042an]);

    state.show("host_commands", "");
    const read = row(state, "0x80  read EC RAM");
    state.choose(read);
    // A host command has no Show Usages.
    expect(state.offersUsages(read)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testALabelIsTheWholeFirstSentenceAndTheListCutsIt
  it("takes a label's whole first sentence, which the list cuts", () => {
    expect(CodeRecordSection.firstSentence("Reads one byte. Then more.")).toBe("Reads one byte");
    const long = "word ".repeat(20).trim();
    const section = new CodeRecordSection(
      profile,
      profile.records.find((each) => each.id === "gpio")
    );
    // No cut in the text: the cell cuts.
    expect(section.label(new Map([["function", RecordValue.string(long)]]))).toBe(long);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testNoTooltipRepeatsItsRow
  it("has no pointer words that repeat what the row shows", () => {
    const state = panel({ host_commands: longCommands }, "host_commands");
    for (const item of state.tableRows) {
      if (item.kind !== "row") continue;
      const drawing = state.drawing(item.row);
      const line = `${drawing.key} ${drawing.tag ?? ""}\t${drawing.label}`;
      if (drawing.tooltip === undefined) continue;
      expect(drawing.tooltip).not.toBe(line);
      expect(line.includes(drawing.tooltip)).toBe(false);
    }
    const flashed = state.drawing(row(state, "0x10  Enter flash mode"));
    expect(flashed.tag).toBe(CodeRecordSection.valueTitle("flash"));
    // A note the line does not show.
    expect(flashed.tooltip).toBe("seen in the update tool");
    const inferred = state.drawing(row(state, "0x80  Shipping mode flag of the battery pack"));
    expect(inferred.tooltip).toBe(CodeRecordSection.inferenceToolTip("from the ACPI spec"));
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAnInferredRowCarriesOneTrailingMark
  it("marks an inferred row once, after its key, in italics", () => {
    const state = panel({ ec_ram: ram }, "ec_ram");
    const inferred = state.drawing(row(state, "0x2A–0x2B  Fan speed"));
    expect(inferred.mark).toBe(CodeRecordSection.inferenceToolTip("named by its use"));
    expect(inferred.inference).toBe(true);
    expect(state.drawing(row(state, "0x09  a")).mark).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testARecordTableSelectsOneRow
  it("selects one row at a time: its details are one row's", () => {
    const state = panel({ ec_ram: ram }, "ec_ram");
    select(state, "0x09  a");
    select(state, "0x10  Power state");
    expect(selectedLine(state)).toBe("0x10  Power state");
    expect(state.shownDetailTitle).toBe("0x10 · Power state");
  });
});

describe("a record section's branches", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testABranchNoteFollowsThePortsWords
  it("says what a port pair is, then what the review noted for it", () => {
    const noted = { ...commands, branch_notes: { "62/66": "0x45/0x47 not reviewed" } };
    const state = panel({ host_commands: noted }, "host_commands");
    state.showGroupInfo("62/66");
    expect(state.shownPopoverText).toBe(
      `${CodeRecordSection.valueSummary(AnalysisProfile.acpiPortsSummary)}\n\n0x45/0x47 not reviewed`
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testHostCommandsStandUnderTheirPortPairs
  it("stands host commands under their port pairs", () => {
    const state = panel({ host_commands: commands }, "host_commands");
    expect(state.shownGroups.map((group) => group.value)).toEqual(["60/64", "62/66", "68/6C"]);
    expect(state.shownGroups.map((group) => group.rows)).toEqual([0, 2, 4]);
    expect(state.shownGroups.map((group) => group.title)).toEqual([
      `60/64  ${CodeRecordSection.valueTitle("Legacy 8042 port")}`,
      `62/66  ${CodeRecordSection.valueTitle("ACPI EC")}`,
      `68/6C  ${CodeRecordSection.valueTitle("OEM channel")}`,
    ]);
    // The branch's line ends with the number of its rows, and its (i) is there.
    const acpi = state.groupOf("62/66");
    if (acpi === undefined) throw new Error("no branch");
    const cell = groupCell(
      state,
      acpi,
      true,
      () => {},
      () => {}
    );
    expect(String(cell.text).endsWith(" (2)")).toBe(true);
    expect(cell.accessory).toBeDefined();
    state.showGroupInfo("62/66");
    expect(state.shownPopoverText).toBe(
      CodeRecordSection.valueSummary(AnalysisProfile.acpiPortsSummary)
    );
  });

  // @web-only a branch closed stays closed as the rows are shown anew, and the row selected in it
  // goes with it
  it("keeps a closed branch closed through a filter", () => {
    const state = panel({ host_commands: commands }, "host_commands");
    state.setOpen("62/66", false);
    expect(lines(state)).toEqual([
      "",
      "",
      "",
      "0x10  set mode",
      "0x10  enter flash",
      "0x59  fan control",
      "0x59/0x02  Fan full speed",
    ]);
    state.setFilter("0x");
    expect(state.isOpen("62/66")).toBe(false);
    state.setFilter("");
    // Selecting a row of the branch opens it.
    state.select("ports 62/66, cmd 0x80, mode normal");
    expect(state.isOpen("62/66")).toBe(true);
    expect(selectedLine(state)).toBe("0x80  read EC RAM");
  });
});

describe("a record section's details", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheDetailsLeaveOutTheBranch
  it("leaves out the branch the row stands in", () => {
    const state = panel({ host_commands: commands }, "host_commands");
    select(state, "0x80  read EC RAM");
    expect(state.shownDetails.map((each) => each.name)).not.toContain(
      CodeRecordSection.columnTitle("Ports")
    );
    expect(state.shownDetails.some((each) => each.value === "62/66")).toBe(false);
    const irq = panel(
      {
        irq_map: {
          status: "complete",
          rows: [
            {
              irq: 4,
              handler: "0x1300",
              source: "timer",
              enabled_by_firmware: true,
              purpose: "tick",
              confidence: "established",
            },
          ],
        },
      },
      "irq_map"
    );
    select(irq, "IRQ 4  tick");
    const record = profile.records.find((each) => each.id === "irq_map");
    const groupBy = record?.groupBy ?? "";
    const title = record === undefined ? "" : (ProfileRecord.column(record, groupBy)?.title ?? "");
    expect(title).not.toBe("");
    expect(irq.shownDetails.map((each) => each.name)).not.toContain(
      CodeRecordSection.columnTitle(title)
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheDetailsNeverRepeatAText
  it("never repeats a text", () => {
    const state = panel({ ec_ram: ram, host_commands: commands }, "ec_ram");
    for (const key of ["0x2A–0x2B  Fan speed", "0x10  Power state", "0x09  a"]) {
      select(state, key);
      const blocks = [state.shownDetailTitle, ...state.shownDetails.map((each) => each.value)];
      blocks.forEach((a, i) => {
        for (const b of blocks.slice(i + 1)) {
          expect(a.startsWith(b) || b.startsWith(a), `${key}: "${a}" / "${b}"`).toBe(false);
        }
      });
    }
    select(state, "0x2A–0x2B  Fan speed");
    // No label: the key alone.
    expect(state.shownDetailTitle).toBe("0x2A–0x2B");
    // The main text whole, once.
    expect(state.shownDetailSentence).toBe("Fan speed. Little-endian.");
    select(state, "0x10  Power state");
    expect(state.shownDetailTitle).toBe("0x10 · Power state");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testACodeAddressReadsAsItsFunction
  it("reads an address of code as its function", () => {
    const state = panel(
      {
        gpio: {
          status: "complete",
          rows: [
            {
              pin: "GPA3",
              direction: "out",
              function: "Power LED.",
              accessed_by: ["0x1200", "0x1300"],
              confidence: "established",
            },
          ],
        },
      },
      "gpio"
    );
    state.placeText = (address) =>
      address.value === 0x1200n
        ? `PwrRead (${address.description})`
        : `PwrPoll + 0x4 (${address.description})`;
    const opened: bigint[] = [];
    state.onOpenAddress = (address) => opened.push(address.value);
    select(state, "GPA3  Power LED");
    const accessed = state.shownDetails.find(
      (each) => each.name === CodeRecordSection.columnTitle("Accessed by")
    );
    expect(accessed?.value).toBe("PwrRead (0x1200), PwrPoll + 0x4 (0x1300)");
    links(state)[1]?.follow();
    expect(opened).toEqual([0x1300n]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheDetailsSayEachFieldOnce
  it("says each field once, and its links lead to their places", () => {
    const state = panel({ host_commands: commands, ec_ram: ram }, "host_commands");
    // Nothing selected.
    expect(state.shownDetails).toEqual([]);
    select(state, "0x80  read EC RAM");
    expect(state.shownDetailTitle).toBe("0x80");
    expect(state.shownDetailSentence).toBe("read EC RAM");
    const names = state.shownDetails.map((each) => each.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain(CodeRecordSection.columnTitle("Label"));
    const details = new Map(state.shownDetails.map((each) => [each.name, each.value]));
    expect(details.get(CodeRecordSection.columnTitle("Handler"))).toBe("0x1500");
    expect(details.get(CodeRecordSection.columnTitle("Data in"))).toBe("1 byte: offset");
    expect(details.get(CodeRecordSection.columnTitle("EC RAM"))).toBe("0x2A");
    expect(details.get(CodeRecordSectionState.confidenceTitle)).toBe(
      CodeRecordSectionState.inferenceTitle
    );
    expect(details.get(CodeRecordSectionState.noteTitle)).toBe("from the ACPI spec");

    const opened: bigint[] = [];
    state.onOpenAddress = (address) => opened.push(address.value);
    const found = links(state);
    expect(found.map((link) => link.title)).toEqual(["0x1500", "0x2A"]);
    found[0]?.follow();
    expect(opened).toEqual([0x1500n]);
    found[1]?.follow();
    // A ref switches to its record.
    expect(state.recordID).toBe("ec_ram");
    expect(selectedLine(state)).toBe("0x2A–0x2B  Fan speed");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheDetailsListTheRowsThatNameThisOne
  it("lists the rows of other records that name this one", () => {
    const state = panel({ host_commands: commands, ec_ram: ram, eflash_area: flash }, "ec_ram");
    select(state, "0x2A–0x2B  Fan speed");
    const used = state.shownDetails.find(
      (each) => each.name === CodeRecordSectionState.usedByCommandsTitle
    );
    expect(used?.value).toBe("0x80  read EC RAM\n0x81  write EC RAM");
    links(state)
      .find((link) => link.title === "0x81  write EC RAM")
      ?.follow();
    expect(state.recordID).toBe("host_commands");
    expect(selectedLine(state)).toBe("0x81  write EC RAM");

    select(state, "0x10  set mode");
    expect(
      state.shownDetails.find((each) => each.name === CodeRecordSectionState.flashAreasTitle)?.value
    ).toBe("0x2A600  Shipping flag");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAnSMBusDevicesCommandsAreASmallTable
  it("draws an SMBus device's commands as a small table", () => {
    const state = panel(
      {
        smbus_peers: {
          status: "complete",
          rows: [
            {
              channel: "A",
              address: 0x0b,
              device: "battery",
              confidence: "established",
              commands: [
                { cmd: "0x0D", access: "R", size: "word", meaning: "charge" },
                { cmd: "0x16", access: "R", size: "word", meaning: "status" },
              ],
            },
          ],
        },
      },
      "smbus_peers"
    );
    select(state, "0x0B  battery");
    const table = state.details?.entries.find((entry) => entry.table !== undefined)?.table;
    expect(table?.length).toBe(2);
    expect(table?.[0]?.length).toBe(4);
    expect(table?.[1]?.[0]?.text).toBe("0x16");
    expect(
      state.shownDetails.find((each) => each.name === CodeRecordSection.columnTitle("Bus address"))
        ?.value
    ).toBe("0x16");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testCopyRowCopiesEveryField
  it("copies every field of a row", () => {
    const state = panel({ ec_ram: ram }, "ec_ram");
    const tsv = state.tsv([row(state, "0x09  a")]).split("\t");
    expect(tsv).toContain("0x09");
    expect(tsv).toContain("0x80409");
  });
});

describe("a record section's places", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testEachRecordKeepsItsSelectedRow
  it("keeps each record's selected row, and a new revision keeps it while its key is there", () => {
    const object = { host_commands: commands, ec_ram: ram };
    const state = panel(object, "host_commands");
    select(state, "0x81  write EC RAM");
    state.show("ec_ram", "");
    expect(state.selected).toBeUndefined();
    select(state, "0x10  Power state");
    state.show("host_commands", "");
    expect(selectedLine(state)).toBe("0x81  write EC RAM");
    expect(state.shownDetailTitle).toBe("0x81");
    state.show("ec_ram", "");
    expect(selectedLine(state)).toBe("0x10  Power state");
    state.setRecords(records(object), undefined, profile);
    // A new revision.
    expect(selectedLine(state)).toBe("0x10  Power state");
    const fewer = { ...ram, rows: [ram.rows[0]] };
    state.setRecords(records({ ec_ram: fewer }), undefined, profile);
    // The row is gone.
    expect(state.selected).toBeUndefined();
  });

  // @web-only the scroll the view reported comes back with the record
  it("keeps each record's scroll", () => {
    const state = panel({ host_commands: commands, ec_ram: ram }, "host_commands");
    state.scrollTop = 120;
    state.show("ec_ram", "");
    expect(state.scrollTop).toBe(0);
    const asked = state.scrollVersion;
    state.show("host_commands", "");
    expect(state.scrollTop).toBe(120);
    expect(state.scrollVersion).toBeGreaterThan(asked);
  });

  // @web-only the GPIO row a pin names, which the explanation popover's link opens (8f2)
  it("finds and opens a record's row by its key", () => {
    const state = panel(
      {
        gpio: {
          status: "complete",
          rows: [{ pin: "GPB4", function: "LED.", confidence: "established" }],
        },
        ec_ram: ram,
      },
      "ec_ram"
    );
    expect(state.hasRow("gpio", "GPB4")).toBe(true);
    expect(state.hasRow("gpio", "GPB5")).toBe(false);
    state.open("gpio", "pin GPB4");
    expect(state.recordID).toBe("gpio");
    expect(selectedLine(state)).toBe("GPB4  LED");
  });

  // The GPIO link of a pin's popover names the pin alone (`GPA3`); the row it opens is keyed
  // `pin GPA3`.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAPinOpensItsGPIORowByItsValue
  it("opens a pin's GPIO row by its value", () => {
    const gpio = panel(
      {
        gpio: {
          status: "complete",
          rows: [
            {
              pin: "GPJ5",
              direction: "in",
              function: "Lid switch.",
              group: "input",
              confidence: "established",
            },
            { pin: "GPA3", direction: "out", function: "Power LED.", confidence: "established" },
          ],
        },
      },
      "gpio"
    );
    gpio.open("gpio", "GPA3");
    expect(selectedLine(gpio)).toBe("GPA3  Power LED");
    gpio.open("gpio", "pin GPJ5");
    // The key's text still opens it.
    expect(selectedLine(gpio)).toBe("GPJ5  Lid switch");
  });

  // Between two revisions the rows are let go before the new ones are read: the row the reader
  // had is chosen again when they come.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testARevisionWhoseRowsComeLaterKeepsTheSelectedRow
  it("keeps the selected row across a revision whose rows come later", () => {
    const object = { ec_ram: ram };
    const state = panel(object, "ec_ram");
    select(state, "0x10  Power state");
    state.setRecords(undefined, undefined, profile);
    // The new revision's rows are not read yet.
    expect(state.tableRows.length).toBe(0);
    state.setRecords(records(object), undefined, profile);
    expect(selectedLine(state)).toBe("0x10  Power state");
  });
});

describe("a record section's legend and filter", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheStatusNoteIsReadInItsTwoParts
  it("reads the status note in its two parts", () => {
    expect(CodeRecordSection.noteParts("All rows. Not checked: IRQ 107.", undefined)).toEqual({
      scope: "All rows.",
      notChecked: "IRQ 107.",
    });
    expect(CodeRecordSection.noteParts("All rows.", "IRQ 107.")).toEqual({
      scope: "All rows.",
      notChecked: "IRQ 107.",
    });
    expect(CodeRecordSection.noteParts("Only this.", undefined)).toEqual({
      scope: "Only this.",
      notChecked: undefined,
    });
    expect(CodeRecordSection.noteParts(undefined, " ")).toEqual({
      scope: undefined,
      notChecked: undefined,
    });
    expect(
      CodeRecordSection.notedParts("Partial: each pair's note says what is left.", undefined)
    ).toEqual({ scope: undefined, head: "Partial:", open: "each pair's note says what is left." });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheStatusLineCarriesTheReviewsWordsInItsPopover
  it("carries the review's words on the record in the status line's popover", () => {
    const state = panel({ host_commands: commands, ec_ram: ram }, "host_commands");
    expect(state.shownLegendLine).toBe(
      `${CodeRecordSection.title("host_commands", "")} · ${CodeRecordSection.statusText("partial", undefined).slice(0, -1)}`
    );
    state.showStatusInfo();
    // The note alone, no words of the profile.
    expect(state.shownPopoverText).toBe(commands.note);

    state.show("ec_ram", "ec_ram");
    expect(state.hasStatusInfo).toBe(true);
    state.showStatusInfo();
    expect(state.shownPopoverText).toBe("the battery block is not read yet");

    const bare = panel({ gpio: { status: "complete", rows: [] } }, "gpio");
    // Nothing to say: no (i).
    expect(bare.hasStatusInfo).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheFilterAtTheFootMatchesKeyAndLabel
  it("filters the rows by key and label", () => {
    const state = panel({ host_commands: commands }, "host_commands");
    expect(state.showsFilter).toBe(true);
    state.setFilter("0x59");
    expect(state.shownRows.length).toBe(2);
    state.setFilter("full speed");
    expect(state.shownRows.length).toBe(1);
    expect(state.shownGroups.map((group) => group.value)).toEqual(["68/6C"]);
    state.setFilter("0x1900");
    // A handler is a detail, not the line.
    expect(state.shownRows.length).toBe(0);
    expect(state.shownEmptyText).not.toBe("");
    state.setFilter("");
    expect(state.shownRows.length).toBeGreaterThan(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testAChosenRowTheFilterStillShowsStaysChosen
  it("keeps a chosen row chosen while the filter still shows it", () => {
    const state = panel({ host_commands: commands, ec_ram: ram }, "host_commands");
    select(state, "0x80  read EC RAM");
    state.setFilter("0x8");
    // The filter still shows it.
    expect(state.shownDetailTitle).toBe("0x80");
    state.setFilter("full speed");
    // Filtered out: nothing chosen.
    expect(state.shownDetails).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionViewTests.swift#CodeRecordSectionViewTests.testTheStatusHasFourStates
  it("has four states", () => {
    const unanswered = panel({}, "gpio");
    expect(unanswered.shownStatus).toBe(CodeRecordSection.statusText("unanswered", undefined));
    expect(unanswered.shownEmptyText).toBe(CodeRecordSectionState.emptyText);
    const none = panel(
      { gpio: { status: "none", note: "the firmware drives no GPIO", rows: [] } },
      "gpio"
    );
    expect(none.shownStatus).toContain("the firmware drives no GPIO");
    expect(none.shownEmptyText).toBe("");
    const early = new CodeRecordSectionState();
    early.setRecords(undefined, { gpio: "complete" }, profile);
    early.show("gpio", "GPIO");
    expect(early.shownStatus).toBe(CodeRecordSection.statusText("complete", undefined));
  });
});
