import {
  type AnalysisProfile,
  type ProfileColumn,
  ProfileRecord,
  RecordStatus,
} from "@/core/codeAnalysis/analysisProfile";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import type { ECRegisterPin } from "@/core/codeAnalysis/ecRegisterRegistry";
import { ModuleRecords, type RecordRow, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { currentLanguage, L } from "@/core/localization/localization";
import { ECRuntimeLayout } from "@/firmware/ecRuntimeData/ecRuntimeData";
import type { ECRuntimeReport, ECRuntimeValue } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import type { DetailTable, DetailTableLink } from "@/tools/toolDetail";
import { ecRuntimeLogTable } from "@/tools/uefi/uefiECRuntimeTables";
import type {
  NavigatorColor,
  NavigatorMarkSpec,
  NavigatorSymbol,
} from "@/ui/code/codeNavigatorMarks";
import { type CodeRecordGroup, CodeRecordSection, trimSpaces } from "@/ui/code/codeRecordSection";

/**
 * An item of the section's list: a branch of a grouped record, or a row.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordGroupItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordRowItem
 * @upstream-differs a tagged value the list draws, where upstream's are the outline's objects
 */
export type RecordListItem =
  | { readonly kind: "group"; readonly group: CodeRecordGroup }
  | { readonly kind: "row"; readonly row: RecordRow };

/**
 * Whether a branch has words behind its (i): the profile's for its value, or the review's note.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#RecordGroupItem.hasInfo
 */
export const groupHasInfo = (group: CodeRecordGroup): boolean =>
  group.summary !== undefined || group.note !== undefined;

/** A place a value of the details leads to: its words, and what following it does. */
export interface RecordPlace {
  readonly title: string;
  readonly follow: () => void;
}

/**
 * A cell of a small table of the details: an SMBus device's command, R/W, size or meaning, a
 * byte in the code font.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.commandsGrid
 */
export interface RecordDetailCell {
  readonly text: string;
  readonly code: boolean;
}

/**
 * An entry of the selected row's details, in order: a field — its name and its value as text,
 * and, where the value leads somewhere, the places it names, each drawn as a link with
 * `separator` between — or a small table of its own, drawn under the fields.
 */
export interface RecordDetailEntry {
  readonly name: string;
  readonly value: string;
  readonly links?: readonly RecordPlace[] | undefined;
  readonly separator?: string | undefined;
  readonly table?: readonly (readonly RecordDetailCell[])[] | undefined;
}

/** The selected row's details: what the details pane draws. */
export interface RecordDetails {
  /** The row's key text: the details' subject. */
  readonly subject: string;
  readonly title: string;
  /** The main text, whole, as one of the fields says it; empty where there is none. */
  readonly sentence: string;
  readonly entries: readonly RecordDetailEntry[];
  /**
   * A chip read's event log, after the fields: the table the UEFI tree's EC run-time data node
   * shows, each event's (i) linking to the code that writes and reads the log.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.addEventLog
   */
  readonly eventLog: DetailTable | undefined;
  /**
   * What each link of the details does, by the index a `DetailsLink` carries: the fields' links
   * and the back-references', in order.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.linkActions
   */
  readonly linkActions: readonly (() => void)[];
}

/**
 * A place a table in the details links to: one of the details' links, by its index in
 * `linkActions`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#DetailsLink
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#DetailsLink.index
 */
export interface DetailsLink {
  readonly index: number;
}

/**
 * What a row's line is made of: the key in the code font, a short tag after it in bold orange, the
 * row's one mark — an inferred row's — and the label, which starts in one column past the widest
 * key. An interrupt the firmware leaves off reads in grey; a pin's net is bold.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.outlineView
 */
export interface RecordRowDrawing {
  readonly key: string;
  readonly tag: string | undefined;
  /** What the row's mark says, the mark drawn after the key; nothing with no mark. */
  readonly mark: string | undefined;
  readonly label: string;
  /** The start of the label that is the pin's net, drawn bold. */
  readonly net: string | undefined;
  /**
   * A chip read's value, standing first after the key in bold: the label after it may be cut at
   * the list's width, the value not.
   */
  readonly dumped: string | undefined;
  readonly inference: boolean;
  readonly off: boolean;
  /** No pointer words that repeat the line: the note only, or what the mark says. */
  readonly tooltip: string | undefined;
}

/** The SF Symbols a record's sign may be, drawn after them here. */
const RECORD_SYMBOLS: readonly NavigatorSymbol[] = [
  "bolt",
  "arrow.left.arrow.right",
  "memorychip",
  "point.3.connected.trianglepath.dotted",
  "cable.connector",
  "internaldrive",
];

/**
 * The symbol the marks draw for a profile's SF Symbol name; undefined for one they do not.
 *
 * @web-only a browser has no SF Symbols: the marks draw the ones the catalogue's profiles name
 */
export function recordSymbol(name: string): NavigatorSymbol | undefined {
  return RECORD_SYMBOLS.find((each) => each === name);
}

/**
 * A navigator tab for one kind of record a review keeps — an EC image's interrupts, host commands,
 * EC RAM and so on, as the module's analysis profile declares them — apart from how it is drawn:
 * the legend's words, the rows shown and the branches open, the row chosen and its details, the
 * places its values lead to, and where the reader left each record. `CodeRecordPanel` draws it.
 *
 * The rows come from the review document of the revision the pane shows (`setRecords`); until it
 * is read, the manifest's statuses stand for it. In the details an address is a link
 * (`onOpenAddress`) and a value naming a row of another record switches to that record and
 * selects the row; so does a row of another record that names this one.
 *
 * A record with `groupBy` is a tree: a branch per value of that column, with the value's short
 * name (`valueTitles`) and, where the value has words of its own (`valueSummaries`), an (i) for
 * them; such a value is a branch even with no rows. A filter hides a branch none of whose rows
 * match.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView
 * @upstream-differs a model the React panel draws, where upstream's is one view
 */
// help: panel.code.record-sections
export class CodeRecordSectionState {
  /**
   * The record id the section shows, undefined before the first `show`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.recordID
   */
  recordID: string | undefined;
  /**
   * Opens an address of the module — a `code` or `data` value clicked.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.onOpenAddress
   */
  onOpenAddress: ((address: CodeAddress) => void) | undefined;
  /**
   * Puts another record's tab in front; the section then selects the row a ref named. Undefined
   * shows the record here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.onShowRecord
   */
  onShowRecord: ((id: string) => void) | undefined;
  /**
   * How an address of code reads: the function's name and the address; the address alone without
   * it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.placeText
   */
  placeText: ((address: CodeAddress) => string) | undefined;
  /**
   * Lists the code that uses an EC RAM row: its address in the EC, its width in bytes and its
   * name.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.onShowUsages
   */
  onShowUsages: ((address: CodeAddress, width: number, name: string) => void) | undefined;
  /**
   * Called after every change, for the view drawing it.
   *
   * @web-only upstream's view redraws itself
   */
  onChange: (() => void) | undefined;

  private profile: AnalysisProfile | undefined;
  private records = new ModuleRecords();
  /** The chip's package pins by bit name, from the register registry. */
  private pins: ReadonlyMap<string, ECRegisterPin> = new Map();
  /**
   * What a chip read of the module holds in its flash data area, read by the built-in parser: a
   * flash area row shows its value after its key, and its details what the value means — the
   * event log its records. Undefined where the dump is not a chip read this build can read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.runtime
   */
  private runtimeReport: ECRuntimeReport | undefined;
  /** The manifest's statuses, while the document is not read. */
  private statuses: Readonly<Record<string, string>> = {};
  private record: ProfileRecord | undefined;
  private fallbackTitle = "";
  private storedNote: string | undefined;
  private storedScope: string | undefined;
  private storedNotChecked: string | undefined;
  private storedOpenHead: string | undefined;
  private titleText = "";
  /** Every row of the record, in the document's (key) order. */
  private allRows: RecordRow[] = [];
  /**
   * The rows shown: filtered, branch after branch for a grouped record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownRows
   */
  shownRows: readonly RecordRow[] = [];
  /** The outline's items: branches for a grouped record, rows otherwise. */
  private items: RecordListItem[] = [];
  /** The branches the reader closed, by value; every other one is open. */
  private collapsedGroups = new Set<string>();
  /** The key text of a row to select once the record is shown. */
  private pendingSelection: string | undefined;
  /**
   * Where the reader left each record: the selected row's key and the list's scroll, kept while
   * the pane lives, so a tab switched away from and back — or a new revision — shows the same row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.places
   */
  private places = new Map<string, { key: string | undefined; scroll: number }>();
  /** The filter at the foot. */
  private filterText = "";
  /** The row selected: one at a time, its details under the list. */
  private selectedRow: RecordRow | undefined;
  /**
   * The list's scroll as the view last reported it; set here when a record is shown, and
   * `scrollVersion` counted, for the view to scroll to it.
   *
   * @web-only the scroll is the page's, read and set through the view
   */
  scrollTop = 0;
  scrollVersion = 0;
  /**
   * The words the last (i) showed, for the tests.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownPopoverText
   */
  shownPopoverText: string | undefined;
  /**
   * The (i) open over the section: the status's, or a branch's by its value.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.popover
   */
  popover:
    | { readonly kind: "status" }
    | { readonly kind: "group"; readonly value: string }
    | undefined;

  /**
   * Notes the shown record's selected row and scroll in `places`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.rememberPlace
   */
  private rememberPlace(): void {
    // A record with no rows on screen has no place to give: between two revisions the rows are let
    // go before the new ones are read, and noting that empty list would lose the row the reader had.
    if (this.recordID === undefined || this.record === undefined || this.allRows.length === 0) {
      return;
    }
    const selected = this.selectedRow;
    const key = selected === undefined ? undefined : this.section.keyText(selected);
    this.places.set(this.recordID, { key, scroll: this.scrollTop });
  }

  private changed(): void {
    this.onChange?.();
  }

  // MARK: - What it shows

  /**
   * The records of the revision on screen: the document's when read (`records`), the manifest's
   * statuses until then.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.setRecords
   */
  setRecords(
    records: ModuleRecords | undefined,
    statuses: Readonly<Record<string, string>> | undefined,
    profile: AnalysisProfile | undefined
  ): void {
    this.records = records ?? new ModuleRecords();
    this.statuses = statuses ?? {};
    this.profile = profile;
    if (this.recordID !== undefined) this.show(this.recordID, this.fallbackTitle);
  }

  /**
   * The chip's package pins, by bit name: a GPIO row's key shows its pin.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.setPins
   */
  setPins(pins: ReadonlyMap<string, ECRegisterPin>): void {
    if (samePins(pins, this.pins)) return;
    this.pins = pins;
    if (this.recordID !== undefined) this.show(this.recordID, this.fallbackTitle);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.runtime */
  get runtime(): ECRuntimeReport | undefined {
    return this.runtimeReport;
  }

  /**
   * The chip read's run-time data, as `runtime` says; undefined for a dump that is not one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.setRuntime
   */
  setRuntime(report: ECRuntimeReport | undefined): void {
    if (sameReport(report, this.runtimeReport)) return;
    this.runtimeReport = report;
    if (this.recordID !== undefined) this.show(this.recordID, this.fallbackTitle);
  }

  /**
   * The dump's value for a flash area row, by the row's address; the event log's is how full it
   * is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.runtimeValue
   */
  runtimeValue(
    row: RecordRow
  ): { readonly contents: string; readonly value: ECRuntimeValue | undefined } | undefined {
    const runtime = this.runtimeReport;
    const raw = row.get("address");
    const address = raw === undefined ? undefined : CodeRecordSection.number(raw);
    if (this.record?.id !== "eflash_area" || runtime === undefined || address === undefined) {
      return undefined;
    }
    if (address === ECRuntimeLayout.eventLog) {
      return {
        contents: L(
          "%1$@ of %2$@ records written",
          String(runtime.recordsWritten),
          String(runtime.logRecords)
        ),
        value: undefined,
      };
    }
    const value = runtime.values.find((each) => each.address === address);
    return value === undefined ? undefined : { contents: value.contents, value };
  }

  /**
   * Shows the section of record `id`, `fallbackTitle` being the profile's English title for an id
   * the app has no words for.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.show
   * @upstream-differs no font is handed in: the stylesheet sets the navigator's
   */
  show(id: string, fallbackTitle: string): void {
    this.rememberPlace();
    const changed = this.recordID !== id;
    this.recordID = id;
    this.fallbackTitle = fallbackTitle;
    this.record = this.profile?.records.find((each) => each.id === id);
    this.titleText = CodeRecordSection.title(id, fallbackTitle);
    if (changed) {
      this.filterText = "";
      this.collapsedGroups = new Set();
      this.popover = undefined;
    }

    const stored = this.records.get(id);
    const raw = Object.hasOwn(this.statuses, id) ? this.statuses[id] : undefined;
    const status =
      stored?.status ?? (raw === undefined ? undefined : RecordStatus.of(raw)) ?? "unanswered";
    this.shownStatus = CodeRecordSection.statusText(status, stored?.note);
    const note = status === "none" ? undefined : stored?.note;
    this.storedNote = note;
    const parts = CodeRecordSection.notedParts(
      note,
      status === "none" ? undefined : stored?.notChecked
    );
    this.storedScope = parts.scope;
    this.storedNotChecked = parts.open;
    this.storedOpenHead = parts.head;
    this.allRows = [...(stored?.rows ?? [])].sort(this.section.keyOrder);
    this.applyFilter();
    const pending = this.pendingSelection;
    const place = this.places.get(id);
    if (pending !== undefined) {
      this.pendingSelection = undefined;
      this.select(pending);
    } else if (place !== undefined) {
      // Back to this record, or a new revision of it: the row the reader left selected, if its
      // key is still there, and the scroll where it was.
      if (place.key !== undefined) this.select(place.key);
      this.scrollTo(place.scroll);
    } else if (changed) {
      this.scrollTo(0);
    }
    this.changed();
  }

  private scrollTo(top: number): void {
    this.scrollTop = top;
    this.scrollVersion += 1;
  }

  /**
   * What a section with no rows says.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.emptyText
   */
  static get emptyText(): string {
    return L("The review has recorded none yet. They appear here when the review is published.");
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.noSelectionText */
  static get noSelectionText(): string {
    return L("Select a row to see its details.");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.confidenceTitle */
  static get confidenceTitle(): string {
    return L("Confidence");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.inferenceTitle */
  static get inferenceTitle(): string {
    return L("Inference");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.establishedTitle */
  static get establishedTitle(): string {
    return L("Established");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.noteTitle */
  static get noteTitle(): string {
    return L("Note");
  }
  /**
   * Back-references in the details: the rows of another record that name this one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.usedByCommandsTitle
   */
  static get usedByCommandsTitle(): string {
    return L("Used by host commands");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.flashAreasTitle */
  static get flashAreasTitle(): string {
    return L("Flash data areas");
  }

  // MARK: - What it says, for the view and the tests

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownTitle */
  get shownTitle(): string {
    return this.titleText;
  }

  /**
   * The status alone, without the note after it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownStatus
   */
  shownStatus = "";

  /** The status as the legend's line ends it: without its full stop. */
  get shortStatus(): string {
    const text = this.shownStatus;
    return text.endsWith(".") ? text.slice(0, -1) : text;
  }

  /**
   * The legend's one line: the record's name and its status.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownLegendLine
   */
  get shownLegendLine(): string {
    return `${this.titleText} · ${this.shortStatus}`;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownNote */
  get shownNote(): string {
    return this.storedNote ?? "";
  }

  /**
   * Whether the status has an (i): the review's words on what the rows cover, or on what it has
   * not checked.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.statusInfo
   */
  get hasStatusInfo(): boolean {
    return this.storedScope !== undefined || this.storedNotChecked !== undefined;
  }

  /**
   * The branches shown, in order: the value, the branch's words, its long words and how many rows
   * it holds.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownGroups
   */
  get shownGroups(): { value: string; title: string; summary: string | undefined; rows: number }[] {
    return this.items.flatMap((item) =>
      item.kind === "group"
        ? [
            {
              value: item.group.value,
              title: item.group.label,
              summary: item.group.summary,
              rows: item.group.rows.length,
            },
          ]
        : []
    );
  }

  /**
   * The list's items as they stand: branches for a grouped record, rows otherwise.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.items
   */
  get listItems(): readonly RecordListItem[] {
    return this.items;
  }

  /**
   * The outline's rows as they are drawn: each branch, and under an open one its rows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.table
   * @upstream-differs the rows the outline would number, worked out from the open branches
   */
  get tableRows(): RecordListItem[] {
    return this.items.flatMap((item): RecordListItem[] =>
      item.kind === "group" && this.isOpen(item.group.value)
        ? [item, ...item.group.rows.map((row): RecordListItem => ({ kind: "row", row }))]
        : [item]
    );
  }

  /**
   * Whether the rows stand under branches.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.isGrouped
   */
  get isGrouped(): boolean {
    return this.items[0]?.kind === "group";
  }

  /** Whether the branch of `value` is open. */
  isOpen(value: string): boolean {
    return !this.collapsedGroups.has(value);
  }

  /**
   * The branch the reader closes stays closed as the rows are shown anew; one opened is open.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.didClose
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.didOpen
   */
  setOpen(value: string, open: boolean): void {
    if (open === this.isOpen(value)) return;
    if (open) this.collapsedGroups.delete(value);
    else this.collapsedGroups.add(value);
    // A row of the branch closed is no longer on the outline: nothing is chosen.
    const selected = this.selectedRow;
    if (!open && selected !== undefined && !this.isDrawn(selected)) this.selectedRow = undefined;
    this.changed();
  }

  /**
   * The outline's row of the data row whose key text is `key`, if it is drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.tableRow
   */
  private tableRow(key: string): RecordRow | undefined {
    const section = this.section;
    for (const item of this.items) {
      const rows = item.kind === "group" ? item.group.rows : [item.row];
      for (const row of rows) {
        if (section.keyText(row) !== key) continue;
        return this.isDrawn(row) ? row : undefined;
      }
    }
    return undefined;
  }

  /** Whether `row` is on the outline: listed, and not in a closed branch. */
  private isDrawn(row: RecordRow): boolean {
    return this.items.some((item) =>
      item.kind === "group"
        ? this.isOpen(item.group.value) && item.group.rows.includes(row)
        : item.row === row
    );
  }

  /**
   * What the list says with no row shown; empty while it shows rows, or for a record whose
   * answer is none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownEmptyText
   */
  get shownEmptyText(): string {
    const empty = this.allRows.length === 0;
    const hidden =
      this.shownRows.length > 0 ||
      (empty && this.records.get(this.recordID ?? "")?.status === "none");
    if (hidden) return "";
    return empty ? CodeRecordSectionState.emptyText : L("Nothing matches the search.");
  }

  /**
   * Whether the filter bar stands at the foot: not for a record with no rows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.filterBar
   */
  get showsFilter(): boolean {
    return this.allRows.length > 0;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.searchField */
  get filter(): string {
    return this.filterText;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.setFilter */
  setFilter(text: string): void {
    this.filterText = text;
    this.applyFilter();
    this.changed();
  }

  /** The row selected, if any. */
  get selected(): RecordRow | undefined {
    return this.selectedRow;
  }

  /**
   * Chooses a row, as a click on it does; undefined chooses none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.selectionChanged
   */
  choose(row: RecordRow | undefined): void {
    if (row === this.selectedRow) return;
    this.selectedRow = row;
    this.changed();
  }

  /**
   * The text of `column` id of `row`, as the details write it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.cellText
   */
  cellText(row: RecordRow, id: string): string {
    const column = this.section.columns.find((each) => each.id === id);
    return column === undefined ? "" : this.section.text(row, column);
  }

  /**
   * The list's line of an item: a row's key, a chip read's value, and its label; empty on a
   * branch.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.listText
   */
  listText(item: RecordListItem): string {
    if (item.kind === "group") return "";
    const section = this.section;
    const label = [this.runtimeValue(item.row)?.contents, section.label(item.row)]
      .filter((each): each is string => each !== undefined && each !== "")
      .join("  ");
    return CodeRecordSection.line(section.keyDisplay(item.row), label);
  }

  /**
   * Follows the value of column `id` of `row`, as a click on it in the details does: the first
   * place it names.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.click
   */
  click(row: RecordRow, id: string): void {
    const column = this.section.columns.find((each) => each.id === id);
    if (column === undefined) return;
    this.placesOf(row, column)[0]?.follow();
  }

  /**
   * The rows' TSV, as Copy Row puts it on the pasteboard: every column of each row, by tabs.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.tsv
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.copyRows
   */
  tsv(rows: readonly RecordRow[]): string {
    const section = this.section;
    return rows
      .map((row) => section.columns.map((column) => section.text(row, column)).join("\t"))
      .join("\n");
  }

  // MARK: - Words of a row

  /**
   * The record's words and order, apart from the drawing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.section
   */
  get section(): CodeRecordSection {
    return new CodeRecordSection(this.profile, this.record, this.pins);
  }

  /**
   * What the row's one mark says, the mark standing after its key: the dashed circle of an
   * inferred row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.mark
   */
  mark(row: RecordRow): string | undefined {
    if (!CodeRecordSection.isInference(row)) return undefined;
    return CodeRecordSection.inferenceToolTip(RecordValue.stringOf(row.get("note")));
  }

  /**
   * A row's line, in its parts.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.outlineView
   */
  drawing(row: RecordRow): RecordRowDrawing {
    const section = this.section;
    const id = this.record?.id;
    const mark = this.mark(row);
    const label = section.label(row);
    const net = id === "gpio" ? RecordValue.stringOf(row.get("net")) : undefined;
    // A pin's line is net and label: its function is the pointer's.
    const tooltip =
      id === "gpio"
        ? [RecordValue.stringOf(row.get("function")) ?? mark, section.pinNote(row)]
            .filter((each): each is string => each !== undefined)
            .join("\n")
        : (mark ?? RecordValue.stringOf(row.get("note")));
    const enabled = row.get("enabled_by_firmware");
    return {
      key: section.keyDisplay(row),
      tag: section.tag(row),
      mark,
      label,
      net: net !== undefined && net !== "" && label.startsWith(net) ? net : undefined,
      dumped: this.runtimeValue(row)?.contents,
      inference: CodeRecordSection.isInference(row),
      // An interrupt the firmware leaves off reads in grey.
      off: id === "irq_map" && enabled?.kind === "bool" && !enabled.value,
      tooltip: tooltip === "" ? undefined : tooltip,
    };
  }

  /**
   * A record's colour, which its sign is drawn on.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.recordColor
   */
  static recordColor(record: string | undefined): NavigatorColor | undefined {
    switch (record) {
      case "irq_map":
        return "orange";
      case "host_commands":
        return "teal";
      // Dark green on a light list; the system's green on a dark one.
      case "ec_ram":
        return "ecRam";
      case "smbus_peers":
        return "indigo";
      case "gpio":
        return "brown";
      case "eflash_area":
        return "green";
      default:
        return undefined;
    }
  }

  /**
   * A record's mark, on its branches and its rows alike: the section's own sign on the record's
   * colour, as the Interfaces tab's headings carry theirs. No record has a letter: the letters
   * belong to the code's own nodes — but a pin's branch reads I/O, as the trade writes it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.sectionMark
   */
  static sectionMark(record: ProfileRecord | undefined): NavigatorMarkSpec | undefined {
    const name = record?.panel?.symbol;
    const color = CodeRecordSectionState.recordColor(record?.id);
    if (name === undefined || color === undefined) return undefined;
    if (record?.id === "gpio") return { glyph: { kind: "letter", text: "I/O" }, color };
    const symbol = recordSymbol(name);
    return symbol === undefined ? undefined : { glyph: { kind: "symbol", symbol }, color };
  }

  /** The shown record's mark. */
  get recordMark(): NavigatorMarkSpec | undefined {
    return CodeRecordSectionState.sectionMark(this.record);
  }

  // MARK: - The (i) popovers

  /**
   * Shows the review's note on the record from the (i) after its status: what the rows cover,
   * then — under a warning — what is not checked yet. The status is on the line the (i) stands
   * in, and is not said again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showStatusInfo
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.legendTitleClicked
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.statusInfoClicked
   */
  showStatusInfo(): void {
    if (!this.hasStatusInfo) return;
    this.shownPopoverText = [this.storedScope, this.storedNotChecked]
      .filter((each): each is string => each !== undefined)
      .join("\n\n");
    this.popover = { kind: "status" };
    this.changed();
  }

  /** What the status's popover holds: the scope, and the open part under its head. */
  get statusInfo(): {
    scope: string | undefined;
    open: { head: string; text: string } | undefined;
  } {
    const open = this.storedNotChecked;
    return {
      scope: this.storedScope,
      open:
        open === undefined
          ? undefined
          : {
              head:
                this.storedOpenHead === "Partial:"
                  ? CodeRecordSectionState.partialTitle
                  : CodeRecordSectionState.notCheckedTitle,
              text: open,
            },
    };
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.notCheckedTitle */
  static get notCheckedTitle(): string {
    return L("Not checked:");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.partialTitle */
  static get partialTitle(): string {
    return L("Partial:");
  }

  /**
   * Shows the (i) of the branch of `value`: what the ports are, from the profile, then what the
   * review says of this branch — what it covered and left out there.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showGroupInfo
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.groupInfoClicked
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showInfo
   */
  showGroupInfo(value: string): void {
    const group = this.groupOf(value);
    if (group === undefined || !groupHasInfo(group)) return;
    this.shownPopoverText = groupInfoText(group);
    this.popover = { kind: "group", value };
    this.changed();
  }

  /** The (i) closed. */
  closePopover(): void {
    if (this.popover === undefined) return;
    this.popover = undefined;
    this.changed();
  }

  /** The branch of `value`, as it is shown. */
  groupOf(value: string): CodeRecordGroup | undefined {
    for (const item of this.items) {
      if (item.kind === "group" && item.group.value === value) return item.group;
    }
    return undefined;
  }

  // MARK: - Details

  /**
   * The selected row's details: its key and the review's label as the title, then its fields in
   * the record's order — facts, the main text whole among them, then the places it leads to as
   * links, then the rows of other records that name it — and last the confidence and the note.
   * Each text once: no first sentence over the text it starts, no field for the branch the row
   * stands in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showDetails
   */
  get details(): RecordDetails | undefined {
    const values = this.selectedRow;
    if (values === undefined) return undefined;
    const section = this.section;
    const record = this.record;
    const entries: RecordDetailEntry[] = [];
    const linkActions: (() => void)[] = [];
    let sentence = "";
    const label = RecordValue.stringOf(values.get("label")) ?? "";
    const title =
      label === "" ? section.keyDisplay(values) : `${section.keyDisplay(values)} · ${label}`;
    // First what the dump holds there, as the UEFI tree's detail says it. The event log is its
    // table, after the fields, and its note says how full it is.
    let eventLog: ECRuntimeReport | undefined;
    const dumped = this.runtimeValue(values);
    if (dumped !== undefined) {
      if (dumped.value !== undefined) {
        entries.push({ name: CodeRecordSectionState.inThisDumpTitle, value: dumped.contents });
        entries.push({
          name: CodeRecordSectionState.dumpMeaningTitle,
          value: [`${dumped.value.meaning}.`, ...dumped.value.explanation].join("\n\n"),
        });
      } else {
        eventLog = this.runtimeReport;
      }
    }
    // The code that writes and reads the log, under each event's (i).
    const logLinks: DetailTableLink[] = [];
    const titled = new Set(
      (record?.key ?? []).filter((id) => id !== record?.groupBy && id !== "mode")
    );
    // The branch the row stands in says its value already.
    const shown = section.columns.filter(
      (column) => !(column.id === "label" || column.id === record?.groupBy || titled.has(column.id))
    );
    for (const column of shown) {
      if (CodeRecordSection.isLink(column)) continue;
      const text = section.text(values, column).trim();
      if (text === "" || text === label) continue;
      const name = CodeRecordSection.columnTitle(column.title);
      if (column.id === section.mainColumn?.id) sentence = text;
      if (column.kind === "rows") {
        // A small table of its own, under the rows, as a panel adds what is its own after the
        // list.
        entries.push({
          name,
          value: text,
          table: this.commandsGrid(values.get(column.id), column),
        });
      } else {
        entries.push({
          name,
          value: column.kind === "enum" ? CodeRecordSection.valueTitle(text) : text,
        });
      }
    }
    for (const column of shown) {
      if (!CodeRecordSection.isLink(column)) continue;
      // An EC RAM field's code is its Show Usages, in the row's menu.
      if (
        column.id === CodeRecordSectionState.ecRamUsersColumn &&
        record?.id === CodeRecordSectionState.ecRamRecord
      ) {
        continue;
      }
      const places = this.placesOf(values, column);
      if (places.length === 0) continue;
      // The field's links are the event log's too, by the same indices.
      const first = linkActions.length;
      linkActions.push(...places.map((place) => place.follow));
      entries.push(linked(CodeRecordSection.columnTitle(column.title), places, ", "));
      if (eventLog !== undefined) {
        places.forEach((place, offset) => {
          logLinks.push({
            text: `${CodeRecordSection.columnTitle(column.title)}: ${place.title}`,
            target: { index: first + offset } satisfies DetailsLink,
          });
        });
      }
    }
    for (const [name, places] of this.backReferences(values)) {
      if (places.length === 0) continue;
      linkActions.push(...places.map((place) => place.follow));
      entries.push(linked(name, places, "\n"));
    }
    entries.push({
      name: CodeRecordSectionState.confidenceTitle,
      value: CodeRecordSection.isInference(values)
        ? CodeRecordSectionState.inferenceTitle
        : CodeRecordSectionState.establishedTitle,
    });
    const note = RecordValue.stringOf(values.get("note"));
    if (note !== undefined && note !== "") {
      entries.push({ name: CodeRecordSectionState.noteTitle, value: note });
    }
    return {
      subject: section.keyText(values),
      title,
      sentence,
      entries,
      eventLog:
        eventLog === undefined
          ? undefined
          : ecRuntimeLogTable(eventLog, logLinks, currentLanguage()),
      linkActions,
    };
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.inThisDumpTitle */
  static get inThisDumpTitle(): string {
    return L("In this dump");
  }
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.dumpMeaningTitle */
  static get dumpMeaningTitle(): string {
    return L("What it means");
  }

  /**
   * Follows one of the details' links, as a link under an event's (i) does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.followLink
   */
  followLink(link: DetailsLink): void {
    this.details?.linkActions[link.index]?.();
  }

  /**
   * The event log's table in the details, for the tests.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownEventLog
   */
  get shownEventLog(): DetailTable | undefined {
    return this.details?.eventLog;
  }

  /**
   * The event log's lines in the details, for the tests.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownEvents
   */
  get shownEvents(): string[] {
    const details = this.details;
    if (details?.eventLog === undefined) return [];
    return (this.runtimeReport?.events ?? []).map(
      (event) => `${event.number}. ${event.code} ${event.meaning}`
    );
  }

  /**
   * The details shown: each field's name and value, in order.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownDetails
   */
  get shownDetails(): { name: string; value: string }[] {
    return (this.details?.entries ?? []).map((entry) => ({ name: entry.name, value: entry.value }));
  }

  /**
   * The details' title.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownDetailTitle
   */
  get shownDetailTitle(): string {
    return this.details?.title ?? "";
  }

  /**
   * The main text of the selected row, whole, as the details say it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.shownDetailSentence
   */
  get shownDetailSentence(): string {
    return this.details?.sentence ?? "";
  }

  /**
   * Rows of other records that name this one: the host commands that touch an EC RAM field, the
   * flash areas a host command reaches.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.backReferences
   */
  private backReferences(row: RecordRow): [string, RecordPlace[]][] {
    const profile = this.profile;
    const record = this.record;
    if (profile === undefined || record === undefined) return [];
    const section = this.section;
    const key = section.keyText(row);
    const found: [string, RecordPlace[]][] = [];
    for (const other of profile.records) {
      if (other.id === record.id) continue;
      for (const column of other.columns) {
        if (column.ref !== record.id) continue;
        const rows = (this.records.get(other.id)?.rows ?? []).filter((candidate) => {
          const value = candidate.get(column.id);
          const named =
            column.kind === "list"
              ? (RecordValue.arrayOf(value) ?? [])
              : value === undefined
                ? []
                : [value];
          return named.some((item) => refKey(item, record.key) === key);
        });
        if (rows.length === 0) continue;
        const words = section.of(other);
        const ordered = [...rows].sort(words.keyOrder);
        const name =
          other.id === "host_commands"
            ? CodeRecordSectionState.usedByCommandsTitle
            : other.id === "eflash_area"
              ? CodeRecordSectionState.flashAreasTitle
              : CodeRecordSection.title(other.id, other.title);
        found.push([
          name,
          ordered.map((target) => {
            const targetKey = ModuleRecords.rowKey(target, other.key);
            return {
              title: words.rowLine(target),
              follow: () => this.showRef(other.id, targetKey),
            };
          }),
        ]);
      }
    }
    return found;
  }

  /**
   * An SMBus device's commands: a small table of command, R/W, size and meaning.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.commandsGrid
   */
  private commandsGrid(
    value: RecordValue | undefined,
    column: ProfileColumn
  ): RecordDetailCell[][] {
    const inner = column.columns ?? [];
    return (RecordValue.arrayOf(value) ?? []).map((item) => {
      const object = RecordValue.objectOf(item) ?? new Map<string, RecordValue>();
      return inner.map((part) => {
        const each = object.get(part.id);
        return {
          text:
            each === undefined
              ? ""
              : CodeRecordSection.valueText(each, part.kind, part, this.profile),
          code: part.kind === "byte",
        };
      });
    });
  }

  // MARK: - Filter and order

  /**
   * The rows the filter keeps, as branches or a list; the row chosen before stays chosen while
   * the filter still shows it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.applyFilter
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.filterChanged
   */
  private applyFilter(): void {
    const section = this.section;
    const query = trimSpaces(this.filterText);
    const rows = section.filtered(this.allRows, query);
    const groupBy = this.record?.groupBy;
    const groupColumn =
      groupBy === undefined || this.record === undefined
        ? undefined
        : ProfileRecord.column(this.record, groupBy);
    if (groupColumn !== undefined) {
      const notes = this.records.get(this.recordID ?? "")?.branchNotes ?? new Map<string, string>();
      const groups = CodeRecordSection.groups(
        rows,
        groupColumn,
        query === "",
        Object.fromEntries(notes)
      );
      this.items = groups.map((group) => ({ kind: "group", group }));
      this.shownRows = groups.flatMap((group) => group.rows);
    } else {
      this.items = rows.map((row) => ({ kind: "row", row }));
      this.shownRows = rows;
    }
    const was = this.selectedRow;
    const chosen = was === undefined ? undefined : section.keyText(was);
    this.selectedRow = chosen === undefined ? undefined : this.tableRow(chosen);
  }

  // MARK: - Places

  /**
   * Where a value leads: an address, or a row of another record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.places
   */
  private placesOf(row: RecordRow, column: ProfileColumn): RecordPlace[] {
    const value = row.get(column.id);
    if (value === undefined) return [];
    const kind = column.kind === "list" ? (column.of ?? "text") : column.kind;
    const values = column.kind === "list" ? (RecordValue.arrayOf(value) ?? []) : [value];
    switch (kind) {
      case "code":
      case "data": {
        const addresses = values.flatMap((each) => {
          const number = CodeRecordSection.number(each);
          return number === undefined ? [] : [new CodeAddress(BigInt(number))];
        });
        return addresses.map((address) => ({
          title:
            kind === "code"
              ? (this.placeText?.(address) ?? address.description)
              : address.description,
          follow: () => this.onOpenAddress?.(address),
        }));
      }
      case "ref": {
        const target = column.ref;
        const referenced =
          target === undefined
            ? undefined
            : this.profile?.records.find((each) => each.id === target);
        if (target === undefined || referenced === undefined) return [];
        return values.map((item) => ({
          title: CodeRecordSection.refText(item, column, this.profile),
          follow: () => this.showRef(target, refKey(item, referenced.key)),
        }));
      }
      default:
        return [];
    }
  }

  /**
   * Whether record `id` of the revision on screen has a row whose key is `key`: a GPIO pin,
   * `GPB4`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.hasRow
   */
  hasRow(id: string, key: string): boolean {
    const rows = this.records.get(id)?.rows;
    if (rows === undefined) return false;
    return rows.some((row) => this.keyMatches(row, key, id));
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.keyMatches */
  private keyMatches(row: RecordRow, key: string, id: string): boolean {
    const record = this.profile?.records.find((each) => each.id === id);
    if (record === undefined) {
      return [...row.values()].some((value) => RecordValue.text(value) === key);
    }
    return record.key.some((column) => {
      const value = row.get(column);
      return value !== undefined && RecordValue.text(value) === key;
    });
  }

  /**
   * Opens record `id` at the row whose key is `key` — the key's text (`pin GPF0`), or a value of
   * one of its key columns (`GPF0`).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.open
   */
  open(id: string, key: string): void {
    const record = this.profile?.records.find((each) => each.id === id);
    const row = this.records.get(id)?.rows.find((each) => this.keyMatches(each, key, id));
    if (record !== undefined && row !== undefined) {
      this.showRef(id, ModuleRecords.rowKey(row, record.key));
    } else {
      this.showRef(id, key);
    }
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showRef */
  private showRef(target: string, key: string): void {
    this.pendingSelection = key;
    if (this.onShowRecord !== undefined) this.onShowRecord(target);
    else this.show(target, target);
  }

  /**
   * Selects the row whose key text is `key`, clearing a filter that hides it and opening the
   * branch it stands in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.select
   */
  select(key: string): void {
    const section = this.section;
    if (!this.shownRows.some((row) => section.keyText(row) === key) && this.filterText !== "") {
      this.filterText = "";
      this.applyFilter();
    }
    for (const item of this.items) {
      if (item.kind !== "group") continue;
      if (item.group.rows.some((row) => section.keyText(row) === key)) {
        this.collapsedGroups.delete(item.group.value);
      }
    }
    const row = this.tableRow(key);
    if (row === undefined) return;
    this.selectedRow = row;
    // `scrollRowToVisible`: the view brings the row on screen when this is counted.
    this.revealVersion += 1;
    this.changed();
  }

  /** Counted each time `select` asks the view to bring the selected row on screen. */
  revealVersion = 0;

  // MARK: - Usages

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.ecRamRecord */
  static readonly ecRamRecord = "ec_ram";
  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.ecRamUsersColumn */
  static readonly ecRamUsersColumn = "accessed_by";

  /**
   * An EC RAM row's address in the EC, its width — a row may span several fields — and its name;
   * undefined for any other row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.usageTarget
   */
  usageTarget(row: RecordRow): { address: CodeAddress; width: number; name: string } | undefined {
    if (this.record?.id !== CodeRecordSectionState.ecRamRecord) return undefined;
    const section = this.section;
    const column = section.columns.find((each) => each.compute === "ec_ram_address");
    const text = column === undefined ? undefined : section.computed(row, column);
    const address = text === undefined ? undefined : CodeAddress.fromHex(text);
    if (address === undefined) return undefined;
    const widthValue = row.get("width");
    const width =
      (widthValue === undefined ? undefined : CodeRecordSection.number(widthValue)) ?? 1;
    return {
      address,
      width: Math.max(width, 1),
      name: RecordValue.stringOf(row.get("name")) ?? section.keyText(row),
    };
  }

  /**
   * Whether the row's menu offers Show Usages: on an EC RAM field alone, and only where the pane
   * lists usages.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.menuNeedsUpdate
   */
  offersUsages(row: RecordRow): boolean {
    return this.usageTarget(row) !== undefined && this.onShowUsages !== undefined;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showUsagesChosen */
  showUsages(row: RecordRow): void {
    const target = this.usageTarget(row);
    if (target === undefined) return;
    this.onShowUsages?.(target.address, target.width, target.name);
  }
}

/** The key text of the row a ref value names, by the referenced record's key. */
function refKey(item: RecordValue, key: readonly string[]): string {
  const only = key.length === 1 ? key[0] : undefined;
  return only !== undefined
    ? ModuleRecords.rowKey(new Map([[only, item]]), key)
    : ModuleRecords.rowKey(RecordValue.objectOf(item) ?? new Map(), key);
}

/** A field whose value is links to `places`, `separator` between them. */
function linked(
  name: string,
  places: readonly RecordPlace[],
  separator: string
): RecordDetailEntry {
  return {
    name,
    value: places.map((place) => place.title).join(separator),
    links: places,
    separator,
  };
}

/**
 * What a branch's (i) says: the profile's words for its value, then the review's note.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.showGroupInfo
 */
export function groupInfoText(group: CodeRecordGroup): string {
  return [group.summary, group.note]
    .filter((each): each is string => each !== undefined)
    .join("\n\n");
}

/**
 * Whether two reports say the same: upstream's `ECRuntimeReport` is `Equatable`, and a report
 * made again from the same bytes redraws nothing.
 */
function sameReport(a: ECRuntimeReport | undefined, b: ECRuntimeReport | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two pin maps hold the same pins. */
function samePins(
  a: ReadonlyMap<string, ECRegisterPin>,
  b: ReadonlyMap<string, ECRegisterPin>
): boolean {
  if (a.size !== b.size) return false;
  for (const [key, pin] of a) {
    const other = b.get(key);
    if (other === undefined || other.pin !== pin.pin || other.source !== pin.source) return false;
  }
  return true;
}
