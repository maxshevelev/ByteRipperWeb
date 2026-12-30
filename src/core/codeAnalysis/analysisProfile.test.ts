import { describe, expect, it } from "vitest";
import {
  AnalysisProfile,
  BuiltInSection,
  ProfileRecord,
  type ProfileRecord as ProfileRecordType,
} from "@/core/codeAnalysis/analysisProfile";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import { fixtureBytes, fixtureExists } from "@/core/testing/fixtureFile";
import { decodeUtf8 } from "@/core/text/utf";

/**
 * The analysis profiles: the catalogue, deriving one from a module's kind, the stamp, the Code
 * panel's part, and the JSON `ghidra_profile` answers.
 */

const { uefi, ecIteNds32, ecIte8051, ecEne8051, catalogue } = AnalysisProfile;
const stamp = AnalysisProfile.stamp;
const encodeJSON = (value: Parameters<typeof swiftJSONString>[0]) =>
  JSON.parse(swiftJSONString(value)) as Record<string, unknown>;
const recordOf = (id: string): ProfileRecordType => {
  const found = ecIteNds32.records.find((each) => each.id === id);
  if (found === undefined) throw new Error(id);
  return found;
};
const fixture = (name: string) =>
  decodeUtf8(fixtureBytes(`src/core/codeAnalysis/fixtures/${name}`));

/** A variable of the environment the tests run in; nothing where it is unset. */
const environment = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name];
const upstream = environment("BYTERIPPER_REPO") ?? "../ByteRipper";

