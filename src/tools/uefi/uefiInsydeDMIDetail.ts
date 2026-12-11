import { hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import type { ImageReader } from "@/firmware/imageReader";
import { isFileSpace } from "@/firmware/uefi/byteSpace";
import {
  type InsydeDMIRecord,
  insydeDMIAreaOfRow,
  insydeFieldMeaning,
  insydeFields,
  insydeFieldsWithoutOneCurrent,
  insydeRecordBody,
  insydeRecordIsCurrent,
  insydeRecordOf,
  insydeRecordValue,
  insydeText,
} from "@/firmware/uefi/insydeDmiStore";
import { displayName, flattened, nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";
import {
  cell,
  type DetailCell,
  type DetailField,
  type DetailTable,
  field,
} from "@/tools/toolDetail";
import { dmiEntriesTable, dmiEntryRows, dmiFindings } from "@/tools/uefi/uefiDMIEntries";

/**
 * What the details say of InsydeH2O's `$DMI` store (`insydeDmiStore.ts`): the values it writes
 * over the firmware's SMBIOS tables, each a way to the record it is read from, then every record,
 * each a way to its row. A store with no record says so: the firmware then keeps the values of
 * its own tables.
 *
 * A row keeps only its place, so the store is read again from the file on each selection.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail
 */

/**
 * The kinds this reads.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.reads
 */
export const readsInsydeDMI = (kind: string): boolean => kind === "insydeDMIStore";

const hexByte = (value: number): string => hexNumber(value, { digits: 2 });

/** What a record writes, in words; "Unknown" for a field the list does not name. */
const meaningText = (record: InsydeDMIRecord): string =>
  insydeFieldMeaning(record.type, record.field)?.text ?? L("Unknown");

/**
 * The values the store writes, then its records.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.build
 */
export function insydeDMIDetail(
  node: UEFINode,
  reader: ImageReader
): { fields: DetailField[]; tables: DetailTable[] } {
  if (!isFileSpace(node.space) || !readsInsydeDMI(node.kind)) return { fields: [], tables: [] };
  const area = insydeDMIAreaOfRow(node, reader);
  if (area === undefined) return { fields: [], tables: [] };
  if (area.records.length === 0) {
    return {
      fields: [
        field(L("Records"), L("None. The firmware keeps the values of its own SMBIOS tables.")),
      ],
      tables: [],
    };
  }
  const all = flattened(node);
  const fields: DetailField[] = [
    field(
      L("Records"),
      L(
        "%1$@, in force %2$@",
        `${area.records.length}`,
        `${area.records.filter(insydeRecordIsCurrent).length}`
      )
    ),
  ];
  const unmarked = insydeFieldsWithoutOneCurrent(area).map((name) => name.text);
  if (unmarked.length > 0) {
    fields.push(
      ...dmiFindings([
        {
          text: L(
            "No single record is marked in force for: %1$@. The value shown is the last record's.",
            unmarked.join(", ")
          ),
          isProblem: false,
        },
      ])
    );
  }
  // A value's link goes to the record it is read from: the record is the row, there is no row
  // for the value alone.
  const rows = dmiEntryRows(insydeFields(area), reader).map((row) => {
    const record = area.records.find((one) => {
      const body = insydeRecordBody(one);
      return body.start === row.source?.start && body.end === row.source?.end;
    });
    return record === undefined ? row : { ...row, source: record.range };
  });
  const entries = dmiEntriesTable(rows, all);
  const records: DetailTable = {
    title: L("Records"),
    symbol: "list.bullet.rectangle",
    columns: [L("Offset"), L("Type"), L("Offset in structure"), L("State"), L("Field"), L("Value")],
    rows: area.records.map((record) => {
      const value = insydeRecordValue(record, reader) ?? "";
      return [
        cell(hexNumber(record.range.start)),
        cell(`${record.type}`),
        cell(hexByte(record.field)),
        insydeRecordState(record),
        cell(meaningText(record)),
        cell(value.length === 0 ? "—" : value),
      ];
    }),
    rowTargets: area.records.map((record) => {
      const row = all.find((one) => {
        if (one.kind !== "insydeDMIRecord") return false;
        const range = nodeRange(one);
        return range.start === record.range.start && range.end === record.range.end;
      });
      return row === undefined ? undefined : { kind: "node", path: row.id };
    }),
    linkColumn: 0,
  };
  return { fields, tables: [entries, records] };
}

/**
 * A record: the structure, the field, the third byte, the length and the value.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.recordFields
 */
export function insydeDMIRecordFields(node: UEFINode, reader: ImageReader): DetailField[] {
  const record = insydeRecordOf(node, reader);
  if (record === undefined) return [];
  const value = insydeRecordValue(record, reader) ?? "";
  return [
    field(L("SMBIOS type"), `${record.type}`),
    field(L("Offset in structure"), hexByte(record.field)),
    field(L("Field"), meaningText(record)),
    field(L("Flag"), hexByte(record.flag)),
    field(L("State"), insydeRecordState(record).text),
    field(L("Length"), hexNumber(record.range.end - record.range.start)),
    field(L("Value"), value.length === 0 ? "—" : value),
  ];
}

/**
 * `Insyde DMI · BOHB-WAX9 · 7WFPM21A08001740`: the store's name, the product name and the system
 * serial it writes; `Insyde DMI · empty` for a store with no record.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.row
 * @upstream-differs the panel holds no bytes, so the worker reads the text
 */
export function insydeDMIRowText(node: UEFINode, reader: ImageReader): string {
  const area = insydeDMIAreaOfRow(node, reader);
  const name = displayName(node);
  if (area === undefined) return name;
  if (area.records.length === 0) return L("%1$@ · %2$@", name, L("empty"));
  return [insydeText(area, 1, 0x05, reader), insydeText(area, 1, 0x07, reader)]
    .filter((part): part is string => part !== undefined)
    .reduce((row, part) => L("%1$@ · %2$@", row, part), name);
}

/**
 * Whether a record is in force: FF in its third byte, or 00 once a later record of its field
 * replaced it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.state
 */
export function insydeRecordState(record: InsydeDMIRecord): DetailCell {
  switch (record.flag) {
    case 0xff:
      return cell(L("In force"), "yes");
    case 0x00:
      return cell(L("Replaced"));
    default:
      return cell(hexByte(record.flag));
  }
}

/**
 * Whether the row of `node` is a record a later one replaced: the tree draws it grey, as it does
 * empty space.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.isReplaced
 */
export const insydeRecordIsReplaced = (node: UEFINode, reader: ImageReader): boolean =>
  insydeRecordOf(node, reader)?.flag === 0x00;

/**
 * `Board version = M1050`: the field a record writes and its value.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.recordRow
 * @upstream-differs the panel holds no bytes, so the worker reads the text
 */
export function insydeDMIRecordRowText(node: UEFINode, reader: ImageReader | undefined): string {
  const record = reader === undefined ? undefined : insydeRecordOf(node, reader);
  const value =
    record === undefined || reader === undefined ? undefined : insydeRecordValue(record, reader);
  if (value === undefined) return displayName(node);
  return L("%1$@ = %2$@", displayName(node), value.length === 0 ? "—" : value);
}
