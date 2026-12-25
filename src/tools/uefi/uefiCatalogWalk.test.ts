import { describe, expect, it } from "vitest";
import { CatalogComposition, type CatalogEntry } from "@/core/codeAnalysis/catalog";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";
import { sourceOver } from "@/firmware/byteSource";
import { ecFirmwareOf, ecModuleName } from "@/firmware/ecImage/ecFirmware";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import { ImageReader } from "@/firmware/imageReader";
import { type EFIGUID, guidFromBytes, guidText } from "@/firmware/uefi/efiGuid";
import { SpaceReaders } from "@/firmware/uefi/spaceReaders";
import { streamBytes } from "@/firmware/uefi/testing/compressedFixtures";
import { UEFIImage } from "@/firmware/uefi/uefiImage";
import { makeNode, type UEFINode } from "@/firmware/uefi/uefiNode";
import { UEFICatalogWalk } from "@/tools/uefi/uefiCatalogWalk";

/**
 * A dump's composition (`Design/CATALOG.md` C1, C2, C2a): each image of the tree named as
 * `ghidra_create` names a module of its bytes, an EC image in a BIOS flash proposed as a cut and
 * not listed, a chip read an `ec` dump.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests
 */

const dump = SHA256Digest.of(encodeUtf8("dump"));
const pe = Uint8Array.from([0x4d, 0x5a, ...new Array(30).fill(1)]);
const te = Uint8Array.from([0x56, 0x5a, ...new Array(30).fill(2)]);
const guid: EFIGUID = guidFromBytes(Uint8Array.from({ length: 16 }, (_, index) => index));

/** An FFS file holding one image section, its bytes at `at` in the file. */
function file(
  name: string,
  type: number,
  section: number,
  at: number,
  size: number,
  space: readonly number[] = []
): UEFINode {
  return makeNode({
    kind: "file",
    subtype: type,
    name,
    guid,
    header: { start: at, end: at + 0x18 },
    body: { start: at + 0x18, end: at + 0x1c + size },
    children: [
      makeNode({
        kind: "section",
        subtype: section,
        name: section === 0x10 ? "PE32 image" : "TE image",
        header: { start: at + 0x18, end: at + 0x1c },
        body: { start: at + 0x1c, end: at + 0x1c + size },
        space,
      }),
    ],
  });
}

function volume(files: UEFINode[]): UEFINode {
  return makeNode({
    kind: "volume",
    name: "Volume",
    header: { start: 0, end: 0x48 },
    body: { start: 0x48, end: 0x1000 },
    children: files,
  });
}

/** The bytes of each node: the image for an image section, nothing else. */
const bytes =
  (map: ReadonlyMap<number, Uint8Array>) =>
  (node: UEFINode): Uint8Array | undefined =>
    map.get(node.body.start);

/**
 * An ITE NDS32 image of 0x200 bytes, the rest erased, the byte at +0x8D as the BIOS copy has it;
 * with `runtime`, a chip read of 0x30000 bytes whose EC run-time area (from 0x2A000) holds that
 * byte.
 */
function ecSlice(runtime?: number): Uint8Array {
  const data = new Uint8Array(runtime === undefined ? 0x4000 : 0x30000).fill(0xff);
  if (runtime !== undefined) data.fill(runtime, 0x2a000, 0x30000);
  data.set([0x48, 0x00, 0x00, 0x00], 0);
  data.set(
    [
      0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0xaf, 0x55,
      0x55,
    ],
    0x80
  );
  data.set(encodeUtf8("ITE8380-EC-V9.99"), 0x90);
  data.fill(0x11, 0xa0, 0x200);
  return data;
}

function ecNode(at: number, size: number): UEFINode {
  return makeNode({
    kind: "padding",
    name: "EC firmware (ITE8380-EC-V9.99)",
    header: { start: at, end: at },
    body: { start: at, end: at + size },
    children: [
      makeNode({
        kind: "ecImagePart",
        subtype: ECPartKind.vectors,
        name: "Vector table",
        header: { start: at, end: at },
        body: { start: at, end: at + 0x80 },
        isFixed: true,
      }),
    ],
  });
}

