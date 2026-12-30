import { describe, expect, it } from "vitest";
import {
  convertedSettings,
  rebuiltSettings,
  SettingsNotRebuilt,
  settingsRows,
} from "@/firmware/me/cleaning/oemSettingsFile";
import { bundledIntelConfigurations } from "@/firmware/me/data/intelConfigurations";
import type { MFSLowLevelFile } from "@/firmware/me/fileSystem/mfs";
import {
  homeFiles,
  le,
  type NamedSetting,
  named,
  numbered,
  type RunningFile,
} from "@/firmware/me/testing/meSettingsFiles";

/**
 * File 7 of CSME 11–14 written anew: for another file 6, and from the running files.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests
 */
const list = (...rows: [id: number, options: number, value: number[]][]) =>
  numbered(rows.map(([id, options, value]) => ({ id, options, value })));

const values = (stream: Uint8Array | undefined, major: number) => {
  const rows = stream === undefined ? undefined : settingsRows(stream, major);
  if (rows === undefined) throw new Error("the list does not read");
  return Object.fromEntries(
    rows.filter((row) => !row.isFolder).map((row) => [row.key, [...row.value]])
  );
};

const converted = (oem: Uint8Array, old: Uint8Array, own: Uint8Array, major: number) =>
  convertedSettings(oem, old, own, major)?.stream;

const rules = (list: readonly (readonly [number, number])[], access = 0x0c) =>
  list.flatMap(([number, value]) => [...le(number, 4), ...le(access, 3), 4, ...le(value, 4)]);

const RULES = 0x1009_0100;

/** What is made, or nothing where the running files do not give it. */
function unlessNotRebuilt<T>(make: () => T): T | undefined {
  try {
    return make();
  } catch (error) {
    if (error instanceof SettingsNotRebuilt) return undefined;
    throw error;
  }
}

