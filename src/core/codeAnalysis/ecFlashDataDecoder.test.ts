import { describe, expect, it } from "vitest";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { ECFlashDataDecoder } from "@/core/codeAnalysis/ecFlashDataDecoder";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { ModuleRecords, moduleRecord, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { diskStoreFiles, environment, print, slashedPath } from "@/core/codeAnalysis/storeTesting";
import { fixtureBytes } from "@/core/testing/fixtureFile";

/** The flash data area read through a review's rows and types. */

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECFlashDataDecoderTests.swift#ECFlashDataDecoderTests.type
const type = (name: string, _kind: string, _size: number, c: string): [string, string] => [name, c];

describe("an EC chip read's flash data", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECFlashDataDecoderTests.swift#ECFlashDataDecoderTests.testALogIsReadSlotBySlotWithTheReviewsWords
  it("reads a log slot by slot with the review's words", () => {
    const codes = type(
      "EC_EVENT_CODE",
      "typedef",
      1,
      [
        "typedef enum _EC_EVENT_CODE {",
        "    EcEventThermal = 0x20, // logged by ThermalTrip 0x1234 on an overheat",
        "    EcEventPowerOn = 0xFC, // logged at power-on",
        "    EcEventSignExtended = 0xFFFFFFAA // a byte's 0xAA as Ghidra keeps it",
        "} EC_EVENT_CODE;",
      ].join("\n")
    );
    const record = type(
      "EFLASH_EVENT_LOG_RECORD",
      "typedef",
      4,
      [
        "typedef struct _EFLASH_EVENT_LOG_RECORD {",
        "    /* 0x00 */ UINT8 SlotOffset; // its own offset",
        "    /* 0x01 */ EC_EVENT_CODE EventCode; // what happened",
        "    /* 0x02 */ UINT8 TempCpu; // CPU temperature, degrees C",
        "    /* 0x03 */ UINT8 TempGpu;",
        "} /* size 0x4 */ EFLASH_EVENT_LOG_RECORD;",
      ].join("\n")
    );
    const setting = type(
      "EFLASH_STARTUP_SETTING",
      "typedef",
      1,
      [
        "typedef struct _EFLASH_STARTUP_SETTING {",
        "    /* 0x00 */ uchar Unused0 : 7;",
        "    /* 0x00 */ uchar Setting : 1; // 1: start on AC",
        "} /* size 0x1 */ EFLASH_STARTUP_SETTING;",
      ].join("\n")
    );
    const records = new ModuleRecords(
      new Map([
        [
          "eflash_area",
          moduleRecord("complete", {
            rows: [
              new Map([
                ["address", RecordValue.string("0x10")],
                ["size", RecordValue.int(12)],
                ["format", RecordValue.string("EFLASH_EVENT_LOG_RECORD[3]")],
                ["label", RecordValue.string("Event log")],
                ["writers", RecordValue.array([RecordValue.string("0x144B0")])],
              ]),
              new Map([
                ["address", RecordValue.string("0x20")],
                ["size", RecordValue.int(1)],
                ["format", RecordValue.string("EFLASH_STARTUP_SETTING")],
              ]),
            ],
          }),
        ],
      ])
    );
    const bytes = new Uint8Array(0x30).fill(0xff);
    bytes.set([0x00, 0xfc, 0x2d, 0x30, 0x04, 0x77, 0x41, 0x42], 0x10);
    bytes.set([0x08, 0xaa], 0x18);
    bytes[0x20] = 0x80;
    const areas = ECFlashDataDecoder.decode(records, new Map([codes, record, setting]), bytes);
    expect(areas.length).toBe(2);
    const log = areas[0];
    expect(log?.elements.length).toBe(3);
    expect(log?.elements[0]?.fields[1]?.member).toBe("EcEventPowerOn");
    expect(log?.elements[0]?.fields[1]?.memberComment).toBe("logged at power-on");
    expect(log?.elements[0]?.fields[2]?.comment).toBe("CPU temperature, degrees C");
    expect(log?.elements[0]?.fields[2]?.value).toBe(0x2dn);
    expect(log?.elements[1]?.fields[1]?.member, "0x77 is not in the review").toBeUndefined();
    expect(log?.elements[1]?.fields[1]?.isEnum).toBe(true);
    expect(log?.elements[2]?.fields[1]?.member).toBe("EcEventSignExtended");
    expect(log?.writers).toEqual(["0x144B0"]);
    expect(
      areas[1]?.elements[0]?.fields.map((field) => field.value),
      "bit 7 is the setting"
    ).toEqual([0n, 1n]);
    expect(areas[1]?.elements[0]?.fields[1]?.comment).toBe("1: start on AC");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECFlashDataDecoderTests.swift#ECFlashDataDecoderTests.testAOneByteTypeWithoutOffsetMarksIsParsed
  it("parses a one-byte type without offset marks", () => {
    // Exporter 13: a one-byte type's fields carry no offset mark.
    const c = [
      "struct EC_PERSIST_FLAGS {",
      "    UINT8 Startup : 1; // Start on AC.",
      "    UINT8 Unused1 : 7;",
      "} /* size 0x1 */",
    ].join("\n");
    const parsed = ECFlashDataDecoder.parseStruct(c, 1);
    expect(parsed?.fields.map((field) => field.name)).toEqual(["Startup", "Unused1"]);
    expect(parsed?.fields.map((field) => field.offset)).toEqual([0, 0]);
    expect(parsed?.fields.map((field) => field.bits)).toEqual([1, 7]);
    expect(parsed?.fields[0]?.comment).toBe("Start on AC.");
  });
});

// The published review of NM-D562 over a real chip read, when the environment names them
// (`EC_STORE_ROOT`, `EC_CHIP`).
describe("a real EC chip read", () => {
  const root = environment("EC_STORE_ROOT");
  const chip = environment("EC_CHIP");
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECFlashDataDecoderTests.swift#ECFlashDataDecoderTests.testARealChipRead
  it.skipIf(root === undefined || chip === undefined)("reads its areas", async () => {
    const store = await ContentStore.open(await diskStoreFiles(), slashedPath(root ?? ""), {
      create: false,
    });
    const module = SHA256Digest.fromHex(
      "889159a794a3015e5547312b224db1f43c76daeddb90069ee856e32b6eac2b39"
    );
    if (module === undefined) throw new Error("not a digest");
    const manifest = await store.newestAnalysis(module);
    if (manifest === undefined) throw new Error("no analysis of the module");
    const records = await store.moduleRecords(manifest);
    const types = new Map(Object.entries((await store.reviewTypes(manifest)) ?? {}));
    const displays = new Map(
      Object.entries((await store.reviewDisplays(manifest)) ?? {}).map(([name, fields]) => [
        name,
        new Map(Object.entries(fields)),
      ])
    );
    const areas = ECFlashDataDecoder.decode(records, types, fixtureBytes(chip ?? ""), displays);
    for (const area of areas) {
      print("AREA", area.address.toString(16), area.format, area.problem?.kind ?? "", area.erased);
      for (const element of area.elements.slice(0, 40)) {
        if (element.free) continue;
        const raw = [...element.raw]
          .map((byte) => byte.toString(16).toUpperCase().padStart(2, "0"))
          .join(" ");
        const fields = element.fields
          .map((field) => `${field.name}=${field.value.toString(16)} ${field.member ?? "-"}`)
          .join(" | ");
        print("  ", element.index ?? -1, raw, fields);
      }
    }
    expect(areas.length).toBeGreaterThan(0);
  });
});
