import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { decodingOneFunction } from "@/core/codeAnalysis/codeArtifactOneFunction";
import { ContentStore, StoreGate } from "@/core/codeAnalysis/contentStore";
import { ECRegisterFile } from "@/core/codeAnalysis/ecRegisterRegistry";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { CallSignal } from "@/core/codeAnalysis/ghidraBackend";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import type { AnalysisRecipe, ModuleIdentity } from "@/core/codeAnalysis/models";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { RemoteStore, RemoteStoreFailure } from "@/core/codeAnalysis/remoteStore";
import { MemoryStoreFiles, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror, TAGS_FILE } from "@/core/codeAnalysis/storeMirror";
import {
  answer,
  StandInServer,
  servedJSON,
  sortedJSON,
  writeAnalysis,
  writeCodeIndex,
  writeHistory,
} from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The mirror of a served store, kept by following a stand-in server.
 *
 * @web-only upstream tests the mirror through the app's `CodeAnalysisLocation` against a real
 * `CASService`; here it is tested by itself, on a stand-in transport and a store in memory
 */

function artifact(functions = 1, tag = ""): Uint8Array {
  return sortedJSON({
    script_version: 2,
    ghidra: "12.1.2",
    functions: Array.from({ length: functions }, (_, index) => ({
      entry: `0x${index.toString(16).toUpperCase()}`,
      name: `FUN_${index}${tag}`,
      instructions: [{ address: `0x${index.toString(16).toUpperCase()}`, text: "RET" }],
      c: `void FUN_${index}${tag}(void) { return; }`,
    })),
    strings: [],
    post_codes: [],
    status_code_calls: [],
  });
}

