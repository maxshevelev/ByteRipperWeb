import { describe, expect, it } from "vitest";
import { crc32 } from "@/firmware/me/crypto/checksum";
import { hex, sha256 } from "@/firmware/me/crypto/digest";
import { FileTable, type FileTableEFSEntry } from "@/firmware/me/data/fileTable";
import { efsDefects, efsEvidence, locateEFSFiles } from "@/firmware/me/engine/analyzer";
import {
  efsDataArea,
  efsDataAreaPages,
  efsExtents,
  efsFiles,
  fitcConfigPayload,
  parseEfs,
  parseFitc,
} from "@/firmware/me/fileSystem/efs";
import { decideMfsState, vfsStartsAtZero } from "@/firmware/me/fileSystem/mfs";
import { mfsStateBasisIsIncomplete } from "@/firmware/me/models/firmwareFacts";

/**
 * The EFS volume and the FITC partition. Ported from upstream's `EFSTests`; the
 * fixtures' CRCs come from an independent bitwise implementation, so a shared
 * wrong one cannot fake a "valid".
 */

const PAGE_SIZE = 0x1000;
const PAGE_HEADER_SIZE = 0x10;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const put16 = (bytes: Uint8Array, at: number, value: number) =>
  view(bytes).setUint16(at, value, true);
const put32 = (bytes: Uint8Array, at: number, value: number) =>
  view(bytes).setUint32(at, value >>> 0, true);

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0));
  let at = 0;
  for (const one of parts) {
    out.set(one, at);
    at += one.length;
  }
  return out;
}

function crcFromZero(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1;
  }
  return crc >>> 0;
}

function systemPage(options: {
  dictionary?: number;
  committed?: number;
  reserved?: number;
  revision?: number;
  order: readonly number[];
}): Uint8Array {
  const page = new Uint8Array(PAGE_SIZE).fill(0xff);
  put16(page, 0, 0x0001);
  put16(page, 2, options.dictionary ?? 0x000a);
  put32(page, 4, options.revision ?? 1);
  page[8] = 2;
  page[9] = options.committed ?? 2;
  page[10] = options.reserved ?? 0;
  page[11] = 1;
  put32(page, 12, crcFromZero(page.subarray(0, 12)));
  const index = concat(Uint8Array.from(options.order), new Uint8Array(8), new Uint8Array(4));
  put32(index, options.order.length + 8, crcFromZero(index.subarray(0, options.order.length + 8)));
  page.set(index, PAGE_HEADER_SIZE);
  return page;
}

function dataPage(seed: number, reserved = false): Uint8Array {
  const page = new Uint8Array(PAGE_SIZE).fill(0xff);
  put16(page, 0, 0x0000);
  put16(page, 2, 0x0000);
  put32(page, 4, 1);
  page.fill(0, 8, 12);
  put32(page, 12, crcFromZero(page.subarray(0, 12)));
  if (!reserved) {
    for (let i = 0; i < PAGE_SIZE - PAGE_HEADER_SIZE - 4; i++)
      page[PAGE_HEADER_SIZE + i] = (seed + i) & 0xff;
  }
  put32(page, PAGE_SIZE - 8, 0xffff_ffff);
  const body = page.subarray(PAGE_HEADER_SIZE, PAGE_SIZE - 4);
  put32(page, PAGE_SIZE - 4, reserved ? 0xffff_ffff : crcFromZero(body));
  return page;
}

/** A System page and two Data pages; the order [1, 0] proves the permutation is read. */
const makeVolume = () => concat(systemPage({ order: [1, 0] }), dataPage(0x00), dataPage(0x40));

/** A retired System page: an all-zero header over the index areas it held while live. */
function retiredSystemPage(order: readonly number[]): Uint8Array {
  const page = systemPage({ committed: 2, reserved: 0, order });
  page.fill(0, 0, PAGE_HEADER_SIZE);
  return page;
}

const parse = (region: Uint8Array, absoluteOffset = 0, mfsDictionary?: number) =>
  parseEfs(region, 0, region.length, absoluteOffset, mfsDictionary);

