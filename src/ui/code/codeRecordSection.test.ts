import { describe, expect, it } from "vitest";
import { AnalysisProfile, ProfileRecord } from "@/core/codeAnalysis/analysisProfile";
import { type RecordRow, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { CodeRecordSection } from "@/ui/code/codeRecordSection";

/**
 * The record's words and order without a window: what the section's list shows comes from these
 * rules.
 *
 * @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionTests.swift#CodeRecordSectionTests
 */
const profile = AnalysisProfile.ecIteNds32;
function section(id: string): CodeRecordSection {
  return new CodeRecordSection(
    profile,
    profile.records.find((each) => each.id === id)
  );
}
const row = (entries: Record<string, RecordValue>): RecordRow => new Map(Object.entries(entries));

describe("CodeRecordSection", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionTests.swift#CodeRecordSectionTests.testRowsStandInKeyOrderAndReadByTheirKey
  it("puts rows in key order and reads them by their key", () => {
    const irq = section("irq_map");
    const rows = [
      row({ irq: RecordValue.int(24), label: RecordValue.string("Timer") }),
      row({ irq: RecordValue.int(3), label: RecordValue.string("Keyboard") }),
    ];
    const ordered = [...rows].sort(irq.keyOrder);
    // A number as a number.
    expect(ordered.map((each) => irq.keyDisplay(each))).toEqual(["IRQ 3", "IRQ 24"]);
    expect(irq.rowLine(ordered[0] ?? new Map())).toBe("IRQ 3  Keyboard");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionTests.swift#CodeRecordSectionTests.testAGpioRowCarriesItsPinFromTheRegistry
  it("gives a GPIO row its pin from the registry", () => {
    const gpio = section("gpio");
    gpio.pins = new Map([
      ["GPF0", { pin: "85", source: "boardview NM-D562: pin 85, net X" }],
      ["GPF4", { pin: "89", source: "NM-D562: pin 89 (inference: from pin order)" }],
    ]);
    expect(gpio.keyDisplay(row({ pin: RecordValue.string("GPF0") }))).toBe("GPF0(85)");
    // No pin in the registry, no brackets.
    expect(gpio.keyDisplay(row({ pin: RecordValue.string("GPF1") }))).toBe("GPF1");
    expect(gpio.pinNote(row({ pin: RecordValue.string("GPF0") }))).toBeUndefined();
    expect(gpio.pinNote(row({ pin: RecordValue.string("GPF4") }))).toBeDefined();
    // Only a GPIO row: another record's key stays as it was.
    const irq = section("irq_map");
    irq.pins = gpio.pins;
    expect(irq.keyDisplay(row({ irq: RecordValue.int(3) }))).toBe("IRQ 3");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionTests.swift#CodeRecordSectionTests.testAFilterMatchesTheKeyOrTheLabel
  it("keeps the rows whose key or label holds the filter", () => {
    const irq = section("irq_map");
    const rows = [
      row({ irq: RecordValue.int(24), label: RecordValue.string("Timer") }),
      row({ irq: RecordValue.int(3), label: RecordValue.string("Keyboard") }),
    ];
    expect(irq.filtered(rows, " keyb ").length).toBe(1);
    expect(irq.filtered(rows, "IRQ 24")[0]?.get("label")).toEqual(RecordValue.string("Timer"));
    // No query: every row.
    expect(irq.filtered(rows, "").length).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeRecordSectionTests.swift#CodeRecordSectionTests.testAGroupedRecordHasABranchPerValue
  it("has a branch per value of a grouped record", () => {
    const commands = section("host_commands");
    const record = commands.record;
    const groupBy = record?.groupBy;
    if (record === undefined || groupBy === undefined) throw new Error("not grouped");
    const column = ProfileRecord.column(record, groupBy);
    const value = column?.values?.[0];
    if (column === undefined || value === undefined) throw new Error("no values");
    const rows = [row({ [groupBy]: RecordValue.string(value), cmd: RecordValue.int(0x80) })];
    const groups = CodeRecordSection.groups(rows, column, false, {});
    // A filter on: only branches with rows.
    expect(groups.map((each) => each.value)).toEqual([value]);
    expect(groups[0]?.rows.length).toBe(1);
    const all = CodeRecordSection.groups(rows, column, true, {});
    expect(all.length).toBeGreaterThanOrEqual(groups.length);
  });

  // @web-only the rules the view's upstream tests reach through a window, read here without one
  it("writes keys, values and notes as the list does", () => {
    const commands = section("host_commands");
    expect(
      commands.keyDisplay(row({ cmd: RecordValue.int(0x59), sub: RecordValue.string("0x02") }))
    ).toBe("0x59/0x02");
    const ram = section("ec_ram");
    expect(ram.keyDisplay(row({ offset: RecordValue.int(0x2a), width: RecordValue.int(2) }))).toBe(
      "0x2A–0x2B"
    );
    expect(CodeRecordSection.firstSentence("Sets the fan. Then waits.")).toBe("Sets the fan");
    expect(CodeRecordSection.firstSentence("Sets the fan.")).toBe("Sets the fan");
    expect(
      CodeRecordSection.notedParts("Covers the ports. Not checked: the OEM channel", undefined)
    ).toEqual({ scope: "Covers the ports.", head: "Not checked:", open: "the OEM channel" });
    expect(CodeRecordSection.notedParts("All", "  ")).toEqual({
      scope: "All",
      head: undefined,
      open: undefined,
    });
  });
});
