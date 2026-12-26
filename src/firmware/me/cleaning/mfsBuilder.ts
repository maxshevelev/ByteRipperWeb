import { crc16_14 } from "@/firmware/me/crypto/checksum";
import {
  CHUNK_ALL_SIZE,
  CHUNK_RAW_SIZE,
  MFS_PAGE_SIZE,
  MFS_PAGE_TAG,
  MFS_VOLUME_HEADER_SIZE,
  MFS_VOLUME_TAG,
  type MFSVolumeInfo,
  PAGE_HEADER_SIZE,
} from "@/firmware/me/fileSystem/mfs";

/**
 * Writes an MFS volume the way the Flash Image Tool does: the pages, the log of System chunks, the
 * chains of the files it is given (upstream's `Design/ME_CLEANING.md` §4).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder
 */

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.chunksPerDataPage */
const CHUNKS_PER_DATA_PAGE = 122;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.chunksPerSystemPage */
const CHUNKS_PER_SYSTEM_PAGE = 120;

/**
 * The size a volume in a partition of `size` bytes declares in its header.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.volumeSize
 */
export function mfsVolumeSize(size: number, records: number): number {
  const pages = Math.floor(size / MFS_PAGE_SIZE);
  const dataChunks = Math.max(0, pages - Math.floor(pages / 12) - 1) * CHUNKS_PER_DATA_PAGE;
  return (systemChunksFor(records, dataChunks) + dataChunks) * CHUNK_RAW_SIZE;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.systemChunks */
const systemChunksFor = (records: number, dataChunks: number): number =>
  Math.floor(
    (MFS_VOLUME_HEADER_SIZE + 2 * (records + dataChunks) + CHUNK_RAW_SIZE - 1) / CHUNK_RAW_SIZE
  );

/** A file to be written into the volume. */
export interface MFSBuiltFile {
  readonly index: number;
  readonly content: Uint8Array;
}

/** What of a volume's header its rebuilt copy keeps. */
export type MFSVolumeModel = Pick<
  MFSVolumeInfo,
  "fileRecordCount" | "ftblDictionary" | "ftblPlatform" | "ftblReserved"
>;

/**
 * A volume of `size` bytes with the header fields of `model` and `files` in it. `undefined` when
 * the files do not fit.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.volume
 */
export function buildMfsVolume(
  size: number,
  model: MFSVolumeModel,
  files: readonly MFSBuiltFile[],
  major: number
): Uint8Array | undefined {
  const chunk = CHUNK_RAW_SIZE;
  const pages = Math.floor(size / MFS_PAGE_SIZE);
  const systemPages = Math.floor(pages / 12);
  const dataPages = pages - systemPages - 1;
  const records = model.fileRecordCount;
  if (systemPages < 1 || dataPages <= files.length) return undefined;
  const dataChunks = dataPages * CHUNKS_PER_DATA_PAGE;
  const systemChunks = systemChunksFor(records, dataChunks);
  // The format's own limits: a chunk's index is 16 bits, 14 in the log, and so is an entry of the
  // allocation table.
  if (
    systemChunks > 0x3fff ||
    systemChunks + dataChunks > 0xffff ||
    records + dataChunks >= 0xfffe
  ) {
    return undefined;
  }

  const area = new Uint8Array(systemChunks * chunk);
  put32(area, 0, MFS_VOLUME_TAG);
  area[4] = model.ftblDictionary & 0xff;
  area[5] = model.ftblPlatform & 0xff;
  put16(area, 6, model.ftblReserved);
  put32(area, 8, (systemChunks + dataChunks) * chunk);
  put16(area, 12, records);

  // Each chunk as it stood when the log took it.
  const systemChunk = (index: number) => ({
    index,
    bytes: area.slice(index * chunk, (index + 1) * chunk),
  });
  const log = [systemChunk(0)];
  const data = new Map<number, Uint8Array>();
  let linear = 0;
  let lastFree = dataPages - 1;
  for (const file of [...files].sort((one, two) => one.index - two.index)) {
    if (file.index >= records || file.content.length === 0) return undefined;
    const pieces: Uint8Array[] = [];
    for (let at = 0; at < file.content.length; at += chunk) {
      pieces.push(file.content.subarray(at, Math.min(at + chunk, file.content.length)));
    }
    const places: number[] = [];
    if (major >= 12) {
      for (let at = 0; at < Math.min(CHUNKS_PER_DATA_PAGE, pieces.length); at++) {
        places.push(lastFree * CHUNKS_PER_DATA_PAGE + at);
      }
      lastFree -= 1;
    }
    while (places.length < pieces.length) {
      places.push(linear);
      linear += 1;
    }
    if (linear > (lastFree + 1) * CHUNKS_PER_DATA_PAGE) return undefined;
    const touched: number[] = [];
    for (let k = pieces.length - 1; k >= 0; k--) {
      const piece = pieces[k] ?? new Uint8Array(0);
      const place = places[k] ?? 0;
      const whole = new Uint8Array(chunk);
      whole.set(piece);
      data.set(place, whole);
      const entry = MFS_VOLUME_HEADER_SIZE + 2 * (records + place);
      put16(area, entry, k + 1 < pieces.length ? records + (places[k + 1] ?? 0) : piece.length);
      for (const index of [Math.floor(entry / chunk), Math.floor((entry + 1) / chunk)]) {
        if (!touched.includes(index)) touched.push(index);
      }
    }
    log.push(...touched.map(systemChunk));
    const record = MFS_VOLUME_HEADER_SIZE + 2 * file.index;
    put16(area, record, records + (places[0] ?? 0));
    log.push(systemChunk(Math.floor(record / chunk)));
  }
  if (log.length > CHUNKS_PER_SYSTEM_PAGE) return undefined;

  const out = new Uint8Array(size).fill(0xff);
  // CSME 18 has a volume with half a page over, and it is zero.
  out.fill(0, pages * MFS_PAGE_SIZE);
  for (let page = 0; page < pages; page++) {
    const base = page * MFS_PAGE_SIZE;
    const isScratch = page === pages - 1;
    const isData = page >= systemPages && !isScratch;
    const firstChunk = isData ? systemChunks + (page - systemPages) * CHUNKS_PER_DATA_PAGE : 0;
    const head = new Uint8Array(PAGE_HEADER_SIZE);
    put32(head, 0, MFS_PAGE_TAG);
    put32(head, 4, page + 1);
    put32(head, 8, 1);
    put16(head, 12, page + 1);
    put16(head, 14, firstChunk);
    // The Scratch page has no tag, and its checksum still counts it.
    head[16] = crc8(head.subarray(0, 16));
    if (isScratch) put32(head, 0, 0);
    out.set(head, base);

    if (page === 0) {
      let previous = 0;
      const chunks = base + PAGE_HEADER_SIZE + 2 * (CHUNKS_PER_SYSTEM_PAGE + 1);
      log.forEach((entry, position) => {
        put16(out, base + PAGE_HEADER_SIZE + 2 * position, crc16_14(previous) ^ entry.index);
        previous = entry.index;
        out.set(sealed(entry.bytes, entry.index), chunks + position * CHUNK_ALL_SIZE);
      });
      put16(out, base + PAGE_HEADER_SIZE + 2 * log.length, 0x7fff);
    } else if (isData) {
      const chunks = base + PAGE_HEADER_SIZE + CHUNKS_PER_DATA_PAGE;
      for (let position = 0; position < CHUNKS_PER_DATA_PAGE; position++) {
        const bytes = data.get((page - systemPages) * CHUNKS_PER_DATA_PAGE + position);
        if (bytes === undefined) continue;
        out[base + PAGE_HEADER_SIZE + position] = 0;
        out.set(sealed(bytes, firstChunk + position), chunks + position * CHUNK_ALL_SIZE);
      }
    }
  }
  return out;
}

/**
 * A chunk followed by the CRC-16 of its bytes and its index.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.sealed
 */
function sealed(bytes: Uint8Array, index: number): Uint8Array {
  const out = new Uint8Array(bytes.length + 2);
  out.set(bytes);
  put16(out, bytes.length, index);
  put16(out, bytes.length, crc16(out));
  return out;
}

/**
 * CRC-16/CCITT, initial value 0xFFFF.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.crc16
 */
export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * CRC-8, polynomial 0x07, initial value 1.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.crc8
 */
function crc8(bytes: Uint8Array): number {
  let crc = 1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc & 0x80) !== 0 ? (crc << 1) ^ 0x07 : crc << 1) & 0xff;
    }
  }
  return crc;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.put16 */
export function put16(bytes: Uint8Array, at: number, value: number): void {
  bytes[at] = value & 0xff;
  bytes[at + 1] = (value >>> 8) & 0xff;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MFSBuilder.swift#MFSBuilder.put32 */
export function put32(bytes: Uint8Array, at: number, value: number): void {
  for (let k = 0; k < 4; k++) bytes[at + k] = (value >>> (8 * k)) & 0xff;
}
