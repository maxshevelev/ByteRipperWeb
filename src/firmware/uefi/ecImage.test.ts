import { describe, expect, it } from "vitest";
import { encodeUtf8 } from "@/core/text/utf";
import { sourceOver } from "@/firmware/byteSource";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import { ImageReader } from "@/firmware/imageReader";
import { namedImage, shortENEImage } from "@/firmware/testing/ecImages";
import { intelImage, volume, volumeTopFile } from "@/firmware/testing/testImage";
import { iteImage } from "@/firmware/testing/testInsyde";
import {
  allECImages,
  EC_COPY_SUBTYPE,
  EC_REFUSAL_LIMIT,
  ecImagePartKind,
  isECFirmwarePadding,
} from "@/firmware/uefi/ecFirmware";
import { itemSubtype, itemType } from "@/firmware/uefi/itemClassification";
import { parseUefiImage } from "@/firmware/uefi/uefiImage";
import { nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";
import { ItemType, Sub } from "@/firmware/uefi/uefiTypes";

/**
 * Ported from `ECImageTests.swift`: a block of EC firmware holding more than one
 * image — a row per image, padding between them, and a copy told by its bytes
 * (`UEFI_IMAGE_FORMAT.md` §9).
 */

/** An image with the `PHCM` header and `length` bytes of something that is not the erase byte. */
const phcm = (length: number, fill = 0x5a): Uint8Array => {
  const bytes = new Uint8Array(length).fill(fill);
  bytes.set(encodeUtf8("PHCM"), 0);
  return bytes;
};

/** `parts` placed at their offsets in an erased block `size` long. */
function block(size: number, parts: readonly (readonly [number, Uint8Array])[]): Uint8Array {
  const bytes = new Uint8Array(size).fill(0xff);
  for (const [at, part] of parts) bytes.set(part, at);
  return bytes;
}

/** An image with a descriptor whose EC region is `ec`, and nothing else. */
function ecRegion(ec: Uint8Array): { region: UEFINode; whole: Uint8Array } {
  const start = 0x1000;
  const whole = intelImage({
    size: start + ec.length,
    regions: [{ type: "ec", start, end: start + ec.length }],
    contents: new Map([["ec", ec]]),
  });
  const region = (parseUefiImage(sourceOver(whole)).roots[0] as UEFINode).children.find(
    (node) => node.kind === "region"
  ) as UEFINode;
  return { region, whole };
}

/**
 * An ITE image with a reset vector (`ECFirmware` reads it), `code` bytes of code after the
 * version, and the rest erased.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.iteNDS32
 */
function iteNDS32(code: number, size: number): Uint8Array {
  const bytes = new Uint8Array(size).fill(0xff);
  bytes.set([0x48, 0x00, 0x00, 0x00], 0);
  bytes.set(
    [
      0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0xaf, 0x55,
      0x55,
    ],
    0x80
  );
  bytes.set(encodeUtf8("ITE8380-EC-V9.99"), 0x90);
  bytes.fill(0x11, 0xa0, 0xa0 + code);
  return bytes;
}

const ranges = (nodes: readonly UEFINode[]) => nodes.map((node) => nodeRange(node));
const r = (start: number, end: number) => ({ start, end });

describe("EC images in a block", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testEveryImageFoundIsARowAndWhatLiesBetweenIsPadding
  it("gives every image found a row and leaves what lies between as padding", () => {
    const { region } = ecRegion(
      block(0x8000, [
        [0x0000, iteImage({ identification: "ITE5507-SB-V0.67", length: 0x1800 })],
        [0x3000, iteImage({ identification: "ITE8380-EC-V1.43", length: 0x2100 })],
      ])
    );
    // Each row names its chip; the block names none of them.
    expect(region.name).toBe("EC region");
    expect(region.children.map((node) => node.kind)).toEqual([
      "ecImage",
      "padding",
      "ecImage",
      "padding",
    ]);
    // An image runs to its last written byte, rounded up to 4 KiB.
    expect(ranges(region.children)).toEqual([
      r(0x1000, 0x3000),
      r(0x3000, 0x4000),
      r(0x4000, 0x7000),
      r(0x7000, 0x9000),
    ]);
    expect(
      region.children.filter((node) => node.kind === "ecImage").map((node) => node.name)
    ).toEqual(["ITE5507-SB-V0.67", "ITE8380-EC-V1.43"]);
    expect(region.children.every((node) => node.kind !== "ecImage" || node.isFixed)).toBe(true);
  });

  // An ENE image is found at a 4 KiB boundary of a block and ends no later than its last
  // page: what stands after it is another row.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnENEImageIsARowOfItsOwn
  it("gives an ENE image a row of its own", () => {
    const other = new Uint8Array(0x100).fill(0x01);
    for (const start of [0, 0x4000]) {
      const { region } = ecRegion(
        block(0x20000, [
          [start, shortENEImage()],
          [start + 0x14000, other],
        ])
      );
      const rows = region.children.filter((node) => node.kind === "ecImage");
      const row = rows[0] as UEFINode;
      expect(row.name).toBe("ENE ABC12");
      expect(nodeRange(row).start).toBe(0x1000 + start);
      expect(nodeRange(row).end).toBeLessThanOrEqual(0x1000 + start + 0x14000);
      expect(rows).toHaveLength(1);
      expect(region.children.at(-1)?.isErased, "the other bytes stay a row with data").toBe(false);
    }
    const named = (bytes: Uint8Array) =>
      ecRegion(block(0x20000, [[0, bytes]])).region.children.some((node) =>
        node.name?.startsWith("ENE")
      );
    // Longer than the family's limit, by its records: no image, and no row over bytes nobody read.
    const long = shortENEImage();
    long.set(
      [
        0x75, 0xf0, 0x80, 0xa4, 0xff, 0xe4, 0x2f, 0xff, 0xe5, 0xf0, 0x34, 0x00, 0xfe, 0xe4, 0x34,
        0x04, 0xfd,
      ],
      0x6000
    );
    expect(named(long)).toBe(false);
    // One byte short of the four signs is no image.
    const spoilt = shortENEImage();
    spoilt[0x0f85] = 0x19;
    expect(named(spoilt)).toBe(false);
  });

  // A file made of places that look like an ENE image and are none costs a bounded number of
  // whole reads: after `EC_REFUSAL_LIMIT` no more are tried.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testLookAlikesAreTriedABoundedNumberOfTimes
  it("tries look-alikes a bounded number of times", () => {
    // At each 4 KiB: the reset, the record and the vectors, and no stub.
    const page = new Uint8Array(0x1000).fill(0x5a);
    page[0] = 0x02;
    page.set([0, 0, 0x06, 0x20, 0x18, 0x02, 0x09], 0x0f82);
    for (let number = 0; number < 32; number++) page[3 + 8 * number] = 0x02;
    const found = (pages: number): boolean => {
      // Apart, or a look-alike would find the image's stub in its own 64 KB.
      const image = shortENEImage();
      const bytes = new Uint8Array(pages * 0x1000 + 0x20000 + image.length).fill(0x5a);
      for (let at = 0; at < pages; at++) bytes.set(page, at * 0x1000);
      bytes.set(image, bytes.length - image.length);
      return ecRegion(bytes).region.children.some((node) => node.name === "ENE ABC12");
    };
    // The last eight have no page of vectors behind them, and are not read whole.
    expect(found(EC_REFUSAL_LIMIT + 7)).toBe(true);
    expect(found(EC_REFUSAL_LIMIT + 8)).toBe(false);
  });

  // A copy is as long as what it copies: what follows it — a log — stays padding
  // with data in it.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testACopyIsAsLongAsItsOriginal
  it("makes a copy as long as its original", () => {
    const image = phcm(0x1f00);
    const log = new Uint8Array(0x100).fill(0x01);
    const ec = block(0x8000, [
      [0x0000, image],
      [0x2000, image],
      [0x6000, log],
    ]);
    const { region, whole } = ecRegion(ec);
    const rows = region.children;

    expect(region.name).toBe("EC region");
    expect(rows.map((node) => node.kind)).toEqual(["ecImage", "ecImage", "padding"]);
    expect(ranges(rows)).toEqual([r(0x1000, 0x3000), r(0x3000, 0x5000), r(0x5000, 0x9000)]);
    expect(rows[0]?.name).toBe("PHCM image");
    expect(rows[0]?.subtype).toBeUndefined();
    expect(rows[1]?.subtype).toBe(EC_COPY_SUBTYPE);
    expect(rows[2]?.isErased).toBe(false);

    const found = allECImages(region.body, new ImageReader(sourceOver(whole)));
    expect(found.map((one) => one.written)).toEqual([0x1f00, 0x1f00]);
    expect(found.map((one) => one.copyOf)).toEqual([undefined, 0x1000]);
  });

  // Bytes that only resemble an earlier image are not a copy of it.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnImageThatDiffersIsNoCopy
  it("takes an image that differs for no copy", () => {
    const { region } = ecRegion(
      block(0x4000, [
        [0x0000, phcm(0x800)],
        [0x2000, phcm(0x800, 0x5b)],
      ])
    );
    expect(
      region.children.filter((node) => node.kind === "ecImage").map((node) => node.subtype)
    ).toEqual([undefined, undefined]);
  });

  // Padding holding two images is "EC firmware", and its rows say which.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testPaddingWithSeveralImagesNamesNoneOfThem
  it("names none of the images of padding that holds several", () => {
    const bytes = new Uint8Array(0x10000).fill(0xff);
    bytes.set(iteImage({ identification: "ITE5507-SB-V0.67" }), 0);
    bytes.set(iteImage({ identification: "ITE8380-EC-V0.00" }), 0x2000);
    bytes.set(volume({ length: 0x1000, lastFile: volumeTopFile() }), 0xf000);
    const padding = (parseUefiImage(sourceOver(bytes)).roots[0] as UEFINode)
      .children[0] as UEFINode;
    expect(padding.name).toBe("EC firmware");
    expect(isECFirmwarePadding(padding)).toBe(true);
    expect(
      padding.children.filter((node) => node.kind === "ecImage").map((node) => node.name)
    ).toEqual(["ITE5507-SB-V0.67", "ITE8380-EC-V0.00"]);
  });

  // An AMD board keeps the PSP's directories after its EC image in the same padding, as
  // the G733PYV, GA403UU and GV302XV do: the image ends before the first, and what
  // follows stays padding for the microcode scan to read.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnImageEndsBeforeAnAMDDirectory
  it("ends an image before an AMD directory", () => {
    const bytes = new Uint8Array(0x10000).fill(0xff);
    bytes.set([0xaa, 0x55, 0xaa, 0x55], 0);
    bytes.set(iteImage({ identification: "ITE EC-V14.6", length: 0x1000 }), 0x1000);
    bytes.set(encodeUtf8("$PSP"), 0x5000);
    bytes.fill(0x11, 0x5004, 0x5010);
    bytes.fill(0x22, 0x9000, 0x9100);
    bytes.set(volume({ length: 0x1000, lastFile: volumeTopFile() }), 0xf000);
    const padding = parseUefiImage(sourceOver(bytes)).roots[0]?.children[0] as UEFINode;

    expect(padding.name).toBe("Padding");
    expect(padding.children.map((node) => node.name)).toEqual([
      "Padding",
      "EC firmware (ITE EC-V14.6)",
      "Padding",
    ]);
    expect(ranges(padding.children)).toEqual([r(0, 0x1000), r(0x1000, 0x2000), r(0x2000, 0xf000)]);
  });

  // One image at the block's start is the common case: the block is named by it,
  // keeps its length as a row would, and gets no rows.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testASingleImageAtTheStartAddsNoRows
  it("adds no rows for a single image at the start", () => {
    const { region } = ecRegion(block(0x4000, [[0x0000, phcm(0x1800)]]));
    expect(region.name).toBe("EC region (PHCM image)");
    expect(region.namedImageLength).toBe(0x2000);
    expect(region.children).toEqual([]);
  });

  // Blocks that name no single image carry no length for one.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testOnlyABlockNamedAfterOneImageKeepsItsLength
  it("keeps a length only for a block named after one image", () => {
    const { region: several } = ecRegion(
      block(0x4000, [
        [0x0000, phcm(0x800)],
        [0x2000, phcm(0x800)],
      ])
    );
    expect(several.namedImageLength).toBeUndefined();
    expect(several.children.every((node) => node.namedImageLength === undefined)).toBe(true);
  });

  // One image further in gets a row, so the bytes before it are seen.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testASingleImageFurtherInIsARow
  it("gives a single image further in a row", () => {
    const { region } = ecRegion(
      block(0x4000, [
        [0x0000, Uint8Array.of(0x12, 0x34)],
        [0x1000, phcm(0x800)],
      ])
    );
    expect(region.children.map((node) => node.kind)).toEqual(["padding", "ecImage", "padding"]);
    expect(region.children[0]?.isErased).toBe(false);
  });

  // An EC region with no image it knows stays as it was.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnEmptyECRegionStaysAsItWas
  it("leaves an empty EC region as it was", () => {
    const { region } = ecRegion(new Uint8Array(0x2000).fill(0xff));
    expect(region.name).toBe("EC region");
    expect(region.children).toEqual([]);
  });

  // An image classifies as UEFITool's padding.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnImageClassifiesAsPadding
  it("classifies an image as padding", () => {
    const { region } = ecRegion(block(0x4000, [[0x1000, phcm(0x800)]]));
    const image = region.children.find((node) => node.kind === "ecImage") as UEFINode;
    expect(itemType(image)).toBe(ItemType.padding);
    expect(itemSubtype(image)).toBe(Sub.dataPadding);
  });

  // An image `ECFirmware` reads is cut into its parts under the row that names it; an
  // image it does not (a `PHCM` one) has none.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testAnNDS32ImageShowsItsParts
  it("cuts an NDS32 image into its parts", () => {
    const { region } = ecRegion(iteNDS32(0x160, 0x4000));
    expect(region.name).toBe("EC region (ITE8380-EC-V9.99)");
    expect(region.children.map((node) => ecImagePartKind(node))).toEqual([
      ECPartKind.vectors,
      ECPartKind.signature,
      ECPartKind.code,
      ECPartKind.free,
    ]);
    expect(region.children.map((node) => node.name)).toEqual([
      "Vector table",
      "Signature and version",
      "Code and constants",
      "Free space",
    ]);
    expect(ranges(region.children).map((range) => range.end - range.start)).toEqual([
      0x80,
      0x20,
      0x160,
      0x4000 - 0x200,
    ]);
    expect(region.children[0] === undefined ? undefined : nodeRange(region.children[0]).start).toBe(
      region.body.start
    );
    expect(
      region.children.every((node) => node.isFixed && itemType(node) === ItemType.padding)
    ).toBe(true);
    expect(region.children.at(-1)?.isErased).toBe(true);

    const { region: several } = ecRegion(
      block(0x8000, [
        [0x0000, iteNDS32(0x100, 0x1000)],
        [0x4000, phcm(0x800)],
      ])
    );
    const rows = several.children.filter((node) => node.kind === "ecImage");
    expect(rows.map((node) => node.children.length)).toEqual([4, 0]);
    const first = rows[0];
    const last = first?.children.at(-1);
    expect(last === undefined ? undefined : nodeRange(last).end).toBe(first?.body.end);
  });
});

/** The BIOS copy of `ITE8380-EC-V0.00` (0x30000 bytes) `GHIDRA_EC_MODULE` names; a run without it skips. */
const realModule = namedImage("GHIDRA_EC_MODULE");

describe.skipIf(realModule === undefined)("a real EC image in an EC region", () => {
  // Its `.data` initializer is a part of its own.
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.testARealImageShowsItsDataInitializer
  it("shows its data initializer", () => {
    const { region } = ecRegion(realModule as Uint8Array);
    const start = region.body.start;
    expect(region.children.map((node) => ecImagePartKind(node))).toEqual([
      ECPartKind.vectors,
      ECPartKind.signature,
      ECPartKind.code,
      ECPartKind.dataInitializer,
      ECPartKind.free,
    ]);
    expect(region.children[3] === undefined ? undefined : nodeRange(region.children[3])).toEqual(
      r(start + 0x24974, start + 0x2497c)
    );
    expect(region.children[4] === undefined ? undefined : nodeRange(region.children[4]).end).toBe(
      start + 0x30000
    );
  });
});
