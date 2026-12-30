import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { type AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";
import type { StoreSignal } from "@/core/codeAnalysis/remoteStore";

/**
 * Whether a module of the catalogue can be opened with its code; the page words why not.
 *
 * - `ready` — it can, or nobody could say it cannot;
 * - `noAnalysis` — the store holds no analysis of it;
 * - `noBytes` — the analysis server keeps no bytes of it: it opens only from a dump that holds it.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.Failure
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.noBytes
 */
export type CatalogModuleOpens = "ready" | "noAnalysis" | "noBytes";

/** What the card of a module says beyond the catalogue's row. */
export interface CatalogModuleState {
  readonly opens: CatalogModuleOpens;
  /** The module's description with the translations at hand; empty when it has none. */
  readonly description?: DescriptionTexts | undefined;
}

/**
 * A module of the catalogue as its Code panel opens: its newest analysis, its code as the store
 * hands it to a panel, and its bytes — or why it does not open. `unreadable` carries what failed.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.manifest
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.artifact
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.bytes
 */
export type CatalogModuleOpening =
  | {
      readonly ok: true;
      readonly manifest: AnalysisManifest;
      readonly artifact: Uint8Array;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly failure: "noAnalysis" | "noBytes" }
  | { readonly ok: false; readonly failure: "unreadable"; readonly error: unknown };

/**
 * Reads what a Code panel of `module` opens on, no dump needed: the server keeps a module's bytes
 * under its SHA-256. Bytes that are not the module's are none.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.load
 * @upstream-differs the artifact stays the text a page reads, which decodes it; the reason of a
 *   failure is a kind, which the page words
 */
export async function openCatalogModule(
  store: ContentStore | undefined,
  module: SHA256Digest
): Promise<CatalogModuleOpening> {
  const manifest = (await CodeAnalysisIndex.load(store, module)).newest(module);
  if (store === undefined || manifest === undefined) return { ok: false, failure: "noAnalysis" };
  const bytes = await store.object(module).catch(() => undefined);
  if (bytes === undefined || SHA256Digest.of(bytes).hex !== module.hex) {
    return { ok: false, failure: "noBytes" };
  }
  try {
    const artifact = await store.artifactDataToShow(manifest.artifact.sha256);
    return { ok: true, manifest, artifact, bytes };
  } catch (error) {
    return { ok: false, failure: "unreadable", error };
  }
}

/** The way to the server the check asks for the module's bytes. */
export interface ModuleBytesKeeper {
  hasObject(digest: SHA256Digest, signal?: StoreSignal): Promise<boolean>;
}

/**
 * What the Analysis Server tab reads of a module of the catalogue from the store, without a dump:
 * whether it can be opened, without reading its code, and its description.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening
 * @upstream-differs both answered at once, where upstream reads the module's part of the index for
 * each: the page asks the main process, which holds the store, one question
 */
export async function catalogModuleState(
  store: ContentStore | undefined,
  module: SHA256Digest,
  remote: ModuleBytesKeeper | undefined,
  signal?: StoreSignal
): Promise<CatalogModuleState> {
  const manifest = (await CodeAnalysisIndex.load(store, module)).newest(module);
  if (store === undefined || manifest === undefined) return { opens: "noAnalysis" };
  const [opens, description] = await Promise.all([
    moduleOpens(store, module, remote, signal),
    descriptionOf(store, manifest, false),
  ]);
  return { opens, description };
}

const descriptionOf = (store: ContentStore, manifest: AnalysisManifest, asking: boolean) =>
  store
    .descriptionTexts(manifest.module.sha256, manifest.reading?.description, asking)
    .catch(() => DescriptionTexts.make(undefined));

/**
 * The module's description, the newest analysis's; empty when it has none. The server is asked for
 * a translation not read before.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.description
 */
export async function catalogModuleDescription(
  store: ContentStore | undefined,
  module: SHA256Digest
): Promise<DescriptionTexts> {
  const manifest = (await CodeAnalysisIndex.load(store, module)).newest(module);
  return store === undefined || manifest === undefined
    ? DescriptionTexts.make(undefined)
    : descriptionOf(store, manifest, true);
}

/**
 * An analysis is in the index: whether the module's bytes are on this machine or on the server.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.check
 */
async function moduleOpens(
  store: ContentStore,
  module: SHA256Digest,
  remote: ModuleBytesKeeper | undefined,
  signal: StoreSignal | undefined
): Promise<CatalogModuleOpens> {
  if ((await store.hasObject(module)) || remote === undefined) return "ready";
  const kept = await remote.hasObject(module, signal).catch(() => undefined);
  return kept === false ? "noBytes" : "ready";
}
