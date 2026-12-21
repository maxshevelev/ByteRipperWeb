import {
  AnalysisProfile,
  type ColumnKind,
  type ProfileColumn,
  ProfileRecord,
  type RecordStatus,
} from "@/core/codeAnalysis/analysisProfile";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import {
  type ECRegisterPin,
  ecRegisterPinIsInference,
} from "@/core/codeAnalysis/ecRegisterRegistry";
import { ModuleRecords, type RecordRow, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { L } from "@/core/localization/localization";

/**
 * A branch of a grouped record: a value of its `groupBy` column, its words, and its rows.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group
 */
export interface CodeRecordGroup {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.value */
  readonly value: string;
  /**
   * The value's short name, empty when the profile gives none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.title
   */
  readonly title: string;
  /**
   * What the branch's row reads: "62/66  ACPI EC", "Enabled", "Channel A".
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.label
   */
  readonly label: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.summary */
  readonly summary: string | undefined;
  /**
   * The review's note for the branch, in the review's words.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.note
   */
  readonly note: string | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.Group.rows */
  readonly rows: readonly RecordRow[];
}

/** Finder's order: case ignored, digits read as numbers. */
const collator = new Intl.Collator(undefined, { numeric: true });

/**
 * `localizedStandardCompare`.
 *
 * @upstream-differs `Intl.Collator` with numeric order, which is what Foundation's standard
 * comparison does
 */
function standardCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

/** `String(format: "0x%02X", number)`: a negative number as its 64-bit pattern, as Swift's is. */
function hex2(number: number): string {
  const bits = number < 0 ? BigInt.asUintN(64, BigInt(number)) : BigInt(number);
  return `0x${bits.toString(16).toUpperCase().padStart(2, "0")}`;
}

/** `trimmingCharacters(in: .whitespaces)`: spaces and tabs, not line ends. */
export function trimSpaces(text: string): string {
  return text.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, "");
}