function module(label: string): ModuleIdentity {
  const data = encodeUtf8(label);
  return {
    sha256: SHA256Digest.of(data),
    size: data.length,
    name: label,
    kind: "TE",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
}

const recipe: AnalysisRecipe = {
  id: "code-v2-ghidra-12.1.2",
  exporter: 2,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};

async function setUp(files = new MemoryStoreFiles()): Promise<{
  server: StandInServer;
  files: MemoryStoreFiles;
  mirror: StoreMirror;
}> {
  const server = await StandInServer.make();
  server.token = "secret";
  const remote = new RemoteStore("http://stub.invalid", "secret", server.transport);
  return { server, files, mirror: new StoreMirror(remote, files, "/mirrors") };
}

const hexes = (digests: readonly SHA256Digest[]): string[] => digests.map((each) => each.hex);

/** A run of the build `writer` on the mirrors in `files`. */
const mirrorOf = (server: StandInServer, files: StoreFiles, writer: string | undefined) =>
  new StoreMirror(
    new RemoteStore("https://analysis.example", "secret", server.transport),
    files,
    "/mirrors",
    writer
  );

describe("StoreMirror", () => {
  // @web-only connect copies every module, and an object is fetched the first time it is read
  it("copies every module on connecting and fetches an object when first read", async () => {
    const { server, files, mirror } = await setUp();
    const first = await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    await writeHistory(server.store, module("first").sha256, []);
    const store = await mirror.connect();
    expect(store.root).toBe("/mirrors/store-one");
    expect(mirror.servedStoreID).toBe("store-one");
    expect(await store.analysis(module("first").sha256, recipe.id)).toEqual(first);
    expect(await store.reviewHistory(module("first").sha256)).toEqual({
      schema: 1,
      module: module("first").sha256,
      revisions: [],
    });
    expect(await store.hasObject(first.artifact.sha256)).toBe(false);

    // Any store opened at the root later reads through the server too.
    const reader = await ContentStore.open(files, "/mirrors/store-one", { create: false });
    const code = await reader.artifact(first);
    expect(code.functions).toHaveLength(1);
    expect(await store.hasObject(first.artifact.sha256)).toBe(true);
    const asked = server.requests.length;
    await reader.artifact(first);
    expect(server.requests.length).toBe(asked);
  });

  // @web-only a cut artifact comes as its root, then the parts it lacks, gunzipped from objects/parts
  it("takes a cut artifact's root and then its parts", async () => {
    const { server, mirror } = await setUp();
    const manifest = await writeAnalysis(server.store, module("cut"), recipe, artifact(3));
    expect(await server.store.objectRoot(manifest.artifact.sha256)).toBeDefined();
    const store = await mirror.connect();
    const code = await store.artifact(manifest);
    expect(code.functions.map((fn) => fn.name)).toEqual(["FUN_0", "FUN_1", "FUN_2"]);
    const paths = server.requests.map((request) => request.url.replace(/^.*\/cas\/v1\//u, ""));
    expect(paths).toContain(`objects/${manifest.artifact.sha256.hex}/root`);
    expect(paths).toContain("objects/parts");
  });

  // @web-only follow copies the modules the feed names, and nothing else
  it("copies only the modules that changed", async () => {
    const { server, mirror } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    await writeAnalysis(server.store, module("second"), recipe, artifact(1, "b"));
    server.seq = 4;
    const store = await mirror.connect();

    // Both change on the server; the feed names only the second.
    const first = await writeAnalysis(server.store, module("first"), recipe, artifact(2));
    const second = await writeAnalysis(server.store, module("second"), recipe, artifact(2, "b"));
    server.changes = {
      store: "store-one",
      epoch: "epoch-one",
      seq: 5,
      modules: [module("second").sha256.hex],
      resync: false,
      guids: true,
    };
    server.guids = GuidRegistry.encode(GuidRegistry.make());
    expect(hexes(await mirror.follow(25))).toEqual([module("second").sha256.hex]);
    expect(await store.analysis(module("second").sha256, recipe.id)).toEqual(second);
    expect(await store.analysis(module("first").sha256, recipe.id)).not.toEqual(first);
    expect(server.requests.at(-1)?.url).toMatch(/\/guids$/u);
    const changes = server.requests.find((request) => request.url.includes("/changes?"));
    expect(changes?.url).toBe("http://stub.invalid/cas/v1/changes?epoch=epoch-one&since=4&wait=25");

    // The next wait asks from where this one ended.
    expect(await mirror.follow(25)).toEqual([]);
    expect(server.requests.at(-1)?.url).toContain("since=5");
  });

  // @web-only another epoch, or a resync, copies everything again — a module gone is emptied
  it("copies everything again when the epoch changes", async () => {
    const { server, mirror } = await setUp();
    await writeAnalysis(server.store, module("kept"), recipe, artifact(1));
    await writeAnalysis(server.store, module("gone"), recipe, artifact(1, "g"));
    server.seq = 9;
    const store = await mirror.connect();
    expect(hexes(await store.modules()).sort()).toEqual(
      [module("kept").sha256.hex, module("gone").sha256.hex].sort()
    );

    // The server restarted: a new epoch, its sequence from zero, and a module removed meanwhile.
    await server.store.files.remove(`/served/analyses/${module("gone").sha256.hex}`);
    const changed = await writeAnalysis(server.store, module("kept"), recipe, artifact(2));
    server.epoch = "epoch-two";
    server.seq = 1;
    server.changes = {
      store: "store-one",
      epoch: "epoch-two",
      seq: 1,
      modules: [],
      resync: false,
    };
    expect(await mirror.follow(25)).toEqual([]);
    expect(hexes(await store.modules())).toEqual([module("kept").sha256.hex]);
    expect(await store.analysis(module("kept").sha256, recipe.id)).toEqual(changed);
    await mirror.follow(25);
    expect(server.requests.at(-1)?.url).toContain("epoch=epoch-two&since=1");

    // A resync in the same epoch copies everything too.
    server.changes = { store: "store-one", epoch: "epoch-two", seq: 7, modules: [], resync: true };
    const before = server.requests.length;
    await mirror.follow(25);
    expect(server.requests.slice(before).some((request) => request.url.endsWith("/analyses"))).toBe(
      true
    );
  });

  // @web-only a server that now serves another store starts over in that store's mirror
  it("starts over in another mirror when the server serves another store", async () => {
    const { server, mirror } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    await mirror.connect();
    server.storeID = "store-two";
    server.changes = { store: "store-two", epoch: "epoch-one", seq: 0, modules: [], resync: false };
    expect(await mirror.follow(25)).toEqual([]);
    expect(mirror.servedStoreID).toBe("store-two");
  });

  // What the Analysis Server tab reads its catalogue again on.
  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.catalogueMayHaveChanged
  it("says when the catalogue may have changed, and only then", async () => {
    const { server, mirror } = await setUp();
    const first = await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const answer = (given: Record<string, unknown>) => {
      server.changes = {
        store: server.storeID,
        epoch: server.epoch,
        seq: 1,
        modules: [],
        resync: false,
        ...given,
      } as typeof server.changes;
    };
    const follow = async () => {
      await mirror.follow(25);
      return mirror.catalogueMayHaveChanged;
    };
    // Never connected: the whole store is copied.
    expect(await follow()).toBe(true);
    expect(await follow()).toBe(false);
    answer({ catalogue: true });
    expect(await follow()).toBe(true);
    // Said once: the next wait, with nothing new, does not say it again.
    expect(await follow()).toBe(false);
    answer({ catalogue: false });
    expect(await follow()).toBe(false);
    answer({ modules: [first.module.sha256.hex] });
    expect(await follow()).toBe(true);
    server.guids = GuidRegistry.encode(GuidRegistry.make());
    answer({ guids: true });
    expect(await follow()).toBe(false);
    answer({ resync: true });
    expect(await follow()).toBe(true);
    server.epoch = "epoch-two";
    answer({});
    expect(await follow()).toBe(true);
    server.storeID = "store-two";
    answer({});
    expect(await follow()).toBe(true);
    // A follow that fails says nothing of before.
    server.override = () => {
      throw new Error("the network is down");
    };
    await expect(mirror.follow(25)).rejects.toThrow();
    expect(mirror.catalogueMayHaveChanged).toBe(false);
  });

  // @web-only what was mirrored reads without the network; what was never fetched says so
  it("reads what was mirrored while the server is out of reach", async () => {
    const { server, files, mirror } = await setUp();
    const read = await writeAnalysis(server.store, module("read"), recipe, artifact(1));
    const unread = await writeAnalysis(server.store, module("unread"), recipe, artifact(1, "u"));
    await (await mirror.connect()).artifact(read);

    server.override = () => {
      throw new Error("the network is down");
    };
    const offline = new StoreMirror(mirror.remote, files, "/mirrors");
    const store = await offline.offline("store-one");
    expect(offline.servedStoreID).toBe("store-one");
    expect((await store.artifact(read)).functions).toHaveLength(1);
    const error = await store.artifact(unread).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RemoteStoreFailure);
    expect((error as RemoteStoreFailure).reason.kind).toBe("unreachable");
    const lost = await offline.follow(25).catch((caught: unknown) => caught);
    expect((lost as RemoteStoreFailure).reason.kind).toBe("unreachable");

    // The network regained, the mirror connects and follows again.
    server.override = undefined;
    expect(await offline.follow(25)).toEqual([]);
    expect((await store.artifact(unread)).functions).toHaveLength(1);
  });

  // @web-only an object the server answers with other bytes is corrupt, and is not kept
  it("refuses a corrupt object and keeps none of it", async () => {
    const { server, mirror } = await setUp();
    const manifest = await writeAnalysis(server.store, module("first"), recipe, encodeUtf8("{}"));
    server.corrupt.add(manifest.artifact.sha256.hex);
    const store = await mirror.connect();
    const error = await store.object(manifest.artifact.sha256).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CodeAnalysisError);
    expect((error as CodeAnalysisError).reason).toEqual({
      kind: "objectCorrupt",
      text: manifest.artifact.sha256.hex,
    });
    expect(await store.hasObject(manifest.artifact.sha256)).toBe(false);
  });

  // @web-only a refusal reaches the caller with the server's words and the rights it names
  it("passes a 403 on with the rights it names", async () => {
    const { server, mirror } = await setUp();
    server.override = () =>
      answer(403, '{"error":"this token has no cas.read right","rights":["cas.read"]}');
    const error = (await mirror.connect().catch((caught: unknown) => caught)) as RemoteStoreFailure;
    expect(error.reason).toEqual({
      kind: "refused",
      status: 403,
      message: "this token has no cas.read right",
      rights: ["cas.read"],
    });
    expect(mirror.servedStoreID).toBeUndefined();
  });

  // @web-only a collection drops what no mirrored manifest names and keeps the mirror fetching
  it("collects the objects nothing names any more", async () => {
    const { server, mirror } = await setUp();
    const old = await writeAnalysis(server.store, module("first"), recipe, encodeUtf8("{}"));
    const store = await mirror.connect();
    await store.object(old.artifact.sha256);
    const fresh = await writeAnalysis(server.store, module("first"), recipe, encodeUtf8("[]"));
    server.changes = {
      store: "store-one",
      epoch: "epoch-one",
      seq: 1,
      modules: [module("first").sha256.hex],
      resync: false,
    };
    await mirror.follow(25);
    await mirror.collectGarbage();
    expect(await store.hasObject(old.artifact.sha256)).toBe(false);
    expect(store.objectSource).toBeDefined();
    expect(await store.object(fresh.artifact.sha256)).toEqual(encodeUtf8("[]"));
  });

  // @web-only a store id is a folder's name, and one that is not a safe name is refused
  it("refuses a store id that is not a safe name", async () => {
    const { mirror } = await setUp();
    expect(() => mirror.register("../elsewhere")).toThrow(CodeAnalysisError);
    expect(StoreMirror.root("store-one", "/mirrors")).toBe("/mirrors/store-one");
  });

  // @web-only nor one Windows will not make a folder of: a device's name, or a trailing dot
  it("refuses a store id Windows will not make a folder of", async () => {
    const { server, mirror } = await setUp();
    for (const id of ["CON", "con", "Nul", "PRN.txt", "aux.store", "COM1", "lpt9", "store."]) {
      expect(() => mirror.register(id), id).toThrow(CodeAnalysisError);
    }
    for (const id of ["console", "COM10", "LPT0", "nul-store", "store-one", "a.CON"]) {
      expect(mirror.register(id)).toBe(`/mirrors/${id}`);
    }
    server.storeID = "NUL";
    const error = await mirror.connect().catch((caught: unknown) => caught);
    expect((error as CodeAnalysisError).reason).toEqual({ kind: "invalidName", text: "NUL" });
    expect(mirror.servedStoreID).toBeUndefined();
  });

  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testTheRegisterRegistryIsServedAndAMirrorFollowsIt
  // @upstream-differs the mirror's half alone: the registry is written as the server's offers
  // leave it, and the feed's answer is the test's; what the server serves of it and how its
  // rescan finds a change are the server's
  it("copies the register registry on connecting and follows it", async () => {
    const { server, mirror } = await setUp();
    const chip = "it8227e";
    const state = (name: string, changedIn: number) => ({
      name,
      status: "firmware" as const,
      by: "agent",
      at: "2026-12-01T00:00:00Z",
      changedIn,
    });
    const register = ECRegisterFile.key("register", 0xf01c00n);
    await server.store.mirrorRegisters(
      ECRegisterFile.make(chip, 1, { [register]: { current: state("SMB_HOSTA_A", 1) } })
    );
    const store = await mirror.connect();
    expect((await store.registerFile(chip)).version).toBe(1);

    const second = ECRegisterFile.make(
      chip,
      2,
      { [register]: { current: state("SMB_HOSTA_A", 1) } },
      { [ECRegisterFile.key("irq", 160n)]: { current: state("SMB_E", 2) } }
    );
    await server.store.mirrorRegisters(second);
    server.changes = {
      store: "store-one",
      epoch: "epoch-one",
      seq: 1,
      modules: [],
      resync: false,
      registers: [chip],
    };
    expect(await mirror.follow(0)).toEqual([]);
    expect(server.requests.at(-1)?.url).toMatch(/\/registers\/it8227e$/u);
    const file = await store.registerFile(chip);
    expect(file.irqs[ECRegisterFile.key("irq", 160n)]?.current.name).toBe("SMB_E");
    expect(file).toEqual(await server.store.registerFile(chip));
  });

  // A registry index that cannot be fetched fails the sync: the links would have no text, and
  // nothing would ask for the registry again. A server from before the registry answers 404.
  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.syncAll
  // @upstream-differs upstream has no case of its own for it (6815206f); here the stand-in
  // answers the registry's route
  it("fails a sync whose registry index cannot be fetched, and passes over a 404", async () => {
    const { server, mirror } = await setUp();
    const library = (status: number) => (request: { readonly url: string }) =>
      /\/cas\/v1\/library$/u.test(request.url)
        ? answer(status, sortedJSON({ error: "the registry" }))
        : undefined;
    server.override = library(500);
    const error = await mirror.connect().catch((caught: unknown) => caught);
    expect(RemoteStoreFailure.isRefused(error, 500)).toBe(true);
    server.override = library(404);
    await expect(mirror.connect()).resolves.toBeDefined();
  });

  /** The server's lists with a tag each, and which of them were read whole. */
  function tagged(server: StandInServer): { tag: Record<string, string>; whole: string[] } {
    const tags = { tag: { analyses: "a1", library: "l1", guids: "g1" }, whole: [] as string[] };
    const body: Record<string, () => Promise<Uint8Array>> = {
      analyses: async () => {
        const modules = [];
        for (const each of await server.store.modules()) {
          modules.push(servedJSON(await server.store.served(each)));
        }
        return sortedJSON({ modules });
      },
      library: async () => sortedJSON(LibraryIndex.encode(LibraryIndex.make())),
      guids: async () => sortedJSON(GuidRegistry.encode(GuidRegistry.make())),
    };
    server.override = (request) => {
      const list = request.url.replace(/^.*\/cas\/v1\//u, "");
      const bytes = body[list];
      const etag = (tags.tag as Record<string, string>)[list];
      if (bytes === undefined || etag === undefined) return undefined;
      if (request.headers["If-None-Match"] === etag) return answer(304);
      tags.whole.push(list);
      return { status: 200, etag, bytes, chunks: async function* () {} };
    };
    return tags;
  }

  // @web-only upstream has no test of its own for the tags
  it("reads a list again only when it is not the one copied", async () => {
    const { server, files, mirror } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const tags = tagged(server);
    const store = await mirror.connect();
    expect(tags.whole).toEqual(["analyses", "library", "guids"]);
    tags.whole.length = 0;
    await mirror.connect();
    expect(tags.whole).toEqual([]);

    // One list is new: it alone is read.
    tags.tag.guids = "g2";
    await mirror.connect();
    expect(tags.whole).toEqual(["guids"]);
    tags.whole.length = 0;

    // A module copied by itself: the list is no longer the one the mirror holds.
    await mirror.refresh([module("first").sha256]);
    await mirror.connect();
    expect(tags.whole).toEqual(["analyses"]);
    tags.whole.length = 0;

    // The mirror's folder deleted while the app runs: all of it is copied again.
    await files.remove(store.root);
    await mirror.connect();
    expect(tags.whole).toEqual(["analyses", "library", "guids"]);
    expect(hexes(await store.modules())).toEqual([module("first").sha256.hex]);
  });

  // The server's answer is told before its list is copied; the next run of the same build does
  // not read an unchanged list again, another build does.
  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testAMirrorKeepsWhatItReadForTheNextRunOfItsBuild
  it("keeps what it read for the next run of its build", async () => {
    const { server, files } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const tags = tagged(server);
    const run = async (writer: string | undefined): Promise<string[]> => {
      tags.whole.length = 0;
      await mirrorOf(server, files, writer).connect();
      return [...tags.whole];
    };
    const all = ["analyses", "library", "guids"];
    let there: number | undefined;
    await mirrorOf(server, files, "one").connect(undefined, (id) => {
      expect(id).toBe("store-one");
      there = tags.whole.length;
    });
    expect(there).toBe(0);
    const store = await ContentStore.open(files, "/mirrors/store-one", { create: false });
    expect(hexes(await store.modules())).toEqual([module("first").sha256.hex]);
    expect(await run("one")).toEqual([]);
    expect(await run("two")).toEqual(all);
    expect(await run("one")).toEqual(all);
    expect(await run(undefined)).toEqual(all);
    expect(await run("one")).toEqual(all);
    // Changed on the server while the app was away.
    await writeAnalysis(server.store, module("second"), recipe, artifact(1));
    tags.tag.analyses = "a2";
    expect(await run("one")).toEqual(["analyses"]);
    expect(await store.modules()).toHaveLength(2);
    // A file that cannot be read says nothing.
    for (const text of ["not JSON", '{"writer":"one"}', '{"writer":"one","tags":{"guids":1}}']) {
      await files.write(`/mirrors/store-one/${TAGS_FILE}`, encodeUtf8(text));
      expect(await run("one")).toEqual(all);
    }
  });

  // Two builds on one mirror: neither's tags outlive what the other writes.
  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testATagDoesNotOutliveAnotherBuildsWriting
  it("lets no tag outlive another build's writing", async () => {
    const { server, files } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const tags = tagged(server);
    const kept = async () => {
      const data = await files.read(`/mirrors/store-one/${TAGS_FILE}`);
      return data === undefined ? undefined : JSON.parse(decodeUtf8(data));
    };
    // The other one is stopped after the server's answer, before it has copied anything.
    for (const other of ["two", undefined]) {
      await mirrorOf(server, files, "one").connect();
      expect((await kept()).writer).toBe("one");
      const signal = new CallSignal();
      await expect(
        mirrorOf(server, files, other).connect(signal, () => signal.cancel())
      ).rejects.toThrow();
      expect((await kept())?.writer).not.toBe("one");
    }
    // Both alive: the first writes a change after the second took over.
    const one = mirrorOf(server, files, "one");
    const two = mirrorOf(server, files, "two");
    await one.connect();
    await two.connect();
    server.changes = {
      store: server.storeID,
      epoch: server.epoch,
      seq: 1,
      modules: [module("first").sha256.hex],
      resync: false,
    };
    await one.follow(0);
    expect(await kept()).toEqual({ writer: "one", tags: {} });
    // And connecting again it goes by none of them.
    await one.connect();
    await two.connect();
    tags.whole.length = 0;
    await one.connect();
    expect(tags.whole).toEqual(["analyses", "library", "guids"]);
  });

  // @web-only the disk is awaited here: a copy given up is still writing when the next one starts
  it("stops a copy given up before its next module, the next copy being whole", async () => {
    const { server, files } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    await writeAnalysis(server.store, module("second"), recipe, artifact(1));
    const tags = tagged(server);
    const mirror = mirrorOf(server, files, "one");
    let go: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      go = resolve;
    });
    let holding = false;
    const write = files.write.bind(files);
    files.write = async (path, data) => {
      if (!holding && path.startsWith("/mirrors/store-one/analyses/")) {
        holding = true;
        await held;
      }
      await write(path, data);
    };
    const signal = new CallSignal();
    const old = mirror.connect(signal).catch(() => "given up");
    for (let turn = 0; !holding && turn < 10_000; turn++) await Promise.resolve();
    expect(holding).toBe(true);
    signal.cancel();
    await writeAnalysis(server.store, module("third"), recipe, artifact(1));
    tags.tag.analyses = "a2";
    const store = await mirror.connect();
    expect(await store.modules()).toHaveLength(3);
    go();
    expect(await old).toBe("given up");
    expect(await store.modules()).toHaveLength(3);
    tags.whole.length = 0;
    const next = await mirrorOf(server, files, "one").connect();
    expect(tags.whole).toEqual([]);
    expect(await next.modules()).toHaveLength(3);
  });

  // @web-only the same: the other build comes between the list and its tag
  it("keeps no tag of a list once another build has taken the mirror", async () => {
    const { server, files } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    tagged(server);
    const file = `/mirrors/store-one/${TAGS_FILE}`;
    const others = encodeUtf8('{"tags":{},"writer":"two"}');
    const write = files.write.bind(files);
    const read = files.read.bind(files);
    let written = false;
    let taken = false;
    files.write = async (path, data) => {
      if (path.startsWith("/mirrors/store-one/analyses/")) written = true;
      await write(path, data);
    };
    // Taken just after the look that found it this build's own.
    files.read = async (path) => {
      const data = await read(path);
      if (written && !taken && path === file) {
        taken = true;
        await write(file, others);
      }
      return data;
    };
    await mirrorOf(server, files, "one").connect();
    expect(taken).toBe(true);
    const kept = JSON.parse(decodeUtf8((await files.read(file)) ?? new Uint8Array()));
    expect(kept.tags.analyses).toBeUndefined();
  });

  // @web-only an older word left where the new one could not be written would pass for this one's
  it("removes the tags' file it cannot write", async () => {
    const { server, files } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const tags = tagged(server);
    await mirrorOf(server, files, "one").connect();
    const write = files.write.bind(files);
    files.write = async (path, data) => {
      if (path.endsWith(TAGS_FILE)) throw new Error("the disk is full");
      await write(path, data);
    };
    tags.tag.guids = "g2";
    await mirrorOf(server, files, "one").connect();
    expect(await files.kind(`/mirrors/store-one/${TAGS_FILE}`)).toBeUndefined();
  });

  // @web-only a list half copied is not taken for the one held; a registry refused fails the sync
  it("keeps no tag of a list it did not copy whole", async () => {
    const { server, files, mirror } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const tags = tagged(server);
    const write = files.write.bind(files);
    files.write = async () => {
      throw new Error("the disk is full");
    };
    await expect(mirror.connect()).rejects.toThrow("the disk is full");
    files.write = write;
    tags.whole.length = 0;
    await mirror.connect();
    expect(tags.whole).toContain("analyses");

    const lists = server.override;
    server.override = (request) =>
      request.url.endsWith("/registers") ? answer(500) : lists?.(request);
    const error = await mirror.connect().catch((caught: unknown) => caught);
    expect(RemoteStoreFailure.isRefused(error, 500)).toBe(true);
  });

  // @web-only refresh copies the modules named as the server holds them, each once
  it("refreshes the modules named, whatever the feed said", async () => {
    const { server, mirror } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    await writeAnalysis(server.store, module("second"), recipe, artifact(1, "b"));
    const store = await mirror.connect();
    const first = await writeAnalysis(server.store, module("first"), recipe, artifact(2));
    const second = await writeAnalysis(server.store, module("second"), recipe, artifact(2, "b"));
    const before = server.requests.length;
    await mirror.refresh([module("first").sha256, module("first").sha256]);
    const asked = server.requests.slice(before).map((request) => request.url);
    expect(asked).toEqual([`http://stub.invalid/cas/v1/analyses/${module("first").sha256.hex}`]);
    expect(await store.analysis(module("first").sha256, recipe.id)).toEqual(first);
    expect(await store.analysis(module("second").sha256, recipe.id)).not.toEqual(second);

    // A mirror that never connected has nothing to refresh, and asks nothing.
    const fresh = new StoreMirror(mirror.remote, new MemoryStoreFiles(), "/elsewhere");
    const count = server.requests.length;
    await fresh.refresh([module("second").sha256]);
    expect(server.requests.length).toBe(count);
  });

  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testTheServerMakesTheCodeIndexAndAMirrorReadsIt
  // @upstream-differs the mirror's half alone: the index is made beforehand as the server makes
  // it (`writeCodeIndex`); making it on the first question, and refusing another module's, are
  // the server's
  it("reads the code index the server made, and its parts", async () => {
    const { server, mirror } = await setUp();
    const manifest = await writeAnalysis(server.store, module("a"), recipe, artifact(3));
    const digest = manifest.artifact.sha256;
    const record = await writeCodeIndex(server.store, digest, manifest.module.sha256);
    expect(record.functions).toHaveLength(3);
    const store = await mirror.connect();
    const read = await store.codeIndex(digest, manifest.module.sha256);
    expect(read).toEqual(record);
    const contents = await store.codeIndexContents(read);
    expect(contents.nodes).toEqual((await server.store.codeIndexContents(record)).nodes);
    // Kept: out of reach, the mirror answers with what it read.
    server.override = () => {
      throw new Error("the network is down");
    };
    expect(await store.codeIndex(digest, manifest.module.sha256)).toEqual(record);
  });

  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testAMirrorKeepsOnlyTheFunctionsAskedFor
  // @upstream-differs without the closing `verify`, which is the server's
  it("keeps only the functions asked for", async () => {
    const { server, mirror } = await setUp();
    const first = await writeAnalysis(server.store, module("a"), recipe, artifact(4));
    const digest = first.artifact.sha256;
    const whole = await server.store.object(digest);
    const store = await mirror.connect();

    const functions = CodeArtifact.fromData(whole).functions;
    const entry = functions[1]?.entry ?? CodeAddress.fromHex("0x1");
    if (entry === undefined) throw new Error("no entry");
    const read = await store.artifactFunction(digest, entry);
    expect(read).toEqual(decodingOneFunction(whole, entry));
    const parts = await server.store.parts(digest);
    expect(parts).toHaveLength(4);
    const held = [];
    for (const part of parts) if (await store.hasObject(part)) held.push(part);
    expect(held).toHaveLength(1);

    // The others come when the whole is asked for, and the whole is right.
    expect(await store.object(digest)).toEqual(whole);
    for (const part of parts) expect(await store.hasObject(part)).toBe(true);
  });

  // @web-only a file cut short on the disk — a power loss — is fetched again, once
  it("fetches again an object or a part whose file is damaged", async () => {
    const { server, files, mirror } = await setUp();
    const manifest = await writeAnalysis(server.store, module("a"), recipe, artifact(3));
    const plain = await writeAnalysis(server.store, module("b"), recipe, encodeUtf8('{"a":1}'));
    const digest = manifest.artifact.sha256;
    const whole = await server.store.object(digest);
    const store = await mirror.connect();
    expect(await store.object(digest)).toEqual(whole);
    expect(await store.object(plain.artifact.sha256)).toEqual(encodeUtf8('{"a":1}'));

    const cut = async (path: string): Promise<void> => {
      const data = (await files.read(path)) ?? new Uint8Array();
      await files.write(path, data.slice(0, Math.floor(data.length / 2)));
    };
    // The root, a part, and an object kept whole.
    await cut(store.objectURL(digest));
    expect(await store.object(digest)).toEqual(whole);
    const [part] = await server.store.parts(digest);
    if (part === undefined) throw new Error("no part");
    await cut(store.objectURL(part));
    expect(await store.object(digest)).toEqual(whole);
    await cut(store.objectURL(plain.artifact.sha256));
    expect(await store.object(plain.artifact.sha256)).toEqual(encodeUtf8('{"a":1}'));

    // Damaged again by the server: refused, after one more try.
    await cut(store.objectURL(plain.artifact.sha256));
    server.corrupt.add(plain.artifact.sha256.hex);
    const error = await store.object(plain.artifact.sha256).catch((caught: unknown) => caught);
    expect((error as CodeAnalysisError).reason.kind).toBe("objectCorrupt");
  });

  // @web-only a read that fetches waits while a collection decides and deletes, and is not lost
  it("keeps a collection apart from a read that fetches", async () => {
    let reached = (): void => undefined;
    let release = (): void => undefined;
    const paused = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pauseAt: string | undefined;
    class PausingFiles extends MemoryStoreFiles {
      override async list(path: string): Promise<string[]> {
        if (path === pauseAt) {
          pauseAt = undefined;
          reached();
          await released;
        }
        return super.list(path);
      }
    }
    const { server, mirror } = await setUp(new PausingFiles());
    const manifest = await writeAnalysis(server.store, module("a"), recipe, artifact(3));
    const digest = manifest.artifact.sha256;
    const whole = await server.store.object(digest);
    const store = await mirror.connect();

    // The collection has decided what to keep — nothing of the artifact is here yet — and is
    // about to list what it deletes.
    pauseAt = joinedObjects(store);
    const collecting = mirror.collectGarbage();
    await paused;
    const reading = store.object(digest);
    for (let turn = 0; turn < 5000; turn++) await Promise.resolve();
    release();
    await collecting;
    expect(await reading).toEqual(whole);
    for (const part of await server.store.parts(digest)) {
      expect(await store.hasObject(part)).toBe(true);
    }
  });

  // @web-only a recipe or a library id Windows will not make a file of is left out, not the module
  it("leaves out a recipe or a library id Windows will not make a file of", async () => {
    const { server, mirror } = await setUp();
    const device: AnalysisRecipe = { ...recipe, id: "CON" };
    await writeAnalysis(server.store, module("a"), recipe, artifact(1));
    await writeAnalysis(server.store, module("a"), device, artifact(1, "c"));
    expect(await server.store.recipes(module("a").sha256)).toContain("CON");
    const store = await mirror.connect();
    expect(await store.recipes(module("a").sha256)).toEqual([recipe.id]);
    const refused = await store.libraryHistory("NUL").catch((caught: unknown) => caught);
    expect((refused as CodeAnalysisError).reason).toEqual({ kind: "invalidName", text: "NUL" });
    expect(await store.libraryHistory("entry-one")).toBeUndefined();
  });

  // @web-only a collection asked for goes before the reads asked for after it
  it("starts a collection while reads keep coming", async () => {
    const gate = new StoreGate();
    const events: string[] = [];
    const flush = async (): Promise<void> => {
      for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    };
    let releaseFirst = (): void => undefined;
    const first = gate.shared(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        })
    );
    await flush();
    const collecting = gate.exclusive(async () => {
      events.push("collection");
    });
    const later = gate.shared(async () => {
      events.push("later read");
    });
    await flush();
    expect(events).toEqual([]);
    releaseFirst();
    await Promise.all([first, collecting, later]);
    expect(events).toEqual(["collection", "later read"]);
  });

  // @web-only a read under way finishes while a collection waits on it: it takes the gate once
  it("finishes a read under way while a collection waits on it", async () => {
    const { server, mirror } = await setUp();
    const manifest = await writeAnalysis(server.store, module("a"), recipe, artifact(3));
    const digest = manifest.artifact.sha256;
    const whole = await server.store.object(digest);
    const root = (await server.store.objectRoot(digest)) ?? new Uint8Array();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.override = (request) =>
      request.url.endsWith("/root")
        ? {
            status: 200,
            bytes: async () => {
              await held;
              return root;
            },
            chunks: async function* () {},
          }
        : undefined;
    const store = await mirror.connect();
    const reading = store.object(digest);
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    const collecting = mirror.collectGarbage();
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    release();
    expect(await reading).toEqual(whole);
    await collecting;
  });

  // @web-only a part a collection takes between its fetch and its read is fetched again
  it("fetches again a part a collection took between its fetch and its read", async () => {
    let pauseAt: string | undefined;
    let during: (() => Promise<void>) | undefined;
    class PausingFiles extends MemoryStoreFiles {
      override async read(path: string): Promise<Uint8Array | undefined> {
        if (path === pauseAt && during !== undefined) {
          const work = during;
          pauseAt = undefined;
          during = undefined;
          await work();
        }
        return super.read(path);
      }
    }
    const { server, mirror } = await setUp(new PausingFiles());
    const old = await writeAnalysis(server.store, module("a"), recipe, artifact(3));
    const store = await mirror.connect();
    // The server's analysis changes: the old artifact is named by no manifest of the mirror.
    await writeAnalysis(server.store, module("a"), recipe, artifact(3, "new"));
    server.changes = {
      store: "store-one",
      epoch: "epoch-one",
      seq: 1,
      modules: [module("a").sha256.hex],
      resync: false,
    };
    await mirror.follow(0);
    const digest = old.artifact.sha256;
    const [first] = await server.store.parts(digest);
    if (first === undefined) throw new Error("no part");
    pauseAt = store.objectURL(first);
    during = () => mirror.collectGarbage();
    const read = await store.functions(undefined, digest);
    expect(read.map((fn) => fn.name)).toEqual(["FUN_0", "FUN_1", "FUN_2"]);
  });

  // @web-only a mirror's copy waits for a collection, whose sweep would take what it wrote
  it("keeps a manifest copied while a collection sweeps empty folders", async () => {
    let pauseAt: string | undefined;
    let reached = (): void => undefined;
    let release = (): void => undefined;
    const paused = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let seen = 0;
    let pauseOn = Number.POSITIVE_INFINITY;
    class PausingFiles extends MemoryStoreFiles {
      override async list(path: string): Promise<string[]> {
        const names = await super.list(path);
        if (path === pauseAt) {
          seen += 1;
          if (seen === pauseOn) {
            reached();
            await released;
          }
        }
        return names;
      }
    }
    const files = new PausingFiles();
    const { server, mirror } = await setUp(files);
    const store = await mirror.connect();
    // A module folder left empty, which the collection's sweep removes.
    const folder = `${store.analysesURL}/${module("b").sha256.hex}`;
    await files.makeDirectory(folder);
    const manifest = await writeAnalysis(server.store, module("b"), recipe, artifact(1));
    // The sweep's look into the folder comes after those deciding what to keep: counted on a dry
    // run, which stops before the sweep.
    pauseAt = folder;
    await store.collectGarbage(true);
    pauseOn = seen * 2 + 1;
    const collecting = mirror.collectGarbage();
    await paused;
    const copying = store.mirror(await server.store.served(module("b").sha256));
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    release();
    await Promise.all([collecting, copying]);
    expect(await store.analysis(module("b").sha256, recipe.id)).toEqual(manifest);
  });

  // @web-only an object on disk is read at once, though a collection waits on another read
  it("reads an object on disk without waiting on a collection", async () => {
    const { server, mirror } = await setUp();
    const kept = await writeAnalysis(server.store, module("a"), recipe, artifact(2));
    const other = await writeAnalysis(server.store, module("b"), recipe, artifact(2, "b"));
    const root = (await server.store.objectRoot(other.artifact.sha256)) ?? new Uint8Array();
    const store = await mirror.connect();
    const whole = await store.object(kept.artifact.sha256);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.override = (request) =>
      request.url.endsWith(`${other.artifact.sha256.hex}/root`)
        ? {
            status: 200,
            bytes: async () => {
              await held;
              return root;
            },
            chunks: async function* () {},
          }
        : undefined;
    const fetching = store.object(other.artifact.sha256);
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    const collecting = mirror.collectGarbage();
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    let done = false;
    const reading = store.object(kept.artifact.sha256).then((bytes) => {
      done = true;
      return bytes;
    });
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    expect(done).toBe(true);
    release();
    expect(await reading).toEqual(whole);
    await Promise.all([fetching, collecting]);
  });
});

const joinedObjects = (store: ContentStore): string => store.objectsURL;
