import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentCancelled, AgentToolError } from "@/core/agent/agentTool";
import {
  PATTERN_SEARCH_MILLISECONDS,
  type PatternWorker,
  patternWorkers,
  searchInWorker,
} from "@/state/agent/codePatternWorker";
import type { CodePatternRequest } from "@/workers/codePattern.worker";

/**
 * A pattern's search in a worker of its own, let go however the search ends: a pattern that
 * backtracks over a module's C would otherwise hold the window for as long as it runs.
 *
 * @web-only the page's one thread
 */

const REQUEST: CodePatternRequest = {
  alternatives: [{ name: "a", source: "a" }],
  functions: [{ name: "f", entry: "0x10", c: "a\nb" }],
  summary: false,
};

/** A worker that never answers, as one running a pattern that backtracks; and whether it went. */
function stuck(): { readonly ended: () => boolean } {
  let ended = false;
  patternWorkers.make = (): PatternWorker => ({
    onmessage: null,
    onerror: null,
    postMessage: () => {},
    terminate: () => {
      ended = true;
    },
  });
  return { ended: () => ended };
}

const made = patternWorkers.make;
afterEach(() => {
  patternWorkers.make = made;
  vi.useRealTimers();
});

describe("a pattern's search", () => {
  it("is stopped when it runs over its time, and says so", async () => {
    vi.useFakeTimers();
    const worker = stuck();
    const asked = searchInWorker(REQUEST, "(\\w+)+\\{", {
      signal: { aborted: false },
      wanted: () => true,
    });
    const refused = expect(asked).rejects.toThrow(
      "`pattern` took longer than 10 seconds over this module's C and was stopped: (\\w+)+\\{."
    );
    await vi.advanceTimersByTimeAsync(PATTERN_SEARCH_MILLISECONDS);
    await refused;
    expect(worker.ended()).toBe(true);
  });

  it("is let go when the call is withdrawn", async () => {
    vi.useFakeTimers();
    const worker = stuck();
    const signal = { aborted: false };
    const asked = searchInWorker(REQUEST, "a", { signal, wanted: () => true });
    const refused = expect(asked).rejects.toBeInstanceOf(AgentCancelled);
    signal.aborted = true;
    await vi.advanceTimersByTimeAsync(100);
    await refused;
    expect(worker.ended()).toBe(true);
  });

  it("is let go when the document it reads is closed", async () => {
    vi.useFakeTimers();
    const worker = stuck();
    let open = true;
    const asked = searchInWorker(REQUEST, "a", { signal: { aborted: false }, wanted: () => open });
    const refused = expect(asked).rejects.toBeInstanceOf(AgentToolError);
    open = false;
    await vi.advanceTimersByTimeAsync(100);
    await refused;
    expect(worker.ended()).toBe(true);
  });

  it("is the worker's: what it finds is answered, and the worker goes", async () => {
    // The worker's module, run here over a scope of its own.
    const posted: unknown[] = [];
    const scope: {
      onmessage?: (event: { data: unknown }) => void;
      postMessage: (data: unknown) => void;
    } = {
      postMessage: (data) => posted.push(data),
    };
    (globalThis as { self?: unknown }).self = scope;
    await import("@/workers/codePattern.worker");
    let ended = false;
    patternWorkers.make = () => {
      const worker: PatternWorker = {
        onmessage: null,
        onerror: null,
        postMessage: (request) => {
          scope.onmessage?.({ data: request });
          setTimeout(() => worker.onmessage?.({ data: posted.at(-1) }), 0);
        },
        terminate: () => {
          ended = true;
        },
      };
      return worker;
    };
    const found = await searchInWorker(REQUEST, "a", {
      signal: { aborted: false },
      wanted: () => true,
    });
    expect(found).toEqual({
      matches: [{ function: "f", entry: "0x10", line: 1, text: "a" }],
      holding: 1,
    });
    expect(ended).toBe(true);
  });
});
