import { afterEach, describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { RefusalForms } from "@/core/codeAnalysis/agentIndexWords";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryBody, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import type { CodeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { libraryTool } from "@/state/agent/codeRegistries";
import { followCodeAnalysisIndex, stopFollowingCodeAnalysisIndex } from "@/state/codeAnalysisIndex";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";
import { codeAnalyses } from "@/tools/codeAnalysisSource";

/**
 * The index the page holds for the tools: read from the shell's client, empty while no server is
 * connected, and nothing at all in a browser.
 *
 * @web-only the page's half of the index, which upstream's panel loads from its folder
 */

const MODULE = encodeUtf8("VZ module");

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "Module" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-12-18T00:00:00Z",
  stats: AnalysisStats.make(),
});

/** The shell's client, answering the index with `manifests` and counting the asks. */
function shell(manifests: () => AnalysisManifest[]): { asked: number; bridge: CodeAnalysisBridge } {
  const told = { asked: 0, bridge: undefined as unknown as CodeAnalysisBridge };
  told.bridge = {
    request: (request: { readonly op: string }) => {
      if (request.op !== "index") return Promise.reject(new Error(`not asked here: ${request.op}`));
      told.asked += 1;
      return Promise.resolve(
        encodeUtf8(swiftJSONString(manifests().map((one) => AnalysisManifest.encode(one))))
      );
    },
  } as unknown as CodeAnalysisBridge;
  return told;
}

/** The client's state, as the store holds it: a mirror or none, and the change count. */
function says(hasMirror: boolean, changes = 0): void {
  codeAnalysisStore.update(() => ({
    available: true,
    status: {
      state: hasMirror ? { kind: "connected", store: "s1" } : { kind: "local" },
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror,
      agentAccess: { kind: "earlier" },
    },
    settings: undefined,
    changes,
    changedModules: undefined,
  }));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  stopFollowingCodeAnalysisIndex();
  codeAnalysisStore.update(() => ({
    available: false,
    status: undefined,
    settings: undefined,
    changes: 0,
    changedModules: undefined,
  }));
});

