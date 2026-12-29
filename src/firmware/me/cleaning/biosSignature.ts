import { tagBytes } from "@/firmware/me/bytes";

/**
 * A UEFI firmware volume's header begins a page: its signature is at 0x28.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.holdsBIOS
 */
export function holdsBIOS(bytes: Uint8Array): boolean {
  const signature = tagBytes("_FVH");
  for (let at = 0x28; at < bytes.length - 4; at += 0x1000) {
    if (signature.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
}
