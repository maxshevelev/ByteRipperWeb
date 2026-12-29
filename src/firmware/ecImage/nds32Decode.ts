/**
 * The few Andes NDS32 instructions an EC image's own layout is read from: constant
 * loads, byte and word loads and stores, calls and jumps. Anything else decodes as
 * `other` with its length, so a walk keeps its place.
 *
 * NDS32 stores an instruction big-endian whatever the data's byte order; a halfword
 * with its top bit set is a 16-bit instruction, else the word is a 32-bit one.
 *
 * Addresses are numbers, and values are unsigned 32-bit numbers (`>>> 0`), as
 * upstream's `UInt64` and `UInt32` are.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32
 */

/**
 * What an instruction does, as far as a walk follows it.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Op
 * @upstream-differs a tagged object, where upstream has an enum with payloads
 */
export type NDS32Op =
  /** rt = value (sethi, movi, movi55, movpi45). */
  | { readonly kind: "constant"; readonly rt: number; readonly value: number }
  /** rt = ra | imm (ori). */
  | { readonly kind: "or"; readonly rt: number; readonly ra: number; readonly imm: number }
  /** rt = ra + imm (addi, addi333). */
  | { readonly kind: "add"; readonly rt: number; readonly ra: number; readonly imm: number }
  /** rt = ra (mov55). */
  | { readonly kind: "move"; readonly rt: number; readonly ra: number }
  /** A load or a store of `size` bytes at [ra + imm]. */
  | {
      readonly kind: "load" | "store";
      readonly rt: number;
      readonly ra: number;
      readonly imm: number;
      readonly size: number;
    }
  /** lw rt, [ra + (rb << sv)]. */
  | {
      readonly kind: "loadIndexed";
      readonly rt: number;
      readonly ra: number;
      readonly rb: number;
      readonly shift: number;
    }
  | { readonly kind: "call"; readonly target: number }
  /** A call through a register (jral, jral5). */
  | { readonly kind: "callRegister"; readonly rb: number }
  /** A jump through a register (jr, jr5): a switch, or a tail call. No return. */
  | { readonly kind: "jumpRegister"; readonly rb: number }
  | { readonly kind: "jump"; readonly target: number }
  /** beqz/bnez on rt. */
  | { readonly kind: "branchZero"; readonly rt: number; readonly ifZero: boolean }
  | { readonly kind: "other" };

/** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Instruction */
export interface NDS32Instruction {
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Instruction.address */
  readonly address: number;
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Instruction.length */
  readonly length: number;
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Instruction.op */
  readonly op: NDS32Op;
}

const OTHER: NDS32Op = { kind: "other" };

/**
 * The instruction at `offset` of `bytes`, its address `base + offset`; nothing past
 * the end.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.decode
 */
export function decodeNDS32(
  bytes: Uint8Array,
  offset: number,
  base = 0
): NDS32Instruction | undefined {
  if (offset < 0 || offset + 2 > bytes.length) return undefined;
  const half = ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
  const address = base + offset;
  if ((half & 0x8000) !== 0) return { address, length: 2, op: decode16(half, address) };
  if (offset + 4 > bytes.length) return undefined;
  const word =
    ((half << 16) | ((bytes[offset + 2] as number) << 8) | (bytes[offset + 3] as number)) >>> 0;
  return { address, length: 4, op: decode32(word, address) };
}

/**
 * The low `bits` of `value`, sign-extended.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.signed
 */
const signed = (value: number, bits: number): number => {
  const shift = 32 - bits;
  return (value << shift) >> shift;
};

/** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.decode32 */
function decode32(w: number, address: number): NDS32Op {
  const opcode = (w >>> 25) & 0x3f;
  const rt = (w >>> 20) & 0x1f;
  const ra = (w >>> 15) & 0x1f;
  const imm15 = w & 0x7fff;
  const memory = (kind: "load" | "store", scale: number, size: number): NDS32Op => ({
    kind,
    rt,
    ra,
    imm: signed(imm15, 15) * scale,
    size,
  });
  switch (opcode) {
    case 0x23: // sethi
      return { kind: "constant", rt, value: ((w & 0xfffff) << 12) >>> 0 };
    case 0x22: // movi
      return { kind: "constant", rt, value: signed(w & 0xfffff, 20) >>> 0 };
    case 0x2c: // ori
      return { kind: "or", rt, ra, imm: imm15 };
    case 0x28: // addi
      return { kind: "add", rt, ra, imm: signed(imm15, 15) };
    case 0x00: // lbi
    case 0x10: // lbsi
      return memory("load", 1, 1);
    case 0x01: // lhi
      return memory("load", 2, 2);
    case 0x02: // lwi
      return memory("load", 4, 4);
    case 0x08: // sbi
      return memory("store", 1, 1);
    case 0x09: // shi
      return memory("store", 2, 2);
    case 0x0a: // swi
      return memory("store", 4, 4);
    case 0x1c: // lw (indexed)
      return (w & 0xff) === 0x02
        ? { kind: "loadIndexed", rt, ra, rb: (w >>> 10) & 0x1f, shift: (w >>> 8) & 0x3 }
        : OTHER;
    case 0x24: {
      // j / jal. A word that only looks like a jump — data in the code, or another
      // chip's image — may point below zero: not a target.
      const reach = address + signed(w & 0xffffff, 24) * 2;
      if (reach < 0) return OTHER;
      return (w & 0x0100_0000) !== 0
        ? { kind: "call", target: reach }
        : { kind: "jump", target: reach };
    }
    case 0x25:
      if ((w & 0x1f) === 0x01) return { kind: "callRegister", rb: (w >>> 10) & 0x1f }; // jral
      if ((w & 0x3f) === 0x00) return { kind: "jumpRegister", rb: (w >>> 10) & 0x1f }; // jr, not ret
      return OTHER;
    case 0x27: {
      const sub = (w >>> 16) & 0xf;
      if (sub === 0x2) return { kind: "branchZero", rt, ifZero: true }; // beqz
      if (sub === 0x3) return { kind: "branchZero", rt, ifZero: false }; // bnez
      return OTHER;
    }
    default:
      return OTHER;
  }
}

/** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.decode16 */
function decode16(w: number, address: number): NDS32Op {
  const rt3 = (w >>> 6) & 0x7;
  const ra3 = (w >>> 3) & 0x7;
  const imm3 = w & 0x7;
  // The 333 forms.
  switch ((w >>> 9) & 0x3f) {
    case 0x10: // lwi333
      return { kind: "load", rt: rt3, ra: ra3, imm: imm3 << 2, size: 4 };
    case 0x12: // lhi333
      return { kind: "load", rt: rt3, ra: ra3, imm: imm3 << 1, size: 2 };
    case 0x13: // lbi333
      return { kind: "load", rt: rt3, ra: ra3, imm: imm3, size: 1 };
    case 0x14: // swi333
      return { kind: "store", rt: rt3, ra: ra3, imm: imm3 << 2, size: 4 };
    case 0x16: // shi333
      return { kind: "store", rt: rt3, ra: ra3, imm: imm3 << 1, size: 2 };
    case 0x17: // sbi333
      return { kind: "store", rt: rt3, ra: ra3, imm: imm3, size: 1 };
    case 0x0e: // addi333
      return { kind: "add", rt: rt3, ra: ra3, imm: imm3 };
    default:
      break;
  }
  if (((w >>> 10) & 0x1f) === 0x00) {
    // mov55
    return { kind: "move", rt: (w >>> 5) & 0x1f, ra: w & 0x1f };
  }
  if (((w >>> 10) & 0x1f) === 0x01) {
    // movi55
    return { kind: "constant", rt: (w >>> 5) & 0x1f, value: signed(w & 0x1f, 5) >>> 0 };
  }
  if (((w >>> 9) & 0x3f) === 0x07) {
    // subi45
    const rt4 = (w >>> 5) & 0xf;
    const rt = rt4 < 12 ? rt4 : rt4 + 4;
    return { kind: "add", rt, ra: rt, imm: -(w & 0x1f) };
  }
  if (((w >>> 9) & 0x3f) === 0x3d) {
    // movpi45
    const rt4 = (w >>> 5) & 0xf;
    return { kind: "constant", rt: rt4 < 12 ? rt4 : rt4 + 4, value: (w & 0x1f) + 16 };
  }
  if (((w >>> 11) & 0xf) === 0x8) return { kind: "branchZero", rt: (w >>> 8) & 0x7, ifZero: true }; // beqz38
  if (((w >>> 11) & 0xf) === 0x9) return { kind: "branchZero", rt: (w >>> 8) & 0x7, ifZero: false }; // bnez38
  if (w >>> 5 === 0x6e9) return { kind: "callRegister", rb: w & 0x1f }; // jral5
  if (w >>> 5 === 0x6e8) return { kind: "jumpRegister", rb: w & 0x1f }; // jr5
  if (((w >>> 8) & 0x7f) === 0x55) {
    // j8
    return { kind: "jump", target: address + signed(w & 0xff, 8) * 2 };
  }
  return OTHER;
}

