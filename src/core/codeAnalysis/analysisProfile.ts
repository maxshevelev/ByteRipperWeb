import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readBool,
  readDictionary,
  readInt,
  readRaw,
  readString,
} from "@/core/codeAnalysis/json";

/**
 * How modules of one kind are reviewed: which skill, which shared-type group and library kinds,
 * which records a review fills and which gates it must pass, and which tools do not apply. The
 * server's `ghidra_profile` answer and the Code panel's sections both read it.
 *
 * A module's profile is derived from facts the store already keeps (`derive`), never stored per
 * module. A revision records the profile it was made under as `stamp` (`"<id>@<version>"`), so
 * a later version can change the rules without silently re-judging a closed review.
 */

// MARK: - A record's table

/**
 * What a column holds. Raw values are the JSON's.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ColumnKind
 */
export type ColumnKind =
  | "text"
  | "int"
  | "byte"
  | "enum"
  | "bool"
  | "code"
  | "data"
  | "pattern"
  | "list"
  | "rows"
  | "ref"
  | "computed";

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ColumnKind */
export const ColumnKind = {
  allCases: [
    "text",
    "int",
    "byte",
    "enum",
    "bool",
    "code",
    "data",
    "pattern",
    "list",
    "rows",
    "ref",
    "computed",
  ] as readonly ColumnKind[],
};

/**
 * One column of a record's table.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column
 */
export interface ProfileColumn {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.id */
  readonly id: string;
  /**
   * The panel's header (English; the app localises it).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.title
   */
  readonly title: string;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.kind */
  readonly kind: ColumnKind;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.required */
  readonly required: boolean;
  /**
   * `enum`: the choices; `int`: words taken instead of a number.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.values
   */
  readonly values?: readonly string[] | undefined;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.min */
  readonly min?: number | undefined;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.max */
  readonly max?: number | undefined;
  /**
   * An `int` written `0x…`.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.hex
   */
  readonly hex?: boolean | undefined;
  /**
   * A regular expression the whole value matches.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.pattern
   */
  readonly pattern?: string | undefined;
  /**
   * `list`: the elements' kind.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.of
   */
  readonly of?: ColumnKind | undefined;
  /**
   * `rows`: the nested table's columns.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.columns
   */
  readonly columns?: readonly ProfileColumn[] | undefined;
  /**
   * `ref`, or a list of refs: the record whose rows it names.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.ref
   */
  readonly ref?: string | undefined;
  /**
   * `computed`: what works it out — `ec_ram_address`, `smbus_address_8bit`.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.compute
   */
  readonly compute?: string | undefined;
  /**
   * Values of this column that need the row's `note` (`runtime`).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.noteFor
   */
  readonly noteFor?: readonly string[] | undefined;
  /**
   * A required column the row may leave empty or out when another of its columns holds one of
   * these words: `{ address: ["mailbox"] }`.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.optionalWhen
   */
  readonly optionalWhen?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * What each of `values` stands for, keyed by the value (English; the app localises them).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.valueSummaries
   */
  readonly valueSummaries?: Readonly<Record<string, string>> | undefined;
  /**
   * A short name for each of `values`, keyed by the value: the title of a `groupBy` record's
   * branch (English; the app localises them).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.valueTitles
   */
  readonly valueTitles?: Readonly<Record<string, string>> | undefined;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.summary */
  readonly summary: string;
}

type ColumnOptions = Omit<ProfileColumn, "id" | "title" | "kind" | "required" | "summary"> & {
  readonly required?: boolean;
  readonly summary: string;
};

const columnKind = readRaw(ColumnKind.allCases);
const strings = readArray(readString);

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column */
export const ProfileColumn = {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.init */
  make(id: string, title: string, kind: ColumnKind, options: ColumnOptions): ProfileColumn {
    const { required = false, summary, ...rest } = options;
    return { id, title, kind, required, ...rest, summary };
  },

  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.init */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      id: c.decode("id", readString),
      title: c.decode("title", readString),
      kind: c.decode("kind", columnKind),
      required: c.decode("required", readBool),
      values: c.decodeIfPresent("values", strings),
      min: c.decodeIfPresent("min", readInt),
      max: c.decodeIfPresent("max", readInt),
      hex: c.decodeIfPresent("hex", readBool),
      pattern: c.decodeIfPresent("pattern", readString),
      of: c.decodeIfPresent("of", columnKind),
      columns: c.decodeIfPresent("columns", readArray(ProfileColumn.decode)),
      ref: c.decodeIfPresent("ref", readString),
      compute: c.decodeIfPresent("compute", readString),
      noteFor: c.decodeIfPresent("note_for", strings),
      optionalWhen: c.decodeIfPresent("optional_when", readDictionary(strings)),
      valueSummaries: c.decodeIfPresent("value_summaries", readDictionary(readString)),
      valueTitles: c.decodeIfPresent("value_titles", readDictionary(readString)),
      summary: c.decode("summary", readString),
    };
  }) as Read<ProfileColumn>,

  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Column.encode */
  encode(column: ProfileColumn): Encoded {
    const nonEmpty = (map: Readonly<Record<string, string>> | undefined) =>
      map !== undefined && Object.keys(map).length > 0 ? map : undefined;
    return {
      id: column.id,
      title: column.title,
      kind: column.kind,
      required: column.required,
      values: column.values,
      min: column.min,
      max: column.max,
      hex: column.hex,
      pattern: column.pattern,
      of: column.of,
      columns: column.columns?.map(ProfileColumn.encode),
      ref: column.ref,
      compute: column.compute,
      note_for: column.noteFor,
      optional_when: column.optionalWhen,
      // Only a column that has them: one without encodes as before.
      value_summaries: nonEmpty(column.valueSummaries),
      value_titles: nonEmpty(column.valueTitles),
      summary: column.summary,
    };
  },
};

