import { AnalysisProfile, type BuiltInSection } from "@/core/codeAnalysis/analysisProfile";
import {
  CodePostCode,
  type CodeStatusCodeCall,
  type CodeStringEntry,
} from "@/core/codeAnalysis/codeArtifact";
import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import { L } from "@/core/localization/localization";
import type { CodeList } from "@/ui/code/codeReaderState";

/**
 * The navigator's lists besides the functions — the strings, the POST codes, the status-code
 * calls — as words: their columns, what a row says in each, and what it says on hover.
 */

/**
 * A tab of the navigator's switch: one of the reader's lists, what the module installs, looks up
 * and is notified of, the search of every function, or a section of records the profile declares —
 * its id, the profile's English title (the fallback when the app has no words for the id) and its
 * SF Symbol.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTabs.swift#CodeNavigatorTab
 */
export type CodeNavigatorTab =
  | { readonly kind: "list"; readonly list: CodeList }
  | { readonly kind: "interfaces" }
  | { readonly kind: "search" }
  | {
      readonly kind: "record";
      readonly id: string;
      readonly title: string;
      readonly symbol: string;
    };

/**
 * The built-in section of the profile a list is.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTabs.swift#CodeNavigatorTab.builtIn
 */
const builtInOf: Record<CodeList, BuiltInSection> = {
  functions: "functions",
  strings: "strings",
  postCodes: "post_codes",
  statusCodes: "status_codes",
};

/**
 * The switch's tabs for a module of `profile`, in the switch's order: the built-in tabs the
 * profile shows — Functions, Strings, POST, Status, Interfaces — then a tab for each record the
 * profile adds a section for, in the record's `order`, and Search last. A module the profiles do
 * not cover, and a UEFI module, get exactly the built-in six.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTabs.swift#CodeNavigatorTab.builtInTabs
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTabs.swift#CodeNavigatorTab.tabs
 */
export function navigatorTabs(profile: AnalysisProfile | undefined): CodeNavigatorTab[] {
  const lists: CodeList[] = ["functions", "strings", "postCodes", "statusCodes"];
  const shows = (section: BuiltInSection) =>
    profile === undefined || AnalysisProfile.shows(profile, section);
  const added: CodeNavigatorTab[] =
    profile === undefined
      ? []
      : AnalysisProfile.addedPanelRecords(profile).flatMap((record): CodeNavigatorTab[] =>
          record.panel === undefined
            ? []
            : [{ kind: "record", id: record.id, title: record.title, symbol: record.panel.symbol }]
        );
  return [
    ...lists
      .filter((list) => shows(builtInOf[list]))
      .map((list): CodeNavigatorTab => ({ kind: "list", list })),
    ...(shows("interfaces") ? [{ kind: "interfaces" } as const] : []),
    ...added,
    // Search stays last, after the profile's own sections.
    ...(shows("search") ? [{ kind: "search" } as const] : []),
  ];
}

/**
 * Whether two tabs are the same tab.
 *
 * @web-only upstream's enum is `Equatable` by synthesis
 */
export function sameTab(a: CodeNavigatorTab, b: CodeNavigatorTab): boolean {
  switch (a.kind) {
    case "list":
      return b.kind === "list" && a.list === b.list;
    case "record":
      return b.kind === "record" && a.id === b.id && a.title === b.title && a.symbol === b.symbol;
    default:
      return a.kind === b.kind;
  }
}

/**
 * The words of a list's segment.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.segmentLabels
 */
export function segmentLabel(list: CodeList): string {
  switch (list) {
    case "functions":
      return L("Code");
    case "strings":
      return L("Strings");
    case "postCodes":
      return L("POST");
    case "statusCodes":
      return L("Status");
  }
}

/**
 * The POST list's columns, in order: the code, the function that sends it, the routines it goes
 * through, the address of the call.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.PostColumn
 */
export type PostColumn = "code" | "function" | "via" | "address";
export const POST_COLUMNS: readonly PostColumn[] = ["code", "function", "via", "address"];

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.PostColumn.title */
export function postColumnTitle(column: PostColumn): string {
  switch (column) {
    case "code":
      return L("Code");
    case "function":
      return L("Function");
    case "via":
      return L("Through");
    case "address":
      return L("Call address");
  }
}

/**
 * The strings list's columns: where the string is, and what it says.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.StringColumn
 */
export type StringColumn = "address" | "text";
export const STRING_COLUMNS: readonly StringColumn[] = ["address", "text"];

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.StringColumn.title */
export function stringColumnTitle(column: StringColumn): string {
  return column === "address" ? L("Location") : L("Text");
}

/**
 * What a string's row says in one column. The text is one line: a line break, a tab or another
 * control character in it is written as C writes it, so a row never runs onto the next.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.stringCell
 */
