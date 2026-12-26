import { describe, expect, it } from "vitest";
import { configurationPage } from "@/firmware/me/configuration/configurationDecoder";
import { configurationMapForME } from "@/firmware/me/configuration/meConfigurationMap";
import { analyzeMeRegion } from "@/firmware/me/engine/analyzer";
import { readConfigurationFacts } from "@/firmware/me/engine/configurationFacts";
import type { MFSVolumeInfo } from "@/firmware/me/fileSystem/mfs";
import { pchStrapWords } from "@/firmware/me/layout/flashDescriptor";
import type { MFSConfigRecord, MFSVolume } from "@/firmware/me/models/fileSystemFacts";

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
