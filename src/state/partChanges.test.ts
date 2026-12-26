import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { refreshPartChanges, watchPartChanges } from "@/state/partChanges";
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
   * The parent heard, not only the part: an update undone in the parent gives the part its dot
   * back though the part's own bytes never moved — the parent may be in another window, whose
   * edits the settling here never hears.
   *
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.observeParent
   */
  it("asks again when a part's parent changes", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, new Uint8Array(0x40));
    const part = await openGivenPart({
      parent: "a",
      bytes: new Uint8Array(0x10),
      name: "zone",
      source: [0x10, 0x20],
    });
    // Edits settle only after a minute: what asks again here is the parent's own news.
    const stop = watchPartChanges(60_000);
    try {
      await paneState(part)?.document.overwrite(0, Uint8Array.from([0xaa]));
      expect((await updateInParent(part)).kind).toBe("updated");
      await refreshPartChanges();
      expect(names()).toEqual(["bios.bin"]);

      await paneState("a")?.document.undo();
      await vi.waitFor(() => expect(names()).toEqual(["bios.bin", "zone"]));
    } finally {
      stop();
    }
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

  /**
   * Saved to a file of its own before the answer comes, a part with a parent still counts: its
   * own file says nothing of what the parent has got back.
   */
  it("counts a part with a parent edited and saved since it was asked about", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, new Uint8Array(0x40));
    await paneState("a")?.document.markSaved();
    const part = await openGivenPart({
      parent: "a",
      bytes: new Uint8Array(0x10),
      name: "zone",
      source: [0x10, 0x20],
    });
    await refreshPartChanges();
    expect(names()).toEqual([]);

    await paneState(part)?.document.overwrite(0, Uint8Array.from([0xaa]));
    await paneState(part)?.document.markSaved();
    expect(paneState(part)?.document.isDirty).toBe(false);

    expect(names(), "until the answer comes").toEqual(["zone"]);
    await refreshPartChanges();
    expect(names(), "and after it").toEqual(["zone"]);
  });

  /** A part that cannot be asked counts as holding, and the others are still asked. */
  it("counts a part whose link fails as holding, and asks the rest", async () => {
    openEmptyInPane("a", "bios.bin");
    await paneState("a")?.document.insert(0, new Uint8Array(0x40));
    await paneState("a")?.document.markSaved();
    const given = (name: string, start: number) =>
      openGivenPart({
        parent: "a",
        bytes: new Uint8Array(0x10),
        name,
        source: [start, start + 0x10],
      });
    const failing = await given("failing", 0x00);
    const edited = await given("edited", 0x20);
    await paneState(edited)?.document.overwrite(0, Uint8Array.from([0xff]));
    const origin = paneState(failing)?.origin;
    if (origin === undefined) throw new Error("the part should have its link");
    vi.spyOn(origin, "hasChanges").mockRejectedValue(new Error("the session host has gone"));

    await refreshPartChanges();

    expect(names()).toEqual(["failing", "edited"]);
  });
});
