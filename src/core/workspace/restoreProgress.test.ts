import { describe, expect, it } from "vitest";
import { RestoreProgress, restoreReporter } from "@/core/workspace/restoreProgress";

/**
 * How far a restore has got, step by step.
 *
 * @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testTheRestoreWindowHoldsTheAppAndLetsItGo
 * @upstream-differs the progress alone; the window is the shell's (`desktop/test/windows.test.cjs`)
 */
describe("a restore's progress", () => {
  it("counts the things of a step, and names the document it is working on", () => {
    const progress = new RestoreProgress();
    let changes = 0;
    progress.onChange = () => changes++;
    progress.begin("files", 2);
    expect(progress.count).toBe("0 of 2");
    progress.working("dump.bin");
    progress.working("dump.bin");
    progress.advance();
    expect(progress.count).toBe("1 of 2");
    expect(progress.fraction).toBe(0.5);
    expect(progress.item).toBe("dump.bin");
    progress.advance();
    progress.advance();
    expect(progress.fraction, "never past its total").toBe(1);
    progress.begin("windows");
    expect(progress.count, "one thing, or a step of bytes, is not counted").toBeUndefined();
    expect(progress.item).toBe("");
    progress.report(2);
    expect(progress.fraction).toBe(1);
    progress.finish();
    expect(progress.isFinished).toBe(true);
    expect(changes).toBe(7);
  });

  it("reaches the progress about once a percent, and only at the changes", () => {
    const progress = new RestoreProgress();
    let reported = 0;
    progress.onChange = () => reported++;
    const report = restoreReporter(progress, 1000);
    report("dump.bin", 10);
    expect(reported, "the step is another").toBe(0);
    progress.begin("changes", 0, 1000);
    reported = 0;
    for (let byte = 0; byte < 1000; byte++) report("dump.bin", 1);
    expect(progress.fraction).toBe(1);
    // The name once, then a hundred steps of a percent.
    expect(reported).toBeLessThanOrEqual(102);
    expect(progress.standing()).toMatchObject({ step: "changes", bytes: 1000, item: "dump.bin" });
  });
});
