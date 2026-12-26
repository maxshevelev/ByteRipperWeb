import { describe, expect, it } from "vitest";
import { encodeUtf8 } from "@/core/text/utf";
import {
  bankAddress,
  bankCount,
  bankOffset,
  ecChipFamilyOf,
  familyVersion,
  ITE_8051,
  ITE_NDS32,
  signatureForm,
} from "@/firmware/ecImage/ecChipFamily";
import {
  ecFirmwareFailureText,
  ecFirmwareOf,
  ecModuleName,
  isECImage,
  readECFirmware,
} from "@/firmware/ecImage/ecFirmware";
import { ECPartKind, ecFirmwareParts } from "@/firmware/ecImage/ecParts";
import { decodeNDS32, NDS32Constants, switchTableEnd } from "@/firmware/ecImage/nds32Decode";
import { namedImage, syntheticECImage } from "@/firmware/testing/ecImages";

/**
 * Ported from `ECFirmwareTests.swift`. Over a real image: `GHIDRA_EC_MODULE` names the BIOS
 * copy of the ITE EC firmware (0x30000 bytes); a run without it skips.
 */

const image = namedImage("GHIDRA_EC_MODULE");

const firmwareOf = (data: Uint8Array) => {
  const firmware = ecFirmwareOf(data);
  if (firmware === undefined) throw new Error("not read as an EC image");
  return firmware;
};

const parts = (data: Uint8Array) =>
  ecFirmwareParts(firmwareOf(data)).map((part) => ({
    kind: part.kind,
    range: [part.start, part.end],
  }));

