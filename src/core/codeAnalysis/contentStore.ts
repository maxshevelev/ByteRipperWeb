import { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { decodingOneFunction } from "@/core/codeAnalysis/codeArtifactOneFunction";
import type { CodeIndexRecord as CodeIndexRecordValue } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { CodeUsagePart, CodeUsages } from "@/core/codeAnalysis/codeUsages";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import {
  ECRegisterChip,
  type ECRegisterChipSummary,
  ECRegisterFile,
} from "@/core/codeAnalysis/ecRegisterRegistry";
import { CodeAnalysisError, CodeArtifactError } from "@/core/codeAnalysis/errors";
import type { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import {
  DecodingError,
  type Encoded,
  Keyed,
  type Read,
  readInt,
  readJSON,
  swiftJSONString,
} from "@/core/codeAnalysis/json";
import { LibraryHistory, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import { functionsThroughRegistry, throughRegistry } from "@/core/codeAnalysis/libraryView";
import {
  AnalysisKey,
  AnalysisManifest,
  AnalysisReading,
  AnalysisStats,
  type GarbageReport,
  ReviewHistory,
  ReviewRevision,
  SafeName,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { ModuleRecords, reviewDisplaysIn, reviewTypesIn } from "@/core/codeAnalysis/moduleRecords";
import {
  Gzip,
  type PartedIndexEntry,
  PartedObject,
  type PartedPart,
} from "@/core/codeAnalysis/partedObject";
import type { ServedModule } from "@/core/codeAnalysis/servedStoreProtocol";
import {
  ServedLanguage,
  ServedTranslations,
  TranslationList,
} from "@/core/codeAnalysis/servedTranslations";
import {
  deletingLastPathComponent,
  isPortableName,
  joinPath,
  lastPathComponent,
  type StoreFiles,
} from "@/core/codeAnalysis/storeFiles";
import { compareStrings, trimWhitespacesAndNewlines } from "@/core/codeAnalysis/swiftStrings";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

// The core reads no platform's types: the timers it keeps a cache with, as `agentHost` declares them.
declare const setTimeout: (callback: () => void, ms?: number) => unknown;
declare const clearTimeout: (timer: unknown) => void;

/**
 * Where a missing object comes from, when the store is a mirror of a served one: asked for the
 * bytes, which the store checks against the hash and keeps before it returns them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.ObjectSource
 * @upstream-differs asynchronous: it reaches the network from the main process
 */
export type ObjectSource = (digest: SHA256Digest) => Promise<Uint8Array>;

/**
 * How a mirror takes a cut artifact piece by piece: its root, undefined when the server has none
 * to give and the object comes whole from `ObjectSource`; objects by name as gzip files, each
 * already checked against its name; and an artifact's code index record as the server keeps it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource.init
 * @upstream-differs asynchronous, as `ObjectSource` is; the files come as a `Map` keyed by hex
 */
export interface PartSource {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource.root */
  readonly root: (digest: SHA256Digest) => Promise<Uint8Array | undefined>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource.files */
  readonly files: (names: readonly SHA256Digest[]) => Promise<ReadonlyMap<string, Uint8Array>>;
  /**
   * An artifact's code index record, as the server keeps it — made there when it lacks it;
   * undefined from a server that keeps none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource.index
   */
  readonly index?:
    | ((artifact: SHA256Digest, module: SHA256Digest) => Promise<Uint8Array | undefined>)
    | undefined;
  /**
   * A module's confirmed translations; undefined where there is no server to ask.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.PartSource.translations
   */
  readonly translations?: ((module: SHA256Digest) => Promise<ServedTranslations>) | undefined;
}

/**
 * What keeps a mirror's collection apart from the reads that fetch into it: a read that fetches
 * holds it shared, a collection holds it alone. A collection decides what to keep from what is on
 * disk, then deletes the rest; a fetch landing between the two would be deleted as an orphan, or
 * its parts would, and the read that made it would find them gone.
 *
 * A collection comes first: once one is asked for, no read starts until it has run, and it
 * starts as soon as the reads under way end — reads that keep coming cannot hold it off. A read
 * never takes the gate inside another: the store takes it once, where a read that fetches starts
 * (`object`, `fetchRoot`, `fetchParts`, `codeIndex`), and what those call within it fetches
 * without taking it again, so a read cannot wait on a collection that waits on it.
 *
 * @web-only upstream's mirror is an actor whose collection runs on a struct copy with no source,
 * and its file locks (`withLock`) keep a collection from a write; here the shell's main process
 * serves several windows' reads at once, and a page's read interleaves with a collection at every
 * await
 */
export class StoreGate {
  private readers = 0;
  /** Collections asked for and not yet done: while there is one, no read starts. */
  private collections = 0;
  private readonly waiting: (() => void)[] = [];
  /** The collections in order: one at a time. */
  private queue: Promise<void> = Promise.resolve();

  private wake(): void {
    for (const resume of this.waiting.splice(0)) resume();
  }

  private pause(): Promise<void> {
    return new Promise<void>((resume) => this.waiting.push(resume));
  }

  /** Runs `work` alongside other reads, never while a collection is asked for or runs. */
  async shared<T>(work: () => Promise<T>): Promise<T> {
    while (this.collections > 0) await this.pause();
    this.readers += 1;
    try {
      return await work();
    } finally {
      this.readers -= 1;
      if (this.readers === 0) this.wake();
    }
  }

  /** Runs `work` alone: once the reads under way end, before any read asked for meanwhile. */
  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    this.collections += 1;
    const previous = this.queue;
    let done = (): void => undefined;
    this.queue = new Promise<void>((resolve) => {
      done = resolve;
    });
    try {
      await previous;
      while (this.readers > 0) await this.pause();
      return await work();
    } finally {
      this.collections -= 1;
      done();
      this.wake();
    }
  }
}

/**
 * The nodes of a revision and their usages, as one object.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.init
 */
export interface CodeIndexNodes {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.nodes */
  readonly nodes: CodeNodes;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.usages */
  readonly usages: CodeUsagePart;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes */
export const CodeIndexNodes = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      version: c.decode("version", readInt),
      nodes: c.decode("nodes", CodeNodes.decode),
      usages: c.decode("usages", CodeUsagePart.decode),
    };
  }) as Read<CodeIndexNodes>,

  encode(nodes: CodeIndexNodes): Encoded {
    return {
      version: nodes.version,
      nodes: CodeNodes.encode(nodes.nodes),
      usages: CodeUsagePart.encode(nodes.usages),
    };
  },
};

/**
 * The functions whose C this revision reads differently from the revision before it, as
 * entries; undefined when the history did not work it out.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+ChangedFunctions.swift#ReviewRevision.changedEntries
 */
export function changedEntries(revision: ReviewRevision): Set<bigint> | undefined {
  if (revision.changedFunctions === undefined) return undefined;
  const entries = new Set<bigint>();
  for (const text of revision.changedFunctions) {
    const address = CodeAddress.fromHex(text);
    if (address !== undefined) entries.add(address.value);
  }
  return entries;
}

/**
 * The counts a manifest carries, read from the artifact without knowing the artifact's own model.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ArtifactStats
 */
