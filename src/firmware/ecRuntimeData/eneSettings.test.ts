import { describe, expect, it } from "vitest";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { ecChipData, readECChipData } from "@/firmware/ecRuntimeData/ecChipData";
import { ECAreaKind } from "@/firmware/ecRuntimeData/ecRuntimeData";
import {
  type ENESettings,
  eneSettingsAreas,
  eneSettingsOf,
  ENESettingsLayout as Layout,
  readENESettings,
} from "@/firmware/ecRuntimeData/eneSettings";
import { eneSettingsReport } from "@/firmware/ecRuntimeData/eneSettingsReport";
import { chipRead, eneImage } from "@/firmware/testing/ecImages";

/**
 * Ported from `ENESettingsTests.swift`: the settings ring of the ENE KB9542 firmware FDQ51, on
 * made reads and on the ones of the folder `EC_CHIP_READS`.
 */

/**
 * The record of the LA-J521P whose rail protection tripped.
 *
 * @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.tripped
 */
const TRIPPED: readonly number[] = [
  ...[0x5a, 0xa5, 0, 0, 0x01, 0x1b, 0, 0, 0x04, 0, 0, 0, 0x10, 0x41, 0x03, 0x01],
  ...[0x02, 0, 0x01, 0, 0, 0x10, 0, 0x02, 0x41, 0x01, 0x01, 0, 0, 0],
];

type Records = Readonly<Record<number, readonly number[]>>;

/** Writes the ring into `data`: every slot `fill`, then the records, their slots' rest 00. */
function putRing(data: Uint8Array, records: Records, fill = 0): Uint8Array {
  data.fill(fill, Layout.records, Layout.hostData);
  for (const [slot, record] of Object.entries(records)) {
    const at = Layout.records + Number(slot) * Layout.slotSize;
    data.fill(0, at, at + Layout.slotSize);
    data.set(record, at);
  }
  return data;
}

/** @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.settings */
const settings = (records: Records = {}, { fill = 0, known = true } = {}): ENESettings =>
  eneSettingsOf(putRing(new Uint8Array(Layout.chipSize).fill(0xff), records, fill), known);

const report = (read: ENESettings) => eneSettingsReport(read, "en");

/** @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.rows */
const rows = (read: ENESettings): Record<string, string[]> =>
  Object.fromEntries(report(read).values.map((one) => [one.name, [one.contents, one.meaning]]));

const count = (read: ENESettings, state: string) =>
  read.slots.filter((slot) => slot === state).length;

const LEFT = "Not written with this shutdown reason; left from an earlier shutdown";

