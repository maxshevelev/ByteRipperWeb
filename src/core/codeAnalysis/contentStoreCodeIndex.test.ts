import { describe, expect, it } from "vitest";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import { type AnalysisRecipe, type ModuleIdentity, SHA256Digest } from "@/core/codeAnalysis/models";
import { joinPath, MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import {
  digestOf,
  memoryStore,
  sortedJSON,
  writeAnalysis,
  writeCodeIndex,
} from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/** A revision's code index as a mirror reads it: kept beside the artifact, fetched when lacking. */

const module = digestOf("module");
const address = (value: number) => CodeAddress.fromHex(`0x${value.toString(16)}`) as CodeAddress;

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.recorded
// @upstream-differs the analysis is written as the server leaves it
let recipes = 0;
async function recorded(store: ContentStore, data: Uint8Array): Promise<SHA256Digest> {
  recipes += 1;
  const identity: ModuleIdentity = {
    sha256: module,
    size: 6,
    name: "M",
    kind: "PE32",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
  const recipe: AnalysisRecipe = {
    id: `r${recipes}`,
    exporter: 13,
    ghidra: "12.2",
    script: "ExportCode.java",
  };
  return (await writeAnalysis(store, identity, recipe, data)).artifact.sha256;
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.artifact
function artifact(changed = false): Uint8Array {
  const spans = (c: string, marks: [string, string, string][]) =>
    marks.map(([word, kind, target]) => [c.indexOf(word), word.length, kind, target]);
  const fan = "void Fan(void)\n{\n  gFan = 1;\n}";
  const idle = changed
    ? "void Idle(void)\n{\n  gFan = 0;\n}"
    : "void Idle(void)\n{\n  if (gFan != 0) return;\n}";
  return sortedJSON({
    script_version: 13,
    ghidra: "12.2",
    blocks: [
      { name: "ram", start: "0x80000", end: "0x80FFF", executable: false, initialized: false },
    ],
    symbols: [{ address: "0x80000", name: "gFan", type: "UINT8", source: "USER_DEFINED" }],
    functions: [
      {
        entry: "0x100",
        name: "Fan",
        c: fan,
        c_spans: spans(fan, [
          ["Fan", "function", "0x100"],
          ["gFan", "global", "0x80000"],
        ]),
      },
      {
        entry: "0x200",
        name: "Idle",
        c: idle,
        c_spans: spans(idle, [
          ["Idle", "function", "0x200"],
          ["gFan", "global", "0x80000"],
        ]),
      },
    ],
  });
}

/** A mirror of `server` in the same file system, taking objects and indexes from it. */
async function mirrorOf(server: ContentStore, files: MemoryStoreFiles): Promise<ContentStore> {
  const mirror = await memoryStore("/mirror", files);
  mirror.partSource = {
    root: async (name) => (await server.objectRoot(name)) ?? undefined,
    files: async (names) =>
      new Map(
        await Promise.all(
          names.map(async (name) => [name.hex, await server.gzippedObject(name)] as const)
        )
      ),
    index: async (artifact) => files.read(`/server/indexes/v4/artifacts/${artifact.hex}.json`),
  };
  return mirror;
}

describe("ContentStore+CodeIndex", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testTheIndexHoldsTheNodesAndEveryFunctionsUsages
  // @upstream-differs read through a mirror of a server that made the index, where upstream's
  // store makes it: making one is the server's
  it("reads the nodes and every function's usages, and keeps the record", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    const digest = await recorded(server, artifact());
    await writeCodeIndex(server, digest, module);
    const mirror = await mirrorOf(server, files);
    const record = await mirror.codeIndex(digest, module);
    expect(record.functions.map((fn) => fn.entry.value)).toEqual([0x100n, 0x200n]);
    // The store has no bytes of the module.
    expect(record.module).toBeUndefined();

    const { nodes, usages } = await mirror.codeIndexContents(record);
    expect(nodes.nodes.map((node) => node.name)).toEqual(["Variables"]);
    const gFan = usages.usages({ kind: "global", address: address(0x80000) });
    expect(gFan.map((usage) => usage.kind)).toEqual(["definition", "write", "read"]);
    expect(gFan.map((usage) => usage.place)).toEqual([
      { kind: "node", index: 0 },
      { kind: "function", entry: address(0x100) },
      { kind: "function", entry: address(0x200) },
    ]);
    expect(gFan[1]?.lineText).toBe("  gFan = 1;");
    expect(gFan[0]?.lineText).toBe("UINT8 gFan; /* at 0x80000 */");

    // Kept: out of the server's reach, the mirror answers what it kept.
    expect(await mirror.storedCodeIndex(digest)).toEqual(record);
    mirror.partSource = {
      root: async () => undefined,
      files: async () => new Map(),
      index: async () => {
        throw new Error("offline");
      },
    };
    expect(await mirror.codeIndex(digest, module)).toEqual(record);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testAMirrorSaysTheServersIndexIsOfAnotherVersion
  // @upstream-differs the server's record is written by hand
  it("says the server's index is of another version", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    const digest = await recorded(server, artifact());
    const made = await writeCodeIndex(server, digest, module);
    const served = encodeUtf8(
      swiftJSONString(
        CodeIndexRecord.encode({
          ...made,
          version: CodeIndexRecord.currentVersion - 1,
          nodesText: undefined,
        })
      )
    );
    const mirror = await memoryStore("/mirror", files);
    mirror.partSource = {
      root: async () => undefined,
      files: async () => new Map(),
      index: async () => served,
    };
    await expect(mirror.codeIndex(digest, module)).rejects.toSatisfy(
      (error) =>
        error instanceof CodeAnalysisError &&
        error.reason.kind === "indexVersion" &&
        error.reason.found === CodeIndexRecord.currentVersion - 1 &&
        error.reason.expected === CodeIndexRecord.currentVersion
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testNodesOfAnEarlierTextAreMadeAgainAndStillReadByAMirror
  // @upstream-differs the mirror's half alone: making the nodes again is the server's
  it("reads an index whose nodes an earlier build wrote as it is", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    const digest = await recorded(server, artifact());
    const made = await writeCodeIndex(server, digest, module);
    const earlier = { ...made, nodesText: undefined };
    const data = encodeUtf8(swiftJSONString(CodeIndexRecord.encode(earlier)));
    expect(decodeUtf8(data)).not.toContain("nodesText");
    const mirror = await memoryStore("/mirror", files);
    mirror.partSource = {
      root: async () => undefined,
      files: async () => new Map(),
      index: async () => data,
    };
    expect(await mirror.codeIndex(digest, module)).toEqual(earlier);
  });

  // Nodes an index kept before `ungrouped` was written (nodes text 7) are still read: what no
  // group holds is then not known (undefined), never an empty list — ghidra-ec rule 9 decides
  // from the artifact, not from here. The store makes such an index again with the list.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testNodesKeptWithoutUngroupedAreReadAsNotKnownAndMadeAgain
  // @upstream-differs read through a mirror, and made again by the server's stand-in: making the
  // index is the server's
  it("reads nodes kept without ungrouped as not known, and takes them made again", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    const digest = await recorded(server, artifact());
    const made = await writeCodeIndex(server, digest, module);
    const mirror = await mirrorOf(server, files);
    const current = await mirror.codeIndexNodes(await mirror.codeIndex(digest, module));
    expect(current.nodes.ungrouped).toBeDefined();

    // The nodes object as -187 wrote it: no `ungrouped`.
    const object = JSON.parse(decodeUtf8(await server.object(made.nodes)));
    delete object.nodes.ungrouped;
    const old = await server.putObject(sortedJSON(object));
    const earlier = { ...made, nodes: old, nodesText: 7 };
    const path = joinPath(server.indexesURL, "artifacts", `${digest.hex}.json`);
    await server.atomicWrite(sortedJSON(CodeIndexRecord.encode(earlier)), path);
    const kept = await mirror.codeIndex(digest, module);
    expect(kept).toEqual(earlier);
    expect((await mirror.codeIndexNodes(kept)).nodes.ungrouped, "not known, not empty").toBe(
      undefined
    );

    await writeCodeIndex(server, digest, module);
    const again = await mirror.codeIndex(digest, module);
    expect(again.nodesText).toBe(CodeIndexRecord.currentNodesText);
    expect((await mirror.codeIndexNodes(again)).nodes.ungrouped, "made again with it").toEqual(
      current.nodes.ungrouped
    );
  });

  // An index object that is no JSON of its kind is said to be so, with the reason, and not called
  // a hash mismatch.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testAnIndexObjectThatDoesNotDecodeSaysWhy
  // @upstream-differs the server's record is written by its stand-in
  it("says why an index object does not decode", async () => {
    const server = await memoryStore("/server");
    const digest = await recorded(server, artifact());
    const made = await writeCodeIndex(server, digest, module);
    const junk = await server.putObject(encodeUtf8('{"nodes":{}}'));
    const broken = { ...made, nodes: junk };
    await expect(server.codeIndexNodes(broken)).rejects.toSatisfy((error) => {
      const text = String(error);
      return (
        error instanceof CodeAnalysisError &&
        !text.includes("does not match its hash") &&
        text.includes(junk.hex) &&
        text.includes("cannot be read")
      );
    });
  });

  // @web-only a store with no source answers the record it kept, and makes none
  it("answers what it kept with no source, and refuses an artifact it has no index of", async () => {
    const store = await memoryStore();
    const digest = await recorded(store, artifact());
    await expect(store.codeIndex(digest, module)).rejects.toThrow(CodeAnalysisError);
    const made = await writeCodeIndex(store, digest, module);
    expect(await store.codeIndex(digest, module)).toEqual(made);
    expect(await store.artifactIsOf(digest, module)).toBe(true);
    expect(await store.artifactIsOf(digest, digestOf("other"))).toBe(false);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testACollectionKeepsAKeptArtifactsIndexAndModuleAndDropsTheRest
  // @upstream-differs the server leaves the store as it was: one analysis dropped by the
  // mirror's server, where upstream's collection drops one no reference names
  it("keeps a kept artifact's index and module through a collection and drops the rest", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const bytes = encodeUtf8("module");
    const moduleDigest = await store.putObject(bytes);
    expect(moduleDigest.equals(module)).toBe(true);
    const kept = artifact();
    const keptDigest = await recorded(store, kept);
    const keptRecord = await writeCodeIndex(store, keptDigest, module);
    const orphanDigest = await recorded(store, artifact(true));
    const orphan = await writeCodeIndex(store, orphanDigest, module);
    // The server dropped the orphan's analysis; the mirror's copy follows it.
    const served = await store.served(module);
    await store.mirror({
      ...served,
      manifests: served.manifests.filter((manifest) => manifest.artifact.sha256.equals(keptDigest)),
    });
    await store.collectGarbage(false);
    expect(await store.hasModuleBytes(module)).toBe(true);
    for (const each of CodeIndexRecord.objects(keptRecord)) {
      expect(await store.hasObject(each)).toBe(true);
    }
    expect(await store.storedCodeIndex(keptDigest)).toEqual(keptRecord);
    expect(await store.storedCodeIndex(orphan.artifact)).toBeUndefined();
    const changed = orphan.functions[1]?.usages;
    if (changed === undefined) throw new Error("no function");
    expect(await store.hasObject(changed)).toBe(false);
    // The same nodes are one object, and it stays.
    expect(orphan.nodes.equals(keptRecord.nodes)).toBe(true);
    expect(SHA256Digest.of(kept).equals(keptDigest)).toBe(true);
    // A function's usages the collection took leave no name behind.
    expect((await files.list(`${store.indexesURL}/functions`)).length).toBe(2);
  });
});
