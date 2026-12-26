/**
 * What a tool's detail list says about the thing in focus: a title, label/value
 * rows, and the blocks that are tables rather than rows.
 *
 * Ported from upstream's `UEFIDetailField` / `UEFIDetailTable` /
 * `UEFINodeDetail`. It is shared code rather than the UEFI tool's own because
 * the panel that draws it (`ui/toolPanel/ToolDetail`) is one component for every
 * firmware tool, as upstream's `ToolDetailScroll` is — and a shape that has to
 * cross a worker boundary is plain data, which this is.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailTable
 * @upstream-differs upstream's alias of `DetailTable` for the UEFI target; the web's table is one
 * type for every tool
 */

import { L } from "@/core/localization/localization";
import type { ToolValueTone } from "@/tools/toolValueTone";

/**
 * One label/value row.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField
 */
export interface DetailField {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.label */
  readonly label: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.value */
  readonly value: string;
  /**
   * What the value says, when it is a verdict: the panel draws it bold and in
   * the colour the tone names, and leads a passed check with its tick.
   * `standard` is ordinary text, which is what most fields are.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.tone
   */
  readonly tone: ToolValueTone;
  /**
   * What a verdict was read from, drawn in brackets after the value in the ordinary font and
   * colour: the tone is the verdict's, and the evidence beside it must not borrow it.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.evidence
   * @upstream-differs on the shared field, which the ME panel's rows and its detail both draw
   */
  readonly evidence?: string | undefined;
}

/**
 * A value that reads as a problem — a checksum that does not check out. A `bad`
 * tone is what that is, so this asks the tone rather than keeping a second flag
 * that could disagree with it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.isProblem
 */
export const isProblemField = (one: DetailField): boolean => one.tone === "bad";

/**
 * A cell, and whether it is an answer worth colouring.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell
 */
export interface DetailCell {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.text */
  readonly text: string;
  /**
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.tone
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.Tone
   *
   * `quiet` is words that explain the row rather than state its value, in the
   * secondary colour.
   */
  readonly tone: "plain" | "yes" | "no" | "quiet";
  /**
   * Drawn in bold: a value that stands out from the ones around it — a strap field
   * this board's build set away from the tool's default.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.isStrong
   */
  readonly isStrong?: boolean | undefined;
}

/** The glyphs a table heading can carry — upstream's system symbols, by meaning. */
export type DetailSymbol =
  | "key"
  | "lock.shield"
  | "cpu"
  | "number"
  | "info.circle"
  | "square.split.2x2"
  | "clock.arrow.circlepath"
  | "checkmark.seal"
  | "slider.horizontal.3"
  | "list.bullet.rectangle"
  | "list.number"
  | "text.alignleft"
  | "person.text.rectangle"
  | "cable.connector"
  | "square.grid.4x3.fill"
  | "gearshape";

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable */
export interface DetailTable {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.title */
  readonly title: string;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.symbol */
  readonly symbol: DetailSymbol;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.columns */
  readonly columns: readonly string[];
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.rows */
  readonly rows: readonly (readonly DetailCell[])[];
  /**
   * What each row stands for, where a row stands for something: a click on the row
   * goes there. Absent, or undefined for a row, when it is text only.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.rowTargets
   */
  readonly rowTargets?: readonly (DetailTableTarget | undefined)[] | undefined;
  /**
   * The column a row with a target draws as a link: the one that says where the
   * target is. Absent means the second.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.linkColumn
   */
  readonly linkColumn?: number | undefined;
  /**
   * Whether the table folds under its heading, and is folded until the reader opens it:
   * one long enough to push everything after it out of sight, and read only now and then
   * — a descriptor's strap words.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.startsFolded
   */
  readonly startsFolded?: boolean | undefined;
  /**
   * The sections the rows fall into, in order, covering every row. Absent for a table
   * of plain rows.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.sections
   */
  readonly sections?: readonly DetailTableSection[] | undefined;
  /**
   * One line under the table, for what its rows add up to — the verdict the BIOS
   * master's access masks make. Absent for a table that is only a list of facts, and
   * drawn in the ordinary colour: it says what the rows show, not a second answer in a
   * tone of its own.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.note
   */
  readonly note?: string | undefined;
  /**
   * Per row, its (i), drawn after the text of `infoColumn`: the words behind the row.
   * Absent, or undefined for a row, where there is none.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.rowInfo
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.RowInfo
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.RowInfo.help
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.RowInfo.init
   * @upstream-differs the help itself per row, its links beside its words (`DetailTableRowInfo`),
   * where upstream wraps the two in a struct
   */
  readonly rowInfo?: readonly (DetailTableRowInfo | undefined)[] | undefined;
  /**
   * The column whose text a row's (i) follows. Absent means the first.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.infoColumn
   */
  readonly infoColumn?: number | undefined;
  /**
   * The column whose words wrap onto further lines so that the table fits the panel's
   * width — words that explain a row, of any length, such as what an EC event means.
   * Absent for a table whose last column is cut short instead.
   *
   * Ignored in a table with sections: a row wraps one column, and there that column is the
   * first, which wraps at a fixed limit so that one long field name does not push every
   * value to the right.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.wrapColumn
   */
  readonly wrapColumn?: number | undefined;
  /**
   * Per row, the address in an EC chip read of the run-time data area the row is: where the
   * published review's links to the code that writes and reads that area go (`withECRuntimeLinks`).
   * Set on the built-in parser's run-time data tables alone, undefined for a row that takes no
   * links.
   *
   * @web-only the worker lays out the built-in parser's tables, and the review is read in the
   * page, where the analyses are: the rows say which area they are, so that the page can add the
   * review's links, as upstream's `ECRuntimeTables.tables` is handed them by address
   */
  readonly linkAddresses?: readonly (number | undefined)[] | undefined;
}