describe("the page's index of code analyses", () => {
  it("is not there in a browser: nothing is read, hashed or badged", () => {
    followCodeAnalysisIndex();
    expect(codeAnalyses().available).toBe(false);
    expect(codeAnalyses().index.isEmpty).toBe(true);
  });

  it("is empty, and asked for nothing, while no server is connected", async () => {
    const client = shell(() => [manifest()]);
    says(false);
    followCodeAnalysisIndex(client.bridge);
    await settle();
    expect(codeAnalyses().available).toBe(true);
    expect(codeAnalyses().index.isEmpty).toBe(true);
    expect(client.asked).toBe(0);
  });

  it("is read from the mirror, again when it changes, and goes with it", async () => {
    let held = [manifest()];
    const client = shell(() => held);
    says(true);
    followCodeAnalysisIndex(client.bridge);
    await settle();
    expect(client.asked).toBe(1);
    expect(codeAnalyses().index.newest(SHA256Digest.of(MODULE))?.module.name).toBe("Module");

    // The change feed: read again; the same analyses are not a change for the tools.
    const before = codeAnalyses();
    says(true, 1);
    await settle();
    expect(client.asked).toBe(2);
    expect(codeAnalyses()).toBe(before);

    held = [];
    says(true, 2);
    await settle();
    expect(codeAnalyses().index.isEmpty).toBe(true);

    held = [manifest()];
    says(true, 3);
    await settle();
    expect(codeAnalyses().index.isEmpty).toBe(false);
    // The server disconnected: the mirror goes, and the badges with it.
    says(false, 3);
    expect(codeAnalyses().index.isEmpty).toBe(true);
  });

  it("is read once at a time, with at most one read behind it", async () => {
    // The client answers when told to, so the asks can pile up behind the one under way.
    const answers: (() => void)[] = [];
    let asked = 0;
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op !== "index") return Promise.reject(new Error(request.op));
        asked += 1;
        return new Promise<Uint8Array>((resolve) => {
          answers.push(() =>
            resolve(encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())])))
          );
        });
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    // A burst of changes while the first read is under way: one more read, not three.
    says(true, 1);
    says(true, 2);
    says(true, 3);
    await settle();
    expect(asked).toBe(1);
    answers.shift()?.();
    await settle();
    expect(asked).toBe(2);
    // The answer overtaken by a change is not installed; the one read after it is.
    expect(codeAnalyses().index.isEmpty).toBe(true);
    answers.shift()?.();
    await settle();
    expect(asked).toBe(2);
    expect(codeAnalyses().index.isEmpty).toBe(false);
  });

  it("installs nothing from a following another has replaced", async () => {
    const answers: (() => void)[] = [];
    const slow = {
      request: () =>
        new Promise<Uint8Array>((resolve) => {
          answers.push(() =>
            resolve(encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())])))
          );
        }),
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(slow);
    // Followed again, by a client whose mirror is empty: the first one's answer comes too late.
    followCodeAnalysisIndex(shell(() => []).bridge);
    await settle();
    answers.shift()?.();
    await settle();
    expect(codeAnalyses().index.isEmpty).toBe(true);
  });

  // @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionCode
  it("says a revision's code that does not decode is damaged, never the parser's words", async () => {
    const damaged = "The code of revision r2 on the server is damaged.";
    const bridge = {
      request: (request: { readonly op: string }) =>
        request.op === "index"
          ? Promise.resolve(encodeUtf8("[]"))
          : request.op === "revisionFetch"
            ? Promise.resolve(false)
            : request.op === "revisionCode"
              ? Promise.resolve({ data: encodeUtf8("{ not json"), whole: true, damaged })
              : Promise.reject(new Error(`not asked here: ${request.op}`)),
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const digest = SHA256Digest.of(encodeUtf8("a"));
    await expect(codeAnalyses().revisionCode(digest, 2, undefined)).rejects.toThrow(
      /^The code of revision r2 on the server is damaged\.$/
    );
    await expect(
      codeAnalyses().revisionCode(digest, 2, CodeAddress.fromHex("0x10"))
    ).rejects.toThrow(/^The code of revision r2 on the server is damaged\.$/);
  });

  /** @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.load */
  it("reads a module of the catalogue as its panel opens, or tells why it does not", async () => {
    const code = '{"script_version":2,"ghidra":"12.1.2","functions":[]}';
    let told: unknown = {
      ok: true,
      manifest: encodeUtf8(swiftJSONString(AnalysisManifest.encode(manifest()))),
      artifact: encodeUtf8(code),
      bytes: MODULE,
    };
    const asked: unknown[] = [];
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op !== "openCatalogModule") return Promise.resolve(encodeUtf8("[]"));
        asked.push(request);
        return Promise.resolve(told);
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const module = manifest().module.sha256.hex;
    const open = () => codeAnalyses().catalogModule?.(module, "c1");
    const read = await open();
    expect(asked).toEqual([{ op: "openCatalogModule", module, call: "c1" }]);
    if (read?.ok !== true) throw new Error("not opened");
    expect(read.manifest.module.sha256.hex).toBe(module);
    expect(read.artifact.functions).toEqual([]);
    expect(read.bytes).toEqual(MODULE);
    told = { ...(told as object), artifact: encodeUtf8("{ not json") };
    expect(await open()).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    told = { ok: false, failure: { kind: "noBytes" } };
    expect(await open()).toEqual(told);
  });

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.read */
  it("reads a panel the session kept, with its analysis or without", async () => {
    const saved = swiftJSONString(AnalysisManifest.encode(manifest()));
    const code = '{"script_version":2,"ghidra":"12.1.2","functions":[]}';
    const analysis = { manifest: encodeUtf8(saved), artifact: encodeUtf8(code) };
    let told: unknown = {
      atHand: true,
      bytes: MODULE,
      wasHere: true,
      analysis,
      mayComeBack: false,
    };
    const asked: unknown[] = [];
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op !== "restoreCatalogPanel") return Promise.resolve(encodeUtf8("[]"));
        asked.push(request);
        return Promise.resolve(told);
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const module = manifest().module.sha256.hex;
    const state = {
      module,
      code: { manifest: saved, showsC: true },
      bookmarks: [],
      isRaised: true,
    };
    const read = () => codeAnalyses().restorePanel?.(state);
    const found = await read();
    expect(asked).toEqual([{ op: "restoreCatalogPanel", module, manifest: saved }]);
    if (found?.atHand !== true) throw new Error("not at hand");
    expect(found).toMatchObject({ bytes: MODULE, wasHere: true, mayComeBack: false });
    expect(found.analysis?.manifest.module.sha256.hex).toBe(module);
    expect(found.analysis?.artifact.functions).toEqual([]);
    told = { atHand: true, bytes: MODULE, wasHere: false, mayComeBack: true };
    expect(await read()).toEqual(told);
    told = { atHand: false };
    expect(await read()).toEqual(told);
  });

  it("asks for an artifact once, a refusal holding the panel's words and an agent's", async () => {
    // The panel's words in the interface's language, then the reason in English (`RefusalForms`).
    const asks: string[] = [];
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op === "index") return Promise.resolve(encodeUtf8("[]"));
        asks.push(request.op);
        return request.op === "artifact"
          ? Promise.reject(
              new Error(
                RefusalForms.join(
                  "На сервере нет кода этого разбора.",
                  "The server does not hold the code of this analysis."
                )
              )
            )
          : Promise.reject(new Error(`not asked here: ${request.op}`));
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    await expect(codeAnalyses().artifact(manifest())).rejects.toThrow(
      /^На сервере нет кода этого разбора\.$/
    );
    const asked = manifest().module.sha256;
    await expect(codeAnalyses().artifact(manifest(), asked)).rejects.toThrow(
      /^The server does not hold the code of this analysis\.$/
    );
    // One request for each question: an agent's is never asked again to have its English.
    expect(asks).toEqual(["artifact", "artifact"]);
  });

  // @web-only the registries' objects are asked for by their own operation, refused in English
  it("reads an entry's part for an agent in English under a Russian interface", async () => {
    const review = SHA256Digest.of(encodeUtf8("review"));
    const body = LibraryBody.make(0x20, "00112233445566aa", "0000000000000001");
    const id = LibraryBody.key(body);
    const source = { module: manifest().module.sha256, address: "0x1000" };
    const index = {
      schema: 1,
      entries: {
        [id]: {
          version: 1,
          entry: review,
          name: "SetMem",
          kind: "edk2",
          source,
          variants: [{ body, module: source.module }],
        },
      },
      bodies: { [id]: id },
    };
    const english = "No analyses have been copied to this PC yet.";
    const asks: string[] = [];
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op === "index") return Promise.resolve(encodeUtf8("[]"));
        asks.push(request.op);
        switch (request.op) {
          case "registryLibrary":
            return Promise.resolve(encodeUtf8(swiftJSONString(LibraryIndex.encode(index))));
          // The Code panel's read, in the interface's language: never an agent's.
          case "object":
            return Promise.reject(new Error("На этот ПК ещё не скопировано ни одного разбора."));
          case "registryObject":
            return Promise.reject(new Error(english));
          default:
            return Promise.resolve(encodeUtf8("null"));
        }
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const told = libraryTool().run({
      tool: "library_registry",
      arguments: new AgentArguments({ id, part: "c" }),
      progress: () => {},
      signal: { aborted: false },
    });
    await expect(told).rejects.toThrow(english);
    expect(asks).toContain("registryObject");
    expect(asks).not.toContain("object");
  });

  // A registry that holds taken-out records alone is not an empty one: a link still reads its
  // record's name and text, a function at a time.
  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.functions
  it("reads a link from a registry holding taken-out records alone, a function at a time", async () => {
    const reviewText = JSON.stringify({
      schema: 1,
      name: "SetMem",
      kind: "edk2",
      function: { entry: "0x1000", name: "SetMem", c: "entry text of SetMem" },
    });
    const codeText = JSON.stringify({
      base: "0x1000",
      instructions: [{ address: "0x1000", bytes: "c3", text: "RET" }],
    });
    const review = SHA256Digest.of(encodeUtf8(reviewText));
    const code = SHA256Digest.of(encodeUtf8(codeText));
    const body = LibraryBody.make(0x20, "00112233445566aa", "0000000000000001");
    const id = LibraryBody.key(body);
    const module = manifest().module.sha256;
    const index = {
      ...LibraryIndex.make(),
      takenOut: {
        [id]: {
          id,
          name: "SetMem",
          kind: "edk2",
          version: 1,
          entry: review,
          variant: { body, module, code },
          source: { module, address: "0x1000" },
          reason: "wrong",
          at: "t",
        },
      },
    };
    const fn = { entry: "0x1000", name: "FUN_1000", body: id, registry: id, instructions: [] };
    const bridge = {
      request: (request: { readonly op: string }) => {
        switch (request.op) {
          case "index":
            return Promise.resolve(encodeUtf8("[]"));
          case "libraryIndex":
            return Promise.resolve(encodeUtf8(swiftJSONString(LibraryIndex.encode(index))));
          case "functions":
            return Promise.resolve(encodeUtf8(JSON.stringify([fn])));
          case "artifact":
            return Promise.resolve(
              encodeUtf8(JSON.stringify({ script_version: 10, ghidra: "12.2", functions: [fn] }))
            );
          case "object": {
            const { digest } = request as unknown as { digest: string };
            return Promise.resolve(encodeUtf8(digest === code.hex ? codeText : reviewText));
          }
          default:
            return Promise.resolve(encodeUtf8("null"));
        }
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const [read] = await codeAnalyses().functions(undefined, review);
    expect(read?.name).toBe("SetMem");
    expect(read?.c).toBe("entry text of SetMem");
    expect(read?.instructions.map((each) => each.text)).toEqual(["RET"]);
  });

  // @web-only the registries an agent's tools read, asked of the main process each time
  it("reads the registries for an agent's tools, none where the shell holds no copy", async () => {
    const asks: unknown[] = [];
    let copy = false;
    const bridge = {
      request: (request: { readonly op: string }) => {
        if (request.op === "index") return Promise.resolve(encodeUtf8("[]"));
        asks.push(request);
        if (!copy) return Promise.resolve(encodeUtf8("null"));
        switch (request.op) {
          case "registryGuids":
            return Promise.resolve(encodeUtf8('{"schema": 1, "entries": {}}'));
          case "registryRegisters":
            return Promise.resolve(
              encodeUtf8(
                '{"schema": 1, "chip": "it8227e", "version": 3, "registers": {}, "irqs": {}}'
              )
            );
          default:
            return Promise.resolve(encodeUtf8("null"));
        }
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const registries = codeAnalyses().registries;
    if (registries === undefined) throw new Error("no registries");
    expect(await registries.guids()).toBeUndefined();
    expect(await registries.library()).toBeUndefined();
    expect(await registries.libraryHistory("20-aa-bb")).toBeUndefined();
    expect(await registries.registerFile("it8227e")).toBeUndefined();
    copy = true;
    expect((await registries.guids())?.entries).toEqual({});
    expect((await registries.registerFile("it8227e"))?.version).toBe(3);
    expect(await registries.libraryHistory("20-aa-bb")).toBeUndefined();
    expect(asks.slice(0, 4)).toEqual([
      { op: "registryGuids" },
      { op: "registryLibrary" },
      { op: "registryLibraryHistory", id: "20-aa-bb" },
      { op: "registryRegisters", chip: "it8227e" },
    ]);
  });

  // @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionCode
  it("says a download is under way while the code the mirror lacks is fetched, and only then", async () => {
    const asked: string[] = [];
    let lacks = true;
    let fails = false;
    const bridge = {
      request: (request: { readonly op: string; readonly check?: boolean }) => {
        if (request.op === "index") return Promise.resolve(encodeUtf8("[]"));
        if (request.op === "revisionFetch") {
          asked.push(request.check === true ? "check" : "fetch");
          if (request.check === true) return Promise.resolve(lacks);
          return fails ? Promise.reject(new Error("not held")) : Promise.resolve(true);
        }
        // The library registry the read goes through has nothing to say here.
        if (request.op !== "revisionCode") return Promise.reject(new Error("none"));
        asked.push(request.op);
        return Promise.resolve({
          data: encodeUtf8(`{"script_version":5,"functions":[]}`),
          whole: true,
          damaged: "damaged",
        });
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    const digest = SHA256Digest.of(encodeUtf8("a"));
    const told = (underWay: boolean) => asked.push(underWay ? "downloading" : "downloaded");
    await codeAnalyses().revisionCode(digest, 2, undefined, told);
    expect(asked).toEqual(["check", "downloading", "fetch", "downloaded", "revisionCode"]);

    // Held already: no download is said.
    asked.length = 0;
    lacks = false;
    await codeAnalyses().revisionCode(digest, 2, undefined, told);
    expect(asked).toEqual(["check", "revisionCode"]);

    // A fetch that fails ends the download too, and the read fails with it.
    asked.length = 0;
    lacks = true;
    fails = true;
    await expect(codeAnalyses().revisionCode(digest, 2, undefined, told)).rejects.toThrow(
      "not held"
    );
    expect(asked).toEqual(["check", "downloading", "fetch", "downloaded"]);
  });
});

// What the agent's tools wait for (`readIndex`): the store's index once it is read, never an
// empty one taken for the store while it is still being read or could not be.
describe("the index as the agent's tools read it", () => {
  const state = async (): Promise<string> => {
    const read = codeAnalyses().readIndex?.();
    if (read === undefined) return "none";
    const told = await Promise.race([read, settle().then(() => "pending" as const)]);
    if (told === "pending") return told;
    return "failure" in told
      ? `failed: ${told.failure}`
      : `${told.index.manifests.length} analyses`;
  };

  it("waits while the client has not said whether there is a mirror", async () => {
    const client = shell(() => [manifest()]);
    followCodeAnalysisIndex(client.bridge);
    await settle();
    expect(codeAnalyses().index.isEmpty).toBe(true);
    expect(await state()).toBe("pending");
    says(true);
    await settle();
    expect(await state()).toBe("1 analyses");
  });

  it("waits while the index is being read the first time", async () => {
    let answer: ((bytes: Uint8Array) => void) | undefined;
    const bridge = {
      request: () =>
        new Promise<Uint8Array>((resolve) => {
          answer = resolve;
        }),
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    expect(await state()).toBe("pending");
    const read = codeAnalyses().readIndex?.();
    answer?.(encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())])));
    const told = await read;
    expect(told !== undefined && "index" in told ? told.index.manifests.length : -1).toBe(1);
  });

  it("says why a read failed, rather than an empty store", async () => {
    const bridge = {
      request: () => Promise.reject(new Error("the mirror is unreadable")),
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    expect(codeAnalyses().index.isEmpty).toBe(true);
    expect(await state()).toBe("failed: the index could not be read");
  });

  it("reads again on the next call after a read that failed, once for calls at the same time", async () => {
    let asked = 0;
    let fails = true;
    const bridge = {
      request: () => {
        asked += 1;
        return fails
          ? Promise.reject(new Error("the mirror is unreadable"))
          : Promise.resolve(encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())])));
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    expect(asked).toBe(1);
    fails = false;
    // Nothing moves — no change, no mirror coming or going — and the call reads it again.
    const [one, two] = await Promise.all([
      codeAnalyses().readIndex?.(),
      codeAnalyses().readIndex?.(),
    ]);
    expect(asked).toBe(2);
    for (const told of [one, two]) {
      expect(told !== undefined && "index" in told ? told.index.manifests.length : -1).toBe(1);
    }
    expect(codeAnalyses().index.isEmpty).toBe(false);
  });

  it("waits for the mirror's index when a mirror comes where there was none", async () => {
    let answer: ((bytes: Uint8Array) => void) | undefined;
    const bridge = {
      request: () =>
        new Promise<Uint8Array>((resolve) => {
          answer = resolve;
        }),
    } as unknown as CodeAnalysisBridge;
    says(false);
    followCodeAnalysisIndex(bridge);
    await settle();
    expect(await state()).toBe("0 analyses");
    says(true, 1);
    await settle();
    expect(await state()).toBe("pending");
    answer?.(encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())])));
    await settle();
    expect(await state()).toBe("1 analyses");
  });

  it("goes on giving the index it holds while a change of the mirror is read", async () => {
    let answer: ((bytes: Uint8Array) => void) | undefined;
    let asked = 0;
    const bridge = {
      request: () => {
        asked += 1;
        if (asked === 1) {
          return Promise.resolve(
            encodeUtf8(swiftJSONString([AnalysisManifest.encode(manifest())]))
          );
        }
        return new Promise<Uint8Array>((resolve) => {
          answer = resolve;
        });
      },
    } as unknown as CodeAnalysisBridge;
    says(true);
    followCodeAnalysisIndex(bridge);
    await settle();
    says(true, 1);
    await settle();
    expect(asked).toBe(2);
    expect(await state()).toBe("1 analyses");
    answer?.(encodeUtf8("[]"));
    await settle();
    expect(await state()).toBe("0 analyses");
  });

  it("is empty, and says so at once, where there is no mirror", async () => {
    says(false);
    followCodeAnalysisIndex(shell(() => [manifest()]).bridge);
    await settle();
    expect(await state()).toBe("0 analyses");
  });
});

