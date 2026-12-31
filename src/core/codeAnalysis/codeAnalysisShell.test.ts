import { afterEach, describe, expect, it, vi } from "vitest";
import { RefusalForms } from "@/core/codeAnalysis/agentIndexWords";
import type { KeptAgentTools } from "@/core/codeAnalysis/codeAnalysisLocation";
import {
  type CodeAnalysisChoice,
  type CodeAnalysisClock,
  CodeAnalysisLocation,
  type CodeAnalysisSettings,
  type CodeAnalysisState,
} from "@/core/codeAnalysis/codeAnalysisLocation";
import {
  type CatalogPanelAnswer,
  type CodeAnalysisShellListener,
  type CodeAnalysisShellTokenStore,
  type CodeAnalysisShownSettings,
  type CodeAnalysisStatus,
  codeAnalysisPaths,
  codeAnalysisPublicError,
  codeAnalysisShell,
  restoredAnalysis,
  ServerSilence,
  showsReviewAgents,
  TokenNotKept,
} from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { ECRegisterFile } from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  AnalysisManifest,
  type AnalysisRecipe,
  type ModuleIdentity,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { PartedObject } from "@/core/codeAnalysis/partedObject";
import {
  RemoteStoreFailure,
  type StoreResponse,
  type StoreSignal,
} from "@/core/codeAnalysis/remoteStore";
import { ReviewKit, type ReviewKitDisk } from "@/core/codeAnalysis/reviewKit";
import { ServedModule } from "@/core/codeAnalysis/servedStoreProtocol";
import { installStoreCodec, PURE_STORE_CODEC } from "@/core/codeAnalysis/storeCodec";
import { MemoryStoreFiles, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import {
  answer,
  StandInServer,
  sortedJSON,
  writeAnalysis,
  writeCodeIndex,
} from "@/core/codeAnalysis/storeTesting";
import { forgetCatalogues } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The client as the shell's main process holds it: the questions a page may ask, what it is told,
 * and the token that never reaches it. On the stand-in server and a disk in memory.
 *
 * @web-only the shell's IPC surface over upstream's `CodeAnalysisLocation`
 */

const ADDRESS = "http://stub:8080";
const SECRET = "the-secret-token-1234";

const recipe: AnalysisRecipe = {
  id: "code-v4-ghidra-12.1.2",
  exporter: 4,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};

function moduleOf(label: string): ModuleIdentity {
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

const artifact = (): Uint8Array =>
  sortedJSON({
    script_version: 4,
    ghidra: "12.1.2",
    functions: [{ entry: "0x0", name: "FUN_0", instructions: [{ address: "0x0", text: "RET" }] }],
    strings: [],
    post_codes: [],
    status_code_calls: [],
  });

/** A clock whose timers never fire: the test does not wait on the location's pauses. */
const stillClock: CodeAnalysisClock = {
  now: () => new Date(1_800_000_000_000),
  after: () => () => undefined,
};

class MemorySettings implements CodeAnalysisSettings {
  server = "";
  store: string | undefined;
  byteRipperStore: string | undefined;
  serverAddress = (): string => this.server;
  storeID = (choice: CodeAnalysisChoice): string | undefined =>
    choice === "byteripper" ? this.byteRipperStore : this.store;
  choice: CodeAnalysisChoice | undefined;
  serverChoice(): CodeAnalysisChoice | undefined {
    return this.choice;
  }
  setServerChoice(choice: CodeAnalysisChoice): void {
    this.choice = choice;
  }
  setServerAddress(serverAddress: string): void {
    this.server = serverAddress;
  }
  setStoreID(storeID: string, choice: CodeAnalysisChoice): void {
    if (choice === "byteripper") this.byteRipperStore = storeID;
    else this.store = storeID;
  }
  access: KeptAgentTools | undefined;
  agentTools(): KeptAgentTools | undefined {
    return this.access;
  }
  setAgentTools(kept: KeptAgentTools | undefined): void {
    this.access = kept;
  }
}

class MemoryToken implements CodeAnalysisShellTokenStore {
  kept: string | undefined;
  encryption = true;
  canKeep = (): boolean => this.encryption;
  async read(): Promise<string | undefined> {
    return this.encryption ? this.kept : undefined;
  }
  async write(token: string): Promise<void> {
    if (!this.encryption) throw new TokenNotKept();
    this.kept = token;
  }
  async remove(): Promise<void> {
    this.kept = undefined;
  }
}

const cancelled = (): Error => Object.assign(new Error("cancelled"), { name: "AbortError" });

/** What a long poll nobody answers does: waits until it is withdrawn. */
const untilAborted = (signal: StoreSignal | undefined): Promise<never> =>
  new Promise((_, reject) => {
    if (signal?.aborted === true) reject(cancelled());
    signal?.addEventListener("abort", () => reject(cancelled()));
  });

/** A refusal's two forms (`RefusalForms`); a request answered fails the test. */
async function refusalOf(
  asked: Promise<unknown>
): Promise<{ readonly panel: string; readonly agent: string | undefined }> {
  const message = await asked.then(
    () => {
      throw new Error("answered, not refused");
    },
    (error: Error) => error.message
  );
  return RefusalForms.split(message);
}

/** Connected, and the server's list copied. */
const copied = (shell: { status(): CodeAnalysisStatus }) => () => {
  const { state, copyingList } = shell.status();
  return state.kind === "connected" && copyingList !== true;
};

async function until(what: string, condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 20_000; turn++) {
    if (condition()) return;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function setUp(
  options: {
    files?: StoreFiles;
    log?: (text: string) => void;
    codec?: Parameters<typeof codeAnalysisShell>[0]["codec"];
    reviewKit?: ReviewKitDisk;
  } = {}
) {
  const server = await StandInServer.make();
  server.token = SECRET;
  server.override = (request): StoreResponse | undefined => {
    const path = request.url.replace(/^.*\/cas\/v1\//u, "").split("?")[0];
    if (path !== "changes" || request.headers.Authorization !== `Bearer ${SECRET}`) {
      return undefined;
    }
    return {
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    };
  };
  const settings = new MemorySettings();
  const token = new MemoryToken();
  const shell = codeAnalysisShell({
    settings,
    token,
    files: options.files ?? new MemoryStoreFiles(),
    mirrorsRoot: "/mirrors",
    transport: server.transport,
    clock: stillClock,
    log: options.log,
    codec: options.codec,
    reviewKit: options.reviewKit,
  });
  const told: { status: CodeAnalysisStatus[]; settings: CodeAnalysisShownSettings[] } = {
    status: [],
    settings: [],
  };
  const changed: (readonly string[] | undefined)[] = [];
  const listener: CodeAnalysisShellListener = {
    status: (status) => told.status.push(status),
    settings: (shown) => told.settings.push(shown),
    changed: (modules) => changed.push(modules),
  };
  shell.subscribe(listener);
  return { server, settings, token, shell, told, changed };
}

/** A disk whose writes under the mirrors, or reads of objects, fail naming the file, as Node's do. */
class FailingFiles extends MemoryStoreFiles {
  failWrites = false;
  failObjectReads = false;
  override async write(path: string, data: Uint8Array): Promise<void> {
    if (this.failWrites && path.startsWith("/mirrors/")) {
      throw new Error(`EACCES: permission denied, open '${path}'`);
    }
    return super.write(path, data);
  }
  override async read(path: string): Promise<Uint8Array | undefined> {
    if (this.failObjectReads && path.includes("/objects/")) {
      throw new Error(`EIO: i/o error, read '${path}'`);
    }
    return super.read(path);
  }
}

describe("the code-analysis client in the shell", () => {
  afterEach(() => {
    forgetCatalogues();
    installStoreCodec();
  });

  it("reads nothing and asks no server until a token is entered", async () => {
    const { server, shell } = await setUp();
    await shell.start();
    expect(await shell.request({ op: "status" })).toEqual({
      agentAccess: { kind: "local" },
      state: { kind: "local" },
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror: false,
    });
    expect(await shell.request({ op: "settings" })).toEqual({
      serverAddress: "",
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: false,
      tokenCanBeKept: true,
    });
    expect(await shell.request({ op: "modules" })).toEqual([]);
    expect(await shell.request({ op: "module", module: moduleOf("x").sha256.hex })).toBe(undefined);
    // No server, no mirror: an index with nothing in it, which hashes nothing.
    expect(readJSON((await shell.request({ op: "index" })) as Uint8Array)).toEqual([]);
    // No store, no register registry: no pin for a GPIO row (G141).
    expect(readJSON((await shell.request({ op: "registerPins" })) as Uint8Array)).toEqual({});
    // No store, no library registry: an index with no entry, which reads every function as
    // published (G141).
    const library = readJSON((await shell.request({ op: "libraryIndex" })) as Uint8Array);
    expect((library as { entries: unknown }).entries).toEqual({});
    // No copy, no registries for an agent's tools (10b, G143): none of them is read.
    for (const op of ["registryGuids", "registryLibrary"]) {
      expect(readJSON((await shell.request({ op })) as Uint8Array)).toBe(null);
    }
    expect(
      readJSON((await shell.request({ op: "registryLibraryHistory", id: "x" })) as Uint8Array)
    ).toBe(null);
    expect(
      readJSON((await shell.request({ op: "registryRegisters", chip: "it8227e" })) as Uint8Array)
    ).toBe(null);
    // A read of the copy says there is none, in words a page shows: a Code panel restored at
    // launch puts them in its warning.
    const manifest = await writeAnalysis(server.store, moduleOf("x"), recipe, artifact());
    const none = "No analyses have been copied to this PC yet.";
    const digest = manifest.artifact.sha256.hex;
    await expect(shell.request({ op: "object", digest })).rejects.toThrow(none);
    // The artifact's refusal holds both its forms: the panel's words, then an agent's reason.
    expect(await refusalOf(shell.request({ op: "artifact", digest }))).toEqual({
      panel: none,
      agent: none,
    });
    // An agent's question of the index is told in its own words, in English.
    // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexQuery
    const asked = moduleOf("x").sha256.hex;
    await expect(
      shell.request({ op: "codeIndex", artifact: digest, module: asked, asked })
    ).rejects.toThrow(`The code index of module ${asked} could not be read: ${none}`);
    // A revision's code with no copy is one the store does not hold, said as the Code panel's
    // dump bar says it (G141).
    // @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionCode
    await expect(shell.request({ op: "revisionCode", digest, revision: 3 })).rejects.toThrow(
      /^The (server|analysis store on this PC) does not hold the code of revision r3\.$/
    );
    const restore = {
      op: "restoreCode",
      manifest: swiftJSONString(AnalysisManifest.encode(manifest)),
    };
    await expect(shell.request(restore)).rejects.toThrow(none);
    await shell.request({ op: "language", language: "ru" });
    await expect(shell.request(restore)).rejects.toThrow(
      "На этот ПК ещё не скопировано ни одного разбора."
    );
    // An agent is told in English whatever the interface's language: the reason alone for the
    // artifact, the whole sentence for the index.
    // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexQuery
    expect(await refusalOf(shell.request({ op: "artifact", digest }))).toEqual({
      panel: "На этот ПК ещё не скопировано ни одного разбора.",
      agent: none,
    });
    await expect(
      shell.request({ op: "codeIndex", artifact: digest, module: asked, asked })
    ).rejects.toThrow(`The code index of module ${asked} could not be read: ${none}`);
    // An object an agent's registry tool reads (an entry's review, its code): English too, where
    // the panel's `object` is refused in Russian.
    await expect(shell.request({ op: "object", digest })).rejects.toThrow(
      "На этот ПК ещё не скопировано ни одного разбора."
    );
    const agent = await shell.request({ op: "registryObject", digest }).then(
      () => "answered",
      (error: unknown) => (error as Error).message
    );
    expect(agent).toBe(none);
  });

  it("refuses a redirect, keeps the mirror readable, and copies again from the server", async () => {
    const { server, shell } = await setUp();
    const first = moduleOf("first");
    await writeAnalysis(server.store, first, recipe, artifact());
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const served = server.override;
    server.override = () => ({
      status: 307,
      bytes: async () => new Uint8Array(),
      chunks: async function* () {},
    });
    await shell.request({ op: "connect", serverAddress: ADDRESS });
    await until("the refusal", () => shell.status().state.kind === "refused");
    expect(shell.status().state).toEqual({
      kind: "refused",
      reason:
        "The server redirects to another address, and the token is not sent there. Enter the server's own address.",
    });
    expect(await shell.request({ op: "modules" })).toEqual([first.sha256.hex]);
    server.override = served;
    expect(await shell.request({ op: "connect", serverAddress: ADDRESS })).toEqual({ ok: true });
    await until("the connection", copied(shell));
    shell.close();
  });

  it("connects, serves the mirror's modules and objects, and never tells the token", async () => {
    const { server, token, shell, told, changed } = await setUp();
    const first = moduleOf("first");
    const manifest = await writeAnalysis(server.store, first, recipe, artifact());
    // A GPIO bit's package pin in the register registry, copied with the store (G141).
    const bits = [
      { lsb: 0, width: 1, name: "GPF0", pin: "85", package: "TQFP128", source: "boardview" },
    ];
    await server.store.mirrorRegisters(
      ECRegisterFile.make("it8227e", 1, {
        "0x00F01606": {
          current: {
            name: "GPIO_GPDRF",
            status: "firmware",
            by: "agent",
            at: "2026-12-01T00:00:00Z",
            changedIn: 1,
            bits,
          },
        },
      })
    );

    expect(await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET })).toEqual({
      ok: true,
    });
    expect(token.kept).toBe(CodeAnalysisLocation.keptText(ADDRESS, SECRET));
    await until("the connection", copied(shell));
    expect(shell.status()).toMatchObject({
      state: { kind: "connected", store: server.storeID },
      hasMirror: true,
    });
    expect(told.settings.at(-1)).toEqual({
      serverAddress: ADDRESS,
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: true,
      tokenAddress: ADDRESS,
      tokenCanBeKept: true,
    });
    expect(told.status.at(-1)?.state.kind).toBe("connected");
    expect(changed).toContain(undefined);

    expect(await shell.request({ op: "modules" })).toEqual([first.sha256.hex]);
    const served = await shell.request({ op: "module", module: first.sha256.hex });
    expect(served).toBeInstanceOf(Uint8Array);
    const decoded = ServedModule.decode(readJSON(served as Uint8Array), "$");
    expect(decoded.module.equals(first.sha256)).toBe(true);
    expect(decoded.manifests.map((each) => each.recipe.id)).toEqual([recipe.id]);

    // The pins of the ITE chip's package, as the page reads them.
    expect(readJSON((await shell.request({ op: "registerPins" })) as Uint8Array)).toEqual({
      GPF0: { pin: "85", source: "boardview" },
    });

    // The index in one answer: the usable manifests, for the page to index.
    const index = readJSON((await shell.request({ op: "index" })) as Uint8Array) as unknown[];
    expect(index.length).toBe(1);
    const shown = AnalysisManifest.decode(index[0], "$");
    expect(shown.module.sha256.equals(first.sha256)).toBe(true);
    expect(shown.module.size).toBe(first.size);

    const bytes = await shell.request({ op: "object", digest: manifest.artifact.sha256.hex });
    expect(SHA256Digest.of(bytes as Uint8Array).equals(manifest.artifact.sha256)).toBe(true);

    // The artifact a Code panel opens on, as text the page reads (G139).
    const opened = await shell.request({ op: "artifact", digest: manifest.artifact.sha256.hex });
    expect(CodeArtifact.fromData(opened as Uint8Array).functions.map((fn) => fn.name)).toEqual([
      "FUN_0",
    ]);
    await expect(shell.request({ op: "artifact", digest: "../x" })).rejects.toThrow(
      "Not a SHA-256 digest."
    );
    // One the store cannot give is refused in the words the Code panel's dump bar shows, never
    // the store's own text.
    // @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.analysisProblem
    expect(
      (
        await refusalOf(
          shell.request({ op: "artifact", digest: SHA256Digest.of(encodeUtf8("absent")).hex })
        )
      ).panel
    ).toBe("The server does not hold the code of this analysis.");
    // In Russian to the panel; to an agent the reason alone, in English (`agentIndexWords`).
    await shell.request({ op: "language", language: "ru" });
    const absentArtifact = SHA256Digest.of(encodeUtf8("absent")).hex;
    const refused = await refusalOf(shell.request({ op: "artifact", digest: absentArtifact }));
    expect(refused.panel).toBe("На сервере нет кода этого разбора.");
    expect(refused.agent).toBeDefined();
    expect(refused.agent).not.toBe("");
    expect(refused.agent).not.toMatch(/[А-Яа-яЁё]/);
    await shell.request({ op: "language", language: "en" });

    // An artifact with no code index: the Code panel is told in its words, an agent in its own —
    // the store with none, told apart only here, where the store is; and once there is one, the
    // record, its nodes and its parts.
    // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexQuery
    const indexOf = {
      op: "codeIndex",
      artifact: manifest.artifact.sha256.hex,
      module: first.sha256.hex,
    };
    await expect(shell.request(indexOf)).rejects.toThrow(
      /^No code index: the analysis server is older than this app\.$/
    );
    await expect(shell.request({ ...indexOf, asked: first.sha256.hex })).rejects.toThrow(
      new RegExp(
        `^The store has no code index of module ${first.sha256.hex}: an analysis server older ` +
          "than the index keeps none\\.$"
      )
    );
    await writeCodeIndex(server.store, manifest.artifact.sha256, first.sha256);
    const record = CodeIndexRecord.decode(
      readJSON((await shell.request({ ...indexOf, asked: first.sha256.hex })) as Uint8Array),
      "$"
    );
    expect(record.functions.length).toBe(1);
    const nodes = await shell.request({
      op: "codeIndexNodes",
      record: swiftJSONString(CodeIndexRecord.encode(record)),
      asked: first.sha256.hex,
    });
    expect(nodes).toBeInstanceOf(Uint8Array);
    const noPart = SHA256Digest.of(encodeUtf8("no part")).hex;
    await expect(
      shell.request({ op: "usageParts", names: [noPart], asked: first.sha256.hex })
    ).rejects.toThrow(
      new RegExp(`^The code index of module ${first.sha256.hex} could not be read: `)
    );

    // A revision's code, and with it the words to say should its text not decode; one the store
    // cannot give is refused in the dump bar's words (G141).
    // @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionCode
    const revisionCode = (await shell.request({
      op: "revisionCode",
      digest: manifest.artifact.sha256.hex,
      revision: 2,
    })) as { data: Uint8Array; whole: boolean; damaged: string };
    expect(revisionCode.whole).toBe(true);
    expect(CodeArtifact.fromData(revisionCode.data).functions[0]?.name).toBe("FUN_0");
    expect(revisionCode.damaged).toBe("The code of revision r2 on the server is damaged.");
    await expect(
      shell.request({
        op: "revisionCode",
        digest: SHA256Digest.of(encodeUtf8("absent")).hex,
        revision: 2,
      })
    ).rejects.toThrow(/^The server does not hold the code of revision r2\.$/);
    // Whether to fetch and the fetch, asked apart so the page tells a download from the read:
    // what the mirror holds is not fetched again; what the server lacks fails in the same words.
    expect(
      await shell.request({
        op: "revisionFetch",
        digest: manifest.artifact.sha256.hex,
        revision: 2,
        check: true,
      })
    ).toBe(false);
    const absent = SHA256Digest.of(encodeUtf8("absent")).hex;
    expect(
      await shell.request({ op: "revisionFetch", digest: absent, revision: 2, check: true })
    ).toBe(true);
    await expect(
      shell.request({ op: "revisionFetch", digest: absent, revision: 2, check: false })
    ).rejects.toThrow(/^The server does not hold the code of revision r2\.$/);

    // A saved Code panel read again from the mirror, its manifest and its artifact's text.
    const restored = (await shell.request({
      op: "restoreCode",
      manifest: swiftJSONString(AnalysisManifest.encode(manifest)),
    })) as { manifest: Uint8Array; artifact: Uint8Array };
    expect(AnalysisManifest.decode(readJSON(restored.manifest), "$").recipe.id).toBe(recipe.id);
    expect(CodeArtifact.fromData(restored.artifact).functions[0]?.name).toBe("FUN_0");
    await expect(shell.request({ op: "restoreCode", manifest: "{" })).rejects.toThrow(
      "Not a manifest."
    );

    // Nothing a page is told or answered holds the token, nor the mirror's path.
    const everything = JSON.stringify([
      told,
      changed,
      await shell.request({ op: "status" }),
      await shell.request({ op: "settings" }),
      readJSON((await shell.request({ op: "index" })) as Uint8Array),
    ]);
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain("/mirrors");
    shell.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTabShowsTheKeptTokenAndRemovesIt
  // @upstream-differs the shell's half: the token deleted, every page told it is gone, and the copy
  // read with no server asked; the tab's half is in codeAnalysisTab.test.tsx
  // @web-only an agent's registry tools read the copy where it is, refused in English
  it("answers an agent's registry tools from the copy", async () => {
    const { server, shell } = await setUp();
    const first = moduleOf("first");
    const stored = await writeAnalysis(server.store, first, recipe, artifact());
    await server.store.mirrorRegisters(
      ECRegisterFile.make("it8227e", 2, {
        "0x00F01606": {
          current: {
            name: "GPIO_GPDRF",
            status: "firmware",
            by: "agent",
            at: "2026-12-01T00:00:00Z",
            changedIn: 2,
          },
        },
      })
    );
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const told = async (request: Record<string, unknown>) =>
      readJSON((await shell.request(request)) as Uint8Array);

    const registers = ECRegisterFile.decode(
      await told({ op: "registryRegisters", chip: "it8227e" }),
      "$"
    );
    expect(ECRegisterFile.stamp(registers)).toBe("it8227e@2");
    expect(Object.keys(registers.registers)).toEqual(["0x00F01606"]);
    expect(GuidRegistry.decode(await told({ op: "registryGuids" }), "$").entries).toEqual({});
    expect(LibraryIndex.decode(await told({ op: "registryLibrary" }), "$").entries).toEqual({});
    // A mirror copies the index alone: no history.
    expect(await told({ op: "registryLibraryHistory", id: "20-aa-bb" })).toBe(null);

    // A refusal an agent reads is in English whatever the interface's language.
    await shell.request({ op: "language", language: "ru" });
    const english = await shell.request({ op: "registryLibraryHistory", id: "../x" }).then(
      () => "answered",
      (error: unknown) => (error as Error).message
    );
    expect(english).not.toMatch(/[А-Яа-я]/);
    expect(english.length).toBeGreaterThan(0);
    // A name no store holds is refused as the argument it is, not as a failure of the copy.
    await expect(shell.request({ op: "registryLibraryHistory", id: "../x" })).rejects.toThrow(
      /^The registry has no entry \.\.\/x: `library_registry` without `id` lists them\.$/
    );
    await expect(shell.request({ op: "registryRegisters", chip: "../x" })).rejects.toThrow(
      /^No register registry for chip \.\.\/x: known are /
    );
    // The objects an agent's registry tool reads are refused in English too (`registryObject`),
    // where the Code panel's `object` says it in the interface's language.
    const absent = SHA256Digest.of(encodeUtf8("not held")).hex;
    const agent = await shell.request({ op: "registryObject", digest: absent }).then(
      () => "answered",
      (error: unknown) => (error as Error).message
    );
    expect(agent).not.toBe("answered");
    expect(agent).not.toMatch(/[А-Яа-я]/);
    expect(
      await shell.request({ op: "registryObject", digest: stored.artifact.sha256.hex })
    ).toBeInstanceOf(Uint8Array);
    await expect(shell.request({ op: "registryRegisters" })).rejects.toThrow("Not a chip.");
    await expect(shell.request({ op: "registryLibraryHistory" })).rejects.toThrow(
      "Not an entry's id."
    );
    shell.close();
  });

  // @web-only the token kept with its address (G151)
  it("says a token is kept, for Remove Token…, when it was kept for another address", async () => {
    const { settings, token, shell } = await setUp();
    settings.server = "http://old:8080";
    token.kept = CodeAnalysisLocation.keptText(ADDRESS, SECRET);
    expect(await shell.request({ op: "settings" })).toEqual({
      serverAddress: "http://old:8080",
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: true,
      tokenAddress: ADDRESS,
      tokenCanBeKept: true,
    });
    await shell.start();
    expect(shell.status().state).toEqual({
      kind: "refused",
      reason:
        "The token on this PC was given for another address. Enter the token for this server.",
    });
    shell.close();
  });

  it("removes the token, disconnects, and reads the copy it has", async () => {
    const { server, token, shell, told } = await setUp();
    const first = moduleOf("first");
    const manifest = await writeAnalysis(server.store, first, recipe, artifact());
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const bytes = await shell.request({ op: "object", digest: manifest.artifact.sha256.hex });

    expect(await shell.request({ op: "removeToken" })).toEqual({ ok: true });
    expect(token.kept).toBeUndefined();
    expect(told.settings.at(-1)).toEqual({
      serverAddress: ADDRESS,
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: false,
      tokenCanBeKept: true,
    });
    expect(shell.status()).toMatchObject({ state: { kind: "local" }, hasMirror: true });
    const asked = server.requests.length;
    expect(await shell.request({ op: "modules" })).toEqual([first.sha256.hex]);
    expect(await shell.request({ op: "object", digest: manifest.artifact.sha256.hex })).toEqual(
      bytes
    );
    await expect(
      shell.request({ op: "object", digest: manifest.module.sha256.hex })
    ).rejects.toThrow();
    expect(server.requests.length).toBe(asked); // no server is asked
    // Removing it again is no error.
    expect(await shell.request({ op: "removeToken" })).toEqual({ ok: true });
  });

  it("refuses an address that is not one, no token, and a token the system cannot encrypt", async () => {
    const { token, settings, shell } = await setUp();
    const address = await shell.request({
      op: "connect",
      serverAddress: "not an address",
      token: SECRET,
    });
    expect(address).toEqual({
      ok: false,
      refusal: "address",
      message: "The server's address is not of the form http://host:port.",
    });
    expect(token.kept).toBeUndefined();

    // No token entered and none kept: Connect asks for one instead of trying without.
    expect(await shell.request({ op: "connect", serverAddress: ADDRESS, token: "" })).toEqual({
      ok: false,
      refusal: "token",
      message: "Enter the server's token.",
    });
    expect(await shell.request({ op: "connect", serverAddress: ADDRESS })).toMatchObject({
      refusal: "token",
    });
    expect(shell.status().state).toEqual({ kind: "local" });

    token.encryption = false;
    const refused = await shell.request({
      op: "connect",
      serverAddress: ADDRESS,
      token: SECRET,
    });
    expect(refused).toEqual({
      ok: false,
      refusal: "tokenNotKept",
      message: "The system offers no encryption to keep the token with.",
    });
    expect(token.kept).toBeUndefined();
    expect(settings.server).toBe("");
    expect(await shell.request({ op: "settings" })).toMatchObject({
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: false,
      tokenCanBeKept: false,
    });
  });

  it("answers only the questions it knows", async () => {
    const { shell } = await setUp();
    await expect(shell.request({ op: "token" })).rejects.toThrow("Not a request.");
    await expect(shell.request("status")).rejects.toThrow("Not a request.");
    await expect(shell.request({ op: "object", digest: "../../etc" })).rejects.toThrow(
      "Not a SHA-256 digest."
    );
    expect(await shell.request({ op: "connect", serverAddress: 7 })).toMatchObject({
      ok: false,
      refusal: "other",
    });
    expect(
      await shell.request({ op: "connect", serverAddress: ADDRESS, token: ["a"] })
    ).toMatchObject({ ok: false, refusal: "other" });
    expect(await shell.request({ op: "choose", choice: ADDRESS })).toMatchObject({ ok: false });
  });

  it("keeps its files under the shell's own folder", () => {
    expect(codeAnalysisPaths("C:/Users/bench/AppData/Roaming/ByteRipper")).toEqual({
      mirrorsRoot: "C:/Users/bench/AppData/Roaming/ByteRipper/Analysis Mirrors",
      tokenFile: "C:/Users/bench/AppData/Roaming/ByteRipper/Analysis Server/token.sealed",
      byteRipperTokenFile:
        "C:/Users/bench/AppData/Roaming/ByteRipper/Analysis Server/token-byteripper.sealed",
      settingsFile: "C:/Users/bench/AppData/Roaming/ByteRipper/code-analysis.json",
      reviewKitRoot: "C:/Users/bench/AppData/Roaming/ByteRipper/Review Kit",
    });
  });

  // @web-only a failure of the disk is told to a page in general words; the path goes to the log
  it("tells a page nothing of the mirror's path when the disk fails", async () => {
    const files = new FailingFiles();
    const logged: string[] = [];
    const { server, token, shell, told } = await setUp({
      files,
      log: (text) => logged.push(text),
    });
    const first = moduleOf("first");
    const manifest = await writeAnalysis(server.store, first, recipe, artifact());

    files.failWrites = true;
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the failure", () => shell.status().state.kind === "unreachable");
    expect(shell.status().state).toEqual({
      kind: "unreachable",
      reason: "The copy of the analyses on this PC could not be read or written.",
    });
    expect(logged.join("\n")).toContain("/mirrors/store-one/");

    // Connected after all, an object that cannot be read is refused in the same words.
    files.failWrites = false;
    shell.close();
    await shell.start();
    await until("the connection", copied(shell));
    files.failObjectReads = true;
    const refused = await shell
      .request({ op: "object", digest: manifest.artifact.sha256.hex })
      .catch((error: unknown) => error);
    expect((refused as Error).message).toBe(
      "The copy of the analyses on this PC could not be read or written."
    );

    // A token that cannot be kept for a reason of the disk: refused without its path.
    token.write = async () => {
      throw new Error("ENOTDIR: not a directory, mkdir '/userData/Analysis Server'");
    };
    const choice = await shell.request({
      op: "connect",
      serverAddress: ADDRESS,
      token: "another",
    });
    expect(choice).toEqual({
      ok: false,
      refusal: "other",
      message: "The token could not be kept on this PC.",
    });
    // Nor removed: its own words, not the mirror's.
    token.remove = async () => {
      throw new Error("EACCES: permission denied, unlink '/userData/Analysis Server/token.sealed'");
    };
    const removal = await shell.request({ op: "removeToken" });
    expect(removal).toEqual({
      ok: false,
      refusal: "other",
      message: "The token could not be removed from this PC.",
    });

    const everything = JSON.stringify([told, choice, removal, String(refused), shell.status()]);
    expect(everything).not.toContain("/mirrors");
    expect(everything).not.toContain("/userData");
    expect(logged.join("\n")).toContain("/userData/Analysis Server");
    shell.close();
  });

  // @web-only a registry index that cannot be read is told to a page and to an agent in general
  // words; its path goes to the log
  it("tells a page and an agent nothing of the mirror's path when the registry is damaged", async () => {
    const files = new FailingFiles();
    const logged: string[] = [];
    const { server, shell } = await setUp({ files, log: (text) => logged.push(text) });
    const stored = await writeAnalysis(server.store, moduleOf("first"), recipe, artifact());
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    // An entry's object the disk will not give: the same general words, the path to the log.
    files.failObjectReads = true;
    const object = await shell
      .request({ op: "registryObject", digest: stored.artifact.sha256.hex })
      .catch((error: unknown) => error);
    expect((object as Error).message).toBe(
      "The copy of the analyses on this PC could not be read or written."
    );
    expect(logged.join("\n")).toMatch(
      /an agent's registry question failed: .*\/mirrors\/store-one\/objects\//u
    );
    files.failObjectReads = false;
    await files.write("/mirrors/store-one/library/index.json", encodeUtf8("damaged"));
    const page = await shell.request({ op: "libraryIndex" }).catch((error: unknown) => error);
    const agent = await shell.request({ op: "registryLibrary" }).catch((error: unknown) => error);
    for (const answer of [page, agent]) {
      expect(answer).toBeInstanceOf(Error);
      expect((answer as Error).message).toBe(
        "The copy of the analyses on this PC could not be read or written."
      );
      expect((answer as Error).message).not.toContain("/mirrors/");
    }
    const log = logged.join("\n");
    expect(log).toContain("/mirrors/store-one/library/index.json cannot be read: ");
    // The path once in each line, the reason after it.
    const lines = logged.filter((line) => line.includes("library/index.json"));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line.split("/mirrors/store-one/library/index.json").length - 1).toBe(1);
    }
    shell.close();
  });

  // @web-only the reasons are said in the page's language, and the state is told again in it
  it("says its reasons in the language the page tells it", async () => {
    const { shell, told } = await setUp();
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: "wrong" });
    await until("the refusal", () => shell.status().state.kind === "refused");
    expect(shell.status().state).toEqual({
      kind: "refused",
      reason: "The server does not accept the token.",
    });
    await shell.request({ op: "language", language: "ru" });
    const russian = "Сервер не принимает токен.";
    expect(shell.status().state).toEqual({ kind: "refused", reason: russian });
    expect(told.status.at(-1)?.state).toEqual({ kind: "refused", reason: russian });
    await shell.request({ op: "language", language: "en" });
    expect(shell.status().state).toMatchObject({ reason: "The server does not accept the token." });
    await expect(shell.request({ op: "language", language: "fr" })).rejects.toThrow(
      "Not a language."
    );
    await expect(shell.request({ op: "language", language: "../ru" })).rejects.toThrow(
      "Not a language."
    );
    shell.close();
  });

  // @web-only the shell hands the store Node's codec, and every store of the process uses it
  it("puts the codec the shell hands it in force", async () => {
    const used = { inflate: 0, deflate: 0, sha256: 0, crc32: 0 };
    const { server, shell } = await setUp({
      codec: {
        inflateRaw: (data, limit) => {
          used.inflate += 1;
          return PURE_STORE_CODEC.inflateRaw(data, limit);
        },
        deflateRaw: (data) => {
          used.deflate += 1;
          return PURE_STORE_CODEC.deflateRaw(data);
        },
        sha256: (data) => {
          used.sha256 += 1;
          return PURE_STORE_CODEC.sha256(data);
        },
        crc32: (data) => {
          used.crc32 += 1;
          return PURE_STORE_CODEC.crc32(data);
        },
      },
    });
    const manifest = await writeAnalysis(server.store, moduleOf("first"), recipe, artifact());
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const before = { ...used };
    const bytes = await shell.request({ op: "object", digest: manifest.artifact.sha256.hex });
    expect(SHA256Digest.of(bytes as Uint8Array).equals(manifest.artifact.sha256)).toBe(true);

    // The artifact a Code panel opens on, as text the page reads (G139).
    const opened = await shell.request({ op: "artifact", digest: manifest.artifact.sha256.hex });
    expect(CodeArtifact.fromData(opened as Uint8Array).functions.map((fn) => fn.name)).toEqual([
      "FUN_0",
    ]);
    await expect(shell.request({ op: "artifact", digest: "../x" })).rejects.toThrow(
      "Not a SHA-256 digest."
    );
    expect(used.inflate).toBeGreaterThan(before.inflate);
    expect(used.deflate).toBeGreaterThan(before.deflate);
    expect(used.sha256).toBeGreaterThan(before.sha256);
    expect(used.crc32).toBeGreaterThan(before.crc32);
    shell.close();
  });
});