/**
 * Where an instruction `decodeNDS32` calls `other` stores.
 *
 * - `at` — the first byte is at [base + offset];
 * - `somewhere` — a store whose first byte this does not read.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Effects.Store
 */
export type NDS32Store =
  | { readonly kind: "at"; readonly base: number; readonly offset: number }
  | { readonly kind: "somewhere" };

/**
 * What an instruction `decodeNDS32` calls `other` does to memory and to the registers, for a
 * walk that must not keep a constant past a write, nor miss a store (`readECStartup`).
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Effects
 */
export interface NDS32Effects {
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Effects.store */
  readonly store?: NDS32Store;
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Effects.writes */
  readonly writes: readonly number[];
  /**
   * A conditional branch `decodeNDS32` does not name.
   *
   * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Effects.branches
   */
  readonly branches: boolean;
}

const effectsOf = (store: NDS32Store | undefined, writes: readonly number[] = []): NDS32Effects =>
  store === undefined ? { writes, branches: false } : { store, writes, branches: false };
const storeAt = (base: number, offset = 0): NDS32Store => ({ kind: "at", base, offset });
const writing = (...writes: number[]): NDS32Effects => effectsOf(undefined, writes);
const SOMEWHERE: NDS32Store = { kind: "somewhere" };
const NO_EFFECTS: NDS32Effects = { writes: [], branches: false };
const BRANCHES: NDS32Effects = { writes: [], branches: true };
const EVERY_REGISTER: readonly number[] = Array.from({ length: 32 }, (_, index) => index);

/** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.effects */
export function nds32Effects(bytes: Uint8Array, offset: number): NDS32Effects {
  if (offset < 0 || offset + 2 > bytes.length) return NO_EFFECTS;
  const half = ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
  if ((half & 0x8000) !== 0) return effects16(half);
  if (offset + 4 > bytes.length) return NO_EFFECTS;
  return effects32(
    ((half << 16) | ((bytes[offset + 2] as number) << 8) | (bytes[offset + 3] as number)) >>> 0
  );
}

/**
 * The encodings are those of Ghidra's `nds32.sinc` and `lsmw.sinc`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.effects32
 */