/**
 * `te` in an LZMA stream behind its thirteen-byte header, as EDK2 writes it: encoded once with
 * Python's `lzma` module (`FORMAT_ALONE`, its unknown size replaced by the image's), since the web
 * edition decompresses only (GAPS.md G5).
 */
const TE_LZMA = ["5d000001002000000000000000002b167c5b6ee08f7fffffe0080000"];

describe("UEFICatalogWalk", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testEveryPE32AndTEImageIsAnEntryNamedByItsBytes
  it("names every PE32 and TE image an entry by its bytes", () => {
    const image = new UEFIImage({
      size: 0x1000,
      roots: [
        volume([
          file("CpuPei", 0x06, 0x12, 0x100, te.length),
          file("BdsDxe", 0x07, 0x10, 0x200, pe.length),
        ]),
      ],
    });
    const result = UEFICatalogWalk.walk(
      dump,
      image,
      bytes(
        new Map([
          [0x11c, te],
          [0x21c, pe],
        ])
      )
    );
    expect(result.composition.profile).toBe("uefi");
    expect(result.composition.walk).toBe(UEFICatalogWalk.version);
    expect(result.composition.entries.map((entry) => entry.module.hex)).toEqual([
      SHA256Digest.of(te).hex,
      SHA256Digest.of(pe).hex,
    ]);
    expect(result.composition.entries.map((entry) => entry.kind)).toEqual(["PEIM", "Driver"]);
    expect(result.composition.entries.map((entry) => entry.name)).toEqual(["CpuPei", "BdsDxe"]);
    expect(result.composition.entries[0]?.path).toEqual(["Volume", "CpuPei", "TE image"]);
    expect(result.composition.entries[0]?.guid).toBe(guidText(guid));
  });

  // The bytes come through the decompressor, as the scan's do.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testAnImageInACompressedSectionIsAnEntry
  it("takes an image in a compressed section as an entry", () => {
    const stream = streamBytes(TE_LZMA);
    const size = 4 + 5 + stream.length;
    const raw = Uint8Array.from([
      size & 0xff,
      (size >> 8) & 0xff,
      (size >> 16) & 0xff,
      0x01,
      te.length & 0xff,
      (te.length >> 8) & 0xff,
      (te.length >> 16) & 0xff,
      (te.length >> 24) & 0xff,
      0x02,
      ...stream,
    ]);
    const child = makeNode({
      kind: "section",
      subtype: 0x12,
      name: "TE image",
      header: { start: 0, end: 0 },
      body: { start: 0, end: te.length },
      space: [0],
    });
    const compressed = makeNode({
      kind: "section",
      subtype: 0x01,
      name: "LZMA compressed section",
      header: { start: 0, end: 9 },
      body: { start: 9, end: raw.length },
      compression: { algorithm: "LZMA", decodes: true },
      children: [child],
    });
    const module = makeNode({
      kind: "file",
      subtype: 0x06,
      name: "PlatformPei",
      header: { start: 0, end: 0 },
      body: { start: 0, end: raw.length },
      children: [compressed],
    });
    const image = new UEFIImage({ size: raw.length, roots: [module] });
    const readers = new SpaceReaders(new ImageReader(sourceOver(raw)));
    const result = UEFICatalogWalk.walk(dump, image, (node) =>
      readers.readerFor(node.space)?.bytes(node.body)
    );
    expect(result.composition.entries.map((entry) => entry.module.hex)).toEqual([
      SHA256Digest.of(te).hex,
    ]);
    expect(result.composition.entries[0]?.name).toBe("PlatformPei");
  });

  // One module twice in one image is two places of one module (C2).
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testOneModuleTwiceIsTwoPlaces
  it("takes one module twice as two places", () => {
    const image = new UEFIImage({
      size: 0x1000,
      roots: [
        volume([file("A", 0x06, 0x12, 0x100, te.length), file("A", 0x06, 0x12, 0x300, te.length)]),
      ],
    });
    const entries = UEFICatalogWalk.walk(
      dump,
      image,
      bytes(
        new Map([
          [0x11c, te],
          [0x31c, te],
        ])
      )
    ).composition.entries;
    expect(entries).toHaveLength(2);
    expect(new Set(entries.map((entry) => entry.module.hex)).size).toBe(1);
    expect(
      entries.map((entry) => entry.occurrence),
      "the second file of that name"
    ).toEqual([
      [0, 0, 0],
      [0, 1, 0],
    ]);
  });

  // Two spellings of one name — "é" composed and decomposed — are one name, as Swift's `==` takes
  // them: the second file is the second of that name.
  // @web-only Swift compares strings by canonical equivalence, JavaScript by code units
  it("takes two spellings of one name as one name", () => {
    const image = new UEFIImage({
      size: 0x1000,
      roots: [
        volume([
          file("Caf\u00e9", 0x06, 0x12, 0x100, te.length),
          file("Cafe\u0301", 0x06, 0x12, 0x300, te.length),
        ]),
      ],
    });
    const entries = UEFICatalogWalk.walk(
      dump,
      image,
      bytes(
        new Map([
          [0x11c, te],
          [0x31c, te],
        ])
      )
    ).composition.entries;
    expect(entries.map((entry) => entry.occurrence)).toEqual([
      [0, 0, 0],
      [0, 1, 0],
    ]);
  });

  // A volume twice, every name the same: each copy's image has a place of its own.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testTwoCopiesOfAVolumeAreTwoPlaces
  it("takes two copies of a volume as two places", () => {
    const image = new UEFIImage({
      size: 0x2000,
      roots: [
        volume([file("A", 0x06, 0x12, 0x100, te.length)]),
        volume([file("A", 0x06, 0x12, 0x300, te.length)]),
      ],
    });
    const entries = UEFICatalogWalk.walk(
      dump,
      image,
      bytes(
        new Map([
          [0x11c, te],
          [0x31c, te],
        ])
      )
    ).composition.entries;
    expect(entries.map((entry) => entry.path)).toEqual([
      ["Volume", "A", "TE image"],
      ["Volume", "A", "TE image"],
    ]);
    expect(entries.map((entry) => entry.occurrence)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });

  // A chip read is an `ec` dump whose one entry is E1's module: [0, extent) with the rewritten
  // byte cleared. The chip's own copy is the same module.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testAChipReadIsAnECDumpOfE1sModule
  it("reads a chip read as an ec dump of E1's module", () => {
    const slice = ecSlice();
    const firmware = ecFirmwareOf(slice);
    if (firmware === undefined) throw new Error("no EC firmware");
    const image = new UEFIImage({ size: slice.length, roots: [ecNode(0, slice.length)] });
    const result = UEFICatalogWalk.walk(dump, image, () => slice);
    expect(result.composition.profile).toBe("ec");
    const expected: CatalogEntry[] = [
      {
        module: SHA256Digest.fromHex(firmware.sha256) as SHA256Digest,
        name: ecModuleName(firmware),
        kind: "EC",
        offset: 0,
        extent: 0x200,
      },
    ];
    expect(result.composition.entries).toEqual(expected);
    const rewritten = slice.slice();
    rewritten[0x8d] = 0x00;
    expect(UEFICatalogWalk.walk(dump, image, () => rewritten).composition.entries).toEqual(
      result.composition.entries
    );
  });

  // Two chip reads of one EC version differing only in the EC's run-time area, past E1's extent:
  // one module.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testTwoReadsDifferingPastTheExtentAgree
  it("takes two reads differing past the extent as one module", () => {
    const image = new UEFIImage({ size: 0x30000, roots: [ecNode(0, 0x30000)] });
    const one = SHA256Digest.of(encodeUtf8("read one"));
    const two = SHA256Digest.of(encodeUtf8("read two"));
    expect(ecFirmwareOf(ecSlice(0x11))?.chipRead).toBe(true);
    const first = UEFICatalogWalk.walk(one, image, () => ecSlice(0x11)).composition;
    const second = UEFICatalogWalk.walk(two, image, () => ecSlice(0x22)).composition;
    expect(first.entries[0]?.extent).toBe(0x200);
    expect(first.entries).toEqual(second.entries);
  });

  // An EC image in a BIOS flash is not the BIOS's: it is not in the BIOS's composition, and the
  // chip's image alone, walked, is an `ec` dump of that module (C5).
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testAnECImageInABIOSIsNotInItsComposition
  it("leaves an EC image in a BIOS out of its composition", () => {
    const slice = ecSlice();
    const flash = new Uint8Array(0x8000).fill(0xff);
    flash.set(te, 0x1c);
    flash.set(slice, 0x4000);
    const image = new UEFIImage({
      size: 0x8000,
      roots: [file("CpuPei", 0x06, 0x12, 0, te.length), ecNode(0x4000, 0x4000)],
    });
    const result = UEFICatalogWalk.walk(dump, image, (node) =>
      flash.slice(node.body.start, node.body.end)
    );
    expect(result.composition.profile).toBe("uefi");
    expect(result.composition.entries.map((entry) => entry.kind)).toEqual(["PEIM"]);
    expect(result.finds.entries.map((entry) => entry.kind)).toEqual(["PEIM", "EC"]);
    const cut = flash.slice(0x4000, 0x8000);
    const walked = UEFICatalogWalk.walk(
      SHA256Digest.of(cut),
      new UEFIImage({ size: 0x4000, roots: [ecNode(0, 0x4000)] }),
      () => cut
    );
    expect(walked.composition.profile).toBe("ec");
    expect(walked.composition.entries[0]?.module.hex).toBe(ecFirmwareOf(slice)?.sha256);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICatalogWalkTests.swift#UEFICatalogWalkTests.testADumpWithNoImageIsOther
  it("reads a dump with no image as other", () => {
    const image = new UEFIImage({
      size: 0x1000,
      roots: [
        makeNode({
          kind: "padding",
          name: "Padding",
          header: { start: 0, end: 0 },
          body: { start: 0, end: 0x1000 },
        }),
      ],
    });
    const result = UEFICatalogWalk.walk(dump, image, () => new Uint8Array(0x1000));
    expect(result.composition.profile).toBe("other");
    expect(result.composition.entries).toEqual([]);
  });

  // What goes to the server as `catalog/composition`: `JSONEncoder`'s members, an entry's absent
  // ones left out.
  // @web-only the body upstream's `JSONEncoder` writes, which its tests read back as a value
  it("writes a composition as JSONEncoder does", () => {
    const composition = CatalogComposition.make(dump, "uefi", 1, [
      {
        module: SHA256Digest.of(te),
        name: "Cpu/Pei",
        kind: "PEIM",
        path: ["Volume", "Cpu/Pei", "TE image"],
        occurrence: [0, 0, 0],
        guid: guidText(guid),
      },
      { module: SHA256Digest.of(pe), name: undefined, kind: "EC", offset: 16, extent: 512 },
    ]);
    expect(decodeUtf8(CatalogComposition.encoded(composition))).toBe(
      `{"schema":1,"dump":"${dump.hex}","profile":"uefi","walk":1,"entries":[` +
        `{"module":"${SHA256Digest.of(te).hex}","name":"Cpu\\/Pei","kind":"PEIM","path":["Volume","Cpu\\/Pei","TE image"],"occurrence":[0,0,0],"guid":"${guidText(guid)}"},` +
        `{"module":"${SHA256Digest.of(pe).hex}","kind":"EC","offset":16,"extent":512}]}`
    );
  });
});