describe.skipIf(image === undefined)("an EC image read from a real BIOS copy", () => {
  const data = image ?? new Uint8Array();

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testSignatureAndVersion
  it("recognises the signature in both its forms, and reads the version", () => {
    expect(ecChipFamilyOf(data)?.id).toBe("ite-nds32");
    expect(familyVersion(ITE_NDS32, data)).toBe("ITE8380-EC-V0.00");
    const broken = data.slice();
    broken[0x84] = 0x00;
    expect(ecChipFamilyOf(broken)).toBeUndefined();
    const mz = new Uint8Array(0x202);
    mz.set(encodeUtf8("MZ"));
    expect(ecChipFamilyOf(mz)).toBeUndefined();
    expect(readECFirmware(broken)).toEqual({ ok: false, failure: { kind: "notEC" } });
    // The second form the BIOS accepts: "ITE EC-V" at +0x50.
    const text = broken.slice();
    text.set([...encodeUtf8("ITE EC-V1.23"), 0, 0, 0, 0], 0x50);
    expect(signatureForm(ITE_NDS32, text)).toBe(2);
    expect(familyVersion(ITE_NDS32, text)).toBe("ITE EC-V1.23");
    expect(signatureForm(ITE_NDS32, data)).toBe(1);
    expect(ITE_NDS32.hostUpdateSize).toBe(0x2c000);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testExtentAndIdentity
  it("finds the extent and the identity", () => {
    const firmware = firmwareOf(data);
    expect(firmware.extent).toBe(0x2497c);
    expect(firmware.extentSource).toBe("crt0");
    expect(firmware.startup?.resetEntry).toBe(0x3800);
    expect(firmware.startup?.dataSource).toBe(0x24974);
    expect(firmware.startup?.dataTarget).toBe(0x81400);
    expect(firmware.startup?.dataLength).toBe(8);
    expect(firmware.startup?.main).toBe(0x2c00);
    expect(firmware.sha256).toBe(
      "889159a794a3015e5547312b224db1f43c76daeddb90069ee856e32b6eac2b39"
    );
    expect(firmware.masked).toEqual([{ offset: 0x8d, actual: 0xaf, normalised: 0x00 }]);
    expect(firmware.chipRead).toBe(false);
    expect(firmware.image.length).toBe(0x2497c);
    expect(ecModuleName(firmware)).toBe("ITE8380-EC-V0.00");
    expect(firmware.sliceSize).toBe(data.length);

    // The byte the EC rewrote: the same module.
    const rewritten = data.slice();
    rewritten[0x8d] = 0x00;
    const again = firmwareOf(rewritten);
    expect(again.sha256).toBe(firmware.sha256);
    expect(again.rawSHA256).not.toBe(firmware.rawSHA256);
    expect(again.masked[0]?.actual).toBe(0x00);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testChipReadTailIsAccepted
  it("accepts a chip read's run-time data past the image", () => {
    const read = data.slice();
    read[0x8d] = 0x00;
    read[0x2a600] = 0x12;
    read[0x2a800] = 0x34;
    for (let at = 0x2b800; at < 0x2b840; at++) read[at] = at & 0xff;
    const firmware = firmwareOf(read);
    expect(firmware.chipRead).toBe(true);
    expect(firmware.extent).toBe(0x2497c);
    expect(firmware.sha256).toBe(
      "889159a794a3015e5547312b224db1f43c76daeddb90069ee856e32b6eac2b39"
    );
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testBIOSCopyWithBytesPastTheImageIsRefused
  it("refuses a BIOS copy with bytes past the image", () => {
    const copy = data.slice();
    copy[0x25000] = 0x00;
    const read = readECFirmware(copy);
    expect(read).toEqual({
      ok: false,
      failure: { kind: "tailNotErased", firstAt: 0x25000, extent: 0x2497c },
    });
    if (!read.ok) expect(ecFirmwareFailureText(read.failure)).toContain("0x25000");
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testHeuristicWhenTheResetCodeCannotBeRead
  it("falls back on the last written byte when the reset code cannot be read", () => {
    const copy = data.slice();
    // The reset vector jumps to itself: no start-up code to read.
    copy.set([0x48, 0x00, 0x00, 0x00], 0);
    const firmware = firmwareOf(copy);
    expect(firmware.extentSource).toBe("heuristic");
    expect(firmware.extent).toBe(0x2497c);
  });

  // The parts the UEFI tree shows, over a real BIOS copy: no gap, no overlap, the `.data`
  // initializer where the reset code copies from.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testParts
  it("cuts a BIOS copy into its parts", () => {
    expect(parts(data)).toEqual([
      { kind: ECPartKind.vectors, range: [0, 0x80] },
      { kind: ECPartKind.signature, range: [0x80, 0xa0] },
      { kind: ECPartKind.code, range: [0xa0, 0x24974] },
      { kind: ECPartKind.dataInitializer, range: [0x24974, 0x2497c] },
      { kind: ECPartKind.free, range: [0x2497c, 0x30000] },
    ]);
  });
});

describe("an EC image built byte by byte", () => {
  // A slice built byte by byte: no start-up code to read, so no `.data` part; a chip read
  // ends in the run-time data area.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testPartsOfASyntheticImage
  it("cuts a copy and a chip read into their parts", () => {
    const data = syntheticECImage();
    const copy = firmwareOf(data);
    expect(copy.extentSource).toBe("heuristic");
    expect(parts(data).map((part) => part.kind)).toEqual([
      ECPartKind.vectors,
      ECPartKind.signature,
      ECPartKind.code,
      ECPartKind.free,
    ]);
    expect(parts(data).at(-1)?.range).toEqual([0x200, 0x2c000]);

    data[0x2a010] = 0x00;
    expect(firmwareOf(data).chipRead).toBe(true);
    expect(parts(data).map((part) => part.kind)).toEqual([
      ECPartKind.vectors,
      ECPartKind.signature,
      ECPartKind.code,
      ECPartKind.free,
      ECPartKind.runtimeData,
    ]);
    expect(
      parts(data)
        .slice(-2)
        .map((part) => part.range)
    ).toEqual([
      [0x200, 0x2a000],
      [0x2a000, 0x2c000],
    ]);
  });

  // An IT8380 image carries A4 in the seventh signature byte (NM-D711).
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testAnImageWithA4InTheSignatureIsEC
  it("takes an image with A4 in the signature for EC", () => {
    const bytes = new Uint8Array(0x30000).fill(0xff);
    bytes.set([0x48, 0x00, 0x1c, 0x00], 0);
    bytes.set(
      [
        0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa4, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0xaf, 0x55,
        0x55,
      ],
      0x80
    );
    bytes.set(encodeUtf8("ITE8380-EC-V0.00"), 0x90);
    expect(isECImage(bytes)).toBe(true);
  });
});

describe("NDS32 decoding", () => {
  // A jump whose offset reaches below zero is no target, not a crash.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#NDS32JumpBelowZeroTests.testAJumpBelowZeroIsNotATarget
  it("takes a jump below zero for no target", () => {
    // j with offset -0x800000 halfwords at address 0x10.
    expect(decodeNDS32(new Uint8Array([0x48, 0x80, 0x00, 0x00]), 0, 0x10)?.op).toEqual({
      kind: "other",
    });
  });

  // A switch's table is no code: NM-D711's at 0xFF94, whose rows read as `movi r0,0x37803`, runs
  // to its nearest case.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testASwitchTableEndsAtItsNearestCase
  it("ends a switch's table at its nearest case", () => {
    const table = (rows: number[]) =>
      Uint8Array.from(rows.flatMap((row) => [row & 0xff, row >> 8]));
    expect(switchTableEnd(table([8, 0x344, 0x378, 0x4a2, 0x9200]), 0)).toBe(8);
    expect(
      switchTableEnd(table([8, 0x345, 0x378, 0x4a2]), 0),
      "code starts at even addresses"
    ).toBeUndefined();
    expect(switchTableEnd(table([8, 2, 4]), 0), "a case inside the table").toBeUndefined();
    expect(switchTableEnd(table([0x344, 0x378]), 0), "no end in the bytes").toBeUndefined();
  });

  // The forms 1f12efd7 decodes: a register move, and a jump through a register.
  // @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.decode16
  it("decodes mov55, jr5 and jr, and a move carries a constant", () => {
    expect(decodeNDS32(Uint8Array.of(0x80, 0x22), 0)?.op).toEqual({ kind: "move", rt: 1, ra: 2 });
    expect(decodeNDS32(Uint8Array.of(0xdd, 0x0f), 0)?.op).toEqual({ kind: "jumpRegister", rb: 15 });
    expect(decodeNDS32(Uint8Array.of(0x4a, 0x00, 0x3c, 0x00), 0)?.op).toEqual({
      kind: "jumpRegister",
      rb: 15,
    });
    const constants = new NDS32Constants();
    constants.step({ kind: "constant", rt: 2, value: 0x80324 });
    constants.step({ kind: "move", rt: 1, ra: 2 });
    expect(constants.get(1)).toBe(0x80324);
    expect(constants.holds(0x80324)).toBe(true);
    expect(constants.holds(0x80325)).toBe(false);
  });
});

/**
 * Real images named by the environment (`EC_D711_SPI`, `EC_D711_CHIP`): the Intel copy at
 * 0x8A0000 and the chip read are one module.
 */
const d711Spi = namedImage("EC_D711_SPI");
const d711Chip = namedImage("EC_D711_CHIP");

describe.skipIf(d711Spi === undefined)("NM-D711's real images", () => {
  const whole = d711Spi ?? new Uint8Array();

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECRealImageTests.testTheBiosCopyAndTheChipReadOfNMD711AreOneModule
  it.skipIf(d711Chip === undefined)("reads the BIOS copy and the chip read as one module", () => {
    const copy = firmwareOf(whole.subarray(0x8a0000, 0x8d0000));
    const read = firmwareOf(d711Chip ?? new Uint8Array());
    expect(copy.sha256).toBe(read.sha256);
  });

  // NM-D711's reset code guards the `.data` copy with a 32-bit `beqz`; it is read, and the
  // module stays the one the server holds.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECRealImageTests.testNMD711sDispatcherAndDataCopyAreRead
  // @upstream-differs the data copy only: the dispatcher is the layout's (`ECLayout`), not ported
  it("reads the data copy", () => {
    const firmware = firmwareOf(whole.subarray(0x8a0000, 0x8d0000));
    expect(firmware.sha256).toBe(
      "d90396971052e6980b3e0baad9e2473fe1ad323e8e95feb4069380d4636f4a5c"
    );
    expect(firmware.startup?.dataSource).toBe(0x26ee8);
    expect(firmware.startup?.dataTarget).toBe(0x81400);
    expect(firmware.startup?.dataLength).toBe(8);
  });
});

/**
 * An ITE 8051 image as the family describes it: `LJMP` at 0, the signature at 0x40, the
 * text signature and version at 0x50, then code up to `extent` and erased flash after.
 */
function ite8051Image(extent: number, size: number): Uint8Array {
  const data = new Uint8Array(size).fill(0xff);
  data.set([0x02, 0x01, 0x00], 0);
  ITE_8051.signature.forEach((byte, index) => {
    data[0x40 + index] = byte ?? 0x00;
  });
  data[0x4d] = 0x13;
  data.set(encodeUtf8("ITE EC-V14.4"), 0x50);
  for (let at = 0x100; at < extent; at++) data[at] = at & 0x7f;
  return data;
}

// @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.ite8051
describe("an ITE 8051 EC image (IT85xx/IT557x)", () => {
  it("is recognised by its LJMP and its signature at 0x40, and is no NDS32 image", () => {
    const data = ite8051Image(0x18000, 0x20000);
    expect(ecChipFamilyOf(data)).toBe(ITE_8051);
    expect(isECImage(data)).toBe(true);
    // Without the LJMP it is no 8051 image.
    const other = data.slice();
    other[0] = 0x00;
    expect(ecChipFamilyOf(other)).toBeUndefined();
  });

  it("ends where its bytes end, with its version and the masked first-start byte", () => {
    const firmware = ecFirmwareOf(ite8051Image(0x18000, 0x20000));
    expect(firmware?.extent).toBe(0x18000);
    expect(firmware?.extentSource).toBe("heuristic");
    expect(firmware?.startup).toBeUndefined();
    expect(firmware?.version).toBe("ITE EC-V14.4");
    expect(firmware?.masked).toEqual([{ offset: 0x4d, actual: 0x13, normalised: 0x00 }]);
    expect(firmware?.chipRead).toBe(false);
    expect(ITE_8051.hostUpdateSize).toBeUndefined();
  });

  it("knows no run-time area: every written byte of the slice is the image's", () => {
    const data = ite8051Image(0x18000, 0x20000);
    data[0x1c000] = 0x00;
    const firmware = ecFirmwareOf(data);
    expect(firmware?.extent).toBe(0x1c004);
    expect(firmware?.chipRead).toBe(false);
  });

  // @upstream Packages/ECImage/Sources/ECImage/ECChipFamily.swift#ECChipFamily.CodeBanking
  it("addresses its banked code by offset in the image", () => {
    const banking = ITE_8051.banking;
    if (banking === undefined) throw new Error("no banking");
    expect(bankCount(banking, 0x8000)).toBe(0);
    expect(bankCount(banking, 0x20000)).toBe(3);
    expect(bankCount(banking, 0x20001)).toBe(4);
    expect(bankOffset(banking, 0, 0x8000)).toBe(0x8000);
    expect(bankOffset(banking, 2, 0x9234)).toBe(0x19234);
    expect(bankAddress(banking, 0x19234)).toEqual({ bank: 2, address: 0x9234 });
    expect(bankAddress(banking, 0x7fff)).toBeUndefined();
  });
});