/** `localizedCaseInsensitiveContains`. */
function containsIgnoringCase(text: string, query: string): boolean {
  return text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

/** A code or data address as the code writes it; nothing for a number no address can be. */
function addressText(number: number): string | undefined {
  if (number < 0) return undefined;
  return new CodeAddress(BigInt(number)).description;
}

const LINK_KINDS: readonly ColumnKind[] = ["code", "data", "ref"];

/**
 * The words and the order of a module record's rows, apart from how they are drawn: a row's key
 * and label as the list writes them, a value as its column writes it, the rows in key order, the
 * branches of a grouped record, what a filter keeps, and the review's note read in its parts.
 *
 * `CodeRecordSectionView` draws what this says; a test reaches the rules without a window.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection
 */
export class CodeRecordSection {
  /**
   * The chip's package pins by bit name (`GPF0`), from the register registry: a GPIO row's key
   * carries its pin, `GPF0(85)`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.pins
   */
  pins: ReadonlyMap<string, ECRegisterPin>;

  /**
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.profile
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.record
   */
  readonly profile: AnalysisProfile | undefined;
  readonly record: ProfileRecord | undefined;

  constructor(
    profile: AnalysisProfile | undefined,
    record: ProfileRecord | undefined,
    pins: ReadonlyMap<string, ECRegisterPin> = new Map()
  ) {
    this.profile = profile;
    this.record = record;
    this.pins = pins;
  }

  private column(id: string): ProfileColumn | undefined {
    return this.record === undefined ? undefined : ProfileRecord.column(this.record, id);
  }

  /**
   * The status line: what the review has done with the record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.statusText
   */
  static statusText(status: RecordStatus, note: string | undefined): string {
    switch (status) {
      case "unanswered":
        return L("Not answered yet.");
      case "partial":
        return L("Review continues.");
      case "complete":
        return L("Complete.");
      case "none":
        return L("None: %1$@", note ?? "");
    }
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.columns */
  get columns(): readonly ProfileColumn[] {
    return this.record?.columns ?? [];
  }

  /**
   * The column that says what a row does, by record: its first sentence is the label a row
   * without one shows, and the details' sentence.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.mainColumn
   */
  get mainColumn(): ProfileColumn | undefined {
    for (const id of ["effect", "purpose", "meaning", "function", "device"]) {
      const column = this.column(id);
      if (column !== undefined) return column;
    }
    return undefined;
  }

  /**
   * The first sentence of `text`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.firstSentence
   */
  static firstSentence(text: string): string {
    const trimmed = text.trim();
    for (const separator of [". ", "; ", "\n"]) {
      const at = trimmed.indexOf(separator);
      if (at >= 0) return trimmed.slice(0, at);
    }
    return trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  }

  /**
   * The row's short label: the review's `label`, or the first sentence of its main text, whole —
   * the line cuts it at the list's width, not here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.label
   */
  label(row: RecordRow): string {
    // A pin reads as the board names its signal, then what it is.
    const net = RecordValue.stringOf(row.get("net"));
    if (this.record?.id === "gpio" && net !== undefined && net !== "") {
      const short = RecordValue.stringOf(row.get("label")) ?? "";
      return short === "" ? net : `${net}: ${short}`;
    }
    const label = RecordValue.stringOf(row.get("label"));
    if (label !== undefined && label !== "") return label;
    const main = this.mainColumn;
    if (main === undefined) return "";
    return CodeRecordSection.firstSentence(this.text(row, main));
  }

  /**
   * The row's key as the list writes it: `IRQ 24`, `0x59/0x02`, the range `0x2A–0x2B` of a wider
   * EC RAM field, `0x0B`, `GPJ5`, `0x2A600`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.keyDisplay
   */
  keyDisplay(row: RecordRow): string {
    const numberOf = (id: string) => {
      const value = row.get(id);
      return value === undefined ? undefined : CodeRecordSection.number(value);
    };
    const hex = (id: string) => {
      const number = numberOf(id);
      return number === undefined ? undefined : hex2(number);
    };
    switch (this.record?.id) {
      case "irq_map": {
        const irq = numberOf("irq");
        return irq === undefined ? "" : `IRQ ${irq}`;
      }
      case "host_commands": {
        const cmd = hex("cmd") ?? "";
        const sub = hex("sub");
        return sub === undefined ? cmd : `${cmd}/${sub}`;
      }
      case "ec_ram": {
        const offset = numberOf("offset");
        if (offset === undefined) {
          const raw = row.get("offset");
          return raw === undefined ? "" : RecordValue.text(raw);
        }
        const width = numberOf("width") ?? 1;
        const first = hex2(offset);
        return width > 1 ? `${first}–${hex2(offset + width - 1)}` : first;
      }
      default: {
        const key = this.keyWithoutGroup(row, true);
        const pin = this.pins.get(key);
        if (this.record?.id === "gpio" && pin !== undefined) return `${key}(${pin.pin})`;
        return key;
      }
    }
  }

  /** The key's parts but the grouping column, as their columns write them. */
  private keyWithoutGroup(row: RecordRow, skipsEmpty: boolean): string {
    const parts: string[] = [];
    for (const id of this.record?.key ?? []) {
      if (id === this.record?.groupBy) continue;
      const column = this.column(id);
      if (column === undefined) continue;
      const part = this.text(row, column);
      if (skipsEmpty && part === "") continue;
      parts.push(part);
    }
    return parts.join(" ");
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.line */
  static line(key: string, label: string): string {
    return label === "" ? key : `${key}  ${label}`;
  }

  /**
   * A value as the column writes it: hex where the column is, enum words raw, a list joined, a
   * nested table as a count.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.text
   */
  text(row: RecordRow, column: ProfileColumn): string {
    if (column.kind === "computed") return this.computed(row, column) ?? "";
    const value = row.get(column.id);
    if (value === undefined || value.kind === "null") return "";
    return CodeRecordSection.valueText(value, column.kind, column, this.profile);
  }

  /**
   * The number an `int` or `byte` value holds: a JSON number, or the `0x…` or decimal text the
   * review's store writes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.number
   */
  static number(value: RecordValue): number | undefined {
    if (value.kind === "double" && Math.round(value.value) === value.value) return value.value;
    return RecordValue.intOf(value);
  }

  /**
   * A value as a column of `kind` writes it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.text
   */
  static valueText(
    value: RecordValue,
    kind: ColumnKind,
    column: ProfileColumn,
    profile: AnalysisProfile | undefined
  ): string {
    switch (kind) {
      case "byte": {
        const number = CodeRecordSection.number(value);
        return number === undefined ? RecordValue.text(value) : hex2(number);
      }
      case "int": {
        // A word the column takes instead of a number (runtime, mailbox) stays a word.
        const word = RecordValue.stringOf(value);
        if (word !== undefined && column.values?.includes(word) === true) return word;
        const number = CodeRecordSection.number(value);
        if (number === undefined) return RecordValue.text(value);
        return column.hex === true ? hex2(number) : String(number);
      }
      case "code":
      case "data": {
        const number = CodeRecordSection.number(value);
        const address = number === undefined ? undefined : addressText(number);
        return address ?? RecordValue.text(value);
      }
      case "bool":
        if (value.kind === "bool") return value.value ? L("Yes") : L("No");
        return RecordValue.text(value);
      case "list": {
        const element = column.of ?? "text";
        return (RecordValue.arrayOf(value) ?? [value])
          .map((each) => CodeRecordSection.valueText(each, element, column, profile))
          .join(", ");
      }
      case "rows": {
        const count = RecordValue.arrayOf(value)?.length ?? 0;
        return L("%1$@ entries", String(count));
      }
      case "ref":
        return CodeRecordSection.refText(value, column, profile);
      default:
        return RecordValue.text(value);
    }
  }

  /**
   * A ref as the row it names: its key values, written as their columns are.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.refText
   */
  static refText(
    value: RecordValue,
    column: ProfileColumn,
    profile: AnalysisProfile | undefined
  ): string {
    const target = profile?.records.find((each) => each.id === column.ref);
    if (target === undefined) return RecordValue.text(value);
    const only = target.key.length === 1 ? target.key[0] : undefined;
    const keyColumn = only === undefined ? undefined : ProfileRecord.column(target, only);
    if (keyColumn !== undefined) {
      return CodeRecordSection.valueText(value, keyColumn.kind, keyColumn, profile);
    }
    const object = RecordValue.objectOf(value) ?? new Map<string, RecordValue>();
    const parts: string[] = [];
    for (const id of target.key) {
      const part = object.get(id);
      const partColumn = ProfileRecord.column(target, id);
      if (part === undefined || partColumn === undefined) continue;
      parts.push(CodeRecordSection.valueText(part, partColumn.kind, partColumn, profile));
    }
    return parts.join(" ");
  }

  /**
   * A computed column: EC RAM's address in the EC, an SMBus peer's 8-bit bus address. Nothing
   * where the row has no number to compute from (a runtime or mailbox address).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.computed
   */
  computed(row: RecordRow, column: ProfileColumn): string | undefined {
    switch (column.compute) {
      case "ec_ram_address": {
        const raw = row.get("offset");
        const offset = raw === undefined ? undefined : CodeRecordSection.number(raw);
        const baseText = this.record?.parameters.ec_ram_base;
        const base = baseText === undefined ? undefined : RecordValue.integer(baseText);
        if (offset === undefined || base === undefined) return undefined;
        return addressText(base + offset);
      }
      case "smbus_address_8bit": {
        const address = row.get("address");
        if (address === undefined) return undefined;
        const spelled = RecordValue.stringOf(address);
        if (spelled !== undefined && RecordValue.integer(spelled) === undefined) return undefined;
        const seven = CodeRecordSection.number(address);
        return seven === undefined ? undefined : hex2(seven * 2);
      }
      default:
        return undefined;
    }
  }

  /**
   * The row's key text, as `ModuleRecords.rowKey` writes it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.keyText
   */
  keyText(row: RecordRow): string {
    return ModuleRecords.rowKey(row, this.record?.key ?? []);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.isInference */
  static isInference(row: RecordRow): boolean {
    return RecordValue.stringOf(row.get("confidence")) === "inference";
  }

  /**
   * The `?` beside an inferred row, and what it says.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.inferenceToolTip
   */
  static inferenceToolTip(note: string | undefined): string {
    if (note === undefined || note === "") return L("Inference");
    return L("Inference: %1$@", note);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.isLink */
  static isLink(column: ProfileColumn): boolean {
    return (
      LINK_KINDS.includes(column.kind) ||
      (column.kind === "list" && LINK_KINDS.includes(column.of ?? "text"))
    );
  }

  /**
   * A short word after the key: `flash` for a command taken in flash mode, `PEC` for an SMBus
   * device whose transfers carry one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.tag
   */
  tag(row: RecordRow): string | undefined {
    switch (this.record?.id) {
      case "host_commands":
        return RecordValue.stringOf(row.get("mode")) === "flash"
          ? CodeRecordSection.valueTitle("flash")
          : undefined;
      case "smbus_peers": {
        const pec = row.get("pec");
        return pec?.kind === "bool" && pec.value ? "PEC" : undefined;
      }
      // A pin's direction in words, not an arrow: IN, OUT, I/O.
      case "gpio":
        switch (RecordValue.stringOf(row.get("direction"))) {
          case "in":
            return "IN";
          case "out":
            return "OUT";
          case "bidir":
            return "I/O";
          default:
            return undefined;
        }
      default:
        return undefined;
    }
  }

  /**
   * The review's note on a record in its two parts: what the rows cover, and what is not checked
   * yet. A review that wrote both into `note`, as `… Not checked: …`, is read apart at those
   * words.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.noteParts
   */
  static noteParts(
    note: string | undefined,
    notChecked: string | undefined
  ): { scope: string | undefined; notChecked: string | undefined } {
    const parts = CodeRecordSection.notedParts(note, notChecked);
    return { scope: parts.scope, notChecked: parts.open };
  }

  /**
   * The words a review opens what is still open with, in its note: the part after them is drawn
   * under a warning with these words as its head.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.openMarkers
   */
  static readonly openMarkers: readonly string[] = ["Not checked:", "Partial:"];

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.notedParts */
  static notedParts(
    note: string | undefined,
    notChecked: string | undefined
  ): { scope: string | undefined; head: string | undefined; open: string | undefined } {
    const clean = (text: string | undefined) => {
      const trimmed = (text ?? "").trim();
      return trimmed === "" ? undefined : trimmed;
    };
    const open = clean(notChecked);
    if (open !== undefined) return { scope: clean(note), head: "Not checked:", open };
    const text = clean(note);
    if (text === undefined) return { scope: undefined, head: undefined, open: undefined };
    let found: { marker: string; at: number } | undefined;
    for (const marker of CodeRecordSection.openMarkers) {
      const at = text.indexOf(marker);
      if (at >= 0 && (found === undefined || at < found.at)) found = { marker, at };
    }
    if (found === undefined) return { scope: text, head: undefined, open: undefined };
    return {
      scope: clean(text.slice(0, found.at)),
      head: found.marker,
      open: clean(text.slice(found.at + found.marker.length)),
    };
  }

  /**
   * The value a row stands under: its own, `other` for a row with none when the column has that
   * value, a bool as `true` or `false`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.groupValue
   */
  static groupValue(row: RecordRow, column: ProfileColumn): string {
    const value = row.get(column.id);
    if (value?.kind === "bool") return value.value ? "true" : "false";
    const text = value === undefined ? "" : RecordValue.text(value);
    if (text === "" && column.values?.includes("other") === true) return "other";
    return text;
  }

  /**
   * The branches of a grouped record: one per value of `column` in the order it declares them (a
   * bool: true, then false), then any other value the rows hold. A value with words of its own is
   * a branch with no rows too, unless a filter is on.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.groups
   */
  static groups(
    rows: readonly RecordRow[],
    column: ProfileColumn,
    keepEmpty: boolean,
    notes: Readonly<Record<string, string>>
  ): CodeRecordGroup[] {
    const declared = column.values ?? (column.kind === "bool" ? ["true", "false"] : []);
    const found = new Set(rows.map((row) => CodeRecordSection.groupValue(row, column)));
    const others = [...found].filter((each) => !declared.includes(each)).sort(standardCompare);
    const groups: CodeRecordGroup[] = [];
    for (const name of [...declared, ...others]) {
      const children = rows.filter((row) => CodeRecordSection.groupValue(row, column) === name);
      const english = column.valueSummaries?.[name];
      if (children.length === 0 && !(keepEmpty && english !== undefined)) continue;
      const titled = column.valueTitles?.[name];
      const title = titled === undefined ? "" : CodeRecordSection.valueTitle(titled);
      // A port pair is read by its numbers and its purpose; a branch with a name of its own by
      // the name; a bare value by its column.
      const label =
        title === ""
          ? `${CodeRecordSection.columnTitle(column.title)} ${name}`
          : english !== undefined
            ? `${name}  ${title}`
            : title;
      groups.push({
        value: name,
        title,
        label,
        summary: english === undefined ? undefined : CodeRecordSection.valueSummary(english),
        note: Object.hasOwn(notes, name) ? notes[name] : undefined,
        rows: children,
      });
    }
    return groups;
  }

  /**
   * Rows in key order, the grouping column aside: a number as a number, a row without a part (a
   * command with no subcommand) before one with it, an enum by the order its values are declared
   * (normal before flash). Negative when `left` goes first, as a sort's comparator.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.keyOrder
   * @upstream-differs a comparator for `Array.sort` rather than a predicate
   */
  keyOrder = (left: RecordRow, right: RecordRow): number => {
    if (this.precedes(left, right)) return -1;
    if (this.precedes(right, left)) return 1;
    return 0;
  };

  /** Whether `left` goes before `right`: upstream's `keyOrder` predicate. */
  private precedes(left: RecordRow, right: RecordRow): boolean {
    for (const id of this.record?.key ?? []) {
      if (id === this.record?.groupBy) continue;
      const column = this.column(id);
      if (column === undefined) continue;
      const a = this.keyRank(left, column);
      const b = this.keyRank(right, column);
      if (a.number !== undefined && b.number !== undefined) {
        if (a.number !== b.number) return a.number < b.number;
        continue;
      }
      if (a.number !== undefined || b.number !== undefined) {
        // A missing part first; a number before a word.
        if ((a.text === "") !== (b.text === "")) return a.text === "";
        return a.number !== undefined;
      }
      const order = standardCompare(a.text, b.text);
      if (order !== 0) return order < 0;
    }
    return false;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.keyRank */
  keyRank(row: RecordRow, column: ProfileColumn): { number: number | undefined; text: string } {
    const raw = row.get(column.id);
    if (column.kind === "enum" && raw !== undefined) {
      const value = RecordValue.text(raw);
      const index = column.values?.indexOf(value) ?? -1;
      if (index >= 0) return { number: index, text: value };
    }
    let number: number | undefined;
    switch (column.kind) {
      case "int":
      case "byte":
      case "code":
      case "data":
        number = raw === undefined ? undefined : CodeRecordSection.number(raw);
        break;
      default:
        number = undefined;
    }
    return { number, text: this.text(row, column) };
  }

  /**
   * A record's word on the navigator's switch: short, the trade's term — undefined for a record
   * the app has none for, which keeps its glyph.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.tabWord
   */
  static tabWord(id: string): string | undefined {
    switch (id) {
      case "irq_map":
        return L("IRQ");
      case "host_commands":
        return L("Host");
      case "ec_ram":
        return L("RAM");
      case "smbus_peers":
        return L("SMBus");
      case "gpio":
        return L("GPIO");
      case "eflash_area":
        return L("Data");
      default:
        return undefined;
    }
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.columnTitle */
  static columnTitle(english: string): string {
    const titles: Readonly<Record<string, () => string>> = {
      Access: () => L("Access"),
      "Accessed by": () => L("Accessed by"),
      "Active level": () => L("Active level"),
      Address: () => L("Address"),
      Body: () => L("Body"),
      "Bus address": () => L("Bus address"),
      Callers: () => L("Callers"),
      Channel: () => L("Channel"),
      Command: () => L("Command"),
      Commands: () => L("Commands"),
      "Data in": () => L("Data in"),
      "Data out": () => L("Data out"),
      Device: () => L("Device"),
      Direction: () => L("Direction"),
      "EC RAM": () => L("EC RAM"),
      Effect: () => L("Effect"),
      Enabled: () => L("Enabled"),
      Format: () => L("Format"),
      Function: () => L("Function"),
      Group: () => L("Group"),
      Handler: () => L("Handler"),
      "Host commands": () => L("Host commands"),
      "In the image": () => L("In the image"),
      "Initial state": () => L("Initial state"),
      IRQ: () => L("IRQ"),
      Label: () => L("Label"),
      Meaning: () => L("Meaning"),
      Mode: () => L("Mode"),
      Name: () => L("Name"),
      Offset: () => L("Offset"),
      PEC: () => L("PEC"),
      Pin: () => L("Pin"),
      Ports: () => L("Ports"),
      Purpose: () => L("Purpose"),
      Raises: () => L("Raises"),
      Readers: () => L("Readers"),
      Size: () => L("Size"),
      "Source known from": () => L("Source known from"),
      Source: () => L("Source"),
      Subcommand: () => L("Subcommand"),
      "Task slot": () => L("Task slot"),
      Values: () => L("Values"),
      Width: () => L("Width"),
      Writer: () => L("Writer"),
      Writers: () => L("Writers"),
    };
    return Object.hasOwn(titles, english) ? (titles[english]?.() ?? english) : english;
  }

  /**
   * The section's title in the reader's language: the profiles carry English, and an id not
   * listed here keeps the profile's word.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.title
   */
  static title(id: string, fallback: string): string {
    switch (id) {
      case "irq_map":
        return L("Interrupts");
      case "host_commands":
        return L("Host commands");
      case "ec_ram":
        return L("EC RAM");
      case "smbus_peers":
        return L("SMBus and I2C");
      case "gpio":
        return L("GPIO");
      case "eflash_area":
        return L("Flash data area");
      default:
        return fallback;
    }
  }

  /**
   * What a branch's value stands for, in the reader's language.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.valueSummary
   */
  static valueSummary(english: string): string {
    switch (english) {
      case AnalysisProfile.kbcPortsSummary:
        return L(
          "Ports 0x60 (data) and 0x64 (command): the PC's legacy 8042 interface. In the EC the 8042-compatible block (KBC) takes them. It carries the standard 8042 commands (settings byte, self-test, mouse port, the host reset line) and many of the manufacturer's commands; on a given board little of it may be about a keyboard."
        );
      case AnalysisProfile.acpiPortsSummary:
        return L(
          "Ports 0x62 (data) and 0x66 (command): the standard ACPI embedded controller interface — EC RAM read and write (0x80/0x81), query 0x84 and the SCI. In the EC the first PMC channel (PMC1) takes them."
        );
      case AnalysisProfile.oemPortsSummary:
        return L(
          "Ports 0x68 (data) and 0x6C (command): the second PMC channel (PMC2), usually the manufacturer's (OEM) commands — modes, flash mode, service functions."
        );
      default:
        return english;
    }
  }

  /**
   * A value's short name, in the reader's language.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.valueTitle
   */
  static valueTitle(english: string): string {
    const titles: Readonly<Record<string, () => string>> = {
      "Legacy 8042 port": () => L("Legacy 8042 port"),
      "ACPI EC": () => L("ACPI EC"),
      "OEM channel": () => L("OEM channel"),
      flash: () => L("flash"),
      Enabled: () => L("Enabled"),
      "Not enabled": () => L("Not enabled"),
      Power: () => L("Power"),
      Chipset: () => L("Chipset"),
      Input: () => L("Input"),
      Indicators: () => L("Indicators"),
      USB: () => L("USB"),
      Other: () => L("Other"),
    };
    return Object.hasOwn(titles, english) ? (titles[english]?.() ?? english) : english;
  }

  /**
   * The same words for another record of the profile: a back-reference writes a row of it as its
   * own list does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.of
   */
  of(other: ProfileRecord): CodeRecordSection {
    return new CodeRecordSection(this.profile, other, this.pins);
  }

  /**
   * The pointer words of a GPIO row whose pin the registry reasons out rather than reads off a
   * board; undefined for any other row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.pinNote
   */
  pinNote(row: RecordRow): string | undefined {
    if (this.record?.id !== "gpio") return undefined;
    const pin = this.pins.get(this.keyWithoutGroup(row, false));
    if (pin === undefined || !ecRegisterPinIsInference(pin)) return undefined;
    return L("Pin %1$@ is inferred, not shown on the board's schematic.", pin.pin);
  }

  /**
   * A row's line in the list: its key and its label.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.line
   */
  rowLine(row: RecordRow): string {
    return CodeRecordSection.line(this.keyDisplay(row), this.label(row));
  }

  /**
   * The rows a filter keeps: those whose key or label holds the query.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSection.swift#CodeRecordSection.filtered
   */
  filtered(rows: readonly RecordRow[], query: string): readonly RecordRow[] {
    const trimmed = trimSpaces(query);
    if (trimmed === "") return rows;
    return rows.filter(
      (row) =>
        containsIgnoringCase(this.keyDisplay(row), trimmed) ||
        containsIgnoringCase(this.label(row), trimmed)
    );
  }
}
