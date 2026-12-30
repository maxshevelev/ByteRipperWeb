import { hexNumber } from "@/core/hexText/hexText";
import type { AppLanguage } from "@/core/localization/appLanguage";
import { LIn } from "@/core/localization/localization";
import type { ECFirmware } from "@/firmware/ecImage/ecFirmware";

/**
 * One line of what the (i) on an EC image's row says: a label and its value.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECFacts.swift#UEFIECFacts.Row
 */
export interface UEFIECFact {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECFacts.swift#UEFIECFacts.Row.label */
  readonly label: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECFacts.swift#UEFIECFacts.Row.value */
  readonly value: string;
}

const byteHex = (value: number): string => `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * What the (i) on an EC image's row says of it (`ECFirmware`): the family, the
 * version, where the image ends and how that was found, the module's identity and
 * the slice's own SHA-256, how much a BIOS update writes, and the byte the EC
 * rewrites in its own flash. Decided here so it is tested without a window.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECFacts.swift#UEFIECFacts
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECFacts.swift#UEFIECFacts.rows
 */
// help: panel.uefi.ec-image
export function uefiECFacts(firmware: ECFirmware, language: AppLanguage): UEFIECFact[] {
  const rows: UEFIECFact[] = [];
  rows.push({ label: LIn("Family", language), value: firmware.family.title });
  const notStated = LIn("Not stated", language);
  const build = firmware.buildRecord;
  if (build !== undefined) {
    rows.push({ label: LIn("Name", language), value: firmware.version ?? notStated });
    rows.push({ label: LIn("Chip series", language), value: build.series ?? notStated });
    rows.push({ label: LIn("Build date", language), value: build.date });
  } else {
    rows.push({ label: LIn("ITE signature", language), value: firmware.version ?? notStated });
  }
  const source =
    firmware.extentSource === "crt0"
      ? LIn("from the start-up code", language)
      : LIn("last written byte", language);
  rows.push({
    label: LIn("Image end", language),
    value: `${hexNumber(firmware.extent)} (${source})`,
  });
  rows.push({ label: LIn("Module SHA-256", language), value: firmware.sha256 });
  rows.push({ label: LIn("Dump SHA-256", language), value: firmware.rawSHA256 });
  const size = firmware.family.hostUpdateSize;
  if (size !== undefined) {
    rows.push({ label: LIn("BIOS update writes", language), value: hexNumber(size) });
  }
  for (const byte of firmware.masked) {
    rows.push({
      label: LIn("Byte rewritten by the EC", language),
      value: LIn(
        "%1$@: %2$@ in the dump, %3$@ in the identity",
        language,
        hexNumber(byte.offset),
        byteHex(byte.actual),
        byteHex(byte.normalised)
      ),
    });
  }
  if (firmware.chipRead) {
    rows.push({ label: LIn("Source", language), value: LIn("Read of the EC chip", language) });
  }
  return rows;
}

// The test for an EC image's node is the code candidates' (`UEFICodeCandidates.isECImage`), where
// upstream declares it; the facts' callers keep reaching it here.
export { isECImageNode } from "@/tools/uefi/uefiCodeCandidates";
