import { describe, expect, it } from "vitest";
import type { MFSBuiltFile } from "@/firmware/me/cleaning/mfsBuilder";
import { configurationPage } from "@/firmware/me/configuration/configurationDecoder";
import { configurationMapForME } from "@/firmware/me/configuration/meConfigurationMap";
import { sha256 } from "@/firmware/me/crypto/digest";
import { MEADatabase } from "@/firmware/me/data/meaDatabase";
import { analyzeMeRegion } from "@/firmware/me/engine/analyzer";
import { readConfigurationFacts } from "@/firmware/me/engine/configurationFacts";
import { type MFSVolumeInfo, PAGE_HEADER_SIZE } from "@/firmware/me/fileSystem/mfs";
import { pchStrapWords } from "@/firmware/me/layout/flashDescriptor";
import type { MFSConfigRecord, MFSVolume } from "@/firmware/me/models/fileSystemFacts";
import { factoryRegion, file, MFS, usedRegion } from "@/firmware/me/testing/meCleaningRegions";
import { homeFiles, MAPPED } from "@/firmware/me/testing/meSettingsFiles";
import { csmeDatabaseText } from "@/firmware/me/testing/testDatabase";
import { manifest } from "@/firmware/me/testing/testMe";

describe("the platform family", () => {
  // Which half of its chipset generation the board is comes from the descriptor alone:
  // the two halves lay the PCH strap section out over different lengths, and nothing in
  // the ME region says which it is. A length neither half uses, and no descriptor at
  // all, leave the question open — an extracted region carries no descriptor.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/FirmwareAnalysisTests.swift#RegionChecksumsTests.testThePlatformFamilyIsReadFromTheDescriptorsStrapSection
  it("is read from the descriptor's strap section", () => {
    const descriptor = (strapWords: number) => {
      const page = new Uint8Array(0x1000);
      page.set([0x5a, 0xa5, 0xf0, 0x0f], 0x10);
      page[0x1b] = strapWords & 0xff;
      return page;
    };
    const region = new Uint8Array(64).fill(0xff);
    expect(pchStrapWords(descriptor(70))).toBe(70);

    const mobile = analyzeMeRegion({ bytes: region, descriptorBytes: descriptor(70) });
    expect(mobile.platformFamily).toBe("mobile");
    const desktop = analyzeMeRegion({ bytes: region, descriptorBytes: descriptor(101) });
    expect(desktop.platformFamily).toBe("desktop");
    const unknown = analyzeMeRegion({ bytes: region, descriptorBytes: descriptor(64) });
    expect(unknown.platformFamily).toBeUndefined();
    const none = analyzeMeRegion({ bytes: region });
    expect(none.platformFamily).toBeUndefined();
  });
});

