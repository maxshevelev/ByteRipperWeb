import { ContentStore, StoreGate } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import type { Read } from "@/core/codeAnalysis/json";
import { LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import { SafeName, type SHA256Digest } from "@/core/codeAnalysis/models";
import {
  type RemoteStore,
  RemoteStoreFailure,
  type StoreSignal,
} from "@/core/codeAnalysis/remoteStore";
import { ServedStoreProtocol } from "@/core/codeAnalysis/servedStoreProtocol";
import { TranslationList } from "@/core/codeAnalysis/servedTranslations";
import { isPortableName, joinPath, type StoreFiles } from "@/core/codeAnalysis/storeFiles";

/**
 * A local copy of a served store, which the app reads as it reads its own.
 *
 * The mirror is a `ContentStore` in a folder of its own, named by the served store's identity.
 * Manifests and histories are copied as the server decided them; objects are fetched the first
 * time something reads them and kept, since they never change: of a cut artifact its root, and
 * of its functions those something asked for.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror
 * @upstream-differs a class, not an actor: its calls interleave at their awaits as an actor's
 * do, and its files go through an injected `StoreFiles`. Every call that reaches the server takes
 * a signal
 */
export class StoreMirror {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.remote */
  readonly remote: RemoteStore;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.mirrorsRoot */
  readonly mirrorsRoot: string;
  readonly files: StoreFiles;

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.mirror */
  private mirror: ContentStore | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.storeID */
  private storeID: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.epoch */
  private epoch: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.seq */
  private seq = 0;
  /**
   * The tags of the lists the mirror holds as the server gave them, so that connecting again reads
   * only what is new. For this run: another build may keep more of a list than the one that wrote
   * the mirror. Two builds that run on one mirror at a time are not provided for.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.tags
   */
  private readonly tags = new Map<string, string>();
  /**
   * Told the server's word on what an agent may be given (`accessForWord`) as each answer brings
   * it, before anything is copied; undefined from a server that predates it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.agentTools
   */
  private readonly agentTools: (word: string | undefined) => void;

  /**
   * Told whether the server gives a module's own bytes, as each `hello` brings it, before anything
   * is copied; undefined from a server that predates the word.
   *
   * @web-only the owner's decision of 2026-12-31; upstream's `6a007bf6`, past the baseline
   */
  private readonly givesModules: (word: boolean | undefined) => void;

  /**
   * @param mirrorsRoot the folder holding one mirror per served store.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.init
   */
  constructor(
    remote: RemoteStore,
    files: StoreFiles,
    mirrorsRoot: string,
    agentTools: (word: string | undefined) => void = () => undefined,
    givesModules: (word: boolean | undefined) => void = () => undefined
  ) {
    this.givesModules = givesModules;
    this.agentTools = agentTools;
    this.remote = remote;
    this.files = files;
    this.mirrorsRoot = mirrorsRoot;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.root */
  static root(storeID: string, mirrorsRoot: string): string {
    return joinPath(mirrorsRoot, storeID);
  }

  /**
   * The mirror, made current: read the server's hello, open the mirror folder for its store and
   * copy every module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.connect
   */
  async connect(signal?: StoreSignal): Promise<ContentStore> {
    const hello = await this.remote.hello(signal);
    this.agentTools(hello.agentTools);
    this.givesModules(hello.givesModules);
    // Given up meanwhile for another server: its store may be the same one, and must go on asking
    // that other.
    if (signal?.aborted === true) throw signal.reason ?? new Error("The connection was given up.");
    const store = await this.open(hello.store);
    await this.syncAll(store, signal);
    this.epoch = hello.epoch;
    this.seq = hello.seq;
    return store;
  }

  /**
   * The mirror of the store this one last connected to, without the network: what the app reads
   * while the server is out of reach.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.offline
   */
  async offline(storeID: string): Promise<ContentStore> {
    return this.open(storeID);
  }

  /**
   * Whether the last `follow` may have changed the server's catalogue: its book changed, a module
   * changed (its review level, its revision), or the mirror was copied again from the start.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.catalogueMayHaveChanged
   */
  get catalogueMayHaveChanged(): boolean {
    return this.catalogueChanged;
  }

  private catalogueChanged = false;

  /**
   * Whether the last `follow` copied the translations' list, or copied everything again: a
   * description on screen may have another text now.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.translationsMayHaveChanged
   */
  get translationsMayHaveChanged(): boolean {
    return this.translationsChanged;
  }

  private translationsChanged = false;

  /**
   * Waits up to `wait` seconds for the server to change, and copies what changed. Returns the
   * modules copied.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.follow
   */
  async follow(wait = 25, signal?: StoreSignal): Promise<SHA256Digest[]> {
    this.catalogueChanged = false;
    this.translationsChanged = false;
    const store = this.mirror;
    const epoch = this.epoch;
    if (store === undefined || epoch === undefined) {
      await this.connect(signal);
      this.catalogueChanged = true;
      this.translationsChanged = true;
      return [];
    }
    const changes = await this.remote.changes(this.seq, epoch, wait, signal);
    if (changes.agentTools !== undefined) this.agentTools(changes.agentTools);
    if (changes.store !== this.storeID) {
      // The server now serves another store: start over in its mirror.
      await this.connect(signal);
      this.catalogueChanged = true;
      this.translationsChanged = true;
      return [];
    }
    if (changes.resync || changes.epoch !== epoch) {
      // Started again, perhaps as another build: what it said of itself is asked again.
      if (changes.epoch !== epoch) {
        this.givesModules((await this.remote.hello(signal)).givesModules);
      }
      await this.syncAll(store, signal);
      this.epoch = changes.epoch;
      this.seq = changes.seq;
      this.catalogueChanged = true;
      this.translationsChanged = true;
      return [];
    }
    this.catalogueChanged = changes.catalogue === true || changes.modules.length > 0;
    if (changes.modules.length > 0) this.tags.delete("analyses");
    for (const module of changes.modules) {
      await store.mirror(await this.remote.module(module, signal));
    }
    if (changes.library === true) await this.copyLibrary(store, signal);
    if (changes.guids === true) await this.copyGuids(store, signal);
    if (changes.translations === true) {
      await this.copyTranslations(store, signal);
      this.translationsChanged = true;
    }
    for (const chip of changes.registers ?? []) {
      await store.mirrorRegisters(await this.remote.registerFile(chip, signal));
    }
    this.seq = changes.seq;
    return [...changes.modules];
  }

  /**
   * Copies these modules as the server holds them now — after a change the feed may not report.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.refresh
   */
  async refresh(modules: readonly SHA256Digest[], signal?: StoreSignal): Promise<void> {
    const store = this.mirror;
    if (store === undefined) return;
    this.tags.delete("analyses");
    const seen = new Set<string>();
    for (const module of modules) {
      if (seen.has(module.hex)) continue;
      seen.add(module.hex);
      await store.mirror(await this.remote.module(module, signal));
    }
  }

  /**
   * The served store this mirror copies, once it has connected or opened.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.servedStoreID
   */
  get servedStoreID(): string | undefined {
    return this.storeID;
  }

  /**
   * Drops the objects no mirrored manifest or history names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.collectGarbage
   * @upstream-differs collects through a store of its own at the mirror's root, its object source
   * taken away, where upstream clears it on a copy of its struct: the mirror's own store keeps
   * fetching. The collection holds the mirror's gate alone, so no read fetches into the mirror
   * between what it decides to keep and what it deletes (`StoreGate`)
   */
  async collectGarbage(): Promise<void> {
    const mirror = this.mirror;
    if (mirror === undefined) return;
    const store = await ContentStore.open(this.files, mirror.root, { create: false });
    store.objectSource = undefined;
    store.gate = undefined;
    const gate = ContentStore.registeredGate(mirror.root);
    if (gate === undefined) await store.collectGarbage(false);
    else await gate.exclusive(() => store.collectGarbage(false));
  }

  // MARK: -

  /**
   * Makes the mirror of `id` a mirror for whoever opens it by its root, before any connection:
   * what it lacks is asked of the server. Without it the folder would be read as a store of this
   * machine's own. Returns the mirror's root.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.register
   * @upstream-differs also refuses a name Windows will not make a folder of
   * (`isPortableFolderName`), and registers the gate the root's reads and collections share
   */
  register(id: string): string {
    if (!SafeName.isSafe(id) || !StoreMirror.isPortableFolderName(id)) {
      throw new CodeAnalysisError({ kind: "invalidName", text: id });
    }
    const root = StoreMirror.root(id, this.mirrorsRoot);
    const remote = this.remote;
    // One gate for the root, whichever mirror registered it first: the location makes a mirror
    // anew at every choice, and the stores opened before it must keep the same one.
    if (ContentStore.registeredGate(root) === undefined) {
      ContentStore.registerGate(new StoreGate(), root);
    }
    // Registered, not only set: the shell opens the store by its root in many places, and each
    // of them must fetch what the mirror lacks.
    ContentStore.registerObjectSource((digest) => remote.object(digest), root);
    ContentStore.registerPartSource(
      {
        root: (digest) => remote.objectRoot(digest),
        files: (names) => remote.gzippedObjects(names),
        index: (artifact, module) => remote.codeIndexData(artifact, module),
        translations: (module) => remote.translations(module),
      },
      root
    );
    return root;
  }

  /**
   * The copy of the store `id` already here, to be read with no server to ask; undefined when
   * there is no copy. What it lacks is missing once `readAsCopy` has registered it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copy
   * @upstream-differs asynchronous, the disk being reached through `files`, and registers nothing:
   * the caller registers the copy (`readAsCopy`) once it knows no later choice has registered the
   * root as a mirror meanwhile. Also refuses a name Windows will not make a folder of, as
   * `register` does
   */
  static async copy(
    id: string,
    mirrorsRoot: string,
    files: StoreFiles
  ): Promise<string | undefined> {
    if (!SafeName.isSafe(id) || !StoreMirror.isPortableFolderName(id)) return undefined;
    const root = StoreMirror.root(id, mirrorsRoot);
    return (await files.kind(root)) === "directory" ? root : undefined;
  }

  /**
   * Makes the copy at `root` read as a copy by whoever opens it: what it lacks is missing, and is
   * not made here as a store of this machine's own would, nor asked of a server.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copy
   * @upstream-differs the registration half of `copy`, synchronous, so that it follows the check of
   * a later choice with no wait between them
   */
  static readAsCopy(root: string): void {
    const missing = (digest: SHA256Digest): never => {
      throw new CodeAnalysisError({ kind: "objectMissing", text: digest.hex });
    };
    ContentStore.registerObjectSource(async (digest) => missing(digest), root);
    ContentStore.registerPartSource(
      {
        root: async () => undefined,
        files: async () => new Map(),
        index: async (digest) => missing(digest),
      },
      root
    );
  }

  /**
   * Whether Windows makes a folder of this name as it is: not a device's name (CON, PRN, AUX, NUL,
   * COM1–COM9, LPT1–LPT9, in any case, with an extension or without), and not ending in a dot or
   * a space, which Windows drops. The store's identity comes from the server, and becomes the
   * mirror's folder.
   *
   * @web-only upstream's mirror lives on macOS, which takes every safe name as it is; the shell
   * runs on Windows too
   */
  static isPortableFolderName(name: string): boolean {
    return isPortableName(name);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.open */
  private async open(id: string): Promise<ContentStore> {
    if (this.mirror !== undefined && this.storeID === id) {
      const mirror = this.mirror;
      // Deleted while the app runs: all of it is copied again.
      if ((await this.files.kind(mirror.root)) === undefined) this.tags.clear();
      return mirror;
    }
    const store = await ContentStore.open(this.files, this.register(id));
    this.mirror = store;
    this.storeID = id;
    this.epoch = undefined;
    this.seq = 0;
    this.tags.clear();
    return store;
  }

  /**
   * Every module as the server holds it, and every module the server no longer lists emptied;
   * then the registries, from a server that has them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.syncAll
   */
  private async syncAll(store: ContentStore, signal?: StoreSignal): Promise<void> {
    await this.copyList("analyses", ServedStoreProtocol.modules.decode, signal, async (served) => {
      const names = new Set(served.modules.map((module) => module.module.hex));
      for (const module of served.modules) await store.mirror(module);
      for (const module of await store.modules()) {
        if (!names.has(module.hex)) {
          await store.mirror({ module, manifests: [], history: undefined });
        }
      }
    });
    /** A server from before a registry has no route for it: its mirror simply has none. */
    const unlessOlder = async (copied: Promise<void>): Promise<void> => {
      try {
        await copied;
      } catch (error) {
        if (!RemoteStoreFailure.isRefused(error, 404)) throw error;
      }
    };
    // Any other failure is this sync's: the links would have no text, and nothing would ask for
    // the registry again.
    await unlessOlder(this.copyLibrary(store, signal));
    await unlessOlder(this.copyGuids(store, signal));
    // Nor one before the translations: a copy of a newer one keeps none.
    try {
      await this.copyTranslations(store, signal);
    } catch (error) {
      if (!RemoteStoreFailure.isRefused(error, 404)) throw error;
      // The same list from a newer build later is one to read again.
      this.tags.delete("translations");
      await store.mirrorTranslations({ modules: [] });
    }
    await unlessOlder(
      (async () => {
        for (const chip of await this.remote.registerChips(signal)) {
          await store.mirrorRegisters(await this.remote.registerFile(chip.chip, signal));
        }
      })()
    );
  }

  /**
   * Asks for a list and copies it, when it is not the one copied last. The tag is kept once all of
   * it is copied.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copy
   */
  private async copyList<T>(
    list: string,
    read: Read<T>,
    signal: StoreSignal | undefined,
    write: (value: T) => Promise<void>
  ): Promise<void> {
    const asked = this.storeID;
    const { value, tag } = await this.remote.list(list, read, this.tags.get(list), signal);
    // Another store was opened meanwhile: the answer is not of this one.
    if (this.storeID !== asked) throw new Error("Another store was opened meanwhile.");
    if (value === undefined) return;
    this.tags.delete(list);
    await write(value);
    if (tag !== undefined && this.storeID === asked) this.tags.set(list, tag);
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copyLibrary */
  private copyLibrary(store: ContentStore, signal?: StoreSignal): Promise<void> {
    return this.copyList("library", LibraryIndex.decode, signal, (index) =>
      store.mirrorLibrary(index)
    );
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copyGuids */
  private copyGuids(store: ContentStore, signal?: StoreSignal): Promise<void> {
    return this.copyList("guids", GuidRegistry.decode, signal, (registry) =>
      store.mirrorGuids(registry)
    );
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/StoreMirror.swift#StoreMirror.copyTranslations */
  private copyTranslations(store: ContentStore, signal?: StoreSignal): Promise<void> {
    return this.copyList("translations", TranslationList.decode, signal, (list) =>
      store.mirrorTranslations(list)
    );
  }
}
