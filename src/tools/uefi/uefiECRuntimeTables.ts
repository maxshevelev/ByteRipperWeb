import type { AppLanguage } from "@/core/localization/appLanguage";
import { currentLanguage, LIn } from "@/core/localization/localization";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import {
  ECAreaKind,
  type ECRuntimeData,
  ECRuntimeLayout,
  ecAreaKind,
  ecAreaName,
  ecHasStarted,
  readECRuntimeData,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { type ECRuntimeReport, ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import type { ImageReader } from "@/firmware/imageReader";
import type { UEFIImage } from "@/firmware/uefi/uefiImage";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import type { DetailTable, DetailTableLink } from "@/tools/toolDetail";

/**
 * An EC chip read's run-time data as the detail shows it, read by the built-in parser
 * (`ECRuntimeData`) with no analysis: a table of the values — whether the EC has
 * started, the board, the boot-retry counter, the host flag, the auto power-on — and
 * the event log as a table of its own, a row per written record, oldest first. Each
 * row's (i) says what the value means in full.
 *
 * The tables for the run-time data, or for one area of it when `only` names it — the
 * stretch of unknown data at `at` (its offset in the chip read), when there are
 * several; `started` is what the image's own byte says.
 *
 * @upstream Packages/ECRuntimeTables/Sources/ECRuntimeTables/ECRuntimeTables.swift#ECRuntimeTables
 * With a published review of the module, each row's (i) also lists the code that writes and
 * reads the area (`links`, by the area's address). Every row says which area it is
 * (`linkAddresses`), so that links read later can be put on the tables the worker laid out
 * (`withECRuntimeLinks`).
 *
 * @upstream Packages/ECRuntimeTables/Sources/ECRuntimeTables/ECRuntimeTables.swift#ECRuntimeTables.tables
 */
// help: panel.uefi.ec-runtime-data
export function ecRuntimeTables(
  runtime: ECRuntimeData,
  started: boolean | undefined,
  language: AppLanguage,
  only?: ECAreaKind | undefined,
  at?: number | undefined,
  links: ReadonlyMap<number, readonly DetailTableLink[]> = new Map()
): DetailTable[] {
  const report = ecRuntimeReport(runtime, only === undefined ? started : undefined, language);
  const values = report.values.filter(
    (value) =>
      only === undefined ||
      (value.kind === only &&
        (only !== ECAreaKind.unknown || at === undefined || value.address === at))
  );
  const tables: DetailTable[] = [];
  if (values.length > 0) {
    tables.push({
      title: LIn("Run-time data", language),
      symbol: "list.bullet.rectangle",
      columns: [LIn("Value", language), LIn("Contents", language), LIn("Meaning", language)],
      rows: values.map((value) => [
        { text: value.name, tone: "plain" },
        { text: value.contents, tone: "plain" },
        { text: value.meaning, tone: "quiet" },
      ]),
      linkColumn: -1,
      rowInfo: values.map((value) => ({
        identifier: value.name,
        text: value.explanation.join("\n\n"),
        buttonName: LIn("What the value means", language),
        links: value.kind === ECAreaKind.unknown ? [] : (links.get(value.address) ?? []),
      })),
      infoColumn: 0,
      wrapColumn: 2,
      linkAddresses: values.map((value) =>
        value.kind === ECAreaKind.unknown ? undefined : value.address
      ),
    });
  }
  if (only === undefined || only === ECAreaKind.eventLog) {
    const log = ecRuntimeLogTable(report, links.get(ECRuntimeLayout.eventLog) ?? [], language);
    tables.push({ ...log, linkAddresses: log.rows.map(() => ECRuntimeLayout.eventLog) });
  }
  return tables;
}

/**
 * A run-time data table of the built-in parser's with the review's links on each row's (i), by
 * the address of the area the row is (`links`); a table that says no areas is as it was.
 *
 * @upstream Packages/ECRuntimeTables/Sources/ECRuntimeTables/ECRuntimeTables.swift#ECRuntimeTables.tables
 * @upstream-differs the links put on a table already laid out — the worker's — where upstream lays
 * it out with them
 */
export function withECRuntimeLinks(
  table: DetailTable,
  links: ReadonlyMap<number, readonly DetailTableLink[]>
): DetailTable {
  const addresses = table.linkAddresses;
  if (addresses === undefined || table.rowInfo === undefined) return table;
  return {
    ...table,
    rowInfo: table.rowInfo.map((info, row) => {
      const address = addresses[row];
      return info === undefined || address === undefined
        ? info
        : { ...info, links: links.get(address) ?? [] };
    }),
  };
}

/**
 * The event log, a row per written record, oldest first: its number, the event's code
 * in bold with its (i), what it means in grey, and the temperatures recorded with it.
 * The note under it says how full the log is and what is wrong with it. Each event's (i) lists
 * `links`: the code that writes and reads the log.
 *
 * @upstream Packages/ECRuntimeTables/Sources/ECRuntimeTables/ECRuntimeTables.swift#ECRuntimeTables.logTable
 */
export function ecRuntimeLogTable(
  report: ECRuntimeReport,
  links: readonly DetailTableLink[],
  language: AppLanguage
): DetailTable {
  // @upstream Packages/ECRuntimeTables/Sources/ECRuntimeTables/ECRuntimeTables.swift#ECRuntimeTables.hex
  const eventLog = `0x${ECRuntimeLayout.eventLog.toString(16).toUpperCase()}`;
  return {
    title: `${ecAreaName(ECAreaKind.eventLog).textIn(language)} · ${eventLog}`,
    symbol: "list.number",
    columns: ["#", LIn("Event", language), LIn("Meaning", language), LIn("Data", language)],
    rows: report.events.map((event) => [
      { text: `${event.number}.`, tone: "plain" },
      { text: event.code, tone: "plain", isStrong: true },
      { text: event.meaning, tone: "quiet" },
      { text: event.data, tone: "plain" },
    ]),
    linkColumn: -1,
    note: report.eventLogNote,
    rowInfo: report.events.map((event) => ({
      identifier: event.code,
      text: event.explanation.join("\n\n"),
      buttonName: LIn("What the event means", language),
      links,
    })),
    infoColumn: 1,
    // What an event means can run to a sentence: it wraps, and the table stays within
    // the panel.
    wrapColumn: 2,
  };
}

/**
 * The run-time data tables for the run-time data part of an EC chip read, or for one of
 * its areas, read by the built-in parser (`ECRuntimeData`) for the boards whose layout
 * it knows. Nothing for any other node, and nothing for a chip read the parser does not
 * know.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeTables
 * @upstream-differs worked out in the worker beside the rest of the detail, which has the
 * tree and the reader, and in the language in force there
 */
// help: panel.uefi.ec-runtime-data
export function ecRuntimeTablesFor(
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): DetailTable[] {
  const isPart = node.kind === "ecImagePart" && node.subtype === ECPartKind.runtimeData;
  if (!isPart && node.kind !== "ecRuntimeArea") return [];
  const partID = isPart ? node.id : node.id.slice(0, -1);
  const imageID = partID.slice(0, -1);
  if (partID.length === 0) return [];
  const block = image.node(imageID);
  if (block === undefined) return [];
  const bytes = reader.bytes(block.body);
  if (bytes === undefined) return [];
  const firmware = ecFirmwareOf(bytes);
  if (firmware === undefined) return [];
  const runtime = readECRuntimeData(bytes, firmware.sha256);
  if (runtime === undefined) return [];
  const only = isPart ? undefined : ecAreaKind(node.subtype);
  const at = isPart ? undefined : node.body.start - block.body.start;
  return ecRuntimeTables(runtime, ecHasStarted(bytes), currentLanguage(), only, at);
}
