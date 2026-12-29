import { describe, expect, it } from "vitest";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { lzmaCompress } from "@/firmware/compression/lzmaEncoder";
import { tagBytes, u16 } from "@/firmware/me/bytes";
import { sha256, sha384 } from "@/firmware/me/crypto/digest";
import {
  bundledIntelConfigurations,
  codedConfigurations,
  decodeIntelConfigurations,
  installIntelConfigurationSource,
  isForeignIntelConfiguration,
  namedIntelConfiguration,
} from "@/firmware/me/data/intelConfigurations";
import { concat } from "@/firmware/me/testing/efsVolumes";
import { factoryRegion, INTEL } from "@/firmware/me/testing/meCleaningRegions";
import { le } from "@/firmware/me/testing/meSettingsFiles";

/**
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests.region
 */
const SECOND = new Uint8Array(300).fill(7);
const FILES = [tagBytes("first defaults"), SECOND, Uint8Array.of(1, 2, 3)];

/** The catalogue as upstream's `IntelConfigurations.encode` writes it. */
function encoded(files: readonly Uint8Array[]): Uint8Array {
  const joined = concat(
    ...files.flatMap((file) => [Uint8Array.from(le(file.length, 4)), Uint8Array.from(file)])
  );
  const packed = lzmaCompress(joined, { dictionarySize: 1 << 16 });
  if (!packed.ok) throw new Error("not packed");
  return concat(
    Uint8Array.from([...tagBytes("BRIC"), ...le(1, 2), ...le(files.length, 2)]),
    sha256(joined),
    codedConfigurations(packed.bytes)
  );
}

/** The head of an `FTPR` partition whose manifest holds `digest`, after a stretch that is not one. */
const region = (digest: Uint8Array, partition = "FTPR") =>
  concat(
    new Uint8Array(0x1000).fill(0xff),
    Uint8Array.from([...tagBytes("$CPD"), ...le(0, 8), ...tagBytes(partition)]),
    new Uint8Array(0x40),
    Uint8Array.from(tagBytes("$MN2")),
    new Uint8Array(0x100),
    digest,
    new Uint8Array(0x4000)
  );
const found = (bytes: Uint8Array, end = bytes.length) =>
  namedIntelConfiguration(bytes, { start: 0, end }, FILES);

describe("Intel's configurations", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests.testADamagedCatalogueIsNotRead
  it("reads a catalogue back, and not a damaged one", () => {
    const bytes = encoded(FILES);
    expect(decodeIntelConfigurations(bytes)?.map((file) => [...file])).toEqual(
      FILES.map((file) => [...file])
    );
    for (const at of [0, 4, 6, 8, 40, 60, (bytes.length >> 1) + 20, bytes.length - 1]) {
      const damaged = bytes.slice();
      damaged[at] = (damaged[at] ?? 0) ^ 0x41;
      expect(decodeIntelConfigurations(damaged), `byte ${at}`).toBeUndefined();
    }
    expect(decodeIntelConfigurations(bytes.subarray(0, bytes.length - 8))).toBeUndefined();
    expect(decodeIntelConfigurations(new Uint8Array(0))).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests.testTheFileIsTheOneTheManifestNames
  it("gives the file the manifest names", () => {
    const digest = sha256(SECOND);
    for (const one of [digest, digest.slice().reverse(), sha384(SECOND)]) {
      expect(found(region(one))).toBe(SECOND);
    }
    expect(found(region(new Uint8Array(32)))).toBeUndefined();
    // A digest somewhere else is not the manifest's.
    expect(found(region(digest, "NFTP"))).toBeUndefined();
    expect(found(concat(region(new Uint8Array(32)), digest))).toBeUndefined();
  });

  // The BIOS can hold an ME update of another build.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests.testAnFTPROutsideTheMERegionDoesNotCount
  it("does not count an FTPR outside the ME region", () => {
    const image = concat(new Uint8Array(0x2000).fill(0xff), region(sha256(SECOND)));
    expect(found(image, 0x2000)).toBeUndefined();
    expect(found(image)).toBe(SECOND);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/IntelConfigurationsTests.swift#IntelConfigurationsTests.testTheBundledCatalogueIsWhole
  it("has the whole catalogue in the app", () => {
    const files = bundledIntelConfigurations();
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      // `intel.cfg` begins with the number of its records of 28 bytes, or of 12.
      const records = u16(file, 0);
      expect(records > 0 && records < 1000 && 4 + records * 12 <= file.length).toBe(true);
    }
  });

  // @web-only upstream's catalogue is a file of its bundle, always there to read
  it("asks again for a catalogue that could not be read", () => {
    const whole = fixtureBytes("src/firmware/mapData/data/IntelConfigurations.bin");
    let isThere = false;
    installIntelConfigurationSource(() => (isThere ? whole : undefined));
    try {
      expect(bundledIntelConfigurations()).toEqual([]);
      isThere = true;
      expect(bundledIntelConfigurations().length).toBeGreaterThan(100);
    } finally {
      installIntelConfigurationSource(() => whole);
    }
  });

  // With a BIOS around the region and no descriptor, the manifest found can be an update's:
  // nothing is said.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.testAForeignFile6IsNotToldBesideABIOS
  it("does not tell a foreign file 6 beside a BIOS", () => {
    const own = factoryRegion(12, 0);
    expect(isForeignIntelConfiguration(INTEL, own)).toBe(false);
    expect(isForeignIntelConfiguration(Uint8Array.of(1, 2, 3), own)).toBe(true);
    const bios = new Uint8Array(0x1000).fill(0xff);
    bios.set(tagBytes("_FVH"), 0x28);
    const update = factoryRegion(12, 0, { named: null });
    expect(isForeignIntelConfiguration(INTEL, concat(bios, update, own))).toBeUndefined();
    expect(isForeignIntelConfiguration(INTEL, new Uint8Array(0x1000).fill(0xff))).toBeUndefined();
  });
});