/**
 * A record's status, common to every record with a table. Raw values are the JSON's.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.RecordStatus
 */
export type RecordStatus = "unanswered" | "partial" | "complete" | "none";

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.RecordStatus */
export const RecordStatus = {
  allCases: ["unanswered", "partial", "complete", "none"] as readonly RecordStatus[],

  /** The status `raw` names; undefined for a word this reader does not know. */
  of(raw: string): RecordStatus | undefined {
    return (RecordStatus.allCases as readonly string[]).includes(raw)
      ? (raw as RecordStatus)
      : undefined;
  },

  /**
   * Whether the `records_answered` gate takes it.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.RecordStatus.answers
   */
  answers(status: RecordStatus): boolean {
    return status === "complete" || status === "none";
  },
};

/**
 * A row's confidence, common to every row.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.RowConfidence
 */
export type RowConfidence = "established" | "inference";

// MARK: - The Code panel

/**
 * A section the Code panel's navigator has whatever the profile. Raw values are the JSON's.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInSection
 */
export type BuiltInSection =
  | "functions"
  | "strings"
  | "post_codes"
  | "status_codes"
  | "search"
  | "interfaces";

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInSection */
export const BuiltInSection = {
  allCases: [
    "functions",
    "strings",
    "post_codes",
    "status_codes",
    "search",
    "interfaces",
  ] as readonly BuiltInSection[],
};

const builtInSection = readRaw(BuiltInSection.allCases);

/**
 * How a record stands in the Code panel's navigator.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.PanelSection
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.PanelSection.init
 */
export interface PanelSection {
  /**
   * The record's place among the profile's record sections, from 0.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.PanelSection.order
   */
  readonly order: number;
  /**
   * The SF Symbol the section's segment shows.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.PanelSection.symbol
   */
  readonly symbol: string;
  /**
   * The built-in section that draws the record; undefined for a section the panel adds.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.PanelSection.replaces
   */
  readonly replaces?: BuiltInSection | undefined;
}

const panelSection: Read<PanelSection> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    order: c.decode("order", readInt),
    symbol: c.decode("symbol", readString),
    replaces: c.decodeIfPresent("replaces", builtInSection),
  };
};

/**
 * Whether the panel shows a built-in section for the profile's modules.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInVisibility
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInVisibility.init
 */
export interface BuiltInVisibility {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInVisibility.section */
  readonly section: BuiltInSection;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.BuiltInVisibility.shown */
  readonly shown: boolean;
}

/**
 * The profile's part of the Code panel beside its records' sections.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Panel
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Panel.init
 */
export interface ProfilePanel {
  /**
   * The built-in sections the profile shows or hides. One not listed is shown.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Panel.builtIn
   */
  readonly builtIn: readonly BuiltInVisibility[];
}

const profilePanel: Read<ProfilePanel> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    builtIn: c.decode(
      "built_in",
      readArray((item, at) => {
        const v = Keyed.of(item, at);
        return { section: v.decode("section", builtInSection), shown: v.decode("shown", readBool) };
      })
    ),
  };
};

const encodePanel = (panel: ProfilePanel): Encoded => ({
  built_in: panel.builtIn.map((v) => ({ section: v.section, shown: v.shown })),
});

/**
 * How a profile is encoded. `omitsPanel` encodes it without its panel fields: the form
 * `ghidra_profile` answered before they were added, which the golden test holds the encoding to.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.omitsPanelKey
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.omitsPanel
 * @upstream-differs an argument of the encoder rather than an entry of its `userInfo`
 */
export interface ProfileEncoding {
  readonly omitsPanel?: boolean;
}

/**
 * A record a review fills beside the code: the app shows each as a section of its code
 * navigation panel, in this order.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record
 */
