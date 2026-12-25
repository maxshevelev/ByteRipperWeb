import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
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
  /** The module's description, Markdown; undefined when it has none. */
  readonly description?: string | undefined;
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
    // @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.description
    store.moduleDescription(manifest).catch(() => undefined),
  ]);
  return { opens, description };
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
