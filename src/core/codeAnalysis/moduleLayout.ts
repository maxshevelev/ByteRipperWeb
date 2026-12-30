import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { ModuleLayoutError } from "@/core/codeAnalysis/errors";
import { decodeUtf8 } from "@/core/text/utf";

/**
 * The original TE/PE32 module's own headers, read for one purpose: to turn a Ghidra address back
 * into an offset in the module bytes the panel shows.
 *
 * It is deliberately not a general executable parser. It reads the section table, the image base
 * and the header size, validates the table's bounds, and refuses a module it cannot trust. The
 * layout is read from the original module, not from the PE rebuilt for Ghidra: expanding a TE
 * header moves section data, while the virtual addresses stay the same.
 *
 * Addresses are Ghidra's, `imageBase + RVA`, and are `bigint` with the image base: a PE32+ base
 * is any 64-bit value. Everything the section table holds is a 32-bit field, and an offset in the
 * module is below its length, so those stay numbers.
 */

const MAX_U64 = (1n << 64n) - 1n;

/**
 * What kind of image the module is. `flat`: a raw image that executes where it is loaded, with
 * no header — an EC firmware's flash, one section from offset 0.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Format
 */
export type ModuleFormat = "te" | "pe32" | "pe32Plus" | "flat";

/**
 * One section, with `rawOffset` already translated to an offset in the module blob: for a TE
 * image `PointerToRawData - StrippedSize + 40`, for a PE image `PointerToRawData`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.init
 */
