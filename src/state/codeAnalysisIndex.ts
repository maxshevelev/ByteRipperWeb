import { AgentCancelled, type CancelSignal } from "@/core/agent/agentTool";
import { RefusalForms } from "@/core/codeAnalysis/agentIndexWords";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { decodingOneFunction } from "@/core/codeAnalysis/codeArtifactOneFunction";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeUsagePart } from "@/core/codeAnalysis/codeUsages";
import { CodeIndexNodes } from "@/core/codeAnalysis/contentStore";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { ECRegisterFile, type ECRegisterPin } from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { readArray, readDictionary, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryHistory, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  functionsThroughRegistry,
  type RegistryReader,
  throughRegistry,
} from "@/core/codeAnalysis/libraryView";
import { AnalysisManifest, ReviewHistory, type SHA256Digest } from "@/core/codeAnalysis/models";
import type { CatalogPanelState } from "@/core/workspace/workspace";
import { type CodeAnalysisBridge, codeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { type CodeAnalysisSnapshot, codeAnalysisStore } from "@/state/codeAnalysisStore";
import {
  type CatalogModuleOpened,
  type CatalogPanelRead,
  type CodeIndexSource,
  type CodeRegistries,
  type IndexReading,
  installCodeAnalyses,
} from "@/tools/codeAnalysisSource";

/**
 * The index of the stored code analyses as the page holds it, handed to the tools
 * (`installCodeAnalyses`): loaded from the shell's client in one answer, and loaded again whenever
 * the mirror changes or a mirror comes or goes. Without a token the copy already made is read as
 * a mirror is; with none — no server read yet — it is empty, and nothing is hashed or badged; in a
 * browser nothing is installed at all.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeAnalysisIndex
 * @upstream-differs one index for the page, read over IPC from the main process's mirror, where
 * upstream's panel loads its own from the store's folder; the change feed is what reloads it, in
 * place of upstream's folder watch and its slow poll
 * @upstream-differs an artifact and its functions cross as published text, and the page reads
 * them through the library registry (`throughRegistry`) with the registry's index and objects
 * asked over the same bridge, where upstream's store reads them so before handing them over
 */

let stop: (() => void) | undefined;

/**
 * How often a question to the server's Ghidra looks whether the agent withdrew its call: the
 * agent's signal is read, not heard.
 */
const LIVE_CANCEL_CHECK_MS = 100;

/**
 * Starts following the shell's client for its index; nothing in a browser. Called again, it
 * replaces the following before it, which installs nothing from then on — not even a load it
 * still has under way.
 */
export function followCodeAnalysisIndex(bridge = codeAnalysisBridge()): void {
  if (bridge === undefined) return;
  stop?.();
  // This following's own life: one stopped, or replaced by another, installs nothing more.
  const life = { alive: true };
  let held = CodeAnalysisIndex.empty;
  let seen: { readonly hasMirror: boolean; readonly changes: number } | undefined;
  // One load at a time, and at most one more behind it: a burst of changes is read once.
  let running = false;
  let queued = false;
  let wanted = false;
  // Whether the index the tools hold is the store's yet: nothing is known until the client has
  // said whether there is a mirror and, if there is, its index has been read once since it came. A
  // read that failed is told as such, never as an empty store, and asked again by the next call.
  let reading: IndexReading | undefined;
  let settled: ((reading: IndexReading) => void) | undefined;
  let next: Promise<IndexReading> = Promise.resolve({ index: CodeAnalysisIndex.empty });
  // What is read from here on is waited for: the calls until then share the one wait.
  const unknown = (): void => {
    reading = undefined;
    if (settled !== undefined) return;
    next = new Promise<IndexReading>((resolve) => {
      settled = resolve;
    });
  };
  unknown();
  const settle = (now: IndexReading): void => {
    reading = now;
    settled?.(now);
    settled = undefined;
  };
  const readIndex = (): Promise<IndexReading> => {
    if (reading === undefined) return next;
    if (!("failure" in reading)) return Promise.resolve(reading);
    // The last read failed, and nothing may move to read it again: this call does.
    unknown();
    void load();
    return next;
  };
  const object = async (digest: SHA256Digest): Promise<Uint8Array> =>
    bridge.request({ op: "object", digest: digest.hex });
  // The registry's entries and code, by digest: an object never changes under its digest, so the
  // last few hundred read are kept across reads and mirror changes alike — a module of many
  // library functions asks each once, not on every open.
  // @web-only upstream reads them from the local disk; here each is a request to the main process
  const registryObjects = new Map<string, Promise<Uint8Array>>();
  const registryObject = (digest: SHA256Digest): Promise<Uint8Array> => {
    const kept = registryObjects.get(digest.hex);
    if (kept !== undefined) {
      registryObjects.delete(digest.hex);
      registryObjects.set(digest.hex, kept);
      return kept;
    }
    const asked = object(digest);
    registryObjects.set(digest.hex, asked);
    asked.catch(() => {
      if (registryObjects.get(digest.hex) === asked) registryObjects.delete(digest.hex);
    });
    while (registryObjects.size > 512) {
      const oldest = registryObjects.keys().next().value;
      if (oldest === undefined) break;
      registryObjects.delete(oldest);
    }
    return asked;
  };
  // A library function reads through the registry (G141), as the store reads it: the page holds
  // the text the main process sends, so it reads the registry's index and objects over the same
  // bridge. The index is asked once until the mirror changes, as upstream keeps the last decoded
  // one of its file.
  let libraryIndex: Promise<LibraryIndex> | undefined;
  // Each time the index above is let go: what the registry says may have changed.
  let registryChanges = 0;
  const registry: RegistryReader = {
    libraryIndex: () => {
      if (libraryIndex !== undefined) return libraryIndex;
      const asked = bridge
        .request({ op: "libraryIndex" })
        .then((told) => LibraryIndex.decode(readJSON(told), "$"));
      libraryIndex = asked;
      // A failed answer is asked again next time.
      asked.catch(() => {
        if (libraryIndex === asked) libraryIndex = undefined;
      });
      return asked;
    },
    object: registryObject,
  };
  // The artifacts as published, by digest: what a function read later is named against
  // (`ContentStore.functions` reads the skeleton for it). The last few the page opened.
  const published = new Map<string, Promise<CodeArtifact>>();
  const publishedArtifact = (digest: SHA256Digest): Promise<CodeArtifact> => {
    const held = published.get(digest.hex);
    if (held !== undefined) return held;
    const read = bridge.request({ op: "artifact", digest: digest.hex }).then(
      (told) => CodeArtifact.fromData(told),
      (error: unknown) => {
        // Both forms of the refusal: the panel's words as the message, the agent's beside them.
        if (!(error instanceof Error)) throw error;
        const { panel, agent } = RefusalForms.split(error.message);
        throw Object.assign(new Error(panel), { agentReason: agent });
      }
    );
    keep(digest, read);
    return read;
  };
  const keep = (digest: SHA256Digest, read: Promise<CodeArtifact>): void => {
    published.delete(digest.hex);
    published.set(digest.hex, read);
    read.catch(() => {
      if (published.get(digest.hex) === read) published.delete(digest.hex);
    });
    while (published.size > 4) {
      const oldest = published.keys().next().value;
      if (oldest === undefined) break;
      published.delete(oldest);
    }
  };
  const artifact = async (
    manifest: AnalysisManifest,
    asked?: SHA256Digest
  ): Promise<CodeArtifact> => {
    const digest = manifest.artifact.sha256;
    try {
      return throughRegistry(registry, await publishedArtifact(digest));
    } catch (error) {
      // An agent's question: the refusal's reason alone, in English, which came with it.
      const agent = (error as { agentReason?: unknown } | undefined)?.agentReason;
      if (asked !== undefined && typeof agent === "string") throw new Error(agent);
      throw error;
    }
  };
  const functions = async (
    entries: ReadonlySet<bigint> | undefined,
    digest: SHA256Digest
  ): Promise<CodeFunction[]> => {
    const told = await bridge.request(
      entries === undefined
        ? { op: "functions", digest: digest.hex }
        : {
            op: "functions",
            digest: digest.hex,
            entries: [...entries].map((entry) => new CodeAddress(entry).encode()),
          }
    );
    const read = readArray(CodeFunction.decode)(readJSON(told), "$");
    let index: LibraryIndex;
    try {
      index = await registry.libraryIndex();
    } catch {
      return read;
    }
    if (Object.keys(index.entries).length === 0 && Object.keys(index.takenOut ?? {}).length === 0) {
      return read;
    }
    return functionsThroughRegistry(registry, read, await publishedArtifact(digest), index);
  };
  // Asked of the main process, which reads the store itself: a restore at launch has no index
  // answered yet to read it from.
  const restore = async (saved: AnalysisManifest) => {
    const told = await bridge.request({
      op: "restoreCode",
      manifest: swiftJSONString(AnalysisManifest.encode(saved)),
    });
    const manifest = AnalysisManifest.decode(readJSON(told.manifest), "$");
    const opened = CodeArtifact.fromData(told.artifact);
    keep(manifest.artifact.sha256, Promise.resolve(opened));
    return { manifest, artifact: await throughRegistry(registry, opened) };
  };
  const catalogModule = async (module: string, call: string): Promise<CatalogModuleOpened> => {
    const told = await bridge.request({ op: "openCatalogModule", module, call });
    if (!told.ok) return told;
    try {
      const manifest = AnalysisManifest.decode(readJSON(told.manifest), "$");
      const opened = CodeArtifact.fromData(told.artifact);
      keep(manifest.artifact.sha256, Promise.resolve(opened));
      const artifact = await throughRegistry(registry, opened);
      return { ok: true, manifest, artifact, bytes: told.bytes };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, failure: { kind: "unreadable", message } };
    }
  };
  const restorePanel = async ({ module, code }: CatalogPanelState): Promise<CatalogPanelRead> => {
    const told = await bridge.request({
      op: "restoreCatalogPanel",
      module,
      manifest: code.manifest,
    });
    if (!told.atHand) return told;
    const { bytes, wasHere, mayComeBack } = told;
    const read = { atHand: true, bytes, wasHere, mayComeBack } as const;
    if (told.analysis === undefined) return read;
    const manifest = AnalysisManifest.decode(readJSON(told.analysis.manifest), "$");
    const opened = CodeArtifact.fromData(told.analysis.artifact);
    keep(manifest.artifact.sha256, Promise.resolve(opened));
    return {
      ...read,
      analysis: { manifest, artifact: await throughRegistry(registry, opened) },
    };
  };
  // A module's history and a revision's code, for a Code panel's comparison (G141).
  const reviewHistory = async (module: SHA256Digest): Promise<ReviewHistory | undefined> => {
    const told = readJSON(await bridge.request({ op: "reviewHistory", module: module.hex }));
    return told === null ? undefined : ReviewHistory.decode(told, "$");
  };
  const revisionCode = async (
    digest: SHA256Digest,
    revision: number,
    entry: CodeAddress | undefined,
    downloading?: (underWay: boolean) => void
  ): Promise<CodeArtifact> => {
    // What the mirror lacks is fetched first, told as a download while it comes.
    const fetch = (check: boolean) =>
      bridge.request(
        entry === undefined
          ? { op: "revisionFetch", digest: digest.hex, revision, check }
          : { op: "revisionFetch", digest: digest.hex, revision, entry: entry.encode(), check }
      );
    if (await fetch(true)) {
      downloading?.(true);
      try {
        await fetch(false);
      } finally {
        downloading?.(false);
      }
    }
    const told = await bridge.request(
      entry === undefined
        ? { op: "revisionCode", digest: digest.hex, revision }
        : { op: "revisionCode", digest: digest.hex, revision, entry: entry.encode() }
    );
    // Upstream's store decodes inside the read, so a text that does not decode is a damaged
    // object (`revisionProblem`), never the parser's own words.
    let read: CodeArtifact;
    try {
      read =
        told.whole && entry !== undefined
          ? decodingOneFunction(told.data, entry)
          : CodeArtifact.fromData(told.data);
    } catch {
      throw new Error(told.damaged);
    }
    return throughRegistry(registry, read);
  };
  const guidRegistry = async (): Promise<GuidRegistry> =>
    GuidRegistry.decode(readJSON(await bridge.request({ op: "guidRegistry" })), "$");
  // The register registry's pins of the ITE EC chip, for a Code panel's GPIO record (G141).
  const registerPins = async (): Promise<ReadonlyMap<string, ECRegisterPin>> => {
    const told = readJSON(await bridge.request({ op: "registerPins" }));
    const pins = new Map<string, ECRegisterPin>();
    if (typeof told !== "object" || told === null) return pins;
    for (const [bit, pin] of Object.entries(told as Record<string, unknown>)) {
      if (typeof pin !== "object" || pin === null) continue;
      const { pin: number, source } = pin as { pin?: unknown; source?: unknown };
      if (typeof number !== "string") continue;
      pins.set(bit, { pin: number, source: typeof source === "string" ? source : undefined });
    }
    return pins;
  };
  // A Code panel's index, read where the store is; the main process says a failure in the words
  // the dump bar shows.
  const codeIndex: CodeIndexSource = {
    record: async (artifact, module, asked) =>
      CodeIndexRecord.decode(
        readJSON(
          await bridge.request({
            op: "codeIndex",
            artifact: artifact.hex,
            module: module.hex,
            ...(asked === undefined ? {} : { asked: asked.hex }),
          })
        ),
        "$"
      ),
    nodes: async (record, asked) =>
      CodeIndexNodes.decode(
        readJSON(
          await bridge.request({
            op: "codeIndexNodes",
            record: swiftJSONString(CodeIndexRecord.encode(record)),
            ...(asked === undefined ? {} : { asked: asked.hex }),
          })
        ),
        "$"
      ),
    parts: async (names, asked) => {
      const told = readJSON(
        await bridge.request({
          op: "usageParts",
          names: names.map((name) => name.hex),
          ...(asked === undefined ? {} : { asked: asked.hex }),
        })
      );
      return new Map(
        Object.entries(readDictionary(CodeUsagePart.decode)(told, "$")).map(
          ([name, part]) => [name, part] as const
        )
      );
    },
  };
  // What the agent's registry tools read: asked of the main process each time, as upstream's
  // tools read the store's files in the call; `null` is no copy.
  const told = async (request: { readonly op: string; readonly [key: string]: string }) =>
    readJSON(await (bridge.request as (one: typeof request) => Promise<Uint8Array>)(request));
  const registries: CodeRegistries = {
    guids: async () => {
      const read = await told({ op: "registryGuids" });
      return read === null ? undefined : GuidRegistry.decode(read, "$");
    },
    library: async () => {
      const read = await told({ op: "registryLibrary" });
      return read === null ? undefined : LibraryIndex.decode(read, "$");
    },
    libraryHistory: async (id) => {
      const read = await told({ op: "registryLibraryHistory", id });
      return read === null ? undefined : LibraryHistory.decode(read, "$");
    },
    registerFile: async (chip) => {
      const read = await told({ op: "registryRegisters", chip });
      return read === null ? undefined : ECRegisterFile.decode(read, "$");
    },
    object: (digest) => bridge.request({ op: "registryObject", digest: digest.hex }),
  };
  // `code_query`'s `live` (G143, 10e), asked of the server's Ghidra in the main process, which
  // holds the server and its token. A call the agent withdraws is ended there too.
  let liveCalls = 0;
  const ghidraLive = async (
    module: SHA256Digest,
    signal?: CancelSignal
  ): Promise<boolean | undefined> => {
    liveCalls += 1;
    const call = `live-${liveCalls}`;
    const asked = bridge.request({ op: "ghidraLive", module: module.hex, call });
    let watch: ReturnType<typeof setInterval> | undefined;
    const withdrawn = new Promise<never>((_, reject) => {
      if (signal === undefined) return;
      const check = (): void => {
        if (!signal.aborted) return;
        clearInterval(watch);
        void bridge.request({ op: "cancel", call }).catch(() => undefined);
        reject(new AgentCancelled());
      };
      watch = setInterval(check, LIVE_CANCEL_CHECK_MS);
      check();
    });
    try {
      const live = await Promise.race([asked, withdrawn]);
      if (live === null) return undefined;
      if (typeof live !== "boolean") throw new Error("Not an answer of the server's Ghidra.");
      return live;
    } finally {
      clearInterval(watch);
      asked.catch(() => undefined);
    }
  };
  const descriptionTexts = async (manifest: AnalysisManifest, asking: boolean) => {
    const description = manifest.reading?.description?.hex;
    return description === undefined
      ? DescriptionTexts.make(undefined)
      : bridge.request({
          op: "descriptionTexts",
          module: manifest.module.sha256.hex,
          description,
          asking,
        });
  };
  const onTranslations = (listener: () => void) => bridge.onTranslations(listener);
  const install = (index: CodeAnalysisIndex): void => {
    if (!life.alive) return;
    held = index;
    installCodeAnalyses({
      available: true,
      index,
      object,
      descriptionTexts,
      onTranslations,
      artifact,
      functions,
      reviewHistory,
      revisionCode,
      restore,
      catalogModule,
      restorePanel,
      guidRegistry,
      libraryIndex: registry.libraryIndex,
      registryChanges: () => registryChanges,
      registerPins,
      codeIndex,
      readIndex,
      registries,
      ghidraLive,
    });
  };
  install(CodeAnalysisIndex.empty);

  const load = async (): Promise<void> => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      do {
        queued = false;
        const read = await loadIndex(bridge);
        // The mirror went while it was read, or another load is behind it: this answer is not the
        // one to show.
        if (!life.alive || !wanted || queued) continue;
        const index = "index" in read ? read.index : CodeAnalysisIndex.empty;
        // The same analyses read again are not a change: the tools do not scan again for them.
        if (!index.sameAs(held)) install(index);
        settle(read);
      } while (queued && life.alive && wanted);
    } finally {
      running = false;
    }
  };

  const follow = (snapshot: CodeAnalysisSnapshot): void => {
    // The client has not said yet whether there is a mirror: nothing is known of the store.
    if (snapshot.status === undefined) return;
    const hasMirror = snapshot.status.hasMirror === true;
    const now = { hasMirror, changes: snapshot.changes };
    if (seen !== undefined && seen.hasMirror === now.hasMirror && seen.changes === now.changes) {
      return;
    }
    // A mirror that has just come is not the empty store there was without it: its index is
    // waited for. A change of the same mirror goes on giving the index held until then.
    if (hasMirror && seen?.hasMirror !== true) unknown();
    seen = now;
    wanted = hasMirror;
    // What the registry says, and what a revision holds, may have changed with the mirror.
    libraryIndex = undefined;
    registryChanges += 1;
    // An artifact never changes under its digest: only another store's are let go.
    if (!hasMirror) published.clear();
    if (!hasMirror) {
      queued = false;
      if (!held.isEmpty) install(CodeAnalysisIndex.empty);
      // No mirror and no copy: the store holds nothing, which is the truth to tell.
      settle({ index: CodeAnalysisIndex.empty });
      return;
    }
    void load();
  };
  const unsubscribe = codeAnalysisStore.subscribe(() => follow(codeAnalysisStore.getSnapshot()));
  stop = () => {
    life.alive = false;
    unsubscribe();
    stop = undefined;
  };
  follow(codeAnalysisStore.getSnapshot());
}

/** Stops following, and puts back no analyses: a test's clean slate. */
export function stopFollowingCodeAnalysisIndex(): void {
  stop?.();
  installCodeAnalyses();
}

/**
 * The mirror's index, in one answer; the reason when the answer fails or does not read, which the
 * panels take as no analyses and the agent's tools say as it is.
 */
async function loadIndex(bridge: CodeAnalysisBridge): Promise<IndexReading> {
  try {
    const answer = await bridge.request({ op: "index" });
    const listed = readJSON(answer);
    if (!Array.isArray(listed)) return { failure: "the index does not read" };
    const manifests: AnalysisManifest[] = [];
    for (const [at, each] of listed.entries()) {
      // One manifest that does not read is left out, as the store leaves it out.
      try {
        manifests.push(AnalysisManifest.decode(each, `$[${at}]`));
      } catch {
        // skipped
      }
    }
    return { index: new CodeAnalysisIndex(manifests) };
  } catch {
    // What the bridge says is in the app's language, and the agent is answered in English: the
    // refusal says the store could not be opened, and nothing of why.
    return { failure: "the index could not be read" };
  }
}
