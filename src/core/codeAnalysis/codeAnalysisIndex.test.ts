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
} from "@/core/codeAnalysis/models";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { memoryStore, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The index a panel asks "is there an analysis for this module?" of: usable manifests only, and
 * the module sizes that make a body worth hashing.
 *
 * @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests
 */

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.module
function module(label: string): ModuleIdentity {
  const bytes = encodeUtf8(label);
  return {
    sha256: SHA256Digest.of(bytes),
    size: bytes.length,
    name: label,
    kind: "TE",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.recipe
function recipe(id = "code-v2-ghidra-12.1.2"): AnalysisRecipe {
  return { id, exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" };
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.put
// @upstream-differs the server's files written as it writes them: the app never writes a store
const put = (label: string, store: ContentStore): Promise<AnalysisManifest> =>
  writeAnalysis(store, module(label), recipe(), encodeUtf8('{"script_version":2}'));

const ARTIFACT = {
  sha256: SHA256Digest.of(encodeUtf8("a")),
  size: 1,
  mediaType: "application/json",
};

function manifest(
  id: string,
  time: string,
  options: { readonly artifact?: string; readonly project?: string; readonly rev?: number } = {}
): AnalysisManifest {
  return {
    schema: CodeAnalysisSchema.current,
    module: module("one"),
    recipe: recipe(id),
    artifact:
      options.artifact === undefined
        ? ARTIFACT
        : { ...ARTIFACT, sha256: SHA256Digest.of(encodeUtf8(options.artifact)) },
    source: {},
    analyzedAt: time,
    stats: AnalysisStats.make(),
    reading:
      options.project === undefined
        ? undefined
        : { project: options.project, rev: options.rev ?? 0 },
  };
}

describe("loading the index", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAnEmptyStoreHasNoAnalyses
  // @upstream-differs no store is undefined: the shell's main process opens the mirror, or has none
  it("has no analyses for a store that is not there", async () => {
    const index = await CodeAnalysisIndex.load(undefined);
    expect(index.isEmpty).toBe(true);
    expect(index.analyzedSizes.size).toBe(0);
    expect(index.manifests).toEqual([]);
    expect((await CodeAnalysisIndex.load(await memoryStore())).isEmpty).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testTheIndexKeepsTheUsableModulesAndSizes
  it("keeps the usable modules and their sizes", async () => {
    const store = await memoryStore();
    const first = await put("one", store);
    const second = await put("two", store);

    const index = await CodeAnalysisIndex.load(store);
    expect(index.manifests.length).toBe(2);
    expect(index.analyzedSizes).toEqual(new Set([first.module.size, second.module.size]));
    expect(index.hasUsableAnalysis(first.module.sha256)).toBe(true);
    expect(index.hasUsableAnalysis(second.module.sha256)).toBe(true);
    expect(index.manifestsFor(first.module.sha256).length).toBe(1);
    expect(index.newest(first.module.sha256)?.module.sha256.equals(first.module.sha256)).toBe(true);
    // As it crosses from a worker: the digest's hex.
    expect(index.hasUsableAnalysis(first.module.sha256.hex)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAMissingObjectDoesNotCount
  it("does not count an analysis whose object is missing", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const written = await put("one", store);
    await files.remove(store.objectURL(written.artifact.sha256));

    const index = await CodeAnalysisIndex.load(store);
    expect(index.isEmpty).toBe(true);
    expect(index.hasUsableAnalysis(written.module.sha256)).toBe(false);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testADirectoryNamedLikeAnObjectDoesNotCount
  it("does not count a folder named like an object", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const written = await put("one", store);
    const object = store.objectURL(written.artifact.sha256);
    await files.remove(object);
    await files.makeDirectory(object);

    expect((await CodeAnalysisIndex.load(store)).isEmpty).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAnUnreadableManifestIsSkipped
  it("skips a manifest it cannot read", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const written = await put("one", store);
    const key = store.key(written);
    if (key === undefined) throw new Error("no key");
    await files.write(store.manifestURL(key), encodeUtf8("not a manifest"));

    expect((await CodeAnalysisIndex.load(store)).isEmpty).toBe(true);
    expect((await CodeAnalysisIndex.load(store, written.module.sha256)).isEmpty).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testOneModulesIndexIsWhatTheWholeIndexHoldsForIt
  it("holds for one module what the whole index holds for it", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const written = (label: string, id: string, analyzedAt: string) =>
      writeAnalysis(
        store,
        module(label),
        recipe(id),
        encodeUtf8(`{"script_version":2,"of":"${label} ${id}"}`),
        { analyzedAt }
      );
    const first = await written("one", "code-v2-ghidra-12.1.2", "2026-01-02T00:00:00Z");
    await written("one", "code-v1-ghidra-12.1.2", "2026-01-01T00:00:00Z");
    const second = await written("two", "code-v2-ghidra-12.1.2", "2026-01-02T00:00:00Z");
    const unread = await written("three", "code-v2-ghidra-12.1.2", "2026-01-02T00:00:00Z");
    await files.remove(store.objectURL(unread.artifact.sha256));
    const whole = await CodeAnalysisIndex.load(store);
    for (const { sha256 } of [first.module, second.module, unread.module]) {
      const part = await CodeAnalysisIndex.load(store, sha256);
      const ids = (index: CodeAnalysisIndex) =>
        index
          .manifestsFor(sha256)
          .map((each) => each.recipe.id)
          .sort();
      expect(ids(part)).toEqual(ids(whole));
      expect(part.newest(sha256)).toEqual(whole.newest(sha256));
      expect(part.manifests.every((each) => each.module.sha256.equals(sha256))).toBe(true);
    }
    expect((await CodeAnalysisIndex.load(store, first.module.sha256)).manifests.length).toBe(2);
    expect((await CodeAnalysisIndex.load(store, unread.module.sha256)).isEmpty).toBe(true);
    expect((await CodeAnalysisIndex.load(undefined, first.module.sha256)).isEmpty).toBe(true);

    // Another module's manifest strayed into the second's folder is not the second's.
    const key = store.key(first);
    if (key === undefined) throw new Error("no key");
    await files.write(
      store
        .manifestURL(key)
        .replace(first.module.sha256.hex, second.module.sha256.hex)
        .replace("v2", "v9"),
      (await files.read(store.manifestURL(key))) ?? new Uint8Array()
    );
    const strayed = await CodeAnalysisIndex.load(store, second.module.sha256);
    expect(strayed.manifests.map((each) => each.recipe.id)).toEqual(["code-v2-ghidra-12.1.2"]);
    // One that cannot be read leaves the others.
    await files.write(store.manifestURL(key).replace("v2", "v0"), encodeUtf8("not a manifest"));
    const damaged = await CodeAnalysisIndex.load(store, first.module.sha256);
    expect(damaged.manifests.length).toBe(2);
  });
});

describe("recipes", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testTheNewestRecipeIsChosenByTime
  it("chooses the newest recipe by its time", () => {
    const older = manifest("code-v2-ghidra-12.1.2", "2026-10-24T10:00:00+00:00");
    const newer = manifest("code-v3-ghidra-12.2", "2026-10-25T10:00:00+00:00");
    const index = new CodeAnalysisIndex([older, newer]);
    expect(index.newest(module("one").sha256)?.recipe.id).toBe("code-v3-ghidra-12.2");
  });
});

describe("readings", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.reading
  const reading = (id: string, project: string | undefined, rev: number) =>
    manifest(id, "2026-10-31T10:00:00+00:00", {
      artifact: id,
      ...(project === undefined ? {} : { project, rev }),
    });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAReadingPublishedUnderANewerRecipeIsFollowed
  it("follows a reading published under a newer recipe", () => {
    const old = reading("code-v6-ghidra-12.1.2", "p", 30);
    const next = reading("code-v7-ghidra-12.1.2", "p", 32);
    const index = new CodeAnalysisIndex([old, next]);
    expect(index.latestReading(old)).toBe(next);
    expect(index.latestReading(next)).toBe(next);
  });

  // A fresh project replaces the one a saved session read: its old review has no reader any more.
  // A mechanical analysis is no reading to follow or leave.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAFreshProjectsReadingIsFollowedAndAMechanicalOneIsNot
  it("follows a fresh project's reading, and not a mechanical one", () => {
    const shown = reading("code-v6-ghidra-12.1.2", "p", 30);
    const other = reading("code-v7-ghidra-12.1.2", "q", 40);
    const mechanical = reading("code-v2-ghidra-12.1.2", undefined, 0);
    const index = new CodeAnalysisIndex([shown, other, mechanical]);
    expect(index.latestReading(shown)).toBe(other);
    expect(index.latestReading(mechanical)).toBe(mechanical);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeAnalysisIndexTests.swift#CodeAnalysisIndexTests.testAnEarlierRevisionUnderAnotherRecipeIsNotFollowed
  it("does not follow an earlier revision under another recipe", () => {
    const shown = reading("code-v7-ghidra-12.1.2", "p", 32);
    const older = reading("code-v6-ghidra-12.1.2", "p", 30);
    expect(new CodeAnalysisIndex([shown, older]).latestReading(shown)).toBe(shown);
  });
});

describe("comparing two indexes", () => {
  it("tells a store that changed from one read again unchanged", async () => {
    const store = await memoryStore();
    await put("one", store);
    const first = await CodeAnalysisIndex.load(store);
    expect((await CodeAnalysisIndex.load(store)).sameAs(first)).toBe(true);
    await put("two", store);
    expect((await CodeAnalysisIndex.load(store)).sameAs(first)).toBe(false);
    expect(CodeAnalysisIndex.empty.sameAs(new CodeAnalysisIndex([]))).toBe(true);
  });
});
