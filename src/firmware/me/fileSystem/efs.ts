import type { ImageRange } from "@/firmware/imageReader";
import { crc32, crc32FromZero } from "@/firmware/me/crypto/checksum";
import { hex, sha256 } from "@/firmware/me/crypto/digest";
import type { FileTableEFSEntry } from "@/firmware/me/data/fileTable";
import { integrityTable, secHeaderSize } from "@/firmware/me/fileSystem/mfs";
import type {
  EFSFile,
  EFSVolume,
  MFSIntegrityTable,
  OEMConfiguration,
} from "@/firmware/me/models/fileSystemFacts";

/**
 * The EFS volume and the FITC OEM Configuration partition — upstream `efs_anl`
 * and `fitc_anl` — as raw `$FPT` partitions of the newer whole-flash layout.
 *
 * `parseEfs` is the byte-derived structural decode: the page inventory, the
 * System page fields, the index permutation and the CRCs of the page headers,
 * index areas and Data page footers. The file walk that follows it (`efsDataArea`
 * + `efsFiles`) needs the external `FileTable.dat`: an EFS volume's pages are one
 * flat byte area, and the offsets that cut it into files are the EFST records,
 * with the Integrity flag that decides each file's end coming from the FTBL rows
 * beside them — which is why upstream calls that read necessary and not optional
 * (MEA.py 8846). Reading the FITC's config records needs the same table.
 *
 * Ported from `Packages/MEFirmware/FileSystem/EFS.swift`.
 */

/**
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.pageSize
 */
export const PAGE_SIZE = 0x1000;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.pageHeaderSize */
export const PAGE_HEADER_SIZE = 0x10;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.crcLength */
const CRC_LENGTH = 0x04;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.indexPaddingLength */
export const INDEX_PADDING_LENGTH = 0x08;
/**
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#FITCParser
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#FITCParser.headerSize
 */
const FITC_HEADER_SIZE = 0x10;

const u16 = (bytes: Uint8Array, at: number): number | undefined =>
  at >= 0 && at + 2 <= bytes.length
    ? ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8)) >>> 0
    : undefined;

const u32 = (bytes: Uint8Array, at: number): number | undefined =>
  at >= 0 && at + 4 <= bytes.length
    ? ((bytes[at] ?? 0) |
        ((bytes[at + 1] ?? 0) << 8) |
        ((bytes[at + 2] ?? 0) << 16) |
        ((bytes[at + 3] ?? 0) << 24)) >>>
      0
    : undefined;

const allErased = (bytes: Uint8Array): boolean => bytes.every((byte) => byte === 0xff);

/**
 * The EFS volume in `bytes[offset, offset + size)`. Nothing when it holds no
 * System page.
 *
 * Ours, past upstream: upstream reads only a volume whose page 0 is the System
 * page — a volume as the Flash Image Tool builds it. The System page has two
 * slots, pages 0 and 1, and the firmware moves it between them, zeroing the old
 * page's header; a board that has run for a while has its System page on page 1.
 * Here the System page is found wherever it is, and a page whose header is all
 * zero is a retired System page — a Data page's header never is.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.parse
 */