export interface ProfileRecord {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.id */
  readonly id: string;
  /**
   * The panel's title for the section (English; the app localises it).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.title
   */
  readonly title: string;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.summary */
  readonly summary: string;
  /**
   * Whether the review is incomplete while the record is unanswered — an empty answer counts, a
   * missing one does not.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.unansweredGate
   */
  readonly unansweredGate: boolean;
  /**
   * How the Code panel shows the record; undefined for one it does not show.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.panel
   */
  readonly panel?: PanelSection | undefined;
  /**
   * The columns that make a row's key, unique within the record. Empty for a record with no
   * table.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.key
   */
  readonly key: readonly string[];
  /**
   * The table's columns. Empty for a record the review does not write as rows. Every row also
   * carries `confidence` and an optional `note`, and the record a `status` and a `note`: common
   * to every record and not declared here.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.columns
   */
  readonly columns: readonly ProfileColumn[];
  /**
   * Values a `computed` column reads, as hex or decimal strings (`ec_ram_base: "0x80400"`).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.parameters
   */
  readonly parameters: Readonly<Record<string, string>>;
  /**
   * The column whose values group the rows in the panel; undefined for a flat table.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.groupBy
   */
  readonly groupBy?: string | undefined;
}

type RecordFields = Pick<ProfileRecord, "id" | "title" | "summary" | "unansweredGate"> &
  Partial<Omit<ProfileRecord, "id" | "title" | "summary" | "unansweredGate">>;

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record */
export const ProfileRecord = {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.init */
  make(fields: RecordFields): ProfileRecord {
    return { key: [], columns: [], parameters: {}, ...fields };
  },

  /**
   * The column `id`, when the record has one.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.column
   */
  column(record: ProfileRecord, id: string): ProfileColumn | undefined {
    return record.columns.find((column) => column.id === id);
  },

  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.init */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      id: c.decode("id", readString),
      title: c.decode("title", readString),
      summary: c.decode("summary", readString),
      unansweredGate: c.decode("unanswered_gate", readBool),
      panel: c.decodeIfPresent("panel", panelSection),
      // A profile written before records had tables reads as one without.
      key: c.decodeIfPresent("key", strings) ?? [],
      columns: c.decodeIfPresent("columns", readArray(ProfileColumn.decode)) ?? [],
      parameters: c.decodeIfPresent("parameters", readDictionary(readString)) ?? {},
      groupBy: c.decodeIfPresent("group_by", readString),
    };
  }) as Read<ProfileRecord>,

  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Record.encode */
  encode(record: ProfileRecord, encoding: ProfileEncoding = {}): Encoded {
    const panel = !encoding.omitsPanel && record.panel !== undefined ? record.panel : undefined;
    return {
      id: record.id,
      title: record.title,
      summary: record.summary,
      unanswered_gate: record.unansweredGate,
      panel:
        panel === undefined
          ? undefined
          : { order: panel.order, symbol: panel.symbol, replaces: panel.replaces },
      // Only a record with a table: one without encodes as before.
      key: record.key.length > 0 ? record.key : undefined,
      columns: record.columns.length > 0 ? record.columns.map(ProfileColumn.encode) : undefined,
      parameters: Object.keys(record.parameters).length > 0 ? record.parameters : undefined,
      group_by: record.groupBy ? record.groupBy : undefined,
    };
  },
};

/**
 * A condition a review must meet before it is complete. Declared only.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Gate
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Gate.init
 */
export interface ProfileGate {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Gate.id */
  readonly id: string;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.Gate.summary */
  readonly summary: string;
}

/**
 * A tool of the connection that has nothing to do for this profile's modules, and what to use
 * instead.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.InapplicableTool
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.InapplicableTool.init
 */
export interface InapplicableTool {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.InapplicableTool.tool */
  readonly tool: string;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.InapplicableTool.hint */
  readonly hint: string;
}

/**
 * How modules of one kind are reviewed.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.init
 */
export interface AnalysisProfile {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.id */
  readonly id: string;
  /**
   * Raised when the profile's rules change; a revision keeps the version it was made under.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.version
   */
  readonly version: number;
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.title */
  readonly title: string;
  /**
   * The skill that reviews the profile's modules (`Skills/<skill>`).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.skill
   */
  readonly skill: string;
  /**
   * The shared-type groups the profile's modules fall into: one for every module, or `Ia32` and
   * `X64` chosen by bitness (`typeGroup`).
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.typeGroups
   */
  readonly typeGroups: readonly string[];
  /**
   * Raw values of the store's `LibraryKind`.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.libraryKinds
   */
  readonly libraryKinds: readonly string[];
  /**
   * Reference files under `Skills/`, as `<skill>/reference/<file>`.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.references
   */
  readonly references: readonly string[];
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.records */
  readonly records: readonly ProfileRecord[];
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.gates */
  readonly gates: readonly ProfileGate[];
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.inapplicableTools */
  readonly inapplicableTools: readonly InapplicableTool[];
  /**
   * The built-in sections of the Code panel the profile shows or hides.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.panel
   */
  readonly panel?: ProfilePanel | undefined;
}

