import { LocalizedText } from "@/core/localization/localization";
import type { ImageRange, ImageReader } from "@/firmware/imageReader";
import { type DMIField, dmiFieldText } from "@/firmware/uefi/dmiField";
import type { Parser } from "@/firmware/uefi/parserState";
import { madeUpName, makeNode, makeSpan, namedBy, type UEFINode } from "@/firmware/uefi/uefiNode";

/**
 * InsydeH2O's `$DMI` store, where the firmware keeps the values written over its own SMBIOS
 * tables (`UEFI_IMAGE_FORMAT.md` §9): the serial numbers, the UUID, the model, the SKU. The range
 * the flash device map names `SMBIOS Update`; found by its content all the same, on a 4 KiB
 * boundary of the padding inside the BIOS region, as Panasonic's area is.
 *
 * ```
 * 0x00  "$DMI"
 * 0x04  records, back to back:
 *       u8  SMBIOS structure type
 *       u8  the field's offset in the structure
 *       u8  FF the record in force, 00 one a later record replaced
 *       u16 the record's length, these five bytes included
 *       the value: a string without its NUL, or the field's bytes
 * then  FF to the end of the store
 * ```
 *
 * Read off five boards: two Huawei (H98M, DA0H9RMBAF0), an Acer Swift SF314-57 (Floris Yebisu)
 * and a Schenker Slim15; Lenovo, Acer and Floris boards keep the store with no record in it. No
 * checksum: every record and the tail held with none.
 *
 * The store is a log. Flash turns bits from 1 to 0 without an erase, so a field is written again
 * by appending a record, its third byte left FF, and clearing the third byte of the record it
 * replaces to 00. On every store read each field has exactly one record with FF, its last; the
 * earlier ones read 00. That the firmware reads the FF record is what the log implies, not
 * something checked against a running machine's tables.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.init
 */
export interface InsydeDMIArea {
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.offset */
  readonly offset: number;
  /**
   * The records, in file order.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.records
   */
  readonly records: readonly InsydeDMIRecord[];
}

/**
 * One record: a value for one field of one SMBIOS structure.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.init
 */
export interface InsydeDMIRecord {
  /**
   * The SMBIOS structure type: 1 the system, 2 the board, 3 the chassis, 11 the OEM strings.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.type
   */
  readonly type: number;
  /**
   * The field's offset in the structure, as SMBIOS lays it out; for the OEM strings what it
   * counts is not known.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.field
   */
  readonly field: number;
  /**
   * The third byte: FF while the record is in force, 00 once a later record of the same field
   * replaced it.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.flag
   */
  readonly flag: number;
  /**
   * From the record's first byte to the end its length gives.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.range
   */
  readonly range: ImageRange;
}

/**
 * The store sits on a 4 KiB boundary of the file.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.alignment
 */
export const INSYDE_DMI_ALIGNMENT = 0x1000;

/** @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.signature */
export const INSYDE_DMI_SIGNATURE: readonly number[] = Array.from("$DMI", (character) =>
  character.charCodeAt(0)
);

/**
 * How much of the store, from the signature, must be its records and then FF: the flash device
 * map gives the H98M's store 4 KiB, and every store read has at least that much behind its
 * signature.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.minimumSize
 */
export const INSYDE_DMI_MINIMUM_SIZE = 0x1000;

/** @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.recordHeaderSize */
const RECORD_HEADER_SIZE = 5;

/**
 * Whether the record is the one in force: its flag still FF.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.isCurrent
 */
export const insydeRecordIsCurrent = (record: InsydeDMIRecord): boolean => record.flag === 0xff;

/** @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.header */
export const insydeRecordHeader = (record: InsydeDMIRecord): ImageRange => ({
  start: record.range.start,
  end: record.range.start + RECORD_HEADER_SIZE,
});

/** @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.body */
export const insydeRecordBody = (record: InsydeDMIRecord): ImageRange => ({
  start: record.range.start + RECORD_HEADER_SIZE,
  end: record.range.end,
});

