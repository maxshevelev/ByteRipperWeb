import { describe, expect, it } from "vitest";
import { AnalysisProfile } from "@/core/codeAnalysis/analysisProfile";
import { parseJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  AnalysisReading,
  AnalysisStats,
  ReviewProgress,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import {
  analysisProfileNamed,
  ModuleRecords,
  RecordsGate,
  RecordValue,
  RowChanges,
} from "@/core/codeAnalysis/moduleRecords";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * A review's records read from its document, the gate they meet, the review's progress by them,
 * and two revisions compared row by row.
 */

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.digest
const digest = SHA256Digest.of("described");

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.document
const document = (records: Record<string, unknown> | undefined): Uint8Array => {
  const object: Record<string, unknown> = { functions: {} };
  if (records !== undefined) object.records = records;
  return encodeUtf8(JSON.stringify(object));
};

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.irqs
const irqs: Record<string, unknown> = {
  status: "complete",
  note: "all other IRQs: empty stub",
  rows: [
    { irq: 4, handler: "0x1200", source: "timer", confidence: "established" },
    { irq: 9, handler: "0x1300", source: "KBC", confidence: "inference", note: "by name" },
  ],
};

describe("a review's records", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testTheRecordsAreReadFromTheDocument
  it("are read from the document", () => {
    const records = ModuleRecords.of(
      document({
        irq_map: irqs,
        gpio: { status: "none", note: "no GPIO touched", rows: [] },
        ec_ram: { status: "maybe" },
      })
    );
    expect(records.get("irq_map")?.status).toBe("complete");
    expect(records.get("irq_map")?.note).toBe("all other IRQs: empty stub");
    expect(records.get("irq_map")?.rows.length).toBe(2);
    expect(records.get("irq_map")?.rows[0]?.get("irq")).toEqual(RecordValue.int(4));
    expect(records.get("irq_map")?.rows[1]?.get("confidence")).toEqual(
      RecordValue.string("inference")
    );
    expect(records.get("ec_ram"), "a status the app does not know is left out").toBeUndefined();
    expect(records.statuses).toEqual({ irq_map: "complete", gpio: "none" });
    expect(ModuleRecords.of(document(undefined)).records.size).toBe(0);
    expect(ModuleRecords.of(document(undefined)).statuses).toBeUndefined();
  });

  // @web-only an exact read hands a number back as an object, which upstream's `as? [String: Any]` never takes for a row
  it("take a number where a row, the records or the notes belong for none of them", () => {
    const records = ModuleRecords.of(
      document({ x: { status: "complete", rows: [5], branch_notes: 7 }, y: 3 })
    );
    expect(records.get("x")?.rows).toEqual([]);
    expect(records.get("y")).toBeUndefined();
    expect(ModuleRecords.of(encodeUtf8('{"records":5}')).records.size).toBe(0);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testCompleteAndNoneAnswerPartialDoesNot
  it("are answered by complete and none, not by partial", () => {
    const records = ModuleRecords.of(
      document({
        irq_map: irqs,
        gpio: { status: "none", note: "x", rows: [] },
        ec_ram: { status: "partial", note: "half", rows: [] },
      })
    );
    expect(records.answered("irq_map")).toBe(true);
    expect(records.answered("gpio")).toBe(true);
    expect(records.answered("ec_ram")).toBe(false);
    expect(records.answered("smbus_peers")).toBe(false);
    expect(records.unanswered(AnalysisProfile.ecIteNds32)).toEqual([
      "host_commands",
      "ec_ram",
      "smbus_peers",
      "eflash_area",
    ]);
    const gate = RecordsGate.of(AnalysisProfile.ecIteNds32, records.statuses ?? {});
    expect(gate?.passed).toBe(false);
    expect(gate?.partial).toEqual(["ec_ram"]);
    expect(gate?.unanswered).toEqual(["host_commands", "smbus_peers", "eflash_area"]);
    expect(RecordsGate.of(AnalysisProfile.uefi, {}), "UEFI has no records gate").toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testRevisionsAreComparedByTheRecordsKey
  it("of two revisions are compared by the record's key", () => {
    const old = ModuleRecords.of(document({ irq_map: irqs }));
    const changed = {
      ...irqs,
      status: "partial",
      rows: [
        { irq: 4, handler: "0x1200", source: "timer 0", confidence: "established" },
        { irq: 12, handler: "0x1400", source: "PS/2", confidence: "established" },
      ],
    };
    const updated = ModuleRecords.of(
      document({ irq_map: changed, gpio: { status: "none", note: "x", rows: [] } })
    );
    const diff = ModuleRecords.diff(old, updated, AnalysisProfile.ecIteNds32);
    expect(diff.get("irq_map")).toEqual(
      RowChanges.make({
        added: ["irq 12"],
        changed: ["irq 4"],
        removed: ["irq 9"],
        statusChanged: true,
      })
    );
    expect(diff.get("gpio")).toEqual(RowChanges.make({ statusChanged: true }));
    expect(ModuleRecords.diff(updated, updated, AnalysisProfile.ecIteNds32).size).toBe(0);
    expect(
      ModuleRecords.rowKey(
        new Map([
          ["ports", RecordValue.string("62/66")],
          ["cmd", RecordValue.string("0x80")],
          ["mode", RecordValue.string("normal")],
        ]),
        ["ports", "cmd", "sub", "mode"]
      )
    ).toBe("ports 62/66, cmd 0x80, mode normal");
  });
});

describe("an EC review's progress", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.manifest
  const manifest = (
    levels: Record<string, number>,
    reading: AnalysisReading,
    ungrouped?: number
  ): AnalysisManifest => {
    const bytes = encodeUtf8("module");
    return {
      schema: 1,
      module: { sha256: SHA256Digest.of(bytes), size: bytes.length, name: "module", kind: "EC" },
      recipe: {
        id: "code-v7-ghidra-12.1.2",
        exporter: 7,
        ghidra: "12.1.2",
        script: "ExportCode.java",
      },
      artifact: { sha256: SHA256Digest.of(bytes), size: 1, mediaType: "application/json" },
      source: {},
      analyzedAt: "2026-11-27T00:00:00Z",
      stats: AnalysisStats.make({ reviewLevels: levels, ungrouped }),
      reading,
    };
  };

  // ghidra-ec rule 9: an EC review is not complete while a function, a global, a type or an enum
  // is in no group. A UEFI module's groups are not counted, and a manifest that never counted
  // them is judged as before.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testAnECReviewWithSomethingInNoGroupIsPartial
  it("is partial with something in no group", () => {
    const all: Record<string, string> = Object.fromEntries(
      AnalysisProfile.ecIteNds32.records.map((record) => [record.id, "complete"])
    );
    const ec: AnalysisReading = {
      rev: 2,
      description: digest,
      profile: "ec-ite-nds32@3",
      records: all,
    };
    const progress = (reading: AnalysisReading, ungrouped: number | undefined) =>
      AnalysisManifest.reviewProgress(manifest({ full: 3 }, reading, ungrouped));
    expect(progress(ec, 0)).toBe(ReviewProgress.complete);
    expect(progress(ec, 2)).toBe(ReviewProgress.partial);
    expect(progress(ec, undefined), "not counted yet").toBe(ReviewProgress.complete);
    const uefi: AnalysisReading = {
      rev: 2,
      description: digest,
      interfaces: { installs: [], locates: [], notifies: [] },
    };
    expect(progress(uefi, 5), "a UEFI review's groups are its own choice").toBe(
      ReviewProgress.complete
    );
  });

  // An EC review needs no interfaces, and every gated record complete or none.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testAnECReviewIsCompleteOnlyWithEveryRecordAnswered
  it("is complete only with every record answered", () => {
    const all: Record<string, string> = Object.fromEntries(
      AnalysisProfile.ecIteNds32.records.map((record) => [record.id, "complete"])
    );
    const progress = (records: Record<string, string> | undefined) =>
      AnalysisManifest.reviewProgress(
        manifest({ full: 3 }, { rev: 2, description: digest, profile: "ec-ite-nds32@2", records })
      );
    expect(progress(all)).toBe(ReviewProgress.complete);
    expect(progress({ ...all, gpio: "none" }), "none with the reason answers").toBe(
      ReviewProgress.complete
    );
    expect(progress({ ...all, gpio: "partial" }), "partial does not count").toBe(
      ReviewProgress.partial
    );
    const { gpio: _, ...missing } = all;
    expect(progress(missing)).toBe(ReviewProgress.partial);
    expect(progress(undefined)).toBe(ReviewProgress.partial);
    expect(
      AnalysisManifest.reviewProgress(
        manifest(
          { decompiled: 3 },
          { rev: 1, profile: "ec-ite-nds32@2", records: { gpio: "partial" } }
        )
      ),
      "a record is the review's own"
    ).toBe(ReviewProgress.partial);
  });

  // A reading of an older profile version is judged by the current one.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testAnOlderProfileStampReadsAsTheCurrentProfile
  it("reads an older profile stamp as the current profile", () => {
    expect(analysisProfileNamed({ rev: 1, profile: "ec-ite-nds32@1" })?.id).toBe("ec-ite-nds32");
    expect(analysisProfileNamed({ rev: 1 })?.id).toBe("uefi");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleRecordsTests.swift#ModuleRecordsTests.testTheStatusesRoundTripAndAreLeftOutWhenNone
  it("round-trips the statuses and leaves them out when there are none", () => {
    const plain = swiftJSONString(AnalysisReading.encode({ rev: 2, review: digest }));
    expect(plain).not.toContain("records");
    const set: AnalysisReading = {
      rev: 2,
      review: digest,
      profile: "ec-ite-nds32@2",
      records: { gpio: "none" },
    };
    const encoded = swiftJSONString(AnalysisReading.encode(set));
    expect(AnalysisReading.decode(parseJSON(encoded), "$")).toEqual(set);
  });
});
