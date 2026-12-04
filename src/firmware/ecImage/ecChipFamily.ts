/**
 * What is known of one family of EC firmware images: how to recognise one, which
 * bytes the EC rewrites in its own flash, where its memory and registers are, and
 * what Ghidra reads it as.
 *
 * One profile per family, so the rules a second family needs are a second value and
 * not a branch in the code that reads the image. Ranges are half-open.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily
 */
export interface ECChipFamily {
  /**
   * The family's id, as a module records it: `ite-nds32`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.id
   */
  readonly id: string;
  /**
   * What a reader calls it.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.title
   */
  readonly title: string;
  /**
   * Ghidra's language id.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.language
   */
  readonly language: string;
  /**
   * Where the signature sits, and its bytes: `undefined` is a byte the signature does
   * not fix (a configuration byte, or one the EC rewrites).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.signatureOffset
   */
  readonly signatureOffset: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.signature */
  readonly signature: readonly (number | undefined)[];
  /**
   * The second form of the signature the BIOS's EC flash routine also accepts: this
   * text at this offset (the version string then starts there).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.textSignatureOffset
   */
  readonly textSignatureOffset: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.textSignature */
  readonly textSignature: readonly number[];
  /**
   * How many bytes the BIOS reflashes into the EC (from its own copy): what an update
   * writes, not where the image ends.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.hostUpdateSize
   */
  readonly hostUpdateSize: number;
  /**
   * Where the version string starts, and its longest length.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.versionOffset
   */
  readonly versionOffset: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.versionLength */
  readonly versionLength: number;
  /**
   * The bytes the EC rewrites in its own flash once it runs, by offset, with the value
   * the identity hash takes for them.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.rewrittenBytes
   */
  readonly rewrittenBytes: ReadonlyMap<number, number>;
  /**
   * The address the flash executes at.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.flashBase
   */
  readonly flashBase: number;
  /**
   * The data RAM and the register window.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ram
   */
  readonly ram: AddressRange;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.registers */
  readonly registers: AddressRange;
  /**
   * The registers the EC writes a flash address into to read or write its own flash
   * (SMFI ECINDAR0–3 on IT83xx): a routine that stores to them takes a flash address.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.flashAddressRegisters
   */
  readonly flashAddressRegisters: AddressRange;
  /**
   * Where, in a read of the chip, the EC keeps what it writes at run time (settings, a
   * log): a slice whose bytes past the image are only there is a chip read, and those
   * bytes are not the image's.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.runtimeAreaStart
   */
  readonly runtimeAreaStart: number;
  /**
   * The first exception vector that is a hardware interrupt level.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.firstInterruptVector
   */
  readonly firstInterruptVector: number;
  /**
   * The names of the vectors before it, by index (the Andes core's).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.exceptionVectors
   */
  readonly exceptionVectors: ReadonlyMap<number, string>;
  /**
   * The interrupt controller's vector register, and what its value stands for:
   * interrupt number = value - `ivctBias`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ivctRegister
   */
  readonly ivctRegister: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ivctBias */
  readonly ivctBias: number;
  /**
   * The registers whose meaning is the board's wiring, not the chip's: which net each
   * bit of a GPIO port carries. Another board's review says nothing of them.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.boardRegisters
   */
  readonly boardRegisters: readonly AddressRange[];
}

/** Addresses `[start, end)`. */
export interface AddressRange {
  readonly start: number;
  readonly end: number;
}

/** Whether `address` lies in `range`. */
export const inAddressRange = (range: AddressRange, address: number): boolean =>
  address >= range.start && address < range.end;

const ascii = (text: string): number[] => Array.from(text, (one) => one.charCodeAt(0));

/**
 * ITE IT83xx (IT8227E, the `ITE8380` firmware) on the Andes N801 core.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.iteNDS32
 */
