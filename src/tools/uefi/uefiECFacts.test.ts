import { describe, expect, it } from "vitest";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import { type ECFirmware, ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { eneImage, syntheticECImage } from "@/firmware/testing/ecImages";
import { isECImageNode, uefiECFacts } from "@/tools/uefi/uefiECFacts";
import { uefiTreeMarks } from "@/tools/uefi/uefiTreeMarks";
import type { WireNode } from "@/workers/protocol";

/**
 * The (i) on an EC image's row and what it says — upstream's test of it in
 * `UEFICodeScanTests`, without the code badge an analysis adds there.
 */

/**
 * An ITE NDS32 slice: a reset vector, the signature block, the version, code to 0x200,
 * and the rest erased.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.ecSlice
 */
function ecSlice(): Uint8Array {
  const data = new Uint8Array(0x4000).fill(0xff);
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

/** A node as the wire carries it, with `children` under it. */
function wire(kind: string, children: WireNode[] = []): WireNode {
  return {
    id: [0],
    kind,
    name: "EC firmware (ITE8380-EC-V9.99)",
    header: [0, 0],
    body: [0, 0x4000],
    tail: [0x4000, 0x4000],
    isFixed: true,
    space: [],
    isErased: false,
    isExpandable: false,
    childDepth: 0,
    typeText: "",
    subtypeText: "",
    children,
  };
}

/**
 * The node the parser cut into an EC image's parts.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.ecNode
 */
const ecNode = (): WireNode => wire("padding", [wire("ecImagePart")]);

const firmwareOf = (data: Uint8Array): ECFirmware => {
  const firmware = ecFirmwareOf(data);
  if (firmware === undefined) throw new Error("not an EC image");
  return firmware;
};

describe("an EC image's (i)", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnECImageRowWearsItsInfoAndFacts
  // @upstream-differs no code badge: the web has no code analyses
  it("is worn by an EC image's row, and says what the image is", () => {
    expect(uefiTreeMarks({ node: ecNode(), diagnostics: [] }).moduleInfo).toBe(true);

    const rows = uefiECFacts(firmwareOf(ecSlice()), "en");
    expect(rows.map((row) => row.label)).toEqual([
      "Family",
      "ITE signature",
      "Image end",
      "Module SHA-256",
      "Dump SHA-256",
      "BIOS update writes",
      "Byte rewritten by the EC",
    ]);
    expect(rows[1]?.value).toBe("ITE8380-EC-V9.99");
    expect(rows[2]?.value).toContain("last written byte");
    expect(rows[6]?.value).toContain("0xAF in the dump, 0x00 in the identity");
  });

  // @web-only upstream has no test of these rows
  it("says an ENE image's name, chip series and build date in place of a signature", () => {
    const rows = uefiECFacts(firmwareOf(eneImage()), "en");
    expect(rows.slice(0, 5).map((row) => [row.label, row.value])).toEqual([
      ["Family", "ENE (8051)"],
      ["Name", "ABC12"],
      ["Chip series", "904x"],
      ["Build date", "2018-02-09"],
      ["Image end", "0x26AD0 (last written byte)"],
    ]);
    expect(rows.some((row) => row.label === "ITE signature")).toBe(false);
  });

  it("is worn by no other row", () => {
    expect(isECImageNode(wire("padding"))).toBe(false);
    expect(uefiTreeMarks({ node: wire("padding"), diagnostics: [] }).moduleInfo).toBeUndefined();
    expect(isECImageNode(wire("ecImage", [wire("ecImagePart")]))).toBe(true);
  });

  it("says where the image ends, the bytes a BIOS update writes, and a chip read", () => {
    const bios = uefiECFacts(firmwareOf(syntheticECImage()), "en");
    const end = bios.find((row) => row.label === "Image end");
    expect(end?.value.startsWith("0x")).toBe(true);
    expect(bios.find((row) => row.label === "BIOS update writes")?.value).toBe("0x2C000");
    expect(bios.some((row) => row.label === "Source")).toBe(false);

    // A chip read: bytes the EC wrote at run time, past where its run-time area starts.
    const chip = syntheticECImage();
    chip.fill(0x22, 0x2b000, 0x2b010);
    const read = firmwareOf(chip);
    expect(read.chipRead).toBe(true);
    expect(uefiECFacts(read, "en").at(-1)).toEqual({
      label: "Source",
      value: "Read of the EC chip",
    });
  });

  it("speaks the language it is asked for", () => {
    installCatalogue({
      language: "ru",
      entries: {
        Family: "Семейство",
        "%1$@: %2$@ in the dump, %3$@ in the identity":
          "%1$@: в дампе %2$@, для идентификации %3$@",
      },
    });
    try {
      const rows = uefiECFacts(firmwareOf(ecSlice()), "ru");
      expect(rows[0]?.label).toBe("Семейство");
      expect(rows[6]?.value).toBe("0x8D: в дампе 0xAF, для идентификации 0x00");
    } finally {
      forgetCatalogues();
    }
  });
});