describe("file 7 for another file 6", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testAnOEMsSettingWithoutAPlaceIsNamed
  it("names an OEM's setting without a place", () => {
    const dropped = (oem: Uint8Array, old: Uint8Array, own: Uint8Array) =>
      convertedSettings(oem, old, own, 14)?.dropped;
    const old = list([1, 1, [1]], [2, 1, [2]], [3, 1, [3]]);
    const oem = list([1, 1, [1]], [2, 1, [2]], [3, 1, [8]]);
    // 2 was at Intel's default.
    expect(dropped(oem, old, list([1, 1, [1]], [3, 1, [3]]))).toEqual([]);
    expect(dropped(oem, old, list([1, 1, [1]], [2, 1, [2]]))).toEqual(["3"]);
    // Not the OEM's any more.
    expect(dropped(oem, old, list([1, 1, [1]], [2, 1, [2]], [3, 0, [3]]))).toEqual(["3"]);
    const file = (...of: [number, number][]) => list([RULES, 1, rules(of)]);
    const own = file([6, 0], [999, 0]);
    expect(dropped(file([6, 0], [7, 5]), file([6, 0], [7, 1]), own)).toEqual(["10090100"]);
    expect(dropped(file([6, 4], [7, 1]), file([6, 0], [7, 1]), own)).toEqual([]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testListsOfTwoKindsAreNotMatched
  it("does not match lists of two kinds", () => {
    const one = (id: number, value: number) => list([id, 1, [value]]);
    expect(
      converted(one(0x1000_0001, 9), one(0x1000_0001, 1), one(0x1100_0001, 1), 14)
    ).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testEveryFileOfTheCatalogueReads
  it("reads every file of the catalogue", () => {
    for (const file of bundledIntelConfigurations()) {
      const isNamed = String.fromCharCode(...file.subarray(4, 8)) === "home";
      expect(settingsRows(file, isNamed ? 12 : 14)).toBeDefined();
    }
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testTheOEMsValuesGoOverAndTheDefaultsAreTheNewOnes
  it.each([13, 14])("carries the OEM's values over the new defaults, CSME %i", (major) => {
    const old = list([1, 1, [1]], [2, 1, [2]], [3, 0, [3]], [4, 1, [4]]);
    const own = list([1, 1, [1, 1]], [2, 1, [2, 2]], [3, 0, [3, 3]], [5, 1, [5]]);
    const oem = list([1, 1, [1]], [2, 1, [9]], [4, 1, [8]]);
    expect(converted(oem, old, own, major)).toEqual(list([1, 1, [1, 1]], [2, 1, [9]], [5, 1, [5]]));
    expect(converted(oem, old, old, major)).toEqual(oem);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testNamedFilesAreMatchedByTheirPaths
  it("matches named files by their paths", () => {
    const old = named([
      ["a/x", 1, 0, [1]],
      ["b/x", 1, 0, [2]],
    ]);
    const own = named([
      ["b/x", 1, 0, [3]],
      ["a/y", 1, 0, [4]],
      ["a/x", 1, 0, [5]],
      ["icc/prof7", 1, 0, [6]],
    ]);
    const oem = named([
      ["a/x", 1, 0, [7]],
      ["b/x", 1, 0, [2]],
    ]);
    expect(values(converted(oem, old, own, 12), 12)).toEqual({
      "home/b/x": [3],
      "home/a/y": [4],
      "home/a/x": [7],
      "home/icc/prof7": [],
    });
  });

  // One file holds many settings; its rows also say who may write them, which is the firmware's.
  // 999 is a place not in use, and which are differs between builds.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testTheRulesAreMatchedByTheirNumbers
  it("matches the rules by their numbers", () => {
    const old = rules([
      [0, 1],
      [1, 2],
      [999, 0],
      [3, 4],
    ]);
    const oem = rules([
      [0, 1],
      [1, 7],
      [999, 0],
      [3, 8],
    ]);
    const own = rules(
      [
        [0, 5],
        [1, 6],
        [2, 9],
        [3, 1],
        [4, 4],
      ],
      0x0e
    );
    const expected = rules(
      [
        [0, 5],
        [1, 7],
        [2, 9],
        [3, 8],
        [4, 4],
      ],
      0x0e
    );
    const byPath = (content: number[]) => named([["policy/cfgmgr/cfg_rules", 1, 0, content]]);
    expect(converted(byPath(oem), byPath(old), byPath(own), 12)).toEqual(byPath(expected));
    for (const id of [RULES, 0x1109_0100]) {
      const byID = (content: number[]) => list([id, 1, content]);
      expect(converted(byID(oem), byID(old), byID(own), 14)).toEqual(byID(expected));
    }
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testTheOEMsAccessToARuleGoesOver
  it("carries the OEM's access to a rule over", () => {
    const file = (six: number, seven: number, access = 0x0c) =>
      list([RULES, 1, [...rules([[6, six]]), ...rules([[7, seven]], access)]]);
    expect(converted(file(0, 1, 0x0e), file(0, 1), file(2, 3), 14)).toEqual(file(2, 3, 0x0e));
  });

  // The spare clock profiles stay empty where Intel has filled them since.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testASpareProfileStaysEmpty
  it("leaves a spare profile empty", () => {
    const file = (value: number[]) =>
      named([
        ["icc/prof7", 1, 0, value],
        ["icc/prof0", 1, 0, value],
      ]);
    expect(values(converted(file([]), file([]), file([6]), 11), 11)).toEqual({
      "home/icc/prof7": [],
      "home/icc/prof0": [6],
    });
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testRulesThatDoNotReadAreNotDroppedInSilence
  it("does not drop in silence rules that do not read", () => {
    const good = rules([
      [0, 1],
      [1, 2],
    ]);
    for (const bad of [
      [...good, 0],
      rules([
        [1, 1],
        [1, 2],
      ]),
    ]) {
      const file = (content: number[]) => list([RULES, 1, content]);
      expect(converted(file(bad), file(good), file(good), 13)).toBeUndefined();
    }
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testADamagedListIsNotRead
  it("does not read a damaged list", () => {
    expect(settingsRows(new Uint8Array(0), 12)).toBeUndefined();
    expect(settingsRows(new Uint8Array(4), 12)).toBeUndefined();
    expect(
      settingsRows(Uint8Array.from([...le(0x7fff_ffff, 4), ...le(0, 40)]), 12)
    ).toBeUndefined();
    const stream = list([1, 1, [1, 2]]);
    // Far away, the last byte behind the end, and a value inside the table.
    for (const offset of [0xffff_ffff, 17, 14]) {
      stream.set(le(offset, 4), 8);
      expect(settingsRows(stream, 14), `${offset}`).toBeUndefined();
    }
    const shared = list([1, 1, [1, 2]], [2, 1, [3, 4]]);
    shared.set(le(28, 4), 20);
    expect(settingsRows(shared, 14)).toBeDefined();
    // Values that share bytes.
    expect(settingsRows(shared.subarray(0, shared.length - 1), 14)).toBeUndefined();
    const deep = (count: number) => named([[`${"a/".repeat(count)}x`, 1, 0, [1]]]);
    expect(settingsRows(deep(15), 12)).toBeDefined();
    expect(settingsRows(deep(16), 12)).toBeUndefined();
  });
});

describe("file 7 from the running files", () => {
  const running = (...files: RunningFile[]): MFSLowLevelFile[] =>
    homeFiles(files).map(({ index, content }) => ({ index, content, extents: [], intact: true }));
  const rebuilt = (files: MFSLowLevelFile[], old: Uint8Array, own = old, major = 12) =>
    unlessNotRebuilt(() => rebuiltSettings({ files, old, own, major, platform: 0 }));

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testARunningSettingWithoutAPlaceIsNamed
  it("names a running setting without a place", () => {
    const old = named([
      ["a/x", 1, 0, [1]],
      ["a/y", 1, 0, [1]],
      ["a/z", 1, 0, [1]],
    ]);
    const files = running(["a/x", [2]], ["a/y", [2]], ["a/z", [1]]);
    const result = rebuilt(files, old, named([["a/x", 1, 0, [1]]]));
    expect(result?.dropped).toEqual(["home/a/y"]);
    expect(result?.stream).toEqual(named([["a/x", 1, 0, [2]]]));
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testTheRunningSettingsAreTakenAndTheEnginesStateIsNot
  it("takes the running settings and not the engine's state", () => {
    const intel = named([
      ["icc/prof0", 1, 0, [1]],
      ["icc/prof1", 1, 0, [1]],
      ["icc/dynregs", 1, 0, [2]],
      ["mca/eom", 1, 0, [0]],
      ["mca/own", 0, 0, [3]],
      ["pavp/hdcp_ports", 1, 0x400, [1]],
      ["hci/sysintid1", 1, 0x400, []],
      ["hci/lost", 1, 0x400, [6]],
    ]);
    const result = rebuilt(
      running(
        ["icc/prof0", [9, 9]],
        ["icc/prof1", []],
        ["icc/dynregs", [8]],
        ["mca/eom", [1]],
        ["mca/own", [7]],
        ["pavp/hdcp_ports", undefined],
        ["hci/sysintid1", undefined]
      ),
      intel
    );
    expect(values(result?.stream, 12)).toEqual({
      "home/icc/prof0": [9, 9],
      "home/icc/prof1": [],
      "home/icc/dynregs": [2],
      "home/mca/eom": [0],
      "home/pavp/hdcp_ports": [1],
      "home/hci/sysintid1": [0, 0, 0, 0],
      "home/hci/lost": [6],
    });
    expect(result?.unread).toEqual(["home/pavp/hdcp_ports", "home/hci/sysintid1", "home/hci/lost"]);
    expect(result?.uncertain).toEqual(["home/mca/eom"]);
    expect(result?.isAMTUsed).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testWithoutTheRunningSettingsNothingIsMadeUp
  it("makes nothing up without the running settings", () => {
    const intel = named([
      ["a/x", 1, 0, [1]],
      ["a/y", 1, 0, [1]],
      ["a/z", 1, 0, [1]],
    ]);
    expect(rebuilt([], intel), "no home folder").toBeUndefined();
    expect(rebuilt(running(["a/x", [2]], ["a/y", [2]]), intel), "one is gone").toBeUndefined();
    const whole = running(["a/x", [2]], ["a/y", [2]], ["a/z", [2]]);
    expect(rebuilt(whole, intel)).toBeDefined();
    expect(rebuilt(whole, intel, intel, 14)).toBeUndefined();
    const encrypted = named([["a/x", 1, 0x400, [1]]]);
    expect(rebuilt(running(["a/x", undefined]), encrypted), "nothing reads").toBeUndefined();
  });

  // An empty file is the OEM's choice where that is known of, and otherwise perhaps a lost one.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testAnEmptyFileIsNamedUnlessKnown
  it("names an empty file unless it is known", () => {
    const intel = named([
      ["gpio/csme_pins", 1, 0, [1]],
      ["a/x", 1, 0, [1]],
      ["a/y", 1, 0, []],
    ]);
    const result = rebuilt(running(["gpio/csme_pins", []], ["a/x", []], ["a/y", []]), intel);
    expect(values(result?.stream, 12)).toEqual({
      "home/gpio/csme_pins": [],
      "home/a/x": [1],
      "home/a/y": [],
    });
    expect(result?.unread).toEqual(["home/a/x"]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testWhatTheEngineWritesIntoASettingIsTakenOut
  it("takes out what the engine writes into a setting", () => {
    const paths = ["policy/cfgmgr/cfg_rules", "policy/Bist/auto_config", "amt/rtfd/re.state"];
    const file = (...contents: number[][]) =>
      named(contents.map((content, at): NamedSetting => [paths[at] ?? "", 1, 0, content]));
    const three = (one: number, five: number, last: number) =>
      rules([
        [1, one],
        [5, five],
        [29, last],
      ]);
    const old = file(three(0, 0, 0), [1, 0, 0, 0], [0]);
    const own = file(three(3, 3, 3), [2, 0, 0, 0], [9]);
    const from = (...contents: number[][]) =>
      rebuilt(
        running(...contents.map((content, at): RunningFile => [paths[at] ?? "", content])),
        old,
        own
      );
    const run = from(three(8, 8, 8), [1, 0x80, 0, 0], [0]);
    // The test's mark is no change by the OEM.
    expect(run?.stream).toEqual(file(three(3, 8, 3), [2, 0, 0, 0], [9]));
    // Intel's new default is no sign of AMT.
    expect(run?.isAMTUsed).toBe(false);
    const set = from(three(0, 0, 0), [7, 0x81, 0, 0], [4]);
    expect(set?.stream).toEqual(file(three(3, 3, 3), [7, 1, 0, 0], [9]));
    expect(set?.isAMTUsed).toBe(true);
    expect(set?.uncertain).toEqual([`home/${paths[0]}`]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.testADamagedRunningFileIsNamed
  it("names a damaged running file", () => {
    const intel = named([
      ["a/x", 1, 0, [1]],
      ["a/y", 1, 0, [1]],
    ]);
    const files = running(["a/x", [2]], ["a/y", [3]]).map((one) => ({
      ...one,
      intact: !(one.content.length === 1 && one.content[0] === 3),
    }));
    const result = rebuilt(files, intel);
    expect(values(result?.stream, 12)).toEqual({ "home/a/x": [2], "home/a/y": [1] });
    expect(result?.unread).toEqual(["home/a/y"]);
  });
});
