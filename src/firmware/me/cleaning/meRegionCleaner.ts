import type { ImageRange } from "@/firmware/imageReader";
import { filledWith, find, tagBytes, u16 } from "@/firmware/me/bytes";
import { emptiedEfs } from "@/firmware/me/cleaning/efsBuilder";
import {
  buildMfsVolume,
  crc16,
  type MFSBuiltFile,
  mfsVolumeSize,
  put16,
} from "@/firmware/me/cleaning/mfsBuilder";
import { type CleaningRefusal, CleaningRefused, refused } from "@/firmware/me/cleaning/refusal";
import { carriedSensorConfiguration } from "@/firmware/me/cleaning/sensorConfiguration";
import { sha256, sha384 } from "@/firmware/me/crypto/digest";
import type { FileTable } from "@/firmware/me/data/fileTable";
import { parseEfs } from "@/firmware/me/fileSystem/efs";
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
  const { bounds, areas: changing, marks, live, mfs, volume, major, isNewVolume } = examine(region);

  let kept: MFSBuiltFile[] = [];
  if (!isNewVolume) {
    // The old file 6 left by a field update is the finding that needs a stock region, so it is told
    // before a missing file 7.
    const intel = volume.files.find((file) => file.index === 6);
    if (intel === undefined || intel.content.length === 0 || !intel.intact) {
      throw refused("damagedFileSystem");
    }
    if (!isNamedByManifest(intel.content, region.subarray(bounds.start, bounds.end)))
      throw refused("foreignIntelConfiguration");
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
  for (const partition of live) {
    const { name, offset, size } = partition;
    if (name === "IVBP" || name === "FLOG" || name === "PSVN" || name === "FDCR") {
      image.fill(0xff, offset, offset + size);
    } else if (name === "UEP") {
      resetUEP(image, partition, major);
    }
  }
  progress("buildingMFS");
  const rebuilt = buildMfsVolume(mfs.size, volume, kept, major);
  if (rebuilt === undefined) throw refused("damagedFileSystem");
  image.set(rebuilt, mfs.offset);
  for (const mark of marks) image.fill(0xff, mark.start, mark.end);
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
  // Whatever the rules above did, nothing outside their areas changes.
  const outside = image.slice();
  for (const { start, end } of changing) outside.set(region.subarray(start, end), start);
  if (!outside.every((byte, at) => byte === region[at])) throw refused("damagedPartitionTable");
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
 * Whether `region` holds state of a platform and could be read as such: no claim about one that
 * cannot be judged.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.isUsed
 */
export function isMeRegionUsed(region: Uint8Array): boolean {
  try {
    examine(region);
    return true;
  } catch (error) {
    if (error instanceof CleaningRefused) return false;
    throw error;
  }
}

/**
 * A region a platform has run on, of a kind the cleaning is known for.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Used
 */
interface Used {
  /**
   * The ME region in the bytes given.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Used.bounds
   */
  readonly bounds: ImageRange;
  /**
   * Every stretch the cleaning may change: the partitions of `REWRITTEN` and the marks. Apart from
   * each other and from every other partition.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Used.areas
   */
  readonly areas: readonly ImageRange[];
  /**
   * The two marks of CSME 11 (§3).
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Used.marks
   */
  readonly marks: readonly ImageRange[];
  readonly live: readonly FPTPartition[];
  readonly mfs: FPTPartition;
  readonly volume: MFSVolumeInfo;
  readonly major: number;
  readonly isNewVolume: boolean;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.examine */
function examine(region: Uint8Array): Used {
  const located = locateMfs(region);
  if (located === undefined) throw refused("noFileSystem");
  const { mfs, volume, table } = located;
  if (located.bounds === undefined && holdsBIOS(region)) throw refused("unknownBounds");
  const bounds = located.bounds ?? { start: 0, end: region.length };
  if (!volume.volumeSignatureValid) throw refused("noFileSystem");
  const major = majorVersion(region.subarray(bounds.start, bounds.end));
  const platforms = major === undefined ? undefined : PLATFORMS.get(major);
  if (major === undefined || platforms === undefined) {
    throw new CleaningRefused({ kind: "unsupported", major } satisfies CleaningRefusal);
  }
  if (!platforms.includes(volume.ftblPlatform) || Math.floor(mfs.size / MFS_PAGE_SIZE) < 12) {
    throw new CleaningRefused({ kind: "unknownVariant", major });
  }
  const isNewVolume = major >= 15;
  // An entry of FFs, in the offset or the size, is a partition that is not there.
  const present = located.all.filter(
    (one) => one.isPlaced && one.size > 0 && one.size < 0xffff_ffff
  );
  // The volume says its own size, so a wrong one in the table shows.
  if (
    volume.volumeSize !== mfsVolumeSize(mfs.size, volume.fileRecordCount) ||
    (isNewVolume && !present.some((one) => one.name === "EFS"))
  ) {
    throw refused("damagedPartitionTable");
  }
  const marks =
    major === 11
      ? present
          .filter((one) => one.name === "PSVN")
          .flatMap((psvn) =>
            [0x7d, 0x57].map((distance) => ({
              start: psvn.offset - distance,
              end: psvn.offset - distance + 5,
            }))
          )
      : [];
  const areas = [...present.filter((one) => REWRITTEN.has(one.name)).map(extent), ...marks];
  const others = present
    .filter((one) => !REWRITTEN.has(one.name))
    .map((one): ImageRange => {
      const range = extent(one);
      // CSME 11 builds give DLMP, 0x2000 bytes before MFS, the size 0x3000.
      const isShort =
        major === 11 &&
        one.name === "DLMP" &&
        one.size === 0x3000 &&
        mfs.offset - one.offset === 0x2000;
      return isShort ? { start: range.start, end: mfs.offset } : range;
    });
  others.push(table);
  areas.forEach((area, index) => {
    if (
      area.start < bounds.start ||
      area.end > bounds.end ||
      others.some((other) => overlap(other, area)) ||
      areas.slice(index + 1).some((other) => overlap(other, area))
    ) {
      throw refused("damagedPartitionTable");
    }
  });

  const live = present.filter((one) => one.offset + one.size <= region.length);
  if (!isInitialized(region, live, { marks, volume, major })) throw refused("alreadyClean");
  return { bounds, areas, marks, live, mfs, volume, major, isNewVolume };
}

/**
 * The partitions the cleaning changes (§3).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.rewritten
 */
const REWRITTEN: ReadonlySet<string> = new Set([
  "MFS",
  "EFS",
  "IVBP",
  "FLOG",
  "PSVN",
  "FDCR",
  "UEP",
]);

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.extent */
const extent = ({ offset, size }: FPTPartition): ImageRange => ({
  start: offset,
  end: offset + size,
});

const overlap = (one: ImageRange, two: ImageRange): boolean =>
  one.start < two.end && two.start < one.end;

/**
 * A UEFI firmware volume's header begins a page: its signature is at 0x28.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.holdsBIOS
 */
function holdsBIOS(bytes: Uint8Array): boolean {
  const signature = tagBytes("_FVH");
  for (let at = 0x28; at < bytes.length - 4; at += 0x1000) {
    if (signature.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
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

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.supportedVersions */
export const SUPPORTED_VERSIONS: ReadonlySet<number> = new Set(PLATFORMS.keys());

/**
 * The partitions, the MFS volume among them, the table's own bytes, and the ME region where a
 * descriptor says it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.locate
 */
export function locateMfs(region: Uint8Array):
  | {
      readonly all: readonly FPTPartition[];
      readonly mfs: FPTPartition;
      readonly volume: MFSVolumeInfo;
      readonly table: ImageRange;
      readonly bounds: ImageRange | undefined;
    }
  | undefined {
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
  options: {
    readonly marks: readonly ImageRange[];
    readonly volume: MFSVolumeInfo;
    readonly major: number;
  }
): boolean {
  const { marks, volume, major } = options;
  if (volume.files.some((file) => !(major < 15 && (file.index === 6 || file.index === 7)))) {
    return true;
  }
  const isWritten = (range: ImageRange) =>
    !filledWith(bytes, range.start, range.end - range.start, 0xff);
  if (marks.some(isWritten)) return true;
  return live.some((partition) => {
    const range = extent(partition);
    switch (partition.name) {
      case "IVBP":
      case "FLOG":
      case "FDCR":
      case "PSVN":
        return isWritten(range);
      case "EFS": {
        if (major < 15) return false;
        // The factory's System page is the first of its kind, in order.
        const area = bytes.subarray(range.start, range.end);
        const efs = parseEfs(area, 0, area.length, 0, volume.ftblDictionary);
        // Nothing: cleaning it says that it is damaged.
        if (efs === undefined) return true;
        return efs.revision !== 1 || efs.dataPageOrder.some((page, at) => page !== at);
      }
      case "UEP":
        // Factory tools may erase the second half and leave the bits (§7).
        if (hasPlatformBits(bytes, partition, major)) return true;
        return isWritten({ start: Math.min(range.start + 0x1000, range.end), end: range.end });
      default:
        return false;
    }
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

const UEP_TAG = tagBytes("$UEP");

/**
 * Whether the first half carries a platform's bits. Under a wrong checksum they count as well, and
 * cleaning refuses; another layout of CSME 13 does not.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.hasPlatformBits
 */
function hasPlatformBits(bytes: Uint8Array, partition: FPTPartition, major: number): boolean {
  const base = partition.offset;
  const rule = uepRule(major);
  if (
    rule === undefined ||
    partition.size !== 0x2000 ||
    find(bytes, UEP_TAG, base, base + 4) < 0 ||
    (major === 13 && rule.bits.some((bit) => ((bytes[base + bit.offset] ?? 0) & ~bit.mask) !== 0))
  ) {
    return false;
  }
  return rule.bits.some((bit) => ((bytes[base + bit.offset] ?? 0) & bit.mask) !== 0);
}

/**
 * The platform's bits cleared and its second half erased (§3).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.resetUEP
 */
function resetUEP(image: Uint8Array, partition: FPTPartition, major: number): void {
  const base = partition.offset;
  if (filledWith(image, base, partition.size, 0xff)) return;
  const rule = uepRule(major);
  if (rule === undefined || partition.size !== 0x2000 || find(image, UEP_TAG, base, base + 4) < 0) {
    throw new CleaningRefused({ kind: "unknownVariant", major });
  }
  // Never written and without a platform's bits: the factory's.
  if (
    filledWith(image, base + 0x1000, 0x1000, 0xff) &&
    !rule.bits.some((bit) => ((image[base + bit.offset] ?? 0) & bit.mask) !== 0)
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