export const ArtifactStats = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ArtifactStats.count */
  count(data: Uint8Array): AnalysisStats {
    let root: unknown;
    try {
      root = readJSON(data);
    } catch {
      return AnalysisStats.make();
    }
    if (!isObject(root)) return AnalysisStats.make();
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    const functions = Array.isArray(root.functions) ? root.functions.filter(isObject) : [];
    if (Array.isArray(root.functions) && functions.length !== root.functions.length) {
      // `as? [[String: Any]]` fails for the whole list when one element is not an object.
      return AnalysisStats.make({
        strings: list(root.strings).length,
        postCodeWrites: list(root.post_codes).length,
        statusCodeCandidates: list(root.status_code_calls).length,
      });
    }
    let instructions = 0;
    const levels: Record<string, number> = {};
    for (const fn of functions) {
      instructions += Array.isArray(fn.instructions) ? fn.instructions.length : 0;
      // A link's row holds no level of its own: it is the registry's.
      // `function["registry"] != nil` is true of a JSON `null` too, which bridges as `NSNull`.
      const level = Object.hasOwn(fn, "registry")
        ? "library"
        : typeof fn.review_level === "string"
          ? fn.review_level
          : undefined;
      if (level !== undefined) levels[level] = (levels[level] ?? 0) + 1;
    }
    return AnalysisStats.make({
      functions: functions.length,
      instructions,
      strings: list(root.strings).length,
      postCodeWrites: list(root.post_codes).length,
      statusCodeCandidates: list(root.status_code_calls).length,
      reviewLevels: Object.keys(levels).length === 0 ? undefined : levels,
      ungrouped: ArtifactStats.ungrouped(data)?.length,
    });
  },

  /**
   * What no group holds (`CodeNodes.ungrouped`); undefined for bytes that are no artifact this
   * build reads.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ArtifactStats.ungrouped
   */
  ungrouped(data: Uint8Array): readonly string[] | undefined {
    let artifact: CodeArtifact;
    try {
      artifact = CodeArtifact.fromData(data);
    } catch {
      return undefined;
    }
    return CodeNodes.of(artifact).ungrouped ?? [];
  },
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array): boolean => {
  if (a === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
};

const concat = (chunks: readonly Uint8Array[]): Uint8Array => {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const whole = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A manifest as the walk of `analyses/` found it, with the folders it lay in. */
interface LoadedManifest {
  readonly module: string;
  readonly recipe: string;
  readonly manifest: AnalysisManifest;
}

/** One function of a cut artifact's index, and the root's parts. */
interface IndexedRoot {
  readonly parts: PartedPart[];
  readonly functions: PartedIndexEntry[];
}

/**
 * The content-addressed store for code artifacts, as the desktop shell keeps it: a read-only
 * mirror of a served store. The layout is upstream's: objects under `objects/<sha256>` (every one
 * a gzip file, an artifact cut into a root and its parts), a manifest for each analysis under
 * `analyses/<module-sha>/<recipe>/manifest.json`, another project's reading kept aside under
 * `conflicts/`, the revisions of a module's readings under `reviews/<module-sha>/manifest.json`,
 * the code indexes under `indexes/`, and the registries under `library/`, `guids/` and
 * `registers/`. The directory is the index; a reader walks it.
 *
 * What is here is what the mirror writes (`mirror`, `mirrorLibrary`, `mirrorGuids`,
 * `mirrorRegisters`, an object fetched on first read, `collectGarbage`) and what the Code panel,
 * the index and the agent read. The store's write path — publishing, recording a revision,
 * bundles, references, drafts, the journal, verifying — is the server's, its only writer.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore
 * @upstream-differs every read and write is asynchronous, over an injected `StoreFiles`, where
 * upstream calls `FileManager` synchronously: the shell's main process must not block every
 * window on disk IO. Upstream's file locks (`withLock`, `withIndexLock`) have no counterpart: the
 * mirror's main process is the store's only writer, and a server that writes beside it does so in
 * a store of its own. The folders are made without upstream's POSIX permissions, which are the
 * `StoreFiles` implementation's to give.
 */
export class ContentStore {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.root */
  readonly root: string;
  readonly files: StoreFiles;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.objectSource */
  objectSource: ObjectSource | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.partSource */
  partSource: PartSource | undefined;
  /**
   * What a read that fetches holds, against the mirror's collection; undefined for a store that
   * fetches nothing, and for the collection's own store.
   *
   * @web-only see `StoreGate`
   */
  gate: StoreGate | undefined;

  private static readonly sources = new Map<string, ObjectSource>();
  private static readonly partSources = new Map<string, PartSource>();
  private static readonly gates = new Map<string, StoreGate>();
  /**
   * The roots `indexedRoot` read last, parsed, by the store's root and the artifact's digest: the
   * least lately read goes first. Kept by root, as the sources are, since the shell opens a store
   * for every request; let go with the root's sources, by `releaseParsedRoots`, and after
   * `parsedRootsIdleMilliseconds` with no read of them.
   */
  private static readonly parsedRootsByRoot = new Map<
    string,
    { readonly roots: Map<string, IndexedRoot>; timer: unknown }
  >();

  /** How long the roots parsed at a store's root are kept with no read of them. */
  static readonly parsedRootsIdleMilliseconds = 5 * 60_000;

  /** Lets go the roots parsed at `root`, or at every root. */
  static releaseParsedRoots(root?: string): void {
    for (const [key, kept] of ContentStore.parsedRootsByRoot) {
      if (root !== undefined && key !== ContentStore.rootKey(root)) continue;
      if (kept.timer !== undefined) clearTimeout(kept.timer);
      ContentStore.parsedRootsByRoot.delete(key);
    }
  }

  private static rootKey(root: string): string {
    return root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
  }

  /** The roots parsed at this store's root, kept a while longer for being asked. */
  private get parsedRoots(): Map<string, IndexedRoot> {
    let kept = ContentStore.parsedRootsByRoot.get(this.root);
    if (kept === undefined) {
      kept = { roots: new Map(), timer: undefined };
      ContentStore.parsedRootsByRoot.set(this.root, kept);
    }
    if (kept.timer !== undefined) clearTimeout(kept.timer);
    const root = this.root;
    const timer = setTimeout(
      () => ContentStore.releaseParsedRoots(root),
      ContentStore.parsedRootsIdleMilliseconds
    );
    // Nothing the process waits for: a timer of a cache does not keep it running.
    (timer as { unref?: () => void }).unref?.();
    kept.timer = timer;
    return kept.roots;
  }

  private constructor(files: StoreFiles, root: string) {
    this.files = files;
    this.root = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
    this.objectSource = ContentStore.sources.get(this.root);
    this.partSource = ContentStore.partSources.get(this.root);
    this.gate = ContentStore.gates.get(this.root);
  }

  /**
   * Every store opened at `root` from now on holds `gate` while it fetches; undefined lets go.
   *
   * @web-only see `StoreGate`
   */
  static registerGate(gate: StoreGate | undefined, root: string): void {
    const key = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
    if (gate === undefined) ContentStore.gates.delete(key);
    else ContentStore.gates.set(key, gate);
  }

  /** The gate registered for `root`. @web-only see `StoreGate` */
  static registeredGate(root: string): StoreGate | undefined {
    return ContentStore.gates.get(root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root);
  }

  /** `work`, holding the gate when the store has one. */
  private fetching<T>(work: () => Promise<T>): Promise<T> {
    return this.gate === undefined ? work() : this.gate.shared(work);
  }

  /**
   * The store at `root`, with the sources registered for it; with `create`, its folders made.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.init
   */
  static async open(
    files: StoreFiles,
    root: string,
    options: { create?: boolean } = {}
  ): Promise<ContentStore> {
    const store = new ContentStore(files, root);
    if (options.create ?? true) {
      for (const folder of [
        store.root,
        store.objectsURL,
        store.analysesURL,
        store.refsURL,
        store.tmpURL,
      ]) {
        await files.makeDirectory(folder);
      }
    }
    return store;
  }

  // MARK: - Mirrors

  /**
   * Beside `registerObjectSource`: the root also takes what it lacks of a cut artifact one part
   * at a time.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.register
   */
  static registerPartSource(source: PartSource | undefined, root: string): void {
    const key = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
    if (source === undefined) ContentStore.partSources.delete(key);
    else ContentStore.partSources.set(key, source);
    ContentStore.releaseParsedRoots(key);
  }

  /**
   * Every store opened at `root` from now on fetches what it lacks from `source` — how a mirror
   * is read by code that only knows a directory. Undefined makes the root an ordinary store again.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.register
   */
  static registerObjectSource(source: ObjectSource | undefined, root: string): void {
    const key = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
    if (source === undefined) ContentStore.sources.delete(key);
    else ContentStore.sources.set(key, source);
    ContentStore.releaseParsedRoots(key);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.registeredSource */
  static registeredSource(root: string): ObjectSource | undefined {
    return ContentStore.sources.get(root);
  }

  // MARK: - Paths

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.objectsURL */
  get objectsURL(): string {
    return joinPath(this.root, "objects");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.analysesURL */
  get analysesURL(): string {
    return joinPath(this.root, "analyses");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.refsURL */
  get refsURL(): string {
    return joinPath(this.root, "refs");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.tmpURL */
  get tmpURL(): string {
    return joinPath(this.root, "tmp");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.conflictsURL */
  get conflictsURL(): string {
    return joinPath(this.root, "conflicts");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.reviewsURL */
  get reviewsURL(): string {
    return joinPath(this.root, "reviews");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.objectURL */
  objectURL(digest: SHA256Digest): string {
    return joinPath(this.objectsURL, digest.hex);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.manifestURL */
  manifestURL(key: AnalysisKey): string {
    return joinPath(this.analysesURL, key.module.hex, key.recipe, "manifest.json");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.reviewHistoryURL */
  reviewHistoryURL(module: SHA256Digest): string {
    return joinPath(this.reviewsURL, module.hex, "manifest.json");
  }

  // MARK: - Files

  private async readFile(path: string): Promise<Uint8Array | undefined> {
    return this.files.read(path);
  }

  private async hasFile(path: string): Promise<boolean> {
    return (await this.files.kind(path)) !== undefined;
  }

  /**
   * The paths in a folder whose names do not begin with a dot.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.contents
   * @upstream-differs sorted by name, where upstream takes the order the folder gives
   */
  async contents(path: string): Promise<string[]> {
    const names = (await this.files.list(path)).filter((name) => !name.startsWith("."));
    return names.sort(compareStrings).map((name) => joinPath(path, name));
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.isDirectory */
  async isDirectory(path: string): Promise<boolean> {
    return (await this.files.kind(path)) === "directory";
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.atomicWrite */
  async atomicWrite(data: Uint8Array, path: string): Promise<void> {
    try {
      await this.files.write(path, data);
    } catch (error) {
      throw new CodeAnalysisError({ kind: "io", text: `${path}: ${errorText(error)}` });
    }
  }

  /**
   * `JSONEncoder` with `[.prettyPrinted, .sortedKeys]`, as the store writes its files.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.encoder
   */
  static encode(value: Encoded): Uint8Array {
    return encodeUtf8(swiftJSONString(value, { sortedKeys: true, pretty: true }));
  }

  private async decodeFile<T>(path: string, read: Read<T>): Promise<T> {
    try {
      const data = await this.readFile(path);
      if (data === undefined) throw new Error("the file is gone");
      return read(readJSON(data), "$");
    } catch (error) {
      throw new CodeAnalysisError({ kind: "io", text: `${path}: ${errorText(error)}` });
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.decodeManifest */
  async decodeManifest(path: string): Promise<AnalysisManifest> {
    return this.decodeFile(path, AnalysisManifest.decode);
  }

  // MARK: - Objects

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.hasObject */
  async hasObject(digest: SHA256Digest): Promise<boolean> {
    return (await this.files.kind(this.objectURL(digest))) === "file";
  }

  /**
   * Whether `object` can return these bytes: they are here, or the store is a mirror that
   * fetches them on read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.canRead
   */
  async canRead(digest: SHA256Digest): Promise<boolean> {
    return this.objectSource !== undefined || (await this.hasObject(digest));
  }

  /**
   * Keeps `data` under its hash, in the parted form: what the mirror does with an object it
   * fetched whole.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.putObject
   */
  async putObject(data: Uint8Array): Promise<SHA256Digest> {
    const digest = SHA256Digest.of(data);
    if (await this.hasObject(digest)) return digest;
    await this.writeParted(data, digest);
    return digest;
  }

  /**
   * The bytes named `digest`, checked against it; a mirror fetches what it lacks and keeps it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.object
   * @upstream-differs a mirror whose file of the object, or of a part of it, is damaged — cut
   * short by a power loss, where upstream trusts its atomic write — deletes what it holds of it
   * and fetches it again, once. A read that fetches holds the gate against a collection
   * (`StoreGate`); one of an object whole on disk does not wait for it
   */
  async object(digest: SHA256Digest): Promise<Uint8Array> {
    // What is on disk whole is read without the gate, so a page does not wait on a collection
    // that waits on another read's fetch. A collection may take it meanwhile (an object no
    // manifest names any more): then, as for anything lacking or damaged, the read that fetches.
    const data = this.gate === undefined ? undefined : await this.readFile(this.objectURL(digest));
    if (data !== undefined) {
      try {
        return await this.unpacked(data, digest);
      } catch {
        // Read again below, fetching what it takes.
      }
    }
    return this.fetching(() => this.readObject(digest, false));
  }

  private async readObject(digest: SHA256Digest, again: boolean): Promise<Uint8Array> {
    const data = await this.readFile(this.objectURL(digest));
    if (data === undefined) {
      if (await this.takeRoot(digest)) return this.readObject(digest, again);
      if (this.objectSource !== undefined) {
        const fetched = await this.objectSource(digest);
        if (!SHA256Digest.of(fetched).equals(digest)) {
          throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
        }
        await this.putObject(fetched);
        return fetched;
      }
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    }
    try {
      return await this.unpackedFetchingParts(data, digest);
    } catch (error) {
      const fetches = this.objectSource !== undefined || this.partSource !== undefined;
      if (
        again ||
        !fetches ||
        !(error instanceof CodeAnalysisError) ||
        error.reason.kind !== "objectCorrupt"
      ) {
        throw error;
      }
      await this.dropDamaged(digest, error.reason.text);
      return this.readObject(digest, true);
    }
  }

  /** `unpacked`, a mirror fetching the parts it lacks. */
  private async unpackedFetchingParts(data: Uint8Array, digest: SHA256Digest): Promise<Uint8Array> {
    try {
      return await this.unpacked(data, digest);
    } catch (error) {
      if (
        !(error instanceof CodeAnalysisError) ||
        error.reason.kind !== "objectMissing" ||
        this.partSource === undefined
      ) {
        throw error;
      }
      const lacking: SHA256Digest[] = [];
      for (const part of await this.parts(digest)) {
        if (!(await this.hasObject(part))) lacking.push(part);
      }
      await this.takeParts(lacking);
      return this.unpacked(data, digest);
    }
  }

  /**
   * Deletes the object's file, the file a damage was found in, and the object's parts: which of
   * them was cut short is not known when only the whole fails its hash.
   */
  private async dropDamaged(digest: SHA256Digest, named: string): Promise<void> {
    const parts = await this.parts(digest).catch(() => []);
    const damaged = SHA256Digest.fromHex(named);
    for (const each of [...parts, ...(damaged === undefined ? [] : [damaged]), digest]) {
      await this.files.remove(this.objectURL(each));
    }
  }

  /**
   * The typed artifact a manifest names: its object, checked against its hash, then decoded. The
   * one way the app and an agent load an artifact, so a reader that refuses an exporter version
   * refuses it everywhere.
   *
   * A function the library registry has reads as its entry (`LibraryView`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.artifact
   */
  async artifact(manifest: AnalysisManifest): Promise<CodeArtifact> {
    const data = await this.object(manifest.artifact.sha256);
    let decoded: CodeArtifact;
    try {
      decoded = CodeArtifact.fromData(data);
    } catch (error) {
      if (error instanceof CodeArtifactError) throw error;
      throw new CodeArtifactError({ kind: "invalid", text: errorText(error) });
    }
    return this.throughRegistry(decoded);
  }

  /**
   * The module description a manifest's reading names, as Markdown; undefined when the reading
   * has none. Text that is not UTF-8 is an invalid object.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.moduleDescription
   */
  async moduleDescription(manifest: AnalysisManifest): Promise<string | undefined> {
    const digest = manifest.reading?.description;
    return digest === undefined ? undefined : this.describedText(digest);
  }

  private async describedText(digest: SHA256Digest): Promise<string> {
    const bytes = await this.object(digest);
    const text = decodeUtf8(bytes);
    if (!sameBytes(encodeUtf8(text), bytes)) {
      throw new CodeAnalysisError({ kind: "io", text: `object ${digest.hex} is not UTF-8 text` });
    }
    return text;
  }

  /**
   * The description `description` of `module`, with the module's translations. One that cannot be
   * read is not offered: the original is there.
   *
   * `asking` false gives what is here at once: a copy of a served store asks its server for a
   * translation not read before, and one out of reach answers only after its time limit. A
   * reader's side shows that first, and then the whole.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#ContentStore.descriptionTexts
   * @upstream-differs told the two hashes of the manifest it reads, which is all a page sends
   */
  async descriptionTexts(
    module: SHA256Digest,
    description: SHA256Digest | undefined,
    asking: boolean
  ): Promise<DescriptionTexts> {
    if (description === undefined) return DescriptionTexts.make(undefined);
    const english = await this.describedText(description);
    const translations = await this.confirmedTranslations(module, asking).catch(() => new Map());
    return DescriptionTexts.make(english, translations);
  }

  // MARK: - The translations of the descriptions (ServedTranslations)

  /**
   * The confirmed texts of a module by language; empty when there are none. The server is asked
   * for them the first time they are shown, and this throws where it cannot be: then there are
   * some, and they are not here. So it does, unasked, with `asking` false.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ContentStore.confirmedTranslations
   * @upstream-differs a copy's half alone: a store with the translations' own records is the
   * server's
   */
  async confirmedTranslations(
    module: SHA256Digest,
    asking = true
  ): Promise<ReadonlyMap<string, ServedLanguage>> {
    const listed = await this.listedTranslations(module);
    if (listed === undefined || listed.size === 0) return new Map();
    const path = this.translationCopyURL(module);
    const held = await this.heldTranslations(path);
    if (
      held !== undefined &&
      ServedTranslations.sameTexts(held, listed) &&
      [...held.values()].every(ServedLanguage.isWhole)
    ) {
      return held;
    }
    const ask = this.partSource?.translations;
    if (!asking || ask === undefined) {
      throw new CodeAnalysisError({ kind: "objectMissing", text: module.hex });
    }
    const fetched = await ask(module);
    if (
      !fetched.module.equals(module) ||
      ![...fetched.languages.values()].every(ServedLanguage.isWhole)
    ) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: module.hex });
    }
    // The list may have moved on while the text was asked for: only what it names now is kept, and
    // an answer from before is not shown: what it holds may have been taken from the readers since.
    // Where the list stands as it was, the answer is the newer of the two.
    const now = (await this.listedTranslations(module)) ?? new Map();
    if (ServedTranslations.sameTexts(now, fetched.languages)) {
      await this.atomicWrite(ContentStore.encode(ServedTranslations.encode(fetched)), path);
    } else if (!ServedTranslations.sameTexts(now, listed)) {
      return this.confirmedTranslations(module, asking);
    }
    return fetched.languages;
  }

  /**
   * Beside the store's own records, never in their place: a copy has only what readers get.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ContentStore.translationCopiesURL
   */
  get translationCopiesURL(): string {
    return joinPath(this.root, "served-translations");
  }

  private get translationListURL(): string {
    return joinPath(this.translationCopiesURL, "list.json");
  }

  private translationCopyURL(module: SHA256Digest): string {
    return joinPath(this.translationCopiesURL, `${module.hex}.json`);
  }

  /** What the server's list says of a module, without the texts. */
  private async listedTranslations(
    module: SHA256Digest
  ): Promise<ReadonlyMap<string, ServedLanguage> | undefined> {
    if (!(await this.hasFile(this.translationListURL))) return undefined;
    const list = await this.decodeFile(this.translationListURL, TranslationList.decode);
    return list.modules.find((each) => each.module.equals(module))?.languages;
  }

  /** The texts of a copy's file; undefined for one that does not read. */
  private async heldTranslations(
    path: string
  ): Promise<ReadonlyMap<string, ServedLanguage> | undefined> {
    if (!(await this.hasFile(path))) return undefined;
    return this.decodeFile(path, ServedTranslations.decode).then(
      (held) => held.languages,
      () => undefined
    );
  }

  /**
   * Takes the server's list, and drops each text it no longer names: one taken from the readers is
   * not shown from a copy either.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ContentStore.mirrorTranslations
   */
  async mirrorTranslations(list: TranslationList): Promise<void> {
    const data = ContentStore.encode(TranslationList.encode(list));
    const now = await this.readFile(this.translationListURL);
    if (now === undefined ? list.modules.length === 0 : sameBytes(now, data)) return;
    const named = new Map(list.modules.map((each) => [each.module.hex, each.languages]));
    for (const path of await this.contents(this.translationCopiesURL)) {
      const module = SHA256Digest.fromHex(lastPathComponent(path).replace(/\.json$/u, ""));
      if (module === undefined) continue;
      const held = await this.heldTranslations(path);
      if (held === undefined || !ServedTranslations.sameTexts(held, named.get(module.hex))) {
        await this.files.remove(path);
      }
    }
    // The list last: until it is there, what is dropped is asked for again.
    await this.atomicWrite(data, this.translationListURL);
  }

  // MARK: - Analyses

  /**
   * The analysis of a module under one recipe; undefined when there is none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.analysis
   */
  async analysis(module: SHA256Digest, recipe: string): Promise<AnalysisManifest | undefined> {
    const key = AnalysisKey.make(module, recipe);
    if (key === undefined) throw new CodeAnalysisError({ kind: "invalidRecipe", text: recipe });
    const path = this.manifestURL(key);
    if (!(await this.hasFile(path))) return undefined;
    return this.decodeManifest(path);
  }

  /**
   * The newest analysis of a module, whatever its recipe.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.analysis
   */
  async newestAnalysis(module: SHA256Digest): Promise<AnalysisManifest | undefined> {
    let newest: AnalysisManifest | undefined;
    for (const recipe of await this.recipes(module)) {
      const manifest = await this.analysis(module, recipe);
      if (manifest === undefined) continue;
      // `max(by:)` keeps the last of equals.
      if (newest === undefined || !ContentStore.olderThan(manifest, newest)) newest = manifest;
    }
    return newest;
  }

  /**
   * The order "the newest analysis of a module" is the maximum of.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.olderThan
   */
  static olderThan(left: AnalysisManifest, right: AnalysisManifest): boolean {
    if (left.analyzedAt === right.analyzedAt)
      return compareStrings(left.recipe.id, right.recipe.id) < 0;
    return compareStrings(left.analyzedAt, right.analyzedAt) < 0;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.recipes */
  async recipes(module: SHA256Digest): Promise<string[]> {
    const recipes: string[] = [];
    for (const folder of await this.contents(joinPath(this.analysesURL, module.hex))) {
      if (await this.hasFile(joinPath(folder, "manifest.json"))) {
        recipes.push(lastPathComponent(folder));
      }
    }
    return recipes.sort(compareStrings);
  }

  private async loadedManifests(): Promise<{ loaded: LoadedManifest[]; problems: string[] }> {
    const loaded: LoadedManifest[] = [];
    const problems: string[] = [];
    for (const moduleFolder of await this.contents(this.analysesURL)) {
      if (!(await this.isDirectory(moduleFolder))) continue;
      for (const recipeFolder of await this.contents(moduleFolder)) {
        if (!(await this.isDirectory(recipeFolder))) continue;
        const path = joinPath(recipeFolder, "manifest.json");
        if (!(await this.hasFile(path))) continue;
        try {
          loaded.push({
            module: lastPathComponent(moduleFolder),
            recipe: lastPathComponent(recipeFolder),
            manifest: await this.decodeManifest(path),
          });
        } catch (error) {
          problems.push(
            `${lastPathComponent(moduleFolder)}/${lastPathComponent(recipeFolder)}: ${errorText(error)}`
          );
        }
      }
    }
    return { loaded, problems };
  }

  /**
   * Every stored analysis, for a write that must know them all: one that cannot be read is an
   * error here, where `analyses` leaves it out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#ContentStore.manifestsToWrite
   * @upstream-differs no `replacing`: the analysis a write replaces is the server's write, and a
   * mirror's collection replaces none
   */
  async manifestsToWrite(): Promise<{ path: string; manifest: AnalysisManifest }[]> {
    const found: { path: string; manifest: AnalysisManifest }[] = [];
    const sorted = (paths: string[]) => [...paths].sort(compareStrings);
    for (const folder of sorted(await this.contents(this.analysesURL))) {
      if (!(await this.isDirectory(folder))) continue;
      for (const recipe of sorted(await this.contents(folder))) {
        if (!(await this.isDirectory(recipe))) continue;
        const path = joinPath(recipe, "manifest.json");
        if (!(await this.hasFile(path))) continue;
        let data: Uint8Array | undefined;
        try {
          data = await this.readFile(path);
          if (data === undefined) throw new Error("the file is gone");
          found.push({ path, manifest: AnalysisManifest.decode(readJSON(data), "$") });
        } catch (error) {
          throw new CodeAnalysisError({
            kind: "storeUnreadable",
            file: path,
            module: lastPathComponent(folder),
            why: errorText(error),
          });
        }
      }
    }
    return found;
  }

  /**
   * Every valid manifest, module by module, recipe by recipe. An unreadable manifest is left out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.analyses
   */
  async analyses(): Promise<AnalysisManifest[]> {
    return (await this.loadedManifests()).loaded
      .map((entry) => entry.manifest)
      .sort((a, b) => {
        if (a.module.sha256.equals(b.module.sha256))
          return compareStrings(a.recipe.id, b.recipe.id);
        return SHA256Digest.compare(a.module.sha256, b.module.sha256);
      });
  }

  /**
   * The analyses the panel may offer: a readable manifest whose artifact object is present, of an
   * exporter this build reads. A mirror fetches an object on first read, so every manifest it
   * holds is usable. It never reads an artifact body.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.usableAnalyses
   */
  async usableAnalyses(): Promise<AnalysisManifest[]> {
    const usable: AnalysisManifest[] = [];
    for (const manifest of await this.analyses()) {
      if (await this.isUsable(manifest)) usable.push(manifest);
    }
    return usable;
  }

  private async isUsable(manifest: AnalysisManifest): Promise<boolean> {
    return (
      (await this.canRead(manifest.artifact.sha256)) &&
      CodeArtifact.supportedScriptVersions.has(manifest.recipe.exporter)
    );
  }

  /**
   * One module's usable analyses, by the rule `usableAnalyses` keeps, read from that module's
   * folder alone: what a screen that shows one module at a time asks, without decoding every
   * manifest of the store.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.usableAnalyses(of:)
   */
  async usableAnalysesOf(module: SHA256Digest): Promise<AnalysisManifest[]> {
    const usable: AnalysisManifest[] = [];
    for (const recipe of await this.contents(joinPath(this.analysesURL, module.hex))) {
      const path = joinPath(recipe, "manifest.json");
      if (!(await this.hasFile(path))) continue;
      // An unreadable manifest is left out.
      const manifest = await this.decodeManifest(path).catch(() => undefined);
      if (manifest?.module.sha256.equals(module) && (await this.isUsable(manifest))) {
        usable.push(manifest);
      }
    }
    return usable;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.key */
  key(manifest: AnalysisManifest): AnalysisKey | undefined {
    return AnalysisManifest.key(manifest);
  }

  /**
   * The readings a bundle import kept aside, because another project's reading of the same
   * analysis is stored. A mirror holds none of its own, but reads what a server's copy names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.conflicts
   */
  async conflicts(): Promise<AnalysisManifest[]> {
    const found: AnalysisManifest[] = [];
    for (const module of await this.contents(this.conflictsURL)) {
      if (!(await this.isDirectory(module))) continue;
      for (const recipe of await this.contents(module)) {
        if (!(await this.isDirectory(recipe))) continue;
        for (const path of await this.contents(recipe)) {
          if (!path.endsWith(".json")) continue;
          try {
            found.push(await this.decodeManifest(path));
          } catch {
            // Left out, as upstream's `try?` leaves it.
          }
        }
      }
    }
    const label = (manifest: AnalysisManifest) => AnalysisManifest.key(manifest)?.description ?? "";
    return found.sort((a, b) => {
      const byKey = compareStrings(label(a), label(b));
      return byKey !== 0 ? byKey : SHA256Digest.compare(a.artifact.sha256, b.artifact.sha256);
    });
  }

  // MARK: - Review history

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.reviewHistory */
  async reviewHistory(module: SHA256Digest): Promise<ReviewHistory | undefined> {
    const path = this.reviewHistoryURL(module);
    if (!(await this.hasFile(path))) return undefined;
    return this.decodeFile(path, ReviewHistory.decode);
  }

  /**
   * Every module's history; an unreadable one is left out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.reviewHistories
   */
  async reviewHistories(): Promise<ReviewHistory[]> {
    const histories: ReviewHistory[] = [];
    for (const folder of await this.contents(this.reviewsURL)) {
      const module = SHA256Digest.fromHex(lastPathComponent(folder));
      if (module === undefined) continue;
      try {
        const history = await this.reviewHistory(module);
        if (history !== undefined) histories.push(history);
      } catch {
        // Left out, as upstream's `try?` leaves it.
      }
    }
    return histories;
  }

  // MARK: - Collection

  /**
   * Removes the objects no manifest, history or registry names, and what an index no longer
   * kept names. A dry run reports without deleting.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.collectGarbage
   * @upstream-differs no `deleteUnreferencedAnalyses`: references are the server's, and a mirror
   * keeps every analysis its server serves. A mirror has no publish journal and no Ghidra
   * projects, so nothing of theirs is kept
   */
  async collectGarbage(dryRun = true): Promise<GarbageReport> {
    // One that cannot be read stops the collection: its objects are not garbage.
    const keep = (await this.manifestsToWrite()).map((each) => each.manifest);
    // A reading kept aside is still a person's to choose, so its objects stay too.
    const named = [...keep, ...(await this.conflicts())];
    const keepObjects = new Set<string>();
    for (const manifest of named) {
      keepObjects.add(manifest.artifact.sha256.hex);
      if (manifest.reading !== undefined) {
        for (const each of AnalysisReading.objects(manifest.reading)) keepObjects.add(each.hex);
      }
    }
    // Every document a history names stays too: the history is the base for a diff.
    for (const history of await this.reviewHistories()) {
      for (const revision of history.revisions) {
        for (const each of ReviewRevision.objects(revision)) keepObjects.add(each.hex);
      }
    }
    // The library registry's entries, every version its histories keep.
    for (const each of await this.libraryObjects()) keepObjects.add(each.hex);

    const keptModules = await this.keptModules(named);
    const keepDigests = [...keepObjects].flatMap((hex) => SHA256Digest.fromHex(hex) ?? []);
    // A kept artifact's functions and sections are kept with it, and so are its code index and
    // its module's bytes.
    const keptParts = new Set<string>();
    for (const digest of keepDigests) {
      for (const part of await this.parts(digest)) keptParts.add(part.hex);
    }
    for (const each of await this.indexObjects(keepDigests, keptModules)) keptParts.add(each.hex);
    const orphanObjects: string[] = [];
    for (const path of await this.contents(this.objectsURL)) {
      const digest = SHA256Digest.fromHex(lastPathComponent(path));
      if (digest === undefined || (!keepObjects.has(digest.hex) && !keptParts.has(digest.hex))) {
        orphanObjects.push(path);
      }
    }
    const report: GarbageReport = {
      objects: orphanObjects.length,
      analyses: 0,
      keptAnalyses: keep.length,
      keptObjects: keepObjects.size,
      dryRun,
    };
    if (dryRun) return report;

    const indexed = new Set(
      (await this.indexObjects(keepDigests, keptModules)).map((digest) => digest.hex)
    );
    for (const path of orphanObjects) {
      if (indexed.has(lastPathComponent(path))) continue;
      await this.files.remove(path);
    }
    await this.pruneIndexes(keepObjects, new Set([...keptParts, ...indexed]));
    for (const folder of await this.contents(this.analysesURL)) {
      if ((await this.isDirectory(folder)) && (await this.files.list(folder)).length === 0) {
        await this.files.remove(folder);
      }
    }
    for (const path of await this.contents(this.tmpURL)) await this.files.remove(path);
    return report;
  }

  /**
   * The modules whose bytes a collection keeps: those a kept analysis or a history names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.keptModules
   * @upstream-differs no Ghidra project's module: a mirror holds no projects
   */
  private async keptModules(named: readonly AnalysisManifest[]): Promise<SHA256Digest[]> {
    const modules = new Map<string, SHA256Digest>();
    for (const manifest of named) modules.set(manifest.module.sha256.hex, manifest.module.sha256);
    for (const history of await this.reviewHistories())
      modules.set(history.module.hex, history.module);
    return [...modules.values()];
  }

  // MARK: - Mirroring (ContentStore+Served)

  /**
   * Makes a module's analyses and history exactly what the served store holds: its manifests are
   * written as they are — the server already applied the reading table — and a recipe the server
   * no longer has is removed. Objects are not copied; the mirror fetches them on read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ContentStore.mirror
   * @upstream-differs an analysis whose recipe Windows will not make a folder of
   * (`isPortableName`) is left out, as if the server did not serve it: the module's others are
   * copied. The copy holds the gate against a collection (`StoreGate`)
   */
  async mirror(given: ServedModule): Promise<void> {
    // A mirror's copy waits while a collection runs on the root (`StoreGate`): its sweep of empty
    // folders would take a manifest written into one it found empty.
    return this.fetching(() => this.mirrorModule(given));
  }

  private async mirrorModule(given: ServedModule): Promise<void> {
    const module: ServedModule = {
      ...given,
      manifests: given.manifests.filter((manifest) => isPortableName(manifest.recipe.id)),
    };
    for (const manifest of module.manifests) {
      if (
        !manifest.module.sha256.equals(module.module) ||
        AnalysisManifest.key(manifest) === undefined
      ) {
        throw new CodeAnalysisError({
          kind: "analysisMismatch",
          text: `a manifest of ${manifest.module.sha256.hex} is not one of ${module.module.hex}`,
        });
      }
    }
    const served = new Set(module.manifests.map((manifest) => manifest.recipe.id));
    for (const recipe of await this.recipes(module.module)) {
      if (served.has(recipe)) continue;
      const key = AnalysisKey.make(module.module, recipe);
      if (key !== undefined)
        await this.files.remove(deletingLastPathComponent(this.manifestURL(key)));
    }
    for (const manifest of module.manifests) {
      const key = AnalysisManifest.key(manifest);
      if (key === undefined) continue;
      const path = this.manifestURL(key);
      const data = ContentStore.encode(AnalysisManifest.encode(manifest));
      // An unchanged manifest is not written again: a write is a change, and a reader reloads on it.
      if (!sameBytes(await this.readFile(path), data)) await this.atomicWrite(data, path);
    }
    const historyPath = this.reviewHistoryURL(module.module);
    if (module.history !== undefined) {
      const data = ContentStore.encode(ReviewHistory.encode(module.history));
      if (!sameBytes(await this.readFile(historyPath), data))
        await this.atomicWrite(data, historyPath);
    } else {
      await this.files.remove(deletingLastPathComponent(historyPath));
    }
    const folder = joinPath(this.analysesURL, module.module.hex);
    if ((await this.isDirectory(folder)) && (await this.files.list(folder)).length === 0) {
      await this.files.remove(folder);
    }
  }

  /**
   * The modules this store holds analyses or a history of.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ContentStore.modules
   */
  async modules(): Promise<SHA256Digest[]> {
    const modules = new Map<string, SHA256Digest>();
    for (const folder of [
      ...(await this.contents(this.analysesURL)),
      ...(await this.contents(this.reviewsURL)),
    ]) {
      if (!(await this.isDirectory(folder))) continue;
      const digest = SHA256Digest.fromHex(lastPathComponent(folder));
      if (digest !== undefined) modules.set(digest.hex, digest);
    }
    return [...modules.values()].sort(SHA256Digest.compare);
  }

  /**
   * What the store holds of one module, as a served store answers it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Served.swift#ContentStore.served
   */
  async served(module: SHA256Digest): Promise<ServedModule> {
    const manifests: AnalysisManifest[] = [];
    for (const recipe of await this.recipes(module)) {
      try {
        const manifest = await this.analysis(module, recipe);
        if (manifest !== undefined) manifests.push(manifest);
      } catch {
        // Left out, as upstream's `try?` leaves it.
      }
    }
    let history: ReviewHistory | undefined;
    try {
      history = await this.reviewHistory(module);
    } catch {
      history = undefined;
    }
    return { module, manifests, history };
  }

  // MARK: - Parts (ContentStore+Parts)

  /**
   * Writes `data`, named `digest`, in the parted form.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.writeParted
   */
  async writeParted(data: Uint8Array, digest: SHA256Digest): Promise<void> {
    await this.atomicWrite(await this.packed(data), this.objectURL(digest));
  }

  /**
   * What the file under the object's name is to hold. An artifact's parts are written here, so
   * the name of the whole never stands before them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.packed
   */
  private async packed(data: Uint8Array): Promise<Uint8Array> {
    const segments = PartedObject.segments(data);
    if (segments === undefined) return Gzip.compress(data);
    const names: PartedPart[] = [];
    for (const segment of segments) {
      if (segment.kind === "literal") {
        names.push({ kind: "literal", text: segment.text });
        continue;
      }
      const name = SHA256Digest.of(segment.bytes);
      if (!(await this.hasObject(name))) {
        await this.atomicWrite(Gzip.compress(segment.bytes), this.objectURL(name));
      }
      names.push({ kind: "object", hex: name.hex });
    }
    return Gzip.compress(PartedObject.encodedRoot(names, PartedObject.index(segments)));
  }

  /**
   * The bytes named `digest`, from what its file holds. Throws `objectCorrupt` for a file that is
   * not what the store writes, and `objectMissing` naming a part that is gone.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.unpacked
   */
  async unpacked(stored: Uint8Array, digest: SHA256Digest): Promise<Uint8Array> {
    const inflated = Gzip.decompress(stored);
    if (inflated === undefined) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
    }
    const parts = PartedObject.root(inflated);
    if (parts !== undefined) {
      const chunks: Uint8Array[] = [];
      for (const part of parts) {
        if (part.kind === "literal") {
          chunks.push(encodeUtf8(part.text));
          continue;
        }
        const name = SHA256Digest.fromHex(part.hex);
        const file = name === undefined ? undefined : await this.readFile(this.objectURL(name));
        if (name === undefined || file === undefined) {
          throw new CodeAnalysisError({ kind: "objectMissing", text: part.hex });
        }
        // Checked once, as a whole, below.
        chunks.push(PartedObject.inflated(file, name));
      }
      const whole = concat(chunks);
      if (!SHA256Digest.of(whole).equals(digest)) {
        throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
      }
      return whole;
    }
    if (!SHA256Digest.of(inflated).equals(digest)) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
    }
    return inflated;
  }

  /**
   * Takes a cut artifact's root from the source, when there is one to take.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.fetchRoot
   */
  async fetchRoot(digest: SHA256Digest): Promise<boolean> {
    if (this.partSource === undefined) return false;
    return this.fetching(() => this.takeRoot(digest));
  }

  /** `fetchRoot` within a read that holds the gate already. */
  private async takeRoot(digest: SHA256Digest): Promise<boolean> {
    const source = this.partSource;
    if (source === undefined) return false;
    const root = await source.root(digest);
    if (root === undefined) return false;
    if (PartedObject.root(root) === undefined) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
    }
    await this.atomicWrite(Gzip.compress(root), this.objectURL(digest));
    return true;
  }

  /**
   * Takes these objects from the source and keeps them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.fetchParts
   */
  async fetchParts(names: readonly SHA256Digest[]): Promise<void> {
    if (this.partSource === undefined || names.length === 0) return;
    await this.fetching(() => this.takeParts(names));
  }

  /** `fetchParts` within a read that holds the gate already. */
  private async takeParts(names: readonly SHA256Digest[]): Promise<void> {
    const source = this.partSource;
    if (source === undefined || names.length === 0) return;
    const files = await source.files(names);
    for (const name of names) {
      const file = files.get(name.hex);
      if (file === undefined)
        throw new CodeAnalysisError({ kind: "objectMissing", text: name.hex });
      await this.atomicWrite(file, this.objectURL(name));
    }
  }

  /**
   * A revision's code for one function: that function whole, the others as the root's index has
   * them, the tables of the analysis as they are. A mirror fetches only what it lacks of those.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.artifact
   */
  async artifactFunction(digest: SHA256Digest, entry: CodeAddress): Promise<CodeArtifact> {
    const indexed = await this.indexedRoot(digest);
    if (indexed === undefined) {
      return this.throughRegistry(decodingOneFunction(await this.object(digest), entry));
    }
    const wanted = new Set(
      indexed.functions
        .filter((fn) => CodeAddress.fromHex(fn.entry)?.value === entry.value)
        .map((fn) => fn.part)
    );
    return this.throughRegistry(
      await this.reduced(indexed.parts, indexed.functions, wanted, false)
    );
  }

  /**
   * The text `artifactFunction` reads its artifact from: a cut artifact reduced to that function
   * whole and the others as the index has them (`whole` false), or the whole object, which the
   * reader cuts to the one function (`decodingOneFunction`). What crosses from the desktop shell's
   * main process to a page.
   *
   * @web-only the artifact crosses an IPC bridge as text; upstream's panel reads the store itself
   */
  async artifactFunctionData(
    digest: SHA256Digest,
    entry: CodeAddress
  ): Promise<{ readonly data: Uint8Array; readonly whole: boolean }> {
    const indexed = await this.indexedRoot(digest);
    if (indexed === undefined) return { data: await this.object(digest), whole: true };
    const wanted = new Set(
      indexed.functions
        .filter((fn) => CodeAddress.fromHex(fn.entry)?.value === entry.value)
        .map((fn) => fn.part)
    );
    return {
      data: await this.reducedData(indexed.parts, indexed.functions, wanted, false),
      whole: false,
    };
  }

  /**
   * Whether reading this object, or with `entry` that function alone, has to fetch: the store is
   * a mirror lacking the object or a part of it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.mustFetch
   */
  async mustFetch(digest: SHA256Digest, entry?: CodeAddress): Promise<boolean> {
    if (!(await this.hasObject(digest))) {
      return this.objectSource !== undefined || this.partSource !== undefined;
    }
    return this.partSource !== undefined && (await this.partsLacking(digest, entry)).length > 0;
  }

  /**
   * Takes from the source what `mustFetch` found lacking, so that the read after it is this
   * machine's work alone.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.fetch
   */
  async fetch(digest: SHA256Digest, entry?: CodeAddress): Promise<void> {
    if (!(await this.hasObject(digest)) && !(await this.fetchRoot(digest))) {
      await this.object(digest);
      return;
    }
    await this.fetchParts(await this.partsLacking(digest, entry));
  }

  /**
   * The parts of a held object that are not here, without those of the other functions when one
   * function is what is read: their index entries do.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.partsLacking
   */
  private async partsLacking(digest: SHA256Digest, entry?: CodeAddress): Promise<SHA256Digest[]> {
    let root: Uint8Array | undefined;
    try {
      root = await this.objectRoot(digest);
    } catch {
      return [];
    }
    const parts = root === undefined ? undefined : PartedObject.root(root);
    if (root === undefined || parts === undefined) return [];
    let others = new Set<string>();
    const functions = entry === undefined ? undefined : PartedObject.functions(root);
    if (entry !== undefined && functions !== undefined) {
      const own = new Set(
        functions
          .filter((fn) => CodeAddress.fromHex(fn.entry)?.value === entry.value)
          .map((fn) => fn.part)
      );
      others = new Set(functions.map((fn) => fn.part).filter((part) => !own.has(part)));
    }
    const names = new Map<string, SHA256Digest>();
    for (const part of parts) {
      if (part.kind !== "object" || others.has(part.hex)) continue;
      const name = SHA256Digest.fromHex(part.hex);
      if (name !== undefined) names.set(name.hex, name);
    }
    const lacking: SHA256Digest[] = [];
    for (const name of names.values()) if (!(await this.hasObject(name))) lacking.push(name);
    return lacking.sort(SHA256Digest.compare);
  }

  /**
   * An artifact with every function as its index has it and no code at all: what a Code panel
   * opens on. Undefined for an artifact with no such index, to be read whole.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.skeleton
   */
  async skeleton(digest: SHA256Digest): Promise<CodeArtifact | undefined> {
    const indexed = await this.indexedRoot(digest);
    if (indexed === undefined) return undefined;
    return this.reduced(indexed.parts, indexed.functions, new Set(), true);
  }

  /**
   * The artifact a Code panel shows for a manifest: the index when there is one, or else the
   * whole, read as `artifact` reads it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.artifactToShow
   */
  async artifactToShow(manifest: AnalysisManifest): Promise<CodeArtifact> {
    const skeleton = await this.skeleton(manifest.artifact.sha256);
    if (skeleton !== undefined) return this.throughRegistry(skeleton);
    return this.artifact(manifest);
  }

  /**
   * The text `artifactToShow` reads its artifact from, for artifact `digest`: the skeleton of a
   * cut artifact, or the whole object. What crosses from the desktop shell's main process to a page,
   * which reads it as `CodeArtifact.fromData` does.
   *
   * @web-only the artifact crosses an IPC bridge as text; upstream's panel reads the store itself
   */
  async artifactDataToShow(digest: SHA256Digest): Promise<Uint8Array> {
    const indexed = await this.indexedRoot(digest);
    if (indexed === undefined) return this.object(digest);
    return this.reducedData(indexed.parts, indexed.functions, new Set(), true);
  }

  /**
   * Functions of a cut artifact, whole, by their entries, or every one for undefined; a mirror
   * fetches what it lacks of them. Throws when the artifact has no index, or a part is not to be
   * had.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.functions
   * @upstream-differs read one after another, where upstream decodes them concurrently
   * @upstream-differs a part a collection took between its fetch and its read is fetched again,
   * once (`partFile`)
   */
  async functions(
    entries: ReadonlySet<bigint> | undefined,
    digest: SHA256Digest
  ): Promise<CodeFunction[]> {
    const read = (await this.functionTexts(entries, digest)).map((text) =>
      CodeFunction.decode(readJSON(text), "$")
    );
    let index: LibraryIndex;
    try {
      index = await this.libraryIndex();
    } catch {
      return read;
    }
    if (Object.keys(index.entries).length === 0 && Object.keys(index.takenOut ?? {}).length === 0) {
      return read;
    }
    const names = await this.skeleton(digest);
    if (names === undefined) return read;
    return functionsThroughRegistry(this, read, names, index);
  }

  /**
   * The artifact as a reader sees it: every function the registry has reads as its entry. One
   * with no registry, or an entry that cannot be read, stays as it was published.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryView.swift#ContentStore.throughRegistry
   */
  throughRegistry(artifact: CodeArtifact): Promise<CodeArtifact> {
    return throughRegistry(this, artifact);
  }

  /**
   * The text of each function `functions` reads, as published: what crosses from the desktop
   * shell's main process to a Code panel, which decodes it as `functions` does.
   *
   * @web-only the functions cross an IPC bridge as text; upstream's panel reads the store itself
   */
  async functionsData(
    entries: ReadonlySet<bigint> | undefined,
    digest: SHA256Digest
  ): Promise<Uint8Array> {
    const texts = await this.functionTexts(entries, digest);
    const comma = encodeUtf8(",");
    const parts: Uint8Array[] = [encodeUtf8("[")];
    texts.forEach((text, at) => {
      if (at > 0) parts.push(comma);
      parts.push(text);
    });
    parts.push(encodeUtf8("]"));
    const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.length;
    }
    return whole;
  }

  private async functionTexts(
    entries: ReadonlySet<bigint> | undefined,
    digest: SHA256Digest
  ): Promise<Uint8Array[]> {
    const indexed = await this.indexedRoot(digest);
    if (indexed === undefined) {
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    }
    const wanted = indexed.functions.filter((fn) => {
      if (entries === undefined) return true;
      const address = CodeAddress.fromHex(fn.entry);
      return address !== undefined && entries.has(address.value);
    });
    const names = new Map<string, SHA256Digest>();
    for (const fn of wanted) {
      const name = SHA256Digest.fromHex(fn.part);
      if (name !== undefined) names.set(name.hex, name);
    }
    const lacking: SHA256Digest[] = [];
    for (const name of names.values()) if (!(await this.hasObject(name))) lacking.push(name);
    await this.fetchParts(lacking);
    const read: Uint8Array[] = [];
    for (const fn of wanted) {
      const name = SHA256Digest.fromHex(fn.part);
      const file = name === undefined ? undefined : await this.partFile(name);
      if (name === undefined || file === undefined) {
        throw new CodeAnalysisError({ kind: "objectMissing", text: fn.part });
      }
      read.push(PartedObject.inflated(file, name));
    }
    return read;
  }

  /**
   * A cut artifact's root with its index, fetched when a mirror lacks it; undefined for an
   * artifact with no index.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.indexedRoot
   * @upstream-differs a root a collection took between its fetch and its read is fetched again,
   * once (`StoreGate`)
   * @upstream-differs the last few roots read are kept parsed by their digest, which their bytes
   * cannot change under: an agent's question reads a module's code a few functions at a time, and
   * parsing a large root again for each read was most of its cost
   */
  private async indexedRoot(digest: SHA256Digest): Promise<IndexedRoot | undefined> {
    const parsed = this.parsedRoots;
    const kept = parsed.get(digest.hex);
    if (kept !== undefined && (await this.hasObject(digest))) {
      parsed.delete(digest.hex);
      parsed.set(digest.hex, kept);
      return kept;
    }
    let root: Uint8Array | undefined;
    // Twice at most: a collection between the fetch and the read may take the root of an
    // artifact no manifest names any more (`StoreGate`).
    for (let attempt = 0; ; attempt++) {
      if (!(await this.hasObject(digest))) await this.fetchRoot(digest);
      if (!(await this.hasObject(digest))) return undefined;
      try {
        root = await this.objectRoot(digest);
        break;
      } catch (error) {
        const gone = error instanceof CodeAnalysisError && error.reason.kind === "objectMissing";
        if (!gone || attempt > 0 || this.partSource === undefined) throw error;
      }
    }
    if (root === undefined) return undefined;
    const parts = PartedObject.root(root);
    const functions = PartedObject.functions(root);
    if (parts === undefined || functions === undefined) return undefined;
    const indexed = { parts, functions };
    const parsedNow = this.parsedRoots;
    parsedNow.delete(digest.hex);
    parsedNow.set(digest.hex, indexed);
    while (parsedNow.size > ContentStore.parsedRootsKept) {
      const oldest = parsedNow.keys().next().value;
      if (oldest === undefined) break;
      parsedNow.delete(oldest);
    }
    return indexed;
  }

  /** How many parsed roots `indexedRoot` keeps. */
  static readonly parsedRootsKept = 2;

  /**
   * The artifact's text with the functions outside `wanted` as the index has them, `marked`
   * saying so to whoever reads it, and the sections in place.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.reduced
   * @upstream-differs a part a collection took between its fetch and its read is fetched again,
   * once (`partFile`)
   */
  private async reduced(
    parts: readonly PartedPart[],
    functions: readonly PartedIndexEntry[],
    wanted: ReadonlySet<string>,
    marked: boolean
  ): Promise<CodeArtifact> {
    return CodeArtifact.fromData(await this.reducedData(parts, functions, wanted, marked));
  }

  /** The text `reduced` reads its artifact from. */
  private async reducedData(
    parts: readonly PartedPart[],
    functions: readonly PartedIndexEntry[],
    wanted: ReadonlySet<string>,
    marked: boolean
  ): Promise<Uint8Array> {
    const others = new Map<string, Uint8Array>();
    for (const fn of functions) {
      if (!others.has(fn.part) && !wanted.has(fn.part)) {
        others.set(fn.part, PartedObject.entryJSON(fn, marked));
      }
    }
    const needed = new Map<string, SHA256Digest>();
    for (const part of parts) {
      if (part.kind !== "object" || others.has(part.hex)) continue;
      const name = SHA256Digest.fromHex(part.hex);
      if (name !== undefined) needed.set(name.hex, name);
    }
    const lacking: SHA256Digest[] = [];
    for (const name of needed.values()) if (!(await this.hasObject(name))) lacking.push(name);
    await this.fetchParts(lacking);
    const chunks: Uint8Array[] = [];
    for (const part of parts) {
      if (part.kind === "literal") {
        chunks.push(encodeUtf8(part.text));
        continue;
      }
      const json = others.get(part.hex);
      if (json !== undefined) {
        chunks.push(json);
        continue;
      }
      const name = SHA256Digest.fromHex(part.hex);
      const file = name === undefined ? undefined : await this.partFile(name);
      if (name === undefined || file === undefined) {
        throw new CodeAnalysisError({ kind: "objectMissing", text: part.hex });
      }
      chunks.push(PartedObject.inflated(file, name));
    }
    return concat(chunks);
  }

  /**
   * A part's file, read after its fetch. A collection may run between the two — the read holds no
   * gate once its fetch is done — and take the part of an artifact no manifest names any more:
   * then it is fetched again, once, which waits for the collection to end.
   *
   * @web-only see `StoreGate`
   */
  private async partFile(name: SHA256Digest): Promise<Uint8Array | undefined> {
    const file = await this.readFile(this.objectURL(name));
    if (file !== undefined || this.partSource === undefined) return file;
    await this.fetchParts([name]);
    return this.readFile(this.objectURL(name));
  }

  /**
   * The file under a cut object's name, inflated: its parts and the index of its functions.
   * Undefined for an object that is not cut; throws `objectMissing` for one not here.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.objectRoot
   */
  async objectRoot(digest: SHA256Digest): Promise<Uint8Array | undefined> {
    const stored = await this.readFile(this.objectURL(digest));
    if (stored === undefined)
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    const inflated = Gzip.decompress(stored);
    if (inflated === undefined || PartedObject.root(inflated) === undefined) return undefined;
    return inflated;
  }

  /**
   * A cut object's root as its gzip file, as `objectRoot` reads it; undefined for an object that
   * is not cut.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.gzippedObjectRoot
   */
  async gzippedObjectRoot(digest: SHA256Digest): Promise<Uint8Array | undefined> {
    const stored = await this.readFile(this.objectURL(digest));
    if (stored === undefined)
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    const inflated = Gzip.decompress(stored);
    if (inflated === undefined || PartedObject.root(inflated) === undefined) return undefined;
    return stored;
  }

  /**
   * An object's whole bytes as a gzip file, from its own file when that is what it holds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.gzippedObject
   * @upstream-differs no test of the bytes (`where`): the server's, for what it may give out
   */
  async gzippedObject(digest: SHA256Digest): Promise<Uint8Array> {
    const stored = await this.readFile(this.objectURL(digest));
    if (stored === undefined)
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    const inflated = Gzip.decompress(stored);
    if (inflated !== undefined && PartedObject.root(inflated) === undefined) {
      if (!SHA256Digest.of(inflated).equals(digest)) {
        throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
      }
      return stored;
    }
    return Gzip.compress(await this.unpacked(stored, digest));
  }

  /**
   * The objects a kept object needs besides itself; nothing for one that is not cut.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.parts
   */
  async parts(digest: SHA256Digest): Promise<SHA256Digest[]> {
    const stored = await this.readFile(this.objectURL(digest));
    const inflated = stored === undefined ? undefined : Gzip.decompress(stored);
    const parts = inflated === undefined ? undefined : PartedObject.root(inflated);
    if (parts === undefined) return [];
    return parts.flatMap((part) =>
      part.kind === "object" ? (SHA256Digest.fromHex(part.hex) ?? []) : []
    );
  }

  // MARK: - The code index (ContentStore+CodeIndex)

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.indexesURL */
  get indexesURL(): string {
    return joinPath(this.root, "indexes", `v${CodeIndexRecord.currentVersion}`);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.indexRecordURL */
  private indexRecordURL(artifact: SHA256Digest): string {
    return joinPath(this.indexesURL, "artifacts", `${artifact.hex}.json`);
  }

  /**
   * Whether the store keeps a module's bytes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.hasModuleBytes
   */
  async hasModuleBytes(module: SHA256Digest): Promise<boolean> {
    return this.hasObject(module);
  }

  /**
   * The record kept for an artifact, as it is: not checked, not made.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.storedCodeIndex
   */
  async storedCodeIndex(artifact: SHA256Digest): Promise<CodeIndexRecordValue | undefined> {
    const data = await this.readFile(this.indexRecordURL(artifact));
    if (data === undefined) return undefined;
    try {
      const record = CodeIndexRecord.decode(readJSON(data), "$");
      if (record.version !== CodeIndexRecord.currentVersion || !record.artifact.equals(artifact)) {
        return undefined;
      }
      return record;
    } catch {
      return undefined;
    }
  }

  /**
   * The digest of the library registry the store reads functions through now.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.registryState
   */
  async registryState(): Promise<string> {
    const data = await this.readFile(this.libraryIndexURL);
    return data === undefined ? "none" : SHA256Digest.of(data).hex;
  }

  /**
   * The index of an artifact of `module`. A mirror asks its server, and keeps the answer; out of
   * reach, it answers with what it kept.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.codeIndex
   * @upstream-differs a store with no source has nowhere to take an index from and answers what
   * it kept: making one (`makeCodeIndex`) is the server's. A mirror's fetch holds the gate
   * against a collection (`StoreGate`)
   */
  async codeIndex(artifact: SHA256Digest, module: SHA256Digest): Promise<CodeIndexRecordValue> {
    const index = this.partSource?.index;
    if (index !== undefined)
      return this.fetching(() => this.fetchedCodeIndex(index, artifact, module));
    const kept = await this.storedCodeIndex(artifact);
    if (kept === undefined)
      throw new CodeAnalysisError({ kind: "objectMissing", text: artifact.hex });
    return kept;
  }

  /** `codeIndex` from the source, or what was kept when the source fails. */
  private async fetchedCodeIndex(
    index: NonNullable<PartSource["index"]>,
    artifact: SHA256Digest,
    module: SHA256Digest
  ): Promise<CodeIndexRecordValue> {
    try {
      const data = await index(artifact, module);
      if (data !== undefined) {
        let record: CodeIndexRecordValue;
        try {
          record = CodeIndexRecord.decode(readJSON(data), "$");
        } catch (error) {
          throw new CodeAnalysisError({
            kind: "io",
            text: error instanceof DecodingError ? error.message : errorText(error),
          });
        }
        if (record.version !== CodeIndexRecord.currentVersion) {
          throw new CodeAnalysisError({
            kind: "indexVersion",
            found: record.version,
            expected: CodeIndexRecord.currentVersion,
          });
        }
        if (!record.artifact.equals(artifact)) {
          throw new CodeAnalysisError({ kind: "objectCorrupt", text: artifact.hex });
        }
        await this.atomicWrite(data, this.indexRecordURL(artifact));
        return record;
      }
    } catch (error) {
      const kept = await this.storedCodeIndex(artifact);
      if (kept !== undefined) return kept;
      throw error;
    }
    throw new CodeAnalysisError({ kind: "objectMissing", text: artifact.hex });
  }

  /**
   * Whether `module` names `artifact`: an analysis of it, or a revision in its history.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.artifact
   */
  async artifactIsOf(artifact: SHA256Digest, module: SHA256Digest): Promise<boolean> {
    for (const recipe of await this.recipes(module)) {
      try {
        if ((await this.analysis(module, recipe))?.artifact.sha256.equals(artifact)) return true;
      } catch {
        // An unreadable manifest names nothing.
      }
    }
    try {
      const history = await this.reviewHistory(module);
      if (history?.revisions.some((revision) => revision.artifact?.equals(artifact))) return true;
    } catch {
      // Nor does an unreadable history.
    }
    return (await this.conflicts()).some(
      (manifest) =>
        manifest.module.sha256.equals(module) && manifest.artifact.sha256.equals(artifact)
    );
  }

  /**
   * The nodes and their usages a record names; a mirror fetches the object when it lacks it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.codeIndexNodes
   */
  async codeIndexNodes(record: CodeIndexRecordValue): Promise<CodeIndexNodes> {
    const nodes = await this.readIndexObject(record.nodes, CodeIndexNodes.decode, "CodeIndexNodes");
    for (const version of [nodes.version, nodes.usages.version]) {
      if (version !== CodeIndexRecord.currentVersion) {
        throw new CodeAnalysisError({
          kind: "indexVersion",
          found: version,
          expected: CodeIndexRecord.currentVersion,
        });
      }
    }
    return nodes;
  }

  /**
   * The usages of these objects, each by its name; a mirror fetches what it lacks of them in one
   * go.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.functionUsageParts
   */
  async functionUsageParts(names: readonly SHA256Digest[]): Promise<Map<string, CodeUsagePart>> {
    const unique = new Map(names.map((name) => [name.hex, name]));
    const lacking: SHA256Digest[] = [];
    for (const name of unique.values()) if (!(await this.hasObject(name))) lacking.push(name);
    await this.fetchParts(lacking);
    const parts = new Map<string, CodeUsagePart>();
    for (const name of unique.values()) {
      const part = await this.readIndexObject(name, CodeUsagePart.decode, "Part");
      if (part.version !== CodeIndexRecord.currentVersion) {
        throw new CodeAnalysisError({
          kind: "indexVersion",
          found: part.version,
          expected: CodeIndexRecord.currentVersion,
        });
      }
      parts.set(name.hex, part);
    }
    return parts;
  }

  /**
   * The whole index a record names, read at once: what an agent asks.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.codeIndexContents
   */
  async codeIndexContents(
    record: CodeIndexRecordValue
  ): Promise<{ nodes: CodeNodes; usages: CodeUsages }> {
    const nodes = await this.codeIndexNodes(record);
    const parts = await this.functionUsageParts(record.functions.map((fn) => fn.usages));
    const usages = new CodeUsages();
    usages.addNodesPart(nodes.usages);
    for (const fn of record.functions) {
      const part = parts.get(fn.usages.hex);
      if (part !== undefined) usages.addPart(part, fn.entry);
    }
    return { nodes: nodes.nodes, usages };
  }

  /**
   * An index object, read as `read` decodes it; `kind` is the name Swift's `\(T.self)` gives the
   * type, which a TypeScript type does not carry at run time.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.readIndexObject
   */
  private async readIndexObject<T>(name: SHA256Digest, read: Read<T>, kind: string): Promise<T> {
    if (!(await this.hasObject(name))) await this.fetchParts([name]);
    const data = await this.object(name);
    try {
      return read(readJSON(data), "$");
    } catch (error) {
      // `object` checked the hash: the bytes are the object's, and are no JSON of this kind.
      throw new CodeAnalysisError({
        kind: "objectUnreadable",
        text: name.hex,
        type: kind,
        reason: error instanceof DecodingError ? error.message : errorText(error),
      });
    }
  }

  /**
   * The objects the kept artifacts' indexes name, and the modules' bytes of the kept analyses.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.indexObjects
   */
  async indexObjects(
    artifacts: readonly SHA256Digest[],
    modules: readonly SHA256Digest[]
  ): Promise<SHA256Digest[]> {
    const kept = new Map(modules.map((module) => [module.hex, module]));
    for (const artifact of artifacts) {
      const record = await this.storedCodeIndex(artifact);
      if (record === undefined) continue;
      for (const each of CodeIndexRecord.objects(record)) kept.set(each.hex, each);
    }
    return [...kept.values()];
  }

  /**
   * Lets go of the records of artifacts no longer kept, the names of usages whose objects are
   * gone, and indexes of another version.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#ContentStore.pruneIndexes
   */
  async pruneIndexes(artifacts: ReadonlySet<string>, objects: ReadonlySet<string>): Promise<void> {
    const all = joinPath(this.root, "indexes");
    const current = lastPathComponent(this.indexesURL);
    for (const folder of await this.contents(all)) {
      if (lastPathComponent(folder) !== current) await this.files.remove(folder);
    }
    for (const path of await this.contents(joinPath(this.indexesURL, "artifacts"))) {
      const name = lastPathComponent(path).replace(/\.[^.]*$/u, "");
      const digest = SHA256Digest.fromHex(name);
      if (digest === undefined || !artifacts.has(digest.hex)) await this.files.remove(path);
    }
    for (const path of await this.contents(joinPath(this.indexesURL, "functions"))) {
      const data = await this.readFile(path);
      const text = data === undefined ? undefined : trimWhitespacesAndNewlines(decodeUtf8(data));
      const digest = text === undefined ? undefined : SHA256Digest.fromHex(text);
      if (digest === undefined || !objects.has(digest.hex)) await this.files.remove(path);
    }
  }

  // MARK: - The GUID registry (GuidRegistry)

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ContentStore.guidsURL */
  get guidsURL(): string {
    return joinPath(this.root, "guids");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ContentStore.guidRegistryURL */
  get guidRegistryURL(): string {
    return joinPath(this.guidsURL, "registry.json");
  }

  /**
   * The registry; empty while it was never seeded.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ContentStore.guidRegistry
   */
  async guidRegistry(): Promise<GuidRegistry> {
    if (!(await this.hasFile(this.guidRegistryURL))) return GuidRegistry.make();
    return this.decodeFile(this.guidRegistryURL, GuidRegistry.decode);
  }

  /**
   * The registry as the server holds it, written into a mirror.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ContentStore.mirrorGuids
   * @upstream-differs the copy holds the gate against a collection (`StoreGate`)
   */
  async mirrorGuids(registry: GuidRegistry): Promise<void> {
    // A mirror's copy waits while a collection runs on the root (`StoreGate`): its sweep of empty
    // folders would take a manifest written into one it found empty.
    return this.fetching(() => this.writeGuids(registry));
  }

  private async writeGuids(registry: GuidRegistry): Promise<void> {
    const data = ContentStore.encode(GuidRegistry.encode(registry));
    if (!sameBytes(await this.readFile(this.guidRegistryURL), data)) {
      await this.atomicWrite(data, this.guidRegistryURL);
    }
  }

  // MARK: - The EC register registry (ECRegisterRegistry)

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registersURL */
  get registersURL(): string {
    return joinPath(this.root, "registers");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerFileURL */
  registerFileURL(chip: string): string {
    return joinPath(this.registersURL, `${chip}.json`);
  }

  /**
   * The chips whose file the store holds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerChips
   */
  async registerChips(): Promise<string[]> {
    return (await this.files.list(this.registersURL))
      .filter((name) => !name.startsWith(".") && name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter((chip) => ECRegisterChip.named(chip) !== undefined)
      .sort(compareStrings);
  }

  /**
   * Each file's version and counts.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerSummaries
   */
  async registerSummaries(): Promise<ECRegisterChipSummary[]> {
    const summaries: ECRegisterChipSummary[] = [];
    for (const chip of await this.registerChips()) {
      const file = await this.registerFile(chip);
      summaries.push({
        chip,
        version: file.version,
        registers: Object.keys(ECRegisterFile.standing(file, "register")).length,
        irqs: Object.keys(ECRegisterFile.standing(file, "irq")).length,
      });
    }
    return summaries;
  }

  /**
   * A chip's file; empty at version 0 while it was never seeded.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerFile
   */
  async registerFile(chip: string): Promise<ECRegisterFile> {
    const model = ContentStore.registerChip(chip);
    const path = this.registerFileURL(model.id);
    if (!(await this.hasFile(path))) return ECRegisterFile.make(model.id);
    return this.decodeFile(path, ECRegisterFile.decode);
  }

  /**
   * A chip's file as the server holds it, written into a mirror.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.mirrorRegisters
   * @upstream-differs the copy holds the gate against a collection (`StoreGate`)
   */
  async mirrorRegisters(file: ECRegisterFile): Promise<void> {
    // A mirror's copy waits while a collection runs on the root (`StoreGate`): its sweep of empty
    // folders would take a manifest written into one it found empty.
    return this.fetching(() => this.writeRegisters(file));
  }

  private async writeRegisters(file: ECRegisterFile): Promise<void> {
    const model = ContentStore.registerChip(file.chip);
    const path = this.registerFileURL(model.id);
    const data = ContentStore.encode(ECRegisterFile.encode(file));
    if (!sameBytes(await this.readFile(path), data)) await this.atomicWrite(data, path);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerChip */
  static registerChip(chip: string): ECRegisterChip {
    const model = ECRegisterChip.named(chip);
    if (model === undefined) {
      throw new CodeAnalysisError({
        kind: "invalidName",
        text: `no register registry for chip ${chip}: known are ${ECRegisterChip.all.map((each) => each.id).join(", ")}`,
      });
    }
    return model;
  }

  // MARK: - The library registry (LibraryRegistry)

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryURL */
  get libraryURL(): string {
    return joinPath(this.root, "library");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryIndexURL */
  get libraryIndexURL(): string {
    return joinPath(this.libraryURL, "index.json");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryHistoryURL */
  libraryHistoryURL(id: string): string {
    return joinPath(this.libraryURL, "history", `${id}.json`);
  }

  /**
   * The registry's index; empty while nothing was ever offered.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryIndex
   * @upstream-differs decoded on every call, where upstream keeps the last decoded index per file
   * (`LibraryIndexReading`) for a publish that asks a dozen times
   */
  async libraryIndex(): Promise<LibraryIndex> {
    if (!(await this.hasFile(this.libraryIndexURL))) return LibraryIndex.make();
    let index: LibraryIndex;
    try {
      const data = await this.readFile(this.libraryIndexURL);
      if (data === undefined) throw new Error("the file is gone");
      index = LibraryIndex.decode(readJSON(data), "$");
    } catch (error) {
      // The reason alone: the error names the file.
      throw new CodeAnalysisError({
        kind: "storeUnreadable",
        file: this.libraryIndexURL,
        module: undefined,
        why: errorText(error),
      });
    }
    // Written down with the index's next write.
    return { ...index, libraries: LibraryIndex.declaredLibraries(index) };
  }

  /**
   * One entry's history, undefined for an id the registry does not hold.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryHistory
   * @upstream-differs also refuses an id Windows will not make a file of (`isPortableName`): on
   * Windows `CON.json` is the console, not a file
   */
  async libraryHistory(id: string): Promise<LibraryHistory | undefined> {
    if (!SafeName.isSafe(id) || !isPortableName(id)) {
      throw new CodeAnalysisError({ kind: "invalidName", text: id });
    }
    const path = this.libraryHistoryURL(id);
    if (!(await this.hasFile(path))) return undefined;
    return this.decodeFile(path, LibraryHistory.decode);
  }

  /**
   * Makes the registry's index what a served store holds: a mirror's copy. An unchanged index is
   * not written again, as a manifest is not.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.mirrorLibrary
   * @upstream-differs the copy holds the gate against a collection (`StoreGate`)
   */
  async mirrorLibrary(index: LibraryIndex): Promise<void> {
    // A mirror's copy waits while a collection runs on the root (`StoreGate`): its sweep of empty
    // folders would take a manifest written into one it found empty.
    return this.fetching(() => this.writeLibrary(index));
  }

  private async writeLibrary(index: LibraryIndex): Promise<void> {
    const data = ContentStore.encode(LibraryIndex.encode(index));
    if (!sameBytes(await this.readFile(this.libraryIndexURL), data)) {
      await this.atomicWrite(data, this.libraryIndexURL);
    }
  }

  /**
   * Every object the registry names: each entry's current object and every version its history
   * keeps, a body taken out, and the bodies' code.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryObjects
   */
  async libraryObjects(): Promise<SHA256Digest[]> {
    // One that cannot be read is an error: what it names would be deleted.
    const index = await this.libraryIndex();
    const objects = new Map<string, SHA256Digest>();
    const add = (digest: SHA256Digest | undefined) => {
      if (digest !== undefined) objects.set(digest.hex, digest);
    };
    const takenOut = Object.values(index.takenOut ?? {});
    for (const entry of Object.values(index.entries)) {
      add(entry.entry);
      for (const variant of entry.variants) add(variant.code);
    }
    for (const out of takenOut) {
      add(out.entry);
      add(out.variant.code);
    }
    const ids = new Set([...Object.keys(index.entries), ...takenOut.map((out) => out.id)]);
    for (const id of ids) {
      const history = await this.libraryHistory(id);
      for (const version of history?.versions ?? []) add(version.entry);
    }
    return [...objects.values()];
  }

  // MARK: - The records a review names (ModuleRecords)

  /**
   * The records of the review document the manifest's reading names; undefined when it names
   * none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ContentStore.moduleRecords
   */
  async moduleRecords(manifest: AnalysisManifest): Promise<ModuleRecords | undefined> {
    const digest = manifest.reading?.review;
    if (digest === undefined) return undefined;
    return ModuleRecords.of(await this.object(digest));
  }

  /**
   * How the review says each field's value is shown, by type and field, or undefined when the
   * manifest names no review.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ContentStore.reviewDisplays
   */
  async reviewDisplays(
    manifest: AnalysisManifest
  ): Promise<Record<string, Record<string, FieldDisplay>> | undefined> {
    const digest = manifest.reading?.review;
    if (digest === undefined) return undefined;
    return reviewDisplaysIn(await this.object(digest));
  }

  /**
   * The C of every type the review defined, by name, or undefined when the manifest names no
   * review.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleRecords.swift#ContentStore.reviewTypes
   */
  async reviewTypes(manifest: AnalysisManifest): Promise<Record<string, string> | undefined> {
    const digest = manifest.reading?.review;
    if (digest === undefined) return undefined;
    return reviewTypesIn(await this.object(digest));
  }
}
