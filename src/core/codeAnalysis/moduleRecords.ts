import { AnalysisProfile, RecordStatus } from "@/core/codeAnalysis/analysisProfile";
import { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { JSONNumber, readJSON } from "@/core/codeAnalysis/json";
import type { AnalysisReading } from "@/core/codeAnalysis/models";
import {
  compareStrings,
  swiftDoubleDescription,
  swiftInt,
  trimWhitespaces,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * A review's records — the tables an analysis profile declares (`irq_map`, `host_commands`,
 * `ec_ram`, …) — as the review document carries them under `records`: each id a status, an
 * optional note and its rows. A record the review has not set is not there, and reads as
 * `unanswered`.
 *
 * The manifest keeps only each record's status (`AnalysisReading.records`): a list's marks and
 * the review's progress need nothing more, and the rows are read from the document by the panel
 * that shows them. Reading them from the store (`ContentStore.moduleRecords`) comes with the
 * mirror (G136).
 */

// MARK: - A value of a row

/**
 * One value of a record's row, as JSON has it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue
 */
export type RecordValue =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "int"; readonly value: bigint }
  | { readonly kind: "double"; readonly value: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "array"; readonly value: readonly RecordValue[] }
  | { readonly kind: "object"; readonly value: ReadonlyMap<string, RecordValue> }
  | { readonly kind: "null" };

/** A row of a record: each column's value, by the column's id. */
// @web-only upstream's `[String: RecordValue]`; a map, so a column named `constructor` is a column
export type RecordRow = ReadonlyMap<string, RecordValue>;

