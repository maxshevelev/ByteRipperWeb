import { describe, expect, it } from "vitest";
import { find, tagBytes } from "@/firmware/me/bytes";
import {
  type CleaningOutcome,
  type CleaningStage,
  cleanMeRegion,
  isMeRegionClean,
  isUnproven,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { crc16, put16, put32 } from "@/firmware/me/cleaning/mfsBuilder";
import { type CleaningRefusal, CleaningRefused } from "@/firmware/me/cleaning/refusal";
import {
  configurationStreamFiles,
  type MFSConfigRecord,
} from "@/firmware/me/models/fileSystemFacts";
import {
  FLOG,
  factoryRegion,
  file,
  INTEL,
  OEM,
  PSVN,
  UEP,
  usedRegion,
} from "@/firmware/me/testing/meCleaningRegions";
import { oemStream, runningFiles, sensors } from "@/firmware/me/testing/meSensorFiles";

function applied(outcome: CleaningOutcome, region: Uint8Array): Uint8Array {
  const out = region.slice();
  for (const write of outcome.writes) out.set(write.bytes, write.offset);
  return out;
}

function refusal(region: Uint8Array): CleaningRefusal | undefined {
  try {
    cleanMeRegion(region, undefined);
    return undefined;
  } catch (error) {
    if (error instanceof CleaningRefused) return error.refusal;
    throw error;
  }
}

/** Whole regions compared: a matcher's own diff of 139 KB is minutes long. */
const same = (one: Uint8Array, two: Uint8Array) =>
  one.length === two.length && one.every((byte, at) => byte === two[at]);

describe("Clean ME Region", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAUsedRegionReturnsToTheFactoryBytes
  it.each([
    [12, 0],
    [13, 1],
    [13, 0x11],
    [14, 2],
  ])("returns a used region of CSME %i, platform %i, to the factory bytes", (major, platform) => {
    const factory = factoryRegion(major, platform);
    const used = usedRegion(factory, major, platform);
    const before = used.slice();
    const outcome = cleanMeRegion(used, undefined);
    expect(outcome.major).toBe(major);
    expect(outcome.areas).toEqual(["MFS", "FLOG", "IVBP", "PSVN", "UEP"]);
    expect(same(applied(outcome, used), factory)).toBe(true);
    expect(isUnproven(outcome)).toBe(major === 13);
    // The bytes given are the document's: the cleaning answers with writes alone.
    expect(same(used, before)).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheMarksBeforePSVNAreErasedOn11
  it("erases the marks before PSVN on 11", () => {
    const factory = factoryRegion(11, 0);
    const used = usedRegion(factory, 11, 0);
    for (const distance of [0x7d, 0x57]) {
      used.fill(0x5a, PSVN - distance, PSVN - distance + 5);
    }
    expect(same(applied(cleanMeRegion(used, undefined), used), factory)).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testACleanedRegionIsClean
  it("finds nothing to do in a cleaned region", () => {
    expect(refusal(factoryRegion(14, 2))).toEqual({ kind: "alreadyClean" });
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testIsCleanTellsAUsedRegionFromAFactoryOne
  it("tells a used region from a factory one", () => {
    const clean = factoryRegion(12, 0);
    const used = clean.slice();
    used[FLOG] = 0;
    expect(isMeRegionClean(clean)).toBe(true);
    expect(isMeRegionClean(used)).toBe(false);
    expect(isMeRegionClean(new Uint8Array(0x1000).fill(0xff))).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAConfigurationStreamsFilesHaveTheirWholePaths
  it("gives a configuration stream's files their whole paths", () => {
    const record = (name: string, isFolder = false): MFSConfigRecord => ({
      name,
      isFolder,
      size: isFolder ? 0 : 1,
      offset: 0,
      unixRights: 0,
      integrityProtection: false,
      encryptionProtection: false,
      antiReplayProtection: false,
      oemConfigurable: false,
      mcaConfigurable: false,
      reserved: 0,
      ownerUserID: 0,
      ownerGroupID: 0,
    });
    const records = [
      record("home", true),
      record("amt", true),
      record("acl", true),
      record("tnf0"),
      record("..", true),
      record("wol"),
      record("..", true),
      record("mca", true),
      record("eom"),
      record("..", true),
      record("..", true),
    ];
    expect(configurationStreamFiles({ owningFile: 7, records }).map((one) => one.path)).toEqual([
      "/home/amt/acl/tnf0",
      "/home/amt/wol",
      "/home/mca/eom",
    ]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheStagesAreToldInOrder
  it("tells the stages in order", () => {
    const used = factoryRegion(12, 0);
    used[FLOG] = 0;
    const stages: CleaningStage[] = [];
    cleanMeRegion(used, undefined, (stage) => stages.push(stage));
    expect(stages).toEqual(["checking", "erasing", "buildingMFS", "comparing"]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheOffsetsAreThoseOfTheBytesGiven
  it("counts the offsets from the bytes given", () => {
    const padded = (region: Uint8Array) => {
      const out = new Uint8Array(0x3000 + region.length).fill(0xff);
      out.set(region, 0x3000);
      return out;
    };
    const factory = factoryRegion(14, 2);
    const image = padded(usedRegion(factory, 14, 2));
    expect(same(applied(cleanMeRegion(image, undefined), image), padded(factory))).toBe(true);
  });

  /** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.cleaned */
  const cleaned = (major: number, platform: number, oem: Uint8Array, running: number[]) => {
    const built = [file(6, INTEL), file(7, oem)];
    const factory = factoryRegion(major, platform, { files: built });
    const used = usedRegion(factory, major, platform, [...built, ...runningFiles(major, running)]);
    return applied(cleanMeRegion(used, undefined), used);
  };

  // The board's own sensor configuration survives, and nothing else of file 7 moves.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheRunningSensorConfigurationIsKept
  it.each([
    [12, 0],
    [14, 2],
  ])("keeps the running sensor configuration of CSME %i", (major, platform) => {
    const running = sensors(150, 2);
    const expected = factoryRegion(major, platform, {
      files: [file(6, INTEL), file(7, oemStream(major, running))],
    });
    const oem = oemStream(major, sensors(150, 1));
    expect(same(cleaned(major, platform, oem, running), expected)).toBe(true);
  });

  // Another length or another form is not put in the built one's place.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testASensorConfigurationOfAnotherFormIsLeftAsBuilt
  it.each([
    [12, 0],
    [14, 2],
  ])("leaves a sensor configuration of another form as built, CSME %i", (major, platform) => {
    const oem = oemStream(major, sensors(150, 1));
    const expected = factoryRegion(major, platform, { files: [file(6, INTEL), file(7, oem)] });
    for (const running of [sensors(140, 2), sensors(160, 2), sensors(150, 2, 0x14), [5, 0]]) {
      expect(same(cleaned(major, platform, oem, running), expected), `${running.length}`).toBe(
        true
      );
    }
  });

  // @web-only two guards upstream's tests leave without a case of their own
  it("leaves the built sensor configuration for a copy cut short, and for a file of the name elsewhere", () => {
    const cut = oemStream(14, sensors(150, 1));
    const kept = [file(6, INTEL), file(7, cut)];
    const short = sensors(150, 2).slice(0, 50);
    expect(same(cleaned(14, 2, cut, short), factoryRegion(14, 2, { files: kept }))).toBe(true);

    // `/home/INTC_pdt`, after `/home/ish_srv` is left: the records' names changed about.
    const moved = oemStream(12, sensors(150, 1));
    const record = (at: number) => 4 + at * 28;
    const names = moved.slice(record(3), record(3) + 28);
    moved.set(tagBytes("other"), record(3));
    moved.fill(0, record(3) + 5, record(3) + 12);
    moved.set(names, record(5));
    expect(
      same(
        cleaned(12, 0, moved, sensors(150, 2)),
        factoryRegion(12, 0, { files: [file(6, INTEL), file(7, moved)] })
      )
    ).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testWhatCannotBeCarriedOverIsRefused
  it("refuses what cannot be carried over", () => {
    const factory = factoryRegion(14, 2);
    expect(refusal(usedRegion(factory, 14, 2, [file(6, INTEL), file(9, [1])]))).toEqual({
      kind: "noOEMConfiguration",
    });
    expect(refusal(usedRegion(factory, 14, 2, [file(7, OEM), file(9, [1])]))).toEqual({
      kind: "damagedFileSystem",
    });
    const updated = factoryRegion(14, 2, { named: null });
    expect(refusal(usedRegion(updated, 14, 2))).toEqual({ kind: "foreignIntelConfiguration" });
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testWhatIsNotWorkedOutIsRefused
  it("refuses what is not worked out", () => {
    expect(refusal(new Uint8Array(0x4000).fill(0xff))).toEqual({ kind: "noFileSystem" });
    const later = factoryRegion(20, 0x12);
    expect(refusal(usedRegion(later, 20, 0x12))).toEqual({ kind: "unsupported", major: 20 });
    const variant = factoryRegion(14, 5);
    expect(refusal(usedRegion(variant, 14, 5))).toEqual({ kind: "unknownVariant", major: 14 });
    // UEP laid out otherwise: its checksum does not end where the rule says.
    const region = usedRegion(factoryRegion(14, 2), 14, 2);
    region[UEP + 0x100] = (region[UEP + 0x100] ?? 0) ^ 0x10;
    expect(refusal(region)).toEqual({ kind: "unknownVariant", major: 14 });
  });

  // @web-only guards upstream's tests leave without a case of their own
  it("refuses a damaged file 6, a volume cut short, and bits it does not know in UEP", () => {
    const used = usedRegion(factoryRegion(14, 2), 14, 2);
    const damaged = used.slice();
    const intel = find(damaged, INTEL.slice(0, 32), 0, damaged.length);
    // Its second chunk marked free in the page's table: the chain ends early. Told as damage, not
    // as another build's file, which the digest of what is left would say.
    const page = intel - (intel % 0x2000);
    damaged[page + 18 + (intel - page - 18 - 122) / 66 + 1] = 0xff;
    expect(refusal(damaged)).toEqual({ kind: "damagedFileSystem" });

    const short = used.slice();
    const entry = find(short, tagBytes("MFS\0"), 0, 0x2000);
    put32(short, entry + 12, 0x16000);
    expect(refusal(short)).toEqual({ kind: "unknownVariant", major: 14 });

    const unsigned = used.slice();
    const tag = Uint8Array.of(0x01, 0x62, 0x4f, 0x72);
    for (let at = find(unsigned, tag, 0x4000, 0x1c000); at >= 0; ) {
      unsigned[at] = 0;
      at = find(unsigned, tag, at + 4, 0x1c000);
    }
    expect(refusal(unsigned)).toEqual({ kind: "noFileSystem" });

    const other = usedRegion(factoryRegion(13, 1), 13, 1);
    other[UEP + 0x7c] = (other[UEP + 0x7c] ?? 0) | 0x10;
    put16(other, UEP + 4, crc16(other.subarray(UEP + 6, UEP + 0x308)));
    expect(refusal(other)).toEqual({ kind: "unknownVariant", major: 13 });
  });

  // CSME 15 and later keep no configuration in the volume, so the empty one is the factory's.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testANewerVolumeIsLeftEmpty
  it("leaves a newer volume empty", () => {
    const factory = factoryRegion(15, 4, { files: [] });
    const used = usedRegion(factory, 15, 4, [file(9, [1, 2, 3])]);
    expect(same(applied(cleanMeRegion(used, undefined), used), factory)).toBe(true);
  });
});