/**
 * Whether the value is the system's UUID: 16 bytes, not a string.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.Record.isUUID
 */
export const insydeRecordIsUUID = (record: InsydeDMIRecord): boolean =>
  record.type === 1 && record.field === 0x08 && record.range.end - record.range.start === 16 + 5;

/**
 * From the signature to the end of the last record.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.range
 */
export function insydeDMIRange(area: InsydeDMIArea): ImageRange {
  const last = area.records[area.records.length - 1];
  return { start: area.offset, end: last?.range.end ?? area.offset + INSYDE_DMI_SIGNATURE.length };
}

// MARK: - What a record holds

/**
 * The SMBIOS field a record writes, by its structure type and offset; nothing for one this list
 * does not name.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.meaning
 */
export function insydeFieldMeaning(type: number, field: number): LocalizedText | undefined {
  if (type === 11) return LocalizedText.of("OEM string");
  switch ((type << 8) | field) {
    case 0x0004:
      return LocalizedText.of("BIOS vendor");
    case 0x0005:
      return LocalizedText.of("BIOS version");
    case 0x0008:
      return LocalizedText.of("BIOS release date");
    case 0x0104:
      return LocalizedText.of("System manufacturer");
    case 0x0105:
      return LocalizedText.of("Product name");
    case 0x0106:
      return LocalizedText.of("System version");
    case 0x0107:
      return LocalizedText.of("System serial number");
    case 0x0108:
      return LocalizedText.of("UUID");
    case 0x0119:
      return LocalizedText.of("SKU");
    case 0x011a:
      return LocalizedText.of("Product family");
    case 0x0204:
      return LocalizedText.of("Board manufacturer");
    case 0x0205:
      return LocalizedText.of("Board name");
    case 0x0206:
      return LocalizedText.of("Board version");
    case 0x0207:
      return LocalizedText.of("Board serial number");
    case 0x0208:
      return LocalizedText.of("Board asset tag");
    case 0x0304:
      return LocalizedText.of("Chassis manufacturer");
    case 0x0306:
      return LocalizedText.of("Chassis version");
    case 0x0307:
      return LocalizedText.of("Chassis serial number");
    case 0x0308:
      return LocalizedText.of("Chassis asset tag");
    // At 0x15 only in a chassis structure that lists no contained elements, as the boards read
    // do.
    case 0x0315:
      return LocalizedText.of("Chassis SKU");
    default:
      return undefined;
  }
}

