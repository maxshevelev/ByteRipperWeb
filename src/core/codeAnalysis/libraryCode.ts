import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { readJSON } from "@/core/codeAnalysis/json";

/**
 * The code of a library function, kept by the registry for each of its bodies.
 *
 * A library function is the same ASM in every module, apart from where it stands. So the registry
 * holds the instructions, and a reference out of the function names what it reaches: `entry`, the
 * registry number of the function it calls, or `label`, a datum of the library. A module holds
 * where the function starts and the address each of those has there (`targets`). `instructions`
 * puts the two together.
 *
 * The reader's half: making a code object of a module's function and binding a function to it
 * (`build`, `bind`, `targets`, `calls`) are the publish's, the server's.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode
 */

/** A row of the code object or of an instruction list: a JSON object. */
export type LibraryCodeRow = Record<string, unknown>;

const MASK = (1n << 64n) - 1n;
const add = (a: bigint, b: bigint): bigint => (a + b) & MASK;
const subtract = (a: bigint, b: bigint): bigint => (a - b) & MASK;

const isRow = (value: unknown): value is LibraryCodeRow =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rows = (value: unknown): LibraryCodeRow[] =>
  Array.isArray(value) ? value.filter(isRow) : [];

/** `String(format: "0x%llX", value)`. */
const hex = (value: bigint): string => `0x${value.toString(16).toUpperCase()}`;

/** `0x` and at least `width` lower-case digits: `String(format: "%0*llx")`. */
const lowerHex = (value: bigint, width = 0): string => value.toString(16).padStart(width, "0");

/** The value a reference names under `entry`, else under `label`, as Swift's `??` picks it. */
const keyOf = (reference: LibraryCodeRow): unknown =>
  reference.entry !== undefined ? reference.entry : reference.label;

const isFlow = (reference: LibraryCodeRow): boolean => {
  const type = typeof reference.type === "string" ? reference.type : "";
  return type.includes("CALL") || type.includes("JUMP");
};

const byteList = (value: unknown): number[] => {
  const text = typeof value === "string" ? value : "";
  const bytes: number[] = [];
  for (const token of text.split(" ")) {
    if (token.length === 0) continue;
    if (!/^[+]?[0-9A-Fa-f]+$/u.test(token)) continue;
    const byte = Number.parseInt(token, 16);
    if (byte <= 0xff) bytes.push(byte);
  }
  return bytes;
};

const littleEndian = (value: bigint, width: number): number[] =>
  Array.from({ length: width }, (_, at) => Number((value >> (8n * BigInt(at))) & 0xffn));

const position = (pattern: readonly number[], bytes: readonly number[]): number | undefined => {
  if (pattern.length === 0 || bytes.length < pattern.length) return undefined;
  for (let at = 0; at <= bytes.length - pattern.length; at++) {
    if (pattern.every((byte, offset) => bytes[at + offset] === byte)) return at;
  }
  return undefined;
};

const patch = (
  bytes: number[],
  old: bigint,
  was: bigint,
  now: bigint,
  at: bigint,
  flow: boolean
): void => {
  const end = BigInt(bytes.length);
  const oldNear = littleEndian(subtract(old, add(was, end)), 4);
  const newNear = littleEndian(subtract(now, add(at, end)), 4);
  const oldFar = littleEndian(old, 4);
  const newFar = littleEndian(now, 4);
  const tries: [number[], number[]][] = flow
    ? [
        [oldNear, newNear],
        [oldFar, newFar],
      ]
    : [
        [oldFar, newFar],
        [oldNear, newNear],
      ];
  for (const [from, into] of tries) {
    const place = position(from, bytes);
    if (place !== undefined) {
      bytes.splice(place, 4, ...into);
      return;
    }
  }
};

const TOKEN = /0x[0-9a-fA-F]+/gu;

/** Each `0x…` of `text` that spells an address `moved` knows, written as where it is now. */
const rewritten = (text: string, moved: ReadonlyMap<bigint, bigint>): string =>
  text.replace(TOKEN, (found) => {
    const value = LibraryCode.address(found);
    const now = value === undefined ? undefined : moved.get(value);
    if (now === undefined) return found;
    const digits = found.slice(2);
    return digits.startsWith("0") ? `0x${lowerHex(now, digits.length)}` : `0x${lowerHex(now)}`;
  });

/** Each `0x…` of `text` that spells `value`, written as `word`. */
const replacing = (text: string, value: bigint, word: string): string =>
  text.replace(TOKEN, (found) => (LibraryCode.address(found) === value ? word : found));

