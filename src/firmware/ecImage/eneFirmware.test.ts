import { describe, expect, it } from "vitest";
import { encodeUtf8 } from "@/core/text/utf";
import {
  bankAddress,
  bankCount,
  bankOffset,
  type ECCodeBanking,
  ecChipFamilyOf,
  ITE_8051,
} from "@/firmware/ecImage/ecChipFamily";
import {
  type ECFirmware,
  type ECFirmwareFailure,
  ecFirmwareFailureText,
  ecModuleName,
  pagedECImage,
  readECFirmware,
} from "@/firmware/ecImage/ecFirmware";
import { EC_SLOT_LIMIT, type ECPageCalls } from "@/firmware/ecImage/ecPageCalls";
import { ECPartKind, ecFirmwareParts } from "@/firmware/ecImage/ecParts";
import { eneImage as image, eneRow as row, eneStub as stub } from "@/firmware/testing/ecImages";

/**
 * The family `ene-8051` (upstream's TOOL_CONTRACTS §18 W13), on images made here: no firmware is
 * needed.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests
 */

const read = (data: Uint8Array): ECFirmware => {
  const answer = readECFirmware(data);
  if (!answer.ok) throw new Error(ecFirmwareFailureText(answer.failure));
  return answer.firmware;
};
const refusal = (data: Uint8Array): ECFirmwareFailure | undefined => {
  const answer = readECFirmware(data);
  return answer.ok ? undefined : answer.failure;
};
const callsOf = (data: Uint8Array): ECPageCalls => {
  const { pageCalls } = read(data);
  if (pageCalls === undefined) throw new Error("no page calls");
  return pageCalls;
};
/** `data` with `parts` written at their offsets. */
const changed = (
  data: Uint8Array,
  ...parts: (readonly [at: number, bytes: readonly number[]])[]
): Uint8Array => {
  const copy = data.slice();
  for (const [at, bytes] of parts) copy.set(bytes, at);
  return copy;
};
const STUBS = [
  [0x5000, -2],
  [0x5026, 2],
  [0x504b, 3],
  [0x50df, 7],
  [0x5104, 8],
] as const;

