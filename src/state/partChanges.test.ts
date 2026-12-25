import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { refreshPartChanges } from "@/state/partChanges";
import { updateInParent } from "@/state/partUpdate";
import { openGivenPart } from "@/state/testing/givenParts";
import { unsavedPanes } from "@/state/unsavedWork";
import {
  closePart,
  openEmptyInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

vi.mock("@/state/workspace/workspaceRecorder", () => ({ workspaceHolds: () => false }));

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
  }));
});

const names = () => unsavedPanes().map((one) => one.name);

describe("what closing the tab would ask about", () => {
  /**
   * The modified files and the parts holding something, and nothing else: a panel with nothing to
   * lose is not a document anybody has to answer for.
   *
   * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests.testTheTabCountsWhatItWouldAskAbout
   */
  it("is the modified files and the parts holding something", async () => {
    openEmptyInPane("a", "dump.bin");
    await refreshPartChanges();
    expect(names()).toEqual([]);

    await paneState("a")?.document.insert(0, Uint8Array.from([1]));
    expect(names()).toEqual(["dump.bin"]);

    openPart(new Uint8Array(0x80), "clean");
    await refreshPartChanges();
    expect(names()).toEqual(["dump.bin"]);

    const edited = openPart(new Uint8Array(0x80), "edited");
    await paneState(edited)?.document.overwrite(0, Uint8Array.from([0xff]));
    await refreshPartChanges();
    expect(names()).toEqual(["dump.bin", "edited"]);
  });

  /**
   * A part counts by what its parent has not got back: put back, its own edits are nothing to lose.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.unsavedCount
   */
  it("leaves out a part already put back", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, new Uint8Array(0x40));
    const part = await openGivenPart({
      parent: "a",
      bytes: new Uint8Array(0x10),
      name: "zone",
      source: [0x10, 0x20],
    });
    await paneState(part)?.document.overwrite(0, Uint8Array.from([0xaa]));
    await refreshPartChanges();
    expect(names()).toEqual(["bios.bin", "zone"]);

    expect((await updateInParent(part)).kind).toBe("updated");
    await refreshPartChanges();

    expect(paneState(part)?.document.isDirty).toBe(true);
    expect(names()).toEqual(["bios.bin"]);
  });

  /**
   * The door asks at once: a part edited since it was last asked about counts by its own edits
   * until the answer comes, rather than going without a word on an answer a keystroke old.
   */
  it("counts a part edited since it was asked about by its own edits", async () => {
    const part = openPart(new Uint8Array(0x80), "part");
    await refreshPartChanges();
    expect(names()).toEqual([]);

    await paneState(part)?.document.overwrite(0, Uint8Array.from([0xff]));

    expect(names()).toEqual(["part"]);
  });
});
