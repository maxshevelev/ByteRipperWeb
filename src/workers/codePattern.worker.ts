/// <reference lib="webworker" />

import {
  type CPatternAlternative,
  type CPatternFunction,
  cPatternSearch,
} from "@/core/codeAnalysis/cPatternSearch";

/**
 * A `code_query` pattern searched for in every function's C, off the page's thread: one search per
 * worker, which the page ends when it runs over its time or the call is withdrawn.
 *
 * @web-only the page's one thread, which a pattern that backtracks would hold for as long as it
 * runs
 */

/** What the page asks. */
export interface CodePatternRequest {
  readonly alternatives: readonly CPatternAlternative[];
  readonly functions: readonly CPatternFunction[];
  readonly summary: boolean;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<CodePatternRequest>) => {
  const request = event.data;
  try {
    scope.postMessage(cPatternSearch(request.alternatives, request.functions, request.summary));
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
