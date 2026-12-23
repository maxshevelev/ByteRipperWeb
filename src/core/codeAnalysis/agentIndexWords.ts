import type { SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * What `code_query` says when a module's code index cannot be read, in upstream's words: the
 * store with no index of it — an analysis server older than the index — told apart from any other
 * failure, whose reason follows in words that name no file.
 *
 * The record is asked first, and only its absence is the server's age: a part missing after it
 * is a failure like any other. Said where the store is, which alone knows what failed: the page is
 * told these words, never the store's reasons (`codeAnalysisPublicError`).
 *
 * @web-only the words of upstream's `CodeReadings.indexQuery`, which reads the store in the call
 */
export function agentIndexWords(
  module: SHA256Digest,
  missing: boolean,
  reason: () => string
): string {
  if (missing) {
    return (
      `The store has no code index of module ${module.hex}: an analysis server older ` +
      "than the index keeps none."
    );
  }
  return `The code index of module ${module.hex} could not be read: ${reason()}`;
}