function effects32(w: number): NDS32Effects {
  if (w === 0x4000_0009) return NO_EFFECTS; // nop, written as srli r0,r0,0
  const rt = (w >>> 20) & 0x1f;
  const ra = (w >>> 15) & 0x1f;
  const rb = (w >>> 10) & 0x1f;
  switch ((w >>> 25) & 0x3f) {
    case 0x0c:
    case 0x0d:
    case 0x0e:
    case 0x0f: // sbi.bi, shi.bi, swi.bi, sdi.bi: the base moves after
      return effectsOf(storeAt(ra), [ra]);
    case 0x0b: // sdi
      return effectsOf(storeAt(ra, signed(w & 0x7fff, 15) << 2));
    case 0x04:
    case 0x05:
    case 0x06:
    case 0x07:
    case 0x14:
    case 0x15:
    case 0x16: // the loads that move their base
      return writing(rt, ra);
    case 0x1c:
      if ((w & 0x08) !== 0) {
        // sb, sh, sw, sd with an index, and their .bi
        return (w & 0x04) !== 0 ? effectsOf(storeAt(ra), [ra]) : effectsOf(SOMEWHERE);
      }
      return (w & 0x04) !== 0 ? writing(rt, ra) : writing(rt);
    case 0x1d: {
      // lmw, smw: rt...rb, and fp, gp, lp, sp by a mask
      const moves = (w & 0x04) !== 0 ? [ra] : [];
      if ((w & 0x20) !== 0) {
        // A push is the stack's own use.
        if (ra === NDS32_STACK_POINTER) return effectsOf(storeAt(ra));
        // Upwards from the base, or a word past it; downwards is not read.
        return effectsOf(
          (w & 0x08) !== 0 ? SOMEWHERE : storeAt(ra, (w & 0x10) !== 0 ? 4 : 0),
          moves
        );
      }
      const writes: number[] = [];
      if (rt <= rb && rt < 28) for (let one = rt; one <= rb; one++) writes.push(one);
      if ((w & 0x200) !== 0) writes.push(28);
      if ((w & 0x100) !== 0) writes.push(29);
      if ((w & 0x80) !== 0) writes.push(30);
      if ((w & 0x40) !== 0) writes.push(31);
      return writing(...writes, ...moves);
    }
    case 0x1e: // lhi.gp, lhsi.gp, shi.gp, lwi.gp, swi.gp
      switch ((w >>> 17) & 0x7) {
        case 4:
        case 5:
          return effectsOf(storeAt(NDS32_GLOBAL_POINTER, signed(w & 0x3ffff, 18) << 1));
        case 7:
          return effectsOf(storeAt(NDS32_GLOBAL_POINTER, signed(w & 0x1ffff, 17) << 2));
        default:
          return writing(rt);
      }
    case 0x1f: // sbi.gp
      return (w & 0x80000) === 0
        ? effectsOf(storeAt(NDS32_GLOBAL_POINTER, signed(w & 0x7ffff, 19)))
        : writing(rt);
    case 0x19:
    case 0x1b: // a coprocessor's stores
      return effectsOf(SOMEWHERE);
    case 0x26:
    case 0x27:
    case 0x2d:
      return BRANCHES;
    case 0x20: // divsr, divr: the remainder too
      return (w & 0x1f) === 0x16 || (w & 0x1f) === 0x17
        ? writing(rt, (w >>> 5) & 0x1f)
        : writing(rt);
    case 0x21: // mulsr64, mulr64: a pair
      return (w & 0x3f) === 0x28 || (w & 0x3f) === 0x29 ? writing(rt & ~1, rt | 1) : writing(rt);
    case 0x32: // mfsr; mtsr, isb, dsb, ... write none
      return (w & 0x1f) === 0x02 ? writing(rt) : NO_EFFECTS;
    default:
      return writing(rt);
  }
}

/** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.effects16 */
function effects16(w: number): NDS32Effects {
  const rt3 = (w >>> 6) & 0x7;
  const ra3 = (w >>> 3) & 0x7;
  const high3 = (w >>> 8) & 0x7;
  const four = (w >>> 5) & 0xf;
  const rt4 = four < 12 ? four : four + 4;
  if (w === 0x9200) return NO_EFFECTS; // nop16, as srli45 r0,0
  switch ((w >>> 5) & 0x3ff) {
    case 0x2ea: // ex9.it: from a table
      return effectsOf(SOMEWHERE, EVERY_REGISTER);
    case 0x2ed: // add5.pc
      return writing(w & 0x1f);
    default:
      break;
  }
  switch ((w >>> 9) & 0x3f) {
    case 0x15: // swi333.bi
      return effectsOf(storeAt(ra3), [ra3]);
    case 0x11: // lwi333.bi
      return writing(rt3, ra3);
    case 0x1b: // swi450
      return effectsOf(storeAt(w & 0x1f));
    case 0x1c:
    case 0x1d:
    case 0x1e:
    case 0x1f: // lwi37, swi37: from fp
      return (w & 0x80) !== 0 ? effectsOf(storeAt(28, (w & 0x7f) << 2)) : writing(high3);
    case 0x38:
    case 0x39:
    case 0x3a:
    case 0x3b: // the same from sp
      return (w & 0x80) !== 0 ? effectsOf(storeAt(NDS32_STACK_POINTER)) : writing(high3);
    case 0x04:
    case 0x05:
    case 0x06:
    case 0x08:
    case 0x09:
    case 0x19:
    case 0x1a:
      return writing(rt4);
    case 0x0a:
    case 0x0b:
    case 0x0c:
    case 0x0d:
    case 0x0f:
    case 0x18:
    case 0x3f:
      return writing(rt3);
    case 0x30:
    case 0x31:
    case 0x32:
    case 0x33: // slts45 and its kin: ta
      return writing(15);
    case 0x35: // ex9.it
      return (w & 0x1e0) !== 0 ? effectsOf(SOMEWHERE, EVERY_REGISTER) : NO_EFFECTS;
    case 0x28:
    case 0x29:
    case 0x2a:
    case 0x2b:
    case 0x2c:
    case 0x2d:
    case 0x2e:
    case 0x2f:
    case 0x34: // beqs38, bnes38, beqzs8
      return BRANCHES;
    case 0x3e: {
      if ((w & 0x100) === 0) return effectsOf(storeAt(NDS32_STACK_POINTER)); // push25, pop25
      const pair = ((w >>> 4) & 0xf) * 2; // movd44
      return writing(pair, pair + 1);
    }
    default:
      return NO_EFFECTS;
  }
}

