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

/** What stands between a refusal's two forms: a character no words of either hold. */
const FORMS = "\u001e";

/**
 * A refusal told in both its forms at once: the words a panel shows, in the interface's
 * language, then the reason alone in English, for an agent's words to go around — so that an
 * agent's question is never asked twice to have its refusal in English. A refusal of one form is
 * the panel's words alone.
 *
 * @web-only a refusal crosses the shell's IPC as its text alone, where upstream's agent reads the
 * store in the call
 */
export const RefusalForms = {
  join(panel: string, agent: string): string {
    return `${panel}${FORMS}${agent}`;
  },
  split(message: string): { readonly panel: string; readonly agent: string | undefined } {
    const at = message.indexOf(FORMS);
    if (at < 0) return { panel: message, agent: undefined };
    return { panel: message.slice(0, at), agent: message.slice(at + FORMS.length) };
  },
};
