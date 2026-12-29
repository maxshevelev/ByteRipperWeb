import {
  decodeConfigIDRecords,
  decodeConfigRecords,
  homeDirectory,
  type MFSLowLevelFile,
} from "@/firmware/me/fileSystem/mfs";

/**
 * The sensor hub's configuration, `/home/ish_srv/INTC_pdt`: the one file whose running copy goes
 * back into a file 7 the dump still has (upstream's `Design/ME_CLEANING.md` §4; one that is gone is
 * `oemSettingsFile.ts`'s).
 *
 * It is stored unencrypted, and on boards with sensors it differs from one board to the next of a
 * model. Flash Image Tool keeps the running copy too.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration
 */

/**
 * The file's number on the generations that name files by number.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.fileID
 */
const FILE_ID = 0x1000_2100;
const FILE_INDEX = 257;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.folder */
const FOLDER = "ish_srv";
const NAME = "INTC_pdt";
/**
 * What identifies the form of the content: a tag, the length, a second tag.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.headerLength
 */
const HEADER_LENGTH = 8;

/**
 * `oem` (file 7) with the running copy in place of the built one. `oem` itself where there is no
 * running copy, or it is not of the same form and length: no build shows what the tool does with
 * such a one.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.carried
 */
export function carriedSensorConfiguration(
  oem: Uint8Array,
  files: readonly MFSLowLevelFile[],
  major: number,
  platform: number
): Uint8Array {
  const place = placeOf(oem, major);
  if (place === undefined || place.size < HEADER_LENGTH || place.offset + place.size > oem.length) {
    return oem;
  }
  const running = runningCopy(files, major, platform);
  // Behind the content comes the engine's own integrity table.
  if (running === undefined || running.length < place.size) return oem;
  const built = oem.subarray(place.offset, place.offset + place.size);
  for (let at = 0; at < HEADER_LENGTH; at++) if (running[at] !== built[at]) return oem;
  if (((built[2] ?? 0) | ((built[3] ?? 0) << 8)) !== place.size) return oem;
  const out = oem.slice();
  out.set(running.subarray(0, place.size), place.offset);
  return out;
}

/**
 * Where the built copy lies in file 7.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.place
 */
function placeOf(
  oem: Uint8Array,
  major: number
): { readonly offset: number; readonly size: number } | undefined {
  if (major >= 13) {
    return decodeConfigIDRecords(oem)?.find((record) => record.fileID === FILE_ID);
  }
  const path: string[] = [];
  for (const record of decodeConfigRecords(oem) ?? []) {
    if (record.isFolder) {
      if (record.name === "..") path.pop();
      else path.push(record.name);
    } else if (
      record.name === NAME &&
      path.length === 2 &&
      path[0] === "home" &&
      path[1] === FOLDER &&
      !record.encryption
    ) {
      return record;
    }
  }
  return undefined;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/SensorConfiguration.swift#SensorConfiguration.running */
function runningCopy(
  files: readonly MFSLowLevelFile[],
  major: number,
  platform: number
): Uint8Array | undefined {
  let index: number | undefined = FILE_INDEX;
  if (major < 13) {
    index = homeDirectory({ files, variant: "CSME", major, minor: 0, platform })
      ?.entries.find((one) => one.isFolder && one.name === FOLDER)
      ?.children.find(
        (one) => !one.isFolder && one.name === NAME && !one.encryptionProtection
      )?.fileIndex;
  }
  return files.find((file) => file.index === index && file.intact)?.content;
}
