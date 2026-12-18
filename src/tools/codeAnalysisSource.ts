import { useSyncExternalStore } from "react";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { SHA256Digest } from "@/core/codeAnalysis/models";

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
}

const NONE: CodeAnalyses = {
  available: false,
  index: CodeAnalysisIndex.empty,
  object: () => Promise.reject(new Error("No code analyses are read here.")),
};

let current: CodeAnalyses = NONE;
const listeners = new Set<() => void>();

/** What the tools read now. */
export const codeAnalyses = (): CodeAnalyses => current;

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