const gate = (id: string, summary: string): ProfileGate => ({ id, summary });
const tool = (name: string, hint: string): InapplicableTool => ({ tool: name, hint });
const shown = (section: BuiltInSection, isShown: boolean): BuiltInVisibility => ({
  section,
  shown: isShown,
});
const column = ProfileColumn.make;
const record = ProfileRecord.make;

// MARK: - The catalogue

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.kbcPortsSummary */
const kbcPortsSummary =
  "Ports 0x60 (data) and 0x64 (command): the PC's legacy 8042 interface. " +
  "In the EC the 8042-compatible block (KBC) takes them. It carries the standard 8042 commands (settings " +
  "byte, self-test, mouse port, the host reset line) and many of the manufacturer's commands; on a given " +
  "board little of it may be about a keyboard.";
/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.acpiPortsSummary */
const acpiPortsSummary =
  "Ports 0x62 (data) and 0x66 (command): the standard ACPI embedded " +
  "controller interface — EC RAM read and write (0x80/0x81), query 0x84 and the SCI. In the EC the first " +
  "PMC channel (PMC1) takes them.";
/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.oemPortsSummary */
const oemPortsSummary =
  "Ports 0x68 (data) and 0x6C (command): the second PMC channel (PMC2), " +
  "usually the manufacturer's (OEM) commands — modes, flash mode, service functions.";

const labelColumn = (): ProfileColumn =>
  column("label", "Label", "text", {
    pattern: ".{1,40}",
    summary:
      "A short name for the panel's list, at most 40 characters, with no details: what the row is, not how.",
  });

/**
 * The six records of an EC review, each a table (the EC reviewer's schema, 2026-11-27).
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ecRecords
 */