const sortedKeys = (map: ReadonlyMap<string, unknown>) => [...map.keys()].sort(compareStrings);

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue */
export const RecordValue = {
  string: (value: string): RecordValue => ({ kind: "string", value }),
  /** An `Int`: 64 bits, exact past 2^53. */
  int: (value: number | bigint): RecordValue => ({
    kind: "int",
    value: BigInt.asIntN(64, BigInt(value)),
  }),
  double: (value: number): RecordValue => ({ kind: "double", value }),
  bool: (value: boolean): RecordValue => ({ kind: "bool", value }),
  array: (value: readonly RecordValue[]): RecordValue => ({ kind: "array", value }),
  object: (value: ReadonlyMap<string, RecordValue>): RecordValue => ({ kind: "object", value }),
  null: { kind: "null" } as RecordValue,

  /**
   * The value parsed JSON holds. A number read with `readJSON`'s exact numbers is an `int` or a
   * `double` as Foundation's `NSNumber` is one: `4` an `int`, `4.0` and `1e2` a `double`, an
   * integer up to 2^64 − 1 an exact `Int` (past 2^63 − 1 its bit pattern: 18446744073709551615 is
   * −1), a longer one a `double`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.init
   * @upstream-differs a plain number — JSON read without exact numbers — has lost its spelling,
   * so a whole one is an `int` and any other a `double`
   */
  of(any: unknown): RecordValue {
    if (typeof any === "boolean") return RecordValue.bool(any);
    if (any instanceof JSONNumber) {
      return any.isFloatingPoint ? RecordValue.double(any.double) : RecordValue.int(any.int64);
    }
    if (typeof any === "number") {
      return Number.isSafeInteger(any) ? RecordValue.int(any) : RecordValue.double(any);
    }
    if (typeof any === "string") return RecordValue.string(any);
    if (Array.isArray(any)) return RecordValue.array(any.map((each) => RecordValue.of(each)));
    if (typeof any === "object" && any !== null) {
      return RecordValue.object(
        new Map(Object.entries(any).map(([key, each]) => [key, RecordValue.of(each)]))
      );
    }
    return RecordValue.null;
  },

  /**
   * The value as plain text: a string as it is, a number in decimal, a list joined with commas,
   * an object as `key value` pairs.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.text
   */
  text(value: RecordValue): string {
    switch (value.kind) {
      case "string":
        return value.value;
      case "int":
        return String(value.value);
      case "double":
        return swiftDoubleDescription(value.value);
      case "bool":
        return value.value ? "true" : "false";
      case "array":
        return value.value.map((each) => RecordValue.text(each)).join(", ");
      case "object":
        return sortedKeys(value.value)
          .map((key) => `${key} ${RecordValue.text(value.value.get(key) ?? RecordValue.null)}`)
          .join(", ");
      case "null":
        return "";
    }
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.string */
  stringOf(value: RecordValue | undefined): string | undefined {
    return value?.kind === "string" ? value.value : undefined;
  },

  /**
   * An integer, or a string that spells one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.int
   * @upstream-differs an integer past 2^53 comes back as the nearest number: what reads it is an
   * address or a size in a chip read, which a number holds exactly
   */
  intOf(value: RecordValue | undefined): number | undefined {
    if (value?.kind === "int") return Number(value.value);
    if (value?.kind === "string") return RecordValue.integer(value.value);
    return undefined;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.array */
  arrayOf(value: RecordValue | undefined): readonly RecordValue[] | undefined {
    return value?.kind === "array" ? value.value : undefined;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.object */
  objectOf(value: RecordValue | undefined): ReadonlyMap<string, RecordValue> | undefined {
    return value?.kind === "object" ? value.value : undefined;
  },

  /**
   * `0x1F` or `31`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordValue.integer
   */
  integer(text: string): number | undefined {
    const trimmed = trimWhitespaces(text);
    if (trimmed.toLowerCase().startsWith("0x")) return swiftInt(trimmed.slice(2), 16);
    return swiftInt(trimmed, 10);
  },

  /** Whether two values are the same (upstream's synthesized `Hashable`). */
  equals(a: RecordValue | undefined, b: RecordValue | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    switch (a.kind) {
      case "null":
        return b.kind === "null";
      case "array":
        return (
          b.kind === "array" &&
          a.value.length === b.value.length &&
          a.value.every((each, index) => RecordValue.equals(each, b.value[index]))
        );
      case "object":
        return b.kind === "object" && rowsEqual(a.value, b.value);
      default:
        return b.kind === a.kind && b.value === a.value;
    }
  },
};

/** Two rows, or two objects, with the same columns and the same values in them. */
function rowsEqual(a: ReadonlyMap<string, RecordValue>, b: ReadonlyMap<string, RecordValue>) {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (!RecordValue.equals(value, b.get(key))) return false;
  }
  return true;
}

// MARK: - The records

/**
 * One record as the review set it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.init
 */
export interface ModuleRecord {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.status */
  readonly status: RecordStatus;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.note */
  readonly note?: string | undefined;
  /**
   * What the review has not checked yet in the record.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.notChecked
   */
  readonly notChecked?: string | undefined;
  /**
   * A note per branch of the list, by the group column's value.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.branchNotes
   */
  readonly branchNotes: ReadonlyMap<string, string>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.rows */
  readonly rows: readonly RecordRow[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.Record.init */
export function moduleRecord(
  status: RecordStatus,
  options: Partial<Omit<ModuleRecord, "status">> = {}
): ModuleRecord {
  return {
    status,
    note: options.note,
    notChecked: options.notChecked,
    branchNotes: options.branchNotes ?? new Map(),
    rows: options.rows ?? [],
  };
}

/**
 * What changed in one record between two revisions, row by row by the record's key.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.init
 */
export interface RowChanges {
  /**
   * Key texts (`rowKey`) of rows only the new revision has.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.added
   */
  readonly added: readonly string[];
  /**
   * Key texts of rows both have, with different contents.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.changed
   */
  readonly changed: readonly string[];
  /**
   * Key texts of rows only the old revision has.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.removed
   */
  readonly removed: readonly string[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.statusChanged */
  readonly statusChanged: boolean;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges */
export const RowChanges = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.init */
  make(changes: Partial<RowChanges> = {}): RowChanges {
    return {
      added: changes.added ?? [],
      changed: changes.changed ?? [],
      removed: changes.removed ?? [],
      statusChanged: changes.statusChanged ?? false,
    };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.RowChanges.isEmpty */
  isEmpty(changes: RowChanges): boolean {
    return (
      changes.added.length === 0 &&
      changes.changed.length === 0 &&
      changes.removed.length === 0 &&
      !changes.statusChanged
    );
  },
};

/**
 * A JSON object: not an array, and not a number, which an exact read hands
 * back as a `JSONNumber` — upstream's `as? [String: Any]` takes neither.
 */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof JSONNumber);

/**
 * A review's records, by id.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords
 */
export class ModuleRecords {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.records */
  readonly records: ReadonlyMap<string, ModuleRecord>;

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.init */
  constructor(records: ReadonlyMap<string, ModuleRecord> = new Map()) {
    this.records = records;
  }

  /**
   * The records a review document carries; empty when it carries none, or is no JSON object. A
   * record whose status is not a word the app knows is left out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.of
   */
  static of(reviewDocument: Uint8Array | string): ModuleRecords {
    let object: unknown;
    try {
      object = readJSON(reviewDocument, { exactNumbers: true });
    } catch {
      return new ModuleRecords();
    }
    if (!isObject(object) || !isObject(object.records)) return new ModuleRecords();
    const records = new Map<string, ModuleRecord>();
    for (const [id, value] of Object.entries(object.records)) {
      if (!isObject(value) || typeof value.status !== "string") continue;
      const status = RecordStatus.of(value.status);
      if (status === undefined) continue;
      // `as? [[String: Any]]` and `as? [String: String]`: one element of another kind and the
      // whole is not read.
      const rows =
        Array.isArray(value.rows) && value.rows.every(isObject)
          ? value.rows.map(
              (row) =>
                new Map(Object.entries(row).map(([key, each]) => [key, RecordValue.of(each)]))
            )
          : [];
      const branches = value.branch_notes;
      const branchNotes =
        isObject(branches) && Object.values(branches).every((each) => typeof each === "string")
          ? new Map(Object.entries(branches as Record<string, string>))
          : new Map<string, string>();
      records.set(id, {
        status,
        note: typeof value.note === "string" ? value.note : undefined,
        notChecked: typeof value.not_checked === "string" ? value.not_checked : undefined,
        branchNotes,
        rows,
      });
    }
    return new ModuleRecords(records);
  }

  /**
   * Each record's status, as a reading keeps it; undefined when there is none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.statuses
   */
  get statuses(): Record<string, string> | undefined {
    if (this.records.size === 0) return undefined;
    return Object.fromEntries([...this.records].map(([id, record]) => [id, record.status]));
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.subscript */
  get(id: string): ModuleRecord | undefined {
    return this.records.get(id);
  }

  /**
   * Whether record `id` is answered: complete, or none with the reason.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.answered
   */
  answered(id: string): boolean {
    const record = this.records.get(id);
    return record === undefined ? false : RecordStatus.answers(record.status);
  }

  /**
   * The profile's gated table records not answered — partial ones included — in the profile's
   * order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.unanswered
   */
  unanswered(profile: AnalysisProfile): string[] {
    return profile.records
      .filter((record) => record.unansweredGate && record.columns.length > 0)
      .filter((record) => !this.answered(record.id))
      .map((record) => record.id);
  }

  // MARK: - Revisions compared

  /**
   * The records that differ between `old` and `new`, by the key `profile` gives each; a record
   * with no change is left out. A record the profile does not declare is compared by its whole
   * rows.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.diff
   */
  static diff(
    old: ModuleRecords,
    updated: ModuleRecords,
    profile: AnalysisProfile
  ): Map<string, RowChanges> {
    const answer = new Map<string, RowChanges>();
    const ids = new Set([...old.records.keys(), ...updated.records.keys()]);
    for (const id of ids) {
      const key = profile.records.find((record) => record.id === id)?.key ?? [];
      const before = old.records.get(id);
      const after = updated.records.get(id);
      const keyed = (rows: readonly RecordRow[]) => {
        const byKey = new Map<string, RecordRow>();
        for (const row of rows) byKey.set(ModuleRecords.rowKey(row, key), row);
        return byKey;
      };
      const a = keyed(before?.rows ?? []);
      const b = keyed(after?.rows ?? []);
      const changes = RowChanges.make({
        added: [...b.keys()].filter((each) => !a.has(each)).sort(compareStrings),
        removed: [...a.keys()].filter((each) => !b.has(each)).sort(compareStrings),
        changed: [...b.keys()]
          .filter((each) => {
            const was = a.get(each);
            const now = b.get(each);
            return was !== undefined && now !== undefined && !rowsEqual(was, now);
          })
          .sort(compareStrings),
        statusChanged: (before?.status ?? "unanswered") !== (after?.status ?? "unanswered"),
      });
      if (!RowChanges.isEmpty(changes)) answer.set(id, changes);
    }
    return answer;
  }

  /**
   * A row's key as text, `column value` pairs in the key's order: `irq 4`,
   * `ports 62/66, cmd 0x80, mode normal`. A record without a key is keyed by the whole row.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ModuleRecords.rowKey
   */
  static rowKey(row: RecordRow, key: readonly string[]): string {
    if (key.length === 0) {
      return sortedKeys(row)
        .map((column) => `${column} ${RecordValue.text(row.get(column) ?? RecordValue.null)}`)
        .join(", ");
    }
    const pairs: string[] = [];
    for (const column of key) {
      const value = row.get(column);
      if (value === undefined || value.kind === "null") continue;
      pairs.push(`${column} ${RecordValue.text(value)}`);
    }
    return pairs.join(", ");
  }
}

// MARK: - The gate

/** The profile `recordsAnswered` judges a reading by: the one it names, or UEFI's. */
export function analysisProfileOf(reading: AnalysisReading): AnalysisProfile {
  return analysisProfileNamed(reading) ?? AnalysisProfile.uefi;
}

/**
 * The profile the reading names — its current version when the stamp names an older one — or
 * UEFI's for a reading made before profiles were recorded; undefined for a stamp of an id the
 * catalogue does not have.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#AnalysisReading.analysisProfile
 */
export function analysisProfileNamed(reading: AnalysisReading): AnalysisProfile | undefined {
  if (reading.profile === undefined) return AnalysisProfile.uefi;
  const named = AnalysisProfile.named(reading.profile);
  if (named !== undefined) return named;
  const id = reading.profile.split("@").find((part) => part.length > 0);
  return AnalysisProfile.catalogue.find((profile) => profile.id === id);
}

/**
 * The `records_answered` gate as a publish reports it: never a refusal.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.init
 */
export interface RecordsGate {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.passed */
  readonly passed: boolean;
  /**
   * Gated records with no answer at all.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.unanswered
   */
  readonly unanswered: readonly string[];
  /**
   * Gated records the review has begun and not finished: `partial` does not pass the gate.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.partial
   */
  readonly partial: readonly string[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate */
export const RecordsGate = {
  /**
   * The gate for `statuses` (id → status) under `profile`; undefined for a profile without the
   * gate. Only records with a table count: the UEFI profile's interfaces have their own answer.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.of
   */
  of(
    profile: AnalysisProfile,
    statuses: Readonly<Record<string, string>>
  ): RecordsGate | undefined {
    if (!profile.gates.some((gate) => gate.id === "records_answered")) return undefined;
    const unanswered: string[] = [];
    const partial: string[] = [];
    for (const record of profile.records) {
      if (!record.unansweredGate || record.columns.length === 0) continue;
      const raw = Object.hasOwn(statuses, record.id) ? statuses[record.id] : undefined;
      const status = (raw === undefined ? undefined : RecordStatus.of(raw)) ?? "unanswered";
      if (status === "partial") partial.push(record.id);
      else if (!RecordStatus.answers(status)) unanswered.push(record.id);
    }
    return { passed: unanswered.length === 0 && partial.length === 0, unanswered, partial };
  },

  /**
   * The gate of a stored revision, by the profile it was published under.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#RecordsGate.of
   */
  ofReading(reading: AnalysisReading): RecordsGate | undefined {
    const profile = analysisProfileNamed(reading);
    return profile === undefined ? undefined : RecordsGate.of(profile, reading.records ?? {});
  },
};

/** A review document's `types` list, or undefined when the document is not an object. */
function reviewTypeList(document: Uint8Array): Record<string, unknown>[] | undefined {
  const root = readJSON(document, { exactNumbers: true });
  if (!isObject(root)) return undefined;
  return Array.isArray(root.types) && root.types.every(isObject)
    ? (root.types as Record<string, unknown>[])
    : [];
}

/**
 * How a review document says each field's value is shown, by type and field; undefined when it
 * is not a review document.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ContentStore.reviewDisplays
 * @upstream-differs read from the document's bytes, which the store's own method and a page,
 * over the tools' seam, both hand over
 */
export function reviewDisplaysIn(
  document: Uint8Array
): Record<string, Record<string, FieldDisplay>> | undefined {
  const types = reviewTypeList(document);
  if (types === undefined) return undefined;
  const all: Record<string, Record<string, FieldDisplay>> = {};
  for (const item of types) {
    const name = item.name;
    const display = item.display;
    if (typeof name !== "string" || !isObject(display)) continue;
    for (const [field, value] of Object.entries(display)) {
      if (!isObject(value)) continue;
      const parsed = FieldDisplay.fromJSON(value);
      if (parsed === undefined) continue;
      all[name] ??= {};
      all[name][field] = parsed;
    }
  }
  return all;
}

/**
 * The C of every type a review document defines, by name; undefined when it is not a review
 * document.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ContentStore.reviewTypes
 * @upstream-differs read from the document's bytes, which the store's own method and a page,
 * over the tools' seam, both hand over
 */
export function reviewTypesIn(document: Uint8Array): Record<string, string> | undefined {
  const types = reviewTypeList(document);
  if (types === undefined) return undefined;
  const all: Record<string, string> = {};
  for (const item of types) {
    if (typeof item.name === "string" && typeof item.c === "string") all[item.name] = item.c;
  }
  return all;
}
