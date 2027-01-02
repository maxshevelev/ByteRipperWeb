import { describe, expect, it } from "vitest";
import { find, tagBytes, u32 } from "@/firmware/me/bytes";
import {
  DESCRIPTOR_LENGTH,
  type UnlockRefusal,
  UnlockRefused,
  unlockDescriptor,
} from "@/firmware/me/cleaning/descriptorUnlocker";
import { type CleaningWrite, cleanMeRegion } from "@/firmware/me/cleaning/meRegionCleaner";
import { buildMfsVolume, type MFSBuiltFile, put16, put32 } from "@/firmware/me/cleaning/mfsBuilder";
import { crc32 } from "@/firmware/me/crypto/checksum";
import { readBenchFacts } from "@/firmware/me/engine/benchFacts";
import { isEomOrdered } from "@/firmware/me/fileSystem/eomSetting";
import { decideManufacturing } from "@/firmware/me/fileSystem/manufacturing";
import { parseMfs } from "@/firmware/me/fileSystem/mfs";
import { findFptAnchor } from "@/firmware/me/layout/fpt";
import { concat, csme18Volume } from "@/firmware/me/testing/efsVolumes";
import { file } from "@/firmware/me/testing/meCleaningRegions";
import { fptRegion } from "@/firmware/me/testing/testMe";

/**
 * Unlock FD (upstream's `Design/ME_STRUCTURES.md`, "Opening the descriptor") over images built here:
 * the rights of every master there is, in every copy of the descriptor, and the order for End of
 * Manufacturing with its checksums.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests
 */
const LOCKED = [0x00a0_0f00, 0x0040_0d00, 0x0080_0900, 0, 0x1001_0100, 0];
const ALL = 0xffff_ffff;
const OPEN = [ALL, ALL, ALL, 0, ALL, 0];
const MFS = 0x4000;
const MFS_SIZE = 0x18000;
const FITC = 0x1c000;

