import { pagedFamily, readECBuildRecord } from "@/firmware/ecImage/ecPageCalls";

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
   * The core the image runs on: what decodes its instructions.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.architecture
   */
  readonly architecture: ECArchitecture;
  /**
   * The first byte of the image: the reset vector's opcode (NDS32 `j`, 8051 `LJMP`).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.resetOpcode
   */
  readonly resetOpcode: number;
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
   * writes, not where the image ends. Undefined where no BIOS of the family has been read
   * for it.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.hostUpdateSize
   */
  readonly hostUpdateSize: number | undefined;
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
   * The values such a byte is known to hold: one with another value is not taken for rewritten
   * and stays in the identity. Undefined: any value.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.rewrittenValues
   */
  readonly rewrittenValues?: ReadonlySet<number> | undefined;
  /**
   * The address the flash executes at.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.flashBase
   */
  readonly flashBase: number;
  /**
   * The data RAM where the family's images put it, and the register window. An image's own
   * RAM is `ECFirmware.ram`: its reset code says.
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
   * Further registers that take a flash address on some chips of the family. On IT5508, as
   * ITE5508-COMPAL01 uses them: 0xF010D8–DB take its bytes to read (0xBBB8), D0–D3 to write a
   * run (0xBBEC), E8–EA to write a byte (0xBC44), D5–D7 the upper three to erase (0xBC20);
   * 0xF010D4 is a control. No name for them is published.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.furtherFlashAddressRegisters
   */
  readonly furtherFlashAddressRegisters?: readonly AddressRange[];
  /**
   * Where, in a read of the chip, the EC keeps what it writes at run time (settings, a
   * log): a slice whose bytes past the image are only there is a chip read, and those
   * bytes are not the image's.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.runtimeAreaStart
   */
  readonly runtimeAreaStart: number;
  /**
   * Where the image's last page ends, for a family that reads its pages from the image: what
   * follows is not the EC's code. Undefined: not known.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.slotEnd
   */
  readonly slotEnd?: number | undefined;
  /**
   * Whether `runtimeAreaStart` was read from the image's own code. Where it was not, a read of
   * the chip and a copy in a BIOS may differ.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.runtimeAreaIsRead
   */
  readonly runtimeAreaIsRead?: boolean;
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
  /**
   * How the code is banked, for a core whose code space is smaller than the image.
   * Undefined for a flat image.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.banking
   */
  readonly banking?: ECCodeBanking;
  /**
   * Where each of Ghidra's address spaces other than the code's sits in the one number an
   * artifact, a review and the app give an address: space name → the base its address 0
   * maps to. Empty for a core with one address space (NDS32).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.linearSpaces
   */
  readonly linearSpaces?: ReadonlyMap<string, number>;
  /**
   * The hardware vectors past the reset vector where they stand elsewhere than the core's own
   * places (an 8051's 0x03…0x2B). Undefined: the core's own.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.interruptVectors
   */
  readonly interruptVectors?: ECInterruptVectors;
  /**
   * What must stand before the text at `versionOffset` for it to be the image's name: not every
   * image of the family has one there.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.nameMark
   */
  readonly nameMark?: ECNameMark;
  /**
   * Whether the text at `versionOffset` names the firmware's project and not its version, so
   * several versions carry the same one.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.textNamesProject
   */
  readonly textNamesProject?: boolean;
  /**
   * Register blocks beside `registers`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.furtherRegisters
   */
  readonly furtherRegisters?: readonly AddressRange[];
}

/**
 * Vectors at `base + index * stride`: a place that holds no `LJMP` is no vector.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.InterruptVectors
 */
