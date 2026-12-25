import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import {
  closePart,
  frontPane,
  openEmptyInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";
import { selectAllOfPane } from "@/ui/shell/clipboardCommands";

/**
 * Select All goes to the surface in front: with a panel up it selects the panel's bytes, none of
 * the file's behind it, and gives the keyboard to the panel's dump.
 *
 * @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests
 */

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    activePane: "a",
  }));
  vi.unstubAllGlobals();
});

/** A document whose every dump is a stand-in that records which pane was given the keyboard. */
function recordFocus(): string[] {
  const focused: string[] = [];
  class StandInElement {
    readonly selector: string;
    constructor(selector: string) {
      this.selector = selector;
    }
    focus(): void {
      focused.push(this.selector);
    }
  }
  vi.stubGlobal("HTMLElement", StandInElement);
  vi.stubGlobal("document", { querySelector: (selector: string) => new StandInElement(selector) });
  return focused;
}

describe("Select All", () => {
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testThePanesCommandsGoToTheSurfaceInFront
  it("selects the panel's bytes and gives its dump the keyboard", async () => {
    openEmptyInPane("a", "bios.bin");
    const file = paneState("a")?.document;
    await file?.insert(0, new Uint8Array(0x300).fill(0xaa));
    const part = openPart(new Uint8Array(0x100).fill(0xaa), "part");
    const front = frontPane(workspaceStore.getSnapshot());
    expect(front).toBe(part);
    const focused = recordFocus();

    await selectAllOfPane(front);

    const selection = paneState(part)?.document.selection;
    expect((selection?.end ?? 0) - (selection?.start ?? 0)).toBe(0x100);
    expect(file?.selection.end).toBe(file?.selection.start);
    expect(focused).toEqual([`.hex-pane[data-pane="${part}"] .hex-scroller`]);
  });
});
