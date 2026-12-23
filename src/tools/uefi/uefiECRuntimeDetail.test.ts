import { describe, expect, it } from "vitest";
import type {
  ECFlashArea,
  ECFlashElement,
  ECFlashField,
} from "@/core/codeAnalysis/ecFlashDataDecoder";
import { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import type { DetailTable } from "@/tools/toolDetail";
import {
  ecRuntimePlace,
  UEFIECRuntimeDetail,
  withECRuntimeReview,
} from "@/tools/uefi/uefiECRuntimeDetail";

/**
 * Ported from `UEFIECRuntimeDetailTests.swift`: the run-time data rows say only what the review
 * says — a short meaning on the row, the review's full words behind its (i).
 */

/** @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.field */
function field(
  name: string,
  type: string,
  value: bigint,
  options: {
    comment?: string;
    member?: string;
    memberComment?: string;
    isEnum?: boolean;
  } = {}
): ECFlashField {
  return {
    name,
    type,
    value,
    bits: undefined,
    comment: options.comment,
    member: options.member,
    memberComment: options.memberComment,
    isEnum: options.isEnum ?? false,
    display: undefined,
  };
}

function area(
  address: number,
  size: number,
  format: string,
  elements: ECFlashElement[],
  extra: Partial<ECFlashArea> = {}
): ECFlashArea {
  return {
    address,
    size,
    label: undefined,
    format,
    meaning: undefined,
    note: undefined,
    confidence: undefined,
    writers: [],
    readers: [],
    elements,
    problem: undefined,
    erased: false,
    ...extra,
  };
}

const texts = (table: DetailTable | undefined) =>
  table?.rows.map((row) => row.map((cell) => cell.text));

describe("the run-time data decoded through a review", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.testALogIsARowPerWrittenRecordWithTheEventBehindItsInfo
  it("lays a log out a row per written record, the event behind its (i)", () => {
    const used: ECFlashElement = {
      index: 0,
      offset: 0x2b800,
      raw: new Uint8Array([0, 0xfc, 0x2d, 0]),
      free: false,
      fields: [
        field("SlotOffset", "UINT8", 0n),
        field("EventCode", "EC_EVENT_CODE", 0xfcn, {
          comment: "what happened",
          member: "EvtPowerOn",
          memberComment: "Logged at power-on. The EC lost its supply.",
          isEnum: true,
        }),
        field("TempCpu", "UINT8", 0x2dn, { comment: "CPU temperature" }),
      ],
    };
    const unknownEvent = {
      ...(used.fields[1] as ECFlashField),
      value: 0x77n,
      member: undefined,
      memberComment: undefined,
    };
    const unknown: ECFlashElement = {
      ...used,
      index: 1,
      fields: [used.fields[0] as ECFlashField, unknownEvent, used.fields[2] as ECFlashField],
    };
    const free: ECFlashElement = { ...used, index: 2, free: true };
    const log = area(0x2b800, 12, "R[3]", [used, unknown, free], {
      confidence: "established",
      writers: ["0x144B0"],
    });
    const [table] = UEFIECRuntimeDetail.tables({ kind: "decoded", areas: [log] }, [0, 1], "en");
    expect(table?.columns).toEqual(["#", "Event", "Meaning", "Data"]);
    // Free slots are not listed.
    expect(texts(table)).toEqual([
      ["1.", "EvtPowerOn (0xFC)", "Logged at power-on", "TempCpu 0x2D"],
      ["2.", "0x77", "not in the review", "TempCpu 0x2D"],
    ]);
    expect(table?.rows[0]?.[1]?.isStrong).toBe(true);
    expect(table?.rows[0]?.[2]?.tone).toBe("quiet");
    expect(table?.infoColumn).toBe(1);
    const info = table?.rowInfo?.[0]?.text ?? "";
    expect(info).toContain("Logged at power-on. The EC lost its supply.");
    expect(info).toContain("TempCpu 0x2D: CPU temperature");
    expect(info).toContain("Bytes: 00 FC 2D 00");
    expect(table?.rowInfo?.[0]?.links).toEqual([
      { text: "Writes 0x144B0", target: { kind: "code", image: [0, 1], address: 0x144b0n } },
    ]);
    expect(table?.note?.startsWith("2 of 3 records written")).toBe(true);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.testAValueIsARowWithItsMeaningAndTheReviewBehindItsInfo
  it("lays a value out as a row with its meaning, the review behind its (i)", () => {
    const element: ECFlashElement = {
      index: undefined,
      offset: 0x2a600,
      raw: new Uint8Array([3]),
      free: false,
      fields: [
        field("EC_BOOT_RETRY_COUNT", "EC_BOOT_RETRY_COUNT", 3n, {
          member: "BootRetry3",
          memberComment: "Reset three times in a row; the limit.",
          isEnum: true,
        }),
      ],
    };
    const value = area(0x2a600, 1, "EC_BOOT_RETRY_COUNT", [element], {
      meaning: "Self-reset count",
    });
    const [values] = UEFIECRuntimeDetail.tables(
      { kind: "decoded", areas: [value] },
      undefined,
      "en"
    );
    expect(texts(values)).toEqual([
      ["0x2A600 EC_BOOT_RETRY_COUNT", "0x03 BootRetry3", "Reset three times in a row"],
    ]);
    expect(values?.infoColumn).toBe(0);
    expect(values?.rowInfo?.[0]?.text).toContain("Self-reset count");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.testAnUnnamedFieldIsShownAsUnknown
  it("shows a field the review has not named as unknown", () => {
    const element: ECFlashElement = {
      index: undefined,
      offset: 0x2a800,
      raw: new Uint8Array([0]),
      free: false,
      fields: [
        { ...field("Unused0", "uchar", 0n), bits: 1 },
        { ...field("OneShot", "uchar", 1n, { comment: "Set once." }), bits: 1 },
      ],
    };
    const [values] = UEFIECRuntimeDetail.tables(
      { kind: "decoded", areas: [area(0x2a800, 1, "F", [element])] },
      undefined,
      "en"
    );
    expect(values?.rows.map((row) => `${row[1]?.text}|${row[2]?.text}`)).toEqual([
      "0x0|unknown",
      "0x1|Set once",
    ]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.testATemperatureIsShownAsTheReviewsDisplaySays
  it("shows a temperature as the review's display says", () => {
    const hot: ECFlashField = {
      ...field("TempCpu", "UINT8", 0x41n),
      display: FieldDisplay.make("number", { unit: "°C", none: [0n] }),
    };
    const none: ECFlashField = { ...hot, value: 0n };
    const record: ECFlashElement = {
      index: 0,
      offset: 0,
      raw: new Uint8Array([0, 1, 0x41, 0]),
      free: false,
      fields: [field("EventCode", "E", 1n, { member: "Evt", isEnum: true }), hot],
    };
    const empty: ECFlashElement = {
      ...record,
      fields: [record.fields[0] as ECFlashField, none],
    };
    const [log] = UEFIECRuntimeDetail.tables(
      { kind: "decoded", areas: [area(0, 8, "R[2]", [record, empty])] },
      undefined,
      "en"
    );
    // No reading, no entry.
    expect(log?.rows.map((row) => row[3]?.text)).toEqual(["TempCpu 65 °C", ""]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIECRuntimeDetailTests.swift#UEFIECRuntimeDetailTests.testNoReviewIsSaid
  it("says there is no review", () => {
    const tables = UEFIECRuntimeDetail.tables({ kind: "noReview" }, undefined, "en");
    expect(tables.length).toBe(1);
    expect(tables[0]?.note).toBeDefined();
  });

  // The UEFI tree's side of it: the review's tables for a chip read the built-in parser does not
  // read, its links on the built-in parser's tables where it does.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeTables
  it("puts the review on the tree's run-time data", () => {
    const part = { id: [0, 1, 2], kind: "ecImagePart", subtype: ECPartKind.runtimeData };
    const place = ecRuntimePlace(part);
    expect(place).toEqual({ isPart: true, part: [0, 1, 2], image: [0, 1] });
    expect(ecRuntimePlace({ id: [0, 1, 2, 3], kind: "ecRuntimeArea" })?.part).toEqual([0, 1, 2]);
    expect(ecRuntimePlace({ id: [0, 1], kind: "ecImage" })).toBeUndefined();
    if (place === undefined) return;
    const counter = area(0x2a600, 1, "C", [], { writers: ["0x71CE"] });
    const decoded = { kind: "decoded", areas: [counter] } as const;
    // Read while the review is read, nothing yet; then the review's own tables.
    expect(withECRuntimeReview([], place, undefined, "en")).toEqual([]);
    expect(withECRuntimeReview([], place, { kind: "noReview" }, "en")[0]?.note).toBeDefined();
    // An area of a chip read the built-in parser does not read shows nothing more.
    expect(withECRuntimeReview([], { ...place, isPart: false }, decoded, "en")).toEqual([]);
    // The built-in parser's table takes the links of the area each row is.
    const builtIn: DetailTable = {
      title: "Run-time data",
      symbol: "list.bullet.rectangle",
      columns: [],
      rows: [[{ text: "Boot retry counter", tone: "plain" }]],
      rowInfo: [{ identifier: "Boot retry counter", text: "…", buttonName: "", links: [] }],
      linkAddresses: [0x2a600],
    };
    const [linked] = withECRuntimeReview([builtIn], place, decoded, "en");
    expect(linked?.rowInfo?.[0]?.links).toEqual([
      { text: "Writes 0x71CE", target: { kind: "code", image: [0, 1], address: 0x71cen } },
    ]);
  });
});
