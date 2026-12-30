import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import { LEGION_NM_D562, LEGION_NM_D711 } from "@/firmware/ecRuntimeData/ecEventTable";
import {
  ECAreaKind,
  ECRuntimeLayout as Layout,
  NM_D711_LOG_PUSH,
  readECRuntimeData,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import { ImageReader } from "@/firmware/imageReader";
import { eneImage, syntheticECImage } from "@/firmware/testing/ecImages";
import { parseUefiImage } from "@/firmware/uefi/uefiImage";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import type { DetailTable } from "@/tools/toolDetail";
import { ecRuntimeTables, withECRuntimeLinks } from "@/tools/uefi/uefiECRuntimeTables";
import { buildNodeDetail } from "@/tools/uefi/uefiNodeDetail";

/**
 * Ported from `UEFIECRuntimeTablesTests.swift`: the run-time data as the built-in parser
 * reads it, in the tables the EC run-time data node shows — the values, and the log a row
 * per record.
 */

/** @upstream Packages/ECRuntimeTables/Tests/ECRuntimeTablesTests/ECRuntimeTablesTests.swift#ECRuntimeTablesTests.runtime */
function runtime(edit: (bytes: Uint8Array) => void, firmware = LEGION_NM_D562) {
  const bytes = new Uint8Array(Layout.chipSize).fill(0xff);
  edit(bytes);
  const found = readECRuntimeData(bytes, firmware);
  if (found === undefined) throw new Error("no run-time data read");
  return found;
}

const texts = (table: DetailTable | undefined) =>
  table?.rows.map((row) => row.map((cell) => cell.text));

describe("the EC run-time data tables", () => {
  // @upstream Packages/ECRuntimeTables/Tests/ECRuntimeTablesTests/ECRuntimeTablesTests.swift#ECRuntimeTablesTests.testTheValuesAndTheLog
  it("shows the values and the log", () => {
    const read = runtime((bytes) => {
      bytes[Layout.bootRetries] = 3;
      bytes[Layout.hostFlags] = 0;
      bytes.set([0, 0xfc, 0, 0, 4, 0x20, 0x41, 0], Layout.eventLog);
    });
    const tables = ecRuntimeTables(ecRuntimeReport(read, true, "en"), "en");
    expect(tables.length).toBe(2);
    expect(texts(tables[0])).toEqual([
      ["EC started", "Yes", "The EC has started from this flash"],
      ["Board", "Lenovo Legion, NM-D562 or NM-D563", "A known build of the firmware"],
      ["Boot retry counter", "3", "The BIOS did not confirm the last power-ons"],
      ["Host flags", "0x00", "Settings change from the OS: not allowed"],
      ["Auto power-on", "0xFF (erased)", "Not armed"],
    ]);
    expect(tables[0]?.rowInfo?.length).toBe(5);
    // What a value or an event means wraps, so each table fits the panel's width.
    expect(tables.map((table) => table.wrapColumn)).toEqual([2, 2]);
    expect(tables[0]?.rows[0]?.[2]?.tone).toBe("quiet");
    expect(texts(tables[1])).toEqual([
      [
        "1.",
        "0xFC",
        "EC start after power reached the EC, or the second record of one start (probably)",
        "",
      ],
      ["2.", "0x20", "The GPU stopped answering temperature reads in S0", "Processor 65 °C"],
    ]);
    expect(tables[1]?.note).toBe("2 of 32 records written");
    expect(tables[1]?.infoColumn).toBe(1);
    expect(tables[1]?.rowInfo?.[1]?.text).toContain("The EC resets itself.");
    expect(tables[1]?.rowInfo?.every((info) => info?.links?.length === 0)).toBe(true);
  });

  // @upstream Packages/ECRuntimeTables/Tests/ECRuntimeTablesTests/ECRuntimeTablesTests.swift#ECRuntimeTablesTests.testOneAreaAndTheReviewsLinks
  it("shows one area", () => {
    const read = runtime((bytes) => {
      bytes[Layout.bootRetries] = 1;
    });
    const link = { text: "Writes 0x71CE", target: { address: 0x71ce } };
    const tables = ecRuntimeTables(
      ecRuntimeReport(read, true, "en"),
      "en",
      ECAreaKind.bootRetries,
      undefined,
      new Map([[Layout.bootRetries, [link]]])
    );
    expect(tables.length).toBe(1);
    expect(tables[0]?.rows.map((row) => row[0]?.text)).toEqual(["Boot retry counter"]);
    expect(tables[0]?.rowInfo?.[0]?.links).toEqual([link]);
  });

  // The worker's tables take the review's links later, by the address each row says it is.
  it("takes the review's links by each row's area", () => {
    const read = runtime((bytes) => {
      bytes[Layout.bootRetries] = 3;
      bytes.set([0, 0xfc, 0, 0, 4, 0x20, 0x41, 0], Layout.eventLog);
    });
    const tables = ecRuntimeTables(ecRuntimeReport(read, true, "en"), "en");
    expect(tables.every((table) => table.rowInfo?.every((info) => info?.links?.length === 0))).toBe(
      true
    );
    const writes = { text: "Writes 0x71CE", target: 1 };
    const log = { text: "Reads 0x144B0", target: 2 };
    const links = new Map([
      [Layout.bootRetries, [writes]],
      [Layout.eventLog, [log]],
    ]);
    const linked = tables.map((table) => withECRuntimeLinks(table, links));
    const counter = linked[0]?.rows.findIndex((row) => row[0]?.text === "Boot retry counter") ?? -1;
    expect(linked[0]?.rowInfo?.[counter]?.links).toEqual([writes]);
    expect(linked[0]?.rowInfo?.[0]?.links).toEqual([]);
    expect(linked[1]?.rowInfo?.every((info) => info?.links?.[0] === log)).toBe(true);
  });

  // NM-D711: its own codes, the pair as one event, the boot watchdog instead of the counter.
  // @upstream Packages/ECRuntimeTables/Tests/ECRuntimeTablesTests/ECRuntimeTablesTests.swift#ECRuntimeTablesTests.testNMD711
  it("shows NM-D711's", () => {
    const read = runtime((bytes) => {
      bytes.set([0, 0x66, 0, 0, 4, 0x01, 0, 0], Layout.eventLog);
      bytes[Layout.bootWatchdog] = 0x01;
    }, LEGION_NM_D711);
    const tables = ecRuntimeTables(ecRuntimeReport(read, undefined, "en"), "en");
    expect(tables[0]?.rows.map((row) => row[0]?.text)).toEqual([
      "Board",
      "Host flags",
      "Boot watchdog",
      "Auto power-on",
    ]);
    expect(texts(tables[0])?.[2]).toEqual(["Boot watchdog", "0x01", "Armed by the host"]);
    expect(tables[1]?.rows.map((row) => row[1]?.text)).toEqual(["0x66 + 0x01"]);
    expect(tables[1]?.note).toBe("2 of 28 records written");
    const watchdog = ecRuntimeTables(
      ecRuntimeReport(read, undefined, "en"),
      "en",
      ECAreaKind.bootWatchdog
    );
    expect(watchdog.map((table) => table.rows.length)).toEqual([1]);
  });
});

describe("the detail of an EC chip read's run-time data", () => {
  /** A synthetic chip read, NM-D711's by its log routine, parsed as the worker parses it. */
  function parsed() {
    const bytes = syntheticECImage(Layout.chipSize);
    bytes.set(NM_D711_LOG_PUSH, 0x11436);
    bytes.set([0, 0x66, 0x30, 0x40, 4, 0x01, 0, 0], Layout.eventLog);
    return {
      image: parseUefiImage(sourceOver(bytes)),
      reader: new ImageReader(sourceOver(bytes)),
    };
  }

  const find = (nodes: readonly UEFINode[], test: (node: UEFINode) => boolean): UEFINode[] =>
    nodes.flatMap((node) => [...(test(node) ? [node] : []), ...find(node.children, test)]);

  // @web-only the detail is built in the worker, from the node and the reader
  it("shows an ENE read's ring and host block, by the review's rows, with no log", () => {
    const bytes = eneImage(0x28000, "FDQ51");
    bytes.fill(0, 0x27000);
    bytes.set([0x5a, 0xa5, 0, 0, 0x01, 0x1b], 0x27400);
    const image = parseUefiImage(sourceOver(bytes));
    const reader = new ImageReader(sourceOver(bytes));
    const part = find(
      image.roots,
      (node) => node.kind === "ecImagePart" && node.subtype === ECPartKind.runtimeData
    )[0] as UEFINode;
    const tables = buildNodeDetail(part, image, reader).tables;
    expect(tables.map((table) => table.title)).toEqual(["Run-time data"]);
    expect(tables[0]?.rows.map((row) => row[0]?.text)).toEqual([
      "Board",
      "Settings records",
      "Last power-on",
      "Last forced shutdown",
      "Byte stored with the shutdown",
      "Reset cause",
      "Input latch",
      "Record bytes",
      "Host data block",
    ]);
    // A review's rows stand in the window the code sees the ring through.
    expect(tables[0]?.linkAddresses?.[3]).toBe(0x3005);
    const host = find(part.children, (node) => node.subtype === ECAreaKind.hostData)[0];
    const own = buildNodeDetail(host as UEFINode, image, reader).tables;
    expect(own.map((table) => table.rows.map((row) => row[0]?.text))).toEqual([
      ["Host data block"],
    ]);
  });

  // @web-only the detail is built in the worker, from the node and the reader
  it("follows the part's rows with the values and the log, and an area's with its own", () => {
    const { image, reader } = parsed();
    const part = find(
      image.roots,
      (node) => node.kind === "ecImagePart" && node.subtype === ECPartKind.runtimeData
    )[0] as UEFINode;
    const titles = buildNodeDetail(part, image, reader).tables.map((table) => table.title);
    expect(titles).toEqual(["Run-time data", "Event log · 0x2B800"]);
    const log = find(part.children, (node) => node.subtype === ECAreaKind.eventLog)[0];
    expect(buildNodeDetail(log as UEFINode, image, reader).tables.map((one) => one.title)).toEqual([
      "Event log · 0x2B800",
    ]);
    const flags = find(part.children, (node) => node.subtype === ECAreaKind.hostFlags)[0];
    const values = buildNodeDetail(flags as UEFINode, image, reader).tables;
    expect(values.map((table) => table.rows.map((row) => row[0]?.text))).toEqual([["Host flags"]]);
  });
});