describe("the build's copy of a configuration file on CSME 11 to 14", () => {
  const map = configurationMapForME(12);
  const layout = map?.files.find((file) => file.path.split("/").length === 4);
  if (layout === undefined) throw new Error("the map has no file two folders deep");
  const [, home = "", folder = "", name = ""] = layout.path.split("/");
  const SIZE = 64;
  const record = (named: string, size?: number): MFSConfigRecord => ({
    name: named,
    isFolder: size === undefined,
    size: size ?? 0,
    offset: 16,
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
  const stream = (owningFile: number, size = SIZE) => ({
    owningFile,
    records: [record(home), record(folder), record(name, size), record(".."), record("..")],
  });
  /** What the panel's FITC column reads, with low-level file `index` filled with `index`'s byte. */
  const built = (streams: readonly ReturnType<typeof stream>[], fills: Record<number, number>) => {
    const files = Object.entries(fills).map(([index, fill]) => ({
      index: Number(index),
      content: new Uint8Array(16 + SIZE).fill(fill, 16),
      intact: true,
    }));
    const facts = readConfigurationFacts({
      bytes: new Uint8Array(0),
      baseOffset: 0,
      regions: [],
      identity: { family: "csme", major: 12 },
      mfsInfo: { files, usesFTBL: false } as unknown as MFSVolumeInfo,
      mfsVolume: { files: [], configurations: streams } as unknown as MFSVolume,
      oemConfiguration: undefined,
      fileTable: undefined,
      platformFamily: undefined,
    });
    return facts.configuration?.find((file) => file.path === layout.path)?.fitc;
  };
  const values = (page: ReturnType<typeof configurationPage>) =>
    page?.settings.map((setting) => [setting.number, setting.bytes]);
  const filled = (fill: number) =>
    values(configurationPage(layout, new Uint8Array(SIZE).fill(fill)));

  it("is the volume's file 6, and its file 7 over that one", () => {
    expect(filled(1)).not.toEqual(filled(0));
    expect(values(built([stream(6)], { 6: 1 }))).toEqual(filled(1));
    // Listed the other way round, 7 is still the one read last.
    expect(values(built([stream(7), stream(6)], { 6: 1, 7: 0 }))).toEqual(filled(0));
  });

  it("is left out where the record runs past its file, or the file is not there", () => {
    expect(built([stream(6, SIZE + 1)], { 6: 1 })).toBeUndefined();
    expect(built([stream(6)], { 7: 1 })).toBeUndefined();
  });
});

// The Configuration tab's reading: without file 7 the build's column is Intel's defaults and is
// said to be, and ciphertext is no value.
// @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testTheAnalysisTellsThatTheOEMSettingsAreMissing
describe("the OEM settings on CSME 11 to 14", () => {
  const running = homeFiles([
    ["mca/eom", [1]],
    ["pavp/lspcon_port", undefined],
  ]);
  const read = (
    files: readonly MFSBuiltFile[],
    options: { cutsFile7?: boolean; named?: Uint8Array } = {}
  ) => {
    const region = usedRegion(factoryRegion(12, 0), 12, 0, files);
    region.set(manifest({ major: 12 }), 0x2100);
    if (options.named !== undefined) region.set(sha256(options.named), 0x2400);
    if (options.cutsFile7 === true) {
      // File 7 is alone in the last Data page but one; its last chunk goes.
      const table = MFS + 9 * 0x2000 + PAGE_HEADER_SIZE;
      const last = region.subarray(table, table + 122).lastIndexOf(0);
      expect(last).toBeGreaterThan(0);
      region[table + last] = 0xff;
    }
    return analyzeMeRegion({ bytes: region, database: MEADatabase.parse(csmeDatabaseText()) });
  };
  const build = [file(6, MAPPED), file(7, MAPPED)];

  it("are told to be missing, and a foreign file 6 to be one", () => {
    const whole = read([...build, ...running]);
    expect(whole.version.major).toBe(12);
    expect(whole.isOEMConfigurationMissing).toBe(false);
    expect(whole.isIntelConfigurationForeign).toBe(true);
    const own = read([...build, ...running], { named: MAPPED });
    expect(own.isIntelConfigurationForeign).toBe(false);
    const bare = read([file(6, MAPPED), ...running]);
    // A file 7 without a record, or cut short, is not the OEM's settings.
    const empty = read([file(6, MAPPED), file(7, [0, 0, 0, 0]), ...running]);
    const cut = read([...build, ...running], { cutsFile7: true });
    for (const analysis of [bare, empty, cut]) {
      expect(analysis.isOEMConfigurationMissing).toBe(true);
    }
    for (const analysis of [whole, bare, empty, cut]) {
      const at = (path: string) => analysis.configuration?.find((one) => one.path === path);
      const port = at("/home/pavp/lspcon_port");
      expect(port?.mfs).toEqual({ size: 2, settings: [], isEncrypted: true });
      expect(port?.fitc?.settings[0]?.number).toBe(0);
      const eom = at("/home/mca/eom");
      expect(eom?.mfs?.isEncrypted).toBeUndefined();
      expect(eom?.mfs?.settings[0]?.number).toBe(1);
    }
  });
});