export function parseEfs(
  bytes: Uint8Array,
  offset: number,
  size: number,
  absoluteOffset: number,
  mfsDictionary: number | undefined
): EFSVolume | undefined {
  if (offset < 0 || size < PAGE_SIZE || offset + size > bytes.length) return undefined;
  const buffer = bytes.subarray(offset, offset + size);
  const pageCount = Math.floor(buffer.length / PAGE_SIZE);
  if (pageCount < 1) return undefined;

  // Page inventory by header (`efsPageKind`). Scratch pages must be erased; a
  // retired System page keeps its old index areas and is not checked.
  const systemPages: number[] = [];
  const dataPages: number[] = [];
  let retiredSystemPageCount = 0;
  let scratchPageCount = 0;
  let scratchPagesEmpty = true;
  for (let page = 0; page < pageCount; page++) {
    const base = page * PAGE_SIZE;
    switch (efsPageKind(buffer, base)) {
      case "system":
        systemPages.push(base);
        break;
      case "data":
        dataPages.push(base);
        break;
      case "retiredSystem":
        retiredSystemPageCount++;
        break;
      case "scratch":
        if (!allErased(buffer.subarray(base, base + PAGE_SIZE))) scratchPagesEmpty = false;
        scratchPageCount++;
        break;
    }
  }
  // No System page anywhere: no EFS volume. Of two — a dump read while the page
  // was moving — the live one has the higher Revision, which each move raises.
  let liveSystem: number | undefined;
  for (const base of systemPages) {
    if (
      liveSystem === undefined ||
      (u32(buffer, liveSystem + 0x04) ?? 0) < (u32(buffer, base + 0x04) ?? 0)
    ) {
      liveSystem = base;
    }
  }
  if (liveSystem === undefined) return undefined;
  const system = liveSystem;
  const dictionary = u16(buffer, system + 0x02) ?? 0;
  const revision = u32(buffer, system + 0x04) ?? 0;
  const unknown1 = buffer[system + 0x08] ?? 0;
  const dataPagesCommitted = buffer[system + 0x09] ?? 0;
  const dataPagesReserved = buffer[system + 0x0a] ?? 0;
  const dictionaryRevision = buffer[system + 0x0b] ?? 0;
  const systemHeaderCRCValid =
    crc32FromZero(buffer.subarray(system, system + 0x0c)) === (u32(buffer, system + 0x0c) ?? 0);

  // Each index area on the System page is [one byte per Data page][8 zero
  // padding][CRC].
  const sysDataCount = dataPagesCommitted + dataPagesReserved;
  const indexAreaSize = sysDataCount + INDEX_PADDING_LENGTH + CRC_LENGTH;
  const firstPaddingStart = PAGE_HEADER_SIZE + sysDataCount;
  const firstIndexPaddingEmpty =
    firstPaddingStart + INDEX_PADDING_LENGTH <= PAGE_SIZE &&
    buffer
      .subarray(system + firstPaddingStart, system + firstPaddingStart + INDEX_PADDING_LENGTH)
      .every((byte) => byte === 0x00);

  // The current index area is the last one written: it sits just before the
  // page's first run of free space big enough for one more.
  let indexOffset = -1;
  if (indexAreaSize <= PAGE_SIZE - PAGE_HEADER_SIZE) {
    for (let probe = PAGE_HEADER_SIZE; probe <= PAGE_SIZE - indexAreaSize; probe++) {
      if (allErased(buffer.subarray(system + probe, system + probe + indexAreaSize))) {
        indexOffset = probe - indexAreaSize;
        break;
      }
    }
  }

  const dataPageOrder: number[] = [];
  let indexesCRCValid = false;
  if (indexOffset >= 0) {
    let valid = true;
    for (let index = 0; index < sysDataCount; index++) {
      if (indexOffset + index >= buffer.length - system) {
        valid = false;
        break;
      }
      dataPageOrder.push(buffer[system + indexOffset + index] ?? 0);
    }
    if (valid) {
      const start = system + indexOffset;
      const end = start + sysDataCount + INDEX_PADDING_LENGTH;
      indexesCRCValid = crc32FromZero(buffer.subarray(start, end)) === (u32(buffer, end) ?? 0);
    }
  }

  // Data page CRCs, in index order. A reserved page — its body erased and its
  // footer CRC erased too — has no footer to check.
  let dataPageHeaderCRCsValid = true;
  let dataPageFooterCRCsValid = true;
  const orderValid =
    dataPageOrder.length === dataPages.length &&
    dataPageOrder.every((value) => value < dataPages.length);
  if (orderValid) {
    for (const value of dataPageOrder) {
      const base = dataPages[value] ?? 0;
      if (crc32FromZero(buffer.subarray(base, base + 0x0c)) !== (u32(buffer, base + 0x0c) ?? 0)) {
        dataPageHeaderCRCsValid = false;
      }
      const body = buffer.subarray(base + PAGE_HEADER_SIZE, base + PAGE_SIZE - CRC_LENGTH);
      const footer = u32(buffer, base + PAGE_SIZE - CRC_LENGTH) ?? 0;
      const skip = allErased(body) && footer === 0xffff_ffff;
      if (!skip && crc32FromZero(body) !== footer) dataPageFooterCRCsValid = false;
    }
  } else {
    dataPageHeaderCRCsValid = dataPages.length === 0;
    dataPageFooterCRCsValid = dataPages.length === 0;
  }

  return {
    offset: absoluteOffset,
    pageSize: PAGE_SIZE,
    systemPageCount: systemPages.length,
    dataPageCount: dataPages.length,
    scratchPageCount,
    scratchPagesEmpty,
    dataPageCountMatchesSystem: dataPages.length === sysDataCount,
    dictionary,
    revision,
    unknown1,
    dictionaryRevision,
    dataPagesCommitted,
    dataPagesReserved,
    systemHeaderCRCValid,
    indexesCRCValid,
    firstIndexPaddingEmpty,
    dataPageOrder,
    dataPageHeaderCRCsValid,
    dataPageFooterCRCsValid,
    matchesMFSDictionary: mfsDictionary === undefined ? undefined : dictionary === mfsDictionary,
    retiredSystemPageCount,
  };
}