const le = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  put32(out, 0, value);
  return out;
};

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.descriptor */
function descriptor(words: readonly number[] = LOCKED, copies = 1, pages = 1): Uint8Array {
  const page = new Uint8Array(0x1000).fill(0xff);
  page.set([0x5a, 0xa5, 0xf0, 0x0f, 3, 0, 4, 0, 8, 0, 0x10, 70, 0x30, 0, 0, 0], 0x10);
  page.set([0, 0, pages - 1, 0], 0x40);
  words.forEach((word, index) => {
    put32(page, 0x80 + 4 * index, word);
  });
  const out = new Uint8Array(DESCRIPTOR_LENGTH).fill(0xff);
  for (let copy = 0; copy < copies; copy++) out.set(page, copy * 0x1000);
  return out;
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.masters */
const masters = (bytes: Uint8Array, copy = 0) =>
  Array.from({ length: 6 }, (_, index) => u32(bytes, copy * 0x1000 + 0x80 + 4 * index));

/**
 * Records by File ID: `eom`, `eom_config` where given, and `manuf_lock` = 1.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.stream
 */
function stream(eom: number, config?: number): Uint8Array {
  const files = [
    { id: 0x1002_0000, content: [eom] },
    { id: 0x1002_0100, content: [1] },
    ...(config === undefined ? [] : [{ id: 0x1001_ee00, content: [config & 0xff, config >> 8] }]),
  ];
  const head = [le(files.length)];
  const body: number[] = [];
  for (const one of files) {
    head.push(le(one.id), le(4 + 12 * files.length + body.length));
    head.push(Uint8Array.of(one.content.length, 0, 1, 0));
    body.push(...one.content);
  }
  return concat(...head, Uint8Array.from(body));
}

/**
 * The same by name, as CSME 11 and 12 write it.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.namedStream
 */
function namedStream(eom: number, folder = "mca"): Uint8Array {
  const rows = ["home", folder, "eom", "..", ".."];
  const end = 4 + 0x1c * rows.length;
  const out = new Uint8Array(end + 1);
  put32(out, 0, rows.length);
  rows.forEach((name, row) => {
    const at = 4 + 0x1c * row;
    out.set(tagBytes(name), at);
    if (name === "eom") out[at + 0x12] = 1;
    else out[at + 0x0f] = 0x10;
    put32(out, at + 0x18, end);
  });
  out[end] = eom;
  return out;
}

/** One record by name: a folder, or a file of one byte at `offset`. */
function nameRow(name: string, isFolder: boolean, offset: number): Uint8Array {
  const row = new Uint8Array(0x1c);
  row.set(tagBytes(name));
  if (isFolder) row[0x0f] = 0x10;
  else row[0x12] = 1;
  put32(row, 0x18, offset);
  return row;
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.partition */
function partition(records: Uint8Array): Uint8Array {
  const length = le(records.length);
  const head = crc32(concat(le(1), le(0), length));
  return concat(le(1), le(head), length, le(crc32(records)), records);
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.region */
function region(
  major: number,
  platform: number,
  files: readonly MFSBuiltFile[] = [],
  fitc?: Uint8Array
): Uint8Array {
  const out = new Uint8Array(0x30000).fill(0xff);
  out.set(
    fptRegion({
      entries: [
        { name: "FTPR", offset: 0x2000, size: 0x1000, flags: 0 },
        { name: "MFS", offset: MFS, size: MFS_SIZE, flags: 1 },
        { name: "FITC", offset: FITC, size: 0x1000, flags: 1 },
        ...(major >= 15 ? [{ name: "EFS", offset: 0x1d000, size: 0x13000, flags: 1 }] : []),
      ],
    })
  );
  if (major >= 15) out.set(csme18Volume(), 0x1d000);
  out.set([...tagBytes("$CPD"), 0, 0, 0, 0, 0, 0, 0, 0, ...tagBytes("FTPR")], 0x2000);
  out.set([...tagBytes("$MN2"), 0, 0, 0, 0, major, 0], 0x2100);
  const volume = buildMfsVolume(
    MFS_SIZE,
    {
      fileRecordCount: 512,
      ftblDictionary: major < 13 ? 1 : 0x0a,
      ftblPlatform: platform,
      ftblReserved: 0,
    },
    files,
    major
  );
  if (volume === undefined) throw new Error("the files do not fit");
  out.set(volume, MFS);
  if (fitc !== undefined) out.set(fitc, FITC);
  return major >= 15 ? out : out.slice(0, 0x1d000);
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.applied */
function applied(writes: readonly CleaningWrite[], bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  for (const write of writes) out.set(write.bytes, write.offset);
  return out;
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.refusal */
function refusal(image: Uint8Array, me: Uint8Array): UnlockRefusal | undefined {
  try {
    unlockDescriptor(image, me);
    return undefined;
  } catch (error) {
    if (error instanceof UnlockRefused) return error.refusal;
    throw error;
  }
}

const same = (one: Uint8Array, two: Uint8Array) =>
  one.length === two.length && one.every((byte, at) => byte === two[at]);

describe("Unlock FD", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testFrom15TheOrderIsClearedInThePartitionAsABuildWithoutItHasIt
  it("clears the order in the partition from 15, as a build without it has it", () => {
    const on = region(16, 0x10, [], partition(stream(1, 0x05)));
    const off = region(16, 0x10, [], partition(stream(0, 0x04)));
    const before = on.slice();
    const outcome = unlockDescriptor(descriptor(), on);
    expect(outcome.eom).toBe("cleared");
    expect(outcome.isInitialized).toBe(false);
    // FlexibleEomSettings and manuf_lock stay.
    expect(same(applied(outcome.regionWrites, on), off)).toBe(true);
    const opened = applied(outcome.descriptorWrites, descriptor());
    expect(masters(opened)).toEqual(OPEN);
    expect(refusal(opened, off)).toEqual({ kind: "alreadyUnlocked" });
    // The bytes given are the document's: the answer is writes alone.
    expect(same(on, before)).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testUpTo14TheOrderIsClearedInFile7AsABuildWithoutItHasIt
  it.each([
    [11, 0],
    [12, 0],
    [13, 1],
    [14, 2],
  ])("clears the order in file 7 of CSME %i, as a build without it has it", (major, platform) => {
    const image = (eom: number) =>
      region(major, platform, [
        file(6, [1, 2, 3]),
        file(7, major < 13 ? namedStream(eom) : stream(eom)),
      ]);
    const outcome = unlockDescriptor(descriptor(), image(1));
    expect(outcome.eom).toBe("cleared");
    expect(same(applied(outcome.regionWrites, image(1)), image(0))).toBe(true);
    // The analysis reads the same order.
    const ordered = (bytes: Uint8Array) => {
      const volume = parseMfs(bytes, MFS, MFS_SIZE);
      return volume === undefined ? undefined : isEomOrdered(volume, major);
    };
    expect([ordered(image(1)), ordered(image(0)), ordered(region(major, platform))]).toEqual([
      true,
      false,
      undefined,
    ]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testOn11TheReservedByteOfAMasterStays
  it("leaves the reserved byte of a master on 11", () => {
    const outcome = unlockDescriptor(
      descriptor(),
      region(11, 0, [file(6, [1]), file(7, namedStream(0))])
    );
    expect(outcome.eom).toBe("alreadyOff");
    expect(outcome.regionWrites).toEqual([]);
    const main = 0xffff_ff00;
    expect(masters(applied(outcome.descriptorWrites, descriptor()))).toEqual([
      main,
      main,
      main,
      0,
      main,
      0,
    ]);
    const odd = descriptor([0x00a0_0f5a, 0xffff_ff31, 0, 0, 0, 0]);
    const kept = unlockDescriptor(odd, region(11, 0));
    expect(masters(applied(kept.descriptorWrites, odd))).toEqual([
      0xffff_ff5a, 0xffff_ff31, 0, 0, 0, 0,
    ]);
    expect(kept.descriptorWrites).toHaveLength(1);
  });

  // CSME 18 keeps a second copy a page further; what lies past the descriptor region is not one.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testEveryCopyInsideTheDescriptorRegionIsOpened
  it.each([18, 20])("opens every copy inside the descriptor region, CSME %i", (major) => {
    const image = descriptor(LOCKED, 3, 2);
    const me = region(major, 0x12, [], partition(stream(0, 0)));
    const opened = applied(unlockDescriptor(image, me).descriptorWrites, image);
    expect(masters(opened, 0)).toEqual(OPEN);
    expect(masters(opened, 1)).toEqual(OPEN);
    expect(masters(opened, 2)).toEqual(LOCKED);
  });

  // The order alone, over rights that are open already.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testTheOrderAloneIsAReasonToWrite
  it("takes the order alone for a reason to write", () => {
    const me = region(15, 4, [], partition(stream(1, 1)));
    const outcome = unlockDescriptor(descriptor(OPEN), me);
    expect(outcome.opensRights).toBe(false);
    expect(outcome.descriptorWrites).toEqual([]);
    expect(outcome.regionWrites.length).toBeGreaterThan(0);
  });

  // A wrong checksum: the setting is not touched, and the outcome says so.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testADamagedConfigurationIsNotChanged
  it("does not change a damaged configuration", () => {
    const whole = partition(stream(1, 1));
    // The records, the header's own checksum, its revision.
    for (const at of [20, 5, 0]) {
      const damaged = whole.slice();
      damaged[at] = (damaged[at] ?? 0) ^ 0x40;
      const outcome = unlockDescriptor(descriptor(), region(15, 4, [], damaged));
      expect(outcome.eom).toBe("notFound");
      expect(outcome.regionWrites).toEqual([]);
      expect(outcome.opensRights).toBe(true);
    }
    const chunk = region(14, 2, [file(6, [1]), file(7, stream(1))]);
    const place = find(chunk, stream(1), 0, chunk.length) + stream(1).length;
    chunk[place + 3] = (chunk[place + 3] ?? 0) ^ 0xff;
    expect(unlockDescriptor(descriptor(), chunk).eom).toBe("notFound");
  });

  // @web-only guards upstream's tests leave without a case of their own
  it("takes neither another folder's eom nor a cut partition for the setting", () => {
    const elsewhere = region(12, 0, [file(6, [1]), file(7, namedStream(1, "mcb"))]);
    expect(unlockDescriptor(descriptor(), elsewhere).eom).toBe("notFound");
    // One folder of that name is not the two.
    const joined = concat(
      le(2),
      nameRow("home/mca", true, 0),
      nameRow("eom", false, 4 + 0x1c * 2),
      Uint8Array.of(1)
    );
    const one = region(12, 0, [file(6, [1]), file(7, joined)]);
    expect(unlockDescriptor(descriptor(), one).eom).toBe("notFound");
    const cut = region(16, 0x10, [], partition(stream(1, 1)));
    const entry = (findFptAnchor(cut) ?? Number.NaN) + 0x20 * 3;
    put32(cut, entry + 12, 0x20);
    expect(unlockDescriptor(descriptor(), cut).eom).toBe("notFound");
    put32(cut, entry + 12, 0xffff_ffff);
    expect(unlockDescriptor(descriptor(), cut).eom).toBe("notFound");
  });

  // @web-only each with checksums that hold
  it("does not read a partition of another revision or a wrong length, nor a record past the end", () => {
    const eom = (fitc: Uint8Array) =>
      unlockDescriptor(descriptor(), region(16, 0x10, [], fitc)).eom;
    const records = stream(1, 1);
    const sealedAs = (revision: number, length: number, payload: Uint8Array) => {
      const head = crc32(concat(le(revision), le(0), le(length)));
      return concat(le(revision), le(head), le(length), le(crc32(payload)), records);
    };
    expect(eom(sealedAs(1, records.length, records))).toBe("cleared");
    expect(eom(sealedAs(2, records.length, records))).toBe("notFound");
    const rest = new Uint8Array(0x1000 - 0x10).fill(0xff);
    rest.set(records);
    expect(eom(sealedAs(1, rest.length + 1, rest))).toBe("notFound");
    const far = stream(1);
    put32(far, 8, 0x4000);
    expect(eom(partition(far))).toBe("notFound");
  });

  // @web-only a row of the name that is not there does not hide the partition
  it("takes the FITC that is placed", () => {
    const me = region(16, 0x10, [], partition(stream(1, 1)));
    const entry = (findFptAnchor(me) ?? Number.NaN) + 0x20;
    me.set(tagBytes("FITC"), entry);
    put32(me, entry + 8, 0);
    expect(unlockDescriptor(descriptor(), me).eom).toBe("cleared");
  });

  // A flag at the end of a stream longer than a chunk: the chunk that holds it is sealed alone.
  // @web-only upstream's streams all fit in one chunk
  it("seals the chunk that holds the flag, wherever in the file it is", () => {
    const long = (eom: number) => {
      const rows = Array.from({ length: 20 }, (_, at) => at);
      const start = 4 + 12 * rows.length;
      const out = new Uint8Array(start + rows.length);
      put32(out, 0, rows.length);
      for (const row of rows) {
        put32(out, 4 + 12 * row, row === 17 ? 0x1002_0000 : 0x1003_0000 + row);
        put32(out, 8 + 12 * row, start + row);
        put16(out, 12 + 12 * row, 1);
        out[start + row] = row === 17 ? eom : 0x77;
      }
      return region(14, 2, [file(6, [1]), file(7, out)]);
    };
    const outcome = unlockDescriptor(descriptor(), long(1));
    expect(outcome.regionWrites).toHaveLength(1);
    expect(same(applied(outcome.regionWrites, long(1)), long(0))).toBe(true);
  });

  // A wrong address in either copy would write over the straps or the regions.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testADamagedMapOfTheDescriptorIsRefused
  it("refuses a damaged map of the descriptor", () => {
    const me = region(18, 0x12, [], partition(stream(1, 1)));
    const image = descriptor(LOCKED, 2, 2);
    expect(refusal(image, me)).toBeUndefined();
    for (const copy of [0, 0x1000]) {
      for (const [at, value] of [
        [0x18, 0x10],
        [0x18, 4],
        [0x18, 0],
        [0x16, 8],
        [0x14, 8],
        [0x1a, 8],
        [0x1c, 9],
      ] as const) {
        const damaged = image.slice();
        damaged[copy + at] = value;
        expect(refusal(damaged, me), `${copy} ${at} ${value}`).toEqual({
          kind: "damagedDescriptor",
        });
      }
    }
  });

  // From CSME 12 the low byte is part of the rights; the sixth word is a master's from CSME 18.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testTheLowByteAndTheSixthWordBelongToTheirGenerations
  it("gives the low byte and the sixth word to their generations", () => {
    const main = 0xffff_ff00;
    const image = descriptor([main, main, main, 0, main, 0x0040_0400]);
    const opened = (major: number, platform: number) =>
      masters(applied(unlockDescriptor(image, region(major, platform)).descriptorWrites, image));
    expect(opened(16, 0x10)).toEqual([ALL, ALL, ALL, 0, ALL, 0x0040_0400]);
    expect(opened(18, 0x12)).toEqual([ALL, ALL, ALL, 0, ALL, ALL]);
  });

  // Bytes that are a part of others, and a region that cannot be judged.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testASliceReadsAsItsBytesAndADamagedRegionIsNotCalledUsed
  it("reads a slice as its bytes, and does not call a damaged region used", () => {
    const me = region(16, 0x10, [], partition(stream(1, 1)));
    const slice = concat(new Uint8Array(7), me).subarray(7);
    expect(unlockDescriptor(descriptor(), slice)).toEqual(unlockDescriptor(descriptor(), me));
    const damaged = me.slice();
    put32(damaged, (findFptAnchor(me) ?? Number.NaN) + 0x20 * 2 + 0xc, 0x28000);
    expect(() => cleanMeRegion(damaged, undefined)).toThrow("damagedPartitionTable");
    expect(unlockDescriptor(descriptor(), damaged).isInitialized).toBe(false);
    // A region a platform has run on is called so.
    const run = region(16, 0x10, [file(9, [1])], partition(stream(1, 1)));
    expect(unlockDescriptor(descriptor(), run).isInitialized).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testWhatIsRefused
  it("refuses what is not worked out", () => {
    const me = region(21, 0x12, [], partition(stream(1, 1)));
    expect(refusal(descriptor(), me)).toEqual({ kind: "unsupported", major: 21 });
    expect(refusal(new Uint8Array(0x4000), me)).toEqual({ kind: "noDescriptor" });
    expect(refusal(new Uint8Array(0), me)).toEqual({ kind: "noDescriptor" });
    expect(refusal(descriptor(), new Uint8Array(0x1000))).toEqual({
      kind: "unsupported",
      major: undefined,
    });
  });

  // @web-only upstream's tests leave the way from the volume to the verdict without a case
  it("reads the order of file 7 into the bench's facts on CSME 11 to 14 alone", () => {
    const read = (major: number, platform: number) => {
      const bytes = region(major, platform, [file(6, [1]), file(7, stream(1))]);
      return readBenchFacts({
        bytes,
        baseOffset: 0,
        regions: [],
        identity: { family: "csme", major },
        mfsInfo: parseMfs(bytes, MFS, MFS_SIZE),
        oemConfiguration: undefined,
        fileTable: undefined,
        descriptorBytes: descriptor(OPEN),
      }).manufacturingState;
    };
    expect(read(14, 2)).toBe("unexpectedCombination");
    expect(read(13, 1)).toBe("unexpectedCombination");
    expect(read(15, 4)).toBe("willNotClose");
  });

  // The order in file 7 decides on CSME 11 to 14 as the flag does from 15.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/DescriptorUnlockerTests.swift#DescriptorUnlockerTests.testTheOrderOfFile7IsPartOfTheVerdict
  it("makes the order of file 7 part of the verdict", () => {
    const common = { hasSwitch: true, liveFilesResolved: false };
    const state = (imageEOM: boolean | undefined, descriptorOpen: boolean) =>
      decideManufacturing({ ...common, imageEOM, descriptorOpen }).state;
    expect(state(true, false)).toBe("willClose");
    expect(state(true, true)).toBe("unexpectedCombination");
    expect(state(false, true)).toBe("willNotClose");
    expect(state(undefined, true)).toBe("willNotClose");
    // CSME 13 can have the live record beside it: the build's order counts.
    for (const [imageEOMConfig, imageEOM] of [
      [undefined, true],
      [1, false],
    ] as const) {
      const verdict = decideManufacturing({
        ...common,
        imageEOMConfig,
        imageEOM,
        liveEOMConfig: 0,
        descriptorOpen: true,
      });
      expect(verdict.state).toBe("unexpectedCombination");
      expect(verdict.basis.page).toBe("imageConfiguration");
      expect(verdict.basis.flexible).toBe(imageEOMConfig === undefined ? undefined : 0);
    }
  });
});