export const ITE_NDS32: ECChipFamily = {
  id: "ite-nds32",
  title: "ITE IT83xx (Andes NDS32 N801)",
  language: "NDS32:LE:32:default",
  signatureOffset: 0x80,
  // The seventh byte is A5 in the IT8227E images and A4 in an IT8380 image (Legion 5
  // Pro NM-D711): a configuration byte, not the mark.
  signature: [
    0xa5,
    0xa5,
    0xa5,
    0xa5,
    0xa5,
    0xa5,
    undefined,
    undefined,
    undefined,
    undefined,
    0x5a,
    0x5a,
    0xaa,
    undefined,
    0x55,
    0x55,
  ],
  textSignatureOffset: 0x50,
  textSignature: ascii("ITE EC-V"),
  // The BIOS's EC flash routine writes 0x2C000 bytes from SPI 0x21000.
  hostUpdateSize: 0x2c000,
  versionOffset: 0x90,
  versionLength: 16,
  // The EC turns 0xAF into 0x00 here itself (the person's reading of a chip read
  // beside the BIOS copy).
  rewrittenBytes: new Map([[0x8d, 0x00]]),
  flashBase: 0,
  ram: { start: 0x80000, end: 0x83000 },
  registers: { start: 0xf00000, end: 0xf10000 },
  flashAddressRegisters: { start: 0xf0103b, end: 0xf0103f },
  runtimeAreaStart: 0x2a000,
  firstInterruptVector: 9,
  exceptionVectors: new Map([
    [1, "TlbFill"],
    [2, "PteNotPresent"],
    [3, "TlbMisc"],
    [4, "TlbVlptMiss"],
    [5, "MachineError"],
    [6, "Debug"],
    [7, "General"],
    [8, "Syscall"],
  ]),
  ivctRegister: 0xf01110,
  ivctBias: 0x10,
  // GPIO port data, control, mirror and output-type registers (GPDRx, GPCRxN, GPDMRx,
  // GPOTx): the GPIO block at 0xF01600.
  boardRegisters: [{ start: 0xf01600, end: 0xf01700 }],
};

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.all */
export const EC_CHIP_FAMILIES: readonly ECChipFamily[] = [ITE_NDS32];

/**
 * The family whose signature the bytes carry, and whose first word is the reset
 * vector's `j`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.family
 */
export const ecChipFamilyOf = (data: Uint8Array): ECChipFamily | undefined =>
  EC_CHIP_FAMILIES.find((family) => familyMatches(family, data));

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.matches */
export const familyMatches = (family: ECChipFamily, data: Uint8Array): boolean =>
  data.length > 0 && data[0] === 0x48 && signatureForm(family, data) !== undefined;

/**
 * Which form of the signature the bytes carry: 1, the bytes at `signatureOffset`, else
 * 2, the text at `textSignatureOffset`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.signatureForm
 */
export function signatureForm(family: ECChipFamily, data: Uint8Array): 1 | 2 | undefined {
  const at = family.signatureOffset;
  if (
    data.length >= at + family.signature.length &&
    family.signature.every((byte, index) => byte === undefined || data[at + index] === byte)
  ) {
    return 1;
  }
  const text = family.textSignatureOffset;
  if (
    data.length >= text + family.textSignature.length &&
    family.textSignature.every((byte, index) => data[text + index] === byte)
  ) {
    return 2;
  }
  return undefined;
}

/**
 * The version string: printable ASCII from `versionOffset` to the first byte that is
 * not.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.version
 */
export function familyVersion(family: ECChipFamily, data: Uint8Array): string | undefined {
  const offset =
    signatureForm(family, data) === 2 ? family.textSignatureOffset : family.versionOffset;
  if (data.length < offset + 1) return undefined;
  let text = "";
  for (let at = offset; at < Math.min(data.length, offset + family.versionLength); at++) {
    const byte = data[at] as number;
    if (byte < 0x20 || byte >= 0x7f) break;
    text += String.fromCharCode(byte);
  }
  return text === "" ? undefined : text;
}