/**
 * Where the code goes on after a switch's table at `table`, which holds halfword distances from
 * the table itself (`movi r15,table; lh r0,[r15+(r0<<1)]; add r15,r0,r15; jr5 r15`): the nearest
 * case follows the last row. Nothing when the bytes are no such table.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.switchTableEnd
 */
export function switchTableEnd(bytes: Uint8Array, table: number): number | undefined {
  let end = Number.POSITIVE_INFINITY;
  let row = table;
  while (row < end) {
    if (row + 2 > bytes.length) return undefined;
    const distance = (bytes[row] ?? 0) | ((bytes[row + 1] ?? 0) << 8);
    if ((distance & 1) !== 0 || !(distance > row - table)) return undefined;
    end = Math.min(end, table + distance);
    row += 2;
  }
  return end;
}

/**
 * `gp`, the global pointer: r29.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.globalPointer
 */
export const NDS32_GLOBAL_POINTER = 29;

/**
 * `sp`, the stack pointer: r31.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.stackPointer
 */
export const NDS32_STACK_POINTER = 31;

/**
 * Register constants along a straight walk: what `sethi`/`ori`/`movi`/`addi` leave in
 * each register. Any other write is not followed — the walks here read set-up code,
 * where the values are built that way.
 *
 * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants
 */
export class NDS32Constants {
  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants.values */
  private readonly values = new Map<number, number>();

  /**
   * The registers named hold no known constant any more.
   *
   * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants.forget
   */
  forget(registers: Iterable<number>): void {
    for (const register of registers) this.values.delete(register);
  }

  /** @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants.step */
  step(op: NDS32Op): void {
    switch (op.kind) {
      case "constant":
        this.values.set(op.rt, op.value);
        break;
      case "or":
        this.put(op.rt, this.get(op.ra), (value) => (value | op.imm) >>> 0);
        break;
      case "add":
        this.put(op.rt, this.get(op.ra), (value) => (value + op.imm) >>> 0);
        break;
      case "move":
        this.put(op.rt, this.get(op.ra), (value) => value);
        break;
      case "load":
      case "loadIndexed":
        this.values.delete(op.rt);
        break;
      default:
        break;
    }
  }

  /**
   * The constant `register` holds, if the walk knows one.
   *
   * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants.subscript
   */
  get(register: number): number | undefined {
    return this.values.get(register);
  }

  /**
   * Whether some register holds `value`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/NDS32Decode.swift#NDS32.Constants.holds
   */
  holds(value: number): boolean {
    for (const held of this.values.values()) if (held === value) return true;
    return false;
  }

  private put(register: number, from: number | undefined, map: (value: number) => number): void {
    if (from === undefined) this.values.delete(register);
    else this.values.set(register, map(from));
  }
}