/**
 * The volume's data area: its Data pages in System-index order, each
 * contributing the bytes between its 0x10 header and its 0x8 footer (upstream
 * `efs_data_all`). This is the buffer the EFS table's offsets are offsets into —
 * the volume has no other notion of a file position.
 *
 * Empty when `order` is not a permutation of the volume's Data pages: the index
 * area is what says which physical page is the logical first, and without a
 * usable one there is no data area to speak of.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.dataArea
 */
export function efsDataArea(
  bytes: Uint8Array,
  offset: number,
  size: number,
  order: readonly number[]
): Uint8Array {
  if (offset < 0 || size < PAGE_SIZE || offset + size > bytes.length) return new Uint8Array(0);
  const buffer = bytes.subarray(offset, offset + size);
  const bases = efsDataPageBases(buffer);
  const permutation =
    order.length === bases.length &&
    order.every((value) => value >= 0 && value < bases.length) &&
    new Set(order).size === order.length;
  if (!permutation) return new Uint8Array(0);
  const pageBytes = PAGE_SIZE - PAGE_HEADER_SIZE - FOOTER_SIZE;
  const area = new Uint8Array(bases.length * pageBytes);
  order.forEach((value, at) => {
    const base = bases[value] ?? 0;
    area.set(
      buffer.subarray(base + PAGE_HEADER_SIZE, base + PAGE_SIZE - FOOTER_SIZE),
      at * pageBytes
    );
  });
  return area;
}

/**
 * Where the data area's bytes are: for each Data page in System-index order, the
 * stretch of `bytes` its contribution to the area comes from — the same pages, in
 * the same order, `efsDataArea` reads. Empty where `efsDataArea` is.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.dataAreaPages
 */
export function efsDataAreaPages(
  bytes: Uint8Array,
  offset: number,
  size: number,
  order: readonly number[]
): ImageRange[] {
  if (offset < 0 || size < PAGE_SIZE || offset + size > bytes.length) return [];
  const buffer = bytes.subarray(offset, offset + size);
  const bases = efsDataPageBases(buffer);
  const permutation =
    order.length === bases.length &&
    order.every((value) => value >= 0 && value < bases.length) &&
    new Set(order).size === order.length;
  if (!permutation) return [];
  return order.map((value) => {
    const base = offset + (bases[value] ?? 0);
    return { start: base + PAGE_HEADER_SIZE, end: base + PAGE_SIZE - FOOTER_SIZE };
  });
}

/**
 * `span` of the data area as stretches of the image, in the data area's order:
 * cut where a page's contribution ends, and joined where the next one happens to
 * follow it in the image. `pages` are `efsDataAreaPages`, already moved to image
 * addresses; undefined when the span runs past them.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.extents
 */
export function efsExtents(
  span: ImageRange,
  pages: readonly ImageRange[]
): ImageRange[] | undefined {
  const result: ImageRange[] = [];
  let areaStart = 0;
  for (const page of pages) {
    const length = page.end - page.start;
    const areaEnd = areaStart + length;
    const lower = Math.max(span.start, areaStart);
    const upper = Math.min(span.end, areaEnd);
    if (lower < upper) {
      const piece = {
        start: page.start + lower - areaStart,
        end: page.start + upper - areaStart,
      };
      const last = result.at(-1);
      if (last !== undefined && last.end === piece.start) {
        result[result.length - 1] = { start: last.start, end: piece.end };
      } else {
        result.push(piece);
      }
    }
    areaStart = areaEnd;
  }
  const total = result.reduce((sum, one) => sum + (one.end - one.start), 0);
  return total === span.end - span.start ? result : undefined;
}

/**
 * The physical bases of the volume's Data pages, in page order — the same
 * classification `parseEfs` makes (`efsPageKind`).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.dataPageBases
 */
