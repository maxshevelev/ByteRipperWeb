import type { CatalogModule, CatalogOverview } from "@/core/codeAnalysis/catalogClient";
import type { CatalogModuleState } from "@/core/codeAnalysis/catalogModuleOpening";
import type { CodeAnalysisChoice } from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CatalogModuleRead,
  CatalogPanelAnswer,
  CatalogRead,
  CodeAnalysisSettingsAnswer,
  CodeAnalysisShownSettings,
  CodeAnalysisStatus,
} from "@/core/codeAnalysis/codeAnalysisShell";
import type { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import type { AppLanguage } from "@/core/localization/appLanguage";

/**
 * The code-analysis client's end of the Electron shell's bridge (`desktop/preload.cjs`,
 * `Design/CODE_ANALYSIS_CLIENT.md`): the client runs in the main process, one for the whole app,
 * and a page asks it a few questions and hears what it says. The token never comes back, nor any
 * path. A browser has none, and then there are no code analyses.
 *
 * @web-only the desktop shell's; upstream's app holds `CodeAnalysisLocation.shared` itself
 */
export interface CodeAnalysisBridge {
  request(request: { readonly op: "status" }): Promise<CodeAnalysisStatus>;
  request(request: { readonly op: "settings" }): Promise<CodeAnalysisShownSettings>;
  /** Connects with the token given, or, left out, the one kept. */
  request(request: {
    readonly op: "connect";
    readonly serverAddress: string;
    readonly token?: string;
  }): Promise<CodeAnalysisSettingsAnswer>;
  /** Reads the other server, with the token kept for it. */
  request(request: {
    readonly op: "choose";
    readonly choice: CodeAnalysisChoice;
  }): Promise<CodeAnalysisSettingsAnswer>;
  /** Connects to the ByteRipper server with the token given, or, left out, the one kept. */
  request(request: {
    readonly op: "connectToByteRipper";
    readonly token?: string;
  }): Promise<CodeAnalysisSettingsAnswer>;
  /** Opens the ByteRipper server's site in the browser. */
  request(request: { readonly op: "getToken" }): Promise<CodeAnalysisSettingsAnswer>;
  /** Deletes the token kept and disconnects. */
  request(request: { readonly op: "removeToken" }): Promise<CodeAnalysisSettingsAnswer>;
  request(request: { readonly op: "modules" }): Promise<readonly string[]>;
  /** The mirror's usable manifests, as a JSON array; an empty one while there is no mirror. */
  request(request: { readonly op: "index" }): Promise<Uint8Array>;
  /** `ServedModule`'s JSON; undefined while there is no mirror. */
  request(request: {
    readonly op: "module";
    readonly module: string;
  }): Promise<Uint8Array | undefined>;
  request(request: { readonly op: "object"; readonly digest: string }): Promise<Uint8Array>;
  /** Functions of a cut artifact by their entries (hex), or all: a JSON array of them. */
  request(request: {
    readonly op: "functions";
    readonly digest: string;
    readonly entries?: readonly string[];
  }): Promise<Uint8Array>;
  /** The mirror's GUID registry, as the store writes it. */
  request(request: { readonly op: "guidRegistry" }): Promise<Uint8Array>;
  /**
   * The registries as an agent's tools read them, each as JSON text: `null` where no copy is held
   * (and for a history the store keeps none of), every refusal in English.
   */
  request(request: { readonly op: "registryGuids" | "registryLibrary" }): Promise<Uint8Array>;
  request(request: {
    readonly op: "registryLibraryHistory";
    readonly id: string;
  }): Promise<Uint8Array>;
  request(request: {
    readonly op: "registryRegisters";
    readonly chip: string;
  }): Promise<Uint8Array>;
  /** An object an agent's registry tool reads, refused in English. */
  request(request: { readonly op: "registryObject"; readonly digest: string }): Promise<Uint8Array>;
  request(request: { readonly op: "registerPins" }): Promise<Uint8Array>;
  /** The mirror's library registry index, as the store writes it; an empty one with no copy. */
  request(request: { readonly op: "libraryIndex" }): Promise<Uint8Array>;
  /**
   * The code index's record for an artifact of a module, as the store writes it. `asked`, the
   * module an agent asked about, has a failure told in the agent's words (`agentIndexWords`).
   */
  request(request: {
    readonly op: "codeIndex";
    readonly artifact: string;
    readonly module: string;
    readonly asked?: string;
  }): Promise<Uint8Array>;
  /** The nodes and their usages a record names (the record as JSON text). */
  request(request: {
    readonly op: "codeIndexNodes";
    readonly record: string;
    readonly asked?: string;
  }): Promise<Uint8Array>;
  /** Functions' usages by the objects' names: a JSON object of each name's part. */
  request(request: {
    readonly op: "usageParts";
    readonly names: readonly string[];
    readonly asked?: string;
  }): Promise<Uint8Array>;
  /** A module's review history, as the store writes it; `null` where it has none. */
  request(request: { readonly op: "reviewHistory"; readonly module: string }): Promise<Uint8Array>;
  /**
   * A revision's code for one function (`entry`), or whole: the text, whether it is the whole
   * object, which the page cuts to the function, and the words to say if the text does not decode.
   */
  request(request: {
    readonly op: "revisionCode";
    readonly digest: string;
    readonly revision: number;
    readonly entry?: string;
  }): Promise<{ readonly data: Uint8Array; readonly whole: boolean; readonly damaged: string }>;
  /**
   * With `check`, whether the mirror lacks a revision's code for `revisionCode` to fetch first;
   * without, that fetch.
   */
  request(request: {
    readonly op: "revisionFetch";
    readonly digest: string;
    readonly revision: number;
    readonly entry?: string;
    readonly check: boolean;
  }): Promise<boolean>;
  /**
   * The text of the artifact a Code panel opens on: a cut artifact's skeleton, or the whole. A
   * refusal holds both its forms (`RefusalForms`): the panel's words, and the reason alone in
   * English for an agent's words to go around.
   */
  request(request: { readonly op: "artifact"; readonly digest: string }): Promise<Uint8Array>;
  /**
   * A saved Code panel's analysis read again from the store as it is now: the manifest it shows
   * (JSON text, as the server writes it) and its artifact's text.
   */
  request(request: { readonly op: "restoreCode"; readonly manifest: string }): Promise<{
    readonly manifest: Uint8Array;
    readonly artifact: Uint8Array;
  }>;
  /**
   * Whether the analysis server's Ghidra has the module open (`null` when not), and whether its
   * program holds writes the store has not got; refused when it cannot be known. `call` names the
   * question for `cancel`.
   */
  request(request: {
    readonly op: "ghidraLive";
    readonly module: string;
    readonly call?: string;
  }): Promise<boolean | null>;
  /**
   * Whether Settings ▸ Code Analysis shows how to start the review agents, after the server was
   * asked for its kit again; `call` names the question for `cancel`.
   */
  request(request: { readonly op: "reviewAgents"; readonly call?: string }): Promise<boolean>;
  /**
   * The server's catalogue: its boards with their firmware and counts; the modules no board
   * holds; the modules of one firmware. A failure is told by kind; `call` names the question for
   * `cancel`, which has it refused.
   */
  request(request: {
    readonly op: "catalog";
    readonly ask: "overview";
    readonly call: string;
  }): Promise<CatalogRead<CatalogOverview>>;
  request(request: {
    readonly op: "catalog";
    readonly ask: "unknown";
    readonly call: string;
  }): Promise<CatalogRead<readonly CatalogModule[]>>;
  request(request: {
    readonly op: "catalog";
    readonly ask: "firmware";
    readonly id: string;
    readonly call: string;
  }): Promise<CatalogRead<readonly CatalogModule[]>>;
  /** The ids of the firmware a module (hex) is listed under. */
  request(request: {
    readonly op: "catalog";
    readonly ask: "module";
    readonly id: string;
    readonly call: string;
  }): Promise<CatalogRead<readonly string[]>>;
  /** Whether a module (hex) of the catalogue can be opened with its code, and its description. */
  request(request: {
    readonly op: "catalogModule";
    readonly module: string;
    readonly call: string;
  }): Promise<CatalogModuleState>;
  /** The description of a module (hex) of the catalogue with every translation, asked for. */
  request(request: {
    readonly op: "catalogDescription";
    readonly module: string;
    readonly call: string;
  }): Promise<DescriptionTexts>;
  /**
   * A module's description (both hex) with the translations at hand, or with `asking` every one.
   */
  request(request: {
    readonly op: "descriptionTexts";
    readonly module: string;
    readonly description: string;
    readonly asking: boolean;
  }): Promise<DescriptionTexts>;
  /** What a Code panel of a module (hex) of the catalogue opens on, no dump needed. */
  request(request: {
    readonly op: "openCatalogModule";
    readonly module: string;
    readonly call: string;
  }): Promise<CatalogModuleRead>;
  /** A Code panel of the catalogue's the session kept: its module (hex) and its manifest. */
  request(request: {
    readonly op: "restoreCatalogPanel";
    readonly module: string;
    readonly manifest: string;
  }): Promise<CatalogPanelAnswer>;
  /** Ends this page's question named `call`, if it still waits. */
  request(request: { readonly op: "cancel"; readonly call: string }): Promise<void>;
  /** The page's language: the client's reasons are said in it from then on. */
  request(request: { readonly op: "language"; readonly language: AppLanguage }): Promise<void>;
  onStatus(callback: (status: CodeAnalysisStatus) => void): () => void;
  onSettings(callback: (settings: CodeAnalysisShownSettings) => void): () => void;
  /** The mirror changed: these modules (hex), or anything when null. */
  onChanged(callback: (modules: readonly string[] | null) => void): () => void;
  /** The server's feed said its catalogue may have changed. */
  onCatalogue(callback: () => void): () => void;
  /** The descriptions' translations may have changed. */
  onTranslations(callback: () => void): () => void;
}

let installed: { readonly bridge: CodeAnalysisBridge | undefined } | undefined;

/**
 * The words the main process refused a question in, without what Electron puts before them when
 * an `ipcRenderer.invoke` is rejected ("Error invoking remote method 'codeAnalysis:request':
 * Error: …"), which names the channel rather than saying anything to the person.
 */
export function plainInvokeError(error: unknown): Error {
  const text = error instanceof Error ? error.message : String(error);
  return new Error(
    text.replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, "")
  );
}