const ecRecords: readonly ProfileRecord[] = [
  record({
    id: "irq_map",
    title: "Interrupts",
    summary:
      "One row per IRQ whose handler is not empty: the handler, its source and what it does. " +
      'Say what the other IRQs are in the record\'s note ("all other IRQs: empty stub").',
    unansweredGate: true,
    panel: { order: 0, symbol: "bolt" },
    key: ["irq"],
    columns: [
      labelColumn(),
      column("irq", "IRQ", "int", {
        required: true,
        min: 0,
        max: 239,
        summary: "The interrupt number, 0…239.",
      }),
      column("handler", "Handler", "code", {
        required: true,
        summary: "The ISR the table calls (Isr_IrqNNN).",
      }),
      column("body", "Body", "code", {
        summary: "The function doing the work (IntcIrqNNN_…), when not the handler.",
      }),
      column("source", "Source", "text", { required: true, summary: "What raises the interrupt." }),
      column("source_status", "Source known from", "enum", {
        required: true,
        values: ["firmware", "unverified"],
        summary:
          "firmware: the code shows the source; unverified: from a datasheet or another chip.",
      }),
      column("enabled_by_firmware", "Enabled", "bool", {
        required: true,
        valueTitles: { true: "Enabled", false: "Not enabled" },
        summary: "Whether the firmware enables the interrupt.",
      }),
      column("task_slot", "Task slot", "int", {
        min: 0,
        summary: "The task slot the handler sets, if any.",
      }),
      column("purpose", "Purpose", "text", { required: true, summary: "What the handler does." }),
    ],
    groupBy: "enabled_by_firmware",
  }),
  record({
    id: "host_commands",
    title: "Host commands",
    summary:
      "Port pair and command byte, the handler, its effect, data in and out. A command on two " +
      "port pairs is two rows.",
    unansweredGate: true,
    panel: { order: 1, symbol: "arrow.left.arrow.right" },
    key: ["ports", "cmd", "sub", "mode"],
    columns: [
      labelColumn(),
      column("ports", "Ports", "enum", {
        required: true,
        values: ["60/64", "62/66", "68/6C"],
        valueSummaries: {
          "60/64": kbcPortsSummary,
          "62/66": acpiPortsSummary,
          "68/6C": oemPortsSummary,
        },
        valueTitles: { "60/64": "Legacy 8042 port", "62/66": "ACPI EC", "68/6C": "OEM channel" },
        summary: "The port pair the command is written to.",
      }),
      column("mode", "Mode", "enum", {
        required: true,
        values: ["normal", "flash"],
        summary: "normal, or the flash (update) mode the command is taken in.",
      }),
      column("cmd", "Command", "byte", { required: true, summary: "The command byte." }),
      column("sub", "Subcommand", "byte", {
        summary: "The subcommand byte, when the command takes one.",
      }),
      column("handler", "Handler", "code", {
        required: true,
        summary: "The code that carries it out.",
      }),
      column("effect", "Effect", "text", { required: true, summary: "What the command does." }),
      column("data_in", "Data in", "text", {
        summary: "Bytes the host writes after it: count and meaning.",
      }),
      column("data_out", "Data out", "text", {
        summary: "Bytes the EC answers: count and meaning.",
      }),
      column("raises", "Raises", "list", {
        pattern: "SCI|SMI|query (0x[0-9A-Fa-f]{1,2}|[0-9]{1,3})",
        of: "pattern",
        summary: "Events it raises: SCI, SMI, query N.",
      }),
      column("ec_ram", "EC RAM", "list", {
        of: "ref",
        ref: "ec_ram",
        summary: "The EC RAM offsets it touches (rows of ec_ram).",
      }),
    ],
    groupBy: "ports",
  }),
  record({
    id: "ec_ram",
    title: "EC RAM",
    summary: "Offset, width, name, writer (EC or host) and meaning.",
    unansweredGate: true,
    panel: { order: 2, symbol: "memorychip" },
    key: ["offset"],
    columns: [
      labelColumn(),
      column("offset", "Offset", "int", {
        required: true,
        min: 0,
        max: 0xff,
        hex: true,
        summary: "The offset in the host's EC RAM window, 0x00…0xFF.",
      }),
      column("width", "Width", "int", { required: true, min: 1, summary: "The width in bytes." }),
      column("name", "Name", "text", { required: true, summary: "The field's name." }),
      column("address", "Address", "computed", {
        compute: "ec_ram_address",
        summary: "Where the EC holds it: ec_ram_base + offset.",
      }),
      column("writer", "Writer", "enum", {
        required: true,
        values: ["EC", "host", "both"],
        summary: "Who writes it.",
      }),
      column("meaning", "Meaning", "text", { required: true, summary: "What it holds." }),
      column("values", "Values", "text", { summary: "Its values and what each means." }),
      column("accessed_by", "Accessed by", "list", {
        of: "code",
        summary: "The code that reads or writes it.",
      }),
    ],
    parameters: { ec_ram_base: "0x80400" },
  }),
  record({
    id: "smbus_peers",
    title: "SMBus and I2C",
    summary: "Channel and address, the device, the commands and registers used.",
    unansweredGate: true,
    panel: { order: 3, symbol: "point.3.connected.trianglepath.dotted" },
    key: ["channel", "address"],
    columns: [
      labelColumn(),
      column("channel", "Channel", "enum", {
        required: true,
        values: ["A", "B", "C", "D", "E"],
        summary: "The SMBus channel.",
      }),
      column("address", "Address", "int", {
        required: true,
        values: ["runtime", "mailbox"],
        min: 0,
        max: 0x7f,
        hex: true,
        noteFor: ["runtime", "mailbox"],
        summary:
          "The 7-bit address; runtime when the code works it out, mailbox when the channel has no address of its own and works only through the host mailbox (say how in the row's note).",
      }),
      column("address_8bit", "Bus address", "computed", {
        compute: "smbus_address_8bit",
        summary: "The 8-bit bus address: the 7-bit address × 2.",
      }),
      column("device", "Device", "text", {
        required: true,
        summary: 'The device, or "not identified".',
      }),
      column("pec", "PEC", "bool", { summary: "Whether the transfers carry a PEC byte." }),
      column("commands", "Commands", "rows", {
        required: true,
        columns: [
          column("cmd", "Command", "byte", {
            required: true,
            summary: "The command or register byte.",
          }),
          column("access", "Access", "enum", {
            required: true,
            values: ["R", "W"],
            summary: "Read or write.",
          }),
          column("size", "Size", "enum", {
            required: true,
            values: ["byte", "word", "block"],
            summary: "The transfer's size.",
          }),
          column("meaning", "Meaning", "text", {
            required: true,
            summary: "What it reads or sets.",
          }),
        ],
        optionalWhen: { address: ["runtime", "mailbox"] },
        summary:
          "The commands the firmware sends the device; empty when the address is runtime or mailbox and the host sets the command byte.",
      }),
      column("callers", "Callers", "list", {
        of: "code",
        summary: "The code that talks to the device.",
      }),
    ],
    groupBy: "channel",
  }),
  record({
    id: "gpio",
    title: "GPIO",
    summary:
      "Pin, net, direction and its function in this firmware. The firmware is built for one board, so the board's net names the pin's signal.",
    unansweredGate: true,
    panel: { order: 4, symbol: "cable.connector" },
    key: ["pin"],
    columns: [
      labelColumn(),
      column("pin", "Pin", "pattern", {
        required: true,
        pattern: "GP[A-M][0-7]|KSO([0-9]|1[0-7])|KSI[0-7]",
        summary:
          "The GPIO pin as the chip names it: GPA0…GPM7, or a keyboard-scan pin used as GPIO, KSO0…KSO17 or KSI0…KSI7 (not a package ball).",
      }),
      column("net", "Net", "text", {
        summary:
          "The board's net on the pin, as the board's schematic and boardview name it (EC_FAN1_PWM).",
      }),
      column("direction", "Direction", "enum", {
        required: true,
        values: ["in", "out", "alt", "bidir"],
        summary: "How the firmware sets it.",
      }),
      column("function", "Function", "text", {
        required: true,
        summary: "What the pin does in this firmware.",
      }),
      column("group", "Group", "enum", {
        values: ["power", "chipset", "input", "indicator", "usb", "other"],
        valueTitles: {
          power: "Power",
          chipset: "Chipset",
          input: "Input",
          indicator: "Indicators",
          usb: "USB",
          other: "Other",
        },
        summary:
          "What the pin serves, for the panel's grouping: power, chipset, input, indicator, usb or other.",
      }),
      column("active_level", "Active level", "enum", {
        values: ["high", "low"],
        summary: "The level that asserts it.",
      }),
      column("init", "Initial state", "text", { summary: "How the firmware sets it up." }),
      column("accessed_by", "Accessed by", "list", {
        of: "code",
        summary: "The code that reads or drives it.",
      }),
    ],
    groupBy: "group",
  }),
  record({
    id: "eflash_area",
    title: "Flash data area",
    summary:
      "The EC's flash data area past the image extent: every range or address the code " +
      "reads, writes or erases there; the function that does it; the record format; and what " +
      "it holds (state bytes, logs, settings). Write the meaning only from the code. A dump's " +
      "contents are never the meaning, because they differ between reads and a host update " +
      "rewrites them up to host_update_size. A byte inside the image the code keeps state in " +
      "is a row too, with in_image.",
    unansweredGate: true,
    panel: { order: 5, symbol: "internaldrive" },
    key: ["address"],
    columns: [
      labelColumn(),
      column("address", "Address", "data", {
        required: true,
        summary: "Where the area starts (its label in eflash_data).",
      }),
      column("size", "Size", "int", {
        required: true,
        min: 1,
        hex: true,
        summary: "Its size in bytes.",
      }),
      column("format", "Format", "text", {
        required: true,
        summary: "A type's name, or the layout in words.",
      }),
      column("writers", "Writers", "list", {
        required: true,
        of: "code",
        summary: "The code that writes or erases it.",
      }),
      column("readers", "Readers", "list", { of: "code", summary: "The code that reads it." }),
      column("host_commands", "Host commands", "list", {
        of: "ref",
        ref: "host_commands",
        summary: "Host commands that reach it (rows of host_commands).",
      }),
      column("meaning", "Meaning", "text", {
        required: true,
        summary: "What it holds, from the code.",
      }),
      column("in_image", "In the image", "bool", {
        summary: "A byte inside the image rather than past its extent.",
      }),
    ],
  }),
];

