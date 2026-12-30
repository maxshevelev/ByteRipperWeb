import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { ModuleLayout } from "@/core/codeAnalysis/moduleLayout";

/**
 * The original module's headers, read for the one thing the Code panel needs: an address in
 * Ghidra's program back to an offset in the module bytes.
 */

const address = (value: number | bigint) => new CodeAddress(BigInt(value));

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.TestSection
interface TestSection {
  readonly name: string;
  readonly virtualAddress: number;
  readonly virtualSize: number;
  readonly rawPointer: number;
  readonly rawSize: number;
  readonly characteristics?: number;
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.write16
function write16(data: Uint8Array, at: number, value: number): void {
  for (let index = 0; index < 2; index++) data[at + index] = (value >> (8 * index)) & 0xff;
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.write32
function write32(data: Uint8Array, at: number, value: number): void {
  for (let index = 0; index < 4; index++) data[at + index] = (value >>> (8 * index)) & 0xff;
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.write64
function write64(data: Uint8Array, at: number, value: bigint): void {
  for (let index = 0; index < 8; index++) {
    data[at + index] = Number((value >> BigInt(8 * index)) & 0xffn);
  }
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.writeBytes
function writeBytes(data: Uint8Array, at: number, bytes: number[]): void {
  data.set(bytes, at);
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.writeSection
function writeSection(data: Uint8Array, at: number, section: TestSection): void {
  const name = Array.from(section.name, (char) => char.charCodeAt(0)).slice(0, 8);
  data.set(name, at);
  write32(data, at + 8, section.virtualSize);
  write32(data, at + 12, section.virtualAddress);
  write32(data, at + 16, section.rawSize);
  write32(data, at + 20, section.rawPointer);
  write32(data, at + 36, section.characteristics ?? 0x6000_0020);
}

/**
 * A TE image of 1 KiB, with section data at the TE offsets its raw pointers imply:
 * `rawPointer - StrippedSize + 40`.
 */
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.teImage
function teImage(sections: TestSection[], stripped = 0x200): Uint8Array {
  const data = new Uint8Array(0x400);
  data[0] = 0x56;
  data[1] = 0x5a;
  write16(data, 2, 0x14c);
  data[4] = sections.length;
  data[5] = 0x0b;
  write16(data, 6, stripped);
  write32(data, 8, 0x1000);
  write32(data, 12, sections[0]?.virtualAddress ?? 0);
  write64(data, 16, 0n);
  sections.forEach((section, index) => {
    writeSection(data, 40 + index * 40, section);
  });
  return data;
}

/** A PE image of 1 KiB. Its headers are 0x200 bytes; the optional header is PE32's or PE32+'s. */
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.peImage
function peImage(pe32Plus: boolean, sections: TestSection[], imageBase: bigint): Uint8Array {
  const optionalSize = pe32Plus ? 240 : 224;
  const pe = 0x40;
  const optional = pe + 24;
  const data = new Uint8Array(0x400);
  data[0] = 0x4d;
  data[1] = 0x5a;
  write32(data, 0x3c, pe);
  data[pe] = 0x50;
  data[pe + 1] = 0x45;
  write16(data, pe + 4, pe32Plus ? 0x8664 : 0x14c);
  write16(data, pe + 6, sections.length);
  write16(data, pe + 20, optionalSize);
  write16(data, optional, pe32Plus ? 0x20b : 0x10b);
  write32(data, optional + 16, sections[0]?.virtualAddress ?? 0);
  write32(data, optional + 20, sections[0]?.virtualAddress ?? 0);
  if (pe32Plus) write64(data, optional + 24, imageBase);
  else write32(data, optional + 28, Number(imageBase));
  write32(data, optional + 32, 0x1000); // SectionAlignment
  write32(data, optional + 36, 0x200); // FileAlignment
  write32(data, optional + 56, 0x2000); // SizeOfImage
  write32(data, optional + 60, 0x200); // SizeOfHeaders
  write32(data, optional + (pe32Plus ? 108 : 92), 16);
  const table = optional + optionalSize;
  sections.forEach((section, index) => {
    writeSection(data, table + index * 40, section);
  });
  return data;
}

const text = (
  virtualAddress: number,
  virtualSize: number,
  rawPointer: number,
  rawSize: number
) => ({
  name: ".text",
  virtualAddress,
  virtualSize,
  rawPointer,
  rawSize,
});

describe("a module's layout", () => {
  // MARK: - TE

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAnECImageIsFlatFromZero
  it("reads an EC image as flat from zero, an address being its offset", () => {
    const data = new Uint8Array(0x200).fill(0xff);
    data.set([0x48, 0x00, 0x1c, 0x00], 0);
    data.set(
      [
        0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0x00, 0x55,
        0x55,
      ],
      0x80
    );
    const layout = new ModuleLayout(data);
    expect(layout.format).toBe("flat");
    expect(layout.imageBase).toBe(0n);
    expect(layout.is64Bit).toBe(false);
    expect(layout.fileOffset(address(0x1f0))).toBe(0x1f0);
    expect(layout.fileOffset(address(0x200))).toBeUndefined();
    // ITE5508-COMPAL01's bytes at 10 and 11 of the block.
    data.set([0x9c, 0x6e], 0x8a);
    expect(new ModuleLayout(data).format).toBe("flat");
    data[0x83] = 0;
    expect(() => new ModuleLayout(data)).toThrow();
    // An 8051 image told by its text alone.
    data[0] = 0x02;
    data.set(
      Array.from("ITE EC-V", (one) => one.charCodeAt(0)),
      0x50
    );
    expect(new ModuleLayout(data).format).toBe("flat");
  });

  // An ENE image, told by its build record and its interrupts' places; without either it is no
  // module.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAnENEImageIsFlatFromZero
  it("reads an ENE image as flat from zero", () => {
    const data = new Uint8Array(0x9000).fill(0xff);
    data[0] = 0x02;
    data.set([0x00, 0x00, 0x06, 0x20], 0x0f82);
    for (let number = 0; number < 16; number++) data[0x8003 + 8 * number] = 0x02;
    expect(new ModuleLayout(data).format).toBe("flat");
    data[0] = 0x80;
    expect(new ModuleLayout(data).format).toBe("flat");
    const few = data.slice();
    few[0x8003] = 0x22;
    expect(() => new ModuleLayout(few)).toThrow();
    data[0x0f85] = 0x19;
    expect(() => new ModuleLayout(data)).toThrow();
    expect(() => new ModuleLayout(data.subarray(0, 0x1000))).toThrow();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testATEImageMapsAnAddressToItsBody
  it("maps a TE image's address to its body", () => {
    const module = teImage([text(0x1000, 0x40, 0x240, 0x40)]);
    writeBytes(module, 0x68, [0x55, 0x8b, 0xec, 0x83, 0xe4, 0xf8]);

    const layout = new ModuleLayout(module);
    expect(layout.format).toBe("te");
    expect(layout.imageBase).toBe(0n);
    expect(layout.byteCount).toBe(module.length);
    expect(layout.is64Bit).toBe(false);
    expect(layout.sections.length).toBe(1);
    expect(layout.sections[0]?.name).toBe(".text");
    expect(layout.sections[0]?.rawOffset).toBe(0x68);

    expect(layout.fileOffset(address(0x1000))).toBe(0x68);
    expect(layout.fileRange(address(0x1000), 6)).toEqual({ start: 0x68, end: 0x6e });
    expect([...module.subarray(0x68, 0x6e)]).toEqual([0x55, 0x8b, 0xec, 0x83, 0xe4, 0xf8]);
    expect(layout.address(0x68)).toEqual(address(0x1000));
    expect(layout.sectionContaining(address(0x1010))?.name).toBe(".text");
    expect(layout.sectionContainingFileOffset(0x68)?.name).toBe(".text");

    // A TE image does not hold the headers that were stripped from it.
    expect(layout.fileOffset(address(0x10))).toBeUndefined();
    expect(layout.address(0x10)).toBeUndefined();
    // Nor does it invent bytes past the section's stored range.
    expect(layout.fileOffset(address(0x1040))).toBeUndefined();
    expect(layout.fileOffset(address(0x2000))).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAnArtifactInstructionMapsToItsBytes
  it("maps an artifact's instruction address to bytes equal to the instruction's own", () => {
    const module = teImage([text(0x1000, 0x40, 0x240, 0x40)]);
    writeBytes(module, 0x68, [0x55, 0x8b, 0xec, 0x83, 0xe4, 0xf8]);
    const layout = new ModuleLayout(module);
    const artifact = CodeArtifact.fromData(`
    {"script_version":2,"ghidra":"12.1.2","functions":[
      {"entry":"0x1000","name":"FUN_1000","instructions":[
        {"address":"0x1000","bytes":"55 8B EC 83 E4 F8","text":"PUSH EBP"}]}]}`);
    const instruction = artifact.functions[0]?.instructions[0];
    if (instruction === undefined) throw new Error("no instruction");
    const range = layout.fileRange(
      instruction.address,
      instruction.bytes.length,
      artifact.program?.imageBase?.value
    );
    if (range === undefined) throw new Error("no range");
    expect(module.subarray(range.start, range.end)).toEqual(instruction.bytes);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testTwoSectionsMapToTheirOwnBytes
  it("maps two sections to their own bytes", () => {
    const module = teImage([
      text(0x1000, 0x40, 0x240, 0x40),
      {
        name: ".data",
        virtualAddress: 0x2000,
        virtualSize: 0x20,
        rawPointer: 0x280,
        rawSize: 0x20,
      },
    ]);
    writeBytes(module, 0x68, [0x55, 0x8b, 0xec]);
    writeBytes(module, 0xa8, [0xde, 0xad, 0xbe, 0xef]);

    const layout = new ModuleLayout(module);
    expect(layout.fileOffset(address(0x1000))).toBe(0x68);
    expect(layout.fileOffset(address(0x2000))).toBe(0xa8);
    expect(layout.sectionContainingFileOffset(0x68)?.name).toBe(".text");
    expect(layout.sectionContainingFileOffset(0xa8)?.name).toBe(".data");
    expect(layout.address(0x68)).toEqual(address(0x1000));
    expect(layout.address(0xa8)).toEqual(address(0x2000));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testATEWhoseSectionPointsBeforeTheStrippedHeadersIsRefused
  it("refuses a TE whose section points before the stripped headers", () => {
    const module = teImage([text(0x1000, 0x20, 0x100, 0x20)]);
    expect(() => new ModuleLayout(module)).toThrow();
  });

  // MARK: - PE

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAPE32ImageMapsWithItsImageBase
  it("maps a PE32 image with its image base", () => {
    const module = peImage(false, [text(0x1000, 0x40, 0x200, 0x40)], 0x1000_0000n);
    writeBytes(module, 0x200, [0x55, 0x8b, 0xec]);

    const layout = new ModuleLayout(module);
    expect(layout.format).toBe("pe32");
    expect(layout.imageBase).toBe(0x1000_0000n);
    expect(layout.is64Bit).toBe(false);
    expect(layout.entryPoint).toBe(0x1000);
    expect(layout.fileOffset(address(0x1000_1000))).toBe(0x200);
    expect(layout.fileRange(address(0x1000_1000), 3)).toEqual({ start: 0x200, end: 0x203 });
    expect([...module.subarray(0x200, 0x203)]).toEqual([0x55, 0x8b, 0xec]);
    expect(layout.address(0x200)).toEqual(address(0x1000_1000));

    // PE headers are in the module, at their RVA.
    expect(layout.fileOffset(address(0x1000_0010))).toBe(0x10);
    expect(layout.address(0x10)).toEqual(address(0x1000_0010));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAPE32PlusImageMapsWithItsImageBase
  it("maps a PE32+ image with its 64-bit image base", () => {
    const module = peImage(true, [text(0x1000, 0x40, 0x200, 0x40)], 0x1_4000_0000n);
    writeBytes(module, 0x200, [0x48, 0x89, 0xe5]);

    const layout = new ModuleLayout(module);
    expect(layout.format).toBe("pe32Plus");
    expect(layout.imageBase).toBe(0x1_4000_0000n);
    expect(layout.is64Bit).toBe(true);
    expect(layout.fileOffset(address(0x1_4000_1000n))).toBe(0x200);
    expect([...module.subarray(0x200, 0x203)]).toEqual([0x48, 0x89, 0xe5]);
    expect(layout.address(0x200)).toEqual(address(0x1_4000_1000n));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testASectionTailWithoutStoredBytesHasNoFileOffset
  it("gives a section's tail without stored bytes no file offset", () => {
    const layout = new ModuleLayout(teImage([text(0x1000, 0x100, 0x240, 0x10)]));
    expect(layout.sectionContaining(address(0x1020))?.name).toBe(".text");
    expect(layout.fileOffset(address(0x1020))).toBeUndefined();
    expect(layout.fileRange(address(0x1000), 0x20)).toBeUndefined();
  });

  // MARK: - Refusals

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAModuleWithNoRecognisedSignatureIsRefused
  it("refuses a module with no signature it knows", () => {
    expect(() => new ModuleLayout(new Uint8Array(0x40))).toThrow();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testASHortModuleIsRefused
  it("refuses a module shorter than a header", () => {
    expect(() => new ModuleLayout(Uint8Array.of(0x56, 0x5a))).toThrow();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAPEWithAnUnknownOptionalHeaderMagicIsRefused
  it("refuses a PE whose optional header magic it does not know", () => {
    const module = peImage(false, [text(0x1000, 0x20, 0x200, 0x20)], 0x1000_0000n);
    write16(module, 0x58, 0x999);
    expect(() => new ModuleLayout(module)).toThrow();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleLayoutTests.swift#ModuleLayoutTests.testAPEWhoseSectionTableRunsPastTheModuleIsRefused
  it("refuses a PE whose section table runs past the module", () => {
    const module = new Uint8Array(0x140);
    module[0] = 0x4d;
    module[1] = 0x5a;
    write32(module, 0x3c, 0x40);
    module[0x40] = 0x50;
    module[0x41] = 0x45;
    write16(module, 0x44, 0x14c); // machine
    write16(module, 0x46, 1); // sections
    write16(module, 0x54, 224); // SizeOfOptionalHeader
    write16(module, 0x58, 0x10b); // PE32
    expect(() => new ModuleLayout(module)).toThrow();
  });
});