/** `bridge` with its refusals in plain words. */
export function withPlainErrors(bridge: CodeAnalysisBridge): CodeAnalysisBridge {
  return {
    request: ((request: never) =>
      (bridge.request as (given: never) => Promise<unknown>)(request).catch((error: unknown) => {
        throw plainInvokeError(error);
      })) as CodeAnalysisBridge["request"],
    onStatus: (callback) => bridge.onStatus(callback),
    onSettings: (callback) => bridge.onSettings(callback),
    onChanged: (callback) => bridge.onChanged(callback),
    onCatalogue: (callback) => bridge.onCatalogue(callback),
    onTranslations: (callback) => bridge.onTranslations(callback),
  };
}

let shells: { readonly given: CodeAnalysisBridge; readonly plain: CodeAnalysisBridge } | undefined;

/** The bridge, where the page runs in the desktop shell; nothing in a browser. */
export function codeAnalysisBridge(): CodeAnalysisBridge | undefined {
  if (installed !== undefined) return installed.bridge;
  if (typeof window === "undefined") return undefined;
  const given = (window as { byteripperDesktop?: { codeAnalysis?: CodeAnalysisBridge } })
    .byteripperDesktop?.codeAnalysis;
  if (given === undefined) return undefined;
  // One wrapper for the page, so that following the bridge twice is following one bridge.
  if (shells?.given !== given) shells = { given, plain: withPlainErrors(given) };
  return shells.plain;
}

/** Stands `bridge` in for the shell's; null for none, nothing to put the shell's back. */
export function installCodeAnalysisBridgeForTesting(bridge?: CodeAnalysisBridge | null): void {
  installed = bridge === undefined ? undefined : { bridge: bridge ?? undefined };
}
