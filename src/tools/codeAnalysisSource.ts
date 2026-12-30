import { useSyncExternalStore } from "react";
import type { CancelSignal } from "@/core/agent/agentTool";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { CatalogModuleFailure } from "@/core/codeAnalysis/codeAnalysisShell";
import type { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import type { CodeUsagePart } from "@/core/codeAnalysis/codeUsages";
import type { CodeIndexNodes } from "@/core/codeAnalysis/contentStore";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import type { ECRegisterFile, ECRegisterPin } from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import type { LibraryHistory, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import type { AnalysisManifest, ReviewHistory, SHA256Digest } from "@/core/codeAnalysis/models";
import type { CatalogPanelState } from "@/core/workspace/workspace";

/**
 * Where a tool-module reads the stored code analyses from: the index of the usable ones, and an
 * object of the store by its digest. A tool never links the app, so the app installs what answers
 * here (`src/state/codeAnalysisIndex.ts`, over the desktop shell's client) and a tool reads it
 * through this seam alone. Where nothing is installed — a browser, which has no client — the index
 * is empty and `available` false: nothing is hashed, badged or offered.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolModule.codeAnalysisRoot
 * @upstream-differs the index and the store's objects, handed over by the app, where upstream's
 * module is told the store's folder (or nil) and reads it itself; one seam for every tool, where
 * upstream's is the UEFI tool's static
 */
export interface CodeAnalyses {
  /** Whether the app reads code analyses at all: the desktop shell's client is there. */
  readonly available: boolean;
  /** The usable analyses, by module; empty while no server is connected. */
  readonly index: CodeAnalysisIndex;
  /** An object of the store by its digest — a module's description, say. */
  readonly object: (digest: SHA256Digest) => Promise<Uint8Array>;
  /**
   * The module description a manifest's reading names, with its translations: those at hand, or
   * with `asking` those the server has to be asked for too. Nothing where the store is read by its
   * objects alone (`descriptionTexts`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#ContentStore.descriptionTexts
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly descriptionTexts?:
    | ((manifest: AnalysisManifest, asking: boolean) => Promise<DescriptionTexts>)
    | undefined;
  /** Calls back when the translations may have changed; what it returns stops it. */
  readonly onTranslations?: ((listener: () => void) => () => void) | undefined;
  /**
   * The artifact a Code panel opens on for `manifest`: a cut artifact's skeleton, or the whole.
   * Rejects when it is not to be had or does not read — an unknown script version among them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.artifactToShow
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.artifact
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.analysisCode
   * @upstream-differs asked of the app, which reads it from the shell's mirror over IPC; given
   * `asked`, the module an agent asked about, a refusal is the reason alone, in English
   */
  readonly artifact: (manifest: AnalysisManifest, asked?: SHA256Digest) => Promise<CodeArtifact>;
  /**
   * Functions of the cut artifact `artifact`, whole, by their entries, or every one for
   * undefined: what a Code panel reads a function's code with when it is first shown. Rejects
   * when they are not to be had.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.functions
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.functions
   * @upstream-differs asked of the app, which reads them from the shell's mirror over IPC
   */
  readonly functions: (
    entries: ReadonlySet<bigint> | undefined,
    artifact: SHA256Digest
  ) => Promise<CodeFunction[]>;
  /**
   * A module's review history, undefined where the store holds none: the revisions a Code panel's
   * dump bar offers to compare with.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.reviewHistory
   * @upstream-differs asked of the app, which reads it from the shell's mirror over IPC
   */
  readonly reviewHistory: (module: SHA256Digest) => Promise<ReviewHistory | undefined>;
  /**
   * Revision `revision`'s code, artifact `digest`: with `entry`, that function whole and the
   * others without their code; the whole artifact without it. Rejects with the words the dump bar
   * says a failure in, or `ANALYSIS_UNREACHABLE` for a server that could not be reached.
   *
   * `downloading` is told `true` before the code has to come from the server and `false` once it
   * has, or has failed to.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionCode
   * @upstream-differs asked of the app, which asks the shell's main process: whether to fetch,
   * the fetch and the read are three questions, so the page hears when the download starts and
   * ends
   */
  readonly revisionCode: (
    digest: SHA256Digest,
    revision: number,
    entry: CodeAddress | undefined,
    downloading?: (underWay: boolean) => void
  ) => Promise<CodeArtifact>;
  /**
   * A saved Code panel's analysis as the store holds it now: the one under `saved`'s module and
   * recipe, else `saved`, followed to a later reading under another recipe — read where the store
   * is, so that it does not wait on this page's index. Rejects with the reason in words.
   *
   * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.restoredCodeScreen
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly restore: (
    saved: AnalysisManifest
  ) => Promise<{ readonly manifest: AnalysisManifest; readonly artifact: CodeArtifact }>;
  /**
   * A module (hex) of the server's catalogue as its Code panel opens, no dump needed, or why it
   * does not. `call` names the question, for the page to end it. Nothing where the app has no
   * server to ask.
   *
   * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.load
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly catalogModule?:
    | ((module: string, call: string) => Promise<CatalogModuleOpened>)
    | undefined;
  /**
   * A Code panel of the catalogue's the session kept, read again from the store: the module's
   * bytes, and its analysis as the store holds it now.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.read
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly restorePanel?: ((state: CatalogPanelState) => Promise<CatalogPanelRead>) | undefined;
  /**
   * The GUID registry of the store the code comes from: the names every review gives a GUID.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.guidRegistry
   */
  readonly guidRegistry: () => Promise<GuidRegistry>;
  /**
   * The library registry's index of the store the code comes from: which entry holds which body,
   * and where each came from. Nothing where the app reads no registry — an empty one then.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryIndex
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly libraryIndex?: (() => Promise<LibraryIndex>) | undefined;
  /**
   * How many times what the library registry says may have changed since these analyses were
   * installed: a library function's name, signature and C are the registry's, and a change of it
   * alone installs no other analyses. Nothing for a reader whose registry does not change.
   *
   * @web-only the key of what an agent's reader keeps of a module's code (`CodeReadings.withCode`)
   */
  readonly registryChanges?: (() => number) | undefined;
  /**
   * The package pins of the ITE EC chip's bits, by bit name, from the register registry the store
   * holds; empty when it has none.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.registerPins
   * @upstream-differs asked of the app, which asks the shell's main process
   */
  readonly registerPins: () => Promise<ReadonlyMap<string, ECRegisterPin>>;
  /**
   * Where a Code panel reads its reading's code index: the store that holds the analysis made
   * it, and the panel builds nothing of it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeIndexSource.swift#CodeIndexSource.store
   * @upstream-differs asked of the app, which asks the shell's main process; the store keeps a
   * module's bytes from the analyses it mirrors, so none are handed over
   */
  readonly codeIndex: CodeIndexSource;
  /**
   * The index as the store holds it, once it has been read: waits for the first read after the
   * app starts, and says why when the read failed — what `index` cannot tell from an empty store.
   * Nothing where the index is there from the start (a test's).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.load
   * @upstream-differs the page's index is read over IPC after the page starts, where upstream's
   * agent reads the store's folder in the call
   */
  readonly readIndex?: (() => Promise<IndexReading>) | undefined;
  /**
   * The store's registries as an agent's tools read them, each as the store holds it when the
   * call comes. Nothing where the app reads no store.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.store
   * @upstream-differs asked of the app, which asks the shell's main process, where upstream's
   * tools open the store's folder
   */
  readonly registries?: CodeRegistries | undefined;
  /**
   * Whether the analysis server's Ghidra has the module open, and whether its program holds writes
   * the store has not got: undefined when no owner has it open. Throws when it cannot be known —
   * no server named, out of reach, older than the question — and when `signal` withdraws the
   * call. Nothing where the app has no server to ask.
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.init
   * @upstream-differs asked of the app, which asks the shell's main process: the server and its
   * token are there (`CurrentGhidraBackend.ownerHasUnpublishedWrites`)
   */
  readonly ghidraLive?:
    | ((module: SHA256Digest, signal?: CancelSignal) => Promise<boolean | undefined>)
    | undefined;
}

/**
 * What the agent's registry tools read of the store, each refusal in English. Undefined where no
 * store is held — the shell has copied none — as upstream's tools tell a store they cannot open.
 */
export interface CodeRegistries {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ContentStore.guidRegistry */
  readonly guids: () => Promise<GuidRegistry | undefined>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryIndex */
  readonly library: () => Promise<LibraryIndex | undefined>;
  /**
   * One entry's history; undefined where the store keeps none of it — a mirror copies the index
   * alone — or there is no store.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#ContentStore.libraryHistory
   */
  readonly libraryHistory: (id: string) => Promise<LibraryHistory | undefined>;
  /**
   * A chip's register file: an empty one where the store has none, undefined where there is no
   * store.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ContentStore.registerFile
   */
  readonly registerFile: (chip: string) => Promise<ECRegisterFile | undefined>;
  /**
   * An object of the store — an entry's review, its code — refused in English, where the Code
   * panel's `object` refuses in the interface's language.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.object
   */
  readonly object: (digest: SHA256Digest) => Promise<Uint8Array>;
}

/**
 * A module read from the catalogue, or why it was not.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening
 */
export type CatalogModuleOpened =
  | {
      readonly ok: true;
      readonly manifest: AnalysisManifest;
      readonly artifact: CodeArtifact;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly failure: CatalogModuleFailure };

/**
 * A kept panel of the catalogue as the store has it now: its module's bytes are not at hand, or
 * they are — with the analysis its screen is drawn from, or without one, which may come back when
 * the server did not say that it is gone.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.PanelRead
 */
export type CatalogPanelRead =
  | { readonly atHand: false }
  | {
      readonly atHand: true;
      readonly bytes: Uint8Array;
      /** The bytes were on this PC, not fetched just now. */
      readonly wasHere: boolean;
      readonly analysis?:
        | { readonly manifest: AnalysisManifest; readonly artifact: CodeArtifact }
        | undefined;
      /** @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#CodeRestoreFailure.mayComeBack */
      readonly mayComeBack: boolean;
    };

/** The index once read, or that it could not be (`failure`, in English, for a log). */
export type IndexReading = { readonly index: CodeAnalysisIndex } | { readonly failure: string };

/**
 * Where a pane reads its reading's code index (`ContentStore+CodeIndex`). Each call may take a
 * while — a mirror asks its server — and rejects with the words a dump bar says it in; given
 * `asked`, the module an agent asked about, with the agent's words (`agentIndexWords`).
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeIndexSource.swift#CodeIndexSource
 * @upstream-differs each read takes the module an agent asked about: the store's side alone knows
 * what failed, and tells the page words rather than its reasons, the panel's or the agent's
 */
export interface CodeIndexSource {
  /**
   * The index's record for an artifact of the module.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeIndexSource.swift#CodeIndexSource.record
   */
  readonly record: (
    artifact: SHA256Digest,
    module: SHA256Digest,
    asked?: SHA256Digest
  ) => Promise<CodeIndexRecord>;
  /**
   * The nodes and their usages a record names.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeIndexSource.swift#CodeIndexSource.nodes
   */
  readonly nodes: (record: CodeIndexRecord, asked?: SHA256Digest) => Promise<CodeIndexNodes>;
  /**
   * Functions' usages by the objects' names, all of them asked at once, by each name's hex.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeIndexSource.swift#CodeIndexSource.parts
   */
  readonly parts: (
    names: readonly SHA256Digest[],
    asked?: SHA256Digest
  ) => Promise<Map<string, CodeUsagePart>>;
}

const NONE: CodeAnalyses = {
  available: false,
  index: CodeAnalysisIndex.empty,
  object: () => Promise.reject(new Error("No code analyses are read here.")),
  artifact: () => Promise.reject(new Error("No code analyses are read here.")),
  functions: () => Promise.reject(new Error("No code analyses are read here.")),
  reviewHistory: () => Promise.resolve(undefined),
  revisionCode: () => Promise.reject(new Error("No code analyses are read here.")),
  restore: () => Promise.reject(new Error("No code analyses are read here.")),
  guidRegistry: () => Promise.resolve(GuidRegistry.make()),
  registerPins: () => Promise.resolve(new Map()),
  codeIndex: {
    record: () => Promise.reject(new Error("No code analyses are read here.")),
    nodes: () => Promise.reject(new Error("No code analyses are read here.")),
    parts: () => Promise.reject(new Error("No code analyses are read here.")),
  },
};

let current: CodeAnalyses = NONE;
const listeners = new Set<() => void>();

/** What the tools read now. */
export const codeAnalyses = (): CodeAnalyses => current;

/**
 * The module description a manifest's reading names, with its translations; empty when it has none
 * or the store cannot give it. `asking` as in `ContentStore.descriptionTexts`.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.moduleDescription
 */
export async function moduleDescription(
  manifest: AnalysisManifest,
  asking: boolean
): Promise<DescriptionTexts> {
  const digest = manifest.reading?.description;
  if (digest === undefined) return DescriptionTexts.make(undefined);
  try {
    if (current.descriptionTexts !== undefined) {
      return await current.descriptionTexts(manifest, asking);
    }
    // Text that is not UTF-8 is an invalid object.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await current.object(digest));
    return DescriptionTexts.make(text);
  } catch {
    return DescriptionTexts.make(undefined);
  }
}

/**
 * Calls `listener` whenever the descriptions' translations may have changed: one on screen is read
 * again. What it returns stops it.
 */
export function observeTranslations(listener: () => void): () => void {
  let stop = current.onTranslations?.(listener);
  let followed = current.onTranslations;
  const stopObserving = observeCodeAnalyses(() => {
    if (current.onTranslations === followed) return;
    stop?.();
    followed = current.onTranslations;
    stop = followed?.(listener);
  });
  return () => {
    stopObserving();
    stop?.();
  };
}

/**
 * Puts `analyses` in force for every tool — the app's, as its index loads and changes; nothing
 * puts back none.
 */
export function installCodeAnalyses(analyses?: CodeAnalyses): void {
  current = analyses ?? NONE;
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` whenever what the tools read changes; what it returns stops it. */
export function observeCodeAnalyses(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the tools read, followed by a component. */
export function useCodeAnalyses(): CodeAnalyses {
  return useSyncExternalStore(observeCodeAnalyses, codeAnalyses, codeAnalyses);
}
