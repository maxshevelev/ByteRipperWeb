import { describe, expect, it } from "vitest";
import { encodeUtf8 } from "@/core/text/utf";
import { ITE_NDS32 } from "@/firmware/ecImage/ecChipFamily";
import { type ECFirmware, isECImage, readECFirmware } from "@/firmware/ecImage/ecFirmware";

/**
 * Where the data RAM is, read from the reset code (upstream's TOOL_CONTRACTS §18 W11). The
 * code is laid instruction by instruction, as the ITE5508 boot image's reset code sets gp and
 * sp and clears its RAM.
 *
 * Ported from `ECFirmwareTests.swift`.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests
 */

const word = (w: number): number[] => [24, 16, 8, 0].map((shift) => (w >>> shift) & 0xff);
const sethi = (rt: number, value: number): number[] =>
  word((0x23 << 25) | (rt << 20) | (value >>> 12));
const ori = (rt: number, value: number): number[] =>
  word((0x2c << 25) | (rt << 20) | (rt << 15) | (value & 0xfff));
const load = (rt: number, value: number): number[] => [...sethi(rt, value), ...ori(rt, value)];

interface Laid {
  readonly gp?: number | undefined;
  readonly sp?: number | undefined;
  readonly cleared?: number;
  readonly code?: readonly number[];
  readonly copy?: { readonly length: number; readonly target: number };
}

/**
 * An image whose reset code sets the registers given, clears a byte at `cleared`, copies
 * `copy.length` bytes from 0x600 to `copy.target`, calls main at 0x400 and stops.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.image
 */
function image({ gp, sp, cleared, code: more = [], copy }: Laid): Uint8Array {
  const data = new Uint8Array(0x8000).fill(0xff);
  data.set([0x48, 0x00, 0x00, 0x80], 0); // j 0x100
  data.set(
    [
      0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x85, 0xb5, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0x00, 0x55,
      0x55,
    ],
    0x80
  );
  data.set(encodeUtf8("ITE5508-SB-V0.04"), 0x90);
  const code: number[] = [];
  if (gp !== undefined) code.push(...load(29, gp));
  if (sp !== undefined) code.push(...load(31, sp));
  if (cleared !== undefined) code.push(...load(0, cleared), 0xae, 0x80); // sbi333 a2,[a0]
  code.push(...more);
  if (copy !== undefined) {
    code.push(...load(1, copy.length), 0x4e, 0x12, 0x00, 0x02); // beqz a1
    code.push(...load(0, 0x600), ...load(2, copy.target), 0xa6, 0xc0, 0xae, 0xd0); // lbi333, sbi333
  }
  const at = 0x100 + code.length;
  code.push(...word((0x49 << 24) | (((0x400 - at) / 2) & 0xffffff)), 0xd5, 0x00); // jal 0x400; j8 .
  data.set(code, 0x100);
  return data;
}

function read(data: Uint8Array, recorded?: { start: number; end: number }): ECFirmware {
  const answer = readECFirmware(data, recorded);
  if (!answer.ok) throw new Error("not read as an EC image");
  return answer.firmware;
}

const ramOf = (laid: Laid) => read(image(laid)).ram;
const byResetCode = (start: number, end: number) => ({
  range: { start, end },
  source: "reset_code",
  doubt: undefined,
});