function efsDataPageBases(buffer: Uint8Array): number[] {
  const bases: number[] = [];
  for (let page = 0; page < Math.floor(buffer.length / PAGE_SIZE); page++) {
    if (efsPageKind(buffer, page * PAGE_SIZE) === "data") bases.push(page * PAGE_SIZE);
  }
  return bases;
}

/**
 * What a page is, by its header: `system` (a Dictionary in neither 0x0000 nor
 * 0xFFFF), `retiredSystem` (a header of nothing but zeros — the slot the System
 * page moved away from), `data` (a written Unknown0) or `scratch` (anything
 * else — an erased page).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.PageKind
 */
export type EFSPageKind = "system" | "data" | "retiredSystem" | "scratch";

/**
 * What the page at `base` is, by its header (`EFSPageKind`).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.pageKind
 */
export function efsPageKind(buffer: Uint8Array, base: number): EFSPageKind {
  const dictionary = u16(buffer, base + 0x02) ?? 0;
  const unknown0 = u16(buffer, base) ?? 0xffff;
  if (dictionary !== 0x0000 && dictionary !== 0xffff) return "system";
  if (
    base + PAGE_HEADER_SIZE <= buffer.length &&
    buffer.subarray(base, base + PAGE_HEADER_SIZE).every((byte) => byte === 0)
  ) {
    return "retiredSystem";
  }
  return unknown0 !== 0xffff ? "data" : "scratch";
}

/**
 * `EFS_Page_Footer`: the eight bytes a Data page ends with, which the data area
 * stops before. The footer's last four are the CRC that covers the rest.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.pageFooterSize
 * @upstream-differs the footer is read as its CRC, at PAGE_SIZE - CRC_LENGTH
 */
export const FOOTER_SIZE = 0x08;
/**
 * `EFS_File_Metadata`: two 16-bit words in front of every file's content.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.metadataSize
 */
export const METADATA_SIZE = 0x04;

/**
 * The volume's files: one per EFS table entry that the data area actually
 * carries, in the order they sit there.
 *
 * Each entry gives an offset; the four bytes there are the file's own metadata,
 * and its `Size` — preferred over the table's length, as upstream prefers it —
 * is how much follows. `integrityFileIDs` are the files the FTBL rows flag as
 * Integrity-protected: their content ends with an `MFS_Integrity_Table`, and
 * nothing in the EFS bytes says so, which is why the flags are an argument.
 *
 * Skipped, exactly as upstream skips them: an entry the data area is too small
 * to hold, a metadata `Size` of 0xFFFF (a file never written), and a file whose
 * metadata claims more bytes than the table allotted it — the table is then the
 * wrong one for this volume, and cutting the area at its offsets would name
 * bytes that belong to something else.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#EFSParser.files
 */
export function efsFiles(options: {
  readonly dataArea: Uint8Array;
  readonly entries: readonly FileTableEFSEntry[];
  readonly integrityFileIDs: ReadonlySet<number>;
  readonly variant: string;
  readonly major: number;
  readonly minor: number;
  readonly platform: number;
}): EFSFile[] {
  const { dataArea, entries, integrityFileIDs, variant, major, minor, platform } = options;
  const sec = secHeaderSize(variant, major, minor, platform);
  const result: EFSFile[] = [];
  for (const entry of [...entries].sort((a, b) => a.dataOffset - b.dataOffset)) {
    const start = entry.dataOffset;
    if (start < 0 || start + METADATA_SIZE > dataArea.length) continue;
    const storedSize = u16(dataArea, start);
    const unknown = u16(dataArea, start + 0x02);
    if (storedSize === undefined || unknown === undefined) continue;
    if (storedSize === 0xffff) continue;
    if (storedSize > entry.size || start + METADATA_SIZE + storedSize > dataArea.length) continue;
    const content = dataArea.subarray(start + METADATA_SIZE, start + METADATA_SIZE + storedSize);

    let contentSize = storedSize;
    let integrity: MFSIntegrityTable | undefined;
    if (integrityFileIDs.has(entry.fileID)) {
      let tableSize = sec;
      if (content.length >= sec) {
        let table = integrityTable(content.subarray(content.length - sec));
        if (
          sec === 0x28 &&
          table !== undefined &&
          table.arCounter > 0xffff &&
          content.length >= 0x38
        ) {
          // The same workaround the MFS split needs: the table sits 0x10
          // earlier than it looked, and the extra bytes are part of what the
          // file ends with.
          const wider = integrityTable(
            content.subarray(content.length - 0x38, content.length - 0x10)
          );
          if (wider !== undefined) {
            tableSize = 0x38;
            table = wider;
          }
        }
        integrity = table;
      }
      contentSize = Math.max(0, storedSize - tableSize);
    }
    result.push({
      fileID: entry.fileID,
      dataOffset: start,
      storedSize,
      metadataUnknown: unknown,
      contentSize,
      integrity,
      contentDigest: hex(sha256(content.subarray(0, contentSize))),
    });
  }
  return result;
}