/** The code object's base and its instructions; undefined for data that is no code object. */
function read(code: Uint8Array): { base: bigint; instructions: LibraryCodeRow[] } | undefined {
  let object: unknown;
  try {
    object = readJSON(code);
  } catch {
    return undefined;
  }
  if (!isRow(object)) return undefined;
  const base = LibraryCode.address(object.base);
  if (base === undefined || !Array.isArray(object.instructions)) return undefined;
  return { base, instructions: rows(object.instructions) };
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode */
export const LibraryCode = {
  /**
   * The registry numbers the code calls: what a function of this body must call for it to be
   * this entry's.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode.callees
   */
  callees(code: Uint8Array): Set<string> {
    const source = read(code);
    const called = new Set<string>();
    for (const instruction of source?.instructions ?? []) {
      for (const reference of rows(instruction.references)) {
        if (typeof reference.entry === "string") called.add(reference.entry);
      }
    }
    return called;
  },

  /**
   * The registry numbers the code calls, by the number of the calling instruction. Undefined for
   * data that is no code object.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode.placedCallees
   */
  placedCallees(code: Uint8Array): Map<number, Set<string>> | undefined {
    const source = read(code);
    if (source === undefined) return undefined;
    const placed = new Map<number, Set<string>>();
    source.instructions.forEach((instruction, place) => {
      const called = rows(instruction.references)
        .map((reference) => reference.entry)
        .filter((entry): entry is string => typeof entry === "string");
      if (called.length > 0) placed.set(place, new Set(called));
    });
    return placed;
  },

  /**
   * The function's instructions in a module: the registry's code at the module's addresses.
   * Undefined when a target it needs is not given.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode.instructions
   */
  instructions(
    code: Uint8Array,
    entry: bigint,
    targets: Readonly<Record<string, string>>
  ): LibraryCodeRow[] | undefined {
    const source = read(code);
    if (source === undefined) return undefined;
    const shift = subtract(entry, source.base);
    const inside = new Set<bigint>();
    for (const instruction of source.instructions) {
      const at = LibraryCode.address(instruction.address);
      if (at !== undefined) inside.add(at);
    }
    const out: LibraryCodeRow[] = [];
    for (const instruction of source.instructions) {
      const was = LibraryCode.address(instruction.address);
      if (was === undefined) return undefined;
      const at = add(was, shift);
      const bytes = byteList(instruction.bytes);
      const moved = new Map<bigint, bigint>();
      const references: LibraryCodeRow[] = [];
      for (const reference of rows(instruction.references)) {
        const to = LibraryCode.address(reference.to);
        if (to === undefined) continue;
        let now = to;
        const key = keyOf(reference);
        if (typeof key === "string") {
          const held = Object.hasOwn(targets, key) ? LibraryCode.address(targets[key]) : undefined;
          if (held === undefined) return undefined;
          now = held;
        } else if (inside.has(to)) {
          now = add(to, shift);
        }
        moved.set(to, now);
        const row: LibraryCodeRow = { ...reference, to: hex(now) };
        delete row.entry;
        delete row.label;
        references.push(row);
        const keyed = reference.entry !== undefined || reference.label !== undefined;
        if (keyed || inside.has(to)) patch(bytes, to, was, now, at, isFlow(reference));
      }
      out.push({
        ...instruction,
        address: hex(at),
        bytes: bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" "),
        text: rewritten(typeof instruction.text === "string" ? instruction.text : "", moved),
        references,
      });
    }
    return out;
  },

  /**
   * The code as the registry shows it: by place in the function, and what it calls by the name
   * it has now.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode.listing
   */
  listing(
    code: Uint8Array,
    name: (id: string) => string | undefined
  ): LibraryCodeRow[] | undefined {
    const source = read(code);
    if (source === undefined) return undefined;
    const listed: LibraryCodeRow[] = [];
    for (const instruction of source.instructions) {
      const at = LibraryCode.address(instruction.address);
      if (at === undefined) continue;
      let said = typeof instruction.text === "string" ? instruction.text : "";
      const references: LibraryCodeRow[] = [];
      for (const reference of rows(instruction.references)) {
        const row: LibraryCodeRow = { ...reference };
        const to = LibraryCode.address(reference.to);
        if (to !== undefined) {
          let word: string | undefined;
          if (typeof reference.entry === "string") word = name(reference.entry) ?? reference.entry;
          if (typeof reference.label === "string") word = reference.label;
          if (word !== undefined) {
            said = replacing(said, to, word);
            delete row.to;
          }
        }
        references.push(row);
      }
      const row: LibraryCodeRow = {
        ...instruction,
        offset: hex(subtract(at, source.base)),
        text: said,
        references,
      };
      delete row.address;
      listed.push(row);
    }
    return listed;
  },

  /**
   * The address a JSON value spells; undefined for anything but such a string.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryCode.swift#LibraryCode.address
   */
  address(value: unknown): bigint | undefined {
    return typeof value === "string" ? CodeAddress.fromHex(value)?.value : undefined;
  },
};