/**
 * `code_query`'s `live` (stage 10e): asked of the main process, which holds the server and its
 * token; the page is told the answer alone, and a call the agent withdraws is ended there.
 *
 * @web-only the page's half of upstream's `AgentCodeTools` `liveState`
 */
describe("the server's Ghidra, asked from the page", () => {
  /** The shell's client, answering `ghidraLive` with `live` and recording what was asked. */
  function liveShell(live: (call: string) => Promise<boolean | null>) {
    const asked: { readonly op: string; readonly [key: string]: unknown }[] = [];
    const bridge = {
      request: (request: { readonly op: string; readonly call?: string }) => {
        asked.push(request);
        if (request.op === "index") return Promise.resolve(encodeUtf8("[]"));
        if (request.op === "ghidraLive") return live(String(request.call));
        if (request.op === "cancel") return Promise.resolve(undefined);
        return Promise.reject(new Error(`not asked here: ${request.op}`));
      },
    } as unknown as CodeAnalysisBridge;
    return { asked, bridge };
  }

  it("asks by the module's hash, an owner with none open told as undefined", async () => {
    const answers: (boolean | null)[] = [true, false, null];
    const { asked, bridge } = liveShell(async () => answers.shift() ?? null);
    says(true);
    followCodeAnalysisIndex(bridge);
    const ask = codeAnalyses().ghidraLive;
    if (ask === undefined) throw new Error("no question");
    const module = SHA256Digest.of(MODULE);
    expect(await ask(module)).toBe(true);
    expect(await ask(module)).toBe(false);
    expect(await ask(module)).toBe(undefined);
    expect(asked.filter((one) => one.op === "ghidraLive")).toEqual([
      { op: "ghidraLive", module: module.hex, call: "live-1" },
      { op: "ghidraLive", module: module.hex, call: "live-2" },
      { op: "ghidraLive", module: module.hex, call: "live-3" },
    ]);
  });

  it("ends the question in the main process when the agent withdraws its call", async () => {
    const { asked, bridge } = liveShell(() => new Promise(() => undefined));
    says(true);
    followCodeAnalysisIndex(bridge);
    const ask = codeAnalyses().ghidraLive;
    if (ask === undefined) throw new Error("no question");
    const signal = { aborted: false };
    const waiting = ask(SHA256Digest.of(MODULE), signal).catch((error: Error) => error.name);
    await settle();
    signal.aborted = true;
    expect(await waiting).toBe("AgentCancelled");
    const call = asked.find((one) => one.op === "ghidraLive")?.call;
    expect(asked.filter((one) => one.op === "cancel")).toEqual([{ op: "cancel", call }]);
  });
});