const levelsGate = gate("levels", "Every function full, linked to the registry or bodiless.");
const ecHiddenPanel: ProfilePanel = {
  builtIn: [
    shown("interfaces", false),
    shown("post_codes", false),
    shown("strings", false),
    shown("status_codes", false),
  ],
};

/**
 * Every PE32 or TE module: today's review, unchanged.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.uefi
 */
const uefi: AnalysisProfile = {
  id: "uefi",
  version: 1,
  title: "UEFI module (PEI, DXE, SMM)",
  skill: "ghidra-uefi",
  typeGroups: ["Ia32", "X64"],
  libraryKinds: ["edk2", "amd", "intel"],
  references: [
    "ghidra-review/SKILL.md",
    ...["cas.md", "code-artifact.md", "description.md", "ghidra.md", "library.md"].map(
      (file) => `ghidra-review/reference/${file}`
    ),
    ...["interfaces.md", "uefi-images.md", "uefi-pass.md"].map(
      (file) => `ghidra-uefi/reference/${file}`
    ),
  ],
  records: [
    record({
      id: "interfaces",
      title: "Interfaces",
      summary: "What the module installs, locates and is notified of (ghidra_set_interfaces).",
      unansweredGate: true,
      panel: { order: 1, symbol: "arrow.up.arrow.down", replaces: "interfaces" },
    }),
    record({
      id: "post_codes",
      title: "POST codes",
      summary: "The POST codes the module writes, as the exporter finds them in the code.",
      unansweredGate: false,
      panel: { order: 0, symbol: "number", replaces: "post_codes" },
    }),
  ],
  gates: [
    levelsGate,
    gate("description", "The module described."),
    gate("interfaces_answered", "Installs, locates and notifies each answered."),
  ],
  inapplicableTools: [
    tool(
      "register_registry",
      "The register registry names an EC chip's registers and interrupts; " +
        "a UEFI module's are not kept there."
    ),
  ],
  panel: { builtIn: [shown("interfaces", true), shown("post_codes", true)] },
};

