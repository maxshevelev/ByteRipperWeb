import type { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { type ModuleRecords, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import {
  ICU_ANY,
  ICU_END,
  ICU_SPACE,
  splitOmittingEmpty,
  swiftInt,
  trimWhitespaces,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * An EC chip read's flash data area, read through the published review of the module the read
 * belongs to: the review's `eflash_area` rows say where each area is and which type it has, and
 * the review's types — the review document's `types`, C as the exporter's `typeC` writes it — say
 * what each field and each value means, in their comments. The review document, not the
 * artifact: the artifact keeps only the types its C names, and the flash data lies past the
 * image, where no C reaches. Nothing here knows a module: a review that changes changes what is
 * shown at its next publish.
 *
 * Values are `bigint`: a field is up to eight bytes, past what a number holds exactly.
 */

/**
 * Why an area could not be read as its type.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Problem
 */
export type ECFlashProblem =
  /** The area lies past the end of the bytes read. */
  | { readonly kind: "pastTheEnd" }
  /** The review defines no type of this name. */
  | { readonly kind: "unknownType"; readonly name: string };

/**
 * One field's value and what the review says of it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field
 */
export interface ECFlashField {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.name */
  name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.type */
  type: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.value */
  value: bigint;
  /**
   * Bits, for a bit field.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.bits
   */
  bits: number | undefined;
  /**
   * The field's comment in the structure.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.comment
   */
  comment: string | undefined;
  /**
   * For a value of an enum: the member's name; undefined when the enum has no member of that
   * value.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.member
   */
  member: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.memberComment */
  memberComment: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.isEnum */
  isEnum: boolean;
  /**
   * How the review says the value is shown; undefined for hex.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Field.display
   */
  display: FieldDisplay | undefined;
}

/**
 * One slot of an array, or the area itself.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element
 */
export interface ECFlashElement {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element.index */
  readonly index: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element.offset */
  readonly offset: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element.raw */
  readonly raw: Uint8Array;
  /**
   * A slot of a log whose first byte is erased: never written since the log was last cleared.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element.free
   */
  readonly free: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Element.fields */
  readonly fields: readonly ECFlashField[];
}

/**
 * One area of the flash data, as the review describes it and as the read holds it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area
 */
export interface ECFlashArea {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.address */
  address: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.size */
  size: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.label */
  label: string | undefined;
  /**
   * The row's type, as written in `format`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.format
   */
  format: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.meaning */
  meaning: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.note */
  note: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.confidence */
  confidence: string | undefined;
  /**
   * The code that writes and reads it: the evidence.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.writers
   */
  writers: string[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.readers */
  readers: string[];
  /**
   * One element per array slot; one for a scalar or a structure.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.elements
   */
  elements: ECFlashElement[];
  /**
   * Why the area could not be read as its type, when it could not.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.problem
   */
  problem: ECFlashProblem | undefined;
  /**
   * Every byte of the area is erased (0xFF).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.Area.erased
   */
  erased: boolean;
}

// MARK: - Types as the exporter writes them

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedEnum */
export interface ParsedEnum {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedEnum.members */
  readonly members: readonly EnumMember[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedEnum.size */
  readonly size: number;
}

/** One member of an enum: its name, its value and its comment. */
// @web-only upstream's tuple `(name: String, value: UInt64, comment: String?)`
export interface EnumMember {
  readonly name: string;
  readonly value: bigint;
  readonly comment: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField */
export interface ParsedField {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.offset */
  readonly offset: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.type */
  readonly type: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.count */
  readonly count: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.bits */
  readonly bits: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedField.comment */
  readonly comment: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedStruct */
export interface ParsedStruct {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedStruct.fields */
  readonly fields: readonly ParsedField[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.ParsedStruct.size */
  readonly size: number;
}

/**
 * A field line. Upstream's ICU pattern, its `\s`, `\d`, `.` and `$` written out as ICU means
 * them: Unicode white space, any script's decimal digits, anything but a line terminator, and
 * the end or a last line terminator.
 */
const FIELD_LINE = new RegExp(
  String.raw`^${ICU_SPACE}*(?:\/\* 0x([0-9A-Fa-f]+) \*\/ )?((?:struct |union |enum )?[A-Za-z_][A-Za-z0-9_ ]*?\**) ([A-Za-z_][A-Za-z0-9_]*)(\[(\p{Nd}+)\])?( : (\p{Nd}+))?;( \/\/ (${ICU_ANY}*))?${ICU_END}`,
  "u"
);
/** A function-pointer field line, `RET (*Name)(ARGS);`. */
const FUNCTION_POINTER_LINE = new RegExp(
  String.raw`^${ICU_SPACE}*(?:\/\* 0x([0-9A-Fa-f]+) \*\/ )?${ICU_ANY}*?\(\*${ICU_SPACE}*([A-Za-z_][A-Za-z0-9_]*)${ICU_SPACE}*(?:\[\p{Nd}+\])?\)${ICU_SPACE}*\(${ICU_ANY}*\);( \/\/ (${ICU_ANY}*))?${ICU_END}`,
  "u"
);

/** A little-endian number of up to eight bytes. */
function littleEndian(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let index = bytes.length - 1; index >= 0; index--) {
    value = ((value << 8n) | BigInt(bytes[index] ?? 0)) & 0xffff_ffff_ffff_ffffn;
  }
  return value;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder */
export const ECFlashDataDecoder = {
  /**
   * `    Name = 0xFC, // comment` lines of an exported enum.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.parseEnum
   */
  parseEnum(c: string, size: number): ParsedEnum | undefined {
    if (!c.includes("enum ")) return undefined;
    const members: EnumMember[] = [];
    for (const line of splitOmittingEmpty(c, "\n")) {
      const text = trimWhitespaces(line);
      const equals = text.indexOf(" = 0x");
      if (equals < 0) continue;
      const name = text.slice(0, equals);
      const rest = text.slice(equals + 5);
      const hex = /^[0-9A-Fa-f]*/u.exec(rest)?.[0] ?? "";
      if (hex.length === 0 || hex.length > 16) continue;
      const value = BigInt(`0x${hex}`);
      const slashes = rest.indexOf("// ");
      const comment = slashes < 0 ? undefined : trimWhitespaces(rest.slice(slashes + 3));
      members.push({ name, value, comment });
    }
    return members.length === 0 ? undefined : { members, size };
  },

  /**
   * `    /* 0x01 *\/ TYPE Name[N] : bits; // comment` lines of an exported structure. The offset
   * mark is missing on a one-byte type's lines (exporter 13): offset 0.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.parseStruct
   */
  parseStruct(c: string, size: number): ParsedStruct | undefined {
    if (!c.includes("struct ")) return undefined;
    const fields: ParsedField[] = [];
    for (const text of splitOmittingEmpty(c, "\n")) {
      // `RET (*Name)(ARGS);`: a function pointer, a field of its own.
      const pointer = FUNCTION_POINTER_LINE.exec(text);
      if (pointer?.[2] !== undefined) {
        const offset = pointer[1] === undefined ? 0 : (swiftInt(pointer[1], 16) ?? 0);
        fields.push({
          offset,
          type: "function pointer",
          name: pointer[2],
          count: undefined,
          bits: undefined,
          comment: pointer[4],
        });
        continue;
      }
      const match = FIELD_LINE.exec(text);
      if (match === null) continue;
      const offset = match[1] === undefined ? 0 : swiftInt(match[1], 16);
      const type = match[2];
      const name = match[3];
      if (offset === undefined || type === undefined || name === undefined) continue;
      fields.push({
        offset,
        type,
        name,
        count: match[5] === undefined ? undefined : swiftInt(match[5]),
        bits: match[7] === undefined ? undefined : swiftInt(match[7]),
        comment: match[9],
      });
    }
    return fields.length === 0 ? undefined : { fields, size };
  },

  /**
   * The width of a type in bytes: a structure's `/* size 0x… *\/`, or a builtin's; undefined
   * for an enum, whose width is the place it fills.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.width
   */
  width(type: string, types: ReadonlyMap<string, string>): number | undefined {
    const c = types.get(type);
    if (c !== undefined) {
      const found = /\/\* size 0x([0-9A-Fa-f]+) \*\//u.exec(c);
      return found?.[1] === undefined ? undefined : swiftInt(found[1], 16);
    }
    switch (type) {
      case "UINT8":
      case "INT8":
      case "uchar":
      case "char":
      case "byte":
      case "undefined1":
      case "BOOLEAN":
      case "CHAR8":
      case "uint8_t":
        return 1;
      case "UINT16":
      case "INT16":
      case "ushort":
      case "short":
      case "word":
      case "undefined2":
      case "CHAR16":
      case "uint16_t":
        return 2;
      case "UINT32":
      case "INT32":
      case "uint":
      case "int":
      case "dword":
      case "undefined4":
      case "uint32_t":
        return 4;
      case "UINT64":
      case "INT64":
      case "ulonglong":
      case "longlong":
      case "qword":
      case "undefined8":
      case "uint64_t":
        return 8;
      default:
        return undefined;
    }
  },

  // MARK: - Decoding

  /**
   * The areas the review lists, read from `bytes`: the chip read, from its first byte, so an
   * area's address is its offset in it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.decode
   */
  decode(
    records: ModuleRecords | undefined,
    types: ReadonlyMap<string, string>,
    bytes: Uint8Array,
    displays: ReadonlyMap<string, ReadonlyMap<string, FieldDisplay>> = new Map()
  ): ECFlashArea[] {
    const rows = records?.get("eflash_area")?.rows;
    if (rows === undefined) return [];
    const areas: ECFlashArea[] = [];
    for (const row of rows) {
      const cell = row.get("address");
      const address = cell === undefined ? undefined : ECFlashDataDecoder.address(cell);
      const size = RecordValue.intOf(row.get("size"));
      if (address === undefined || size === undefined) continue;
      const format = row.get("format");
      const area: ECFlashArea = {
        address,
        size,
        label: RecordValue.stringOf(row.get("label")),
        format: format === undefined ? "" : trimWhitespaces(RecordValue.text(format)),
        meaning: RecordValue.stringOf(row.get("meaning")),
        note: RecordValue.stringOf(row.get("note")),
        confidence: RecordValue.stringOf(row.get("confidence")),
        writers:
          RecordValue.arrayOf(row.get("writers"))?.map((each) => RecordValue.text(each)) ?? [],
        readers:
          RecordValue.arrayOf(row.get("readers"))?.map((each) => RecordValue.text(each)) ?? [],
        elements: [],
        problem: undefined,
        erased: false,
      };
      if (address < 0 || address + size > bytes.length) {
        area.problem = { kind: "pastTheEnd" };
        areas.push(area);
        continue;
      }
      const slice = bytes.slice(address, address + size);
      area.erased = slice.every((byte) => byte === 0xff);
      read(area, slice, types, displays);
      areas.push(area);
    }
    return areas.sort((a, b) => a.address - b.address);
  },

  /**
   * An address cell: `0x2B800`, or a label carrying the address (`EflashEventLog_2b800`,
   * `DAT_0002b800`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.address
   */
  address(value: RecordValue): number | undefined {
    const number = RecordValue.intOf(value);
    if (number !== undefined) return number;
    const found = /[0-9A-Fa-f]{4,}$/u.exec(RecordValue.text(value));
    return found === null ? undefined : swiftInt(found[0], 16);
  },

  /**
   * The member of `values` that `number` is, at `width` bytes: a member Ghidra keeps
   * sign-extended (`0xFFFFFFAA` for a byte's 0xAA) is that byte.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.member
   */
  member(values: ParsedEnum, number: bigint, width: number): EnumMember | undefined {
    const mask = width >= 8 ? 0xffff_ffff_ffff_ffffn : (1n << BigInt(Math.max(0, width) * 8)) - 1n;
    return values.members.find((member) => (member.value & mask) === number);
  },

  /**
   * The fields of type `name` read from `raw`: a structure's each, or the one value of an enum or
   * a builtin.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.fields
   */
  fields(name: string, raw: Uint8Array, types: ReadonlyMap<string, string>): ECFlashField[] {
    const defined = types.get(name);
    const parsed =
      defined === undefined ? undefined : ECFlashDataDecoder.parseStruct(defined, raw.length);
    if (parsed !== undefined) return ECFlashDataDecoder.fieldsOfStruct(parsed, raw, types);
    const number = littleEndian(raw);
    const item = plainField(name, name, number, undefined, undefined);
    const values =
      defined === undefined ? undefined : ECFlashDataDecoder.parseEnum(defined, raw.length);
    if (values !== undefined) {
      item.isEnum = true;
      const found = ECFlashDataDecoder.member(values, number, raw.length);
      if (found !== undefined) {
        item.member = found.name;
        item.memberComment = found.comment;
      }
    }
    return [item];
  },

  /**
   * The fields of a structure already parsed, read from `raw`. Bit fields at one offset follow
   * one another from bit 0 up; a field reaches the next offset, the last one the end; a value is
   * at most eight bytes, so a wider field (an array, a nested structure) shows its first eight.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECFlashDataDecoder.swift#ECFlashDataDecoder.fields
   */
  fieldsOfStruct(
    parsed: ParsedStruct,
    raw: Uint8Array,
    types: ReadonlyMap<string, string>
  ): ECFlashField[] {
    const fields: ECFlashField[] = [];
    const bitAt = new Map<number, number>();
    const offsets = [...new Set(parsed.fields.map((field) => field.offset))].sort((a, b) => a - b);
    for (const field of parsed.fields) {
      const next = offsets.find((offset) => offset > field.offset) ?? raw.length;
      const span = Math.min(next - field.offset, 8);
      if (span <= 0 || field.offset + span > raw.length) continue;
      let number = littleEndian(raw.subarray(field.offset, field.offset + span));
      if (field.bits !== undefined) {
        const shift = bitAt.get(field.offset) ?? 0;
        bitAt.set(field.offset, shift + field.bits);
        number = (number >> BigInt(shift)) & ((1n << BigInt(field.bits)) - 1n);
      }
      const item = plainField(field.name, field.type, number, field.bits, field.comment);
      const type = types.get(field.type);
      const values = type === undefined ? undefined : ECFlashDataDecoder.parseEnum(type, span);
      if (values !== undefined) {
        item.isEnum = true;
        const found = ECFlashDataDecoder.member(
          values,
          number,
          field.bits === undefined ? span : 8
        );
        if (found !== undefined) {
          item.member = found.name;
          item.memberComment = found.comment;
        }
      }
      fields.push(item);
    }
    return fields;
  },
};

function plainField(
  name: string,
  type: string,
  value: bigint,
  bits: number | undefined,
  comment: string | undefined
): ECFlashField {
  return {
    name,
    type,
    value,
    bits,
    comment,
    member: undefined,
    memberComment: undefined,
    isEnum: false,
    display: undefined,
  };
}

/** Reads an area's slots as `TYPE[N]` or `TYPE` says; an enum fills its place. */
function read(
  area: ECFlashArea,
  slice: Uint8Array,
  types: ReadonlyMap<string, string>,
  displays: ReadonlyMap<string, ReadonlyMap<string, FieldDisplay>>
): void {
  let name = area.format;
  let count: number | undefined;
  const open = name.indexOf("[");
  const close = name.indexOf("]");
  if (open >= 0 && close >= 0) {
    const number = open + 1 <= close ? swiftInt(name.slice(open + 1, close)) : undefined;
    if (number !== undefined) {
      count = number;
      name = trimWhitespaces(name.slice(0, open));
    }
  }
  const slots = count ?? 1;
  const known = ECFlashDataDecoder.width(name, types);
  if (!types.has(name) && known === undefined) {
    area.problem = { kind: "unknownType", name };
    return;
  }
  // Swift's integer division truncates toward zero.
  const width = known ?? Math.trunc(area.size / slots);
  if (!(width > 0)) {
    area.problem = { kind: "unknownType", name };
    return;
  }
  for (let index = 0; index < slots; index++) {
    const offset = index * width;
    if (offset + width > slice.length) break;
    const raw = slice.slice(offset, offset + width);
    const fields = ECFlashDataDecoder.fields(name, raw, types);
    for (const field of fields) field.display = displays.get(name)?.get(field.name);
    // A log's slot is free while its first byte is erased.
    const free = count !== undefined && raw[0] === 0xff;
    area.elements.push({
      index: count === undefined ? undefined : index,
      offset: area.address + offset,
      raw,
      free,
      fields,
    });
  }
}
