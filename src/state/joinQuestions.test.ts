import { afterEach, describe, expect, it } from "vitest";
import { ChunkCache } from "@/core/storage/chunkCache";
import { FileBackedStorage } from "@/core/storage/fileBackedStorage";
import type { OpenedFile } from "@/platform/files/openedFile";
import type { ConfirmQuestion } from "@/state/confirmStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { askBeforeJoin, type JoinDonor } from "@/state/joinQuestions";
import type { PaneId } from "@/state/paneId";
import {
  closePart,
  frontPane,
  joinIntoPane,
  openEmptyInPane,
  openInPane,
  openPart,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

/**
 * The questions a join asks before it is made (§22.2): whether a join of a document into itself
 * was meant, then what it does to the edits not yet saved — and the join into a panel's part.
 *
 * Upstream asks them in `SurfaceHost.join`, which every door onto a join goes through; here every
 * door goes through the shell's `joinInto`, which asks `askBeforeJoin` and then joins, as `join`
 * below does.
 *
 * @upstream ByteRipperTests/JoinTests.swift#JoinTests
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
});

const file = (name: string, bytes: readonly number[], path?: string): OpenedFile => ({
  name,
  size: bytes.length,
  lastModified: 0,
  source: new Blob([new Uint8Array(bytes)]),
  ...(path === undefined ? {} : { path }),
});

/** Every question asked, answered with `answer`: the join's verb (true) or Cancel (false). */
function asker(answer: boolean) {
  const asked: ConfirmQuestion[] = [];
  return {
    asked,
    ask: async (question: ConfirmQuestion) => {
      asked.push(question);
      return answer;
    },
  };
}

/** What `joinInto` does: the questions, and the join when they are answered with its verb. */
async function join(
  pane: PaneId,
  position: "start" | "end",
  donor: JoinDonor,
  bytes: OpenedFile,
  ask: (question: ConfirmQuestion) => Promise<boolean>
): Promise<void> {
  if (!(await askBeforeJoin(pane, position, donor, ask))) return;
  await joinIntoPane({
    pane,
    source: new FileBackedStorage(bytes.source, new ChunkCache()),
    sourceName: bytes.name,
    position,
  });
}

const size = (pane: PaneId) => paneState(pane)?.document.size;
const range = (count: number) => Array.from({ length: count }, (_, at) => at);

describe("the dirty-pane warning", () => {
  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testTheDirtyWarningProceedsOnTheVerb
  it("is asked of a dirty named pane, and the verb proceeds", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await paneState("a")?.document.overwrite(0, Uint8Array.from([0xff]));
    const { asked, ask } = asker(true);
    const donor = file("donor.bin", [0xa0, 0xa1, 0xa2]);

    await join("a", "end", { kind: "file", file: donor }, donor, ask);

    expect(asked).toEqual([
      {
        title: "Join with unsaved changes?",
        message:
          "“dump.bin” has unsaved changes. They will be included in the joined image; the file on disk keeps its saved bytes.",
        confirmLabel: "Append",
      },
    ]);
    expect(size("a")).toBe(19);
  });

  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testTheDirtyWarningAbortsOnCancel
  it("aborts on Cancel, leaving the pane as it was", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    await paneState("a")?.document.overwrite(0, Uint8Array.from([0xff]));
    const { asked, ask } = asker(false);
    const donor = file("donor.bin", [0xa0, 0xa1, 0xa2]);

    await join("a", "end", { kind: "file", file: donor }, donor, ask);

    expect(asked).toHaveLength(1);
    expect(size("a")).toBe(16);
    expect(paneState("a")?.name).toBe("dump.bin");
    expect(paneState("a")?.document.isDirty).toBe(true);
  });

  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testAnUntitledDirtyPaneGetsNoWarning
  it("is not asked of an untitled pane", async () => {
    openEmptyInPane("a");
    await paneState("a")?.document.insert(0, Uint8Array.from(range(16)));
    expect(paneState("a")?.document.isDirty).toBe(true);
    const { asked, ask } = asker(true);
    const donor = file("donor.bin", [0xa0, 0xa1, 0xa2]);

    await join("a", "end", { kind: "file", file: donor }, donor, ask);

    expect(asked).toEqual([]);
    expect(size("a")).toBe(19);
  });

  // An image a join made has no file on disk either: a second join into it is not asked about.
  // @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.confirmJoinWithUnsavedChanges
  it("is not asked of an image a join made", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    const donor = file("donor.bin", [0xa0]);
    await join("a", "end", { kind: "file", file: donor }, donor, asker(true).ask);
    await paneState("a")?.document.overwrite(0, Uint8Array.from([0xff]));
    const { asked, ask } = asker(true);

    await join("a", "start", { kind: "file", file: donor }, donor, ask);

    expect(asked).toEqual([]);
    expect(size("a")).toBe(18);
  });
});

