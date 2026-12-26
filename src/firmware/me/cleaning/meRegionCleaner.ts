import { find, tagBytes, u16 } from "@/firmware/me/bytes";
import { emptiedEfs } from "@/firmware/me/cleaning/efsBuilder";
import { buildMfsVolume, crc16, type MFSBuiltFile, put16 } from "@/firmware/me/cleaning/mfsBuilder";
import { type CleaningRefusal, CleaningRefused, refused } from "@/firmware/me/cleaning/refusal";
import { carriedSensorConfiguration } from "@/firmware/me/cleaning/sensorConfiguration";
import { sha256, sha384 } from "@/firmware/me/crypto/digest";
import type { FileTable } from "@/firmware/me/data/fileTable";
import { MFS_PAGE_SIZE, type MFSVolumeInfo, parseMfs } from "@/firmware/me/fileSystem/mfs";
import { meRegion } from "@/firmware/me/layout/flashDescriptor";
import { decodeFpt, type FPTPartition, findFptAnchor } from "@/firmware/me/layout/fpt";

/**
 * Returns an initialized CSME 11–16, 18 or 19 region to the state the factory flashed, from nothing
 * but the region's own bytes.
 *
 * The rules, the dumps they were read from and the reasons to refuse are upstream's
 * `Design/ME_CLEANING.md`; the section numbers below are that document's. A change here is upstream's
 * to make first, and is checked against its output byte for byte.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner
 */

/**
 * A stretch of the region the cleaning rewrites.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Write
 */
