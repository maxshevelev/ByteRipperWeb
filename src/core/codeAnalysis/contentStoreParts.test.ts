import { describe, expect, it, vi } from "vitest";
import { CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { decodingOneFunction } from "@/core/codeAnalysis/codeArtifactOneFunction";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { readArray, readJSON } from "@/core/codeAnalysis/json";
import { type AnalysisRecipe, type ModuleIdentity, SHA256Digest } from "@/core/codeAnalysis/models";
import { Gzip, PartedObject } from "@/core/codeAnalysis/partedObject";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import {
  digestOf,
  diskStoreFiles,
  environment,
  memoryStore,
  milliseconds,
  print,
  slashedPath,
  writeAnalysis,
} from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";
import { crc32 } from "@/firmware/me/crypto/checksum";

/** Objects kept parted: the same names and the same bytes, in less room. */

const bytes = (text: string): Uint8Array => encodeUtf8(text);

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.artifact
function artifact(second: string, extra = ""): Uint8Array {
  const padding = "x".repeat(2000);
  return bytes(
    [
      "{",
      '  "script_version": 9,',
      '  "ghidra": "12.2",',
      `  "types": [{"name": "${padding}", "é": "ü\\"]}"}],`,
      '  "functions": [',
      "    {",
      '      "entry": "0x10",',
      '      "c": "void A(void) { /* ], } \\" */ }"',
      "    },",
      "    {",
      '      "entry": "0x20",',
      `      "c": "${second}"`,
      `    }${extra}`,
      "  ],",
      '  "post_codes": []',
      "}",
      "",
    ].join("\n")
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

describe("ContentStore+Parts", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testARootIndexesItsFunctionsWithoutTheirCode
  it("indexes a root's functions without their code", async () => {
    const store = await memoryStore();
    const data = artifact("second");
    const digest = await store.putObject(data);
    const root = await store.objectRoot(digest);
    if (root === undefined) throw new Error("not cut");
    const object = readJSON(root);
    if (!isObject(object) || !Array.isArray(object.functions)) throw new Error("no index");
    const functions = object.functions.filter(isObject);
    expect(functions.map((fn) => fn.entry)).toEqual(["0x10", "0x20"]);
    expect(functions[0]?.c).toBeUndefined();
    expect(functions[1]?.fingerprint).toBe(CodeArtifact.fingerprint("", undefined, "second"));
    for (const fn of functions) {
      const part = SHA256Digest.fromHex(String(fn.part));
      if (part === undefined) throw new Error("no part");
      expect(decodeUtf8(await store.object(part))).toContain(`"${String(fn.entry)}"`);
    }
    expect(await store.object(digest)).toEqual(data);
    expect(await store.objectRoot(await store.putObject(bytes("not an artifact")))).toBeUndefined();
    await expect(store.objectRoot(digestOf("absent"))).rejects.toThrow(CodeAnalysisError);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAnUnreadableFunctionLeavesNoIndex
  it("leaves no index when a function does not read as one", async () => {
    const store = await memoryStore();
    const data = artifact("second", ", 7");
    const digest = await store.putObject(data);
    expect(await store.object(digest)).toEqual(data);
    const root = await store.objectRoot(digest);
    if (root === undefined) throw new Error("not cut");
    const object = readJSON(root);
    expect(isObject(object) && object.functions === null).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAGzippedObjectIsTheWholeBytes
  it("gives an object's whole bytes as a gzip file", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const data = artifact("second");
    const digest = await store.putObject(data);
    expect(Gzip.decompress(await store.gzippedObject(digest))).toEqual(data);
    const [part] = await store.parts(digest);
    if (part === undefined) throw new Error("no part");
    expect(await store.gzippedObject(part)).toEqual(await files.read(store.objectURL(part)));
    expect(
      Gzip.decompress(await store.gzippedObject(await store.putObject(bytes("short"))))
    ).toEqual(bytes("short"));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAPlainFileIsNotAnObject
  // @upstream-differs without `verify`, which is the server's
  it("takes a file that is not what the store writes for a corrupt object", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const plain = bytes("plain");
    const name = SHA256Digest.of(plain);
    await files.write(store.objectURL(name), plain);
    await expect(store.object(name)).rejects.toSatisfy(
      (error) => error instanceof CodeAnalysisError && error.reason.kind === "objectCorrupt"
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAnArtifactComesBackByteForByteAndSharesItsFunctions
  // @upstream-differs without `verify`, which is the server's
  it("gives an artifact back byte for byte, sharing its functions", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const objectFiles = async () => (await files.list(store.objectsURL)).length;
    const one = artifact("one");
    const two = artifact("two");
    const first = await store.putObject(one);
    expect(first.equals(SHA256Digest.of(one))).toBe(true);
    expect(await store.object(first)).toEqual(one);
    // Root, two functions, the types.
    expect(await objectFiles()).toBe(4);
    const second = await store.putObject(two);
    expect(await store.object(second)).toEqual(two);
    expect(await objectFiles()).toBe(6);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAnObjectThatIsNotAnArtifactIsOneGzipFile
  it("keeps an object that is not an artifact as one gzip file", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const text = bytes("# A description\n");
    const name = await store.putObject(text);
    expect((await files.list(store.objectsURL)).length).toBe(1);
    const file = await files.read(store.objectURL(name));
    expect(Array.from(file?.subarray(0, 2) ?? [])).toEqual([0x1f, 0x8b]);
    expect(await store.object(name)).toEqual(text);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testTheSystemsGzipReadsTheFiles
  // @upstream-differs no `gzip` to run from a test of the pure half: the file is checked against
  // the format instead — its header, a trailer of the CRC-32 (another implementation's) and the
  // size, and a body that inflates to the text
  it("writes files gzip reads", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const text = bytes("A description. ".repeat(100));
    const name = await store.putObject(text);
    const file = await files.read(store.objectURL(name));
    if (file === undefined) throw new Error("no file");
    expect(Array.from(file.subarray(0, 10))).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
    const trailer = new DataView(file.buffer, file.byteOffset + file.length - 8, 8);
    expect(trailer.getUint32(0, true)).toBe(crc32(text) >>> 0);
    expect(trailer.getUint32(4, true)).toBe(text.length);
    expect(Gzip.decompress(file)).toEqual(text);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testAMissingPartAndADamagedPartAreSaid
  // @upstream-differs without `verify`, which is the server's
  it("says a part is missing or damaged", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const data = artifact("one");
    const name = await store.putObject(data);
    const [part] = await store.parts(name);
    if (part === undefined) throw new Error("no part");
    const kept = await files.read(store.objectURL(part));
    if (kept === undefined) throw new Error("no file");
    await files.remove(store.objectURL(part));
    await expect(store.object(name)).rejects.toSatisfy(
      (error) =>
        error instanceof CodeAnalysisError &&
        error.reason.kind === "objectMissing" &&
        error.reason.text === part.hex
    );
    // Damage in a part is caught by the hash of the whole.
    await files.write(store.objectURL(part), Gzip.compress(bytes('{"entry":"0x99"}')));
    await expect(store.object(name)).rejects.toThrow(CodeAnalysisError);
    await files.write(store.objectURL(part), kept);
    expect(await store.object(name)).toEqual(data);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testACollectionKeepsAKeptArtifactsPartsAndDropsAnOrphansOwn
  // @upstream-differs the analysis is written as the server leaves it (`writeAnalysis`)
  it("keeps a kept artifact's parts through a collection and drops an orphan's own", async () => {
    const store = await memoryStore();
    const data = bytes("m");
    const module: ModuleIdentity = {
      sha256: SHA256Digest.of(data),
      size: data.length,
      name: "M",
      kind: "TE",
      language: "x86:LE:32:default",
      imageBase: "0x0",
    };
    const recipe: AnalysisRecipe = {
      id: "r",
      exporter: 9,
      ghidra: "12.2",
      script: "ExportCode.java",
    };
    const kept = artifact("one");
    await writeAnalysis(store, module, recipe, kept);
    const keptName = SHA256Digest.of(kept);
    const orphan = await store.putObject(artifact("two"));
    const keptParts = new Set((await store.parts(keptName)).map((part) => part.hex));
    const lonePart = (await store.parts(orphan)).find((part) => !keptParts.has(part.hex));
    if (lonePart === undefined) throw new Error("no part of its own");
    await store.collectGarbage(false);
    expect(await store.object(keptName)).toEqual(kept);
    expect(await store.hasObject(orphan)).toBe(false);
    expect(await store.hasObject(lonePart)).toBe(false);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testJSONThatCannotBeCutIsKeptWhole
  it("keeps JSON that cannot be cut whole", () => {
    for (const text of [
      '{"functions": []}',
      "[1, 2]",
      '{"script_version": 1, "functions": 3}',
      "not json",
    ]) {
      expect(PartedObject.segments(bytes(text))).toBeUndefined();
    }
  });

  // @web-only the reads a Code panel makes of a cut artifact: a skeleton with no code, one
  // function whole, and functions by their entries, each as reading the whole would give
  it("reads a cut artifact's skeleton, one function and functions by entry", async () => {
    const store = await memoryStore();
    const data = bytes(
      JSON.stringify({
        script_version: 9,
        ghidra: "12.2",
        functions: [
          { entry: "0x10", name: "A", c: "void A(void) {}", instructions: [] },
          { entry: "0x20", name: "B", c: "void B(void) {}", instructions: [] },
        ],
      })
    );
    const digest = await store.putObject(data);
    const skeleton = await store.skeleton(digest);
    expect(skeleton?.functions.map((fn) => fn.name)).toEqual(["A", "B"]);
    expect(
      skeleton?.functions.every((fn) => fn.c === undefined && fn.fingerprint !== undefined)
    ).toBe(true);
    const whole = CodeArtifact.fromData(data);
    const entry = whole.functions[1]?.entry;
    if (entry === undefined) throw new Error("no function");
    const one = await store.artifactFunction(digest, entry);
    expect(one.functions[1]?.c).toBe("void B(void) {}");
    expect(one.functions[0]?.c).toBeUndefined();
    const read = await store.functions(new Set([entry.value]), digest);
    expect(read).toEqual([whole.functions[1]]);
    expect(await store.functions(undefined, digest)).toEqual(whole.functions);
    // The same functions as the text that crosses to a Code panel, which decodes it so.
    const crossed = readJSON(await store.functionsData(new Set([entry.value]), digest));
    expect(readArray(CodeFunction.decode)(crossed, "$")).toEqual([whole.functions[1]]);
    const plain = await store.putObject(bytes("not an artifact"));
    expect(await store.skeleton(plain)).toBeUndefined();
    await expect(store.functions(undefined, plain)).rejects.toThrow(CodeAnalysisError);
  });

  // An agent reads a module's code a few functions at a time: the root is parsed once for them,
  // and only the last few roots are kept.
  // @web-only upstream's agent reads the whole artifact at once
  it("parses a cut artifact's root once for reads one after another", async () => {
    ContentStore.releaseParsedRoots();
    const store = await memoryStore();
    const artifactOf = (name: string) =>
      bytes(
        JSON.stringify({
          script_version: 9,
          ghidra: "12.2",
          functions: [{ entry: "0x10", name, c: `void ${name}(void) {}`, instructions: [] }],
        })
      );
    const digests = [];
    for (const name of ["A", "B", "C"]) digests.push(await store.putObject(artifactOf(name)));
    const [a, b, c] = digests;
    if (a === undefined || b === undefined || c === undefined) throw new Error("no digest");
    const parsed = vi.spyOn(PartedObject, "functions");
    try {
      for (let read = 0; read < 3; read++) await store.functionsData(new Set([0x10n]), a);
      expect(parsed).toHaveBeenCalledTimes(1);
      await store.functions(undefined, b);
      await store.functions(undefined, a);
      expect(parsed).toHaveBeenCalledTimes(2);
      // A third root lets the least lately read go.
      await store.functions(undefined, c);
      await store.functions(undefined, b);
      expect(parsed).toHaveBeenCalledTimes(4);
    } finally {
      parsed.mockRestore();
    }
  });
});

// A real store's large artifacts: a function read from its parts is the function read from the
// whole. Set `PARTS_MIGRATED` to a store's folder to run it.
describe("a real store's parts", () => {
  const path = environment("PARTS_MIGRATED");
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStorePartsTests.swift#ContentStorePartsTests.testARealFunctionReadsAsFromTheWhole
  it.skipIf(path === undefined)(
    "read a function as the whole reads it",
    async () => {
      const store = await ContentStore.open(await diskStoreFiles(), slashedPath(path ?? ""), {
        create: false,
      });
      let compared = 0;
      let slowestPart = 0;
      let slowestWhole = 0;
      for (const manifest of await store.analyses()) {
        if (manifest.artifact.size <= 1_000_000) continue;
        const digest = manifest.artifact.sha256;
        const started = milliseconds();
        const whole = await store.object(digest);
        const functions = CodeArtifact.fromData(whole).functions;
        const step = Math.max(1, Math.floor(functions.length / 5));
        for (let index = 0; index < functions.length; index += step) {
          const entry = functions[index]?.entry;
          if (entry === undefined) continue;
          const wholeRead = decodingOneFunction(whole, entry);
          slowestWhole = Math.max(slowestWhole, milliseconds() - started);
          const at = milliseconds();
          const read = await store.artifactFunction(digest, entry);
          slowestPart = Math.max(slowestPart, milliseconds() - at);
          expect(read, `${digest.hex} ${entry.description}`).toEqual(wholeRead);
          compared += 1;
        }
      }
      print(
        `REAL FUNCTION READS ${compared} slowest ${slowestPart / 1000} s, whole read and decode ${slowestWhole / 1000} s`
      );
      expect(compared).toBeGreaterThan(0);
    },
    600_000
  );
});
