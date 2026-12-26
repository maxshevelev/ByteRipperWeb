import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import { type DescriptorInfo, readDescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import { descriptorBiosAccess, descriptorMasters } from "@/tools/descriptorAccessTables";

/** @upstream Packages/DescriptorTables/Tests/DescriptorTablesTests/DescriptorAccessTablesTests.swift#DescriptorAccessTablesTests */
describe("the access rights' tables", () => {
  /** A descriptor of CSME 12 with its master words at 0x80, each `word`. */
  const descriptor = (word: number): DescriptorInfo => {
    const bytes = new Uint8Array(0x1000).fill(0xff);
    const view = new DataView(bytes.buffer);
    view.setUint32(0x10, 0x0ff0_a55a, true);
    view.setUint32(0x14, 0x0004_0003, true);
    view.setUint32(0x18, 0x5810_0008, true);
    view.setUint32(0x1c, 0x0034_0030, true);
    for (let i = 0; i < 5; i++) view.setUint32(0x80 + 4 * i, word, true);
    const read = readDescriptorInfo(0, new ImageReader(sourceOver(bytes)));
    if (read === undefined) throw new Error("no descriptor");
    return read;
  };

  // @upstream Packages/DescriptorTables/Tests/DescriptorTablesTests/DescriptorAccessTablesTests.swift#DescriptorAccessTablesTests.testOpenRightsReadAsOpenForEveryRegion
  it("reads open rights as open for every region", () => {
    const open = descriptor(0xffff_ffff);
    const access = descriptorBiosAccess(open);
    expect(access?.rows.length).toBeGreaterThan(0);
    expect(access?.rows.every((row) => row[1]?.tone === "yes" && row[2]?.tone === "yes")).toBe(
      true
    );
    const masters = descriptorMasters(open);
    expect(masters?.rows.map((row) => row[0]?.text)).toEqual(["BIOS", "ME", "GbE", "EC"]);
    expect(masters?.rows.every((row) => row[1]?.text === "0xFFF" && row[2]?.text === "0xFFF")).toBe(
      true
    );
  });

  // @upstream Packages/DescriptorTables/Tests/DescriptorTablesTests/DescriptorAccessTablesTests.swift#DescriptorAccessTablesTests.testAMaskKeepsItsWidth
  it("keeps a mask's width", () => {
    const masters = descriptorMasters(descriptor(0x00a0_0f00));
    expect(masters?.rows[0]?.map((one) => one.text)).toEqual(["BIOS", "0x00F", "0x00A"]);
  });
});