const hexByte = (value: number): string => `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * What a record is called: the field it writes, or its structure type and offset where the field
 * is not one this list names.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.name
 */
export const insydeRecordName = (record: Pick<InsydeDMIRecord, "type" | "field">): LocalizedText =>
  insydeFieldMeaning(record.type, record.field) ??
  LocalizedText.of("Type %1$@, offset %2$@", `${record.type}`, hexByte(record.field));

/**
 * The record's value as one field of its own bytes: the UUID as SMBIOS stores one, anything
 * else as text.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.field
 */
export const insydeRecordField = (record: InsydeDMIRecord): DMIField => ({
  name: insydeRecordName(record),
  range: insydeRecordBody(record),
  encoding: insydeRecordIsUUID(record) ? "smbiosUUID" : "ascii",
});

/**
 * The record a row of the tree is, read back from its header and body.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.record
 */
export function insydeRecordOf(node: UEFINode, reader: ImageReader): InsydeDMIRecord | undefined {
  if (node.kind !== "insydeDMIRecord") return undefined;
  const header = reader.bytes(node.header);
  if (header === undefined || header.length !== RECORD_HEADER_SIZE) return undefined;
  return {
    type: header[0] as number,
    field: header[1] as number,
    flag: header[2] as number,
    range: { start: node.header.start, end: node.body.end },
  };
}

/**
 * A record's value: the UUID as SMBIOS stores one, anything else as text; nothing where its
 * bytes are not there.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.value
 */
export function insydeRecordValue(
  record: InsydeDMIRecord,
  reader: ImageReader
): string | undefined {
  const bytes = reader.bytes(insydeRecordBody(record));
  return bytes === undefined
    ? undefined
    : dmiFieldText(bytes, insydeRecordIsUUID(record) ? "smbiosUUID" : "ascii");
}

/**
 * The records of each field, in the order each field first appears.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.byField
 */
function byField(area: InsydeDMIArea): InsydeDMIRecord[][] {
  const held = new Map<number, InsydeDMIRecord[]>();
  for (const record of area.records) {
    const key = (record.type << 8) | record.field;
    const list = held.get(key);
    if (list === undefined) held.set(key, [record]);
    else list.push(record);
  }
  return [...held.values()];
}

/**
 * The record of a field in force: the one whose flag is still FF, or the last where no record or
 * more than one has it — a log the tool left half written, which no dump read shows.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.current
 */
function currentOf(records: readonly InsydeDMIRecord[]): InsydeDMIRecord | undefined {
  const current = records.filter(insydeRecordIsCurrent);
  return current.length === 1 ? current[0] : records[records.length - 1];
}

/**
 * One value per field the store writes, in the order each first appears, each read from the
 * record in force.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.fields
 */
export const insydeFields = (area: InsydeDMIArea): DMIField[] =>
  byField(area)
    .map(currentOf)
    .filter((record): record is InsydeDMIRecord => record !== undefined)
    .map(insydeRecordField);

/**
 * The fields whose records do not mark one record in force: none, or more than one, with FF.
 * Their value is read from the last record.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.fieldsWithoutOneCurrent
 */
export const insydeFieldsWithoutOneCurrent = (area: InsydeDMIArea): LocalizedText[] =>
  byField(area)
    .filter((records) => records.filter(insydeRecordIsCurrent).length !== 1)
    .map((records) => insydeRecordName(records[0] as InsydeDMIRecord));

/**
 * The value of the record in force of `field` of structure `type`, as text; nothing where none
 * writes it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.text
 */
export function insydeText(
  area: InsydeDMIArea,
  type: number,
  field: number,
  reader: ImageReader
): string | undefined {
  const record = currentOf(area.records.filter((one) => one.type === type && one.field === field));
  if (record === undefined) return undefined;
  const text = insydeRecordValue(record, reader);
  return text === undefined || text.length === 0 ? undefined : text;
}

/**
 * The records chained after the signature in `bytes`, whose first byte lies at `offset` in the
 * file, up to the end of `bytes` — or, with `stopAtFF`, to the first byte FF where the next would
 * start: where the chain stopped, and nothing when a record's length breaks it.
 */
function chain(
  bytes: Uint8Array,
  offset: number,
  stopAtFF: boolean
): { readonly records: InsydeDMIRecord[]; readonly end: number } | undefined {
  const records: InsydeDMIRecord[] = [];
  let at = INSYDE_DMI_SIGNATURE.length;
  while (at < bytes.length && !(stopAtFF && bytes[at] === 0xff)) {
    if (!stopAtFF && at + RECORD_HEADER_SIZE > bytes.length) break;
    if (at + RECORD_HEADER_SIZE > bytes.length) return undefined;
    const length = (bytes[at + 3] as number) | ((bytes[at + 4] as number) << 8);
    if (length < RECORD_HEADER_SIZE || at + length > bytes.length) return undefined;
    const start = offset + at;
    records.push({
      type: bytes[at] as number,
      field: bytes[at + 1] as number,
      flag: bytes[at + 2] as number,
      range: { start, end: start + length },
    });
    at += length;
  }
  return { records, end: at };
}

/**
 * The records of a store row read back from the file: they chain from the signature to the end
 * of the row, and nothing has to follow them.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.area
 */
export function insydeDMIAreaOfRow(node: UEFINode, reader: ImageReader): InsydeDMIArea | undefined {
  const range = { start: node.header.start, end: node.body.end };
  const bytes = reader.bytes(range);
  if (bytes === undefined || !INSYDE_DMI_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    return undefined;
  }
  const read = chain(bytes, range.start, false);
  return read === undefined ? undefined : { offset: range.start, records: read.records };
}

// MARK: - Finding it

/**
 * The store at `offset`, when it opens with the signature, its records chain from there — each
 * at least its header long and ending inside the store's first 4 KiB — up to a byte FF where the
 * next record would start, and everything from there to 4 KiB past the signature is FF. A store
 * with no record, the signature and FF, is one too: the firmware keeps it so on most boards.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#InsydeDMIArea.read
 */
export function readInsydeDMIArea(
  offset: number,
  end: number,
  reader: ImageReader
): InsydeDMIArea | undefined {
  if (offset % INSYDE_DMI_ALIGNMENT !== 0 || offset + INSYDE_DMI_MINIMUM_SIZE > end) {
    return undefined;
  }
  const bytes = reader.bytesAt(offset, INSYDE_DMI_MINIMUM_SIZE);
  if (
    bytes === undefined ||
    bytes.length < INSYDE_DMI_MINIMUM_SIZE ||
    !INSYDE_DMI_SIGNATURE.every((byte, index) => bytes[index] === byte)
  ) {
    return undefined;
  }
  const read = chain(bytes, offset, true);
  if (read === undefined) return undefined;
  for (let at = read.end; at < bytes.length; at += 1) if (bytes[at] !== 0xff) return undefined;
  return { offset, records: read.records };
}

/**
 * `nodes` with every `$DMI` store read out of the padding it lies in, as a row with a row per
 * record — on a 4 KiB boundary of the file. The padding is the range the flash device map names
 * `SMBIOS Update` where it has one, plain padding otherwise.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#Parser.readingInsydeDMIStores
 */
export function readingInsydeDMIStores(
  parser: Parser,
  nodes: readonly UEFINode[],
  emptyByte: number
): UEFINode[] {
  return nodes.map((node): UEFINode => {
    if (node.kind !== "padding" && node.kind !== "flashDeviceMapRegion") return node;
    if (node.children.length > 0) {
      return { ...node, children: readingInsydeDMIStores(parser, node.children, emptyByte) };
    }
    if (node.isErased) return node;
    const body = node.body;
    const step = INSYDE_DMI_ALIGNMENT;
    const found: InsydeDMIArea[] = [];
    let at = Math.ceil(body.start / step) * step;
    while (at + INSYDE_DMI_MINIMUM_SIZE <= body.end) {
      const signature = parser.reader.bytesAt(at, 4);
      const area =
        signature !== undefined &&
        INSYDE_DMI_SIGNATURE.every((byte, index) => signature[index] === byte)
          ? readInsydeDMIArea(at, body.end, parser.reader)
          : undefined;
      if (area === undefined) {
        at += step;
      } else {
        found.push(area);
        at += INSYDE_DMI_MINIMUM_SIZE;
      }
    }
    if (found.length === 0) return node;
    const rows: UEFINode[] = [];
    let claimed = body.start;
    for (const area of found) {
      rows.push(...parser.padding(claimed, area.offset, emptyByte));
      rows.push(insydeDMIRow(area));
      claimed = insydeDMIRange(area).end;
    }
    return { ...node, children: [...rows, ...parser.padding(claimed, body.end, emptyByte)] };
  });
}

/**
 * The store's row: a row per record, named by the field it writes — the row says the value
 * beside the name, the details the structure type, the offset and the rest of the header.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/InsydeDMIStore.swift#Parser.insydeDMIRow
 */
export function insydeDMIRow(area: InsydeDMIArea): UEFINode {
  const row = makeSpan({
    kind: "insydeDMIStore",
    ...madeUpName("Insyde DMI"),
    range: insydeDMIRange(area),
  });
  row.isFixed = true;
  row.children = area.records.map((record) =>
    makeNode({
      kind: "insydeDMIRecord",
      subtype: record.type,
      ...namedBy(insydeRecordName(record)),
      header: insydeRecordHeader(record),
      body: insydeRecordBody(record),
      isFixed: true,
    })
  );
  return row;
}
