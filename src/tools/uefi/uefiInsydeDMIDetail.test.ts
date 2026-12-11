import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import { parseUefiImage } from "@/firmware/uefi/uefiImage";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import type { NodeDetail } from "@/tools/toolDetail";
import { uefiHelpTerm } from "@/tools/uefi/uefiHelpTerms";
import {
  insydeDMIRecordRowText,
  insydeDMIRowText,
  insydeRecordIsReplaced,
} from "@/tools/uefi/uefiInsydeDMIDetail";
import { buildNodeDetail } from "@/tools/uefi/uefiNodeDetail";
import { typeText } from "@/tools/uefi/uefiTreeDisplay";

/**
 * Insyde's `$DMI` store's row and details: the row says the product and the system serial, the
 * detail lists the values and the records, a record says what its header holds, and `?` opens
 * the entry. The format is `insydeDmiStore.ts`'s and tested there.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests
 */

const SERIAL = "TESTSERIAL0001";

/** @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.record */
function record(type: number, field: number, flag: number, value: string): number[] {
  const length = 5 + value.length;
  return [type, field, flag, length, 0, ...Array.from(value, (one) => one.charCodeAt(0))];
}

/** Padding, at `0x4000` a store of `records`, FF to its 4 KiB, padding. */
function image(records: readonly number[]): Uint8Array {
  const store = new Uint8Array(0x1000).fill(0xff);
  store.set([0x24, 0x44, 0x4d, 0x49, ...records], 0);
  const bytes = new Uint8Array(0x8000);
  bytes.set(store, 0x4000);
  return bytes;
}

const RECORDS = [
  ...record(1, 0x05, 0x00, "TEST-PRODUCT"),
  ...record(1, 0x05, 0xff, "TEST-PRODUCT"),
  ...record(1, 0x07, 0x00, SERIAL),
  ...record(1, 0x07, 0xff, SERIAL),
  ...record(0x80, 0x04, 0xff, "VENDOR"),
];

function parsed(bytes: Uint8Array = image(RECORDS)) {
  const source = sourceOver(bytes);
  const parsedImage = parseUefiImage(source);
  const reader = new ImageReader(source);
  const node = parsedImage.allNodes.find((one) => one.kind === "insydeDMIStore") as UEFINode;
  const detailOf = (one: UEFINode) => buildNodeDetail(one, parsedImage, reader);
  return { reader, node, detailOf };
}

/** A field of the detail, or a row of its Entries table, where the store's values are. */
const value = (detail: NodeDetail, label: string) => {
  const one = detail.fields.find((field) => field.label === label);
  if (one !== undefined) return one.value;
  const entries = detail.tables.find((table) => table.title === "Entries");
  return entries?.rows.find((row) => row[0]?.text === label)?.[1]?.text;
};

