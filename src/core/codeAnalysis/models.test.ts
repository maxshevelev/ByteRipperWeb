import { describe, expect, it } from "vitest";
import { AnalysisProfile } from "@/core/codeAnalysis/analysisProfile";
import { deriveProfile, libraryKindValues } from "@/core/codeAnalysis/analysisProfileModule";
import { ArtifactStats } from "@/core/codeAnalysis/contentStore";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  AnalysisReading,
  AnalysisStats,
  ECModuleFacts,
  type ModuleIdentity,
  ModuleOrigin,
  ReadingOrder,
  ReviewHistory,
  ReviewProgress,
  ReviewRevision,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { encodeUtf8 } from "@/core/text/utf";

/** The manifests' types: the profile a module is read through, the readings, review progress. */

const json = (text: string): unknown => JSON.parse(text);
const document = (object: unknown): Uint8Array => encodeUtf8(JSON.stringify(object));

describe("the analysis profiles in the store", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#AnalysisProfileModuleTests.ec
  const ec = (family: string): ECModuleFacts => ({
    family,
    extent: 0x2497c,
    extentSource: "crt0",
    sliceSize: 0x30000,
    rawSHA256: "0".repeat(64),
    masked: [],
    chipRead: false,
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#AnalysisProfileModuleTests.testAPE32OrTEModuleIsUEFI
  it("gives a PE32 module UEFI's", () => {
    const identity: ModuleIdentity = {
      sha256: SHA256Digest.of("pe"),
      size: 2,
      name: "m",
      kind: "PE32",
      phase: "pei",
    };
    const profile = deriveProfile(identity);
    expect(profile && AnalysisProfile.stamp(profile)).toBe("uefi@1");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#AnalysisProfileModuleTests.testAnITEECModuleIsEcIteNds32
  it("gives an ITE EC module ec-ite-nds32", () => {
    const identity: ModuleIdentity = {
      sha256: SHA256Digest.of("ec"),
      size: 2,
      name: "m",
      kind: "EC",
      ec: ec("ite-nds32"),
    };
    const profile = deriveProfile(identity);
    expect(profile).toBe(AnalysisProfile.ecIteNds32);
    expect(profile && AnalysisProfile.stamp(profile)).toBe("ec-ite-nds32@3");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#AnalysisProfileModuleTests.testTheLibraryKindsAreTheStoresKinds
  it("names the store's library kinds", () => {
    expect(libraryKindValues(AnalysisProfile.uefi)).toEqual(["edk2", "amd", "intel"]);
    expect(libraryKindValues(AnalysisProfile.ecIteNds32)).toEqual(["toolchain", "ite"]);
    for (const profile of AnalysisProfile.catalogue) {
      expect(libraryKindValues(profile).length, profile.id).toBe(profile.libraryKinds.length);
    }
  });

  // MARK: - The revision's stamp

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#AnalysisProfileModuleTests.testAnOldRevisionReadsWithoutAProfile
  it("reads a history and a reading written before revisions recorded a profile", () => {
    const review = SHA256Digest.of("review").hex;
    const old = `{"schema":1,"module":"${review}","revisions":[{"rev":1,"review":"${review}","recorded_at":"2026-01-01T00:00:00Z","by":"agent"}]}`;
    const history = ReviewHistory.decode(json(old), "$");
    expect(history.revisions.length).toBe(1);
    expect(history.revisions[0]?.profile).toBeUndefined();
    const reading = AnalysisReading.decode(json(`{"rev":2,"review":"${review}"}`), "$");
    expect(reading.profile).toBeUndefined();

    const first = history.revisions[0];
    if (first === undefined) throw new Error("no revision");
    const stamped = { ...first, profile: "uefi@1" };
    const data = swiftJSONString(ReviewRevision.encode(stamped));
    expect(data).toContain('"profile":"uefi@1"');
    expect(ReviewRevision.decode(json(data), "$").profile).toBe("uefi@1");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/AnalysisProfileModuleTests.swift#ECModuleFactsSignatureTests.testAnOldVersionFieldReadsAsTheSignature
  it("reads an EC module's old version field as its signature, and writes signature", () => {
    const old =
      '{"family":"ite-nds32","extent":16,"extent_source":"crt0","slice_size":32,"raw_sha256":"00","masked":[],"chip_read":false,"version":"ITE8380-EC-V0.00"}';
    const facts = ECModuleFacts.decode(json(old), "$");
    expect(facts.signature).toBe("ITE8380-EC-V0.00");
    const written = swiftJSONString(ECModuleFacts.encode(facts));
    expect(written).toContain('"signature"');
    expect(written).not.toContain('"version"');
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ECDataRAMAnswerTests.swift#ECDataRAMAnswerTests.testARangeTheResetCodeGaveIsAnsweredWithoutAWarning
  // @upstream-differs the record's round trip only: the answer and its warnings are the server's
  it("keeps an EC module's data RAM, and reads a module that records none", () => {
    const old =
      '{"family":"ite-nds32","extent":16,"extent_source":"crt0","slice_size":32,"raw_sha256":"00","masked":[],"chip_read":false}';
    const before = ECModuleFacts.decode(json(old), "$");
    expect(before.ram).toBeUndefined();
    expect(swiftJSONString(ECModuleFacts.encode(before))).not.toContain('"ram"');
    for (const doubt of [undefined, "only gp"]) {
      const ram = { start: 0x100000, end: 0x10f800, from: "reset_code", doubt };
      const written = swiftJSONString(ECModuleFacts.encode({ ...before, ram }));
      expect(ECModuleFacts.decode(json(written), "$").ram).toEqual(ram);
    }
  });

  // @web-only upstream reads this record in its server's tests alone
  it("keeps what an ENE image's pages said, and reads a module that records none", () => {
    const old =
      '{"family":"ene-8051","extent":16,"extent_source":"heuristic","slice_size":32,"raw_sha256":"00","masked":[],"chip_read":false}';
    const before = ECModuleFacts.decode(json(old), "$");
    expect(before.pages).toBeUndefined();
    expect(swiftJSONString(ECModuleFacts.encode(before))).not.toContain('"pages"');
    const pages = {
      built: "2018-02-09",
      series: undefined,
      runtimeArea: 0x27000,
      vectorsNotRead: [0x802b],
      farCallsNotRead: [0x5214, 0x521e],
      farCallsPastEnd: [0x521e],
      windowCalls: [{ from: 0x9000, to: 0x100 }],
    };
    const written = swiftJSONString(ECModuleFacts.encode({ ...before, pages }));
    expect(written).toContain('"runtime_area":159744');
    expect(ECModuleFacts.decode(json(written), "$").pages).toEqual(pages);
  });
});

describe("the order of two readings", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.reading
  const reading = (rev: number, project = "p"): AnalysisReading => ({ project, rev });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testTheOrderOfTwoReadings
  it("puts a later revision first, whatever project an older build named", () => {
    expect(ReadingOrder.of(undefined, undefined)).toBe("unreviewed");
    expect(ReadingOrder.of(reading(1), undefined)).toBe("newer");
    expect(ReadingOrder.of(undefined, reading(1))).toBe("unreviewedOverReviewed");
    expect(ReadingOrder.of(reading(2), reading(1))).toBe("newer");
    expect(ReadingOrder.of(reading(1), reading(1))).toBe("notNewer");
    expect(ReadingOrder.of(reading(1), reading(2))).toBe("notNewer");
    // One history: a project an older build named a reading by is no other.
    expect(ReadingOrder.of(reading(9, "q"), reading(1))).toBe("newer");
    expect(ReadingOrder.of(reading(1, "q"), reading(9))).toBe("notNewer");
  });
});

describe("how far a module's review has got", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.digest
  const digest = SHA256Digest.of("described");
  // All three lists answered, one of them empty: a finished record.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.answered
  const answered: ModuleInterfaces = {
    installs: [],
    locates: [
      {
        guid: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731",
        name: "EFI_PEI_READ_ONLY_VARIABLE2_PPI",
        kind: "ppi",
        address: "0x1A2",
        condition: "always",
        purpose: "Reads the setup variables.",
        required: true,
      },
    ],
    notifies: [],
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.manifest
  const progress = (
    levels: Record<string, number> | undefined,
    reading: AnalysisReading | undefined
  ): ReviewProgress => {
    const bytes = encodeUtf8("module");
    const manifest: AnalysisManifest = {
      schema: 1,
      module: { sha256: SHA256Digest.of(bytes), size: bytes.length, name: "module" },
      recipe: {
        id: "code-v7-ghidra-12.1.2",
        exporter: 7,
        ghidra: "12.1.2",
        script: "ExportCode.java",
      },
      artifact: { sha256: SHA256Digest.of(bytes), size: 1, mediaType: "application/json" },
      source: {},
      analyzedAt: "2026-11-11T00:00:00Z",
      stats: AnalysisStats.make({ reviewLevels: levels }),
      reading,
    };
    return AnalysisManifest.reviewProgress(manifest);
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testGhidrasAnalysisAloneIsMechanical
  it("calls Ghidra's analysis alone mechanical", () => {
    expect(progress({ decompiled: 12 }, undefined)).toBe(ReviewProgress.mechanical);
    expect(progress(undefined, undefined)).toBe(ReviewProgress.mechanical);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testEveryFunctionDoneADescriptionAndTheInterfacesAreComplete
  it("calls every function done, a description and the interfaces answered complete", () => {
    const done = { full: 10, library: 4, no_body: 1, partial: 0 };
    expect(progress(done, { rev: 3, description: digest, interfaces: answered })).toBe(
      ReviewProgress.complete
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAnInterfacesListNotAnsweredIsPartial
  it("calls an interfaces list not answered partial: an empty one is an answer", () => {
    const done = { full: 10 };
    // No record.
    expect(progress(done, { rev: 3, description: digest })).toBe(ReviewProgress.partial);
    const short = { ...answered, notifies: undefined };
    // Notifies not answered.
    expect(progress(done, { rev: 3, description: digest, interfaces: short })).toBe(
      ReviewProgress.partial
    );
    expect(ModuleInterfaces.unanswered(short)).toEqual(["notifies"]);
    // A record is the review's own.
    expect(progress({ decompiled: 4 }, { rev: 1, interfaces: short })).toBe(ReviewProgress.partial);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testTheInterfacesComeFromTheReviewDocument
  it("reads the interfaces from the review document", () => {
    const encoded = JSON.parse(swiftJSONString(ModuleInterfaces.encode(answered)));
    expect(ModuleInterfaces.of(document({ interfaces: encoded, functions: {} }))).toEqual(answered);
    expect(ModuleInterfaces.of(document({ functions: {} }))).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAFunctionShortOfTheBarIsPartial
  it("calls a function short of the bar partial", () => {
    expect(progress({ full: 10, partial: 1 }, { rev: 3, description: digest })).toBe(
      ReviewProgress.partial
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAPublishOfMachineWorkAloneIsMechanical
  it("calls a publish of machine work alone mechanical", () => {
    const machine = { decompiled: 16, library: 11, partial: 1, full: 0 };
    expect(progress(machine, { rev: 1 })).toBe(ReviewProgress.mechanical);
    // A description is the review's own.
    expect(progress(machine, { rev: 1, description: digest })).toBe(ReviewProgress.partial);
    // A function brought to full is the review's own.
    expect(progress({ decompiled: 16, full: 1 }, { rev: 1 })).toBe(ReviewProgress.partial);
    // An origin is the review's own.
    expect(progress(machine, { rev: 1, origin: { category: "amd", confidence: "inferred" } })).toBe(
      ReviewProgress.partial
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testNoDescriptionIsPartial
  it("calls no description partial", () => {
    expect(progress({ full: 10 }, { rev: 3 })).toBe(ReviewProgress.partial);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testLevelsNotCountedArePartial
  it("calls levels not counted partial", () => {
    expect(progress(undefined, { rev: 3, description: digest })).toBe(ReviewProgress.partial);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testTheOriginIsReadFromTheReviewDocument
  it("reads the origin from the review document", () => {
    const withOrigin = (origin: unknown) =>
      document(
        origin === undefined ? { functions: {}, schema: 1 } : { functions: {}, schema: 1, origin }
      );
    expect(
      ModuleOrigin.of(withOrigin({ category: "vendor", confidence: "inferred", vendor: "Insyde" }))
    ).toEqual({ category: "vendor", confidence: "inferred", vendor: "Insyde" });
    expect(
      ModuleOrigin.of(withOrigin({ category: "edk2_modified", confidence: "established" }))
    ).toEqual({ category: "edk2_modified", confidence: "established" });
    expect(ModuleOrigin.of(withOrigin(undefined))).toBeUndefined();
    expect(
      ModuleOrigin.of(withOrigin({ category: "phoenix", confidence: "inferred" }))
    ).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAnUnknownOriginNeedsNoConfidence
  it("reads an unknown origin with no confidence", () => {
    expect(ModuleOrigin.of(document({ origin: { category: "unknown" } }))?.category).toBe(
      "unknown"
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAReadingWithoutAnOriginWritesNoKey
  it("writes a reading without an origin as before: no origin key", () => {
    const plain = swiftJSONString(AnalysisReading.encode({ rev: 2, review: digest }));
    expect(plain).not.toContain("origin");
    const placed: AnalysisReading = {
      rev: 2,
      review: digest,
      origin: { category: "amd", confidence: "established" },
    };
    const encoded = swiftJSONString(AnalysisReading.encode(placed));
    expect(AnalysisReading.decode(json(encoded), "$")).toEqual(placed);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testTheArtifactsLevelsAreCountedWithALinkAsLibrary
  it("counts the artifact's levels, a link as library", () => {
    const artifact = encodeUtf8(
      JSON.stringify({
        functions: [
          { entry: "0x10", review_level: "full" },
          { entry: "0x20", review_level: "full" },
          { entry: "0x30", review_level: "partial" },
          { entry: "0x40", registry: { id: "x", version: 1 } },
          { entry: "0x50" },
        ],
      })
    );
    expect(ArtifactStats.count(artifact).reviewLevels).toEqual({ full: 2, partial: 1, library: 1 });
  });

  // An artifact with no levels at all leaves the field out.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAnArtifactWithoutLevelsLeavesTheFieldOut
  it("leaves the levels out of an artifact without them", () => {
    const artifact = encodeUtf8(JSON.stringify({ functions: [{ entry: "0x10" }] }));
    expect(ArtifactStats.count(artifact).reviewLevels).toBeUndefined();
    expect(swiftJSONString(AnalysisStats.encode(ArtifactStats.count(artifact)))).not.toContain(
      "review_levels"
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ReviewProgressTests.swift#ReviewProgressTests.testAnOlderManifestReadsWithoutTheField
  it("reads an older manifest's stats without the levels", () => {
    const old =
      '{"functions":3,"instructions":10,"strings":0,"post_code_writes":0,"status_code_candidates":0}';
    const stats = AnalysisStats.decode(json(old), "$");
    expect(stats.reviewLevels).toBeUndefined();
    expect(stats.functions).toBe(3);
  });
});