describe("the EFS volume", () => {
  // A volume the firmware has run on: the System page has moved to its second slot and the first
  // one's header is zeroed. Upstream skips it; it is read, and the old page is neither a Data page
  // nor a Scratch page with data in it.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testASystemPageMovedToItsSecondSlotIsRead
  it("reads a volume whose System page moved to its second slot", () => {
    const region = concat(
      retiredSystemPage([0, 1]),
      systemPage({ order: [1, 0] }),
      dataPage(0x00),
      dataPage(0x40)
    );
    const vol = parse(region, 0, 0x0a);
    expect(vol).toBeDefined();
    if (vol === undefined) return;
    expect(vol.systemPageCount).toBe(1);
    expect(vol.retiredSystemPageCount).toBe(1);
    expect(vol.dataPageCount).toBe(2);
    expect(vol.scratchPageCount).toBe(0);
    expect(vol.scratchPagesEmpty).toBe(true);
    expect(vol.dataPageCountMatchesSystem).toBe(true);
    expect(vol.systemHeaderCRCValid).toBe(true);
    expect(vol.indexesCRCValid).toBe(true);
    expect(vol.dataPageOrder).toEqual([1, 0]);
    expect(vol.dataPageHeaderCRCsValid).toBe(true);
    expect(vol.dataPageFooterCRCsValid).toBe(true);
    expect(vol.matchesMFSDictionary).toBe(true);
    const area = efsDataArea(region, 0, region.length, vol.dataPageOrder);
    const body = PAGE_SIZE - PAGE_HEADER_SIZE - 8;
    expect(area.length).toBe(2 * body);
    expect(area[0]).toBe(0x40);
    expect(area[body]).toBe(0x00);
    expect(area[body + 1]).toBe(0x01);
  });

  // The page moves back too: System page on page 0 again, page 1 retired.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testASystemPageMovedBackToItsFirstSlotIsRead
  it("reads a volume whose System page moved back to its first slot", () => {
    const region = concat(
      systemPage({ revision: 3, order: [1, 0] }),
      retiredSystemPage([0, 1]),
      dataPage(0x00),
      dataPage(0x40)
    );
    const vol = parse(region, 0, 0x0a);
    expect(vol?.systemPageCount).toBe(1);
    expect(vol?.retiredSystemPageCount).toBe(1);
    expect(vol?.dataPageCount).toBe(2);
    expect(vol?.revision).toBe(3);
    expect(vol?.dataPageOrder).toEqual([1, 0]);
    const area = efsDataArea(region, 0, region.length, vol?.dataPageOrder ?? []);
    const body = PAGE_SIZE - PAGE_HEADER_SIZE - 8;
    expect(area[0]).toBe(0x40);
    expect(area[body]).toBe(0x00);
  });

  // A dump read while the page was moving holds two System pages: the higher Revision is live,
  // wherever it is, and the two are still reported.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testOfTwoSystemPagesTheHigherRevisionIsLive
  it("takes the System page with the higher Revision as the live one", () => {
    const region = concat(
      systemPage({ revision: 3, order: [0, 1] }),
      systemPage({ revision: 4, order: [1, 0] }),
      dataPage(0x00),
      dataPage(0x40)
    );
    const vol = parse(region, 0, 0x0a);
    if (vol === undefined) throw new Error("no EFS volume");
    expect(vol.systemPageCount).toBe(2);
    expect(vol.revision).toBe(4);
    expect(vol.dataPageOrder).toEqual([1, 0]);
    expect(efsDefects(vol)).toContain("detected 2 System page(s), expected 1");
  });

  // Revision counts the System page's moves: any value from 1 is a volume as it should be.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testRevisionAboveOneIsNoDefectAndZeroIs
  it("takes any Revision from 1 as no defect, and 0 as one", () => {
    const defects = (revision: number): string[] => {
      const vol = parse(
        concat(systemPage({ revision, order: [1, 0] }), dataPage(0x00), dataPage(0x40)),
        0,
        0x0a
      );
      if (vol === undefined) throw new Error("no EFS volume");
      return efsDefects(vol).filter((one) => one.startsWith("Revision"));
    };
    expect(defects(1)).toEqual([]);
    expect(defects(4)).toEqual([]);
    expect(defects(0)).toHaveLength(1);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testARetiredSystemPageAloneIsNoVolume
  it("reads no volume from a retired System page alone", () => {
    expect(
      parse(concat(retiredSystemPage([0, 1]), dataPage(0x00), dataPage(0x40)))
    ).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testParsesSystemVolumeFacts
  it("reads the System page's facts", () => {
    expect(parse(makeVolume(), 0x1000, 0x0a)).toEqual({
      offset: 0x1000,
      pageSize: 0x1000,
      systemPageCount: 1,
      dataPageCount: 2,
      scratchPageCount: 0,
      scratchPagesEmpty: true,
      dataPageCountMatchesSystem: true,
      dictionary: 0x000a,
      revision: 1,
      unknown1: 2,
      dictionaryRevision: 1,
      dataPagesCommitted: 2,
      dataPagesReserved: 0,
      systemHeaderCRCValid: true,
      indexesCRCValid: true,
      firstIndexPaddingEmpty: true,
      dataPageOrder: [1, 0],
      dataPageHeaderCRCsValid: true,
      dataPageFooterCRCsValid: true,
      matchesMFSDictionary: true,
      retiredSystemPageCount: 0,
    });
    // Nothing to list until a table locates the files.
    expect(parse(makeVolume(), 0x1000, 0x0a)?.files).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testMatchesMFSDictionaryNilWhenNoMFS
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testMatchesMFSDictionaryFalseOnMismatch
  it("compares its dictionary with the MFS volume's only when there is one", () => {
    expect(parse(makeVolume())?.matchesMFSDictionary).toBeUndefined();
    expect(parse(makeVolume(), 0, 0x0b)?.matchesMFSDictionary).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testScratchPagesMustBeAllFF
  it("requires scratch pages to be erased", () => {
    const scratch = new Uint8Array(PAGE_SIZE).fill(0xff);
    scratch[0x123] = 0xab;
    const volume = parse(concat(makeVolume(), scratch));
    expect(volume?.scratchPageCount).toBe(1);
    expect(volume?.scratchPagesEmpty).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testDataPageReservedSkipsFooterCheck
  it("skips a reserved data page's footer", () => {
    const volume = parse(
      concat(systemPage({ order: [0, 1] }), dataPage(0x10), dataPage(0x00, true))
    );
    expect(volume?.dataPageHeaderCRCsValid).toBe(true);
    expect(volume?.dataPageFooterCRCsValid).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testCorruptedHeaderCRCReportedNotThrown
  it("reports a corrupted System header CRC", () => {
    const region = makeVolume();
    region[0x0c] = (region[0x0c] ?? 0) ^ 0xff;
    const volume = parse(region);
    expect(volume?.systemHeaderCRCValid).toBe(false);
    expect(volume?.indexesCRCValid).toBe(true);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testCorruptedDataPageHeaderCRCReported
  it("reports a corrupted data page header CRC", () => {
    const region = makeVolume();
    region[PAGE_SIZE + 0x0c] = (region[PAGE_SIZE + 0x0c] ?? 0) ^ 0xff;
    expect(parse(region)?.dataPageHeaderCRCsValid).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testDirtyFirstIndexPaddingReported
  it("reports dirty first index padding", () => {
    const region = makeVolume();
    region[PAGE_HEADER_SIZE + 2] = 0x01;
    expect(parse(region)?.firstIndexPaddingEmpty).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testNonSystemLeadingPageReturnsNil
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testScratchLeadingPageReturnsNil
  it("is nothing without a leading System page", () => {
    expect(parse(dataPage(0x00))).toBeUndefined();
    expect(parse(new Uint8Array(PAGE_SIZE).fill(0xff))).toBeUndefined();
  });
});

function makeFitc(mangle = false): Uint8Array {
  const payload = Uint8Array.from({ length: 0x80 }, (_, i) => (i * 7 + 3) & 0xff);
  const header = new Uint8Array(0x10);
  put32(header, 0, 1);
  put32(header, 8, payload.length);
  put32(header, 4, crc32(concat(header.subarray(0, 4), new Uint8Array(4), header.subarray(8, 12))));
  put32(header, 12, crc32(payload));
  if (mangle) header[0x04] = (header[0x04] ?? 0) ^ 0x80;
  return concat(header, payload);
}

describe("the FITC partition", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testParsesFITCRevision1
  it("reads a revision 1 header", () => {
    const region = makeFitc();
    expect(parseFitc(region, 0, region.length, 0x1000)).toEqual({
      offset: 0x1000,
      headerRevision: 1,
      dataLength: 0x80,
      // Where the payload begins: the partition's position plus its 0x10 header.
      payloadOffset: 0x1010,
      headerCRCStored: crc32(Uint8Array.of(0x01, 0, 0, 0, 0, 0, 0, 0, 0x80, 0, 0, 0)),
      headerCRCValid: true,
      dataCRCStored: crc32(region.subarray(0x10)),
      dataCRCValid: true,
      configLength: undefined,
      paddingAllFF: undefined,
    });
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testCorruptedFITCHeaderCRCReported
  it("reports a corrupted header CRC and keeps the data facts", () => {
    const region = makeFitc(true);
    expect(parseFitc(region, 0, region.length, 0)).toMatchObject({
      headerRevision: 1,
      headerCRCValid: false,
      dataLength: 0x80,
      dataCRCValid: true,
    });
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testNonRevision1FITCAlphaLayout
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testNonRevision1DirtyPaddingReported
  it("reads the alpha layout's length and padding", () => {
    const config = Uint8Array.from({ length: 0x20 }, (_, i) => i);
    const region = new Uint8Array(0x200).fill(0xff);
    put32(region, 0, config.length);
    region.set(config, 4);
    expect(parseFitc(region, 0, region.length, 0)).toMatchObject({
      headerRevision: config.length,
      configLength: config.length,
      paddingAllFF: true,
      dataLength: undefined,
      headerCRCStored: undefined,
    });

    region[0x100] = 0x00;
    expect(parseFitc(region, 0, region.length, 0)?.paddingAllFF).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testThePayloadIsHandedOutFromBehindTheHeader
  it("hands the payload out from behind the header", () => {
    const region = makeFitc();
    const payload = fitcConfigPayload(region, 0, region.length);
    expect(payload?.length).toBe(0x80);
    expect(Array.from(payload?.slice(0, 2) ?? [])).toEqual([3, 10]);
    expect(parseFitc(region, 0, region.length, 0x31_5000)?.payloadOffset).toBe(0x31_5010);

    // The alpha layout: its first u32 *is* the length, and the payload starts
    // just past it.
    const alpha = concat(
      Uint8Array.from([0x20, 0, 0, 0]),
      Uint8Array.from({ length: 0x20 }, (_, i) => i),
      new Uint8Array(0x100).fill(0xff)
    );
    const alphaPayload = fitcConfigPayload(alpha, 0, alpha.length);
    expect(alphaPayload?.length).toBe(0x20);
    expect(alphaPayload?.[0]).toBe(0);
    expect(parseFitc(alpha, 0, alpha.length, 0x1000)?.payloadOffset).toBe(0x1004);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAPayloadLongerThanThePartitionIsNil
  it("is nothing when the payload runs past the partition", () => {
    const region = new Uint8Array(0x40);
    put32(region, 0, 1);
    put32(region, 8, 0x1000);
    expect(fitcConfigPayload(region, 0, region.length)).toBeUndefined();

    const empty = new Uint8Array(0x40);
    put32(empty, 0, 1);
    expect(fitcConfigPayload(empty, 0, empty.length)).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testRegionTooSmallForFITCReturnsNil
  it("is nothing too small for a header", () => {
    expect(parseFitc(new Uint8Array(0x0f), 0, 0x0f, 0)).toBeUndefined();
  });
});

// MARK: The file walk (efs_anl 8745–8850)

/** Little-endian 16 bits, as the metadata words are stored. */
const le16 = (value: number) => Uint8Array.from([value & 0xff, (value >>> 8) & 0xff]);

/**
 * The tail an Integrity-protected file ends with — the same
 * `MFS_Integrity_Table` the MFS split tests build, not a structure of its own.
 */
function integrityFixture(options: {
  size: number;
  flags: number;
  hmac: Uint8Array;
  nonce: Uint8Array;
  arRandom?: number;
  arCounter?: number;
}): Uint8Array {
  const out = new Uint8Array(options.size);
  out.set(options.hmac.subarray(0, options.size));
  if (options.size === 0x28) {
    put32(out, 0x10, options.flags);
    put32(out, 0x14, options.arRandom ?? 0);
    put32(out, 0x18, options.arCounter ?? 0);
    out.set(options.nonce, 0x1c);
  } else {
    put32(out, 0x20, options.flags);
    put32(out, 0x24, options.arRandom ?? 0);
    put32(out, 0x28, options.arCounter ?? 0);
    out.set(options.nonce, 0x24);
  }
  return out;
}

/** An `EFST` record, as the table would hand one over. */
const efstEntry = (options: {
  dataOffset: number;
  size: number;
  fileID: number;
  name: string;
}): FileTableEFSEntry => ({
  dataOffset: options.dataOffset,
  page: 0,
  pageOffset: options.dataOffset,
  size: options.size,
  fileID: options.fileID,
  reserved: 0,
  name: options.name,
});

const csme15 = { variant: "CSME", major: 15, minor: 0, platform: 4 };

describe("the EFS data area", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testTheDataAreaIsTheDataPagesInIndexOrder
  it("is the Data pages in index order", () => {
    const region = makeVolume();
    const area = efsDataArea(region, 0, region.length, [1, 0]);
    const pageData = PAGE_SIZE - PAGE_HEADER_SIZE - 0x08;
    expect(area.length).toBe(2 * pageData);
    // Index [1, 0]: the second physical Data page comes first, and its body
    // starts at its own seed.
    expect(area[0]).toBe(0x40);
    expect(area[pageData]).toBe(0x00);
  });

  // Where the data area comes from: each Data page's body in index order, and a
  // span of the area as stretches of the image — cut at a page's end, and read
  // back as the area's own bytes.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testASpanOfTheDataAreaIsFoundInThePagesItCameFrom
  it("finds a span of the area in the pages it came from", () => {
    const region = makeVolume();
    const order = [1, 0];
    const area = efsDataArea(region, 0, region.length, order);
    const pages = efsDataAreaPages(region, 0, region.length, order);
    const body = PAGE_SIZE - PAGE_HEADER_SIZE - 0x08;
    expect(pages).toEqual([
      { start: 2 * PAGE_SIZE + PAGE_HEADER_SIZE, end: 3 * PAGE_SIZE - 8 },
      { start: PAGE_SIZE + PAGE_HEADER_SIZE, end: 2 * PAGE_SIZE - 8 },
    ]);

    const span = { start: body - 0x10, end: body + 0x20 };
    const extents = efsExtents(span, pages) ?? [];
    // Cut where the first page's body ends.
    expect(extents.map((one) => one.end - one.start)).toEqual([0x10, 0x20]);
    const read = Uint8Array.from(
      extents.flatMap((one) => [...region.subarray(one.start, one.end)])
    );
    expect(read).toEqual(area.subarray(span.start, span.end));

    const first = pages[0]?.start ?? 0;
    expect(efsExtents({ start: 0x20, end: 0x30 }, pages)).toEqual([
      { start: first + 0x20, end: first + 0x30 },
    ]);
    // A span past the area has no place.
    expect(efsExtents({ start: 2 * body - 4, end: 2 * body + 4 }, pages)).toBeUndefined();
  });

  // Pages that follow each other in the image as in the area still have a footer
  // and a header between them, so the extents are joined only where the bytes
  // really touch.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testExtentsJoinOnlyWhereTheyTouch
  it("joins extents only where they touch", () => {
    expect(
      efsExtents({ start: 0, end: 8 }, [
        { start: 0x100, end: 0x104 },
        { start: 0x104, end: 0x110 },
      ])
    ).toEqual([{ start: 0x100, end: 0x108 }]);
    expect(
      efsExtents({ start: 0, end: 8 }, [
        { start: 0x100, end: 0x104 },
        { start: 0x200, end: 0x210 },
      ])
    ).toEqual([
      { start: 0x100, end: 0x104 },
      { start: 0x200, end: 0x204 },
    ]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testTheDataAreaIsEmptyWhenTheIndexOrderIsNotAPermutation
  it("is empty when the index order is not a permutation", () => {
    const region = makeVolume();
    expect(efsDataArea(region, 0, region.length, [0, 0]).length).toBe(0);
    expect(efsDataArea(region, 0, region.length, [1]).length).toBe(0);
    expect(efsDataArea(region, 0, region.length, [0, 5]).length).toBe(0);
  });
});

describe("the EFS file walk", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAFileIsAsLongAsItsOwnMetadataSays
  it("takes a file's length from its own metadata", () => {
    const area = new Uint8Array(0x200).fill(0xff);
    area.set(le16(0x20), 0x10);
    area.set(le16(0xab12), 0x12);
    const files = efsFiles({
      dataArea: area,
      entries: [efstEntry({ dataOffset: 0x10, size: 0x100, fileID: 7, name: "SOME_FILE" })],
      integrityFileIDs: new Set(),
      ...csme15,
    });
    expect(files[0]?.fileID).toBe(7);
    expect(files[0]?.dataOffset).toBe(0x10);
    expect(files[0]?.storedSize).toBe(0x20);
    expect(files[0]?.contentSize).toBe(0x20);
    expect(files[0]?.metadataUnknown).toBe(0xab12);
    expect(files[0]?.integrity).toBeUndefined();
    expect(files[0]?.contentDigest).toBe(hex(sha256(area.subarray(0x14, 0x34))));
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAFlaggedFileIsSplitFromTheTableItEndsWith
  it("splits a flagged file from the table it ends with", () => {
    const table = integrityFixture({
      size: 0x28,
      flags: 0x2,
      hmac: new Uint8Array(16).fill(0xa1),
      nonce: new Uint8Array(12).fill(0xb2),
      arRandom: 0x55,
      arCounter: 9,
    });
    const first = concat(le16(0x40 + 0x28), le16(0x1111), new Uint8Array(0x40).fill(0x33), table);
    const area = concat(first, le16(0x10), le16(0x2222), new Uint8Array(0x10).fill(0x44));
    const files = efsFiles({
      dataArea: area,
      entries: [
        efstEntry({ dataOffset: 0, size: 0x100, fileID: 5, name: "FLAGGED" }),
        efstEntry({ dataOffset: first.length, size: 0x100, fileID: 6, name: "PLAIN" }),
      ],
      integrityFileIDs: new Set([5]),
      ...csme15,
    });
    expect(files.map((one) => one.fileID)).toEqual([5, 6]);
    expect(files[0]?.storedSize).toBe(0x40 + 0x28);
    expect(files[0]?.contentSize).toBe(0x40);
    expect(files[0]?.integrity?.size).toBe(0x28);
    expect(files[0]?.integrity?.arCounter).toBe(9);
    expect(files[0]?.integrity?.hmacHex.slice(0, 4)).toBe("A1A1");
    // The digest is of the content, the table left off.
    expect(files[0]?.contentDigest).toBe(hex(sha256(new Uint8Array(0x40).fill(0x33))));
    expect(files[1]?.contentSize).toBe(0x10);
    expect(files[1]?.integrity).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnAbsurdCounterMeansTheEFSTableSitsTenBytesEarlier
  it("reads the table 0x10 earlier when the counter is absurd", () => {
    const table = integrityFixture({
      size: 0x28,
      flags: 0x2,
      hmac: new Uint8Array(16).fill(0xc3),
      nonce: new Uint8Array(12).fill(0xd4),
      arRandom: 0x7,
      arCounter: 4,
    });
    const area = concat(
      le16(0x20 + 0x38),
      le16(0),
      new Uint8Array(0x20).fill(0x66),
      table,
      new Uint8Array(0x10).fill(0xee)
    );
    const files = efsFiles({
      dataArea: area,
      entries: [efstEntry({ dataOffset: 0, size: 0x100, fileID: 4, name: "EXTRA" })],
      integrityFileIDs: new Set([4]),
      ...csme15,
    });
    expect((files[0]?.storedSize ?? 0) - (files[0]?.contentSize ?? 0)).toBe(0x38);
    expect(files[0]?.contentSize).toBe(0x20);
    expect(files[0]?.integrity?.arCounter).toBe(4);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnUnwrittenFileIsNotListed
  it("does not list an unwritten file", () => {
    const area = new Uint8Array(0x100).fill(0xff);
    area.set(le16(0xffff), 0);
    const files = efsFiles({
      dataArea: area,
      entries: [efstEntry({ dataOffset: 0, size: 0x80, fileID: 3, name: "NEVER_WRITTEN" })],
      integrityFileIDs: new Set(),
      ...csme15,
    });
    expect(files).toEqual([]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAFileLongerThanTheTableAllowsIsSkipped
  it("skips a file longer than the table allows", () => {
    const area = new Uint8Array(0x200);
    area.set(le16(0x81), 0);
    const files = efsFiles({
      dataArea: area,
      entries: [efstEntry({ dataOffset: 0, size: 0x80, fileID: 2, name: "TOO_LONG" })],
      integrityFileIDs: new Set(),
      ...csme15,
    });
    expect(files).toEqual([]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnEntryPastTheDataAreaIsSkipped
  it("skips an entry past the data area", () => {
    const area = new Uint8Array(0x40);
    area.set(le16(0x20), 0x30);
    const files = efsFiles({
      dataArea: area,
      entries: [
        efstEntry({ dataOffset: 0x100, size: 0x80, fileID: 1, name: "BEYOND" }),
        efstEntry({ dataOffset: 0x30, size: 0x80, fileID: 2, name: "CUT_OFF" }),
      ],
      integrityFileIDs: new Set(),
      ...csme15,
    });
    expect(files).toEqual([]);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAFlaggedFileTooShortForItsTableHasNoContent
  it("gives a flagged file too short for its table no content", () => {
    const area = new Uint8Array(0x40);
    area.set(le16(0x10), 0);
    const files = efsFiles({
      dataArea: area,
      entries: [efstEntry({ dataOffset: 0, size: 0x80, fileID: 8, name: "SHORT" })],
      integrityFileIDs: new Set([8]),
      ...csme15,
    });
    expect(files[0]?.storedSize).toBe(0x10);
    expect(files[0]?.contentSize).toBe(0);
    expect(files[0]?.integrity).toBeUndefined();
  });
});

describe("CSME 18 and later: the tools' tables", () => {
  /**
   * A CSME 18-shaped volume (dictionary 0B, 12 + 6 Data pages, index in order), its Data pages
   * erased unless `written` puts metadata and bytes at a data-area offset.
   */
  const body = PAGE_SIZE - PAGE_HEADER_SIZE - 0x08;
  function csme18Volume(
    written: readonly { readonly offset: number; readonly size: number }[] = []
  ): Uint8Array {
    const order = Array.from({ length: 18 }, (_, at) => at);
    const pages = order.map(() => dataPage(0, true));
    for (const file of written) {
      const bytes = [file.size & 0xff, file.size >> 8, 0x12, 0x34, ...Array(file.size).fill(0x5a)];
      bytes.forEach((byte, index) => {
        const at = file.offset + index;
        const page = pages[Math.floor(at / body)];
        if (page !== undefined) page[PAGE_HEADER_SIZE + (at % body)] = byte;
      });
    }
    return concat(systemPage({ dictionary: 0x000b, committed: 12, reserved: 6, order }), ...pages);
  }

  /**
   * The EFS step as the analyzer takes it, on a CSME 18.0.5 image whose MFS volume names platform
   * 0x12 / dictionary 0B and with FITC and CDMD present: the volume located (or not), the
   * evidence, the state.
   */
  function csme18State(region: Uint8Array, fileTable?: FileTable, platform = 0x12) {
    const parsed = parse(region, 0, 0x0b);
    if (parsed === undefined) throw new Error("no EFS volume");
    const area = efsDataArea(region, 0, region.length, parsed.dataPageOrder);
    const located = locateEFSFiles({
      area,
      volume: parsed,
      fileTable,
      mfsPlatform: platform,
      mfsDictionary: 0x0b,
      family: "csme",
      firmware: { major: 18, minor: 0, hotfix: 5, build: 2098 },
    });
    const volume =
      located === undefined
        ? parsed
        : {
            ...parsed,
            files: efsFiles({
              dataArea: area,
              entries: located.entries,
              integrityFileIDs: located.protected,
              variant: "CSME",
              major: 18,
              minor: 0,
              platform: located.platform,
            }),
            fileTable: located.table,
            ...(located.emptyUnderEveryTable === true ? { emptyUnderEveryTable: true } : {}),
          };
    const decided = decideMfsState({
      vfsStartsAtZero: vfsStartsAtZero("CSME", 18, 0),
      presentFileIndices: [],
      efs: efsEvidence(volume, 0),
      configuration: ["FITC", "CDMD"],
    });
    return { located, ...decided };
  }

  // What a fresh CSME 18 image reads: an EFS with nothing written confirms no tool's table, but
  // every table that could have built it reads it as empty, and nothing else is in it — so it is
  // known to hold no file, and the state is Configured, complete.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnErasedCSME18VolumeIsKnownEmptyAndConfigured
  it("knows an erased CSME 18 volume empty, and reads it Configured", () => {
    const result = csme18State(csme18Volume());
    expect(result.located?.emptyUnderEveryTable).toBe(true);
    expect(result.located?.table).toBeUndefined();
    expect(result.state).toBe("configured");
    expect(result.basis.efs).toEqual({ kind: "noFileContent" });
    expect(result.basis.decidedBy).toBe("configuration");
    expect(mfsStateBasisIsIncomplete(result.basis)).toBe(false);
  });

  // The same, as MFIT lays a volume out: every slot's metadata written with a Size of 0xFFFF and
  // its second word set. Still empty.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testUnwrittenSlotMetadataLeavesTheVolumeEmpty
  it("leaves a volume of unwritten slot metadata empty", () => {
    const region = csme18Volume();
    for (const at of [0, 0x303c, 0x3878, 0x6fd6]) {
      const page = PAGE_SIZE * (1 + Math.floor(at / body)) + PAGE_HEADER_SIZE + (at % body);
      region.set([0xff, 0xff, 0x6c, 0x2d], page);
    }
    const result = csme18State(region);
    expect(result.located?.emptyUnderEveryTable).toBe(true);
    expect(result.basis.efs).toEqual({ kind: "noFileContent" });
  });

  // A file written where no candidate table places one is not missed: the volume is not called
  // empty, and the state stays Undetermined.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAFileNoCandidatePlacesKeepsTheVolumeUnknown
  it("keeps a volume unknown when a file sits where no candidate places one", () => {
    const result = csme18State(csme18Volume([{ offset: 0x3878, size: 0x20 }]));
    expect(result.located).toBeUndefined();
    expect(result.basis.efs).toEqual({ kind: "filesNotNamed" });
    expect(mfsStateBasisIsIncomplete(result.basis)).toBe(true);
  });

  // A booted one: a file written where MFIT 18's table puts SMIP locates the volume with the
  // nearer 18.x tool's table, and the state is Initialized on the EFS step.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAWrittenCSME18VolumeIsLocatedWithTheToolsTableAndInitialized
  it("locates a written CSME 18 volume with the tool's table and reads it Initialized", () => {
    const result = csme18State(csme18Volume([{ offset: 3 * body + 132, size: 0x40 }]));
    expect(result.located?.table).toBe("mfit-18.0.10.2285-0B");
    expect(result.state).toBe("initialized");
    expect(result.basis.efs).toEqual({ kind: "holdsFiles" });
    expect(result.basis.decidedBy).toBe("efs");
  });

  /**
   * A `FileTable.dat` whose `FTBL` and `EFST` for 0B revision 1 sit on `platform` — the real file
   * has an `FTBL` for 01/0B — and whose `EFST` puts one 0x40-byte file at the start of the data
   * area, a layout no CSME 18 volume has.
   */
  function otherGenerationTable(platform: string): FileTable {
    const table = FileTable.parse(`{ "${platform}": { "0B": {
      "FTBL": { "10009900": "/home/old/file,1,0,0,0,0,99,0,0" },
      "EFST": { "01": { "00000000": "0,0,64,99,0,OLD" } } } } }`);
    expect(table.resolve(Number.parseInt(platform, 16), 0x0b).missing).toBe(false);
    return table;
  }

  // The real `FileTable.dat` has no EFST on the default platform (01), so today 0x12 resolves to
  // no table at all; were one added, an erased CSME 18 volume must still be left unnamed, not read
  // by it as "no content".
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnAssumedOtherGenerationTableIsNotUsedForAnErasedCSME18Volume
  it("does not read an erased CSME 18 volume by another generation's assumed table", () => {
    const result = csme18State(csme18Volume(), otherGenerationTable("01"));
    // The other generation's table places nothing: the volume is known empty through the tools'
    // own tables instead.
    expect(result.located?.entries).toEqual([]);
    expect(result.located?.emptyUnderEveryTable).toBe(true);
    expect(result.basis.efs).toEqual({ kind: "noFileContent" });
    expect(mfsStateBasisIsIncomplete(result.basis)).toBe(false);
  });

  // Nor may it name a written one the tools' tables cannot agree on — and where one is
  // confirmed, that one is used instead.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testAnAssumedOtherGenerationTableGivesWayToTheToolsTable
  it("lets another generation's assumed table give way to the tool's", () => {
    const result = csme18State(
      csme18Volume([{ offset: 3 * body + 132, size: 0x40 }]),
      otherGenerationTable("01")
    );
    expect(result.located?.table).toBe("mfit-18.0.10.2285-0B");
    expect(result.state).toBe("initialized");
  });

  // A table reached through the volume's own platform is not a guess: it stands even where no
  // tool's table is confirmed.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.testATableForTheVolumesOwnPlatformStands
  it("keeps a table found through the volume's own platform", () => {
    const result = csme18State(csme18Volume(), otherGenerationTable("12"));
    expect(result.located).toBeDefined();
    expect(result.located?.table).toBeUndefined();
    expect(result.basis.efs).toEqual({ kind: "noFileContent" });
  });
});