export interface ModuleSection {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.virtualAddress */
  readonly virtualAddress: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.virtualSize */
  readonly virtualSize: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.rawOffset */
  readonly rawOffset: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.rawSize */
  readonly rawSize: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.characteristics */
  readonly characteristics: number;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section */
export const ModuleSection = {
  /**
   * The section's bytes in the module, half-open.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.rawRange
   */
  rawRange(section: ModuleSection): { readonly start: number; readonly end: number } {
    return { start: section.rawOffset, end: section.rawOffset + section.rawSize };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.Section.virtualExtent */
  virtualExtent(section: ModuleSection): number {
    return Math.max(section.virtualSize, section.rawSize);
  },
};

const EC_TEXT = Array.from("ITE EC-V", (one) => one.charCodeAt(0));

const MACHINES_64 = new Set([0x8664, 0xaa64, 0x0200, 0x5064, 0x5128]);

interface Parsed {
  readonly format: ModuleFormat;
  readonly machine: number;
  readonly imageBase: bigint;
  readonly entryPoint: number;
  readonly sizeOfHeaders: number;
  readonly strippedSize: number | undefined;
  readonly sections: readonly ModuleSection[];
}

const u16 = (bytes: Uint8Array, offset: number): number => {
  if (offset < 0 || offset + 2 > bytes.length) {
    throw new ModuleLayoutError("a header field ends before its bytes");
  }
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
};

const u32 = (bytes: Uint8Array, offset: number): number => {
  if (offset < 0 || offset + 4 > bytes.length) {
    throw new ModuleLayoutError("a header field ends before its bytes");
  }
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
};

const u64 = (bytes: Uint8Array, offset: number): bigint => {
  if (offset < 0 || offset + 8 > bytes.length) {
    throw new ModuleLayoutError("a header field ends before its bytes");
  }
  return BigInt(u32(bytes, offset)) | (BigInt(u32(bytes, offset + 4)) << 32n);
};

/**
 * An ITE EC image (module kind `EC`): the reset vector's NDS32 `j` at 0 and the signature's six
 * 0xA5 at 0x80, or an 8051's `LJMP` at 0 and the signature at 0x40; or either jump and the text
 * `ITE EC-V` at 0x50; or an ENE 8051 image.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.isECFlash
 */
export function isECFlash(bytes: Uint8Array): boolean {
  // The other bytes of the block differ between images.
  const signature = (base: number): boolean =>
    bytes.length > base + 0x10 &&
    bytes.subarray(base, base + 6).every((byte) => byte === 0xa5) &&
    bytes[base + 0xc] === 0xaa &&
    bytes[base + 0xe] === 0x55 &&
    bytes[base + 0xf] === 0x55;
  const first = bytes[0];
  // An ENE image: the build record, and half of the interrupts' places.
  if (
    (first === 0x02 || first === 0x80) &&
    bytes.length >= 0x0f90 &&
    bytes[0x0f82] === 0 &&
    bytes[0x0f83] === 0 &&
    bytes[0x0f85] === 0x20
  ) {
    let jumps = 0;
    for (let number = 0; number < 32; number++) {
      if (bytes[0x8003 + 8 * number] === 0x02) jumps += 1;
    }
    if (jumps >= 16) return true;
  }
  if (first !== 0x48 && first !== 0x02) return false;
  // The second form: the text the BIOS's flash routine also takes.
  return (
    signature(first === 0x48 ? 0x80 : 0x40) ||
    (bytes.length >= 0x50 + EC_TEXT.length &&
      EC_TEXT.every((byte, index) => bytes[0x50 + index] === byte))
  );
}

function sectionName(bytes: Uint8Array, at: number): string {
  const name = bytes.subarray(at, at + 8);
  const end = name.indexOf(0);
  return decodeUtf8(name.subarray(0, end < 0 ? name.length : end));
}

function parseSections(
  bytes: Uint8Array,
  start: number,
  count: number,
  stripped: number | undefined
): ModuleSection[] {
  const sections: ModuleSection[] = [];
  for (let index = 0; index < count; index++) {
    const at = start + index * 40;
    const name = sectionName(bytes, at);
    const virtualSize = u32(bytes, at + 8);
    const virtualAddress = u32(bytes, at + 12);
    const rawSize = u32(bytes, at + 16);
    const rawPointer = u32(bytes, at + 20);
    const characteristics = u32(bytes, at + 36);

    let rawOffset: number;
    if (stripped !== undefined) {
      if (rawSize === 0) {
        rawOffset = rawPointer >= stripped ? rawPointer - stripped + 40 : 0;
      } else {
        if (rawPointer < stripped) {
          throw new ModuleLayoutError(
            `section ${index} (${name}) points before the stripped headers`
          );
        }
        rawOffset = rawPointer - stripped + 40;
        if (rawOffset < 40 || rawOffset + rawSize > bytes.length) {
          throw new ModuleLayoutError(`section ${index} (${name}) points outside the module`);
        }
      }
    } else {
      rawOffset = rawPointer;
    }
    sections.push({ name, virtualAddress, virtualSize, rawOffset, rawSize, characteristics });
  }
  return sections;
}

function parseTE(bytes: Uint8Array): Parsed {
  const count = bytes[4] ?? 0;
  if (count < 1 || count > 96) {
    throw new ModuleLayoutError(`the TE header declares ${count} sections`);
  }
  const stripped = u16(bytes, 6);
  if (stripped < 40) {
    throw new ModuleLayoutError(`StrippedSize ${stripped} is smaller than the TE header`);
  }
  if (40 + count * 40 > bytes.length) {
    throw new ModuleLayoutError("the section table runs past the module");
  }
  const sections = parseSections(bytes, 40, count, stripped);
  return {
    format: "te",
    machine: u16(bytes, 2),
    imageBase: u64(bytes, 16),
    entryPoint: u32(bytes, 8),
    sizeOfHeaders: stripped,
    strippedSize: stripped,
    sections,
  };
}

function parsePE(bytes: Uint8Array): Parsed {
  const pe = u32(bytes, 0x3c);
  if (pe + 24 > bytes.length) throw new ModuleLayoutError("e_lfanew points outside the module");
  if (bytes[pe] !== 0x50 || bytes[pe + 1] !== 0x45 || bytes[pe + 2] !== 0 || bytes[pe + 3] !== 0) {
    throw new ModuleLayoutError("the PE signature is missing");
  }
  const machine = u16(bytes, pe + 4);
  const count = u16(bytes, pe + 6);
  if (count < 1 || count > 96) {
    throw new ModuleLayoutError(`the PE header declares ${count} sections`);
  }
  const optionalSize = u16(bytes, pe + 20);
  const optional = pe + 24;
  if (optionalSize < 96 || optional + optionalSize > bytes.length) {
    throw new ModuleLayoutError("the optional header runs past the module");
  }
  const magic = u16(bytes, optional);
  let format: ModuleFormat;
  let imageBase: bigint;
  switch (magic) {
    case 0x10b:
      format = "pe32";
      imageBase = BigInt(u32(bytes, optional + 28));
      break;
    case 0x20b:
      format = "pe32Plus";
      imageBase = u64(bytes, optional + 24);
      break;
    default:
      throw new ModuleLayoutError(
        `the optional header magic 0x${magic.toString(16).toUpperCase()} is not PE32 or PE32+`
      );
  }
  const table = optional + optionalSize;
  if (table + count * 40 > bytes.length) {
    throw new ModuleLayoutError("the section table runs past the module");
  }
  const sections = parseSections(bytes, table, count, undefined);
  return {
    format,
    machine,
    imageBase,
    entryPoint: u32(bytes, optional + 16),
    sizeOfHeaders: u32(bytes, optional + 60),
    strippedSize: undefined,
    sections,
  };
}

function parse(bytes: Uint8Array): Parsed {
  if (bytes.length < 0x40) {
    throw new ModuleLayoutError(`the module is ${bytes.length} bytes, shorter than a header`);
  }
  if (bytes[0] === 0x56 && bytes[1] === 0x5a) return parseTE(bytes); // "VZ"
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return parsePE(bytes); // "MZ"
  if (isECFlash(bytes)) {
    return {
      format: "flat",
      machine: 0,
      imageBase: 0n,
      entryPoint: 0,
      sizeOfHeaders: 0,
      strippedSize: undefined,
      sections: [
        {
          name: "flash",
          virtualAddress: 0,
          virtualSize: bytes.length,
          rawOffset: 0,
          rawSize: bytes.length,
          characteristics: 0,
        },
      ],
    };
  }
  throw new ModuleLayoutError("the signature is neither VZ nor MZ, nor an EC image's");
}

/**
 * The module's layout: its format, its image base and its sections.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout
 */
export class ModuleLayout {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.format */
  readonly format: ModuleFormat;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.machine */
  readonly machine: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.imageBase */
  readonly imageBase: bigint;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.entryPoint */
  readonly entryPoint: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.sizeOfHeaders */
  readonly sizeOfHeaders: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.strippedSize */
  readonly strippedSize: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.sections */
  readonly sections: readonly ModuleSection[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.byteCount */
  readonly byteCount: number;

  /**
   * Reads the headers of `module`; throws `ModuleLayoutError` for a module it cannot trust.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.init
   */
  constructor(module: Uint8Array) {
    const parsed = parse(module);
    this.format = parsed.format;
    this.machine = parsed.machine;
    this.imageBase = parsed.imageBase;
    this.entryPoint = parsed.entryPoint;
    this.sizeOfHeaders = parsed.sizeOfHeaders;
    this.strippedSize = parsed.strippedSize;
    this.sections = parsed.sections;
    this.byteCount = module.length;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.is64Bit */
  get is64Bit(): boolean {
    if (this.format === "pe32Plus") return true;
    if (this.format === "pe32" || this.format === "flat") return false;
    return MACHINES_64.has(this.machine);
  }

  // MARK: - Address to bytes

  /**
   * The module offset of `address`, or undefined when the address has no bytes in this module: an
   * address in a TE image's stripped headers, a BSS range, or an address outside every section.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.fileOffset
   */
  fileOffset(address: CodeAddress, imageBase?: bigint): number | undefined {
    const rva = this.rva(address, imageBase);
    if (rva === undefined) return undefined;
    for (const section of this.sections) {
      if (rva < BigInt(section.virtualAddress)) continue;
      const delta = Number(rva - BigInt(section.virtualAddress));
      if (delta >= ModuleSection.virtualExtent(section)) continue;
      // The section's virtual tail may have no bytes in the file.
      if (delta >= section.rawSize) return undefined;
      const offset = section.rawOffset + delta;
      return offset < this.byteCount ? offset : undefined;
    }
    // PE headers are bytes; a TE image's stripped headers are not.
    if (this.format !== "te" && rva < BigInt(this.sizeOfHeaders) && rva < BigInt(this.byteCount)) {
      return Number(rva);
    }
    return undefined;
  }

  /**
   * A contiguous run of bytes for an address, half-open, or undefined when the run would cross a
   * section boundary or leave the module. The instruction listing's bytes are checked against
   * this range, so a wrong map is visible.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.fileRange
   */
  fileRange(
    address: CodeAddress,
    count: number,
    imageBase?: bigint
  ): { readonly start: number; readonly end: number } | undefined {
    if (count < 0) return undefined;
    const start = this.fileOffset(address, imageBase);
    if (start === undefined) return undefined;
    if (count === 0) return { start, end: start };
    const end = start + count;
    if (end > this.byteCount) return undefined;
    const section = this.sectionContainingFileOffset(start);
    if (section !== undefined) {
      if (end > section.rawOffset + section.rawSize) return undefined;
    } else if (this.format !== "te" && start < this.sizeOfHeaders) {
      if (end > this.sizeOfHeaders) return undefined;
    } else {
      return undefined;
    }
    return { start, end };
  }

  /**
   * The inverse of `fileOffset`: the Ghidra address of a module offset, when one section contains
   * it. A TE image has no address for its 40-byte header; a PE image does for its headers.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.address
   */
  address(forFileOffset: number, imageBase?: bigint): CodeAddress | undefined {
    if (forFileOffset < 0 || forFileOffset >= this.byteCount) return undefined;
    const base = imageBase ?? this.imageBase;
    const section = this.sectionContainingFileOffset(forFileOffset);
    if (section !== undefined) {
      const rva = BigInt(section.virtualAddress) + BigInt(forFileOffset - section.rawOffset);
      const address = base + rva;
      return address <= MAX_U64 ? new CodeAddress(address) : undefined;
    }
    if (this.format !== "te" && forFileOffset < this.sizeOfHeaders) {
      const address = base + BigInt(forFileOffset);
      return address <= MAX_U64 ? new CodeAddress(address) : undefined;
    }
    return undefined;
  }

  /**
   * The section whose virtual extent holds `address`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.section
   */
  sectionContaining(address: CodeAddress, imageBase?: bigint): ModuleSection | undefined {
    const rva = this.rva(address, imageBase);
    if (rva === undefined) return undefined;
    return this.sections.find(
      (section) =>
        rva >= BigInt(section.virtualAddress) &&
        rva - BigInt(section.virtualAddress) < BigInt(ModuleSection.virtualExtent(section))
    );
  }

  /**
   * The section whose stored bytes hold module offset `offset`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleLayout.swift#ModuleLayout.section
   */
  sectionContainingFileOffset(offset: number): ModuleSection | undefined {
    return this.sections.find(
      (section) => offset >= section.rawOffset && offset - section.rawOffset < section.rawSize
    );
  }

  private rva(address: CodeAddress, imageBase: bigint | undefined): bigint | undefined {
    const base = imageBase ?? this.imageBase;
    return address.value >= base ? address.value - base : undefined;
  }
}