/**
 * The partition's configuration payload — the bytes the record stream is read
 * out of: `[0x10 : 0x10+DataLength]` on a revision-1 header, and
 * `[0x04 : 0x04+length]` on the alpha layout whose first u32 *is* the length.
 * Both branches are the ones `parseFitc` already checks, read again here rather
 * than kept alive: the payload is wanted once, after identity.
 *
 * Undefined where the header's own length runs past the partition — there is no
 * saying how much of it was meant.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#FITCParser.configPayload
 */
export function fitcConfigPayload(
  bytes: Uint8Array,
  offset: number,
  size: number
): Uint8Array | undefined {
  if (offset < 0 || size < FITC_HEADER_SIZE || offset + size > bytes.length) return undefined;
  const buffer = bytes.subarray(offset, offset + size);
  const revision = u32(buffer, 0x00) ?? 0;
  const start = revision === 1 ? FITC_HEADER_SIZE : 0x04;
  const length = revision === 1 ? (u32(buffer, 0x08) ?? 0) : revision;
  if (length <= 0 || start + length > buffer.length) return undefined;
  return buffer.subarray(start, start + length);
}

/**
 * The FITC partition's header. Revision 1 carries two plain CRC-32s — the
 * header's own, over its first twelve bytes with the checksum word zeroed, and
 * the data's. Any other revision (the CSME 15 TGP alpha layout) carries none: the
 * configuration length is the first word, and the tail past it must be erased.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EFS.swift#FITCParser.parse
 */
export function parseFitc(
  bytes: Uint8Array,
  offset: number,
  size: number,
  absoluteOffset: number
): OEMConfiguration | undefined {
  if (offset < 0 || size < FITC_HEADER_SIZE || offset + size > bytes.length) return undefined;
  const buffer = bytes.subarray(offset, offset + size);
  const headerRevision = u32(buffer, 0x00) ?? 0;

  let dataLength: number | undefined;
  let headerCRCStored: number | undefined;
  let headerCRCValid: boolean | undefined;
  let dataCRCStored: number | undefined;
  let dataCRCValid: boolean | undefined;
  let configLength: number | undefined;
  let paddingAllFF: boolean | undefined;

  if (headerRevision === 1) {
    dataLength = u32(buffer, 0x08) ?? 0;
    headerCRCStored = u32(buffer, 0x04);
    const span = new Uint8Array(0x0c);
    span.set(buffer.subarray(0x00, 0x04));
    span.set(buffer.subarray(0x08, 0x0c), 0x08);
    if (headerCRCStored !== undefined) headerCRCValid = crc32(span) === headerCRCStored;
    if (FITC_HEADER_SIZE + dataLength <= buffer.length) {
      dataCRCStored = u32(buffer, 0x0c);
      const payload = buffer.subarray(FITC_HEADER_SIZE, FITC_HEADER_SIZE + dataLength);
      if (dataCRCStored !== undefined) dataCRCValid = crc32(payload) === dataCRCStored;
    }
  } else {
    configLength = u32(buffer, 0x00) ?? 0;
    if (0x04 + configLength <= buffer.length) {
      paddingAllFF = allErased(buffer.subarray(0x04 + configLength));
    }
  }
  return {
    offset: absoluteOffset,
    headerRevision,
    // Where the payload begins, made absolute: the record offsets inside it are
    // offsets from there, so this is what turns one into a position in the image.
    payloadOffset: absoluteOffset + (headerRevision === 1 ? FITC_HEADER_SIZE : 0x04),
    dataLength,
    headerCRCStored,
    headerCRCValid,
    dataCRCStored,
    dataCRCValid,
    configLength,
    paddingAllFF,
  };
}