// An agent reads a module's code a few functions at a time, each read a request of its own: the
// store's root is parsed once for them, though the shell opens a store for every request.
// @web-only upstream's agent reads the whole artifact at once
describe("the reads of one artifact's functions", () => {
  it("parse its root once, through the shell's requests", async () => {
    const { server, shell } = await setUp();
    const first = moduleOf("first");
    const manifest = await writeAnalysis(server.store, first, recipe, artifact());
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const digest = manifest.artifact.sha256.hex;
    const parsed = vi.spyOn(PartedObject, "functions");
    try {
      for (let read = 0; read < 10; read++) {
        await shell.request({ op: "functions", digest, entries: ["0x0"] });
      }
      expect(parsed).toHaveBeenCalledTimes(1);
    } finally {
      parsed.mockRestore();
      shell.close();
    }
  });
});

describe("a saved Code panel read again from the store", () => {
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testACodePanelComesBackAtTheLatestReading
  // @upstream-differs the store's half alone, as the shell's main process answers `restoreCode`
  it("answers the analysis as the store holds it now, else the saved one, else refuses", async () => {
    installStoreCodec(PURE_STORE_CODEC);
    const store = await ContentStore.open(new MemoryStoreFiles(), "/store");
    const module = moduleOf("restored");
    const saved = await writeAnalysis(store, module, recipe, artifact(), {
      reading: { project: "p", rev: 24 },
    });
    // Published again while the app was closed, under the same recipe.
    const later = sortedJSON({
      script_version: 4,
      ghidra: "12.1.2",
      functions: [{ entry: "0x0", name: "SecStartup", instructions: [] }],
      strings: [],
      post_codes: [],
      status_code_calls: [],
    });
    await writeAnalysis(store, module, recipe, later, { reading: { project: "p", rev: 25 } });
    const now = await restoredAnalysis(store, saved);
    expect(now.manifest.reading?.rev).toBe(25);
    expect(CodeArtifact.fromData(now.artifact).functions[0]?.name).toBe("SecStartup");

    // A later reading under another recipe is followed there.
    const newer = { ...recipe, id: "code-v4-ghidra-12.2.0", ghidra: "12.2.0" };
    await writeAnalysis(store, module, newer, artifact(), { reading: { project: "p", rev: 26 } });
    expect((await restoredAnalysis(store, saved)).manifest.recipe.id).toBe(newer.id);

    // Nothing of it in the store: neither the current nor the saved analysis reads.
    const gone = {
      ...saved,
      module: moduleOf("gone"),
      artifact: { ...saved.artifact, sha256: SHA256Digest.of(encodeUtf8("none")) },
    };
    await expect(restoredAnalysis(store, gone)).rejects.toThrow();
  });

  // A server that did not answer is asked once in a restore, for the analysis itself and for a
  // later revision of one this machine holds.
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testARestoreAsksASilentServerOnce
  // @upstream-differs the store's half alone, as the shell's main process answers `restoreCode`
  it("asks a silent server once in a restore", async () => {
    installStoreCodec(PURE_STORE_CODEC);
    const files = new MemoryStoreFiles();
    const root = "/silent";
    const store = await ContentStore.open(files, root);
    const module = moduleOf("CpuPei");
    const named = (name: string) =>
      sortedJSON({
        script_version: 4,
        ghidra: "12.1.2",
        functions: [{ entry: "0x0", name, instructions: [{ address: "0x0", text: "NOP" }] }],
        strings: [],
        post_codes: [],
        status_code_calls: [],
      });
    const first = await writeAnalysis(store, module, recipe, named("entry"), {
      reading: { project: "p", rev: 1 },
    });
    let calls = 0;
    ContentStore.registerObjectSource(async () => {
      calls += 1;
      throw new RemoteStoreFailure({ kind: "unreachable", text: "no answer" });
    }, root);
    try {
      // A later revision the mirror lists and does not hold: the one it holds opens.
      const newer = { ...recipe, id: "code-v5-ghidra-12.1.2", exporter: 5 };
      const later = await writeAnalysis(store, module, newer, named("later"), {
        reading: { project: "p", rev: 2 },
      });
      await files.remove(store.objectURL(later.artifact.sha256));
      const silence = new ServerSilence();
      for (let again = 0; again < 2; again++) {
        const opened = await restoredAnalysis(await ContentStore.open(files, root), first, silence);
        expect(CodeArtifact.fromData(opened.artifact).functions[0]?.name).toBe("entry");
      }
      expect(calls, "the second screen did not ask").toBe(1);

      // Nothing here: refused, as a server that did not answer, and the panel may come back.
      await files.remove(store.objectURL(first.artifact.sha256));
      const second = new ServerSilence();
      for (let again = 0; again < 2; again++) {
        const failure = await restoredAnalysis(await ContentStore.open(files, root), first, second)
          .then(() => undefined)
          .catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(RemoteStoreFailure);
        expect((failure as RemoteStoreFailure).reason.kind).toBe("unreachable");
      }
      expect(calls, "one more, for the whole of the second restore").toBe(2);
    } finally {
      ContentStore.registerObjectSource(undefined, root);
    }
  });
});