describe("what the joined image is called", () => {
  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testJoiningIntoAnUntitledDocumentLeavesItUntitled
  it("leaves an untitled document its name", async () => {
    openEmptyInPane("a", "Untitled");
    await paneState("a")?.document.insert(0, Uint8Array.from(range(8)));
    const donor = file("donor.bin", [0xa0]);

    await join("a", "end", { kind: "file", file: donor }, donor, asker(true).ask);

    expect(size("a")).toBe(9);
    expect(paneState("a")?.name).toBe("Untitled");
  });

  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testASecondJoinLeavesTheNameAlone
  it("names the image once, and a second join leaves the name alone", async () => {
    openInPane("a", file("dump.bin", range(16), "/bench/dump.bin"));
    const donor = file("donor.bin", [0xa0]);
    await join("a", "end", { kind: "file", file: donor }, donor, asker(true).ask);
    const named = paneState("a")?.name;
    expect(named).toBe("dump-2.bin");

    await join("a", "end", { kind: "file", file: donor }, donor, asker(true).ask);

    expect(paneState("a")?.name).toBe(named);
  });
});

describe("joining a document to itself", () => {
  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testJoiningAFileToItselfAsksFirst
  it("asks first when the file is the one the pane holds, and Cancel joins nothing", async () => {
    const dump = file("dump.bin", new Array(32).fill(0xa5), "/bench/dump.bin");
    openInPane("a", dump);
    const { asked, ask } = asker(false);

    await join("a", "end", { kind: "file", file: dump }, dump, ask);

    expect(asked).toEqual([
      {
        title: "Join “dump.bin” to itself?",
        message: "This doubles the content: the same bytes twice, one copy after the other.",
        confirmLabel: "Append",
      },
    ]);
    expect(size("a")).toBe(32);
  });

  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testJoiningAFileToItselfIsAllowedWhenConfirmed
  it("joins when the verb is chosen: the dump, twice", async () => {
    const dump = file("dump.bin", new Array(32).fill(0xa5), "/bench/dump.bin");
    openInPane("a", dump);

    await join("a", "end", { kind: "file", file: dump }, dump, asker(true).ask);

    expect(size("a")).toBe(64);
  });

  // @upstream ByteRipperTests/JoinTests.swift#JoinTests.testJoiningADifferentFileDoesNotAsk
  it("asks nothing of a clean pane joining another file", async () => {
    openInPane("a", file("mine.bin", new Array(32).fill(0xa5), "/bench/mine.bin"));
    const other = file("other.bin", new Array(16).fill(0x5a), "/bench/other.bin");
    const { asked, ask } = asker(true);

    await join("a", "end", { kind: "file", file: other }, other, ask);

    expect(asked).toEqual([]);
    expect(size("a")).toBe(48);
  });

  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testJoiningAPaneToItselfDoublesItAfterAsking
  it("asks of a pane dropped on its own bands, in the same words, the verb doubling it", async () => {
    const a = file("a.bin", new Array(16).fill(0xaa), "/bench/a.bin");
    openInPane("a", a);
    openInPane("b", file("b.bin", new Array(16).fill(0xbb), "/bench/b.bin"));
    const { asked, ask } = asker(true);

    await join("a", "end", { kind: "pane", pane: "a" }, a, ask);

    expect(asked.map((question) => question.title)).toEqual(["Join “a.bin” to itself?"]);
    expect(size("a")).toBe(32);
  });

  // @upstream ByteRipperTests/PaneDragTests.swift#PaneDragTests.testCancellingASelfJoinOfAPaneChangesNothing
  it("changes nothing when the self-join of a pane is cancelled", async () => {
    const a = file("a.bin", new Array(16).fill(0xaa), "/bench/a.bin");
    openInPane("a", a);

    await join("a", "start", { kind: "pane", pane: "a" }, a, asker(false).ask);

    expect(size("a")).toBe(16);
  });

  // The self-join first, then the unsaved edits: whether it was meant, then what it does.
  // @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
  it("is asked before the unsaved edits are", async () => {
    const dump = file("dump.bin", range(16), "/bench/dump.bin");
    openInPane("a", dump);
    await paneState("a")?.document.overwrite(0, Uint8Array.from([0xff]));
    const { asked, ask } = asker(true);

    await join("a", "start", { kind: "file", file: dump }, dump, ask);

    expect(asked.map((question) => [question.title, question.confirmLabel])).toEqual([
      ["Join “dump.bin” to itself?", "Insert"],
      ["Join with unsaved changes?", "Insert"],
    ]);
  });

  // A pane carried in from another window or tab is never the pane it joins into.
  it("is not asked of a carried pane", async () => {
    const dump = file("dump.bin", range(16), "/bench/dump.bin");
    openInPane("a", dump);
    const { asked, ask } = asker(true);

    await join("a", "end", { kind: "carried" }, dump, ask);

    expect(asked).toEqual([]);
    expect(size("a")).toBe(32);
  });
});

describe("a join in a panel", () => {
  // @upstream ByteRipperTests/FragmentPanelTests.swift#FragmentPanelTests.testAppendInAPanelLeavesTheTabsActivePane
  it("joins into the part and leaves the tab's active pane alone", async () => {
    openInPane("a", file("dump.bin", new Array(0x200).fill(0xaa), "/bench/dump.bin"));
    const part = openPart(new Uint8Array(0x80), "part");
    const added = file("added.bin", [0x01, 0x02], "/bench/added.bin");

    await join(part, "end", { kind: "file", file: added }, added, asker(true).ask);

    const state = workspaceStore.getSnapshot();
    expect(size(part)).toBe(0x82);
    expect(state.activePane).toBe("a");
    expect(frontPane(state)).toBe(part);
    expect(paneState(part)?.name).toBe("part");
  });
});
