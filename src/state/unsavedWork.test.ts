import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { unsavedPanesLostToLeaving } from "@/state/unsavedWork";
import {
  closePart,
  openEmptyInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

// Nothing is kept: no project, no session kept — what leaving loses is everything unsaved.
vi.mock("@/state/workspace/workspaceRecorder", () => ({ workspaceHolds: () => false }));

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    activePane: "a",
  }));
});

/**
 * What a quit asks the shell to ask about over this window: the shell's walk asks the windows
 * that answer yes in turn, an answer to stay ending the quit there and a later quit asking again
 * (`desktop/test/windows.test.cjs`). A tab's edited panel is one of them.
 *
 * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testADumpTabsCancelledPanelAnswersTheQuitToo
 */
describe("what leaving would lose", () => {
  it("counts a tab's edited panel", async () => {
    openEmptyInPane("a", "dump.bin");
    const part = openPart(new Uint8Array([1, 2, 3, 4]), "part");
    expect(unsavedPanesLostToLeaving()).toEqual([]);

    await paneState(part)?.document.overwrite(0, Uint8Array.from([0xff]));

    expect(unsavedPanesLostToLeaving()).toEqual([{ pane: part, name: "part" }]);
  });
});