describe("an ENE 8051 image", () => {
  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testCallsAcrossPages
  it("has its calls across pages read", () => {
    const calls = callsOf(image());
    expect(calls.stubs).toEqual([
      { at: 0x5000, page: 0, returnsTo: 0xfda9 },
      { at: 0x5026, page: 4, returnsTo: 0xfda9 },
      { at: 0x504b, page: 5, returnsTo: 0xfda9 },
      { at: 0x50df, page: 9, returnsTo: 0xfda9 },
      { at: 0x5104, page: 10, returnsTo: 0xfda9 },
    ]);
    expect(calls.rows).toEqual([
      { at: 0x5200, target: 0x1234 },
      { at: 0x5205, target: 0x10010 },
      { at: 0x520a, target: 0x17fff },
      { at: 0x520f, target: 0x24100 },
    ]);
    expect(calls.rowsNotRead).toEqual([]);
    expect(calls.rowsPastImage).toEqual([]);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testARowThatCannotBeFollowedIsListed
  it("lists a row that cannot be followed", () => {
    // Outside the window; a common page (less 1 is page 1); past the file; in the erased space
    // between the module's end and the run-time area.
    const calls = callsOf(
      changed(
        image(),
        [0x5214, row(0x4000, 0x5026)],
        [0x5150, stub(-1)],
        [0x5219, row(0x0100, 0x5150)],
        [0x521e, row(0x0020, 0x5104)],
        [0x5223, row(0x2f00, 0x50df)]
      )
    );
    expect(calls.rowsNotRead).toEqual([0x5214, 0x5219]);
    expect(calls.rowsPastImage).toEqual([
      { at: 0x521e, target: 0x28020 },
      { at: 0x5223, target: 0x26f00 },
    ]);
    expect(calls.rows).toHaveLength(4);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testVectors
  it("has its vectors read", () => {
    const calls = callsOf(image());
    expect(calls.vectors.slice(0, 4)).toEqual([
      { at: 0, target: 0x0ee2, name: "ResetEntry" },
      { at: 0x8003, target: 0x9000, name: "Isr_Vector0" },
      { at: 0x800b, target: 0x9001, name: "Isr_Vector1" },
      { at: 0x8013, target: 0x9000, name: "Isr_Vector2" },
    ]);
    expect(calls.vectors).toHaveLength(30);
    expect(calls.vectorsNotRead).toEqual([0x802b, 0x8033, 0x803b]);
    // A file that ends among them: enough stand, the rest is listed.
    const cut = callsOf(image().subarray(0, 0x80c0));
    expect(cut.vectorsNotRead).toEqual([
      ...[0x802b, 0x8033, 0x803b],
      ...Array.from({ length: 8 }, (_, index) => 0x8003 + 8 * (24 + index)),
    ]);
    expect(cut.rowsPastImage).toHaveLength(3);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testTheRecordsAndWhatFollowsTheImage
  it("ends before its records, and what follows its last page is not its own", () => {
    const plain = read(image());
    expect(plain.family.runtimeAreaStart).toBe(0x27000);
    expect(plain.family.runtimeAreaIsRead).toBe(true);
    expect(plain.family.slotEnd).toBe(0x28000);

    // Code called where the records stand would be cut off.
    const cut = refusal(changed(image(), [0x5214, row(0x3000, 0x50df)]));
    expect(cut).toEqual({ kind: "codeInRuntimeArea", target: 0x27000, from: 0x5214 });
    expect(cut && ecFirmwareFailureText(cut)).toBe(
      "the call at 0x5214 leads to 0x27000, inside the area the EC keeps its run-time data in: " +
        "the image's code would be cut off there"
    );
    // What follows the last page is no part of the module, and no chip read.
    const longer = changed(image(0x30000), [0x28000, [0]], [0x2ffff, [0]]);
    const more = read(longer);
    expect(more.sha256).toBe(plain.sha256);
    expect(more.chipRead).toBe(false);
    expect(more.afterImage).toEqual({ first: 0x28000, count: 2 });
    expect(ecFirmwareParts(more).at(-1)).toEqual({
      kind: ECPartKind.free,
      start: 0x26ad0,
      end: 0x28000,
    });
    longer[0x27000] = 0;
    expect(read(longer).chipRead).toBe(true);
    expect(ecFirmwareParts(read(longer)).at(-1)).toEqual({
      kind: ECPartKind.runtimeData,
      start: 0x27000,
      end: 0x28000,
    });
    expect(plain.afterImage).toBeUndefined();

    // The records one page past the last the code calls: that page is the image's too.
    const far = read(changed(image(0x40000), [0x16e6e + 11, [0x90]], [0x29000, [0x01]]));
    expect(far.family.runtimeAreaStart).toBe(0x29000);
    expect(far.family.slotEnd).toBe(0x2c000);
    expect(far.extent).toBe(0x26ad0);
    expect(far.chipRead).toBe(true);

    // Without that code the pages' end is the limit, and nothing says it is read.
    const firmware = read(changed(image(), [0x16e6e, [0]], [0x27000, [0]]));
    expect(firmware.family.runtimeAreaIsRead).toBe(false);
    expect(firmware.extent).toBe(0x27004);
    expect(firmware.chipRead).toBe(false);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testAnotherValueWhereTheFlagStandsIsTheImagesOwn
  it("keeps another value than the flag's as its own", () => {
    const plain = read(image());
    const firmware = read(changed(image(), [0x0f80, [0xaa, 0x12]]));
    expect(read(changed(image(), [0x0f80, [0, 0]])).sha256).toBe(plain.sha256);
    expect(firmware.sha256).not.toBe(plain.sha256);
    expect(firmware.masked).toEqual([{ offset: 0x0f80, actual: 0xaa, normalised: 0xff }]);
    expect([...firmware.image.subarray(0x0f80, 0x0f82)]).toEqual([0xff, 0x12]);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testWhatTellsTheFamily
  it("is told by its reset vector, build record, vectors and stubs", () => {
    const data = image();
    expect(ecChipFamilyOf(data)?.id).toBe("ene-8051");
    // The reset vector; the build record's zero, century, month and day.
    for (const [at, byte] of [
      [0, 0x48],
      [0x0f82, 1],
      [0x0f85, 0x19],
      [0x0f87, 0x13],
      [0x0f88, 0x3a],
    ] as const) {
      expect(ecChipFamilyOf(changed(data, [at, [byte]])), at.toString(16)).toBeUndefined();
    }
    // No stub; half the vectors, which is enough, and one fewer.
    expect(
      ecChipFamilyOf(changed(data, ...STUBS.map(([at]) => [at, [0]] as const)))
    ).toBeUndefined();
    const half = data.slice();
    for (let number = 0; number < 13; number++) {
      if (number < 5 || number > 7) half[0x8003 + 8 * number + 8 * 8] = 0x22;
    }
    expect(ecChipFamilyOf(half)).toBeDefined();
    for (let number = 0; number < 3; number++) half[0x8003 + 8 * number] = 0x22;
    for (let number = 20; number < 32; number++) half[0x8003 + 8 * number] = 0x22;
    expect(ecChipFamilyOf(half)).toBeUndefined();
    // An image that opens with a short jump over its maker's words.
    const words = [0x80, 0x0e, 0x12, 0x00, 0x20, 0x13, 0x11, 0x14, ...encodeUtf8("ENE Haru")];
    expect(ecChipFamilyOf(changed(data, [0, words]))).toBeDefined();
    // Cut short; a view that does not begin at its buffer's index 0; nothing.
    for (const size of [0, 1, 0x0f8f, 0x4000, 0x8003, 0x8010]) {
      expect(ecChipFamilyOf(data.subarray(0, size)), `${size}`).toBeUndefined();
    }
    const shifted = new Uint8Array(data.length + 3);
    shifted.set(data, 3);
    expect(ecChipFamilyOf(shifted.subarray(3))?.id).toBe("ene-8051");
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testTheNameAndTheSeries
  it("is named by its project, else its series, and its identity", () => {
    const firmware = read(image());
    expect(firmware.buildRecord).toEqual({ date: "2018-02-09", series: "904x" });
    expect(ecModuleName(firmware)).toBe(`ABC12-${firmware.sha256.slice(0, 8)}`);
    // Other bytes where the name's mark stands: the series names it.
    const unnamed = changed(image(), [0x4003, [0x90]]);
    const second = read(unnamed);
    expect(second.version).toBeUndefined();
    expect(ecModuleName(second)).toBe(`ENE-904x-${second.sha256.slice(0, 8)}`);
    const third = read(changed(unnamed, [0x0f89, [0, 0, 0, 0]]));
    expect(third.buildRecord?.series).toBeUndefined();
    expect(ecModuleName(third)).toBe(`EC-${third.sha256.slice(0, 8)}`);
    expect(read(image(undefined, "ABC")).version, "three characters are no name").toBeUndefined();
  });

  // The other window: 0x4000–0x7FFF, selected by 0x1003, page 1 the image's own.
  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testTheUpperWindow
  it("may show its pages in the upper window", () => {
    const upper = (change: number): number[] => {
      const bytes = stub(change);
      bytes[6] = 0x03;
      bytes[bytes.length - 3] = 0x03;
      return bytes;
    };
    const firmware = read(
      changed(
        image(),
        ...STUBS.map(([at, change]) => [at, stub(change).map(() => 0)] as const),
        [0x1000, upper(-1)],
        [0x1026, upper(2)],
        [0x1200, row(0x4100, 0x1000)],
        [0x1205, row(0x7ff0, 0x1026)],
        [0x120a, row(0x0100, 0x1026)]
      )
    );
    expect(firmware.family.banking?.window).toEqual({ start: 0x4000, end: 0x8000 });
    expect(firmware.pageCalls?.stubs.map((each) => each.page)).toEqual([1, 4]);
    expect(firmware.pageCalls?.rows).toEqual([
      { at: 0x1200, target: 0x4100 },
      { at: 0x1205, target: 0x13ff0 },
    ]);
    expect(firmware.pageCalls?.rowsNotRead).toEqual([0x120a]);
    expect(firmware.family.slotEnd, "the pages its code calls").toBe(0x14000);
    expect(firmware.extent).toBe(0x14000);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testWhatTheFirmwareWritesIsNoPartOfTheIdentity
  it("keeps what the firmware writes out of its identity", () => {
    const data = image();
    const firmware = read(data);
    expect(firmware.extent).toBe(0x26ad0);
    expect(firmware.chipRead).toBe(false);
    expect(ecModuleName(firmware)).toBe(`ABC12-${firmware.sha256.slice(0, 8)}`);

    const chip = read(changed(data, [0x0f80, [0xaa, 0xaa]], [0x27000, [0]], [0x27f10, [4]]));
    expect(chip.sha256).toBe(firmware.sha256);
    expect(chip.rawSHA256).not.toBe(firmware.rawSHA256);
    expect(chip.chipRead).toBe(true);
    expect(chip.masked.map((byte) => byte.actual)).toEqual([0xaa, 0xaa]);

    // Another version is another module; a byte in the last code page moves the extent.
    expect(read(changed(data, [0x4001, [0x17]])).sha256).not.toBe(firmware.sha256);
    expect(read(changed(data, [0x26fff, [0x22]])).extent).toBe(0x27000);
  });

  // An image that claims more than the limit is none: by the page a stub selects, by where its
  // records stand.
  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testAnImageThatClaimsTooMuchIsRefused
  it("is refused when it claims too much", () => {
    for (const size of [0x28000, 0x100000]) {
      const page = changed(
        image(size),
        [0x16e6e, [0]], // no records: they would stand before page 15
        [0x5104, stub(13)],
        [0x5214, row(0x0100, 0x5104)]
      );
      expect(read(page).family.slotEnd, "page 15 is the last").toBe(EC_SLOT_LIMIT);
      page[0x5104 + 31] = 14;
      expect(refusal(page)).toEqual({ kind: "notEC" });
      expect(pagedECImage(page)).toBeUndefined();
      const records = changed(image(size), [0x16e6e + 15, [0x03]], [0x16e6e + 11, [0xff]]);
      expect(read(records).family.slotEnd).toBe(EC_SLOT_LIMIT);
      records[0x16e6e + 15] = 0x04;
      records[0x16e6e + 11] = 0x00;
      expect(refusal(records)).toEqual({ kind: "notEC" });
    }
  });

  // Rows that lead to each other, or to themselves, call nothing.
  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testRowsInACircleAreLeftAsCode
  it("leaves rows in a circle as code", () => {
    const data = changed(
      image(),
      [0x5214, row(0x0200, 0x5000)], // leads to a row in the window's own page
      [0x0200, row(0x0200, 0x5000)] // no stub in its 2 KB: no row
    );
    expect(callsOf(data).rows).toHaveLength(5);
    // A stub in the first 2 KB, so that rows stand in the window.
    const calls = callsOf(
      changed(
        data,
        [0x0100, stub(-2)],
        [0x0200, row(0x0200, 0x0100)], // itself
        [0x0300, row(0x0308, 0x0100)], // each other
        [0x0308, row(0x0300, 0x0100)],
        [0x0310, row(0x0400, 0x0100)], // code
        [0x0318, row(0x0310, 0x0100)] // a row that ends in code
      )
    );
    expect(calls.rowsNotRead).toEqual([0x0200, 0x0300, 0x0308, 0x5214]);
    expect(calls.rows.map((each) => each.at)).toEqual(
      expect.arrayContaining([0x0310, 0x0318, 0x5200])
    );
  });

  // Damaged bytes are refused or read, and never throw.
  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testDamagedImages
  it("is refused or read when damaged", () => {
    const whole = image(0x30000);
    const mask = (1n << 64n) - 1n;
    let state = 0x9e37_79b9_7f4a_7c15n;
    const random = (below: number): number => {
      state ^= (state << 13n) & mask;
      state ^= state >> 7n;
      state ^= (state << 17n) & mask;
      return Number(state % BigInt(below));
    };
    const near = [0, 0x0f80, 0x4000, 0x5000, 0x5200, 0x8003, 0x16e6e];
    let count = 0;
    for (let round = 0; round < 160; round++) {
      let data = whole.slice();
      // The places that decide are changed as often as all the others.
      for (let left = random(24); left > 0; left--) {
        const place = (near[random(7)] as number) + random(0x100);
        data[random(2) === 0 ? place : random(data.length)] = random(256);
      }
      if (round % 2 === 0) data = data.subarray(0, random(data.length + 1));
      const answer = readECFirmware(data);
      if (answer.ok) {
        count += 1;
        expect(ecFirmwareParts(answer.firmware).at(-1)?.end ?? 0).toBeLessThanOrEqual(data.length);
        expect(ecModuleName(answer.firmware)).not.toBe("");
      }
      pagedECImage(data);
    }
    expect(count, "some are still images").toBeGreaterThan(10);
  }, 60_000);

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testBanksAndParts
  it("has its banks and its parts", () => {
    const firmware = read(image());
    const banking = firmware.family.banking as ECCodeBanking;
    expect(bankCount(banking, firmware.image.length)).toBe(6);
    expect(bankOffset(banking, 0, 0)).toBe(0x10000);
    expect(bankOffset(banking, 5, 0x1234)).toBe(0x25234);
    expect(bankAddress(banking, 0x3fff)).toBeUndefined();
    expect(bankAddress(banking, 0xffff)).toBeUndefined();
    expect(bankAddress(banking, 0x16e62)).toEqual({ bank: 1, address: 0x2e62 });
    expect(ecFirmwareParts(firmware)).toEqual([
      { kind: ECPartKind.code, start: 0, end: 0x0f82 },
      { kind: ECPartKind.signature, start: 0x0f82, end: 0x0f90 },
      { kind: ECPartKind.code, start: 0x0f90, end: 0x26ad0 },
      { kind: ECPartKind.free, start: 0x26ad0, end: 0x28000 },
    ]);
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.testAnITEImageIsStillITEs
  it("does not take an ITE image", () => {
    const data = new Uint8Array(0x5000);
    data[0] = 0x02;
    data.set(encodeUtf8("ITE EC-V"), 0x50);
    expect(ecChipFamilyOf(data)).toBe(ITE_8051);
  });
});
