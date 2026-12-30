import type { ImageRange } from "@/firmware/imageReader";
import { find, tagBytes, u16 } from "@/firmware/me/bytes";
import { MFS_PAGE_SIZE, type MFSVolumeInfo, parseMfs } from "@/firmware/me/fileSystem/mfs";
import { meRegion } from "@/firmware/me/layout/flashDescriptor";
import { decodeFpt, type FPTPartition, findFptAnchor } from "@/firmware/me/layout/fpt";

/** Where a region's MFS volume lies, and the version of its firmware: Clear ME's and its source's. */

/** What `locateMfs` finds. */
export interface LocatedMfs {
  readonly all: readonly FPTPartition[];
  readonly mfs: FPTPartition;
  readonly volume: MFSVolumeInfo;
  readonly table: ImageRange;
  readonly bounds: ImageRange | undefined;
}

/**
 * The partitions, the MFS volume among them, the table's own bytes, and the ME region where a
 * descriptor says it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.locate
 */
export function locateMfs(region: Uint8Array): LocatedMfs | undefined {
  const described = meRegion(region);
  const bounds =
    described === undefined
      ? undefined
      : { start: described.base, end: Math.min(described.base + described.size, region.length) };
  let from = bounds?.start ?? 0;
  const end = bounds?.end ?? region.length;
  while (from < end) {
    const anchor = findFptAnchor(region, { start: from, end });
    if (anchor === undefined) return undefined;
    const table = decodeFpt(region, anchor);
    const mfs = table?.partitions.find((one) => one.name === "MFS");
    if (
      table !== undefined &&
      mfs !== undefined &&
      mfs.offset > 0 &&
      mfs.size >= MFS_PAGE_SIZE &&
      mfs.offset + mfs.size <= region.length
    ) {
      const volume = parseMfs(region, mfs.offset, mfs.size);
      if (volume !== undefined) {
        const rows = { start: anchor, end: anchor + 0x20 * (1 + table.partitions.length) };
        return { all: table.partitions, mfs, volume, table: rows, bounds };
      }
    }
    from = anchor + 4;
  }
  return undefined;
}

/**
 * The major version in the manifest of the `FTPR` code partition; CSME 18 and later have none, and
 * carry the version in `RBEP`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.majorVersion
 */
export function majorVersion(bytes: Uint8Array): number | undefined {
  return (versionOf("FTPR", bytes) ?? versionOf("RBEP", bytes))?.[0];
}

/**
 * Major, minor, hotfix and build of the first `FTPR` in `bytes`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.version
 */
export const firmwareVersion = (bytes: Uint8Array): readonly number[] | undefined =>
  versionOf("FTPR", bytes);

/**
 * The version of the firmware in `region`, four numbers with dots.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.version
 */
export function regionVersion(region: Uint8Array): string | undefined {
  const place = locateMfs(region);
  if (place === undefined) return undefined;
  const { start, end } = place.bounds ?? { start: 0, end: region.length };
  return firmwareVersion(region.subarray(start, end))?.join(".");
}

function versionOf(name: string, bytes: Uint8Array): readonly number[] | undefined {
  const directory = tagBytes("$CPD");
  const manifest = tagBytes("$MN2");
  const wanted = tagBytes(name);
  for (
    let found = find(bytes, directory, 0, bytes.length);
    found >= 0;
    found = find(bytes, directory, found + 4, bytes.length)
  ) {
    if (find(bytes, wanted, found + 12, found + 16) < 0) continue;
    const tag = find(bytes, manifest, found, Math.min(found + 0x3000, bytes.length));
    if (tag >= 0 && tag + 16 <= bytes.length) {
      return [8, 10, 12, 14].map((at) => u16(bytes, tag + at));
    }
  }
  return undefined;
}
