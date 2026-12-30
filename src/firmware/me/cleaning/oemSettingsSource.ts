import type { ImageRange } from "@/firmware/imageReader";
import { find, tagBytes } from "@/firmware/me/bytes";
import { holdsBIOS } from "@/firmware/me/cleaning/biosSignature";
import { firmwareVersion, type LocatedMfs, locateMfs } from "@/firmware/me/cleaning/meRegionLayout";
import {
  convertedSettings,
  isOneVariant,
  settingsRows,
  type WrittenSettings,
} from "@/firmware/me/cleaning/oemSettingsFile";
import { isFirmwaresOwn } from "@/firmware/me/data/intelConfigurations";
import { meRegion } from "@/firmware/me/layout/flashDescriptor";

/**
 * A file the reader gives for the settings a region has lost: a vendor's BIOS, a dump of the same
 * board or an ME region alone (upstream's `Design/ME_CLEANING.md` §6). Only files 6 and 7 of its MFS
 * volume are read; whether it is from the same board cannot be told and is not asked.
 *
 * Plain data: it crosses from the worker that read the file and back to it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource
 */
export interface OEMSettingsSource {
  /**
   * The version of the ME, four numbers with dots.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.version
   */
  readonly version: string;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.major */
  readonly major: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.platform */
  readonly platform: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.intel */
  readonly intel: Uint8Array | undefined;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.oem */
  readonly oem: Uint8Array | undefined;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.isDamaged */
  readonly isDamaged: boolean;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.isStock */
  readonly isStock: boolean;
}

/**
 * Why nothing can be taken from a file.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.Unfit
 */
export type Unfit =
  | {
      readonly kind:
        | /** No ME region of CSME with a readable MFS volume. */ "noRegion"
        | /** An update packed for BIOS Guard: the region lies in it in blocks. */ "biosGuard"
        /** Another generation, or a variant whose settings go by other numbers. */
        | "otherGeneration"
        | /** A BIOS and no descriptor to say where the region ends. */ "unknownBounds"
        | /** Corporate settings for a Consumer ME: most have no place there. */ "otherVariant"
        | /** File 6 is wanted, and only the same build has the right one. */ "otherBuild"
        | /** File 6 or 7 does not read whole. */ "damaged";
    }
  /** No file 7. A region no board has run on never had one: a stock region. */
  | { readonly kind: "noSettings"; readonly isStock: boolean };

/** Nothing can be taken from the file: plain data inside, as it crosses from a worker. */
export class SourceUnfit extends Error {
  readonly unfit: Unfit;

  constructor(unfit: Unfit) {
    super(unfit.kind);
    this.unfit = unfit;
    this.name = "SourceUnfit";
  }
}

const unfit = (kind: Exclude<Unfit["kind"], "noSettings">) => new SourceUnfit({ kind });

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.init */
export function readSettingsSource(file: Uint8Array): OEMSettingsSource {
  const found = regionIn(file);
  if (found === undefined) {
    const isPacked = find(file, tagBytes("_AMIPFAT"), 0, Math.min(0x1000, file.length)) >= 0;
    throw unfit(isPacked ? "biosGuard" : "noRegion");
  }
  const { image, volume } = found;
  const bounds = found.bounds ?? { start: 0, end: image.length };
  if (bounds.start === 0 && bounds.end === image.length && holdsBIOS(image)) {
    throw unfit("unknownBounds");
  }
  // Inside the region alone: a BIOS can hold an update of another version.
  const version = firmwareVersion(image.subarray(bounds.start, bounds.end));
  if (version === undefined || !volume.volumeSignatureValid) throw unfit("noRegion");
  const stored = (index: number) =>
    volume.files.find((one) => one.index === index && one.content.length > 0);
  const intel = stored(6);
  const oem = stored(7);
  return {
    version: version.join("."),
    major: version[0] ?? 0,
    platform: volume.ftblPlatform,
    // Copies: the volume's own hold on to the whole file.
    intel: intel?.intact === true ? intel.content.slice() : undefined,
    oem: oem?.intact === true ? oem.content.slice() : undefined,
    isDamaged: intel?.intact !== true || oem?.intact === false,
    isStock: !volume.files.some(({ index }) => index !== 6 && index !== 7),
  };
}

const DESCRIPTOR = Uint8Array.of(0x5a, 0xa5, 0xf0, 0x0f);

/**
 * The image from its descriptor on, where there is one, and in it the MFS partition and the ME
 * region. A vendor's capsule has a header before the descriptor. No image has more than a few
 * descriptors; a file made up of them is not searched to its end.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.region
 */
function regionIn(file: Uint8Array): (LocatedMfs & { readonly image: Uint8Array }) | undefined {
  let tries = 16;
  for (
    let found = find(file, DESCRIPTOR, 0, file.length);
    tries > 0 && found >= 0;
    found = find(file, DESCRIPTOR, found + 4, file.length)
  ) {
    if (found < 0x10) continue;
    const image = file.subarray(found - 0x10);
    if (meRegion(image) === undefined) continue;
    tries -= 1;
    const place = locateMfs(image);
    if (place !== undefined) return { image, ...place };
  }
  const place = locateMfs(file);
  return place === undefined ? undefined : { image: file, ...place };
}

/**
 * File 7 in the form `intel`, the firmware's own file 6, asks for, and the settings this file does
 * not have, by path.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.settings
 */
export function settingsFrom(
  source: OEMSettingsSource,
  wanted: { readonly intel: Uint8Array; readonly major: number; readonly platform: number }
): { readonly file: WrittenSettings; readonly absent: ReadonlySet<string> } {
  const { major } = wanted;
  if (source.major !== major || source.platform !== wanted.platform) throw unfit("otherGeneration");
  if (source.isDamaged && (source.oem === undefined || source.intel === undefined)) {
    throw unfit("damaged");
  }
  if (source.oem === undefined) {
    throw new SourceUnfit({ kind: "noSettings", isStock: source.isStock });
  }
  const own = settingsRows(source.oem, major);
  const after = settingsRows(wanted.intel, major);
  const before = source.intel === undefined ? undefined : settingsRows(source.intel, major);
  if (
    source.intel === undefined ||
    own === undefined ||
    after === undefined ||
    before === undefined
  ) {
    throw unfit("damaged");
  }
  if (!isOneVariant(before, after)) throw unfit("otherVariant");
  const file = convertedSettings(source.oem, source.intel, wanted.intel, major);
  if (file === undefined) throw unfit("damaged");
  const present = new Set(own.filter((row) => !row.isFolder).map((row) => row.key));
  const absent = after.filter((row) => !row.isFolder && row.isOEM && !present.has(row.key));
  return { file, absent: new Set(absent.map((row) => row.key)) };
}

/**
 * File 6, where the firmware's manifest names it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsSource.swift#OEMSettingsSource.intel
 */
export function intelFrom(
  source: OEMSettingsSource,
  region: Uint8Array,
  bounds: ImageRange,
  major: number
): Uint8Array {
  if (source.major !== major) throw unfit("otherGeneration");
  if (source.intel === undefined) throw unfit("damaged");
  if (!isFirmwaresOwn(source.intel, region, bounds)) throw unfit("otherBuild");
  return source.intel;
}