/**
 * `code_query`'s `live` asked of the server's Ghidra in the main process (stage 10e): a page told
 * the answer alone, its question ended by its own cancel, its window's closing, and a change of
 * the server or its token.
 *
 * @web-only the shell's IPC surface over upstream's `CurrentGhidraBackend`
 */
describe("the server's Ghidra, asked by a page", () => {
  afterEach(() => {
    forgetCatalogues();
    installStoreCodec();
  });

  const MODULE = moduleOf("live").sha256.hex;

  /** A shell connected to the stand-in, whose `live/` route `live` answers. */
  async function connected(
    live: (request: StoreRequestOf) => StoreResponse | undefined,
    prepare?: (server: StandInServer) => Promise<unknown>
  ) {
    const logged: string[] = [];
    const set = await setUp({ log: (line) => logged.push(line) });
    await prepare?.(set.server);
    const cas = set.server.override;
    set.server.override = (request) =>
      request.url.includes("/ghidra/v1/") ? live(request) : cas?.(request);
    await set.shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(set.shell));
    return { ...set, logged };
  }

  const ghidraCalls = (server: StandInServer) =>
    server.requests.filter((one) => one.url.includes("/ghidra/v1/"));

  it("answers whether an owner has the module open, and what it holds", async () => {
    let body = '{"live":true,"unpublished_writes":true}';
    const { shell, server } = await connected(() => answer(200, body));
    expect(await shell.request({ op: "ghidraLive", module: MODULE })).toBe(true);
    body = '{"live":true}';
    expect(await shell.request({ op: "ghidraLive", module: MODULE })).toBe(false);
    body = '{"live":false}';
    expect(await shell.request({ op: "ghidraLive", module: MODULE })).toBe(null);
    const [asked] = ghidraCalls(server);
    expect(asked?.url).toBe(`${ADDRESS}/ghidra/v1/live/${MODULE}`);
    expect(asked?.headers).toEqual({ Authorization: `Bearer ${SECRET}` });
    // A server older than the route: refused, unknown rather than "not open".
    body = "";
    server.override = (request) =>
      request.url.includes("/ghidra/v1/") ? answer(404, '{"error":"no such route"}') : undefined;
    await expect(shell.request({ op: "ghidraLive", module: MODULE })).rejects.toThrow(
      "no such route"
    );
    await expect(shell.request({ op: "ghidraLive", module: "x" })).rejects.toThrow(
      "Not a SHA-256 digest."
    );
    shell.close();
  });

  /** What the server says of its catalogue, its boards given. */
  const catalogue = (boards: unknown[], next: string | null = null, version = 1): string =>
    JSON.stringify({
      catalogue_version: version,
      boards,
      unknown: { mechanical: 1, partial: 0, complete: 0 },
      next,
    });
  const boardOf = (id: string) => ({ id, board: id, title: id, model: null, firmware: [] });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.client
  it("reads the catalogue to its last page for a page, the token kept here", async () => {
    const pages = [catalogue([boardOf("b1")], "gen.1"), catalogue([boardOf("b2")])];
    const { shell, server, logged } = await connected(() => answer(200, pages.shift() ?? ""));
    const read = await shell.request({ op: "catalog", ask: "overview", call: "c1" }, "page-1");
    expect(read).toMatchObject({
      ok: true,
      value: { boards: [{ id: "b1" }, { id: "b2" }], unknown: { mechanical: 1 } },
    });
    expect(ghidraCalls(server).length).toBe(2);
    expect(ghidraCalls(server)[0]?.headers.Authorization).toBe(`Bearer ${SECRET}`);
    // The value crosses to a page as it is: plain data, with nothing of the server's in it.
    expect(JSON.parse(JSON.stringify(read))).toEqual(read);
    expect(JSON.stringify([read, logged])).not.toContain(SECRET);
    shell.close();
  });

  it("asks for a firmware's modules and for the unknown ones", async () => {
    const row = {
      module: MODULE,
      name: "PchInit",
      readiness: "partial",
      kind: null,
      revision: 2,
    };
    const { shell, server } = await connected((request) => {
      const asked = readJSON(request.body as Uint8Array) as {
        unknown?: boolean;
        firmware?: string;
      };
      return answer(
        200,
        JSON.stringify({
          catalogue_version: 1,
          next: null,
          ...(asked.unknown === true
            ? { modules: [row] }
            : {
                firmware: {
                  id: asked.firmware,
                  profile: "uefi",
                  counts: { mechanical: 0, partial: 1, complete: 0 },
                  modules: [row, { ...row, name: "Second" }],
                },
              }),
        })
      );
    });
    expect(await shell.request({ op: "catalog", ask: "firmware", id: "fw/1 é" })).toMatchObject({
      ok: true,
      value: [{ module: MODULE, name: "PchInit", readiness: 1, revision: 2 }, { name: "Second" }],
    });
    expect(await shell.request({ op: "catalog", ask: "unknown" })).toMatchObject({
      ok: true,
      value: [{ name: "PchInit" }],
    });
    // Nothing goes out for a question of another form.
    const before = ghidraCalls(server).length;
    for (const wrong of [
      { ask: "everything" },
      { ask: "firmware" },
      { ask: "firmware", id: 7 },
      { ask: "firmware", id: "x".repeat(1025) },
      { ask: "overview", call: 7 },
    ]) {
      await expect(shell.request({ op: "catalog", ...wrong })).rejects.toThrow(/^Not a /);
    }
    expect(ghidraCalls(server).length).toBe(before);
    shell.close();
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showCard
  it("answers a module's card: where it is listed, whether it opens, its description", async () => {
    const links = [
      { firmware: { id: "fw1" } },
      { firmware: { id: "fw2" } },
      { firmware: { id: "fw1" } },
    ];
    const { shell, server, logged } = await connected(
      () => answer(200, JSON.stringify({ catalogue_version: 1, links, next: null })),
      async ({ store }) => {
        const description = await store.putObject(encodeUtf8("# Live"));
        await writeAnalysis(store, moduleOf("live"), recipe, artifact(), {
          reading: { rev: 1, description },
        });
      }
    );
    const listed = await shell.request({ op: "catalog", ask: "module", id: MODULE, call: "c1" });
    expect(listed).toEqual({ ok: true, value: ["fw1", "fw2"] });
    expect(readJSON(ghidraCalls(server)[0]?.body as Uint8Array)).toMatchObject({ module: MODULE });
    const state = () => shell.request({ op: "catalogModule", module: MODULE, call: "c2" });
    // The server is asked for the bytes it alone could keep.
    expect(await state()).toEqual({
      opens: "noBytes",
      description: DescriptionTexts.make("# Live"),
    });
    expect(server.requests.some((one) => one.method === "HEAD" && one.url.endsWith(MODULE))).toBe(
      true
    );
    await server.store.putObject(encodeUtf8("live"));
    expect(await shell.request({ op: "catalogDescription", module: MODULE })).toEqual(
      DescriptionTexts.make("# Live")
    );
    expect(
      await shell.request({
        op: "descriptionTexts",
        module: MODULE,
        description: SHA256Digest.of(encodeUtf8("# Live")).hex,
        asking: true,
      })
    ).toEqual(DescriptionTexts.make("# Live"));
    const read = await state();
    expect(read).toEqual({ opens: "ready", description: DescriptionTexts.make("# Live") });
    expect(
      await shell.request({ op: "catalogModule", module: moduleOf("other").sha256.hex })
    ).toEqual({ opens: "noAnalysis" });
    expect(JSON.stringify([listed, read, logged])).not.toContain(SECRET);
    for (const wrong of [
      { op: "catalogModule", module: "../x" },
      { op: "catalogDescription", module: "../x" },
      { op: "descriptionTexts", module: MODULE, description: "../x", asking: false },
      { op: "catalogModule" },
      { op: "catalog", ask: "module", id: "x" },
    ]) {
      await expect(shell.request(wrong)).rejects.toThrow("Not a SHA-256 digest.");
    }
    shell.close();
  });

  // @web-only upstream's tab waits for the list itself, untested (`AnalysisServerViewController.showCard`)
  it("answers for a module once the list it is in has been copied", async () => {
    const { shell, server } = await setUp();
    await writeAnalysis(server.store, moduleOf("live"), recipe, artifact());
    await server.store.putObject(encodeUtf8("live"));
    let go: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      go = resolve;
    });
    const transport = server.override;
    const served = await server.transport({
      method: "GET",
      url: "https://analysis.example/cas/v1/analyses",
      headers: { Authorization: `Bearer ${SECRET}` },
      timeout: 1,
    });
    server.override = (request) =>
      request.url.endsWith("/analyses")
        ? { ...served, bytes: () => held.then(() => served.bytes()) }
        : transport?.(request);
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the copying", () => shell.status().copyingList === true);
    expect(shell.status().state.kind).toBe("connected");
    const answers: string[] = [];
    const state = shell.request({ op: "catalogModule", module: MODULE });
    const opened = shell.request({ op: "openCatalogModule", module: MODULE });
    void state.then(() => answers.push("state"));
    void opened.then(() => answers.push("opened"));
    await until("a while", () => true);
    expect(answers).toEqual([]);
    go();
    expect(await state).toMatchObject({ opens: "ready" });
    expect(await opened).toMatchObject({ ok: true });
    expect(shell.status()).not.toHaveProperty("copyingList");
    shell.close();
  });

  // @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.load
  it("reads a module to open it with no dump, or says why not, by kind", async () => {
    let published: AnalysisManifest | undefined;
    const { shell, server, logged } = await connected(
      () => answer(200, "{}"),
      async ({ store }) => {
        published = await writeAnalysis(store, moduleOf("live"), recipe, artifact());
      }
    );
    const open = (module: string) => shell.request({ op: "openCatalogModule", module, call: "c" });
    expect(await open(MODULE)).toEqual({ ok: false, failure: { kind: "noBytes" } });
    await server.store.putObject(encodeUtf8("live"));
    const read = (await open(MODULE)) as {
      ok: boolean;
      manifest: Uint8Array;
      artifact: Uint8Array;
      bytes: Uint8Array;
    };
    expect(read.ok).toBe(true);
    expect(readJSON(read.manifest)).toMatchObject({ module: { sha256: MODULE } });
    // The code as a panel is shown it: a function's instructions are read as it is opened.
    expect(readJSON(read.artifact)).toMatchObject({ functions: [{ entry: "0x0", name: "FUN_0" }] });
    expect(read.bytes).toEqual(encodeUtf8("live"));
    expect(await open(moduleOf("other").sha256.hex)).toEqual({
      ok: false,
      failure: { kind: "noAnalysis" },
    });
    // A disk's words name the mirror's folder: the log's, not the page's.
    const body = vi.spyOn(ContentStore.prototype, "artifactDataToShow");
    body.mockRejectedValueOnce(new Error("EACCES: /mirror/objects"));
    expect(await open(MODULE)).toEqual({
      ok: false,
      failure: { kind: "unreadable", message: codeAnalysisPublicError(new Error("any")) },
    });
    body.mockRestore();
    expect(logged.join("\n")).toContain("EACCES: /mirror/objects");
    expect(published).toBeDefined();
    expect(JSON.stringify([read, logged])).not.toContain(SECRET);
    await expect(open("../x")).rejects.toThrow("Not a SHA-256 digest.");
    shell.close();
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.read
  it("reads a kept panel's module and analysis again, fetching what is not here", async () => {
    let kept: AnalysisManifest | undefined;
    const { shell, logged } = await connected(
      () => undefined,
      async ({ store }) => {
        kept = await writeAnalysis(store, moduleOf("live"), recipe, artifact());
        await store.putObject(encodeUtf8("live"));
      }
    );
    if (kept === undefined) throw new Error("nothing written");
    const manifest = swiftJSONString(AnalysisManifest.encode(kept));
    const read = (module: string, given: unknown) =>
      shell.request({ op: "restoreCatalogPanel", module, manifest: given });
    const found = (await read(MODULE, manifest)) as Extract<CatalogPanelAnswer, { atHand: true }>;
    expect(found).toMatchObject({ atHand: true, wasHere: false, mayComeBack: false });
    expect(found.bytes).toEqual(encodeUtf8("live"));
    expect(readJSON(found.analysis?.manifest ?? new Uint8Array())).toMatchObject({
      module: { sha256: MODULE },
    });
    expect(await read(MODULE, manifest)).toMatchObject({ wasHere: true });
    // A record that does not read: the bytes alone, and nothing to wait for.
    const bare = { atHand: true, bytes: encodeUtf8("live"), wasHere: true, mayComeBack: false };
    expect(await read(MODULE, "{")).toEqual(bare);
    expect(await read(MODULE, 7)).toEqual(bare);
    expect(await read(moduleOf("other").sha256.hex, manifest)).toEqual({ atHand: false });
    await expect(read("../x", manifest)).rejects.toThrow("Not a SHA-256 digest.");
    expect(JSON.stringify([found, logged])).not.toContain(SECRET);
    shell.close();
  });

  it("has no kept panel at hand with no store at all", async () => {
    const { shell } = await setUp();
    expect(
      await shell.request({ op: "restoreCatalogPanel", module: MODULE, manifest: "{}" })
    ).toEqual({ atHand: false });
    shell.close();
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.failure
  it("tells why the catalogue could not be read by kind, never with the token", async () => {
    let status = 404;
    let body = "";
    const { shell, logged } = await connected(() => answer(status, body));
    const failure = async () => {
      const read = (await shell.request({ op: "catalog", ask: "overview" })) as {
        failure: { kind: string; message?: string };
      };
      return read.failure;
    };
    body = '{"error":"no such route"}';
    expect(await failure()).toEqual({ kind: "noCatalogue" });
    for (const code of ["no_firmware", "no_board_node"]) {
      body = JSON.stringify({ error: "gone", code });
      expect(await failure()).toEqual({ kind: "gone" });
    }
    body = '{"error":"no such module","code":"no_module"}';
    expect(await failure()).toEqual({ kind: "other", message: "no such module" });
    // A right the token lacks, in the server's words; what a server echoes of the token is cut.
    status = 403;
    body = JSON.stringify({ error: `this token ${SECRET} lacks a right`, rights: ["code.read"] });
    const refused = await failure();
    expect(refused).toMatchObject({ kind: "other", refusesToken: true });
    expect(refused.message).toContain("lacks a right");
    expect(JSON.stringify([refused, logged])).not.toContain(SECRET);
    status = 200;
    body = catalogue([], null, 2);
    expect(await failure()).toEqual({ kind: "otherVersion", serverIsNewer: true });
    body = catalogue([], null, 0);
    expect(await failure()).toEqual({ kind: "otherVersion", serverIsNewer: false });
    // An answer that is no catalogue: the place in it, not the words for the copy on the disk.
    body = '{"catalogue_version":1,"boards":[{"id":"b1"}]}';
    expect((await failure()).message).toContain("catalogue.boards[0].board");
    body = JSON.stringify({
      catalogue_version: 1,
      modules: [{ module: "0".repeat(64), name: "M", readiness: SECRET }],
    });
    const odd = await failure();
    expect(odd.message).toContain("no readiness");
    // Not JSON at all: an engine's words would quote a piece of it, the token's start with it.
    body = `${SECRET} is not json`;
    expect(await failure()).toEqual({ kind: "other", message: "the answer is not JSON" });
    expect(JSON.stringify([odd, logged])).not.toContain(SECRET.slice(0, 6));
    shell.close();
  });

  it("starts a catalogue that changed between two pages again, once", async () => {
    const stale = () => answer(409, '{"error":"the catalogue changed","code":"stale_page"}');
    const first = () => answer(200, catalogue([boardOf("b1")], "gen.1"));
    const steps = [first, stale, first, () => answer(200, catalogue([boardOf("b2")]))];
    const { shell, server } = await connected(() => steps.shift()?.() ?? stale());
    expect(await shell.request({ op: "catalog", ask: "overview" })).toMatchObject({
      ok: true,
      value: { boards: [{ id: "b1" }, { id: "b2" }] },
    });
    expect(ghidraCalls(server).length).toBe(4);
    expect(await shell.request({ op: "catalog", ask: "overview" })).toMatchObject({
      ok: false,
      failure: { kind: "other", message: "the catalogue changed" },
    });
    shell.close();
  });

  it("ends a read of the catalogue its page withdraws, saying nothing", async () => {
    const { shell, server } = await connected((request) => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    }));
    const ask = (page: string) =>
      shell.request({ op: "catalog", ask: "overview", call: "c1" }, page);
    const read = ask("page-1");
    const gone = ask("page-2");
    await until("the questions", () => ghidraCalls(server).length === 2);
    await shell.request({ op: "cancel", call: "c1" }, "page-1");
    // Refused, not answered with a failure the tab would show.
    await expect(read).rejects.toThrow();
    shell.callerGone("page-2");
    await expect(gone).rejects.toThrow();
    shell.close();
  });

  it("refuses the question while no server is named", async () => {
    const { shell } = await setUp();
    await shell.start();
    await expect(shell.request({ op: "ghidraLive", module: MODULE })).rejects.toThrow(
      "Modules are reviewed on an analysis server, and this PC is connected to none"
    );
    shell.close();
  });

  it("ends a question its page withdraws, or whose page has gone, and no other", async () => {
    const { shell, server } = await connected((request) => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    }));
    const one = shell.request({ op: "ghidraLive", module: MODULE, call: "c1" }, "page-1");
    const other = shell.request({ op: "ghidraLive", module: MODULE, call: "c1" }, "page-2");
    const gone = shell.request({ op: "ghidraLive", module: MODULE, call: "c2" }, "page-3");
    await until("the questions", () => ghidraCalls(server).length === 3);
    expect(await shell.request({ op: "cancel", call: "c1" }, "page-1")).toBe(undefined);
    await expect(one).rejects.toThrow();
    shell.callerGone("page-3");
    await expect(gone).rejects.toThrow();
    // The other page's question of the same name still waits.
    let settled = false;
    other.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 1000; turn++) await Promise.resolve();
    expect(settled).toBe(false);
    shell.close();
    await expect(other).rejects.toThrow("The call was stopped: the app is closing.");
  });

  it("ends the questions that wait when the server or its token changes", async () => {
    const { shell, server } = await connected((request) => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    }));
    const waiting = shell.request({ op: "ghidraLive", module: MODULE });
    await until("the question", () => ghidraCalls(server).length === 1);
    await shell.request({ op: "connect", serverAddress: "http://other:8080", token: SECRET });
    await expect(waiting).rejects.toThrow(
      "The call was stopped: the analysis server or its token changed in Settings ▸ Code Analysis."
    );
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    const signedOut = shell.request({ op: "ghidraLive", module: MODULE });
    await until("the question", () => ghidraCalls(server).length === 2);
    await shell.request({ op: "removeToken" });
    await expect(signedOut).rejects.toThrow("The call was stopped");
    shell.close();
  });

  /** Whether `promise` is still waiting after the microtasks have run out. */
  async function stillWaiting(promise: Promise<unknown>): Promise<boolean> {
    let settled = false;
    promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 1000; turn++) await Promise.resolve();
    return !settled;
  }

  it("tells a question stopped while it connects in the shell's words, a write that nothing was sent", async () => {
    // A server that does not answer: the connection is never made, until the call is withdrawn.
    const { shell, server } = await connected(
      (request) =>
        new Promise<never>((_, reject) =>
          request.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("connecting"), { notSent: true }))
          )
        ) as unknown as StoreResponse
    );
    const asked = shell.request({ op: "ghidraLive", module: MODULE });
    const write = shell.ghidra.takeModule(SHA256Digest.fromHex(MODULE) as SHA256Digest);
    await until("the questions", () => ghidraCalls(server).length === 2);
    await shell.request({ op: "removeToken" });
    await expect(asked).rejects.toThrow(
      /^The call was stopped: the analysis server or its token changed in Settings ▸ Code Analysis\.$/
    );
    await expect(write).rejects.toThrow(
      "The call was stopped: the analysis server or its token changed in Settings ▸ Code Analysis. The call was not sent: nothing on the server changed."
    );
    shell.close();
  });

  it("ends a question that waits for the token, read as one with the server", async () => {
    const { shell, token, server } = await connected(() => answer(200, '{"live":false}'));
    token.read = () => new Promise<never>(() => undefined);
    const withdrawn = shell.request({ op: "ghidraLive", module: MODULE, call: "c9" }, "page-9");
    const write = shell.ghidra.takeModule(SHA256Digest.fromHex(MODULE) as SHA256Digest);
    for (let turn = 0; turn < 1000; turn++) await Promise.resolve();
    expect(await shell.request({ op: "cancel", call: "c9" }, "page-9")).toBe(undefined);
    await expect(withdrawn).rejects.toThrow();
    shell.close();
    await expect(write).rejects.toThrow(
      "The call was stopped: the app is closing. The call was not sent: nothing on the server changed."
    );
    expect(ghidraCalls(server)).toEqual([]);
  });

  it("ends no question for a change refused, or one that changes nothing", async () => {
    const { shell } = await connected((request) => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    }));
    const waiting = shell.request({ op: "ghidraLive", module: MODULE });
    expect(await shell.request({ op: "connect", serverAddress: "nonsense" })).toMatchObject({
      ok: false,
      refusal: "address",
    });
    expect(await shell.request({ op: "connect", serverAddress: ADDRESS })).toEqual({ ok: true });
    expect(
      await shell.request({ op: "connect", serverAddress: ADDRESS, token: ` ${SECRET} ` })
    ).toEqual({ ok: true });
    expect(await stillWaiting(waiting)).toBe(true);
    shell.close();
    await expect(waiting).rejects.toThrow("The call was stopped: the app is closing.");
  });

  it("ends the questions when the server refuses the token (401), not for a right lacking (403)", async () => {
    const { shell, server } = await connected((request) => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {},
    }));
    const waiting = shell.request({ op: "ghidraLive", module: MODULE });
    let refusal = 403;
    server.override = (request) =>
      request.url.includes("/ghidra/v1/")
        ? {
            status: 200,
            bytes: () => untilAborted(request.signal),
            chunks: async function* () {},
          }
        : answer(refusal, '{"error":"no"}');
    await shell.request({ op: "connect", serverAddress: ADDRESS });
    await until("the refusal", () => shell.status().state.kind === "refused");
    expect(await stillWaiting(waiting)).toBe(true);
    refusal = 401;
    await shell.request({ op: "connect", serverAddress: ADDRESS });
    await expect(waiting).rejects.toThrow(
      "The call was stopped: the analysis server no longer takes this PC's token."
    );
    shell.close();
  });

  it("changes the server and its token as one: neither server ever sees the other's token", async () => {
    const OTHER = "http://other:8080";
    const OTHER_TOKEN = "the-other-token-5678";
    const set = await setUp();
    const { shell, server, token } = set;
    server.token = undefined;
    const owner = (url: string): string => (url.startsWith(OTHER) ? OTHER_TOKEN : SECRET);
    server.override = (request) => {
      if (request.headers.Authorization !== `Bearer ${owner(request.url)}`) {
        return answer(401, '{"error":"not this server\'s token"}');
      }
      const path = request.url.replace(/^.*\/cas\/v1\//u, "").split("?")[0];
      const hangs = request.url.includes("/ghidra/v1/")
        ? !request.url.startsWith(OTHER)
        : path === "changes";
      if (hangs) {
        return {
          status: 200,
          bytes: () => untilAborted(request.signal),
          chunks: async function* () {},
        };
      }
      return request.url.includes("/ghidra/v1/") ? answer(200, '{"live":false}') : undefined;
    };
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(shell));
    const waiting = shell.request({ op: "ghidraLive", module: MODULE });
    await until("the question", () => ghidraCalls(server).length === 1);
    // The token is written, and read back slowly: the address is not yet the other's.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = token.read.bind(token);
    let written = false;
    const write = token.write.bind(token);
    token.write = async (given) => {
      await write(given);
      written = true;
    };
    token.read = async () => {
      if (written) await gate;
      return read();
    };
    const connecting = shell.request({ op: "connect", serverAddress: OTHER, token: OTHER_TOKEN });
    // Told before anything changed: the question to the first server ends.
    await expect(waiting).rejects.toThrow("The call was stopped");
    await until("the token written", () => written);
    const during = [
      shell.request({ op: "ghidraLive", module: MODULE }),
      shell.request({ op: "ghidraLive", module: MODULE }),
    ];
    for (let turn = 0; turn < 1000; turn++) await Promise.resolve();
    release();
    expect(await connecting).toEqual({ ok: true });
    expect(await Promise.all(during)).toEqual([null, null]);
    expect(ghidraCalls(server).filter((one) => one.url.startsWith(OTHER))).toHaveLength(2);
    for (const request of server.requests) {
      expect(request.headers.Authorization).toBe(`Bearer ${owner(request.url)}`);
    }
    shell.close();
  });

  it("refuses an address fetch cannot be sent to, and a token no header can carry", async () => {
    const { shell, settings, token, server } = await setUp();
    await shell.start();
    for (const address of [
      "http://ann:pw@stub.invalid:8080",
      "http://ann@stub.invalid:8080",
      "http://ann:SECRETPW/w@127.0.0.1",
      "http://ann:SEC#RET@127.0.0.1:8080",
      "http://stub:port",
      "http://stub:99999",
    ]) {
      expect(await shell.request({ op: "connect", serverAddress: address, token: SECRET })).toEqual(
        {
          ok: false,
          refusal: "address",
          message: "The server's address is not of the form http://host:port.",
        }
      );
    }
    for (const odd of ["CANARY-TOKEN\nX", "CANARY\u0000TOKEN", "CANARY-\u20ACTOKEN"]) {
      expect(await shell.request({ op: "connect", serverAddress: ADDRESS, token: odd })).toEqual({
        ok: false,
        refusal: "token",
        message: "The token holds characters a request cannot carry.",
      });
    }
    // Trimmed as upstream trims, a token with a line break at its end is taken.
    expect(
      await shell.request({ op: "connect", serverAddress: ADDRESS, token: `${SECRET}\n` })
    ).toEqual({ ok: true });
    expect(token.kept).toBe(CodeAnalysisLocation.keptText(ADDRESS, SECRET));
    expect(settings.server).toBe(ADDRESS);
    expect(server.requests.every((request) => request.url.startsWith(ADDRESS))).toBe(true);
    shell.close();
  });

  it("tells no page or log a token already kept, nor an address's user and password", async () => {
    // A token an earlier build kept alone, and one kept with its address that a header cannot
    // carry.
    const odd = "CANARY-TOKEN\u0007X";
    for (const kept of [
      { address: "https://ann:SECRETPW@stub.invalid:8080", token: SECRET, text: SECRET },
      { address: ADDRESS, token: odd, text: CodeAnalysisLocation.keptText(ADDRESS, odd) },
    ]) {
      const logged: string[] = [];
      const set = await setUp({ log: (line) => logged.push(line) });
      set.settings.server = kept.address;
      set.token.kept = kept.text;
      set.server.override = (request) => {
        throw new TypeError(
          `Headers.append: "${request.headers.Authorization}" is an invalid header value; ` +
            `cannot be constructed from a URL that includes credentials: ${kept.address}/x`
        );
      };
      const told: unknown[] = [];
      const ask = (request: Record<string, unknown>) =>
        set.shell.request(request).then(
          (value) => told.push(value),
          (error: Error) => told.push(error.message)
        );
      await set.shell.start();
      await until("the attempt", () => set.shell.status().state.kind === "unreachable");
      await ask({ op: "ghidraLive", module: MODULE });
      await ask({ op: "status" });
      logged.push(
        set.shell.redact(`a whole failure: ${String(told[0])} ${kept.address} ${kept.token}`)
      );
      const everything = JSON.stringify([told, logged, set.told.status, set.shell.status()]);
      expect(everything).not.toContain("CANARY-TOKEN");
      expect(everything).not.toContain(SECRET);
      expect(everything).not.toContain("SECRETPW");
      expect(everything).not.toContain("ann:");
      expect(everything).toContain("[token]");
      expect(JSON.stringify(set.told.settings)).not.toContain(SECRET);
      set.shell.close();
    }
  });
});

