import { AgentCancelled, AgentToolError, type CancelSignal } from "@/core/agent/agentTool";
import type { CPatternFound } from "@/core/codeAnalysis/cPatternSearch";
import type { CodePatternRequest } from "@/workers/codePattern.worker";

/**
 * A `code_query` pattern searched for in a module's C by a worker of its own, which is let go when
 * the search runs over its time, the call is withdrawn, or the document it reads is closed: a
 * pattern that backtracks — `(\w+)+\{` over a long line takes twenty seconds — would otherwise hold
 * the window for as long, where upstream holds the agent's call.
 *
 * @web-only the page's one thread
 */

/** How long a search may take before it is stopped. */
export const PATTERN_SEARCH_MILLISECONDS = 10_000;
/** How often a running search looks whether it is still wanted. */
const LOOK_EVERY_MILLISECONDS = 50;

/** What the search runs in: a worker, or a test's stand-in. */
export interface PatternWorker {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  postMessage(request: CodePatternRequest): void;
  terminate(): void;
}

/** Makes the worker a search runs in; a test installs its own. */
export const patternWorkers: { make: () => PatternWorker } = {
  make: () =>
    new Worker(new URL("../../workers/codePattern.worker.ts", import.meta.url), {
      type: "module",
    }) as unknown as PatternWorker,
};

/**
 * The search's answer, or a refusal: when it runs past `bound`, when `signal` is withdrawn, and
 * when `wanted` says the document went. The worker goes whatever the end.
 */
export function searchInWorker(
  request: CodePatternRequest,
  pattern: string,
  options: {
    readonly signal: CancelSignal;
    readonly wanted: () => boolean;
    readonly bound?: number;
  }
): Promise<CPatternFound> {
  const bound = options.bound ?? PATTERN_SEARCH_MILLISECONDS;
  const worker = patternWorkers.make();
  return new Promise<CPatternFound>((resolve, reject) => {
    const started = Date.now();
    let looking: ReturnType<typeof setInterval> | undefined;
    const end = (): void => {
      clearInterval(looking);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
    worker.onmessage = (event) => {
      end();
      const told = event.data as CPatternFound | { readonly error: string };
      if ("error" in told)
        reject(new AgentToolError(`The search for \`pattern\` failed: ${told.error}`));
      else resolve(told);
    };
    worker.onerror = () => {
      end();
      reject(new AgentToolError("The search for `pattern` could not be run."));
    };
    looking = setInterval(() => {
      if (options.signal.aborted) {
        end();
        reject(new AgentCancelled());
      } else if (!options.wanted()) {
        end();
        reject(
          new AgentToolError("The document was closed before the search for `pattern` ended.")
        );
      } else if (Date.now() - started >= bound) {
        end();
        reject(
          new AgentToolError(
            `\`pattern\` took longer than ${Math.round(bound / 1000)} seconds over this module's C and was stopped: ${pattern}. ` +
              "A repetition inside a repetition, such as `(\\w+)+`, can match a line in so many ways that it takes that long; " +
              "write each part so that it matches one way."
          )
        );
      }
    }, LOOK_EVERY_MILLISECONDS);
    worker.postMessage(request);
  });
}
