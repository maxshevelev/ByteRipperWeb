import { describe, expect, it } from "vitest";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { ContentStore, changedEntries } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import {
  type AnalysisReading,
  type AnalysisRecipe,
  type ModuleIdentity,
  SHA256Digest,
  Timestamps,
} from "@/core/codeAnalysis/models";
import { PartedObject } from "@/core/codeAnalysis/partedObject";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import {
  digestOf,
  memoryStore,
  sortedJSON,
  writeAnalysis,
  writeHistory,
} from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

/** The store's objects, analyses and collection, set up as the server leaves a store. */

const bytes = (text: string): Uint8Array => encodeUtf8(text);

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.artifact
function artifact(functions = 1): Uint8Array {
  return sortedJSON({
    script_version: 2,
    ghidra: "12.1.2",
    functions: Array.from({ length: functions }, (_, index) => ({
      entry: `0x${index.toString(16).toUpperCase()}`,
      name: `FUN_${index}`,
      instructions: [{ address: `0x${index.toString(16).toUpperCase()}`, text: "RET" }],
    })),
    strings: [],
    post_codes: [],
    status_code_calls: [],
  });
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.module
function module(label = "module"): ModuleIdentity {
  const data = bytes(label);
  return {
    sha256: SHA256Digest.of(data),
    size: data.length,
    name: label,
    kind: "TE",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.recipe
function recipe(id = "code-v2-ghidra-12.1.2"): AnalysisRecipe {
  return { id, exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" };
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.reading
function reading(rev: number, project = "p"): AnalysisReading {
  return { project, rev };
}

describe("ContentStore", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testAnObjectIsItsHashAndADuplicatePutReturnsTheSame
  it("keeps an object under its hash, and a duplicate put returns the same", async () => {
    const store = await memoryStore();
    const first = await store.putObject(bytes("hello"));
    const second = await store.putObject(bytes("hello"));
    expect(first.equals(second)).toBe(true);
    expect(first.equals(SHA256Digest.of(bytes("hello")))).toBe(true);
    expect(await store.object(first)).toEqual(bytes("hello"));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testACorruptObjectIsRefusedOnReadAndReported
  // @upstream-differs the read alone: `verify` is the server's
  it("refuses a corrupt object on read", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const digest = await store.putObject(bytes("hello"));
    await files.write(store.objectURL(digest), bytes("HELLO"));
    await expect(store.object(digest)).rejects.toThrow(CodeAnalysisError);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testAnAnalysisNamesItsModuleItsRecipeAndItsObject
  it("reads an analysis by its module and its recipe", async () => {
    const store = await memoryStore();
    const data = artifact(3);
    const manifest = await writeAnalysis(store, module(), recipe(), data);
    expect(manifest.artifact.sha256.equals(SHA256Digest.of(data))).toBe(true);
    expect(manifest.stats.functions).toBe(3);
    expect(manifest.stats.instructions).toBe(3);
    const read = await store.analysis(manifest.module.sha256, "code-v2-ghidra-12.1.2");
    expect(read?.artifact).toEqual(manifest.artifact);
    expect(await store.recipes(manifest.module.sha256)).toEqual(["code-v2-ghidra-12.1.2"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testARecipeNameCannotEscapeItsDirectory
  // @upstream-differs refused where it is read: writing an analysis is the server's
  it("refuses a recipe name that would leave its folder", async () => {
    const store = await memoryStore();
    await expect(store.analysis(module().sha256, "../../outside")).rejects.toThrow(
      CodeAnalysisError
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testTwoRecipesAreTwoAnalysesOfTheSameModule
  it("reads two recipes as two analyses of the same module", async () => {
    const store = await memoryStore();
    const identity = module();
    await writeAnalysis(store, identity, recipe(), artifact(1));
    await writeAnalysis(store, identity, recipe("code-v2-ghidra-12.2"), artifact(2));
    expect(await store.recipes(identity.sha256)).toEqual([
      "code-v2-ghidra-12.1.2",
      "code-v2-ghidra-12.2",
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testGCAgainstAnEmptyReferenceSetKeepsAnalyses
  it("keeps every analysis through a collection", async () => {
    const store = await memoryStore();
    const manifest = await writeAnalysis(store, module(), recipe(), artifact());
    const report = await store.collectGarbage(false);
    expect(report.analyses).toBe(0);
    expect(await store.newestAnalysis(manifest.module.sha256)).toBeDefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testAnObjectNoManifestNamesIsCollected
  it("collects an object no manifest names", async () => {
    const store = await memoryStore();
    const digest = await store.putObject(bytes("orphan"));
    const report = await store.collectGarbage(false);
    expect(report.objects).toBe(1);
    expect(await store.hasObject(digest)).toBe(false);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testGCKeepsTheReviewDocumentAReadingNames
  // @upstream-differs without `verify`, which is the server's
  it("keeps the review document a reading names through a collection", async () => {
    const store = await memoryStore();
    const document = await store.putObject(bytes('{"schema":1}'));
    await writeAnalysis(store, module(), recipe(), artifact(), {
      reading: { project: "p", rev: 1, review: document },
    });
    expect((await store.collectGarbage(false)).objects).toBe(0);
    expect(await store.hasObject(document)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testTheHistoryKeepsEveryRevisionAndGCKeepsTheirDocuments
  // @upstream-differs the history and the analyses are written as the server's publish leaves
  // them, without `verify`
  it("reads every revision of a history, and a collection keeps their documents", async () => {
    const store = await memoryStore();
    const revisions = [];
    const readings: AnalysisReading[] = [];
    for (const [rev, text, functions] of [
      [1, '{"rev":1}', 1],
      [2, '{"rev":2}', 2],
    ] as const) {
      const review = await store.putObject(bytes(text));
      const read: AnalysisReading = { project: "p", rev, review };
      revisions.push({ project: "p", rev, review, recordedAt: Timestamps.now(), by: "agent" });
      await writeHistory(store, module().sha256, revisions);
      await writeAnalysis(store, module(), recipe(), artifact(functions), { reading: read });
      readings.push(read);
    }
    const history = await store.reviewHistory(module().sha256);
    expect(history?.revisions.map((revision) => revision.rev)).toEqual([1, 2]);
    expect(history?.revisions.map((revision) => revision.by)).toEqual(["agent", "agent"]);
    expect((await store.collectGarbage(false)).objects).toBe(1);
    const [first, second] = readings;
    if (first?.review === undefined || second?.review === undefined) throw new Error("no review");
    expect(await store.hasObject(first.review)).toBe(true);
    expect(await store.hasObject(second.review)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testARevisionOfTheSameArtifactIsTheNewestOverAnotherRecipe
  // @upstream-differs the times are written into the manifests, where upstream sleeps between
  // publishes
  it("reads a later revision of the same artifact as the newest over another recipe", async () => {
    const store = await memoryStore();
    const first = recipe("code-v2-ghidra-12.1.2");
    const second = recipe("code-v2-ghidra-12.2");
    await writeAnalysis(store, module(), first, artifact(), {
      reading: reading(1),
      analyzedAt: "2026-12-17T10:00:00+00:00",
    });
    await writeAnalysis(store, module(), second, artifact(), {
      reading: reading(2),
      analyzedAt: "2026-12-17T10:00:01+00:00",
    });
    expect((await store.newestAnalysis(module().sha256))?.recipe.id).toBe(second.id);
    await writeAnalysis(store, module(), first, artifact(), {
      reading: reading(3),
      analyzedAt: "2026-12-17T10:00:02+00:00",
    });
    const newest = await store.newestAnalysis(module().sha256);
    expect(newest?.recipe.id).toBe(first.id);
    expect(newest?.reading).toEqual(reading(3));
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testTheTimestampMatchesThePythonStoresShape
  it("writes a time in the Python store's shape", () => {
    expect(Timestamps.now().endsWith("+00:00")).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testAStoreMustFetchOnlyWhatAMirrorLacks
  it("has to fetch only what a mirror lacks", async () => {
    const store = await memoryStore();
    const held = await store.putObject(bytes("held"));
    const absent = digestOf("absent");
    expect(await store.mustFetch(absent)).toBe(false);
    store.objectSource = async () => new Uint8Array();
    expect(await store.mustFetch(absent)).toBe(true);
    expect(await store.mustFetch(held)).toBe(false);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreTests.swift#ContentStoreTests.testAMirrorMustFetchOnlyThePartsOfWhatIsRead
  it("has a mirror fetch only the parts of what is read", async () => {
    const fn = (entry: number) => {
      const name = `F${entry}`;
      const address = `0x${entry.toString(16)}`;
      return {
        entry: address,
        name,
        signature: `void ${name}(void)`,
        size: 1,
        c: `void ${name}(void) { /* ${name.repeat(40)} */ }`,
        instructions: [{ address, bytes: "C3", mnemonic: "RET", text: "RET" }],
      };
    };
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/folder/server", files);
    const data = sortedJSON({
      script_version: 9,
      program: { image_base: "0x0" },
      functions: [fn(0x1000), fn(0x2000)],
    });
    const digest = await server.putObject(data);
    const parts = await server.parts(digest);
    const root = await server.objectRoot(digest);
    expect(root === undefined ? undefined : PartedObject.functions(root)?.length).toBe(2);

    const mirror = await memoryStore("/folder/mirror", files);
    mirror.partSource = {
      root: (name) => server.objectRoot(name),
      files: async (names) =>
        new Map(
          await Promise.all(
            names.map(async (name) => [name.hex, await server.gzippedObject(name)] as const)
          )
        ),
    };
    const first = CodeAddress.fromHex("0x1000");
    const other = CodeAddress.fromHex("0x2000");
    if (first === undefined || other === undefined) throw new Error("no address");
    expect(await mirror.mustFetch(digest, first)).toBe(true);
    await mirror.fetch(digest, first);
    expect(await mirror.mustFetch(digest, first)).toBe(false);
    expect(await mirror.mustFetch(digest, other)).toBe(true);
    expect(await mirror.mustFetch(digest)).toBe(true);
    let held = 0;
    for (const part of parts) if (await mirror.hasObject(part)) held += 1;
    expect(held).toBeLessThan(parts.length);
    await mirror.fetch(digest);
    expect(await mirror.mustFetch(digest)).toBe(false);
  });
});

describe("ContentStore as a mirror", () => {
  // @web-only a mirror's copy of a served module, which upstream tests only through a server
  it("copies a served module exactly, and only what changed", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    const mirror = await memoryStore("/mirror", files);
    const identity = module();
    await writeAnalysis(server, identity, recipe(), artifact(1));
    await writeAnalysis(server, identity, recipe("code-v2-ghidra-12.2"), artifact(2));
    const review = await server.putObject(bytes("review"));
    await writeHistory(server, identity.sha256, [
      { rev: 1, review, recordedAt: "2026-12-17T10:00:00+00:00" },
    ]);
    await mirror.mirror(await server.served(identity.sha256));
    expect(await mirror.recipes(identity.sha256)).toEqual(await server.recipes(identity.sha256));
    expect(await mirror.served(identity.sha256)).toEqual(await server.served(identity.sha256));
    expect((await mirror.modules()).map((digest) => digest.hex)).toEqual([identity.sha256.hex]);

    // The same module again writes nothing.
    let writes = 0;
    const write = files.write.bind(files);
    files.write = async (path, data) => {
      writes += 1;
      return write(path, data);
    };
    await mirror.mirror(await server.served(identity.sha256));
    expect(writes).toBe(0);
    files.write = write;

    // A recipe the server dropped goes, and with no history the history goes too.
    const kept = await server.analysis(identity.sha256, "code-v2-ghidra-12.2");
    if (kept === undefined) throw new Error("no analysis");
    await mirror.mirror({ module: identity.sha256, manifests: [kept], history: undefined });
    expect(await mirror.recipes(identity.sha256)).toEqual(["code-v2-ghidra-12.2"]);
    expect(await mirror.reviewHistory(identity.sha256)).toBeUndefined();

    // A module the server no longer has leaves nothing behind.
    await mirror.mirror({ module: identity.sha256, manifests: [], history: undefined });
    expect(await mirror.modules()).toEqual([]);
  });

  // @web-only a manifest of another module is refused, as upstream's `mirror` refuses it
  it("refuses a manifest of another module", async () => {
    const store = await memoryStore();
    const manifest = await writeAnalysis(store, module("one"), recipe(), artifact());
    await expect(
      store.mirror({ module: module("two").sha256, manifests: [manifest], history: undefined })
    ).rejects.toThrow(CodeAnalysisError);
  });

  // @web-only an object a mirror lacks is fetched, checked against its name and kept
  it("fetches an object it lacks, refuses one that is not what was asked, and keeps it", async () => {
    const store = await memoryStore();
    const text = bytes("# A description\n");
    const name = SHA256Digest.of(text);
    let asked = 0;
    store.objectSource = async () => {
      asked += 1;
      return text;
    };
    expect(await store.canRead(name)).toBe(true);
    expect(await store.object(name)).toEqual(text);
    expect(await store.object(name)).toEqual(text);
    expect(asked).toBe(1);
    store.objectSource = async () => bytes("something else");
    await expect(store.object(digestOf("wanted"))).rejects.toThrow("does not match its hash");
  });

  // @web-only a store opened at a root a source was registered for reads through it
  it("opens a registered root as a mirror", async () => {
    const source = async () => new Uint8Array();
    ContentStore.registerObjectSource(source, "/registered");
    try {
      const store = await memoryStore("/registered");
      expect(store.objectSource).toBe(source);
    } finally {
      ContentStore.registerObjectSource(undefined, "/registered");
    }
    expect((await memoryStore("/registered")).objectSource).toBeUndefined();
  });

  // @web-only the entries a revision changed, as `changedEntries` reads them
  it("reads the entries a revision changed", () => {
    const review = digestOf("review");
    expect(changedEntries({ rev: 1, review, recordedAt: "t" })).toBeUndefined();
    expect(
      changedEntries({ rev: 2, review, recordedAt: "t", changedFunctions: ["0x20", "nope"] })
    ).toEqual(new Set([0x20n]));
  });
});
