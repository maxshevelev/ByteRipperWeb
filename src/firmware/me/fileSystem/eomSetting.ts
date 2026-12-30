import type { ImageRange } from "@/firmware/imageReader";
import { u16, u32 } from "@/firmware/me/bytes";
import { crc16, put16, put32 } from "@/firmware/me/cleaning/mfsBuilder";
import { crc32 } from "@/firmware/me/crypto/checksum";
import { ManufacturingFileID } from "@/firmware/me/fileSystem/manufacturing";
import {
  CHUNK_ALL_SIZE,
  CHUNK_RAW_SIZE,
  DATA_INDEX_SIZE,
  decodeConfigIDRecords,
  decodeConfigRecords,
  MFS_PAGE_SIZE,
  type MFSVolumeInfo,
  PAGE_HEADER_SIZE,
} from "@/firmware/me/fileSystem/mfs";

/**
 * The setting that orders End of Manufacturing on the first boot, as the build wrote it (upstream's
 * `Design/ME_STRUCTURES.md`): where its bytes are, and the same bytes with the order taken out.
 *
 * CSME 15 and later keep the OEM settings in the `FITC` partition, CSME 11 to 14 in file 7 of the MFS
 * volume. `/home/mca/eom` holds the flag as a byte; from CSME 15 `/home/mca/eom_config` holds it as
 * bit 0 as well, beside `FlexibleEomSettings`, which stays.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting
 */
export interface EOMSetting {
  /**
   * Whether the build orders End of Manufacturing.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.isOn
   */
  readonly isOn: boolean;
  /**
   * What to write to take the order out: the setting and the checksum over it, by offset in the
   * region. Empty where it is off.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.clearing
   */
  readonly clearing: readonly { readonly offset: number; readonly bytes: Uint8Array }[];
}

const OFF: EOMSetting = { isOn: false, clearing: [] };

/**
 * From the `FITC` partition at `range`. Nothing where its header, its checksums or its records do not
 * read: nothing is changed on a guess.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.inPartition
 */
export function eomSettingInPartition(
  region: Uint8Array,
  range: ImageRange
): EOMSetting | undefined {
  const headerLength = 0x10;
  if (range.start < 0 || range.end > region.length || range.end - range.start <= headerLength) {
    return undefined;
  }
  const bytes = region.subarray(range.start, range.end);
  const length = u32(bytes, 8);
  if (u32(bytes, 0) !== 1 || length <= 4 || headerLength + length > bytes.length) return undefined;
  // The first checksum covers the header up to the second, with its own place as zeros; the second
  // covers the records.
  const head = bytes.slice(0, 12);
  head.fill(0, 4, 8);
  if (crc32(head) !== u32(bytes, 4)) return undefined;
  const payload = bytes.slice(headerLength, headerLength + length);
  if (crc32(payload) !== u32(bytes, 12)) return undefined;
  const places = placesIn(payload, true);
  if (places === undefined) return undefined;

  const writes: { offset: number; bytes: Uint8Array }[] = [];
  for (const { offset, mask } of places) {
    const held = payload[offset] ?? 0;
    if ((held & mask) === 0) continue;
    payload[offset] = held & ~mask;
    writes.push({
      offset: range.start + headerLength + offset,
      bytes: payload.slice(offset, offset + 1),
    });
  }
  if (writes.length === 0) return OFF;
  const checksum = new Uint8Array(4);
  put32(checksum, 0, crc32(payload));
  writes.push({ offset: range.start + 12, bytes: checksum });
  return { isOn: true, clearing: writes };
}

/**
 * From file 7 of the MFS volume at `offset`. Nothing where the file is gone or not whole, or the
 * chunk's own checksum does not hold.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.inFileSystem
 */