describe("Insyde's $DMI store in the detail", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testTheStoreSaysWhatItWrites
  it("says what it writes, and lists the records", () => {
    const { node, detailOf } = parsed();
    const detail = detailOf(node);
    expect(value(detail, "Kind")).toBe("Insyde DMI");
    expect(value(detail, "Records")).toBe("5, in force 3");
    expect(
      detail.fields.find((field) => field.label === "Note"),
      "every field has one record in force"
    ).toBeUndefined();
    expect(value(detail, "Product name")).toBe("TEST-PRODUCT");
    expect(value(detail, "System serial number")).toBe(SERIAL);
    expect(value(detail, "Type 128, offset 0x04"), "a field the list does not name").toBe("VENDOR");
    const entries = detail.tables.find((table) => table.title === "Entries");
    expect(
      entries?.rowTargets?.every((target) => target !== undefined),
      "each value is a way to its row"
    ).toBe(true);
    const records = detail.tables.find((table) => table.title === "Records");
    expect(records?.rows.map((row) => row.map((one) => one.text))).toEqual([
      ["0x4004", "1", "0x05", "Replaced", "Product name", "TEST-PRODUCT"],
      ["0x4015", "1", "0x05", "In force", "Product name", "TEST-PRODUCT"],
      ["0x4026", "1", "0x07", "Replaced", "System serial number", SERIAL],
      ["0x4039", "1", "0x07", "In force", "System serial number", SERIAL],
      ["0x404C", "128", "0x04", "In force", "Unknown", "VENDOR"],
    ]);
    expect(records?.rows.map((row) => row[3]?.tone)).toEqual([
      "plain",
      "yes",
      "plain",
      "yes",
      "yes",
    ]);
    expect(records?.rowTargets).toEqual(
      node.children
        .filter((child) => child.kind === "insydeDMIRecord")
        .map((child) => ({ kind: "node", path: child.id }))
    );
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testAnEmptyStoreSaysSo
  it("says so of an empty store", () => {
    const { node, detailOf } = parsed(image([]));
    const detail = detailOf(node);
    expect(value(detail, "Records")).toBe(
      "None. The firmware keeps the values of its own SMBIOS tables."
    );
    expect(detail.tables.find((table) => table.title === "Records")).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testARecordSaysWhatItsHeaderHolds
  it("says what a record's header holds", () => {
    const { node, detailOf } = parsed();
    const one = node.children.find((child) => child.kind === "insydeDMIRecord") as UEFINode;
    const detail = detailOf(one);
    expect(value(detail, "SMBIOS type")).toBe("1");
    expect(value(detail, "Offset in structure")).toBe("0x05");
    expect(value(detail, "Field")).toBe("Product name");
    expect(value(detail, "Flag")).toBe("0x00");
    expect(value(detail, "State")).toBe("Replaced");
    expect(value(detail, "Length")).toBe("0x11");
    expect(value(detail, "Value")).toBe("TEST-PRODUCT");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testTheRowsSayWhatTheyHold
  it("has rows that say what they hold, padding to UEFITool, with their help entry", () => {
    const { node, reader } = parsed();
    expect(insydeDMIRowText(node, reader)).toBe(`Insyde DMI · TEST-PRODUCT · ${SERIAL}`);
    const serial = node.children[2] as UEFINode;
    expect(insydeDMIRecordRowText(serial, reader)).toBe(`System serial number = ${SERIAL}`);
    expect(serial.children, "the value is on the record's own row").toEqual([]);
    expect(
      insydeDMIRecordRowText(node.children[node.children.length - 1] as UEFINode, reader),
      "a field the list does not name"
    ).toBe("Type 128, offset 0x04 = VENDOR");
    expect(typeText(node), "padding to UEFITool").toBe("Padding");
    expect(uefiHelpTerm(node)).toBe("insyde-dmi");
    expect(uefiHelpTerm(serial)).toBe("insyde-dmi");
    const empty = parsed(image([]));
    expect(insydeDMIRowText(empty.node, empty.reader)).toBe("Insyde DMI · empty");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testAReplacedRecordIsGrey
  it("draws a record a later one replaced grey, and not the one in force", () => {
    const { node, reader } = parsed();
    expect(node.children.map((child) => insydeRecordIsReplaced(child, reader))).toEqual([
      true,
      false,
      true,
      false,
      false,
    ]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIInsydeDMIDetailTests.swift#UEFIInsydeDMIDetailTests.testAFieldWithoutARecordInForceIsNoted
  it("notes a field with no record marked in force, read from its last record", () => {
    const { node, detailOf } = parsed(
      image([...record(1, 0x07, 0x00, "OLD"), ...record(1, 0x07, 0x00, "NEW")])
    );
    const detail = detailOf(node);
    expect(value(detail, "System serial number")).toBe("NEW");
    expect(detail.fields.find((field) => field.label === "Note")?.value).toBe(
      "No single record is marked in force for: System serial number. The value shown is the last record's."
    );
  });
});
