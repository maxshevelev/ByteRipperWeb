import { afterEach, describe, expect, it, vi } from "vitest";
import { closeIfPutBack, windowClosingHost } from "@/state/closingPanels";
import { confirmClose, stopConfirmingClose } from "@/state/closingWindow";
import { confirmStore } from "@/state/confirmStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { hasSomethingToLose } from "@/state/partChanges";
import { openGivenPart } from "@/state/testing/givenParts";
import {
  closePart,
  dismissAlert,
  openEmptyInPane,
  openPart,
  type PaneId,
  type PartId,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";
import { scrollLink } from "@/ui/pane/scrollLink";

/**
 * What a window asks of its panels as its session goes (G157): each panel holding something a
 * close would lose, innermost first, asked what closing it asks, then the files.
 *
 * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests
 */

let stopAnswering: (() => void) | undefined;
let stopReading: (() => void) | undefined;

afterEach(() => {
  stopAnswering?.();
  stopAnswering = undefined;
  stopReading?.();
  stopReading = undefined;
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
});

type Answer = "confirm" | "other" | "cancel";

/**
 * Answers every question as `answer` says, as upstream's `AppModal.responder` does, and records
 * each title in the order asked.
 */
function answering(answer: (title: string, index: number) => Answer): string[] {
  const titles: string[] = [];
  const seen = new Set<number>();
  stopAnswering = confirmStore.subscribe(() => {
    const asked = confirmStore.getSnapshot().asked[0];
    if (asked === undefined || seen.has(asked.id)) return;
    seen.add(asked.id);
    titles.push(asked.title);
    const choice = answer(asked.title, titles.length - 1);
    queueMicrotask(() => {
      if (choice === "other") asked.other?.();
      else asked.answer(choice === "confirm");
    });
  });
  return titles;
}

/**
 * Answers every alert as it comes up, as the reader's OK does, and records each title in the
 * order shown, among the questions' titles `into` holds when it is given.
 */
function readingNotes(into: string[] = []): string[] {
  stopReading = workspaceStore.subscribe(() => {
    const alert = workspaceStore.getSnapshot().alert;
    if (alert === undefined || into.at(-1) === alert.title) return;
    into.push(alert.title);
    queueMicrotask(dismissAlert);
  });
  return into;
}

/** A file of `length` bytes, each its own offset, in pane A — unsaved, so asked about last. */
async function fileInA(length = 0x40): Promise<void> {
  openEmptyInPane("a", "bios.bin");
  await paneState("a")?.document.insert(
    0,
    Uint8Array.from({ length }, (_, index) => index & 0xff)
  );
}

/** Takes `[start, end)` of `parent` out as a part, linked to it. */
async function partOf(parent: PaneId, start: number, end: number, name: string): Promise<PartId> {
  const slot = paneState(parent);
  if (slot === undefined) throw new Error("the parent should be open");
  return openGivenPart({
    parent,
    bytes: await slot.document.read(start, end - start),
    name,
    source: [start, end],
  });
}

const edit = (pane: PaneId, byte = 0xff) =>
  paneState(pane)?.document.overwrite(0, Uint8Array.from([byte]));

const open = (pane: PartId) => workspaceStore.getSnapshot().parts[pane] !== undefined;

describe("closing the window", () => {
  /**
   * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests.testClosingTheWindowAsksAboutAPartHoldingAnEdit
   */
  it("asks about a part holding an edit", async () => {
    const part = openPart(new Uint8Array(0x80), "part");
    await edit(part);
    const titles = answering(() => "cancel");

    expect(await confirmClose()).toBe(false);

    expect(titles).toEqual(["Close without saving?"]);
    expect(open(part)).toBe(true);
  });

  /**
   * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests.testTheWindowClosesOncePartsAreAnsweredFor
   */
  it("closes once the parts are answered for, and asks about the files after", async () => {
    openEmptyInPane("a", "dump.bin");
    await paneState("a")?.document.insert(0, Uint8Array.from([1, 2, 3]));
    const part = openPart(new Uint8Array(0x80), "part");
    await edit(part);
    const titles = answering(() => "confirm");

    expect(await confirmClose()).toBe(true);

    expect(titles).toHaveLength(2);
    expect(open(part)).toBe(false);
  });

  /**
   * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests.testAPartWithNothingToLoseIsLeftAlone
   */
  it("leaves a part with nothing to lose alone", async () => {
    openEmptyInPane("a", "dump.bin");
    await paneState("a")?.document.insert(0, Uint8Array.from([1, 2, 3]));
    const part = openPart(new Uint8Array(0x80), "part");
    const messages: (string | undefined)[] = [];
    stopAnswering = confirmStore.subscribe(() => {
      const asked = confirmStore.getSnapshot().asked[0];
      if (asked === undefined) return;
      messages.push(asked.message);
      queueMicrotask(() => asked.answer(false));
    });

    expect(await confirmClose()).toBe(false);

    expect(messages).toEqual(["The unsaved edits in dump.bin will be lost."]);
    expect(open(part)).toBe(true);
  });

  /**
   * @upstream ByteRipperTests/FragmentToolTests.swift#FragmentToolTests.testClosingTheWindowDoesNotAskAboutLinks
   */
  it("does not ask about links", async () => {
    const outer = openPart(
      Uint8Array.from({ length: 0x80 }, (_, index) => index),
      "part"
    );
    await partOf(outer, 0x10, 0x13, "inner.bin");
    await edit(outer);
    const titles = answering(() => "confirm");

    expect(await confirmClose()).toBe(true);

    expect(titles).toEqual(["Close without saving?"]);
  });
});

describe("a part its parent has not got back", () => {
  /**
   * A part put back into another panel finds it still open, and that panel is then asked about
   * the bytes it was handed.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.innermostFirst
   */
  it("is asked about before the panel it came out of, and offered Update in Parent", async () => {
    await fileInA();
    const outer = await partOf("a", 0x10, 0x20, "zone");
    const inner = await partOf(outer, 0x04, 0x08, "body");
    await edit(outer, 0xaa);
    await edit(inner, 0xbb);
    const titles = answering((title) =>
      title === "Put “body” back into zone?"
        ? "confirm"
        : title.startsWith("Put")
          ? "other"
          : "confirm"
    );
    readingNotes(titles);

    expect(await confirmClose()).toBe(true);

    expect(titles).toEqual([
      "Put “body” back into zone?",
      "Updated “zone”",
      "Put “zone” back into bios.bin?",
      "Close without saving?",
    ]);
    expect(open(inner)).toBe(false);
    expect(open(outer)).toBe(false);
  });

  /**
   * The next question waits for the note of the update before it to be answered, so the one never
   * hides the other.
   *
   * @web-only a page lays its dialogs one over the other (`updateThenLetTheNoteBeRead`)
   */
  it("asks its next question once the update's note is answered", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    await edit(part);
    const titles = answering(() => "confirm");

    const walk = confirmClose();
    await vi.waitFor(() =>
      expect(workspaceStore.getSnapshot().alert?.title).toBe("Updated “bios.bin”")
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(titles).toEqual(["Put “zone” back into bios.bin?"]);

    dismissAlert();
    expect(await walk).toBe(true);
    expect(titles).toEqual(["Put “zone” back into bios.bin?", "Close without saving?"]);
    expect(open(part)).toBe(false);
  });

  // Close Project's walk, once a quit has cancelled the command (`stopConfirmingClose`).
  it("takes its question down when the walk is stopped", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    await edit(part);
    const walk = confirmClose();
    await vi.waitFor(() => expect(confirmStore.getSnapshot().asked).toHaveLength(1));
    stopConfirmingClose();
    expect(await walk).toBe(false);
    expect(confirmStore.getSnapshot().asked).toHaveLength(0);
    expect(open(part)).toBe(true);
  });

  /**
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.closeIfPutBack
   */
  it("stays, and stops the walk, when the update is refused", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    await paneState(part)?.document.insert(0, Uint8Array.from([0x01]));
    const titles = answering(() => "confirm");

    expect(await confirmClose()).toBe(false);

    expect(titles).toEqual(["Put “zone” back into bios.bin?"]);
    expect(workspaceStore.getSnapshot().alert?.title).toBe("The length changed");
    expect(open(part)).toBe(true);
  });

  /**
   * Close Anyway is the part's bytes thrown away, and nothing more is asked of it.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.askAndClose
   */
  it("goes without another question when closed anyway", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    await edit(part);
    const titles = answering((title) => (title.startsWith("Put") ? "other" : "confirm"));

    expect(await confirmClose()).toBe(true);

    expect(titles).toEqual(["Put “zone” back into bios.bin?", "Close without saving?"]);
    expect(open(part)).toBe(false);
  });

  /**
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.hasSomethingToLose
   */
  it("has nothing to lose once the part is what its parent holds", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    expect(await hasSomethingToLose(workspaceStore.getSnapshot().parts[part])).toBe(false);
    await edit(part);
    expect(await hasSomethingToLose(workspaceStore.getSnapshot().parts[part])).toBe(true);
    expect(await hasSomethingToLose(undefined)).toBe(false);
  });

  /**
   * Whether the bytes went back is asked of the link, not read off the update's outcome: the
   * panel's ✕ and the walk close the same way.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.closeIfPutBack
   */
  it("goes only once the link says the bytes are back", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    await edit(part);
    const close = vi.fn();
    expect(await closeIfPutBack(paneState(part), close)).toBe(false);
    expect(close).not.toHaveBeenCalled();

    const origin = paneState(part)?.origin;
    if (origin === undefined) throw new Error("the part should have its link");
    vi.spyOn(origin, "hasChanges").mockResolvedValue(false);
    expect(await closeIfPutBack(paneState(part), close)).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("a panel the walk closes", () => {
  // Closed on purpose, as its ✕ closes it: the scroll place goes with it.
  it("lets go of what the page's stores hold of it", async () => {
    await fileInA();
    const part = await partOf("a", 0x10, 0x20, "zone");
    const forget = vi.spyOn(scrollLink, "forget");
    windowClosingHost().close(part);
    expect(forget).toHaveBeenCalledWith(part);
    expect(open(part)).toBe(false);
    forget.mockRestore();
  });
});
