import { describe, expect, it } from "vitest";
import { find, tagBytes } from "@/firmware/me/bytes";
import {
  type CleaningOutcome,
  type CleaningStage,
  cleanMeRegion,
  isMeRegionClean,
  KEPT_CONFIGURATION,
  NOTHING_GIVEN,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { buildMfsVolume, crc16, put16, put32 } from "@/firmware/me/cleaning/mfsBuilder";
import {
  readSettingsSource,
  SourceUnfit,
  type Unfit,
} from "@/firmware/me/cleaning/oemSettingsSource";
import { type CleaningRefusal, CleaningRefused } from "@/firmware/me/cleaning/refusal";
import { crc16_14 } from "@/firmware/me/crypto/checksum";
import { sha256 } from "@/firmware/me/crypto/digest";
import { efsDataArea, parseEfs } from "@/firmware/me/fileSystem/efs";
import { parseMfs } from "@/firmware/me/fileSystem/mfs";
import { findFptAnchor } from "@/firmware/me/layout/fpt";
import {
  configurationStreamFiles,
  type MFSConfigRecord,
} from "@/firmware/me/models/fileSystemFacts";
import { concat, csme18Volume } from "@/firmware/me/testing/efsVolumes";
import {
  EFS,
  EFS_SIZE,
  END,
  FLOG,
  factoryRegion,
  file,
  INTEL,
  IVBP,
  MFS,
  OEM,
  PSVN,
  sealUEP,
  UEP,
  usedRegion,
} from "@/firmware/me/testing/meCleaningRegions";
import { oemStream, runningFiles, sensors } from "@/firmware/me/testing/meSensorFiles";
import {
  homeFiles,
  intelStream,
  numbered,
  numberedOEM,
  OTHER_VARIANT,
} from "@/firmware/me/testing/meSettingsFiles";

function applied(outcome: CleaningOutcome, region: Uint8Array): Uint8Array {
  const out = region.slice();
  for (const write of outcome.writes) out.set(write.bytes, write.offset);
  return out;
}

/** The app's catalogue left out unless a test asks for it: hashing all of it takes seconds. */
function refusal(
  region: Uint8Array,
  catalogue: readonly Uint8Array[] = []
): CleaningRefusal | undefined {
  try {
    cleanMeRegion(region, undefined, { catalogue });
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
    cleanMeRegion(used, undefined, { progress: (stage) => stages.push(stage) });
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
      isDamaged: false,
      cause: { kind: "unreadable" },
    });
    expect(refusal(usedRegion(factory, 14, 2, [file(7, OEM), file(9, [1])]))).toEqual({
      kind: "damagedFileSystem",
    });
    const updated = factoryRegion(14, 2, { named: null });
    expect(refusal(usedRegion(updated, 14, 2))).toEqual({ kind: "foreignIntelConfiguration" });
    // The old file's digest in a live file does not make it the firmware's.
    const live = [file(6, INTEL), file(7, OEM), file(9, sha256(INTEL))];
    expect(refusal(usedRegion(updated, 14, 2, live))).toEqual({
      kind: "foreignIntelConfiguration",
    });
  });

  // The old file 6 a field update left: the catalogue's goes in its place, and file 7 is written
  // for it.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnotherBuildsFile6IsReplacedFromTheCatalogue
  it("replaces another build's file 6 from the catalogue", () => {
    const stream = (...rows: [number, number][]) =>
      numbered(rows.map(([id, value]) => ({ id, options: 1, value: [value] })));
    const own = stream([1, 5], [2, 6], [3, 7]);
    const factory = factoryRegion(14, 2, {
      files: [file(6, own), file(7, stream([1, 9], [2, 6], [3, 7]))],
      named: own,
    });
    const dump = usedRegion(factory, 14, 2, [
      file(6, stream([1, 1], [2, 2])),
      file(7, stream([1, 9], [2, 2])),
      file(9, [1]),
    ]);
    const outcome = cleanMeRegion(dump, undefined, { catalogue: [INTEL, own] });
    expect(outcome.configuration).toEqual({ ...KEPT_CONFIGURATION, isIntelReplaced: true });
    expect(same(applied(outcome, dump), factory)).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAMissingFile7IsMadeFromTheRunningFiles
  it("makes a missing file 7 from the running files", () => {
    const intel = intelStream(1);
    const factory = factoryRegion(12, 0, {
      files: [file(6, intel), file(7, intelStream(5))],
      named: intel,
    });
    const dump = (running: Parameters<typeof homeFiles>[0]) =>
      usedRegion(factory, 12, 0, [file(6, intel), ...homeFiles(running)]);
    const whole = dump([
      ["a/x", [5]],
      ["pavp/hdcp_ports", undefined],
    ]);
    const outcome = cleanMeRegion(whole, undefined);
    expect(outcome.configuration).toEqual({
      ...KEPT_CONFIGURATION,
      isOEMRebuilt: true,
      unread: ["home/pavp/hdcp_ports"],
    });
    expect(same(applied(outcome, whole), factory)).toBe(true);
    expect(refusal(dump([["pavp/hdcp_ports", undefined]]))).toEqual({
      kind: "noOEMConfiguration",
      isDamaged: false,
      cause: { kind: "missing", paths: ["home/a/x"] },
    });
    expect(refusal(usedRegion(factory, 12, 0, [file(6, intel), file(9, [1])]))).toEqual({
      kind: "noOEMConfiguration",
      isDamaged: false,
      cause: { kind: "unreadable" },
    });
  });

  // CSME 14.5: `UEP` stays as the factory left it, and a changed one is refused.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testCSME145IsCleanedWhileItsUEPIsTheFactorys
  it("cleans CSME 14.5 while its UEP is the factory's", () => {
    const factory = factoryRegion(14, 5);
    expect(isMeRegionClean(factory)).toBe(true);
    const used = usedRegion(factory, 14, 5);
    const outcome = cleanMeRegion(used, undefined);
    expect(outcome.areas).toEqual(["MFS", "FLOG", "IVBP", "PSVN"]);
    expect(same(applied(outcome, used), factory)).toBe(true);
    for (const region of [used, factory]) {
      // Under the checksum, and behind the table.
      for (const at of [0x40, 0x108, 0xfff, 0x1000, 0x1fff]) {
        const changed = region.slice();
        changed[UEP + at] = (changed[UEP + at] ?? 0) ^ 1;
        expect(isMeRegionClean(changed), `${at}`).toBe(false);
        expect(refusal(changed), `${at}`).toEqual({ kind: "changedUEP" });
      }
    }
    const erased = used.slice().fill(0xff, UEP, UEP + 0x2000);
    expect(refusal(erased)).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testWhatIsNotWorkedOutIsRefused
  it("refuses what is not worked out", () => {
    expect(refusal(new Uint8Array(0x4000).fill(0xff))).toEqual({ kind: "noFileSystem" });
    const later = factoryRegion(21, 0x12);
    expect(refusal(usedRegion(later, 21, 0x12))).toEqual({ kind: "unsupported", major: 21 });
    const variant = factoryRegion(14, 6);
    expect(refusal(usedRegion(variant, 14, 6))).toEqual({ kind: "unknownVariant", major: 14 });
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
});

/**
 * Row `row` of the partition table with other values: 1 is MFS, 2 FLOG, 3 IVBP, 4 PSVN, 5 UEP, 6 EFS.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.patched
 */
function patched(
  region: Uint8Array,
  row: number,
  values: { name?: string; offset?: number; size?: number }
): Uint8Array {
  const out = region.slice();
  const entry = (findFptAnchor(region) ?? Number.NaN) + 0x20 * (row + 1);
  if (values.name !== undefined) out.set(tagBytes(values.name), entry);
  if (values.offset !== undefined) put32(out, entry + 8, values.offset);
  if (values.size !== undefined) put32(out, entry + 12, values.size);
  return out;
}

const used = (major: number, platform: number) =>
  usedRegion(factoryRegion(major, platform), major, platform);
const DAMAGED: CleaningRefusal = { kind: "damagedPartitionTable" };

describe("a file the reader gives", () => {
  const unfitOf = (act: () => unknown): Unfit | undefined => {
    try {
      act();
      return undefined;
    } catch (error) {
      if (error instanceof SourceUnfit) return error.unfit;
      throw error;
    }
  };
  /** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.unfit */
  const unfit = (region: Uint8Array, given: Uint8Array) =>
    unfitOf(() => cleanMeRegion(region, undefined, { source: readSettingsSource(given) }));
  const running = homeFiles([
    ["a/x", [5]],
    ["pavp/hdcp_ports", undefined],
  ]);
  const intel = intelStream(1);
  /** A region of 12 with no file 7, and running files that tell one setting of two. */
  const dumpOf = (own: Uint8Array) =>
    usedRegion(factoryRegion(12, 0, { files: [file(6, own)], named: own }), 12, 0, [
      file(6, own),
      ...running,
    ]);
  const descriptor = (blocks: number) => {
    const out = new Uint8Array(0x1000).fill(0xff);
    out.set([0x5a, 0xa5, 0xf0, 0x0f, 3, 0, 4, 0], 0x10);
    out.set([1, 0, blocks, 0], 0x48);
    return out;
  };

  // Only what the running files do not tell comes from the file.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheEncryptedSettingsComeFromTheGivenFile
  it("gives the encrypted settings", () => {
    const dump = dumpOf(intel);
    const region = (oem: Uint8Array) =>
      factoryRegion(12, 0, { files: [file(6, intel), file(7, oem)], named: intel });
    const vendor = region(intelStream(8, 3));
    const image = concat(descriptor(END / 0x1000), vendor);
    for (const given of [vendor, image, concat(new Uint8Array(0x800), image)]) {
      const source = readSettingsSource(given);
      const outcome = cleanMeRegion(dump, undefined, { source });
      expect(outcome.configuration).toEqual({
        ...KEPT_CONFIGURATION,
        isOEMRebuilt: true,
        source: { ...NOTHING_GIVEN, settings: ["home/pavp/hdcp_ports"] },
      });
      expect(same(applied(outcome, dump), region(intelStream(5, 3)))).toBe(true);
    }
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAllSettingsComeFromTheGivenFileWhereNoneCanBeRead
  it.each([
    [12, 0, intel, intelStream(8, 3)],
    [14, 2, oemStream(14, [7]), oemStream(14, [8])],
  ])("gives all of them where none can be read, CSME %i", (major, platform, own, oem) => {
    const vendor = factoryRegion(major, platform, {
      files: [file(6, own), file(7, oem)],
      named: own,
    });
    const dump = usedRegion(vendor, major, platform, [file(6, own), file(9, [1])]);
    const outcome = cleanMeRegion(dump, undefined, { source: readSettingsSource(vendor) });
    expect(outcome.configuration).toEqual({
      ...KEPT_CONFIGURATION,
      source: { ...NOTHING_GIVEN, isOEMTaken: true },
    });
    expect(same(applied(outcome, dump), vendor)).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAGivenFileThatIsOfNoUseIsRefused
  it("is refused where it is of no use", () => {
    const dump = dumpOf(intel);
    const of = (major: number, files = [file(6, intel)]) => factoryRegion(major, 0, { files });
    expect(unfit(dump, of(12))).toEqual({ kind: "noSettings", isStock: true });
    expect(unfit(dump, dump)).toEqual({ kind: "noSettings", isStock: false });
    expect(unfit(dump, of(11, [file(6, intel), file(7, intel)]))).toEqual({
      kind: "otherGeneration",
    });
    expect(unfit(dump, factoryRegion(12, 0)), "files 6 and 7 are no lists").toEqual({
      kind: "damaged",
    });
    expect(unfit(dump, new Uint8Array(0x4000).fill(0xff))).toEqual({ kind: "noRegion" });
    const packed = concat(new Uint8Array(8), tagBytes("_AMIPFAT"), new Uint8Array(0x4000));
    expect(unfit(dump, packed)).toEqual({ kind: "biosGuard" });
  });

  // As on 11 and 12: what the running files do not tell comes from the source.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testALostFile7OfANumberedVolumeIsMadeAgain
  it("completes a file 7 of a numbered volume made again", () => {
    const of = (pins: number, port: number) =>
      numberedOEM([0x1001_0000, [pins]], [0x1007_0000, [port]]);
    const intel = of(1, 1);
    const tail = new Array<number>(0x28).fill(0x77);
    const factoryOf = (oem: Uint8Array) =>
      factoryRegion(14, 2, { files: [file(6, intel), file(7, oem)], named: intel });
    const factory = factoryOf(of(9, 1));
    const dump = usedRegion(factory, 14, 2, [
      file(6, intel),
      file(20, [9, ...tail]),
      file(30, [5, 5, ...tail]),
    ]);
    const outcome = cleanMeRegion(dump, undefined);
    expect(same(applied(outcome, dump), factory)).toBe(true);
    expect(outcome.configuration).toEqual({
      ...KEPT_CONFIGURATION,
      isOEMRebuilt: true,
      unread: ["home/pavp/hdcp_ports"],
    });

    const source = readSettingsSource(factoryOf(of(4, 3)));
    const joined = cleanMeRegion(dump, undefined, { source });
    expect(same(applied(joined, dump), factoryOf(of(9, 3)))).toBe(true);
    expect(joined.configuration.source?.settings).toEqual(["home/pavp/hdcp_ports"]);
  });

  // The place of a descriptor is searched for, but not without end.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAFileOfSignaturesIsNotSearchedToItsEnd
  it("is not searched to its end where it is all signatures", () => {
    const repeated = (part: Uint8Array) => {
      const out = new Uint8Array(0x80_0000);
      for (let at = 0; at < out.length; at += part.length) out.set(part, at);
      return out;
    };
    for (const given of [
      repeated(Uint8Array.of(0x5a, 0xa5, 0xf0, 0x0f)),
      repeated(descriptor(2)),
    ]) {
      expect(unfitOf(() => readSettingsSource(given))).toEqual({ kind: "noRegion" });
    }
  }, 30_000);

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAFileWithABIOSAndNoDescriptorIsRefused
  it("is refused with a BIOS and no descriptor", () => {
    const bios = new Uint8Array(0x2000).fill(0xff);
    bios.set(tagBytes("_FVH"), 0x28);
    const region = factoryRegion(12, 0, { files: [file(6, intel), file(7, intel)], named: intel });
    expect(unfitOf(() => readSettingsSource(concat(region, bios)))).toEqual({
      kind: "unknownBounds",
    });
  });

  // Corporate has far more settings than Consumer.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testSettingsOfAnotherVariantAreRefused
  it("is refused with the settings of another variant", () => {
    const files = [file(6, OTHER_VARIANT), file(7, OTHER_VARIANT)];
    expect(unfit(dumpOf(intel), factoryRegion(12, 0, { files }))).toEqual({ kind: "otherVariant" });
  });

  // A stock region gives file 6, and only one of the same build has it.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testFile6ComesFromAStockRegionOfTheSameBuild
  it("gives file 6 from a stock region of the same build", () => {
    const own = intelStream(2);
    const stock = (one: Uint8Array) =>
      readSettingsSource(factoryRegion(12, 0, { files: [file(6, one)], named: one }));
    const vendor = factoryRegion(12, 0, {
      files: [file(6, own), file(7, intelStream(9))],
      named: own,
    });
    const dump = usedRegion(vendor, 12, 0, [file(6, intel), file(7, intelStream(9)), file(9, [1])]);
    expect(refusal(dump)).toEqual({ kind: "foreignIntelConfiguration" });
    const clean = (region: Uint8Array, given: object) =>
      cleanMeRegion(region, undefined, { ...given, catalogue: [] });
    expect(unfitOf(() => clean(dump, { intelSource: stock(intel) }))).toEqual({
      kind: "otherBuild",
    });
    const outcome = clean(dump, { intelSource: stock(own) });
    expect(outcome.configuration).toEqual({
      ...KEPT_CONFIGURATION,
      isIntelReplaced: true,
      source: { ...NOTHING_GIVEN, isIntelTaken: true },
    });
    expect(same(applied(outcome, dump), vendor)).toBe(true);
    // Another board's file 7 does not come along unasked.
    const bare = usedRegion(vendor, 12, 0, [file(6, intel), ...running]);
    const other = readSettingsSource(
      factoryRegion(12, 0, { files: [file(6, own), file(7, intelStream(8, 3))], named: own })
    );
    const alone = clean(bare, { intelSource: other }).configuration;
    expect(alone.source).toEqual({ ...NOTHING_GIVEN, isIntelTaken: true });
    expect(alone.unread).toEqual(["home/pavp/hdcp_ports"]);
    const both = clean(bare, { source: other, intelSource: other }).configuration;
    expect(both.source).toEqual({
      ...NOTHING_GIVEN,
      isIntelTaken: true,
      settings: ["home/pavp/hdcp_ports"],
    });
    expect(both.unread).toEqual([]);
  });
});

describe("a damaged partition table", () => {
  // A larger MFS would lay the new volume over what follows it; one of megabytes would run a chunk's
  // index past 16 bits.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnMFSSizeTheVolumeDoesNotDeclareIsRefused
  it("refuses an MFS size the volume does not declare", () => {
    const region = concat(used(14, 2), new Uint8Array(0x600000).fill(0xff));
    for (const size of [0x1a000, 0x40000, 0x600000]) {
      expect(refusal(patched(region, 1, { size })), size.toString(16)).toEqual(DAMAGED);
    }
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheBuilderRefusesAVolumeItsIndexesCannotAddress
  it("builds no volume its indexes cannot address", () => {
    const model = { fileRecordCount: 512, ftblDictionary: 0x0a, ftblPlatform: 2, ftblReserved: 0 };
    expect(buildMfsVolume(0x600000, model, [file(6, [1])], 14)).toBeUndefined();
    expect(buildMfsVolume(0x100000, model, [file(6, [1])], 14)).toBeDefined();
  });

  // @web-only upstream's tests leave this limit without a case of their own
  it("ends chains that share a cycle once every chunk has been visited", () => {
    const model = { fileRecordCount: 512, ftblDictionary: 0x0a, ftblPlatform: 2, ftblReserved: 0 };
    const names = [1, 2, 3, 4, 5].map((index) => file(index, new Uint8Array(200).fill(index)));
    const volume = buildMfsVolume(0x18000, model, names, 11) ?? new Uint8Array(0);
    const chunks = 10 * 122;
    const read = () => parseMfs(volume, 0, volume.length);
    expect(read()?.fileChainsIntact).toBe(true);
    // Every file's second chunk goes to the first one's first, and that to its own second.
    for (let at = 0x12, last = 0, slot = 0; slot < 120; slot++, at += 2) {
      const value = (volume[at] ?? 0) | ((volume[at + 1] ?? 0) << 8);
      if ((value & 0xc000) !== 0) break;
      last = crc16_14(last) ^ value;
      const chunk = 0x12 + 2 * 121 + 0x42 * slot;
      for (let place = 0; place < 20; place++) {
        const entry = 0x0e + 2 * (512 + place);
        if (Math.floor(entry / 0x40) !== last || place % 4 !== 1) continue;
        put16(volume, chunk + (entry % 0x40), 512);
      }
    }
    const files = read()?.files ?? [];
    expect(files.map((one) => one.intact)).toEqual([false, false, false, false, false]);
    const visited = files.reduce((sum, one) => sum + (one.extents?.length ?? 0), 0);
    expect(visited).toBeGreaterThan(1000);
    expect(visited).toBeLessThanOrEqual(chunks);
  });

  // @web-only the limits one at a time: many chunks, and many file records
  it("builds no volume past either of the two limits alone", () => {
    const model = { ftblDictionary: 0x0a, ftblPlatform: 2, ftblReserved: 0 };
    const built = (pages: number, fileRecordCount: number) =>
      buildMfsVolume(pages * 0x2000, { ...model, fileRecordCount }, [file(6, [1])], 14);
    expect(built(574, 512)).toBeUndefined();
    expect(built(516, 8000)).toBeUndefined();
    expect(built(516, 512)).toBeDefined();
  });

  // @web-only guards that another one stands before in upstream's cases
  it("refuses by the volume's size and by the table, each on its own", () => {
    // Nothing follows the MFS where it would grow.
    const alone = patched(patched(used(14, 2), 2, { offset: 0 }), 3, { offset: 0 });
    expect(refusal(alone)).toBeUndefined();
    expect(refusal(patched(alone, 1, { size: 0x1a000 }))).toEqual(DAMAGED);
    expect(refusal(patched(used(12, 0), 2, { offset: 0x40, size: 0x40 }))).toEqual(DAMAGED);
  });

  // @web-only a digest in the BIOS is not the ME's manifest
  it("looks for the manifest's digest inside the region alone", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set([0x5a, 0xa5, 0xf0, 0x0f, 3, 0, 4, 0], 0x10);
    page.set([1, 0, END / 0x1000, 0], 0x48);
    const updated = usedRegion(factoryRegion(14, 2, { named: null }), 14, 2);
    expect(refusal(concat(page, updated, sha256(INTEL)))).toEqual({
      kind: "foreignIntelConfiguration",
    });
  });

  // An area over the code, over the table, over another area, or past the end.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnAreaOverAnythingElseIsRefused
  it("refuses an area over anything else", () => {
    const region = used(12, 0);
    for (const [offset, size] of [
      [0x2000, 0x1000],
      [0x1800, 0x1000],
      [0, 0x1000],
      [MFS, 0x1000],
      [IVBP - 0x800, 0x1000],
      [END - 0x800, 0x1000],
      [FLOG, 0x10_0000],
    ] as const) {
      // At offset 0 the row says that there is no such partition.
      expect(refusal(patched(region, 2, { offset, size })), offset.toString(16)).toEqual(
        offset === 0 ? undefined : DAMAGED
      );
    }
  });

  // The marks of CSME 11 lie before PSVN, outside every partition.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testMarksInsideAPartitionAreRefused
  it("refuses marks inside a partition", () => {
    expect(refusal(used(11, 0))).toBeUndefined();
    expect(refusal(patched(used(11, 0), 3, { size: 0x1000 }))).toEqual(DAMAGED);
  });

  // The table of a CSME 11 build has DLMP reach 0x1000 bytes into MFS.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheDLMPOfCSME11IsNotADamagedTable
  it("does not take the DLMP of CSME 11 for damage", () => {
    const named = (name: string, size: number, major = 11) =>
      refusal(patched(used(major, 0), 0, { name, offset: MFS - 0x2000, size }));
    expect(named("DLMP", 0x3000)).toBeUndefined();
    expect(named("DLMP", 0x4000)).toEqual(DAMAGED);
    expect(named("FTPR", 0x3000)).toEqual(DAMAGED);
    expect(named("DLMP", 0x3000, 12)).toEqual(DAMAGED);
  });

  // A descriptor names the ME region: an area outside it is the BIOS's.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnAreaOutsideTheDescriptorsRegionIsRefused
  it("refuses an area outside the descriptor's region", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set([0x5a, 0xa5, 0xf0, 0x0f, 3, 0, 4, 0], 0x10);
    page.set([1, 0, END / 0x1000, 0], 0x48);
    const image = concat(page, used(14, 2), new Uint8Array(0x10000).fill(0x5a));
    expect(refusal(image)).toBeUndefined();
    expect(refusal(patched(image, 2, { offset: END + 0x4000 }))).toEqual(DAMAGED);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testABIOSWithoutADescriptorIsRefused
  it("refuses a BIOS without a descriptor", () => {
    const bios = new Uint8Array(0x2000).fill(0xff);
    bios.set(tagBytes("_FVH"), 0x28);
    expect(refusal(concat(used(14, 2), bios))).toEqual({ kind: "unknownBounds" });
  });

  // What cannot be reset is not left behind in silence.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnAreaThatCannotBeResetIsRefused
  it("refuses an area that cannot be reset", () => {
    const region = used(14, 2);
    const unknown = { kind: "unknownVariant", major: 14 };
    expect(refusal(patched(region, 5, { size: 0x1000 }))).toEqual(unknown);
    const untagged = region.slice();
    untagged[UEP] = 0;
    expect(refusal(untagged)).toEqual(unknown);
    const newer = usedRegion(factoryRegion(15, 4, { files: [] }), 15, 4, [file(9, [1])]);
    expect(refusal(patched(newer, 6, { offset: 0 })), "no EFS").toEqual(DAMAGED);
    expect(refusal(patched(newer, 6, { size: 0x20_0000 }))).toEqual(DAMAGED);
    expect(refusal(newer), "an EFS without a volume").toEqual({ kind: "damagedEFS" });
  });
});

describe("what makes a region used", () => {
  // A tool that erased the second half of `UEP` and left the platform's bits.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAPlatformsBitsAloneMakeARegionUsed
  it("takes a platform's bits alone for use", () => {
    const factory = factoryRegion(14, 2);
    const region = factory.slice();
    region[UEP + 0xc8] = (region[UEP + 0xc8] ?? 0) | 1;
    sealUEP(region, 0x208);
    expect(isMeRegionClean(region)).toBe(false);
    const outcome = cleanMeRegion(region, undefined);
    expect(outcome.areas).toEqual(["UEP"]);
    expect(same(applied(outcome, region), factory)).toBe(true);
  });

  // What cannot be judged is not called clean.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testADamagedEFSAndASealThatDoesNotHoldAreNotClean
  it("does not call a damaged EFS, or a seal that does not hold, clean", () => {
    expect(refusal(factoryRegion(15, 4, { files: [] }))).toEqual({ kind: "damagedEFS" });
    const region = factoryRegion(14, 2);
    region[UEP + 0xc8] = (region[UEP + 0xc8] ?? 0) | 1;
    expect(isMeRegionClean(region)).toBe(false);
    expect(refusal(region)).toEqual({ kind: "unknownVariant", major: 14 });
  });

  // @web-only a layout of CSME 13 the rule was not read from holds something else at its offsets
  it("does not take another layout of CSME 13 for use", () => {
    const region = factoryRegion(13, 1);
    region[UEP + 0x7c] = 0x13;
    expect(isMeRegionClean(region)).toBe(true);
    region[UEP + 0x7c] = 0x03;
    expect(isMeRegionClean(region)).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testPSVNAndTheMarksMakeARegionUsed
  it("takes PSVN and the marks for use", () => {
    const region = factoryRegion(12, 0);
    region[PSVN] = 0;
    expect(isMeRegionClean(region)).toBe(false);
    const marked = factoryRegion(11, 0);
    expect(isMeRegionClean(marked)).toBe(true);
    marked[PSVN - 0x7d] = 0;
    expect(isMeRegionClean(marked)).toBe(false);
  });
});

describe("CSME 15 and later", () => {
  /**
   * A region of 18 or later whose EFS volume has `efs` in it, and a platform's `UEP` bits, `FLOG`
   * and the rest as well where it `isUsed`.
   *
   * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.region18
   */
  const region18 = (efs: Uint8Array, isUsed: boolean, major = 18) => {
    const factory = factoryRegion(major, 0x12, { files: [] });
    const out = isUsed ? usedRegion(factory, major, 0x12, [file(9, [1, 2, 3])]) : factory;
    out.fill(0xff, EFS);
    out.set(efs, EFS);
    return out;
  };

  // The volume of 18 loses its files and its history, `UEP` the platform's bits, and the result is
  // what cleaning takes for a factory's.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAUsed18LosesItsEFSFiles
  it("takes the files out of the EFS of a used 18", () => {
    const region = region18(csme18Volume([{ offset: 0x3878, size: 60 }], 9), true);
    const outcome = cleanMeRegion(region, undefined);
    expect(outcome.areas).toEqual(["MFS", "FLOG", "IVBP", "PSVN", "UEP", "EFS"]);
    const clean = applied(outcome, region);
    expect(isMeRegionClean(clean)).toBe(true);
    const factory = factoryRegion(18, 0x12, { files: [] });
    expect(same(clean.subarray(0, EFS), factory.subarray(0, EFS))).toBe(true);
    expect(find(clean, new Uint8Array(8).fill(0x5a), EFS, clean.length)).toBe(-1);
    const volume = parseEfs(clean, EFS, EFS_SIZE, 0, 0x0b);
    expect(volume?.revision).toBe(1);
    expect(volume?.systemHeaderCRCValid && volume.indexesCRCValid).toBe(true);
  });

  // 20 has bits of its own in `UEP`, and every place a factory volume marks: Intel's table with the
  // ones it does not list.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAUsed20ReturnsToTheFactoryState
  it("returns a used 20 to the factory state", () => {
    const region = region18(csme18Volume([{ offset: 0x3878, size: 60 }], 9), true, 20);
    const outcome = cleanMeRegion(region, undefined);
    expect(outcome.major).toBe(20);
    expect(outcome.areas).toEqual(["MFS", "FLOG", "IVBP", "PSVN", "UEP", "EFS"]);
    const clean = applied(outcome, region);
    expect(isMeRegionClean(clean)).toBe(true);
    const factory = factoryRegion(20, 0x12, { files: [] });
    expect(same(clean.subarray(0, EFS), factory.subarray(0, EFS))).toBe(true);
    const order = Array.from({ length: 18 }, (_, at) => at);
    const area = efsDataArea(clean, EFS, EFS_SIZE, order);
    for (const place of [
      0x3878, 0x3ef8, 0x3f7c, 0x3f84, 0x6fca, 0x73f6, 0x7796, 0x780a, 0x78e2, 0x7b99, 0x7bd5,
    ]) {
      expect([...area.subarray(place, place + 2)]).toEqual([0xff, 0xff]);
      expect([...area.subarray(place + 2, place + 4)], place.toString(16)).not.toEqual([
        0xff, 0xff,
      ]);
    }
  });

  // The places were read from factory images of dictionaries 0A and 0B. In another one they can lie
  // inside a file, so its volume is left alone.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnEFSOfADictionaryNoFactoryImageHasIsRefused
  it.each([18, 19, 20])("refuses an EFS of a dictionary no factory image has, CSME %i", (major) => {
    const of = (dictionary: number) =>
      refusal(region18(csme18Volume([], 9, dictionary), false, major));
    for (const dictionary of [0x0a, 0x0b]) {
      expect(of(dictionary), dictionary.toString(16)).toBeUndefined();
    }
    for (const dictionary of [0x0c, 0x0f, 0x1e]) {
      expect(of(dictionary), dictionary.toString(16)).toEqual({ kind: "unknownVariant", major });
    }
  });

  // An EFS volume that was written again since the factory, beside an empty MFS.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAnEFSOfALaterRevisionMakesARegionUsed
  it("takes an EFS of a later revision for use", () => {
    expect(isMeRegionClean(region18(csme18Volume(), false))).toBe(true);
    expect(isMeRegionClean(region18(csme18Volume([], 2), false))).toBe(false);
  });
});
