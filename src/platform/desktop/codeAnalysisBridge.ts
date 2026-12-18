import type { CodeAnalysisMode } from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CodeAnalysisChoiceAnswer,
  CodeAnalysisShownSettings,
  CodeAnalysisStatus,
} from "@/core/codeAnalysis/codeAnalysisShell";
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
  request(request: {
    readonly op: "choose";
    readonly mode: CodeAnalysisMode;
    readonly serverAddress: string;
    readonly token?: string;
  }): Promise<CodeAnalysisChoiceAnswer>;
  request(request: { readonly op: "modules" }): Promise<readonly string[]>;
  /** `ServedModule`'s JSON; undefined while there is no mirror. */
  request(request: {
    readonly op: "module";
    readonly module: string;
  }): Promise<Uint8Array | undefined>;
  request(request: { readonly op: "object"; readonly digest: string }): Promise<Uint8Array>;
  /** The page's language: the client's reasons are said in it from then on. */
  request(request: { readonly op: "language"; readonly language: AppLanguage }): Promise<void>;
  onStatus(callback: (status: CodeAnalysisStatus) => void): () => void;
  onSettings(callback: (settings: CodeAnalysisShownSettings) => void): () => void;
  /** The mirror changed: these modules (hex), or anything when null. */
  onChanged(callback: (modules: readonly string[] | null) => void): () => void;
}

let installed: { readonly bridge: CodeAnalysisBridge | undefined } | undefined;

/** The bridge, where the page runs in the desktop shell; nothing in a browser. */
export function codeAnalysisBridge(): CodeAnalysisBridge | undefined {
  if (installed !== undefined) return installed.bridge;
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { codeAnalysis?: CodeAnalysisBridge } }).byteripperDesktop
    ?.codeAnalysis;
}

/** Stands `bridge` in for the shell's; null for none, nothing to put the shell's back. */
export function installCodeAnalysisBridgeForTesting(bridge?: CodeAnalysisBridge | null): void {
  installed = bridge === undefined ? undefined : { bridge: bridge ?? undefined };
}