const ecTools = (core: string): InapplicableTool[] => [
  tool("ghidra_code_mode", `${core} has a single code mode; the language is fixed by the profile.`),
  tool(
    "code_query:post_codes",
    "An EC has no port-0x80 POST codes; what it sends the host is in host_commands."
  ),
  tool(
    "ghidra_set_interfaces",
    "An EC module has no PPIs or protocols: its records are irq_map, host_commands, " +
      "ec_ram, smbus_peers, gpio and eflash_area, written with ghidra_set_record."
  ),
  tool(
    "ghidra_interfaces",
    "An EC module records no interfaces; read its records with ghidra_records."
  ),
  tool("ghidra_guid_add", "EC firmware has no GUIDs to name."),
];

const ecGates = (): ProfileGate[] => [
  levelsGate,
  gate("x1_sweep", "The X1 sweep clean in the module's own functions."),
  gate("records_answered", "Every record answered: filled in, or none with the reason."),
  gate(
    "description",
    "The eight description sections; Interactions describes the records in prose."
  ),
  gate("origin", "The module's origin set."),
];

/**
 * An ITE EC firmware on an Andes NDS32 core.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ecIteNds32
 */
const ecIteNds32: AnalysisProfile = {
  id: "ec-ite-nds32",
  version: 3,
  title: "ITE EC firmware (NDS32)",
  skill: "ghidra-ec",
  typeGroups: ["Nds32"],
  libraryKinds: ["toolchain", "ite"],
  references: [
    "ghidra-review/SKILL.md",
    "ghidra-ec/reference/it83xx-registers.tsv",
    "ghidra-ec/reference/it83xx-irqs.tsv",
    "ghidra-review/reference/description.md",
  ],
  records: ecRecords,
  gates: [
    ...ecGates(),
    gate(
      "isr_numbers",
      "Every function in IsrIrqTable keeps its Isr_Irq<NNN> or " +
        "Isr_IrqShared_<NNN> prefix with the number the import gave it."
    ),
  ],
  inapplicableTools: ecTools("NDS32"),
  // An EC image has no strings worth a list and no UEFI status-code reports: Functions, its own
  // sections and Search.
  panel: ecHiddenPanel,
};

/**
 * An ITE EC firmware on an 8051 core (IT85xx, IT557x): the records and gates of the NDS32
 * profile, less what only the NDS32 import makes.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ecIte8051
 */
const ecIte8051: AnalysisProfile = {
  id: "ec-ite-8051",
  version: 2,
  title: "ITE EC firmware (8051)",
  skill: "ghidra-ec",
  typeGroups: ["I8051"],
  libraryKinds: ["toolchain", "ite"],
  references: [
    "ghidra-review/SKILL.md",
    "ghidra-ec/SKILL.md",
    "ghidra-ec/reference/it83xx-registers.tsv",
    "ghidra-review/reference/description.md",
  ],
  // Where the host's EC RAM window lies in XDATA is each firmware's own choice: no base, so no
  // address is computed from one (issue 640629ec).
  records: ecRecords.map((each) => {
    const { ec_ram_base: _, ...parameters } = each.parameters;
    return { ...each, parameters };
  }),
  gates: ecGates(),
  inapplicableTools: ecTools("8051"),
  panel: ecHiddenPanel,
};

/** `record` with the fields of `change` in its column `id`: upstream changes a copy in place. */
const withColumn = (
  record: ProfileRecord,
  id: string,
  change: Partial<ProfileColumn>
): ProfileRecord => ({
  ...record,
  columns: record.columns.map((each) => (each.id === id ? { ...each, ...change } : each)),
});

/**
 * An ENE EC firmware (904x, 905x, 9800): the ITE 8051 profile, less what is ITE's own: its register
 * map, its library routines, and the names of its pins and SMBus channels.
 *
 * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.ecEne8051
 */
const ecEne8051: AnalysisProfile = {
  ...ecIte8051,
  id: "ec-ene-8051",
  version: 2,
  title: "ENE EC firmware (8051)",
  libraryKinds: ["toolchain"],
  references: ecIte8051.references.filter((each) => !each.includes("it83xx")),
  records: ecIte8051.records.map((each) => {
    if (each.id === "gpio") {
      return withColumn(each, "pin", {
        pattern: "GPIO[0-7][0-9A-F]",
        summary:
          "The GPIO pin by its number in hex, as the board's schematic names it: " +
          "GPIO00…GPIO7F. A keyboard-scan pin too: its KSO or KSI name goes in the row's note.",
      });
    }
    if (each.id === "smbus_peers") {
      return withColumn(each, "channel", {
        values: ["0", "1", "2", "3", "4", "5"],
        summary:
          'The SMBus channel by the index the firmware picks its register block with, "0"…"5" as text ' +
          "(KB9542: 0x1600, 0x1700, 0x2100, 0x2200, 0x2300; 5, by inference, 0x2400).",
      });
    }
    return each;
  }),
};

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.catalogue */
const catalogue: readonly AnalysisProfile[] = [uefi, ecIteNds32, ecIte8051, ecEne8051];

/** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile */
export const AnalysisProfile = {
  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.init */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      id: c.decode("id", readString),
      version: c.decode("version", readInt),
      title: c.decode("title", readString),
      skill: c.decode("skill", readString),
      typeGroups: c.decode("type_groups", strings),
      libraryKinds: c.decode("library_kinds", strings),
      references: c.decode("references", strings),
      records: c.decode("records", readArray(ProfileRecord.decode)),
      gates: c.decode(
        "gates",
        readArray((item, at) => {
          const g = Keyed.of(item, at);
          return { id: g.decode("id", readString), summary: g.decode("summary", readString) };
        })
      ),
      inapplicableTools: c.decode(
        "inapplicable_tools",
        readArray((item, at) => {
          const t = Keyed.of(item, at);
          return { tool: t.decode("tool", readString), hint: t.decode("hint", readString) };
        })
      ),
      panel: c.decodeIfPresent("panel", profilePanel),
    };
  }) as Read<AnalysisProfile>,

  /** @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.encode */
  encode(profile: AnalysisProfile, encoding: ProfileEncoding = {}): Encoded {
    return {
      id: profile.id,
      version: profile.version,
      title: profile.title,
      skill: profile.skill,
      type_groups: profile.typeGroups,
      library_kinds: profile.libraryKinds,
      references: profile.references,
      records: profile.records.map((each) => ProfileRecord.encode(each, encoding)),
      gates: profile.gates.map((g) => ({ id: g.id, summary: g.summary })),
      inapplicable_tools: profile.inapplicableTools.map((t) => ({ tool: t.tool, hint: t.hint })),
      panel:
        !encoding.omitsPanel && profile.panel !== undefined
          ? encodePanel(profile.panel)
          : undefined,
    };
  },

  /**
   * Whether the Code panel shows built-in `section` for this profile.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.shows
   */
  shows(profile: AnalysisProfile, section: BuiltInSection): boolean {
    return !(profile.panel?.builtIn.some((v) => v.section === section && !v.shown) ?? false);
  },

  /**
   * The records the panel adds sections for, in their order: those no built-in section already
   * draws.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.addedPanelRecords
   */
  addedPanelRecords(profile: AnalysisProfile): ProfileRecord[] {
    return profile.records
      .filter((each) => each.panel !== undefined && each.panel.replaces === undefined)
      .sort((a, b) => (a.panel?.order ?? 0) - (b.panel?.order ?? 0));
  },

  /**
   * `"<id>@<version>"`, as a revision records it.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.stamp
   */
  stamp(profile: AnalysisProfile): string {
    return `${profile.id}@${profile.version}`;
  },

  /**
   * The type group of a module of `bits` (32 or 64): the profile's only group, or `Ia32`/`X64`
   * by bitness; undefined when the bitness is needed and not known.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.typeGroup
   */
  typeGroup(profile: AnalysisProfile, bits: number | undefined): string | undefined {
    if (profile.typeGroups.length === 1) return profile.typeGroups[0];
    switch (bits) {
      case 32:
        return profile.typeGroups.find((group) => group === "Ia32");
      case 64:
        return profile.typeGroups.find((group) => group === "X64");
      default:
        return undefined;
    }
  },

  /**
   * The inapplicable entry for `tool`, when the profile has one.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.inapplicable
   */
  inapplicable(profile: AnalysisProfile, name: string): InapplicableTool | undefined {
    return profile.inapplicableTools.find((each) => each.tool === name);
  },

  // MARK: - Deriving

  /**
   * The module kinds a UEFI review reads.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.uefiKinds
   */
  uefiKinds: new Set(["PE32", "TE"]) as ReadonlySet<string>,

  /**
   * The profile of a module of `kind` (`PE32`, `TE`, `EC`) and, for an EC module, chip
   * `ecFamily`. Undefined for any other: an unknown kind is refused rather than given UEFI's
   * rules, since a fallback would silently move the module to another profile the day one is
   * added for its kind.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.derive
   */
  derive(kind: string | undefined, ecFamily: string | undefined): AnalysisProfile | undefined {
    if (kind === undefined) return undefined;
    if (AnalysisProfile.uefiKinds.has(kind)) return uefi;
    if (kind === "EC" && ecFamily === "ite-nds32") return ecIteNds32;
    if (kind === "EC" && ecFamily === "ite-8051") return ecIte8051;
    if (kind === "EC" && ecFamily === "ene-8051") return ecEne8051;
    return undefined;
  },

  /**
   * The profile `stamp` names, at its current version only.
   *
   * @upstream Packages/AnalysisProfiles/Sources/AnalysisProfiles/AnalysisProfile.swift#AnalysisProfile.named
   */
  named(stamp: string): AnalysisProfile | undefined {
    return catalogue.find((profile) => AnalysisProfile.stamp(profile) === stamp);
  },

  catalogue,
  uefi,
  ecIteNds32,
  ecIte8051,
  ecEne8051,
  kbcPortsSummary,
  acpiPortsSummary,
  oemPortsSummary,
  ecRecords,
};