export interface CleaningWrite {
  /**
   * From the start of the bytes given to `cleanMeRegion`.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Write.offset
   */
  readonly offset: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Write.bytes */
  readonly bytes: Uint8Array;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Outcome */
export interface CleaningOutcome {
  /**
   * The firmware's major version.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Outcome.major
   */
  readonly major: number;
  /**
   * The partitions that change, in the partition table's order.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Outcome.areas
   */
  readonly areas: readonly string[];
  /**
   * The changed bytes only, ascending and apart from each other.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Outcome.writes
   */
  readonly writes: readonly CleaningWrite[];
}

/**
 * No clean image of the same build was at hand to compare with (§1).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Outcome.isUnproven
 */
export const isUnproven = (outcome: Pick<CleaningOutcome, "major">): boolean =>
  outcome.major === 13 || outcome.major === 19;

/**
 * What `cleanMeRegion` is doing, in this order. A volume without an EFS partition has no
 * `buildingEFS`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Stage
 */
export type CleaningStage = "checking" | "erasing" | "buildingMFS" | "buildingEFS" | "comparing";

/**
 * The bytes to write over `region`, which starts at the ME region's start (or is a whole image).
 * `fileTable` is needed for CSME 15 and 16 alone: the tables of 18 and later ship with the engine.
 * `progress` is called as each stage begins. Throws `CleaningRefused`; `region` is not changed.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.clean
 */
export function cleanMeRegion(
  region: Uint8Array,
  fileTable: FileTable | undefined,
  progress: (stage: CleaningStage) => void = () => {}
): CleaningOutcome {
  progress("checking");
  const { live, mfs, volume, major, isNewVolume } = examine(region);

  let kept: MFSBuiltFile[] = [];
  if (!isNewVolume) {
    // The old file 6 left by a field update is the finding that needs a stock region, so it is told
    // before a missing file 7.
    const intel = volume.files.find((file) => file.index === 6);
    if (intel === undefined || intel.content.length === 0 || !intel.intact) {
      throw refused("damagedFileSystem");
    }
    if (!isNamedByManifest(intel.content, region)) throw refused("foreignIntelConfiguration");
    const oem = volume.files.find((file) => file.index === 7);
    if (oem === undefined || oem.content.length === 0) throw refused("noOEMConfiguration");
    if (!oem.intact) throw refused("damagedFileSystem");
    kept = [
      { index: 6, content: intel.content },
      {
        index: 7,
        content: carriedSensorConfiguration(oem.content, volume.files, major, volume.ftblPlatform),
      },
    ];
  }

  progress("erasing");
  const image = region.slice();
  for (const { name, offset, size } of live) {
    if (name === "IVBP" || name === "FLOG" || name === "PSVN" || name === "FDCR") {
      image.fill(0xff, offset, offset + size);
    } else if (name === "UEP" && size === 0x2000) {
      resetUEP(image, offset, major);
    }
  }
  progress("buildingMFS");
  const rebuilt = buildMfsVolume(mfs.size, volume, kept, major);
  if (rebuilt === undefined) throw refused("damagedFileSystem");
  image.set(rebuilt, mfs.offset);
  const psvn = live.find((one) => one.name === "PSVN");
  if (major === 11 && psvn !== undefined) {
    for (const distance of [0x7d, 0x57]) {
      if (psvn.offset < distance) continue;
      image.fill(0xff, psvn.offset - distance, psvn.offset - distance + 5);
    }
  }
  const efs = live.find((one) => one.name === "EFS");
  if (isNewVolume && efs !== undefined) {
    progress("buildingEFS");
    image.set(
      emptiedEfs(region.subarray(efs.offset, efs.offset + efs.size), {
        major,
        platform: volume.ftblPlatform,
        dictionary: volume.ftblDictionary,
        fileTable,
      }),
      efs.offset
    );
  }

  progress("comparing");
  const writes = changes(region, image);
  if (writes.length === 0) throw refused("alreadyClean");
  const areas = live
    .filter((partition) =>
      writes.some(
        (write) =>
          write.offset < partition.offset + partition.size &&
          write.offset + write.bytes.length > partition.offset
      )
    )
    .map((partition) => partition.name);
  return { major, areas, writes };
}

/**
 * Whether `region` holds no state of a platform. False as well for one that cannot be cleaned:
 * `cleanMeRegion` says why.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.isClean
 */
export function isMeRegionClean(region: Uint8Array): boolean {
  try {
    examine(region);
    return false;
  } catch (error) {
    return error instanceof CleaningRefused && error.refusal.kind === "alreadyClean";
  }
}

/**
 * A region a platform has run on, of a kind the cleaning is known for.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Used
 */
interface Used {
  readonly live: readonly FPTPartition[];
  readonly mfs: FPTPartition;
  readonly volume: MFSVolumeInfo;
  readonly major: number;
  readonly isNewVolume: boolean;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.examine */
function examine(region: Uint8Array): Used {
  const located = locate(region);
  if (located === undefined) throw refused("noFileSystem");
  const { mfs, volume } = located;
  if (!volume.volumeSignatureValid) throw refused("noFileSystem");
  const major = majorVersion(region);
  const platforms = major === undefined ? undefined : PLATFORMS.get(major);
  if (major === undefined || platforms === undefined) {
    throw new CleaningRefused({ kind: "unsupported", major } satisfies CleaningRefusal);
  }
  if (!platforms.includes(volume.ftblPlatform) || Math.floor(mfs.size / MFS_PAGE_SIZE) < 12) {
    throw new CleaningRefused({ kind: "unknownVariant", major });
  }
  const isNewVolume = major >= 15;
  const live = located.all.filter(
    (one) => one.offset > 0 && one.size > 0 && one.offset + one.size <= region.length
  );
  if (!isInitialized(region, live, volume, !isNewVolume)) throw refused("alreadyClean");
  return { live, mfs, volume, major, isNewVolume };
}

/**
 * The versions worked out, and the platforms their volumes name.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.platforms
 */
const PLATFORMS: ReadonlyMap<number, readonly number[]> = new Map([
  [11, [0x00]],
  [12, [0x00]],
  [13, [0x01, 0x11]],
  [14, [0x02]],
  [15, [0x04]],
  [16, [0x10]],
  [18, [0x12]],
  [19, [0x12]],
]);

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.locate */
function locate(
  region: Uint8Array
):
  | { readonly all: readonly FPTPartition[]; readonly mfs: FPTPartition; volume: MFSVolumeInfo }
  | undefined {
  const bounds = meRegion(region);
  let from = bounds?.base ?? 0;
  const end = Math.min(
    bounds === undefined ? region.length : bounds.base + bounds.size,
    region.length
  );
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
      if (volume !== undefined) return { all: table.partitions, mfs, volume };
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
function majorVersion(bytes: Uint8Array): number | undefined {
  return majorVersionOf("FTPR", bytes) ?? majorVersionOf("RBEP", bytes);
}

function majorVersionOf(name: string, bytes: Uint8Array): number | undefined {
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
    if (tag >= 0 && tag + 10 <= bytes.length) return u16(bytes, tag + 8);
  }
  return undefined;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.isInitialized */
function isInitialized(
  bytes: Uint8Array,
  live: readonly FPTPartition[],
  volume: MFSVolumeInfo,
  keepsConfiguration: boolean
): boolean {
  if (
    volume.files.some((file) => !(keepsConfiguration && (file.index === 6 || file.index === 7)))
  ) {
    return true;
  }
  return live.some(({ name, offset, size }) => {
    let start = offset;
    if (name === "UEP" && size === 0x2000) start += 0x1000;
    else if (name !== "IVBP" && name !== "FLOG" && name !== "FDCR") return false;
    return bytes.subarray(start, offset + size).some((byte) => byte !== 0xff);
  });
}

/**
 * The manifest stores the digest in either byte order.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.isNamedByManifest
 */
function isNamedByManifest(content: Uint8Array, region: Uint8Array): boolean {
  return [sha256(content), sha384(content)].some(
    (digest) =>
      find(region, digest, 0, region.length) >= 0 ||
      find(region, digest.slice().reverse(), 0, region.length) >= 0
  );
}

/**
 * What a platform sets in the first half of `UEP`: the bits to clear and where the checksummed part
 * ends (§3).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.UEPRule
 */
interface UEPRule {
  readonly bits: readonly { readonly offset: number; readonly mask: number }[];
  readonly end: number;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.uepRule */
function uepRule(major: number): UEPRule | undefined {
  const at = (offsets: readonly number[], mask: number) =>
    offsets.map((offset) => ({ offset, mask }));
  const shared = [
    ...at([0x69, 0x14d, 0x231], 0x04),
    ...at([0x80, 0x1ac, 0x21c], 0x01),
    ...at([0x114, 0x200, 0x2e0], 0x07),
  ];
  switch (major) {
    case 12:
    case 14:
      return { bits: at([0xc8, 0x158, 0x1e8], 0x03), end: 0x208 };
    case 13:
      return { bits: at([0x7c, 0x15c, 0x238], 0x03), end: 0x308 };
    case 15:
      return { bits: shared, end: 0x308 };
    case 16:
      return { bits: [...shared, ...at([0x72, 0x236, 0x2f2], 0x10)], end: 0x308 };
    case 18:
      return { bits: [...at([0x56], 0x20), ...at([0x58, 0x9c], 0x01)], end: 0x208 };
    case 19:
      return { bits: [...at([0x38], 0x40), ...at([0x3c, 0xaa], 0x01)], end: 0x188 };
    default:
      return undefined;
  }
}

/**
 * The platform's bits cleared and its second half erased (§3).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.resetUEP
 */
function resetUEP(image: Uint8Array, base: number, major: number): void {
  const rule = uepRule(major);
  if (
    rule === undefined ||
    find(image, tagBytes("$UEP"), base, base + 4) < 0 ||
    image.subarray(base + 0x1000, base + 0x2000).every((byte) => byte === 0xff)
  ) {
    return;
  }
  const summed = image.subarray(base + 6, base + rule.end);
  // Another layout than the one the rule was read from ends elsewhere, or (one CSME 13 dump) keeps
  // something else at these offsets.
  if (
    crc16(summed) !== u16(image, base + 4) ||
    (major === 13 && rule.bits.some((bit) => ((image[base + bit.offset] ?? 0) & ~bit.mask) !== 0))
  ) {
    throw new CleaningRefused({ kind: "unknownVariant", major });
  }
  for (const bit of rule.bits)
    image[base + bit.offset] = (image[base + bit.offset] ?? 0) & ~bit.mask;
  image.fill(0xff, base + rule.end, base + 0x2000);
  put16(image, base + 4, crc16(summed));
}

/**
 * The bytes that differ, with gaps shorter than a row closed: a list of single bytes would be a
 * longer transaction than the bytes themselves.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.changes
 */
function changes(old: Uint8Array, changed: Uint8Array): CleaningWrite[] {
  const ranges: { start: number; end: number }[] = [];
  let last: { start: number; end: number } | undefined;
  for (let at = 0; at < Math.min(old.length, changed.length); at++) {
    if (old[at] === changed[at]) continue;
    if (last !== undefined && at - last.end < 16) {
      last.end = at + 1;
    } else {
      last = { start: at, end: at + 1 };
      ranges.push(last);
    }
  }
  return ranges.map(({ start, end }) => ({ offset: start, bytes: changed.slice(start, end) }));
}