describe("the data RAM the reset code gives", () => {
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testTheResetCodePutsTheRAM
  it("lies where the reset code puts it", () => {
    const firmware = read(image({ gp: 0x100000, sp: 0x10f800, cleared: 0x102000 }));
    expect(firmware.startup?.main).toBe(0x400);
    expect(firmware.ram).toEqual(byResetCode(0x100000, 0x10f800));
  });

  // gp may point into the middle of the RAM: what the code clears is lower.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testTheRAMBeginsAtTheLowestAddressStoredThrough
  it("begins at the lowest address stored through", () => {
    expect(ramOf({ gp: 0x104000, sp: 0x10f800, cleared: 0x101000 }).range).toEqual({
      start: 0x101000,
      end: 0x10f800,
    });
  });

  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testAStackInTheFamilysRangeIsTheFamilysRAM
  it("is the family's with a stack in the family's range", () => {
    for (const sp of [0x83000, 0x82000]) {
      expect(ramOf({ gp: 0x80000, sp, cleared: 0x80100 })).toEqual(byResetCode(0x80000, 0x83000));
    }
  });

  // No stack pointer, one in the image, one in the flash past a short slice, one at the
  // registers, and a range no EC has: the family's, and said to be assumed.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testAnUnreadableRAMIsTheFamilysAndSaysSo
  it("is the family's where it cannot be read, and says so", () => {
    const laid: [number | undefined, number | undefined][] = [
      [0x100000, undefined],
      [undefined, 0x10f800],
      [0x1000, 0x4000],
      [0x20000, 0x28000],
      [0x2bffc, 0x40000],
      [0x100000, 0xf01000],
      [0x100000, 0x400000],
    ];
    for (const [gp, sp] of laid) {
      const ram = ramOf({ gp, sp });
      expect(ram.range, String(sp)).toEqual({ start: 0x80000, end: 0x83000 });
      expect(ram.source).toBe("family");
      expect(ram.doubt).toBeDefined();
    }
  });

  // Start-up code clears `.bss` with stores that move their base or write several words; gp in
  // the middle of the RAM must not begin the block.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testEveryKindOfStoreGivesTheBeginning
  it("begins where any kind of store says", () => {
    const base = load(0, 0x101000);
    const stores: [string, number[]][] = [
      ["swi.bi", word((0x0e << 25) | (2 << 20) | 1)],
      ["sw.bi", word((0x1c << 25) | (2 << 20) | (3 << 10) | 0x0e)],
      ["smw.bim", word((0x1d << 25) | (2 << 20) | (5 << 10) | 0x24)],
      ["swi333.bi", [0x80 | (0x15 << 1), (2 << 6) | 1]],
      ["swi450", [0x80 | (0x1b << 1), 2 << 5]],
    ];
    for (const [name, store] of stores) {
      expect(ramOf({ gp: 0x104000, sp: 0x10f800, code: [...base, ...store] }), name).toEqual(
        byResetCode(0x101000, 0x10f800)
      );
    }
    // gp-relative: swi.gp [gp - 0x3000].
    const gp = word((0x1e << 25) | (2 << 20) | (7 << 17) | ((-0x3000 >> 2) & 0x1ffff));
    expect(ramOf({ gp: 0x104000, sp: 0x10f800, code: gp }).range).toEqual({
      start: 0x101000,
      end: 0x10f800,
    });
  });

  // What the reset code leaves open is said, not passed for read.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testARangeLeftOpenSaysWhy
  it("says why a range is left open", () => {
    // Only gp gives the beginning.
    expect(ramOf({ gp: 0x104000, sp: 0x10f800 }).doubt).toBeDefined();
    // A register overwritten by an instruction not decoded holds no address any more:
    // `add r0,r1,r1`, then a store through r0.
    const stale = [...load(0, 0x101000), ...word((0x20 << 25) | (1 << 15) | (1 << 10)), 0xae, 0x80];
    const lost = ramOf({ gp: 0x104000, sp: 0x10f800, code: stale });
    expect(lost.range).toEqual({ start: 0x104000, end: 0x10f800 });
    expect(lost.doubt).toBeDefined();
    // A store above the stack pointer: there is RAM the block has not.
    expect(ramOf({ gp: 0x100000, sp: 0x101000, cleared: 0x102000 }).doubt).toBeDefined();
    expect(ramOf({ gp: 0x80000, sp: 0x82000, cleared: 0x84000 }).doubt).toBeDefined();
    // A store into the image takes nothing from a good stack and gp.
    const inside = [...load(1, 0x2000), 0xae, 0x88]; // sbi333 a2,[a1]
    expect(ramOf({ gp: 0x104000, sp: 0x10f800, cleared: 0x101000, code: inside })).toEqual(
      byResetCode(0x101000, 0x10f800)
    );
  });

  // The reset code clears a run of a length it gives, and the run ends past the stack pointer:
  // the RAM reaches there (ITE5508-COMPAL01).
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testARunClearedPastTheStackPointerEndsTheRAM
  it("ends where a run cleared past the stack pointer ends", () => {
    const clear = [
      ...load(1, 0x10000),
      ...[0x4e, 0x12, 0x00, 0x0a], // beqz a1
      ...load(0, 0x80000),
      ...[0xae, 0x80], // sbi333 a2,[a0]
    ];
    expect(ramOf({ gp: 0x80000, sp: 0x8f800, code: clear })).toEqual(byResetCode(0x80000, 0x90000));
    // In the family's range such a run is a doubt, not another block.
    const family = ramOf({ gp: 0x80000, sp: 0x83000, code: clear });
    expect(family.range).toEqual({ start: 0x80000, end: 0x83000 });
    expect(family.doubt).toBeDefined();
  });

  // The run is the guard's length at the guard, whatever stores it and however the loop closes;
  // it ends with the loop.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testARunIsMeasuredAtItsGuardAndEndsWithTheLoop
  it("measures a run at its guard, and ends it with the loop", () => {
    const guarded = [...load(1, 0x10000), ...load(0, 0x80000), 0x4e, 0x12, 0x00, 0x0a];
    const less = word((0x28 << 25) | (1 << 20) | (1 << 15) | 0x7fff); // addi a1,a1,-1
    const bne = word((0x26 << 25) | (2 << 15) | (1 << 14) | 0x3ffd);
    const later = [...load(0, 0x8f000), 0xae, 0x80];
    const swiBi = word((0x0e << 25) | (2 << 20) | 1);
    const loops: [string, number[]][] = [
      ["closed by bne", [...guarded, 0xae, 0x80, ...bne, ...later]],
      ["counted before the store", [...guarded, ...less, 0xae, 0x80]],
      ["swi.bi", [...guarded, ...swiBi]],
    ];
    for (const [name, code] of loops) {
      expect(ramOf({ gp: 0x80000, sp: 0x8f800, code }), name).toEqual(
        byResetCode(0x80000, 0x90000)
      );
    }
    // A guard whose value is not known is a doubt.
    const unknown = [...load(0, 0x80000), 0x4e, 0x32, 0x00, 0x0a, ...swiBi];
    expect(ramOf({ gp: 0x80000, sp: 0x8f800, code: unknown }).doubt).toBeDefined();
  });

  // The bytes of the signature block that differ between images are not asked:
  // `ITE5508-COMPAL01` has 9C 6E where the others have 5A 5A.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testAnotherImagesSignatureBytesAreTaken
  it("takes another image's signature bytes", () => {
    const data = image({ gp: 0x100000, sp: 0x10f800, cleared: 0x102000 });
    data.set([0xa4, 0xb5, 0x85, 0x12, 0x9c, 0x6e, 0xaa, 0x2d, 0x55, 0x55], 0x86);
    expect(isECImage(data)).toBe(true);
    expect(read(data).family).toBe(ITE_NDS32);
    data[0x8c] = 0xab;
    expect(isECImage(data)).toBe(false);
  });

  // `sethi sp; addi sp,sp` builds one constant; a later `addi sp` is the stack's own use. A
  // nop, which is a shift of r0 by none, forgets nothing.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testTheStackPointersOwnConstantAndANop
  it("reads the stack pointer's own constant, and forgets nothing at a nop", () => {
    const addiSp = (imm: number) => word((0x28 << 25) | (31 << 20) | (31 << 15) | imm);
    const built = [...sethi(31, 0x10f000), ...sethi(5, 0x1000), ...addiSp(0x800)];
    const swiBi = word((0x0e << 25) | (2 << 20) | 1);
    for (const nop of [
      [0x92, 0x00],
      [0x40, 0x00, 0x00, 0x09],
    ]) {
      const code = [...built, ...load(0, 0x101000), ...nop, ...swiBi, ...addiSp(0x7ff0)];
      expect(ramOf({ gp: 0x104000, code })).toEqual(byResetCode(0x101000, 0x10f800));
    }
  });

  // The copy, and with it the extent and the identity, is found as before the RAM was read: a
  // copy by a store the old reading did not know stays unread.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testTheIdentityDoesNotTurnOnTheNewStores
  it("does not turn the identity on the new stores", () => {
    const copy = [
      ...load(1, 0x10),
      ...[0x4e, 0x12, 0x00, 0x02], // beqz a1
      ...load(0, 0x600),
      ...load(2, 0x80100),
      ...[0xa6, 0xc0], // lbi333 a3,[a0]
      ...word((0x0e << 25) | (3 << 20) | (2 << 15) | 1), // swi.bi a3,[a2],4
    ];
    const firmware = read(image({ gp: 0x80000, sp: 0x83000, code: copy }));
    expect(firmware.startup).toBeDefined();
    expect(firmware.startup?.dataSource).toBeUndefined();
    expect(firmware.extentSource).toBe("heuristic");
  });

  // A program made earlier keeps its blocks: the range given is taken, and the identity does
  // not turn on it.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testARecordedRangeIsTaken
  it("takes a recorded range", () => {
    const slice = image({ gp: 0x100000, sp: 0x10f800, copy: { length: 0x10, target: 0x102000 } });
    const kept = read(slice, { start: 0x80000, end: 0x83000 });
    expect(kept.ram.range).toEqual({ start: 0x80000, end: 0x83000 });
    expect(kept.sha256).toBe(read(slice).sha256);
  });

  // The `.data` copy goes to the RAM the reset code names, and its end is the image's.
  // @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECDataRAMTests.testADataCopyIntoThatRAMIsRead
  it("reads a data copy into that RAM", () => {
    const firmware = read(
      image({ gp: 0x100000, sp: 0x10f800, copy: { length: 0x10, target: 0x102000 } })
    );
    expect(firmware.startup?.dataSource).toBe(0x600);
    expect(firmware.startup?.dataTarget).toBe(0x102000);
    expect(firmware.extent).toBe(0x610);
    expect(firmware.extentSource).toBe("crt0");
    // A copy of no bytes is none.
    const empty = read(
      image({ gp: 0x100000, sp: 0x10f800, copy: { length: 0, target: 0x102000 } })
    );
    expect(empty.startup).toBeDefined();
    expect(empty.startup?.dataSource).toBeUndefined();
    expect(empty.ram.range).toEqual({ start: 0x100000, end: 0x10f800 });
  });
});