type StoreRequestOf = Parameters<StandInServer["transport"]>[0];

describe("whether Settings ▸ Code Analysis shows the review agents", () => {
  afterEach(() => {
    forgetCatalogues();
    installStoreCodec();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWhenTheReviewAgentsShow
  it("shows them only while connected, with a kit fetched now that has the role", () => {
    const connected: CodeAnalysisState = { kind: "connected", store: "s" };
    expect(showsReviewAgents(connected, true, true)).toBe(true);
    // A kept copy is not a right the token has now.
    expect(showsReviewAgents(connected, false, true)).toBe(false);
    // An older server's kit has no such role.
    expect(showsReviewAgents(connected, true, false)).toBe(false);
    expect(showsReviewAgents(connected, undefined, false)).toBe(false);
    expect(showsReviewAgents({ kind: "unreachable", reason: "x" }, true, true)).toBe(false);
    expect(showsReviewAgents({ kind: "local" }, true, true)).toBe(false);
  });

  /** The disk, in memory: a folder per server, each replaced whole. */
  class MemoryKitDisk implements ReviewKitDisk {
    readonly folders = new Map<string, Map<string, Uint8Array>>();
    async read(server: string, path: string): Promise<Uint8Array | undefined> {
      return this.folders.get(server)?.get(path);
    }
    async replace(server: string, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
      this.folders.set(server, new Map(files));
    }
  }

  const WITH_ROLE = new ReviewKit(
    new Map([
      ["review-roles/roles/review.md", "Review · {{mac}}"],
      ["ghidra-review/SKILL.md", "# Rules"],
    ])
  );
  const OLDER = new ReviewKit(new Map([["ghidra-review/SKILL.md", "# Rules"]]));

  /** A shell connected to the stand-in, whose kit routes `kit` answers. */
  async function connected() {
    const route: { kit: ReviewKit | "refused" | "away" | "waits" } = { kit: WITH_ROLE };
    const set = await setUp({ reviewKit: new MemoryKitDisk() });
    const cas = set.server.override;
    set.server.override = (request) => {
      const path = request.url.match(/\/ghidra\/v1\/kit(?:\/(.*))?$/u);
      if (path === null) return cas?.(request);
      const kit = route.kit;
      if (kit === "refused") {
        return answer(403, '{"error":"The token lacks the ghidra.use right."}');
      }
      if (kit === "away") return answer(503, '{"error":"no host"}');
      if (kit === "waits") {
        return {
          status: 200,
          bytes: () => untilAborted(request.signal),
          chunks: async function* () {},
        };
      }
      if (path[1] === undefined) {
        return answer(
          200,
          JSON.stringify({ version: kit.manifest.version, files: kit.manifest.files })
        );
      }
      return answer(200, kit.texts.get(decodeURIComponent(path[1])) ?? "");
    };
    await set.shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(set.shell));
    const kitCalls = () =>
      set.server.requests.filter((one) => one.url.endsWith("/ghidra/v1/kit")).length;
    return { ...set, route, kitCalls };
  }

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheReviewAgentsShowWhenTheServerGivesTheirRoles
  it("asks the server again each time, and says whether its kit gives this token the role", async () => {
    const { shell, server, route, kitCalls } = await connected();
    expect(await shell.request({ op: "reviewAgents" })).toBe(true);
    expect(kitCalls()).toBe(1);

    // The token without the right: the copy kept is no right the token has now.
    route.kit = "refused";
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);
    expect(kitCalls()).toBe(2);

    // Asked again within the minute, the server is asked again (`current(force: true)`).
    route.kit = WITH_ROLE;
    expect(await shell.request({ op: "reviewAgents" })).toBe(true);
    expect(kitCalls()).toBe(3);

    // The server away: the copy is offered to the agents, but no review is started.
    route.kit = "away";
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);

    // A level that gives no review is offered no kit, and none is asked for.
    route.kit = WITH_ROLE;
    const asked = kitCalls();
    server.agentTools = "reading";
    expect(shell.status()).not.toHaveProperty("withholdsModules");
    server.givesModules = false;
    const heard: CodeAnalysisStatus[] = [];
    shell.subscribe({ status: (status) => heard.push(status) });
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the level", () => shell.status().agentAccess.kind === "told");
    await until("the connection", copied(shell));
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);
    expect(kitCalls()).toBe(asked);
    // What the server keeps back a page is told with the state.
    expect(shell.status().withholdsModules).toBe(true);
    expect(heard.filter((each) => each.state.kind === "connected").at(-1)?.withholdsModules).toBe(
      true
    );
    server.givesModules = undefined;
    server.agentTools = undefined;
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("a server that does not say", () => shell.status().agentAccess.kind === "earlier");
    await until("the connection", copied(shell));

    // An older server's kit has no such role.
    route.kit = OLDER;
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);

    // No review with the analyses on this PC, and nothing asked of the server.
    route.kit = WITH_ROLE;
    await shell.request({ op: "removeToken" });
    const before = kitCalls();
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);
    expect(kitCalls()).toBe(before);
    shell.close();
  });

  it("answers false without a kit's disk, and never with the kit, the address or the token", async () => {
    const set = await setUp();
    await set.shell.request({ op: "connect", serverAddress: ADDRESS, token: SECRET });
    await until("the connection", copied(set.shell));
    expect(await set.shell.request({ op: "reviewAgents" })).toBe(false);
    set.shell.close();
    const { shell } = await connected();
    const told = JSON.stringify(await shell.request({ op: "reviewAgents" }));
    expect(told).toBe("true");
    await expect(shell.request({ op: "reviewAgents", call: 7 })).rejects.toThrow("Not a call.");
    shell.close();
  });

  it("asks nothing of the server while it is not connected", async () => {
    const { shell, server, kitCalls } = await connected();
    await shell.request({ op: "connect", serverAddress: ADDRESS, token: "not-the-token" });
    await until("the refusal", () => shell.status().state.kind === "refused");
    const before = kitCalls();
    expect(await shell.request({ op: "reviewAgents" })).toBe(false);
    expect(kitCalls()).toBe(before);
    expect(server.requests.length).toBeGreaterThan(0);
    shell.close();
  });

  it("ends a question its page withdraws", async () => {
    const { shell, route, server } = await connected();
    route.kit = "waits";
    const asked = shell.request({ op: "reviewAgents", call: "r1" }, "page-1");
    await until("the fetch", () =>
      server.requests.some((one) => one.url.endsWith("/ghidra/v1/kit"))
    );
    await shell.request({ op: "cancel", call: "r1" }, "page-1");
    await expect(asked).rejects.toThrow();
    shell.close();
  });
});
