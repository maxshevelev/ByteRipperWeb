import { describe, expect, it } from "vitest";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import {
  type AnalysisManifest,
  type AnalysisRecipe,
  AnalysisStats,
  CodeAnalysisSchema,
  type ModuleIdentity,
  SHA256Digest,
  type SourceIdentity,
} from "@/core/codeAnalysis/models";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { memoryStore, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { syntheticECImage } from "@/firmware/testing/ecImages";
import type { ByteSpace } from "@/firmware/uefi/byteSpace";
import { UEFIImage } from "@/firmware/uefi/uefiImage";
import { makeNode, makeSpan, type UEFINode } from "@/firmware/uefi/uefiNode";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { UEFICodeScan } from "@/tools/uefi/uefiCodeScan";

/**
 * The background scan: image nodes whose body has a usable analysis in the store. The bytes come
 * from the caller, so the same scan serves a node in the file and one in a decompressed buffer.
 * A compressed section's own bytes are the worker's tests' (`firmwareWorker.test.ts`, "the code
 * scan"), where the branch is read as the panel reads it.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests
 */

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.teModule
const TE_MODULE = Uint8Array.from([0x56, 0x5a, ...new Array<number>(14).fill(0)]);
// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.peModule
const PE_MODULE = Uint8Array.from([0x4d, 0x5a, ...new Array<number>(14).fill(0)]);

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.recipe
const RECIPE: AnalysisRecipe = {
  id: "code-v2-ghidra-12.1.2",
  exporter: 2,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};

const identity = (module: Uint8Array, name = "Module"): ModuleIdentity => ({
  sha256: SHA256Digest.of(module),
  size: module.length,
  name,
  kind: "TE",
  language: "x86:LE:32:default",
  imageBase: "0x0",
});

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.analyze
// @upstream-differs the server's files written as it writes them: the app never writes a store
const analyze = (store: ContentStore, module: Uint8Array): Promise<AnalysisManifest> =>
  writeAnalysis(store, identity(module), RECIPE, encodeUtf8('{"script_version":2}'));

/** A store holding an analysis of `module`, and its index. */
async function indexOf(...modules: Uint8Array[]): Promise<CodeAnalysisIndex> {
  const store = await memoryStore();
  for (const module of modules) await analyze(store, module);
  return CodeAnalysisIndex.load(store);
}

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.section
const section = (subtype: number, bodySize: number, space: ByteSpace = []): UEFINode =>
  makeNode({
    kind: "section",
    subtype,
    name: "Image",
    header: { start: 0, end: 4 },
    body: { start: 4, end: 4 + bodySize },
    space,
  });

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.rawFile
const rawFile = (bodySize: number): UEFINode =>
  makeNode({
    kind: "file",
    subtype: 0x01,
    name: "Module",
    header: { start: 0, end: 0x18 },
    body: { start: 0x18, end: 0x18 + bodySize },
  });

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.image
const imageOf = (node: UEFINode) => new UEFIImage({ size: 0x200, roots: [node] });

const keys = (found: ReadonlyMap<string, unknown>) => [...found.keys()];

describe("finding", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedTEImageIsFound
  it("finds an analysed TE image", async () => {
    const image = imageOf(section(0x12, TE_MODULE.length));
    const found = UEFICodeScan.scan(image, await indexOf(TE_MODULE), { bytesOf: () => TE_MODULE });
    expect(keys(found)).toEqual(["0"]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testSourceNodeIDsAreParsedAndDeduplicated
  it("names each source node once, and only a path", () => {
    const manifest = (source: SourceIdentity): AnalysisManifest => ({
      schema: CodeAnalysisSchema.current,
      module: identity(TE_MODULE),
      recipe: RECIPE,
      artifact: {
        sha256: SHA256Digest.of(encodeUtf8("a")),
        size: 1,
        mediaType: "application/json",
      },
      source,
      analyzedAt: "2026-12-18T00:00:00Z",
      stats: AnalysisStats.make(),
    });
    const index = new CodeAnalysisIndex([
      manifest({ document: "d1", node: "0.6.4.0.0.205.2" }),
      manifest({ document: "d1", node: "0.6.4.0.0.205.2" }),
      manifest({ node: "root" }),
      manifest({ node: "not.a.path" }),
    ]);
    expect(UEFICodeScan.sourceNodeIDs(index)).toEqual([[0, 6, 4, 0, 0, 205, 2]]);
    expect(UEFICodeScan.sourceNodeIDs(index, "d1")).toEqual([[0, 6, 4, 0, 0, 205, 2]]);
    expect(UEFICodeScan.sourceNodeIDs(index, "another.bin")).toEqual([]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedPE32ImageIsFound
  it("finds an analysed PE32 image", async () => {
    const image = imageOf(section(0x10, PE_MODULE.length));
    const found = UEFICodeScan.scan(image, await indexOf(PE_MODULE), { bytesOf: () => PE_MODULE });
    expect(keys(found)).toEqual(["0"]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedRawFileIsFound
  it("finds an analysed raw file", async () => {
    const image = imageOf(rawFile(PE_MODULE.length));
    const found = UEFICodeScan.scan(image, await indexOf(PE_MODULE), { bytesOf: () => PE_MODULE });
    expect(keys(found)).toEqual(["0"]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnImageInADecompressedSpaceIsFound
  it("finds an image in a decompressed space", async () => {
    const image = imageOf(section(0x12, TE_MODULE.length, [0x60]));
    const found = UEFICodeScan.scan(image, await indexOf(TE_MODULE), { bytesOf: () => TE_MODULE });
    expect(keys(found)).toEqual(["0"]);
  });
});

describe("not finding", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAChangedBodyIsNotFound
  it("finds no changed body", async () => {
    const changed = TE_MODULE.slice();
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 0xff;
    const image = imageOf(section(0x12, changed.length));
    expect(
      UEFICodeScan.scan(image, await indexOf(TE_MODULE), { bytesOf: () => changed }).size
    ).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnEmptyStoreFindsNothing
  it("reads no body for an empty store", () => {
    const image = imageOf(section(0x12, TE_MODULE.length));
    const found = UEFICodeScan.scan(image, CodeAnalysisIndex.empty, {
      bytesOf: () => {
        throw new Error("an empty store must not read a body");
      },
    });
    expect(found.size).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAMissingObjectFindsNothing
  it("finds nothing whose artifact is missing", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const manifest = await analyze(store, TE_MODULE);
    await files.remove(store.objectURL(manifest.artifact.sha256));
    const image = imageOf(section(0x12, TE_MODULE.length));
    const index = await CodeAnalysisIndex.load(store);
    expect(UEFICodeScan.scan(image, index, { bytesOf: () => TE_MODULE }).size).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testABodyOfAnotherLengthIsNotHashed
  it("hashes no body of another length", async () => {
    const image = imageOf(section(0x12, TE_MODULE.length + 1));
    let hashed = 0;
    const found = UEFICodeScan.scan(image, await indexOf(TE_MODULE), {
      bytesOf: () => TE_MODULE,
      hashed: () => {
        hashed += 1;
      },
    });
    expect(found.size).toBe(0);
    expect(hashed).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAForeignBodyIsNotAnImage
  it("finds no foreign body", async () => {
    const image = imageOf(section(0x12, TE_MODULE.length));
    const foreign = new Uint8Array(TE_MODULE.length);
    expect(
      UEFICodeScan.scan(image, await indexOf(TE_MODULE), { bytesOf: () => foreign }).size
    ).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testOnlyLimitsTheNodesScanned
  it("scans only the nodes it is given", async () => {
    const image = imageOf(section(0x12, TE_MODULE.length));
    const found = UEFICodeScan.scan(image, await indexOf(TE_MODULE), {
      only: new Set(["99"]),
      bytesOf: () => TE_MODULE,
    });
    expect(found.size).toBe(0);
  });
});

describe("EC firmware", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.ecNode
  const ecNode = (size: number) =>
    makeNode({
      kind: "padding",
      name: "EC firmware",
      header: { start: 0, end: 0 },
      body: { start: 0, end: size },
      children: [
        makeNode({
          kind: "ecImagePart",
          name: "Vector table",
          header: { start: 0, end: 0 },
          body: { start: 0, end: 0x80 },
          isFixed: true,
        }),
      ],
    });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedECImageIsFoundByItsModuleIdentity
  // @upstream-differs over the EC image the tests share, `syntheticECImage`
  it("finds an EC image by its module's identity", async () => {
    const slice = syntheticECImage();
    const firmware = ecFirmwareOf(slice);
    if (firmware === undefined) throw new Error("the EC image did not read");
    const store = await memoryStore();
    await writeAnalysis(
      store,
      {
        sha256: SHA256Digest.fromHex(firmware.sha256) ?? SHA256Digest.of(slice),
        size: firmware.extent,
        name: "ITE8380-EC-V9.99",
        kind: "EC",
        language: "NDS32:LE:32:default",
      },
      RECIPE,
      encodeUtf8('{"script_version":2}')
    );
    const index = await CodeAnalysisIndex.load(store);
    const node = ecNode(slice.length);
    expect(UEFICodeCandidates.isCandidate(node)).toBe(true);
    const image = new UEFIImage({ size: slice.length, roots: [node] });
    expect(keys(UEFICodeScan.scan(image, index, { bytesOf: () => slice }))).toEqual(["0"]);

    // The module's bytes are the dump's own, [0, extent).
    const module = UEFICodeCandidates.module(slice);
    expect(module?.bytes).toEqual(slice.subarray(0, firmware.extent));
    expect(module?.digest).toBe(firmware.sha256);
    // A padding the parser did not cut is no candidate.
    expect(
      UEFICodeCandidates.isCandidate(
        makeSpan({ kind: "padding", name: "Padding", range: { start: 0, end: 0x4000 } })
      )
    ).toBe(false);
  });
});