export function eomSettingInFileSystem(
  region: Uint8Array,
  options: { readonly volume: MFSVolumeInfo; readonly offset: number; readonly major: number }
): EOMSetting | undefined {
  const { volume, offset, major } = options;
  const file = volume.files.find((one) => one.index === 7);
  if (file === undefined || !file.intact) return undefined;
  const places = placesIn(file.content, major >= 13);
  if (places === undefined) return undefined;
  const byChunk = new Map<number, FlagPlace[]>();
  for (const place of places) {
    if (((file.content[place.offset] ?? 0) & place.mask) === 0) continue;
    const chunk = Math.floor(place.offset / CHUNK_RAW_SIZE);
    byChunk.set(chunk, [...(byChunk.get(chunk) ?? []), place]);
  }
  if (byChunk.size === 0) return OFF;

  const writes: { offset: number; bytes: Uint8Array }[] = [];
  for (const [chunk, changing] of byChunk) {
    const extent = file.extents?.[chunk];
    if (extent === undefined) return undefined;
    const start = offset + extent.start;
    const page = start - (extent.start % MFS_PAGE_SIZE);
    const perPage = Math.floor(
      (MFS_PAGE_SIZE - PAGE_HEADER_SIZE) / (DATA_INDEX_SIZE + CHUNK_ALL_SIZE)
    );
    const slot = Math.trunc((start - page - PAGE_HEADER_SIZE - perPage) / CHUNK_ALL_SIZE);
    if (start + CHUNK_RAW_SIZE + 2 > region.length || slot < 0) return undefined;
    const sealed = region.slice(start, start + CHUNK_RAW_SIZE + 2);
    const index = u16(region, page + 0x0e) + slot;
    if (seal(sealed.subarray(0, CHUNK_RAW_SIZE), index) !== u16(sealed, CHUNK_RAW_SIZE)) {
      return undefined;
    }
    for (const place of changing) {
      const at = place.offset % CHUNK_RAW_SIZE;
      sealed[at] = (sealed[at] ?? 0) & ~place.mask;
    }
    put16(sealed, CHUNK_RAW_SIZE, seal(sealed.subarray(0, CHUNK_RAW_SIZE), index));
    writes.push({ offset: start, bytes: sealed });
  }
  return { isOn: true, clearing: writes.sort((one, two) => one.offset - two.offset) };
}

/**
 * Whether file 7 of a CSME 11 to 14 volume orders it. Nothing where the file or the record is not
 * there.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.isOrdered
 */
export function isEomOrdered(volume: MFSVolumeInfo, major: number): boolean | undefined {
  const file = volume.files.find((one) => one.index === 7);
  if (file === undefined || !file.intact) return undefined;
  return isEomOrderedIn(file.content, major);
}

/**
 * The same of the content of a file 7.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.isOrdered
 */
export function isEomOrderedIn(file: Uint8Array, major: number): boolean | undefined {
  return placesIn(file, major >= 13)?.some(
    ({ offset, mask }) => ((file[offset] ?? 0) & mask) !== 0
  );
}

interface FlagPlace {
  readonly offset: number;
  readonly mask: number;
}

/**
 * The bytes that hold the flag and its bit in each. Nothing where the stream has no `/home/mca/eom`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.places
 */
function placesIn(stream: Uint8Array, byID: boolean): readonly FlagPlace[] | undefined {
  const out: FlagPlace[] = [];
  if (byID) {
    for (const { fileID, offset, size } of decodeConfigIDRecords(stream) ?? []) {
      if (offset + size > stream.length) continue;
      if (fileID === ManufacturingFileID.eom && size === 1) out.push({ offset, mask: 0xff });
      if (fileID === ManufacturingFileID.eomConfig && size === 2) out.push({ offset, mask: 0x01 });
    }
  } else {
    const path: string[] = [];
    for (const { name, isFolder, offset, size } of decodeConfigRecords(stream) ?? []) {
      if (isFolder) {
        if (name === "..") path.pop();
        else path.push(name);
      } else if (
        name === "eom" &&
        path.length === 2 &&
        path[0] === "home" &&
        path[1] === "mca" &&
        size === 1 &&
        offset < stream.length
      ) {
        out.push({ offset, mask: 0xff });
      }
    }
  }
  return out.length === 0 ? undefined : out;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/FileSystem/EOMSetting.swift#EOMSetting.seal */
function seal(bytes: Uint8Array, index: number): number {
  const out = new Uint8Array(bytes.length + 2);
  out.set(bytes);
  put16(out, bytes.length, index);
  return crc16(out);
}
