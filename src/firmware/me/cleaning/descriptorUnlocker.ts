import type { ImageRange } from "@/firmware/imageReader";
import { u32 } from "@/firmware/me/bytes";
import {
  type CleaningWrite,
  isMeRegionUsed,
  SUPPORTED_VERSIONS,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { locateMfs, majorVersion } from "@/firmware/me/cleaning/meRegionLayout";
import { put32 } from "@/firmware/me/cleaning/mfsBuilder";
import {
  type EOMSetting,
  eomSettingInFileSystem,
  eomSettingInPartition,
} from "@/firmware/me/fileSystem/eomSetting";

/**
 * Opens the access rights in a flash descriptor, as Flash Image Tool's unlocked images have them, and
 * takes End of Manufacturing out of the ME configuration: with the order left in, the first boot
 * closes Manufacturing whatever the rights say.
 *
 * The rules and the dumps they were read from are upstream's `Design/ME_STRUCTURES.md`, "Opening the
 * descriptor". A change here is upstream's to make first, and is checked against its output byte for
 * byte.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker
 */

/**
 * What became of the setting: `cleared` where the configuration ordered it and no longer does,
 * `notFound` where no setting can be read — file 7 is gone, or a checksum is wrong.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.EOM
 */
export type UnlockedEOM = "cleared" | "alreadyOff" | "notFound";

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome */
export interface UnlockOutcome {
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.major */
  readonly major: number;
  /**
   * Whether the rights change: false where only the setting does.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.opensRights
   */
  readonly opensRights: boolean;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.eom */
  readonly eom: UnlockedEOM;
  /**
   * A platform has run on the region. Its file system keeps a copy of the setting that only the
   * engine can sign, so it stays as it is.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.isInitialized
   */
  readonly isInitialized: boolean;
  /**
   * From the start of the image.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.descriptorWrites
   */
  readonly descriptorWrites: readonly CleaningWrite[];
  /**
   * From the start of the bytes given as the region.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Outcome.regionWrites
   */
  readonly regionWrites: readonly CleaningWrite[];
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.Refusal */
export type UnlockRefusal =
  | {
      readonly kind:
        | /** The image does not begin with a flash descriptor. */ "noDescriptor"
        /**
         * The descriptor, or a copy of it, does not have its parts where every known one has them.
         */
        | "damagedDescriptor"
        | /** The rights are open and nothing orders End of Manufacturing. */ "alreadyUnlocked";
    }
  /**
   * Rights of a generation that is not worked out. No `major` when the firmware's version could not
   * be read.
   */
  | { readonly kind: "unsupported"; readonly major: number | undefined };

/** A refusal thrown: plain data inside, as it crosses from a worker. */
export class UnlockRefused extends Error {
  readonly refusal: UnlockRefusal;

  constructor(refusal: UnlockRefusal) {
    super(refusal.kind);
    this.refusal = refusal;
    this.name = "UnlockRefused";
  }
}

/**
 * How much of the image's start holds every copy of the descriptor.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.descriptorLength
 */
export const DESCRIPTOR_LENGTH = 0x4000;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.copyStep */
const COPY_STEP = 0x1000;

/**
 * `descriptor` is the image's first `DESCRIPTOR_LENGTH` bytes, `region` the ME region. Throws
 * `UnlockRefused`; neither is changed.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.unlock
 */
export function unlockDescriptor(descriptor: Uint8Array, region: Uint8Array): UnlockOutcome {
  const copies = masterSections(descriptor);
  const major = majorVersion(region);
  // Before CSME 11 a master's word is laid out differently.
  if (major === undefined || !SUPPORTED_VERSIONS.has(major)) {
    throw new UnlockRefused({ kind: "unsupported", major });
  }

  const rights: CleaningWrite[] = [];
  for (const section of copies) {
    for (let at = section; at < section + 4 * masters(major); at += 4) {
      const open = new Uint8Array(4);
      // The low byte is reserved on CSME 11 and extends the masks later.
      put32(open, 0, major === 11 ? 0xffff_ff00 | (descriptor[at] ?? 0) : 0xffff_ffff);
      const word = u32(descriptor, at);
      // A word of zeros is a master the chipset does not have.
      if (word === 0 || word === u32(open, 0)) continue;
      rights.push({ offset: at, bytes: open });
    }
  }

  const setting = eomSettingOf(region, major);
  const clearing = setting?.clearing ?? [];
  if (rights.length === 0 && clearing.length === 0) {
    throw new UnlockRefused({ kind: "alreadyUnlocked" });
  }
  return {
    major,
    opensRights: rights.length > 0,
    eom: setting === undefined ? "notFound" : setting.isOn ? "cleared" : "alreadyOff",
    isInitialized: isMeRegionUsed(region),
    descriptorWrites: rights,
    regionWrites: clearing,
  };
}

/**
 * The setting the build wrote, or nothing where it cannot be read.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.eomSetting
 */
function eomSettingOf(region: Uint8Array, major: number): EOMSetting | undefined {
  const located = locateMfs(region);
  if (located === undefined) return undefined;
  if (major >= 15) {
    const fitc = located.all.find((one) => one.name === "FITC" && one.isPlaced && one.size > 0);
    if (fitc === undefined) return undefined;
    const range: ImageRange = { start: fitc.offset, end: fitc.offset + fitc.size };
    return eomSettingInPartition(region, range);
  }
  return eomSettingInFileSystem(region, {
    volume: located.volume,
    offset: located.mfs.offset,
    major,
  });
}

/**
 * BIOS, ME, GbE, one unused, EC, and one more from CSME 18.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.masters
 */
const masters = (major: number): number => (major >= 18 ? 6 : 5);

/**
 * Where the master words of every copy of the descriptor are: CSME 18 and later keep a second one a
 * page after the first.
 *
 * The descriptor says itself where its parts are, and every image of CSME 11 to 20 upstream has seen
 * (over 700) has them in the same places. Only those are written: a damaged address would lead into
 * the straps or the region table. A copy that differs refuses the whole, or it would stay locked.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/DescriptorUnlocker.swift#DescriptorUnlocker.masterSections
 */
function masterSections(bytes: Uint8Array): number[] {
  const section = 0x80;
  const hasSignature = (base: number) =>
    base + COPY_STEP <= bytes.length && u32(bytes, base + 0x10) === 0x0ff0_a55a;
  const check = (base: number): number => {
    const address = (at: number) => (bytes[base + at] ?? 0) << 4;
    // Components, regions, masters, and the two tables of straps.
    if (
      address(0x14) !== 0x30 ||
      address(0x16) !== 0x40 ||
      address(0x18) !== section ||
      address(0x1a) < section + 4 * 6 ||
      address(0x1c) < section + 4 * 6
    ) {
      throw new UnlockRefused({ kind: "damagedDescriptor" });
    }
    return base + section;
  };
  if (!hasSignature(0)) throw new UnlockRefused({ kind: "noDescriptor" });
  const sections = [check(0)];
  // The descriptor region's own last page, from the region table.
  const pages = ((bytes[0x42] ?? 0) | (((bytes[0x43] ?? 0) & 0x7f) << 8)) + 1;
  const end = Math.min(pages * COPY_STEP, bytes.length);
  for (let base = COPY_STEP; base < end; base += COPY_STEP) {
    if (hasSignature(base)) sections.push(check(base));
  }
  return sections;
}
