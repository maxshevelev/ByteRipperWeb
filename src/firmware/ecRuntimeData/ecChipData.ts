import type { AppLanguage } from "@/core/localization/appLanguage";
import { type ECFirmware, ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import {
  type ECArea,
  type ECRuntimeData,
  ECRuntimeLayout,
  ecHasStarted,
  readECRuntimeData,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { type ECRuntimeReport, ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import {
  type ENESettings,
  ENESettingsLayout,
  eneSettingsAreas,
  readENESettings,
} from "@/firmware/ecRuntimeData/eneSettings";
import { eneSettingsReport } from "@/firmware/ecRuntimeData/eneSettingsReport";

/**
 * What a dump of a controller's chip holds past the image, whichever maker's controller it is:
 * the one way in for the UEFI tree and the Code panel.
 *
 * - `ite` — ITE, the Legion firmwares;
 * - `ene` — ENE KB9542, project FDQ51.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData
 */
export type ECChipData =
  | { readonly kind: "ite"; readonly runtime: ECRuntimeData }
  | { readonly kind: "ene"; readonly settings: ENESettings };

/**
 * The longest chip read known here.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.longestRead
 */
export const EC_LONGEST_READ = ECRuntimeLayout.chipSize;

/**
 * The data after `firmware`, read from the start of `slice`; undefined when no parser here knows
 * the firmware, or the slice is no chip read of it. An ENE image whose data area is erased is
 * read as well: an erased chip and an image as distributed look the same.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.init
 */
export function ecChipData(slice: Uint8Array, firmware: ECFirmware): ECChipData | undefined {
  const settings = readENESettings(slice, firmware);
  if (settings !== undefined) return { kind: "ene", settings };
  const runtime = firmware.chipRead ? readECRuntimeData(slice, firmware.sha256) : undefined;
  return runtime === undefined ? undefined : { kind: "ite", runtime };
}

/**
 * The same for the bytes of a dump from where module `module` (its SHA-256) starts, however far
 * they go on; undefined for another module.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.read
 */
export function readECChipData(bytes: Uint8Array, module: string): ECChipData | undefined {
  const slice = bytes.subarray(0, EC_LONGEST_READ);
  const firmware = ecFirmwareOf(slice);
  if (firmware === undefined || firmware.sha256.toLowerCase() !== module.toLowerCase()) {
    return undefined;
  }
  return ecChipData(slice, firmware);
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.areas */
export const ecChipDataAreas = (data: ECChipData): readonly ECArea[] =>
  data.kind === "ite" ? data.runtime.areas : eneSettingsAreas(data.settings);

/**
 * Where the run-time data starts in the chip read.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.start
 */
export const ecChipDataStart = (data: ECChipData): number =>
  data.kind === "ite" ? data.runtime.start : ENESettingsLayout.records;

/**
 * The data in words; `image` is the bytes it was read from.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECChipData.swift#ECChipData.report
 */
export const ecChipDataReport = (
  data: ECChipData,
  image: Uint8Array,
  language: AppLanguage
): ECRuntimeReport =>
  data.kind === "ite"
    ? ecRuntimeReport(data.runtime, ecHasStarted(image), language)
    : eneSettingsReport(data.settings, language);
