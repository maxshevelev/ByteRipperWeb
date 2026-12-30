import { signatureForm } from "@/firmware/ecImage/ecChipFamily";
import type { ECFirmware } from "@/firmware/ecImage/ecFirmware";

/**
 * What a part's bytes are. The number is the UEFI tree's node subtype.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECPart.Kind
 */
export const ECPartKind = {
  /** The exception and interrupt vectors from offset 0, with the reserved words after them up to the signature. */
  vectors: 1,
  /** The signature block and the version string after it. */
  signature: 2,
  /** The code and its constants: the rest of what the linker placed, up to the `.data` initializer. */
  code: 3,
  /** The initial values the reset code copies into RAM (`.data`). */
  dataInitializer: 4,
  /** Erased bytes past the image. */
  free: 5,
  /** In a read of the chip, the area the EC writes at run time. */
  runtimeData: 6,
} as const;

export type ECPartKind = (typeof ECPartKind)[keyof typeof ECPartKind];

/** @web-only the `init(rawValue:)` Swift synthesises for the enum */
export const ecPartKind = (value: number | undefined): ECPartKind | undefined =>
  (Object.values(ECPartKind) as number[]).includes(value ?? -1) ? (value as ECPartKind) : undefined;

/**
 * One part of an EC image's slice, by what its bytes are: what the UEFI tree shows
 * under an EC image's row.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECPart
 * @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECPart.init
 */
export interface ECPart {
  /** @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECPart.kind */
  readonly kind: ECPartKind;
  /**
   * Relative to the slice's start, half-open.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECPart.range
   */
  readonly start: number;
  readonly end: number;
}

/**
 * The slice cut into its parts, in order, with no gap and no overlap: the vectors, the
 * signature and version, the code, the `.data` initializer when the reset code says
 * where it is, the erased space past the image, and — in a read of the chip — the
 * run-time data area. A part with no bytes is left out.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECParts.swift#ECFirmware.parts
 */
export function ecFirmwareParts(firmware: ECFirmware): ECPart[] {
  const { family, extent, sliceSize } = firmware;
  const parts: ECPart[] = [];
  const add = (kind: ECPartKind, from: number, to: number) => {
    const start = Math.max(from, parts[parts.length - 1]?.end ?? 0);
    if (start < to) parts.push({ kind, start, end: to });
  };
  const textForm = signatureForm(family, firmware.image) === 2;
  const signatureStart = Math.min(
    textForm ? family.textSignatureOffset : family.signatureOffset,
    extent
  );
  // An ENE image's name stands elsewhere: its signature is the build record.
  const signatureEnd = Math.min(
    family.banking?.pages !== undefined
      ? 0x0f90
      : (textForm ? family.textSignatureOffset : family.versionOffset) + family.versionLength,
    extent
  );
  // A header further in stands among the code: what precedes it is code.
  add(signatureStart > 0x100 ? ECPartKind.code : ECPartKind.vectors, 0, signatureStart);
  add(ECPartKind.signature, signatureStart, signatureEnd);
  const source = firmware.startup?.dataSource;
  if (firmware.extentSource === "crt0" && source !== undefined && source >= signatureEnd) {
    add(ECPartKind.code, signatureEnd, source);
    add(ECPartKind.dataInitializer, source, extent);
  } else {
    add(ECPartKind.code, signatureEnd, extent);
  }
  // What follows an image that says where it ends is no part of it, unless it is erased.
  const end = Math.min(family.slotEnd ?? sliceSize, sliceSize);
  const erasedAfter = firmware.afterImage === undefined;
  if (firmware.chipRead) {
    add(ECPartKind.free, extent, Math.min(family.runtimeAreaStart, end));
    add(ECPartKind.runtimeData, family.runtimeAreaStart, end);
    if (erasedAfter) add(ECPartKind.free, end, sliceSize);
  } else {
    add(ECPartKind.free, extent, erasedAfter ? sliceSize : end);
  }
  return parts;
}
