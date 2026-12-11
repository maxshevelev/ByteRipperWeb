import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import { volume, volumeTopFile } from "@/firmware/testing/testImage";
import { dmiFieldText } from "@/firmware/uefi/dmiField";
import { allDMIStores } from "@/firmware/uefi/dmiStore";
import {
  insydeFields,
  insydeFieldsWithoutOneCurrent,
  insydeText,
  readInsydeDMIArea,
} from "@/firmware/uefi/insydeDmiStore";
import { itemType } from "@/firmware/uefi/itemClassification";
import { parseUefiImage, type UEFIImage } from "@/firmware/uefi/uefiImage";
import { flattened, nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";
import { ItemType } from "@/firmware/uefi/uefiTypes";

/**
 * InsydeH2O's `$DMI` store (`insydeDmiStore.ts`): the signature, records of {type, field offset,
 * flag, u16 length} back to back, then FF. The format is read off Huawei, Acer and Schenker
 * boards, so the tests carry a synthetic store of the same shape — a log in which every field has
 * one record in force (FF) and the records it replaced read 00, a value written again later with
 * another text — and no real serial.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests
 */

const SIZE = 0x10000;
const UUID = [
  0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
];
const ascii = (text: string): number[] => Array.from(text, (one) => one.charCodeAt(0));

/** @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.record */
function record(type: number, field: number, flag: number, value: readonly number[]): number[] {
  const length = 5 + value.length;
  return [type, field, flag, length & 0xff, length >> 8, ...value];
}

/** @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.text */
const text = (type: number, field: number, value: string): number[] => [
  ...record(type, field, 0x00, ascii(value)),
  ...record(type, field, 0xff, ascii(value)),
];

/**
 * The records: the product, the system serial, the UUID, the board serial, an OEM string, then
 * the product written again with another text — both of its first two records replaced.
 */
const RECORDS: number[] = [
  ...record(1, 0x05, 0x00, ascii("TEST-PRODUCT")),
  ...record(1, 0x05, 0x00, ascii("TEST-PRODUCT")),
  ...text(1, 0x07, "TESTSERIAL0001"),
  ...record(1, 0x08, 0x00, UUID),
  ...record(1, 0x08, 0xff, UUID),
  ...text(2, 0x07, "TESTBOARD0001"),
  ...text(11, 0x05, "$TEST001"),
  ...text(1, 0x05, "TEST-PRODUCT-2"),
];

/** The store: the signature and `records`, FF to 4 KiB. */
function store(records: readonly number[] = RECORDS): Uint8Array {
  const bytes = new Uint8Array(0x1000).fill(0xff);
  bytes.set([...ascii("$DMI"), ...records], 0);
  return bytes;
}

/**
 * A 64 KiB image with no descriptor: `stores` at their offsets, and a volume ending in the Volume
 * Top File flush against the image's end.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.put
 * @upstream-differs `Uint8Array.set` puts the bytes in place
 */
function image(
  stores: readonly { at: number; bytes: Uint8Array }[] = [{ at: 0x8000, bytes: store() }]
): Uint8Array {
  const bytes = new Uint8Array(SIZE).fill(0xff);
  for (const one of stores) bytes.set(one.bytes, one.at);
  bytes.set(volume({ length: 0x1000, lastFile: volumeTopFile() }), 0xf000);
  return bytes;
}

const parse = (bytes: Uint8Array) => parseUefiImage(sourceOver(bytes));
const readerOf = (bytes: Uint8Array) => new ImageReader(sourceOver(bytes));
const storesOf = (parsed: UEFIImage) =>
  parsed.allNodes.filter((node) => node.kind === "insydeDMIStore");

describe("Insyde's $DMI store", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testTheStoreIsReadOutOfPadding
  it("is read out of the padding, in place, a row per record", () => {
    const parsed = parse(image());
    const found = storesOf(parsed);
    expect(found).toHaveLength(1);
    const one = found[0] as UEFINode;
    expect(nodeRange(one)).toEqual({ start: 0x8000, end: 0x8004 + RECORDS.length });
    expect(one.name).toBe("Insyde DMI");
    expect(one.isFixed).toBe(true);
    expect(one.children).toHaveLength(12);
    expect(one.children.map((child) => child.subtype)).toEqual([
      1, 1, 1, 1, 1, 1, 2, 2, 11, 11, 1, 1,
    ]);
    expect(one.children.map((child) => child.name).slice(0, 10)).toEqual([
      "Product name",
      "Product name",
      "System serial number",
      "System serial number",
      "UUID",
      "UUID",
      "Board serial number",
      "Board serial number",
      "OEM string",
      "OEM string",
    ]);
    expect(one.children[0]?.header).toEqual({ start: 0x8004, end: 0x8009 });
    expect(one.children.every((child) => child.children.length === 0)).toBe(true);
    const outer = parsed.roots[0]?.children.find((child) => {
      const range = nodeRange(child);
      return range.start <= 0x8000 && 0x8000 < range.end;
    });
    expect(outer?.children.map((child) => child.kind)).toEqual([
      "padding",
      "insydeDMIStore",
      "padding",
    ]);
    expect(parsed.diagnostics).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testTheFieldsAreTheRecordsInForce
  it("has one value per field, from the record in force", () => {
    const bytes = image();
    const reader = readerOf(bytes);
    const area = readInsydeDMIArea(0x8000, 0xf000, reader);
    expect(area).toBeDefined();
    if (area === undefined) return;
    expect(area.records.map((one) => one.flag)).toEqual([
      0, 0, 0, 0xff, 0, 0xff, 0, 0xff, 0, 0xff, 0, 0xff,
    ]);
    expect(insydeFieldsWithoutOneCurrent(area)).toEqual([]);
    const fields = insydeFields(area);
    expect(
      fields.map((one) => dmiFieldText(reader.bytes(one.range) as Uint8Array, one.encoding))
    ).toEqual([
      "TEST-PRODUCT-2",
      "TESTSERIAL0001",
      "00112233-4455-6677-8899-AABBCCDDEEFF",
      "TESTBOARD0001",
      "$TEST001",
    ]);
    expect(fields.map((one) => one.name.textIn("en"))).toEqual([
      "Product name",
      "System serial number",
      "UUID",
      "Board serial number",
      "OEM string",
    ]);
    expect(insydeText(area, 1, 0x05, reader)).toBe("TEST-PRODUCT-2");
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testTheFlagDecidesNotThePlace
  it("takes the record marked in force, wherever it lies", () => {
    const readerWith = (records: number[]) =>
      readerOf(image([{ at: 0x8000, bytes: store(records) }]));
    const marked = [
      ...record(1, 0x07, 0xff, ascii("FIRST")),
      ...record(1, 0x07, 0x00, ascii("SECOND")),
    ];
    let area = readInsydeDMIArea(0x8000, 0xf000, readerWith(marked));
    expect(area && insydeText(area, 1, 0x07, readerWith(marked))).toBe("FIRST");
    const unmarked = [
      ...record(1, 0x07, 0x00, ascii("FIRST")),
      ...record(1, 0x07, 0x00, ascii("SECOND")),
    ];
    area = readInsydeDMIArea(0x8000, 0xf000, readerWith(unmarked));
    expect(area && insydeText(area, 1, 0x07, readerWith(unmarked))).toBe("SECOND");
    expect(area && insydeFieldsWithoutOneCurrent(area).map((one) => one.textIn("en"))).toEqual([
      "System serial number",
    ]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testAnEmptyStoreIsRead
  it("reads a store with no record as a row of its own", () => {
    const parsed = parse(image([{ at: 0x8000, bytes: store([]) }]));
    const one = storesOf(parsed)[0] as UEFINode;
    expect(nodeRange(one)).toEqual({ start: 0x8000, end: 0x8004 });
    expect(one.children).toEqual([]);
    expect(allDMIStores(parsed.roots), "alone, an empty store is where the button goes").toEqual([
      { kind: "insydeDMIStore", range: { start: 0x8000, end: 0x8004 } },
    ]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testAnEmptyStoreGivesWayToAFilledOne
  it("lets an empty store give way to a filled one", () => {
    const parsed = parse(
      image([
        { at: 0x4000, bytes: store([]) },
        { at: 0x8000, bytes: store() },
      ])
    );
    expect(storesOf(parsed)).toHaveLength(2);
    expect(allDMIStores(parsed.roots).map((one) => one.range.start)).toEqual([0x8000]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testTheStoreClassifiesAsPadding
  it("is padding to UEFITool", () => {
    const one = storesOf(parse(image()))[0] as UEFINode;
    for (const node of flattened(one)) expect(itemType(node), node.kind).toBe(ItemType.padding);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testABrokenStoreIsNotRead
  it("does not read the signature alone as a store", () => {
    const parseWith = (mutate: (bytes: Uint8Array) => void) => {
      const bytes = store();
      mutate(bytes);
      return parse(image([{ at: 0x8000, bytes }]));
    };
    let parsed = parseWith((bytes) => {
      bytes[0x4 + 3] = 0x02;
    });
    expect(storesOf(parsed), "a length below 5").toEqual([]);
    parsed = parseWith((bytes) => {
      bytes[0x4 + 3] = 0xff;
      bytes[0x4 + 4] = 0x0f;
    });
    expect(storesOf(parsed), "a length that overruns the store").toEqual([]);
    parsed = parseWith((bytes) => {
      bytes[0x800] = 0x00;
    });
    expect(storesOf(parsed), "something after the records").toEqual([]);
    parsed = parseWith((bytes) => {
      bytes[0] = 0x25;
    });
    expect(storesOf(parsed), "no signature").toEqual([]);
    expect(parsed.diagnostics).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/InsydeDMIStoreTests.swift#InsydeDMIStoreTests.testAnUnalignedStartIsNotRead
  it("does not read a start off a 4 KiB boundary", () => {
    expect(storesOf(parse(image([{ at: 0x8800, bytes: store() }])))).toEqual([]);
  });
});
