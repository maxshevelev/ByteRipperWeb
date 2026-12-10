import { afterEach, describe, expect, it, vi } from "vitest";
import { HANDLE_ANSWER_MS, handleAnswer, isHandleTimeout } from "@/platform/files/handleAnswer";

describe("a kept handle's answer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes an answer through, and a failure as it is", async () => {
    await expect(handleAnswer(Promise.resolve(7))).resolves.toBe(7);
    const gone = new DOMException("gone", "NotFoundError");
    const failed = await handleAnswer(Promise.reject(gone)).catch((error: unknown) => error);
    expect(failed).toBe(gone);
    expect(isHandleTimeout(failed)).toBe(false);
  });

  it("gives up on a handle that never answers, as a timeout", async () => {
    vi.useFakeTimers();
    const silent = handleAnswer(new Promise<never>(() => {}));
    const outcome = silent.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(HANDLE_ANSWER_MS);
    expect(isHandleTimeout(await outcome)).toBe(true);
  });
});