export interface ECInterruptVectors {
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.InterruptVectors.base */
  readonly base: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.InterruptVectors.stride */
  readonly stride: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.InterruptVectors.count */
  readonly count: number;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.NameMark */
export interface ECNameMark {
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.NameMark.offset */
  readonly offset: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.NameMark.bytes */
  readonly bytes: readonly number[];
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.NameMark.leastLength */
  readonly leastLength: number;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.Architecture */
export type ECArchitecture = "nds32" | "i8051";

/**
 * An 8051's code banking: the CODE addresses outside `window` are common and always mapped, and
 * so the image's bytes below `firstBank` stand at their own addresses; `window` shows one bank
 * at a time, bank n being the image's bytes from `firstBank + n * window size`. So a banked address is written as its offset in the
 * image — what the dump and the annotations show.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking
 */
export interface ECCodeBanking {
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.window */
  readonly window: AddressRange;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.firstBank */
  readonly firstBank: number;
  /**
   * How the code selects a page, where it does through XDATA; undefined for a core that does
   * through its port pins (ITE's P1.0 and P1.1).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.pages
   */
  readonly pages?: ECCodeBankingPages;
}

/**
 * `register` selects the page the window shows, page p being the image's bytes from
 * `p * window size`; `base` holds the page `basePage`, which the stubs count from.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.Pages
 */
export interface ECCodeBankingPages {
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.Pages.register */
  readonly register: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.Pages.base */
  readonly base: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.Pages.basePage */
  readonly basePage: number;
}

const bankSize = (banking: ECCodeBanking): number => banking.window.end - banking.window.start;

/**
 * The banks an image of `imageSize` bytes holds.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.bankCount
 */
export function bankCount(banking: ECCodeBanking, imageSize: number): number {
  if (imageSize <= banking.firstBank) return 0;
  const size = bankSize(banking);
  return Math.floor((imageSize - banking.firstBank + size - 1) / size);
}

/**
 * The offset in the image of bank `bank`'s address `address`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.offset
 */
export const bankOffset = (banking: ECCodeBanking, bank: number, address: number): number =>
  banking.firstBank + bank * bankSize(banking) + (address - banking.window.start);

/**
 * The bank and window address of an offset in the image; undefined for an offset in the
 * common area.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking.bankAddress
 */
export function bankAddress(
  banking: ECCodeBanking,
  offset: number
): { readonly bank: number; readonly address: number } | undefined {
  if (offset < banking.firstBank) return undefined;
  const size = bankSize(banking);
  return {
    bank: Math.floor((offset - banking.firstBank) / size),
    address: banking.window.start + ((offset - banking.firstBank) % size),
  };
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
  architecture: "nds32",
  resetOpcode: 0x48,
  signatureOffset: 0x80,
  // The seventh byte is A5 in the IT8227E images and A4 in an IT8380 image (Legion 5
  // Pro NM-D711): a configuration byte, not the mark. The eleventh and twelfth are 5A 5A
  // in all but one of the NDS32 images seen: `ITE5508-COMPAL01` (LOQ 17IRX10 LA-O393P) has
  // 9C 6E.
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
    undefined,
    undefined,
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
  furtherFlashAddressRegisters: [
    { start: 0xf010d0, end: 0xf010d4 },
    { start: 0xf010d5, end: 0xf010dc },
    { start: 0xf010e8, end: 0xf010eb },
  ],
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

/**
 * ITE's 8051-core ECs (IT85xx, IT557x, IT89xx): Keil C51 images whose reset vector is an
 * `LJMP` and whose signature sits at 0x40.
 *
 * The code is banked: CODE 0x0000–0x7FFF is common, and the window 0x8000–0xFFFF shows one
 * 32 KB bank, bank n being the image's bytes from 0x8000 * (n + 1) — what the far-call
 * stubs of the Getac V110 image (IT5571, `ITE EC-V14.4`) prove.
 *
 * The EC domain registers are XDATA 0x1000 on: the same blocks at the same offsets as the
 * IT83xx's at 0xF01000, which is why XDATA is written at 0xF00000 — the IT83xx register map
 * applies unchanged, not verified for each 8051 part. The signature byte the EC clears on
 * its first start (13, at 0x4D) is masked as on IT83xx (0x8D); that the 8051 parts do so
 * too is read from the IT83xx, not seen.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ite8051
 */
export const ITE_8051: ECChipFamily = {
  id: "ite-8051",
  title: "ITE IT85xx/IT557x (8051)",
  language: "8051:BE:16:default",
  architecture: "i8051",
  resetOpcode: 0x02,
  signatureOffset: 0x40,
  // Three of the images seen have other bytes than 5A 5A at 10 (upstream's
  // UEFI_IMAGE_FORMAT §9).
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
    undefined,
    undefined,
    0xaa,
    undefined,
    0x55,
    0x55,
  ],
  textSignatureOffset: 0x50,
  textSignature: ascii("ITE EC-V"),
  hostUpdateSize: undefined,
  versionOffset: 0x50,
  versionLength: 16,
  rewrittenBytes: new Map([[0x4d, 0x00]]),
  flashBase: 0,
  // XDATA RAM below the registers, at its linear place.
  ram: { start: 0xf00000, end: 0xf01000 },
  registers: { start: 0xf01000, end: 0xf04000 },
  flashAddressRegisters: { start: 0xf0103b, end: 0xf0103f },
  // No run-time area is known: every byte of a slice is the image's.
  runtimeAreaStart: Number.POSITIVE_INFINITY,
  firstInterruptVector: 0,
  exceptionVectors: new Map(),
  ivctRegister: 0xf01110,
  ivctBias: 0x10,
  boardRegisters: [{ start: 0xf01600, end: 0xf01700 }],
  banking: { window: { start: 0x8000, end: 0x10000 }, firstBank: 0x8000 },
  linearSpaces: new Map([
    ["EXTMEM", 0xf00000],
    ["INTMEM", 0xe00000],
    ["SFR", 0xe10000],
    ["BITS", 0xe20000],
  ]),
};

/**
 * ENE's 8051 controllers (upstream's TOOL_CONTRACTS §18 W13): the series `904x` (KB9542), `905x`
 * and `9800`, read from eight firmwares of Dell, Acer and MSI laptops. No document of these parts
 * is at hand, so every value here is what the code of all eight shows.
 *
 * CODE is common but for one 16 KB window, which shows a flash page: 0x0000–0x3FFF, selected by
 * XDATA 0x1001, or 0x4000–0x7FFF, by 0x1003. The window, the pages the image has and where its
 * run-time area starts are read from the image (`readFamily`). `banking`, `slotEnd` and
 * `runtimeAreaStart` must come from the bytes: a family found by its id alone has the values here,
 * which are not every image's.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ene8051
 */
export const ENE_8051: ECChipFamily = {
  id: "ene-8051",
  title: "ENE (8051)",
  language: "8051:BE:16:default",
  architecture: "i8051",
  resetOpcode: 0x02,
  // The build record: two bytes the firmware writes, 00 00, a byte, the build's date in BCD and
  // the part's series (`ECBuildRecord`).
  signatureOffset: 0x0f82,
  signature: [0x00, 0x00, undefined, 0x20, undefined, undefined, undefined],
  textSignatureOffset: 0,
  textSignature: [],
  hostUpdateSize: undefined,
  versionOffset: 0x4006,
  versionLength: 8,
  rewrittenBytes: new Map([
    [0x0f80, 0xff],
    [0x0f81, 0xff],
  ]),
  // AA AA is what a Dell image's code writes; an Acer image's tells FF FF, 00 00 and anything else
  // apart at reset.
  rewrittenValues: new Set([0xff, 0xaa, 0x00]),
  flashBase: 0,
  ram: { start: 0xf0e800, end: 0xf0fc00 },
  registers: { start: 0xf00000, end: 0xf03000 },
  flashAddressRegisters: { start: 0xf01028, end: 0xf0102b },
  runtimeAreaStart: 0x40000,
  firstInterruptVector: 0,
  exceptionVectors: new Map(),
  // No interrupt controller is known: only an NDS32 image is read for one.
  ivctRegister: 0,
  ivctBias: 0,
  boardRegisters: [],
  banking: {
    window: { start: 0x0000, end: 0x4000 },
    firstBank: 0x10000,
    pages: { register: 0x1001, base: 0x1005, basePage: 2 },
  },
  linearSpaces: new Map([
    ["EXTMEM", 0xf00000],
    ["INTMEM", 0xe00000],
    ["SFR", 0xe10000],
    ["BITS", 0xe20000],
  ]),
  interruptVectors: { base: 0x8003, stride: 8, count: 32 },
  nameMark: { offset: 0x4003, bytes: [0x41, 0x00], leastLength: 4 },
  textNamesProject: true,
  // Used like registers a few times; an ENE KB3930 has its own there.
  furtherRegisters: [{ start: 0xf0fc00, end: 0xf10000 }],
};

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.all */
export const EC_CHIP_FAMILIES: readonly ECChipFamily[] = [ITE_NDS32, ITE_8051, ENE_8051];

/**
 * The family whose signature the bytes carry, and whose first word is the reset
 * vector's `j`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.family
 */
export function ecChipFamilyOf(data: Uint8Array): ECChipFamily | undefined {
  for (const family of EC_CHIP_FAMILIES) {
    const read = readFamily(family, data);
    if (read !== undefined) return read;
  }
  return undefined;
}

/**
 * This family as `data` shows it, undefined when the bytes are not of it: for one whose pages the
 * code selects, with the window, the last page and the run-time area the image's own code gives.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.read
 */
export function readFamily(family: ECChipFamily, data: Uint8Array): ECChipFamily | undefined {
  if (!familyMatches(family, data)) return undefined;
  return family.banking?.pages === undefined ? family : pagedFamily(family, data);
}

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.matches */
export function familyMatches(family: ECChipFamily, data: Uint8Array): boolean {
  const paged = family.banking?.pages !== undefined;
  // An ENE image may open with an `SJMP` over a few words of its maker's.
  if (data.length === 0 || (data[0] !== family.resetOpcode && !(paged && data[0] === 0x80))) {
    return false;
  }
  if (signatureForm(family, data) === undefined) return false;
  return !paged || readECBuildRecord(data) !== undefined;
}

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
    family.textSignature.length > 0 &&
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
  const text = printable(family, data, offset);
  const mark = family.nameMark;
  if (
    mark !== undefined &&
    (data.length < mark.offset + mark.bytes.length ||
      !mark.bytes.every((byte, index) => data[mark.offset + index] === byte) ||
      text.length < mark.leastLength)
  ) {
    return undefined;
  }
  return text === "" ? undefined : text;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.printable */
function printable(family: ECChipFamily, data: Uint8Array, offset: number): string {
  let text = "";
  for (let at = offset; at < Math.min(data.length, offset + family.versionLength); at++) {
    const byte = data[at] as number;
    if (byte < 0x20 || byte >= 0x7f) break;
    text += String.fromCharCode(byte);
  }
  return text;
}