export function stringCell(model: CodeModel, entry: CodeStringEntry, column: StringColumn): string {
  return column === "address" ? model.displayAddress(entry.address) : oneLine(entry.value);
}

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.oneLine */
export function oneLine(text: string): string {
  let line = "";
  for (const scalar of text) {
    const code = scalar.codePointAt(0) ?? 0;
    if (scalar === "\n") line += "\\n";
    else if (scalar === "\r") line += "\\r";
    else if (scalar === "\t") line += "\\t";
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      line += `\\x${code.toString(16).toUpperCase().padStart(2, "0")}`;
    } else if (code === 0x2028 || code === 0x2029) {
      line += `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
    } else line += scalar;
  }
  return line;
}

/**
 * What a POST row says in one column: the value at the width it is written — and the port, when
 * it is not 0x80 — the function that sends it, the routines it goes through, the call's address.
 * One the analysis could not tell says what it lacks.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.postCodeCell
 */
export function postCodeCell(model: CodeModel, entry: CodePostCode, column: PostColumn): string {
  switch (column) {
    case "code": {
      if (entry.value !== undefined) {
        const digits = Math.max(2, 2 * (entry.width ?? 1));
        const port = CodePostCode.portNumber(entry);
        const to =
          port === undefined || port === 0x80n ? "" : ` → 0x${port.toString(16).toUpperCase()}`;
        return `0x${entry.value.toString(16).toUpperCase().padStart(digits, "0")}${to}`;
      }
      switch (entry.unresolved) {
        case "port-parameter":
        case "port-computed":
          return L("Port unknown");
        case "value-parameter":
        case "value-computed":
          return L("Value unknown");
        default:
          return entry.text;
      }
    }
    case "function": {
      const index = entry.function === undefined ? undefined : model.functionAt(entry.function);
      return index === undefined ? "" : (model.functions[index]?.name ?? "");
    }
    case "via":
      return entry.via.map((each) => each.name ?? model.displayAddress(each.function)).join(" → ");
    case "address":
      return model.displayAddress(entry.address);
  }
}

/**
 * Whether a POST cell is set in the code's type: a code and an address line up digit under digit,
 * "Value unknown" reads as a sentence.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Dump.swift#CodePaneView.postFont
 */
export function postCellIsCode(entry: CodePostCode, column: PostColumn): boolean {
  return (column === "code" && entry.value !== undefined) || column === "address";
}

/**
 * Whether a POST cell is quiet: a value the analysis could not tell, and the two columns that only
 * say where.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
 */
export function postCellIsQuiet(entry: CodePostCode, column: PostColumn): boolean {
  const unknown = entry.value === undefined && entry.unresolved !== undefined;
  return unknown || column === "via" || column === "address";
}

/**
 * Whether a POST row is one of an artifact before v5, which lists its OUT instructions as they
 * read: a value the analysis neither gave nor said why it could not.
 */
export function postCodeIsBare(entry: CodePostCode): boolean {
  return entry.value === undefined && entry.unresolved === undefined;
}

// help: panel.code.post-codes
/**
 * A POST code's row: the value, at the width it is written, and the function that sends it. One
 * the analysis could not tell says what it lacks. An artifact before v5 lists its OUT
 * instructions as they read.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.postCodeText
 */
export function postCodeText(model: CodeModel, entry: CodePostCode): string {
  if (postCodeIsBare(entry)) return `${model.displayAddress(entry.address)}  ${entry.text}`;
  const place = postCodeCell(model, entry, "function");
  return `${postCodeCell(model, entry, "code")}  ${place === "" ? model.displayAddress(entry.address) : place}`;
}

/**
 * A string's row as one line: where it is and what it says.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.navigatorText
 */
export function stringText(model: CodeModel, entry: CodeStringEntry): string {
  return entry.value === ""
    ? stringCell(model, entry, "address")
    : `${stringCell(model, entry, "address")}  ${stringCell(model, entry, "text")}`;
}

/**
 * What a POST code's row says on hover: where it is sent, through what, and why a value is
 * missing.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.postCodeDetail
 */
export function postCodeDetail(model: CodeModel, entry: CodePostCode): string | undefined {
  if (postCodeIsBare(entry)) return undefined;
  const lines = [L("Sent at %1$@", model.displayAddress(entry.address))];
  if (entry.via.length > 0) {
    lines.push(
      L(
        "Through %1$@",
        entry.via.map((each) => each.name ?? model.displayAddress(each.function)).join(" → ")
      )
    );
  }
  if (entry.width !== undefined) {
    const port = CodePostCode.portNumber(entry);
    lines.push(
      L(
        "%1$@-byte write to port %2$@",
        String(entry.width),
        port === undefined ? "?" : `0x${port.toString(16).toUpperCase()}`
      )
    );
  }
  switch (entry.unresolved) {
    case "port-parameter":
      lines.push(
        L("The port comes from a caller this module does not show: a service other modules call.")
      );
      break;
    case "port-computed":
      lines.push(L("The port is worked out at run time."));
      break;
    case "value-parameter":
      lines.push(L("The value comes from a caller this module does not show."));
      break;
    case "value-computed":
      lines.push(L("The value is worked out at run time: from a table, a loop or a read."));
      break;
    default:
      break;
  }
  return lines.join("\n");
}

/**
 * A status-code call's row: where it is, and the call as the listing reads it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.navigatorText
 */
export function statusCodeText(model: CodeModel, entry: CodeStatusCodeCall): string {
  return `${model.displayAddress(entry.address)}  ${entry.text}`;
}

/**
 * Why a list has no rows: the search, or what the analysis looks for. Status is the list that is
 * most often empty — the analysis finds `ReportStatusCode` calls only through the 32-bit PEI
 * services table.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawEmptyList
 */
// help: panel.code.lists
export function emptyListText(list: CodeList, searching: boolean): string {
  if (searching) return L("Nothing matches the search.");
  if (list === "statusCodes") {
    return L(
      "No ReportStatusCode calls found. The analysis looks for them in 32-bit PEI modules, which call it through the PEI services table."
    );
  }
  return L("The analysis found none in this module.");
}
