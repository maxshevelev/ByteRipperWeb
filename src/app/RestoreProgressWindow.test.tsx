import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RestoreProgressView, restoreWindowTitle } from "@/app/RestoreProgressWindow";

/**
 * The window over the app while a restore runs: its title, the steps — done, current, to come —
 * the current one's count, a bar and the document being opened.
 *
 * @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testTheRestoreWindowHoldsTheAppAndLetsItGo
 * @upstream-differs what the page draws; the window and its hold are the shell's
 */
describe("the window over the app while a restore runs", () => {
  it("shows the steps, the count of the current one and what it opens", () => {
    const html = renderToStaticMarkup(
      <RestoreProgressView
        state={{ step: "changes", done: 0, total: 0, fraction: 0.5, item: "dump.bin" }}
      />
    );
    expect(html).toContain("Restoring the workspace");
    expect(html.match(/data-mark="(\w+)"/g)).toEqual([
      'data-mark="done"',
      'data-mark="current"',
      'data-mark="pending"',
      'data-mark="pending"',
    ]);
    expect(html).toContain("dump.bin");
    expect(html).toContain('value="0.5"');
    const counted = renderToStaticMarkup(
      <RestoreProgressView
        state={{ step: "parts", done: 1, total: 2, fraction: 0.5, item: "", project: "Job" }}
      />
    );
    expect(counted).toContain("1 of 2");
    // The document's line keeps the window's height with nothing in it.
    expect(counted).toContain('<p class="restore-window-item"> </p>');
  });

  it("names the project being opened", () => {
    expect(restoreWindowTitle("Job")).toBe("Opening the project “Job”");
    expect(restoreWindowTitle(undefined)).toBe("Restoring the workspace");
  });
});