describe("the settings of an ENE KB9542", () => {
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testTheRecordInForce
  it("reads the record in force", () => {
    const read = settings({ 8: TRIPPED });
    expect(read.candidates.map((one) => one.slot)).toEqual([8]);
    expect(count(read, "cleared")).toBe(15);
    expect(read.record?.slot).toBe(8);
    expect(read.record?.railTripAndLatch).toBe(true);
    const shown = rows(read);
    expect(shown["Settings records"]).toEqual(["Slot 8 at 0x27400", "The record in force"]);
    expect(shown["Last power-on"]).toEqual(["0x01", "Power button"]);
    expect(shown["Last forced shutdown"]).toEqual(["0x1B", "Rail protection tripped"]);
    expect(shown["Byte stored with the shutdown"]).toEqual(["0x00", LEFT]);
    expect(shown["Reset cause"]).toEqual(["0x04", "Meaning not decoded"]);
    expect(shown["Input latch"]).toEqual(["0x01", "Set: the EC refuses to power on"]);
    expect(report(read).note).toBeDefined();
  });

  // A review's rows stand in the window the code sees the page through, at the first slot.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testAValueNamesItsReviewRowAndItsOwnAddress
  it("names a value's review row and its own address", () => {
    const { values, eventLog } = report(settings({ 8: TRIPPED }));
    const shutdown = values.find((one) => one.name === "Last forced shutdown");
    expect(shutdown?.address).toBe(0x27405);
    expect(shutdown?.row).toBe(0x3005);
    expect(values.find((one) => one.kind === ECAreaKind.settingsRecords)?.row).toBe(0x3000);
    expect(values.find((one) => one.kind === ECAreaKind.hostData)?.row).toBe(0x3800);
    expect(eventLog).toBeUndefined();
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testClearedAndErasedAreTwoStates
  it("tells a cleared ring from an erased one", () => {
    expect(rows(settings())["Settings records"]).toEqual([
      "No valid record",
      "The EC starts with its defaults",
    ]);
    const erased = settings({}, { fill: 0xff });
    expect(rows(erased)["Settings records"]).toEqual([
      "No valid record (erased)",
      "Erased, and not written by the EC since: the EC starts with its defaults",
    ]);
    expect(eneSettingsAreas(erased).map((area) => area.erased)).toEqual([true, true]);
    expect(rows(erased)["Input latch"]).toBeUndefined();
  });

  // The EC takes none of several: their bytes are shown, and nothing of them is read.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testMoreThanOneValidSlot
  it("reads none of several valid slots", () => {
    const read = settings({ 3: TRIPPED, 4: TRIPPED });
    expect(read.record).toBeUndefined();
    expect(rows(read)["Settings records"]).toEqual([
      "Slots 3, 4",
      "More than one valid record: the EC ignores them and starts with its defaults",
    ]);
    const ring = report(read).values.find((one) => one.kind === ECAreaKind.settingsRecords);
    expect(ring?.explanation.filter((one) => one.includes("5A A5 00 00 01 1B")).length).toBe(2);
    expect(rows(read)["Last power-on"]).toBeUndefined();
    expect(report(read).note).toBeUndefined();
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testWrittenBytesWithoutTheHeader
  it("tells written bytes without the header", () => {
    expect(settings({ 5: [0x5a, 0x00, 0x01] }).slots[5]).toBe("other");
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testReasonsNoReviewExplainsAndTheCountdownBit
  it("says what no review explains, and the countdown bit", () => {
    const record = [...TRIPPED];
    record[Layout.powerOnReason] = 0x33;
    record[Layout.shutdownReason] = 0x8a;
    record[Layout.shutdownByte] = 0x46;
    record[Layout.inputLatch] = 7;
    const read = settings({ 0: record });
    const shown = rows(read);
    expect(shown["Last power-on"]).toEqual(["0x33", "Meaning not decoded"]);
    expect(shown["Last forced shutdown"]).toEqual(["0x8A", "Battery too hot"]);
    expect(read.record?.restartCountdownRan).toBe(true);
    // None with bit 7.
    expect(shown["Byte stored with the shutdown"]).toEqual(["0x46", LEFT]);
    expect(shown["Input latch"]).toEqual(["0x07", "A value the firmware never writes"]);
    record[Layout.shutdownReason] = 0x0a;
    expect(rows(settings({ 0: record }))["Byte stored with the shutdown"]).toEqual([
      "0x46",
      "EC RAM byte stored with this shutdown reason",
    ]);
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testAnUnknownBuildsMeaningsAreProbable
  it("calls an unknown build's meanings probable", () => {
    const read = settings({ 8: TRIPPED }, { known: false });
    expect(rows(read).Board?.[1]).toBe("An unknown build, told by its project name");
    expect(rows(read)["Last forced shutdown"]?.[1]).toBe("Rail protection tripped (probably)");
    expect(report(read).note).toBeUndefined();
  });

  // The computer's own data is named, and nothing of it is in the words.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testTheHostDataIsNotShown
  it("does not show the host data", () => {
    const data = new Uint8Array(Layout.chipSize).fill(0x51, Layout.hostData);
    const { values } = report(eneSettingsOf(data, true));
    expect(values.find((one) => one.kind === ECAreaKind.hostData)?.contents).toBe("8 × 256 bytes");
    for (const value of values) {
      const words = [value.contents, value.meaning, ...value.explanation].join("");
      expect(words).not.toMatch(/51 51|QQ/);
    }
  });
});

describe("a made chip read of an ENE image", () => {
  // @web-only upstream's reads of whole chips are real ones; this runs everywhere
  it("is read as the project's alone, and whole", () => {
    const data = putRing(eneImage(Layout.chipSize, "FDQ51"), { 8: TRIPPED });
    const firmware = ecFirmwareOf(data);
    if (firmware === undefined) throw new Error("not an EC image");
    const found = ecChipData(data, firmware);
    if (found?.kind !== "ene") throw new Error("no settings read");
    expect(found.settings.record?.slot).toBe(8);
    // Told by its project name and the place of its records alone.
    expect(found.settings.isKnownBuild).toBe(false);

    const longer = new Uint8Array(data.length + 0x100).fill(0x5a);
    longer.set(data);
    expect(readECChipData(longer, firmware.sha256)?.kind).toBe("ene");
    expect(readECChipData(data, "0".repeat(64))).toBeUndefined();
    expect(readENESettings(data.subarray(0, Layout.hostData), firmware)).toBeUndefined();

    const other = putRing(eneImage(Layout.chipSize, "GDP53"), { 8: TRIPPED });
    const project = ecFirmwareOf(other);
    expect(project && ecChipData(other, project)).toBeUndefined();
  });
});

const tripped = chipRead("ENE_KB9542_160KB_CRC32_0x8EE06EAC-alienwaredump.bin");
const erased = chipRead("EC_ENE.bin");
const another = chipRead("KB9540_160KB_CRC32_0x70EEE0F9.orig.bin");

/** @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.real */
function real(data: Uint8Array | undefined) {
  const firmware = data && ecFirmwareOf(data);
  if (data === undefined || firmware === undefined) throw new Error("no read");
  return { data, firmware };
}

describe("the reads at hand", () => {
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testTheReadOfTheTrippedBoard
  it.skipIf(tripped === undefined)("reads the tripped board's", () => {
    const { data, firmware } = real(tripped);
    const read = readENESettings(data, firmware);
    if (read === undefined) throw new Error("no settings read");
    expect(read.isKnownBuild).toBe(true);
    expect(read.candidates.map((one) => one.slot)).toEqual([8]);
    expect(count(read, "cleared")).toBe(15);
    expect(read.record?.raw.slice(0, Layout.recordSize)).toEqual(TRIPPED);
    // A dump going on, another module, one cut short.
    const longer = new Uint8Array(data.length + 0x100).fill(0x5a);
    longer.set(data);
    expect(readECChipData(longer, firmware.sha256)?.kind).toBe("ene");
    expect(readECChipData(data, "0".repeat(64))).toBeUndefined();
    expect(readENESettings(data.subarray(0, 0x27800), firmware)).toBeUndefined();
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testTheErasedRead
  it.skipIf(erased === undefined)("reads the erased one", () => {
    const { data, firmware } = real(erased);
    const read = readENESettings(data, firmware);
    expect(read?.isKnownBuild).toBe(true);
    expect(read?.slots.every((slot) => slot === "erased")).toBe(true);
  });

  // The same chip on another board keeps a ring no review has read.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ENESettingsTests.swift#ENESettingsTests.testAnotherProjectIsNotRead
  it.skipIf(another === undefined)("does not read another project's", () => {
    const { data, firmware } = real(another);
    expect(ecChipData(data, firmware)).toBeUndefined();
  });
});
