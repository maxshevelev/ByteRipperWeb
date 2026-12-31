/**
 * What the store's tests share: a store in memory, and the store's files written as the server
 * writes them, where upstream's tests call the server's write path to set a store up.
 */

import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { CodeUsageNames, CodeUsagePart, CodeUsages } from "@/core/codeAnalysis/codeUsages";
import { ArtifactStats, CodeIndexNodes, ContentStore } from "@/core/codeAnalysis/contentStore";
import { ECRegisterChipSummary, ECRegisterFile } from "@/core/codeAnalysis/ecRegisterRegistry";
import { type Encoded, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  type AnalysisReading,
  type AnalysisRecipe,
  CodeAnalysisSchema,
  type ModuleIdentity,
  ReviewHistory as ReviewHistories,
  type ReviewHistory,
  type ReviewRevision,
  SHA256Digest,
  Timestamps,
} from "@/core/codeAnalysis/models";
import type { StoreRequest, StoreResponse, StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { type ServedModule, ServedStoreProtocol } from "@/core/codeAnalysis/servedStoreProtocol";
import { ServedTranslations, TranslationList } from "@/core/codeAnalysis/servedTranslations";
import { joinPath, MemoryStoreFiles, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { encodeUtf8 } from "@/core/text/utf";

/** A store at `root` in a file system of its own, or in `files`. */
export async function memoryStore(
  root = "/store",
  files = new MemoryStoreFiles()
): Promise<ContentStore> {
  return ContentStore.open(files, root);
}

/** `JSONSerialization.data(withJSONObject:options: .sortedKeys)` of plain JSON. */
export function sortedJSON(value: unknown): Uint8Array {
  return encodeUtf8(swiftJSONString(value as never, { sortedKeys: true }));
}

/**
 * The manifest `putAnalysis` writes for an artifact over no other — its object kept, its counts
 * taken from it — written into the store as the server writes it: the analysis the server holds.
 *
 * @web-only stands in for upstream's `ContentStore.putAnalysis`, which is the server's: the app
 * never writes a store, so a test writes the files the server would have written
 */
export async function writeAnalysis(
  store: ContentStore,
  module: ModuleIdentity,
  recipe: AnalysisRecipe,
  artifact: Uint8Array,
  options: { reading?: AnalysisReading; analyzedAt?: string } = {}
): Promise<AnalysisManifest> {
  const digest = await store.putObject(artifact);
  const manifest: AnalysisManifest = {
    schema: CodeAnalysisSchema.current,
    module,
    recipe,
    artifact: { sha256: digest, size: artifact.length, mediaType: "application/json" },
    source: {},
    analyzedAt: options.analyzedAt ?? Timestamps.now(),
    stats: ArtifactStats.count(artifact),
    reading: options.reading,
  };
  const key = AnalysisManifest.key(manifest);
  if (key === undefined) throw new Error(`${recipe.id} is not a recipe name`);
  await store.atomicWrite(
    ContentStore.encode(AnalysisManifest.encode(manifest)),
    store.manifestURL(key)
  );
  return manifest;
}

/**
 * A module's review history written as the server's `recordRevision` leaves it.
 *
 * @web-only stands in for upstream's `ContentStore.recordRevision`, which is the server's
 */
export async function writeHistory(
  store: ContentStore,
  module: SHA256Digest,
  revisions: readonly ReviewRevision[]
): Promise<ReviewHistory> {
  const history: ReviewHistory = { schema: 1, module, revisions };
  await store.atomicWrite(
    ContentStore.encode(ReviewHistories.encode(history)),
    store.reviewHistoryURL(module)
  );
  return history;
}

/** A digest of text. */
export const digestOf = (text: string): SHA256Digest => SHA256Digest.of(encodeUtf8(text));

/**
 * The code index the server makes for an artifact of `module`, written into the store as the
 * server writes it: the nodes and their usages, a usages object for each function, and the record.
 *
 * @web-only stands in for upstream's `ContentStore.makeCodeIndex`, which is the server's; the
 * nodes are made without the module's bytes. The
 * name a function's usages are kept under is the hash of its entry and its C, where upstream's
 * `usageKey` also reads the spans: a test that makes no two functions of one C needs no more
 */
export async function writeCodeIndex(
  store: ContentStore,
  digest: SHA256Digest,
  module: SHA256Digest
): Promise<CodeIndexRecord> {
  const artifact = CodeArtifact.fromData(await store.object(digest));
  // The module's bytes are read only through a layout of them, which these tests never hold.
  const nodes = CodeNodes.of(artifact);
  const names = CodeUsageNames.of(artifact, nodes);
  const nodesObject = await store.putObject(
    sortedJSON(
      CodeIndexNodes.encode({
        version: CodeIndexRecord.currentVersion,
        nodes,
        usages: CodeUsages.partOfNodes(nodes, names),
      })
    )
  );
  const functions = [];
  for (const fn of artifact.functions) {
    const usages = await store.putObject(
      sortedJSON(CodeUsagePart.encode(CodeUsages.partOfFunction(fn)))
    );
    const key = digestOf(`${fn.entry.description}\u0000${fn.c ?? ""}`);
    await store.atomicWrite(
      encodeUtf8(usages.hex),
      joinPath(store.indexesURL, "functions", key.hex)
    );
    functions.push({ entry: fn.entry, usages });
  }
  const record: CodeIndexRecord = {
    version: CodeIndexRecord.currentVersion,
    nodesText: CodeIndexRecord.currentNodesText,
    artifact: digest,
    module: (await store.hasModuleBytes(module)) ? module : undefined,
    registry: await store.registryState(),
    functions,
    nodes: nodesObject,
  };
  await store.atomicWrite(
    sortedJSON(CodeIndexRecord.encode(record)),
    joinPath(store.indexesURL, "artifacts", `${digest.hex}.json`)
  );
  return record;
}

/** An answer of the stand-in server: a status and a body, or a body that comes in chunks. */
export function answer(
  status: number,
  body: Uint8Array | string = new Uint8Array(),
  chunks?: () => AsyncIterable<Uint8Array>
): StoreResponse {
  const bytes = typeof body === "string" ? encodeUtf8(body) : body;
  return {
    status,
    bytes: async () => bytes,
    chunks:
      chunks ??
      async function* () {
        yield bytes;
      },
  };
}

/**
 * A served store in memory: `/cas/v1` answered from a `ContentStore`, as `byteripper-server
 * --cas` answers it from its directory. Its identity, epoch and sequence number are set by the
 * test, and so is the next answer of the change feed.
 *
 * @web-only stands in for upstream's `CASService` and the `URLProtocol` stub its tests install:
 * the client's tests reach no network
 */
export class StandInServer {
  storeID = "store-one";
  epoch = "epoch-one";
  seq = 0;
  /** What `changes` answers next; the store unchanged when undefined. */
  changes: Encoded | undefined;
  /** The GUID registry served; the server predates it when undefined. */
  guids: Encoded | undefined;
  /** The confirmed translations served; the server predates them when undefined. */
  translations: readonly ServedTranslations[] | undefined;
  /** A token the server asks for; any request passes when undefined. */
  token: string | undefined;
  /** The level `hello` says an agent has; a server that predates the word when undefined. */
  agentTools: string | undefined;
  /** Whether `hello` says modules are given; a server that predates the word when undefined. */
  givesModules: boolean | undefined;
  /** Objects answered with other bytes than their own, by hex. */
  readonly corrupt = new Set<string>();
  /** Every request, in order. */
  readonly requests: StoreRequest[] = [];
  /** Answers before the routes: a test's refusal or silence. */
  override: ((request: StoreRequest) => StoreResponse | undefined) | undefined;

  readonly store: ContentStore;

  constructor(store: ContentStore) {
    this.store = store;
  }

  static async make(): Promise<StandInServer> {
    return new StandInServer(await memoryStore("/served"));
  }

  readonly transport: StoreTransport = async (request) => {
    this.requests.push(request);
    const overridden = this.override?.(request);
    if (overridden !== undefined) return overridden;
    if (this.token !== undefined && request.headers.Authorization !== `Bearer ${this.token}`) {
      return answer(401, '{"error":"the token is not one this server accepts"}');
    }
    const [path = ""] = request.url.replace(/^.*\/cas\/v1\//u, "").split("?");
    const names = path.split("/");
    const json = (value: Encoded): StoreResponse => answer(200, sortedJSON(value));
    const missing = answer(404, '{"error":"no such thing"}');
    const digest = SHA256Digest.fromHex(names[1] ?? "");
    try {
      switch (names[0]) {
        case "hello":
          return json({
            protocol: 1,
            store: this.storeID,
            epoch: this.epoch,
            seq: this.seq,
            agent_tools: this.agentTools,
            gives_modules: this.givesModules,
          });
        case "analyses": {
          if (digest !== undefined) return json(servedJSON(await this.store.served(digest)));
          const modules = [];
          for (const module of await this.store.modules())
            modules.push(servedJSON(await this.store.served(module)));
          return json({ modules });
        }
        case "changes": {
          const changes = this.changes ?? {
            store: this.storeID,
            epoch: this.epoch,
            seq: this.seq,
            modules: [],
            resync: false,
          };
          this.changes = undefined;
          return json(changes);
        }
        case "guids":
          return this.guids === undefined ? missing : json(this.guids);
        case "translations": {
          const served = this.translations;
          if (served === undefined) return missing;
          if (digest === undefined) {
            return json(
              TranslationList.encode({
                modules: served.map(({ module, languages }) => ({
                  module,
                  languages: new Map(
                    [...languages].map(([code, language]) => [
                      code,
                      {
                        ...language,
                        sections: new Map(
                          [...language.sections].map(([name, { source }]) => [name, { source }])
                        ),
                      },
                    ])
                  ),
                })),
              })
            );
          }
          const one = served.find((each) => each.module.equals(digest));
          return json(ServedTranslations.encode(one ?? { module: digest, languages: new Map() }));
        }
        case "registers": {
          const chips = await this.store.registerChips();
          if (names[1] === undefined) {
            return json(
              (await this.store.registerSummaries()).map((each) =>
                ECRegisterChipSummary.encode(each)
              )
            );
          }
          if (!chips.includes(names[1])) return missing;
          return json(ECRegisterFile.encode(await this.store.registerFile(names[1])));
        }
        case "objects": {
          if (names[1] === "parts") return answer(200, await this.frames(request));
          if (digest === undefined || !(await this.store.hasObject(digest))) return missing;
          if (names[2] === "root") {
            const root = await this.store.objectRoot(digest);
            return root === undefined ? missing : answer(200, root);
          }
          if (names[2] === "index") {
            // The record the test made beforehand (`writeCodeIndex`), as the server keeps it.
            const record = await this.store.files.read(
              joinPath(this.store.indexesURL, "artifacts", `${digest.hex}.json`)
            );
            return record === undefined ? missing : answer(200, record);
          }
          if (names[2] !== undefined) return missing;
          if (this.corrupt.has(digest.hex)) return answer(200, "not the object");
          return answer(200, await this.store.object(digest));
        }
        default:
          return missing;
      }
    } catch (error) {
      return answer(500, sortedJSON({ error: error instanceof Error ? error.message : "" }));
    }
  };

  /** `objects/parts`: a frame for each name asked, empty for an object the store lacks. */
  private async frames(request: StoreRequest): Promise<Uint8Array> {
    const asked = ServedStoreProtocol.parts.decode(readJSON(request.body ?? new Uint8Array()), "$");
    const chunks: Uint8Array[] = [];
    for (const name of asked.sha256) {
      const file = (await this.store.hasObject(name))
        ? await this.store.gzippedObject(name)
        : new Uint8Array();
      const head = new Uint8Array(72);
      head.set(encodeUtf8(name.hex), 0);
      new DataView(head.buffer).setBigUint64(64, BigInt(file.length));
      chunks.push(head, file);
    }
    const whole = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      whole.set(chunk, at);
      at += chunk.length;
    }
    return whole;
  }
}

/** A served module as the server writes it. */
export function servedJSON(module: ServedModule): Encoded {
  return {
    module: module.module.encode(),
    manifests: module.manifests.map((manifest) => AnalysisManifest.encode(manifest)),
    history: module.history === undefined ? undefined : ReviewHistories.encode(module.history),
  };
}

/**
 * The shell's own disk (`desktop/codeAnalysis.cjs`'s `nodeStoreFiles`), for the tests that read a
 * real store a person names in the environment, as upstream's read one by its path. Required at
 * run time: the core's type-check knows no Node.
 *
 * @web-only upstream's tests open a store by its URL on the disk
 */
export async function diskStoreFiles(): Promise<StoreFiles> {
  const loaded = (await import(
    /* @vite-ignore */ "../../../desktop/codeAnalysis.cjs" as string
  )) as { nodeStoreFiles?: () => StoreFiles; default?: { nodeStoreFiles: () => StoreFiles } };
  const make = loaded.nodeStoreFiles ?? loaded.default?.nodeStoreFiles;
  if (make === undefined) throw new Error("desktop/codeAnalysis.cjs has no nodeStoreFiles");
  return make();
}

/** A variable of the environment the tests run in; nothing where it is unset. */
export const environment = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name];

/** A path from the environment the core's `/`-separated way. */
export const slashedPath = (path: string): string => path.replaceAll("\\", "/");

/** Writes a line to the test's output, as upstream's `print`. */
export const print = (...parts: readonly unknown[]): void =>
  (globalThis as { console?: { log(...parts: readonly unknown[]): void } }).console?.log(...parts);

/** Milliseconds from an arbitrary start, for the real-store tests' timings. */
export const milliseconds = (): number =>
  (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();