/**
 * What a row's `?` opens: the identifier the row is about, and the words the tool it
 * came from has for it. The identifier is here because the row does not show it: a panel
 * shows the tool's own name for a setting — "LAN Power Well" — while the identifier
 * (`MELanPowerWell`) is what a document, a report or another tool calls it.
 *
 * The button's own words come with the help, from the panel that laid the row out: only
 * that panel knows whose words the button opens, and a list shared by every panel must
 * not claim one tool for all of them.
 *
 * Here rather than beside the list that draws it, because a detail table built in the
 * worker carries one too: each of an EC chip read's values has its (i).
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.init
 */
export interface FieldHelp {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.identifier */
  readonly identifier: string;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.text */
  readonly text: string;
  /**
   * A line of the panel's own under the identifier — what placed the row, or what
   * switches it off. Absent for a row with nothing to add.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.note
   */
  readonly note?: string | undefined;
  /**
   * The button's name, for a screen reader.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.buttonName
   */
  readonly buttonName: string;
  /**
   * What the button does, as its tooltip; absent where the name says it all.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/FieldHelp.swift#FieldHelp.buttonTooltip
   */
  readonly buttonTooltip?: string | undefined;
}

/**
 * A place an (i)'s popover links to, under its words: the code that writes and reads a value.
 * `target` is the panel's own kind of place, which the panel drawing the table follows.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Link
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Link.init
 * @upstream-differs the target is any value its panel knows, where upstream's table is generic over
 * it: the web's table is one type for every panel
 */
export interface DetailTableLink {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Link.text */
  readonly text: string;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Link.target */
  readonly target: unknown;
}

/**
 * What a row's (i) opens: the words, and the places they link to — none where the panel has no
 * code to name.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.RowInfo.links
 */
export interface DetailTableRowInfo extends FieldHelp {
  readonly links?: readonly DetailTableLink[] | undefined;
}

/**
 * A run of rows under a line of its own, folded until the reader opens it: a
 * descriptor's strap fields, under the word they are bits of.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section
 */
export interface DetailTableSection {
  /**
   * What the section is — `PCHSTRP1` — and, in `subtitle`, what its rows have in
   * common, where they have anything (`GPCOM4_gpio_sstrap`).
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.title
   */
  readonly title: string;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.subtitle */
  readonly subtitle?: string | undefined;
  /**
   * The rows it holds, as indices into the table's rows: `[start, end)`.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.rows
   */
  readonly start: number;
  readonly end: number;
  /**
   * Where a click on the section's address goes, and the address as it is shown.
   * Absent for a section that stands for nothing in the dump.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.target
   */
  readonly target?: DetailTableTarget | undefined;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.address */
  readonly address?: string | undefined;
  /**
   * What the folded line says about the rows it hides, where something in them stands
   * out: how many strap fields the build set.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Section.note
   */
  readonly note?: string | undefined;
}

/**
 * Where a click on a row goes.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Target
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailTarget
 * @upstream-differs a tagged object, where upstream has an enum with payloads; one kind for every
 * panel, where upstream's table is generic over each panel's own (`DetailTableTarget`), and no
 * `code` place, which is the code-analysis service's (the owner's decision, 2026-12-10)
 */
export type DetailTableTarget =
  /** A node: the click puts it in focus, its detail and its bytes. */
  | { readonly kind: "node"; readonly path: readonly number[] }
  /**
   * Bytes that are not one node — a region an Insyde map names, which can span
   * several or lie inside one. The click outlines them in the dump under `name`
   * and leaves the focus where it is.
   */
  | { readonly kind: "range"; readonly start: number; readonly end: number; readonly name: string };

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail */
export interface NodeDetail {
  /**
   * The node's name, or its kind when the name is empty.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.title
   */
  readonly title: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.fields */
  readonly fields: readonly DetailField[];
  /**
   * The blocks that follow the rows. Empty for every node but a descriptor.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.tables
   */
  readonly tables: readonly DetailTable[];
  /**
   * The bytes of the picture the node is, for the panel to draw under the rows —
   * nothing for every node that is not one. Decoding them is the browser's, which
   * knows how.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.picture
   */
  readonly picture?: { readonly bytes: Uint8Array; readonly mime: string } | undefined;
  /**
   * The bytes of the sound the node is — a whole WAV file — for the panel to play
   * under the rows; nothing for every node that is not one.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.sound
   */
  readonly sound?: Uint8Array | undefined;
}

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFINodeDetail.empty */
export const EMPTY_DETAIL: NodeDetail = { title: "", fields: [], tables: [] };

/**
 * An ordinary field, or one whose value is a problem.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.init
 */
export const field = (label: string, value: string, isProblem = false): DetailField => ({
  label,
  value,
  tone: isProblem ? "bad" : "standard",
});

/**
 * A field whose value carries a status of its own — the ME facts that are a
 * verdict rather than a number.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailField.init
 */
export const tonedField = (label: string, value: string, tone: ToolValueTone): DetailField => ({
  label,
  value,
  tone,
});

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.init */
export const cell = (text: string, tone: DetailCell["tone"] = "plain"): DetailCell => ({
  text,
  tone,
});

/**
 * A permission, as the word and the colour that go with it.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/DetailTable.swift#DetailTable.Cell.permission
 */
export const permission = (allowed: boolean): DetailCell =>
  cell(allowed ? L("Yes") : L("No"), allowed ? "yes" : "no");