describe("the analysis profiles", () => {
  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testAPE32OrTEModuleIsUEFI
  it("gives a PE32 or TE module UEFI's", () => {
    expect(AnalysisProfile.derive("PE32", undefined)).toBe(uefi);
    const te = AnalysisProfile.derive("TE", undefined);
    expect(te && stamp(te)).toBe("uefi@1");
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testAnITEECModuleIsEcIteNds32
  it("gives an ITE EC module ec-ite-nds32", () => {
    const ec = AnalysisProfile.derive("EC", "ite-nds32");
    expect(ec).toBe(ecIteNds32);
    expect(ec && stamp(ec)).toBe("ec-ite-nds32@3");
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testAnUnknownKindOrFamilyHasNoProfile
  it("refuses an unknown kind or family, never giving it UEFI's rules", () => {
    expect(AnalysisProfile.derive(undefined, undefined)).toBeUndefined();
    expect(AnalysisProfile.derive("ELF", undefined)).toBeUndefined();
    expect(AnalysisProfile.derive("EC", undefined)).toBeUndefined();
    expect(AnalysisProfile.derive("EC", "ene-8052")).toBeUndefined();
    expect(AnalysisProfile.derive("EC", "ene-8051")).toBe(ecEne8051);
    expect(ecEne8051.libraryKinds, "ITE's routines are not offered").toEqual(["toolchain"]);
    expect(ecEne8051.references.some((each) => each.includes("it83xx"))).toBe(false);
    const both = [ecEne8051.records, ecIte8051.records];
    const [ene, ite] = both as [readonly ProfileRecordType[], readonly ProfileRecordType[]];
    expect(ene.map((each) => each.id)).toEqual(ite.map((each) => each.id));
    const shared = (each: ProfileRecordType) => each.id !== "gpio" && each.id !== "smbus_peers";
    expect(ene.filter(shared)).toEqual(ite.filter(shared));
    const columnOf = (records: readonly ProfileRecordType[], record: string, column: string) =>
      records.find((each) => each.id === record)?.columns.find((each) => each.id === column);
    expect(both.map((each) => columnOf(each, "smbus_peers", "channel")?.values)).toEqual([
      ["0", "1", "2", "3", "4", "5"],
      ["A", "B", "C", "D", "E"],
    ]);
    const pins = both.map(
      (each) => new RegExp(`^(?:${columnOf(each, "gpio", "pin")?.pattern ?? ""})$`)
    );
    for (const [pin, takes] of [
      ["GPIO00", 0],
      ["GPIO2D", 0],
      ["GPIO7F", 0],
      ["GPA0", 1],
      ["KSO17", 1],
    ] as const) {
      expect(
        pins.map((each) => each.test(pin)),
        pin
      ).toEqual([takes === 0, takes === 1]);
    }
    for (const pin of ["GPIO80", "GPIO2d", "GPIO2"]) expect(pins[0]?.test(pin), pin).toBe(false);
    expect(AnalysisProfile.derive("EC", "ite-8051")).toBe(ecIte8051);
    // The EC family alone does not make a PE module an EC one.
    expect(AnalysisProfile.derive("PE32", "ite-nds32")).toBe(uefi);
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheCatalogue
  it("keeps a catalogue of distinct profiles", () => {
    expect(catalogue.map(stamp)).toEqual([
      "uefi@1",
      "ec-ite-nds32@3",
      "ec-ite-8051@2",
      "ec-ene-8051@2",
    ]);
    expect(new Set(catalogue.map((p) => p.id)).size).toBe(catalogue.length);
    for (const profile of catalogue) {
      expect(new Set(profile.records.map((r) => r.id)).size).toBe(profile.records.length);
      expect(new Set(profile.gates.map((g) => g.id)).size).toBe(profile.gates.length);
      expect(profile.typeGroups.length).toBeGreaterThan(0);
      expect(AnalysisProfile.named(stamp(profile))).toBe(profile);
    }
    expect(AnalysisProfile.named("uefi@0")).toBeUndefined();

    expect(uefi.skill).toBe("ghidra-uefi");
    expect(uefi.records.map((r) => r.id)).toEqual(["interfaces", "post_codes"]);
    expect(uefi.libraryKinds).toEqual(["edk2", "amd", "intel"]);
    // uefi keeps every tool it had; only the EC register registry does not apply.
    expect(uefi.inapplicableTools.map((t) => t.tool)).toEqual(["register_registry"]);
    expect(AnalysisProfile.typeGroup(uefi, 32)).toBe("Ia32");
    expect(AnalysisProfile.typeGroup(uefi, 64)).toBe("X64");
    expect(AnalysisProfile.typeGroup(uefi, undefined)).toBeUndefined();

    const ec = ecIteNds32;
    expect(ec.skill).toBe("ghidra-ec");
    expect(ec.records.map((r) => r.id)).toEqual([
      "irq_map",
      "host_commands",
      "ec_ram",
      "smbus_peers",
      "gpio",
      "eflash_area",
    ]);
    expect(ec.records.every((r) => r.unansweredGate)).toBe(true);
    expect(ec.libraryKinds).toEqual(["toolchain", "ite"]);
    expect(AnalysisProfile.typeGroup(ec, undefined)).toBe("Nds32");
    expect(AnalysisProfile.typeGroup(ec, 64)).toBe("Nds32");
    expect(AnalysisProfile.inapplicable(ec, "ghidra_set_interfaces")).toBeDefined();
    expect(AnalysisProfile.inapplicable(ec, "ghidra_rename")).toBeUndefined();
    expect(ec.references).toContain("ghidra-ec/reference/it83xx-irqs.tsv");
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheReferencesExist
  // @upstream-differs the skills are upstream's, not this repository's: the test reads them in the
  // clone `BYTERIPPER_REPO` names (or `../ByteRipper`), and is skipped where there is none
  it.skipIf(!fixtureExists(`${upstream}/Skills`))(
    "names only reference files the skills hold",
    () => {
      for (const profile of catalogue) {
        expect(fixtureExists(`${upstream}/Skills/${profile.skill}/SKILL.md`), profile.skill).toBe(
          true
        );
        for (const reference of profile.references) {
          expect(fixtureExists(`${upstream}/Skills/${reference}`), reference).toBe(true);
        }
      }
    }
  );

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheProfileEncodesWithSnakeCaseKeys
  it("encodes with snake-case keys", () => {
    const text = swiftJSONString(AnalysisProfile.encode(ecIteNds32));
    const object = JSON.parse(text) as Record<string, unknown>;
    expect(object.library_kinds).toEqual(["toolchain", "ite"]);
    expect(object.inapplicable_tools).toBeDefined();
    expect(object.type_groups).toEqual(["Nds32"]);
    const record = (object.records as Record<string, unknown>[])[0];
    expect(record?.unanswered_gate).toBe(true);
    expect(AnalysisProfile.decode(JSON.parse(text), "$")).toEqual(ecIteNds32);
  });

  // MARK: - ghidra_profile's JSON

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheEncodingMatchesTheGolden
  it("encodes without its panel fields byte for byte as the golden", () => {
    for (const profile of [uefi, ecIteNds32]) {
      const golden = fixture(`${profile.id}.json`);
      expect(
        swiftJSONString(AnalysisProfile.encode(profile, { omitsPanel: true }), {
          sortedKeys: true,
        }),
        profile.id
      ).toBe(golden);
      // The golden, without a panel, still reads.
      const bare = {
        ...profile,
        panel: undefined,
        records: profile.records.map((r) => ({ ...r, panel: undefined })),
      };
      expect(AnalysisProfile.decode(JSON.parse(golden), "$")).toEqual(bare);
    }
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testThePanelEncodesAsAnAddition
  it("encodes the panel as an addition under panel keys", () => {
    const text = swiftJSONString(AnalysisProfile.encode(ecIteNds32), { sortedKeys: true });
    const object = JSON.parse(text) as Record<string, unknown>;
    const panel = object.panel as { built_in: { section: string }[] };
    expect(panel.built_in.map((v) => v.section)).toEqual([
      "interfaces",
      "post_codes",
      "strings",
      "status_codes",
    ]);
    const record = (object.records as { panel: Record<string, unknown> }[])[0]?.panel;
    expect(record?.symbol).toBe("bolt");
    expect(record?.order).toBe(0);
    expect(record?.replaces).toBeUndefined();
    expect(AnalysisProfile.decode(JSON.parse(text), "$")).toEqual(ecIteNds32);
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testGroupingAndValueSummariesAreAnAddition
  it("encodes grouping and value summaries only where set, and reads JSON from before them", () => {
    const host = recordOf("host_commands");
    expect(host.groupBy).toBe("ports");
    expect(Object.keys(ProfileRecord.column(host, "ports")?.valueSummaries ?? {}).sort()).toEqual([
      "60/64",
      "62/66",
      "68/6C",
    ]);
    expect(recordOf("smbus_peers").groupBy).toBe("channel");

    const object = encodeJSON(ProfileRecord.encode(host));
    expect(object.group_by).toBe("ports");
    // What a record covers is its note, not the profile's.
    expect(object.header).toBeUndefined();
    const columns = object.columns as Record<string, unknown>[];
    const ports = columns.find((c) => c.id === "ports");
    expect(Object.keys(ports?.value_summaries as object).length).toBe(3);
    const mode = columns.find((c) => c.id === "mode");
    // Omitted when there are none.
    expect(mode?.value_summaries).toBeUndefined();
    expect(ProfileRecord.decode(object, "$")).toEqual(host);

    const flat = encodeJSON(ProfileRecord.encode(recordOf("ec_ram")));
    expect(flat.group_by).toBeUndefined();

    const old =
      '{"id":"r","title":"R","summary":"s","unanswered_gate":true,"key":["a"],' +
      '"columns":[{"id":"a","title":"A","kind":"enum","required":true,"values":["x"],"summary":"a"}]}';
    const read = ProfileRecord.decode(JSON.parse(old), "$");
    expect(read.groupBy).toBeUndefined();
    expect(read.columns[0]?.valueSummaries).toBeUndefined();
    expect(read.columns[0]?.valueTitles).toBeUndefined();
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testLabelsGroupsAndBranchTitles
  it("gives every EC record a label, GPIO a group, and the grouped records branch titles", () => {
    for (const record of ecIteNds32.records) {
      const label = ProfileRecord.column(record, "label");
      expect(label, record.id).toBeDefined();
      expect(label?.kind).toBe("text");
      expect(label?.required).toBe(false);
      expect(record.key).not.toContain("label");
    }
    expect(ProfileRecord.column(recordOf("gpio"), "group")?.values).toEqual([
      "power",
      "chipset",
      "input",
      "indicator",
      "usb",
      "other",
    ]);
    expect(recordOf("gpio").groupBy).toBe("group");
    expect(recordOf("irq_map").groupBy).toBe("enabled_by_firmware");
    expect(ProfileRecord.column(recordOf("irq_map"), "enabled_by_firmware")?.valueTitles).toEqual({
      true: "Enabled",
      false: "Not enabled",
    });
    expect(recordOf("ec_ram").groupBy).toBeUndefined();
    expect(recordOf("eflash_area").groupBy).toBeUndefined();
    const host = recordOf("host_commands");
    expect(ProfileRecord.column(host, "ports")?.valueTitles).toEqual({
      "60/64": "Legacy 8042 port",
      "62/66": "ACPI EC",
      "68/6C": "OEM channel",
    });
    const object = encodeJSON(ProfileRecord.encode(host));
    const ports = (object.columns as Record<string, unknown>[]).find((c) => c.id === "ports");
    expect(Object.keys(ports?.value_titles as object).length).toBe(3);
    expect(ProfileRecord.decode(object, "$")).toEqual(host);
  });

  // MARK: - The Code panel

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testUEFIShowsItsBuiltInSections
  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.BuiltInSectionsAll
  it("shows UEFI's built-in sections", () => {
    expect(BuiltInSection.allCases.every((section) => AnalysisProfile.shows(uefi, section))).toBe(
      true
    );
    expect(uefi.records.find((r) => r.id === "interfaces")?.panel?.replaces).toBe("interfaces");
    expect(uefi.records.find((r) => r.id === "post_codes")?.panel?.replaces).toBe("post_codes");
    // uefi's records are the panel's own sections.
    expect(AnalysisProfile.addedPanelRecords(uefi)).toEqual([]);
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheECHidesInterfacesAndPOSTCodesAndShowsItsRecords
  it("hides interfaces and POST codes for an EC and shows its records", () => {
    const ec = ecIteNds32;
    expect(AnalysisProfile.shows(ec, "interfaces")).toBe(false);
    expect(AnalysisProfile.shows(ec, "post_codes")).toBe(false);
    expect(AnalysisProfile.shows(ec, "strings")).toBe(false);
    expect(AnalysisProfile.shows(ec, "status_codes")).toBe(false);
    for (const section of ["functions", "search"] as const) {
      expect(AnalysisProfile.shows(ec, section), section).toBe(true);
    }
    expect(AnalysisProfile.addedPanelRecords(ec).map((r) => r.id)).toEqual([
      "irq_map",
      "host_commands",
      "ec_ram",
      "smbus_peers",
      "gpio",
      "eflash_area",
    ]);
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testPanelOrdersAreDistinctPerProfile
  it("gives each profile's panel sections distinct orders and a symbol", () => {
    for (const profile of catalogue) {
      const orders = profile.records.flatMap((r) => (r.panel ? [r.panel.order] : []));
      expect(new Set(orders).size, profile.id).toBe(orders.length);
      expect(
        profile.records.every((r) => (r.panel?.symbol ?? "") !== ""),
        profile.id
      ).toBe(true);
    }
  });

  // MARK: - Record tables

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testTheECRecordsHaveTables
  it("gives every EC record a table that holds together", () => {
    const ec = ecIteNds32;
    expect(ec.version).toBe(3);
    const ids = new Set(ec.records.map((r) => r.id));
    for (const record of ec.records) {
      expect(record.columns.length, record.id).toBeGreaterThan(0);
      expect(record.key.length, record.id).toBeGreaterThan(0);
      expect(new Set(record.columns.map((c) => c.id)).size, record.id).toBe(record.columns.length);
      for (const key of record.key) {
        const column = ProfileRecord.column(record, key);
        expect(column, `${record.id}.${key}`).toBeDefined();
        expect(column?.kind, `${record.id}.${key}`).not.toBe("computed");
      }
      for (const column of record.columns) {
        // Common fields are not declared.
        expect(["status", "note", "confidence"]).not.toContain(column.id);
        if (column.kind === "ref" || column.of === "ref") {
          expect(ids.has(column.ref ?? ""), `${record.id}.${column.id}`).toBe(true);
        }
        if (column.kind === "list") expect(column.of, `${record.id}.${column.id}`).toBeDefined();
        if (column.kind === "enum") {
          expect(column.values?.length ?? 0, `${record.id}.${column.id}`).toBeGreaterThan(0);
        }
        if (column.kind === "computed") {
          expect(column.compute).toBeDefined();
          expect(column.required).toBe(false);
        }
        if (column.kind === "rows") expect(column.columns?.length ?? 0).toBeGreaterThan(0);
        if (column.pattern !== undefined)
          expect(() => new RegExp(column.pattern ?? "")).not.toThrow();
      }
    }
    const ram = recordOf("ec_ram");
    expect(ram.parameters.ec_ram_base).toBe("0x80400");
    // The 8051 firmwares place the window themselves: no base of the NDS32's.
    expect(ecIte8051.records.find((r) => r.id === "ec_ram")?.parameters).toEqual({});
    expect(ProfileRecord.column(ram, "address")?.compute).toBe("ec_ram_address");
    expect(recordOf("host_commands").key).toEqual(["ports", "cmd", "sub", "mode"]);
    expect(ProfileRecord.column(recordOf("host_commands"), "ec_ram")?.ref).toBe("ec_ram");
    expect(ProfileRecord.column(recordOf("eflash_area"), "host_commands")?.ref).toBe(
      "host_commands"
    );
    expect(ProfileRecord.column(recordOf("smbus_peers"), "address_8bit")?.compute).toBe(
      "smbus_address_8bit"
    );
    // Records are no longer subsections.
    expect(ec.inapplicableTools.some((t) => t.hint.includes("###"))).toBe(false);
    // UEFI's records have no table.
    expect(uefi.records.every((r) => r.columns.length === 0 && r.key.length === 0)).toBe(true);
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testColumnsEncodeAndDecode
  it("encodes columns in snake case, round-trips them, and gives a tableless record no table keys", () => {
    const text = swiftJSONString(AnalysisProfile.encode(ecIteNds32));
    const object = JSON.parse(text) as Record<string, unknown>;
    const records = object.records as Record<string, unknown>[];
    const smbus = records.find((r) => r.id === "smbus_peers");
    expect(smbus?.key).toEqual(["channel", "address"]);
    const columns = smbus?.columns as Record<string, unknown>[];
    const address = columns.find((c) => c.id === "address");
    expect(address?.note_for).toEqual(["runtime", "mailbox"]);
    expect(address?.kind).toBe("int");
    expect(address?.max).toBe(0x7f);
    const commands = columns.find((c) => c.id === "commands");
    expect(commands?.optional_when).toEqual({ address: ["runtime", "mailbox"] });
    expect(AnalysisProfile.decode(JSON.parse(text), "$")).toEqual(ecIteNds32);
    const plain = encodeJSON(AnalysisProfile.encode(uefi));
    for (const record of plain.records as Record<string, unknown>[]) {
      expect(record.columns).toBeUndefined();
      expect(record.key).toBeUndefined();
      expect(record.parameters).toBeUndefined();
    }
  });

  // @upstream Packages/AnalysisProfiles/Tests/AnalysisProfilesTests/AnalysisProfileTests.swift#AnalysisProfileTests.testARecordWithoutColumnsDecodes
  it("reads a record written before tables", () => {
    const old = '{"id":"gpio","title":"GPIO","summary":"Pins.","unanswered_gate":true}';
    const record = ProfileRecord.decode(JSON.parse(old), "$");
    expect(record.id).toBe("gpio");
    expect(record.columns).toEqual([]);
    expect(record.key).toEqual([]);
    expect(record.parameters).toEqual({});
  });
});
