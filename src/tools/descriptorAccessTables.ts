import { bareHexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import type { DescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import { cell, type DetailTable, permission } from "@/tools/toolDetail";

/**
 * The access rights a flash descriptor gives, as the tables a panel draws: the UEFI Structure in
 * the descriptor's detail, and the ME Analyzer once Unlock FD has opened them. Shared code, since a
 * tool never depends on another. No row here leads anywhere.
 *
 * @upstream Packages/DescriptorTables/Sources/DescriptorTables/DescriptorAccessTables.swift#DescriptorAccessTables
 */

/**
 * The masks each master carries. Nothing where the descriptor has no master section that can be
 * read.
 *
 * @upstream Packages/DescriptorTables/Sources/DescriptorTables/DescriptorAccessTables.swift#DescriptorAccessTables.masters
 */
export function descriptorMasters(descriptor: DescriptorInfo): DetailTable | undefined {
  if (descriptor.masters.length === 0) return undefined;
  // As the descriptor writes it: a byte on an old one, twelve bits on a new one, and the width is
  // the difference a reader can see.
  const mask = (value: number) => `0x${bareHexNumber(value).padStart(descriptor.maskDigits, "0")}`;
  return {
    title: L("Region access settings"),
    symbol: "key",
    columns: [L("Master"), L("Read"), L("Write")],
    rows: descriptor.masters.map((master) => [
      cell(master.name),
      cell(mask(master.read)),
      cell(mask(master.write)),
    ]),
  };
}

/**
 * What the BIOS master may do to each region, without the line that sums it up. Nothing as above.
 *
 * @upstream Packages/DescriptorTables/Sources/DescriptorTables/DescriptorAccessTables.swift#DescriptorAccessTables.biosAccess
 */
export function descriptorBiosAccess(descriptor: DescriptorInfo): DetailTable | undefined {
  if (descriptor.biosAccess.length === 0) return undefined;
  return {
    title: L("BIOS access table"),
    symbol: "lock.shield",
    columns: [L("Region"), L("Read"), L("Write")],
    rows: descriptor.biosAccess.map((access) => [
      cell(access.region),
      permission(access.read),
      permission(access.write),
    ]),
  };
}
