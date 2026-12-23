import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type FragmentState,
  type KeptContent,
  type PaneState,
  type TabState,
  WORKSPACE_VERSION,
  type Workspace,
} from "@/core/workspace/workspace";
import { installDesktopWorkspaceForTesting } from "@/platform/desktop/desktopWindows";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PaneId } from "@/state/paneId";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { unopenedOf, WorkspaceCarry, withUnopened } from "@/state/workspace/workspaceCarry";
import {
  carriedForTesting,
  carryUnopened,
  letGoForGood,
  recordInto,
  snapshotWorkspace,
} from "@/state/workspace/workspaceRecorder";
import {
  fromProjectFile,
  reopenWaitingWorkspace,
  restoreFrom,
} from "@/state/workspace/workspaceRestorer";
import { closePane, closePart, paneState, workspaceStore } from "@/state/workspaceStore";

/**
 * What a restore could not open, kept in every workspace written after it until the person
 * forgets it, and tried again at the next launch.
 *
 * @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests
 */

const SURFACE = { minimapVisible: false };

const content = (id: string): KeptContent => ({
  id,
  base: { kind: "bytes", file: `${id}.bin`, serial: 0, hash: "" },
  head: 0,
  nextSerial: 1,
});

const at = (
  pane: Omit<
    PaneState,
    "selectionStart" | "selectionEnd" | "inputRegion" | "insertMode" | "topOffset"
  >
): PaneState => ({
  selectionStart: 0,
  selectionEnd: 0,
  inputRegion: "hex",
  insertMode: false,
  topOffset: 0,
  ...pane,
});

/** A file no longer at its path. */
const gone = at({
  id: "a",
  document: {
    kind: "file",
    file: { path: "/dumps/gone.bin", name: "gone.bin", size: 16, modified: 0 },
  },
});

/** A document never saved, its bytes beside the workspace. */
const untitled = (id: string, kept = content(id)) =>
  at({
    id,
    document: {
      kind: "untitled",
      untitled: { content: kept, name: `${id}.bin`, size: 4, dirty: true },
    },
  });

/** A part whose parent is `parent`, with nothing of its own to come back as. */
const part = (id: string, parent: string): FragmentState => ({
  pane: at({
    id,
    document: {
      kind: "part",
      part: { parent, sourceStart: 0, sourceEnd: 4, name: "zone", size: 4 },
    },
  }),
  surface: SURFACE,
});

const tabOf = (panes: (PaneState | undefined)[], fragments: FragmentState[] = []): TabState => ({
  panes,
  activePane: 0,
  surface: SURFACE,
  fragments,
});

const workspaceOf = (tab: TabState, unopened?: TabState[]): Workspace => ({
  version: WORKSPACE_VERSION,
  tab,
  ...(unopened === undefined ? {} : { unopened }),
});

/** A keeper that reads back every kept content but those named in `unreadable`. */
const keeperReading = (unreadable: Set<string>, held: string[][] = []) =>
  ({
    bytesOf: async (kept: KeptContent) => {
      if (unreadable.has(kept.id)) throw new Error("not there");
      return new Uint8Array([1, 2, 3, 4]);
    },
    adopt: async () => ({ joins: [], undoneJoins: [] }),
    keep: async () => undefined,
    hold: async (files: Iterable<string>) => {
      held.push([...files]);
    },
    forgetReadBacks: async () => undefined,
    takeHistoriesLost: async () => [],
  }) as unknown as KeptContentClient;

beforeAll(() => {
  // No page draws here: a restore waiting for the grid to lay out waits a frame at a time.
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

afterEach(() => {
  carryUnopened(undefined);
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
});

describe("what a restore did not open", () => {
  // @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testWhatDidNotOpenIsKeptInTheWorkspaceUntilForgotten
  it("is kept in the workspace until forgotten", async () => {
    const tab = tabOf([gone, untitled("b")], [part("part:1", "c")]);
    await restoreFrom(
      { workspace: workspaceOf(tab), leftAt: 0, handles: {} },
      false,
      keeperReading(new Set()),
      { copy: "/profile/Workspace/Before restore/w.json" }
    );
    expect(paneState("b")?.name).toBe("b.bin");

    const { workspace } = await snapshotWorkspace();
    const unopened = workspace.unopened;
    expect(unopened).toHaveLength(1);
    const [carried] = unopened ?? [];
    expect(carried?.panes[0]?.document, "only the file that is gone").toEqual(gone.document);
    expect(carried?.panes[1]).toBeUndefined();
    const origin = carried?.fragments[0]?.pane.document;
    expect(
      origin?.kind === "part" && origin.part.parent,
      "its parent is no pane of the snapshot"
    ).toBe(WorkspaceCarry.gone);
    expect(workspace.tab.panes[1]?.document.kind, "what opened is written as ever").toBe(
      "untitled"
    );

    // The warning says so, and offers to forget it.
    const alert = workspaceStore.getSnapshot().alert;
    expect(alert?.message).toContain(
      "What did not open stays in the saved workspace, and the next launch tries again."
    );
    expect(alert?.message).toContain(
      "The workspace as it was saved before this launch is copied to:\n/profile/Workspace/Before restore/w.json"
    );
    expect(alert?.choice?.button).toBe("Forget What Did Not Open");
    expect(alert?.choice?.dismiss).toBe("OK");

    alert?.choice?.answer(true);
    await vi.waitFor(() => expect(carriedForTesting()).toBeUndefined());
    expect((await snapshotWorkspace()).workspace.unopened).toBeUndefined();
  });

  it("is tried again at the next launch, its kept content held meanwhile, and comes back", async () => {
    const held: string[][] = [];
    const lost = untitled("u");
    // The kept bytes cannot be read: nothing of the tab opens, and it is carried whole.
    await restoreFrom(
      { workspace: workspaceOf(tabOf([lost, undefined])), leftAt: 0, handles: {} },
      false,
      keeperReading(new Set(["u"]), held)
    );
    expect(paneState("a")).toBeUndefined();
    const first = await snapshotWorkspace(keeperReading(new Set(), held));
    expect(first.workspace.unopened?.[0]?.panes[0]?.document).toEqual(lost.document);
    expect(held.at(-1), "no snapshot removes what it is read from").toEqual(["u.bin"]);
    // The warning names it, and offers to forget it.
    expect(workspaceStore.getSnapshot().alert?.choice?.button).toBe("Forget What Did Not Open");
    workspaceStore.update((state) => ({ ...state, alert: undefined }));

    // The next launch reads it back.
    await restoreFrom(
      { workspace: structuredClone(first.workspace), leftAt: 0, handles: {} },
      false,
      keeperReading(new Set())
    );
    expect(paneState("a")?.name).toBe("u.bin");
    expect(carriedForTesting()).toBeUndefined();
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
  });

  it("is let go when the window switches to a project or back", () => {
    carryUnopened(new WorkspaceCarry([tabOf([gone, undefined])], new Map()));
    recordInto(undefined);
    expect(carriedForTesting()).toBeUndefined();
  });

  it("comes back when the window goes back from a project that could not be written", () => {
    const carry = new WorkspaceCarry([tabOf([gone, undefined])], new Map());
    carryUnopened(carry);
    recordInto(undefined);
    expect(carriedForTesting()).toBeUndefined();
    recordInto(undefined, true);
    expect(carriedForTesting(), "taken back before anything is recorded there").toBe(carry);
    recordInto(undefined);
    letGoForGood();
    recordInto(undefined, true);
    expect(carriedForTesting(), "a switch that held lets it go for good").toBeUndefined();
  });
});

describe("what a restore did not open, in the shell", () => {
  afterEach(() => installDesktopWorkspaceForTesting(null));

  const noted: boolean[] = [];
  const carrying: boolean[] = [];
  const opened: { id: string; workspace: Workspace | undefined }[] = [];
  const shell = (openCarried?: boolean) => {
    noted.length = 0;
    carrying.length = 0;
    opened.length = 0;
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false }),
      hold: () => {},
      noteRestore: (_id, openedEverything) => noted.push(openedEverything),
      carries: (_id, on) => carrying.push(on),
      ...(openCarried === undefined
        ? {}
        : {
            openCarried: async (id: string, workspace?: Workspace) => {
              opened.push({ id, workspace });
              return openCarried;
            },
          }),
    });
  };

  it("carries what had not come back when the restore stops half-way", async () => {
    shell();
    const keeper = keeperReading(new Set());
    (keeper as { forgetReadBacks: () => Promise<void> }).forgetReadBacks = async () => {
      throw new Error("the host went away");
    };
    await expect(
      restoreFrom(
        { workspace: workspaceOf(tabOf([gone, untitled("b")])), leftAt: 0, handles: {} },
        false,
        keeper,
        { copy: undefined }
      )
    ).rejects.toThrow("the host went away");
    expect(carriedForTesting()?.tabs[0]?.panes[0]?.document).toEqual(gone.document);
    expect(
      carriedForTesting()?.tabs[0]?.panes[1],
      "what had opened is not carried"
    ).toBeUndefined();
    expect(noted, "the copy before it is kept").toEqual([false]);
  });

  it("carries nothing that had opened when the restore stops on a later pane", async () => {
    shell();
    const keeper = keeperReading(new Set());
    (
      keeper as unknown as { adopt: (document: unknown, content: KeptContent) => Promise<unknown> }
    ).adopt = async (_document, content) => {
      if (content.id === "b") throw new Error("the host went away");
      return { joins: [], undoneJoins: [] };
    };
    await expect(
      restoreFrom(
        { workspace: workspaceOf(tabOf([untitled("a"), untitled("b")])), leftAt: 0, handles: {} },
        false,
        keeper,
        { copy: undefined }
      )
    ).rejects.toThrow("the host went away");
    // A is open, B's pane holds its document: the panes write both, and nothing is carried twice.
    expect(paneState("a")?.name).toBe("a.bin");
    expect(paneState("b")?.name).toBe("b.bin");
    expect(carriedForTesting()).toBeUndefined();
  });

  it("carries no part that had opened when the restore stops on its history", async () => {
    shell();
    const keeper = keeperReading(new Set());
    (
      keeper as unknown as {
        adopt: (document: unknown, content: KeptContent) => Promise<unknown>;
      }
    ).adopt = async (_document, content) => {
      if (content.id.startsWith("edits")) throw new Error("the host went away");
      return { joins: [], undoneJoins: [] };
    };
    // Neither has a way home: each comes back as the bytes of its own changes.
    const edited = (id: string, edits: string): PaneState =>
      at({
        id,
        document: {
          kind: "part",
          part: {
            parent: "elsewhere",
            sourceStart: 0,
            sourceEnd: 4,
            name: `${id}.bin`,
            size: 4,
            edits: { content: content(edits), size: 4, dirty: true },
          },
        },
      });
    const inSlot = tabOf([untitled("a"), edited("b", "edits-b")]);
    await expect(
      restoreFrom({ workspace: workspaceOf(inSlot), leftAt: 0, handles: {} }, false, keeper)
    ).rejects.toThrow("the host went away");
    expect(paneState("b")?.name).toBe("b.bin");
    expect(carriedForTesting(), "a part in a pane, open, is not carried as well").toBeUndefined();

    carryUnopened(undefined);
    for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
    const inDock = tabOf(
      [untitled("c"), undefined],
      [{ pane: edited("part:1", "edits-d"), surface: SURFACE }]
    );
    await expect(
      restoreFrom({ workspace: workspaceOf(inDock), leftAt: 0, handles: {} }, false, keeper)
    ).rejects.toThrow("the host went away");
    expect(workspaceStore.getSnapshot().dock.panels).toHaveLength(1);
    expect(carriedForTesting(), "a part in the dock, open, is not carried as well").toBeUndefined();
  });

  it("tells the shell while it restores, or waits for a click", async () => {
    const restoring: boolean[] = [];
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false }),
      hold: () => {},
      restoring: (_id, on) => restoring.push(on),
    });
    const asked = { queryPermission: async () => "prompt" } as unknown as FileSystemFileHandle;
    const file = at({
      id: "a",
      document: { kind: "file", file: { name: "asked.bin", size: 4, modified: 0, handle: "a" } },
    });
    await restoreFrom(
      { workspace: workspaceOf(tabOf([file, undefined])), leftAt: 0, handles: { a: asked } },
      false,
      keeperReading(new Set())
    );
    expect(restoring, "waiting for a click, still restoring").toEqual([true, true, true]);
    await restoreFrom(
      { workspace: workspaceOf(tabOf([untitled("x"), undefined])), leftAt: 0, handles: {} },
      false,
      keeperReading(new Set())
    );
    expect(restoring.at(-1), "a restore that is through").toBe(false);
  });

  it("is kept by the shell from the start of a restore of a record that carries", async () => {
    shell();
    const asked = {
      queryPermission: async () => "prompt",
    } as unknown as FileSystemFileHandle;
    const file = at({
      id: "a",
      document: { kind: "file", file: { name: "asked.bin", size: 4, modified: 0, handle: "a" } },
    });
    await restoreFrom(
      {
        workspace: workspaceOf(tabOf([file, undefined]), [tabOf([gone, undefined])]),
        leftAt: 0,
        handles: { a: asked },
      },
      false,
      keeperReading(new Set())
    );
    expect(carrying, "waiting for a click, it carries all the same").toEqual([true]);
  });

  it("says how it went once the person's click has put the waiting workspace back", async () => {
    shell();
    const asked = {
      queryPermission: async () => "prompt",
      requestPermission: async () => "denied",
    } as unknown as FileSystemFileHandle;
    const file = at({
      id: "a",
      document: { kind: "file", file: { name: "asked.bin", size: 4, modified: 0, handle: "a" } },
    });
    await restoreFrom(
      { workspace: workspaceOf(tabOf([file, undefined])), leftAt: 0, handles: { a: asked } },
      false,
      keeperReading(new Set()),
      { copy: "/profile/Workspace/Before restore/w.json" }
    );
    expect(noted, "nothing said while it waits").toEqual([]);
    await reopenWaitingWorkspace();
    expect(noted).toEqual([false]);
    expect(workspaceStore.getSnapshot().alert?.message).toContain(
      "/profile/Workspace/Before restore/w.json"
    );
  });

  it("writes the handles of the files it carries under keys of its own", async () => {
    const handle = {
      getFile: async () => {
        throw new DOMException("gone", "NotFoundError");
      },
    } as unknown as FileSystemFileHandle;
    const file = at({
      id: "a",
      document: { kind: "file", file: { name: "moved.bin", size: 4, modified: 0, handle: "a" } },
    });
    await restoreFrom(
      { workspace: workspaceOf(tabOf([file, undefined])), leftAt: 0, handles: { a: handle } },
      false,
      keeperReading(new Set())
    );
    const { workspace, handles } = await snapshotWorkspace();
    const carried = workspace.unopened?.[0]?.panes[0]?.document;
    expect(carried?.kind === "file" && carried.file.handle).toBe("u1");
    expect(handles.u1).toBe(handle);
  });

  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
  it("opens what has no free slot in a tab of its own", async () => {
    shell(true);
    const elsewhere = at({ ...gone, id: "a" });
    await restoreFrom(
      {
        workspace: workspaceOf(tabOf([untitled("a"), undefined]), [tabOf([elsewhere, undefined])]),
        leftAt: 0,
        handles: {},
      },
      false,
      keeperReading(new Set())
    );
    expect(opened).toHaveLength(1);
    expect(opened[0]?.workspace, "a session's tab reads its own record").toBeUndefined();
    expect(carriedForTesting(), "nothing left carried here").toBeUndefined();
    expect(workspaceStore.getSnapshot().alert).toBeUndefined();
  });

  it("names what has no free slot when no tab can be made for it", async () => {
    shell(false);
    await restoreFrom(
      {
        workspace: workspaceOf(tabOf([untitled("a"), undefined]), [tabOf([gone, undefined])]),
        leftAt: 0,
        handles: {},
      },
      false,
      keeperReading(new Set())
    );
    expect(carriedForTesting()?.tabs[0]?.panes[0]?.document).toEqual(gone.document);
    const alert = workspaceStore.getSnapshot().alert;
    expect(alert?.message).toContain("/dumps/gone.bin");
    expect(alert?.choice?.button).toBe("Forget What Did Not Open");
    // The shell hears the tab carries something, and, forgotten, that it no longer does.
    expect(carrying.at(-1)).toBe(true);
    alert?.choice?.answer(true);
    await vi.waitFor(() => expect(carrying.at(-1)).toBe(false));
  });
});

describe("the carry", () => {
  // @upstream ByteRipperApp/Workspace/WorkspaceRestorer.swift#WorkspaceRestorer.unopened
  it("keeps a tab nothing of which opened whole, and passes over a panel of a file", () => {
    const tab = tabOf([gone, untitled("b")], [part("part:1", "a")]);
    expect(unopenedOf(tab, new Set(), new Set())).toEqual([tab]);
    expect(unopenedOf(tab, new Set([0, 1]), new Set([0]))).toEqual([]);
    const file: FragmentState = { pane: gone, surface: SURFACE };
    expect(unopenedOf(tabOf([gone, undefined], [file]), new Set([0]), new Set())).toEqual([]);
  });

  // @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry
  it("names its panes anew, and a parent by the pane that holds it now, wherever it moved", () => {
    const tab = tabOf([undefined, undefined], [part("part:1", "a"), part("part:2", "part:1")]);
    // Where each session is now: the parent came back in pane A.
    let holding = new Map<string, PaneId>([["s1", "a"]]);
    const carry = new WorkspaceCarry([tab], new Map([["a", { pane: "a", session: "s1" }]]));
    const parentOf = (states: TabState[], index: number) => {
      const document = states[0]?.fragments[index]?.pane.document;
      return document?.kind === "part" ? document.part.parent : undefined;
    };
    const states = () => carry.states((session) => holding.get(session));
    expect(states()[0]?.fragments.map((one) => one.pane.id)).toEqual(["u1", "u2"]);
    expect(parentOf(states(), 0), "the parent that opened, by its pane").toBe("a");
    expect(parentOf(states(), 1), "a carried parent, by its carried id").toBe("u1");
    // The panes swapped: the parent is in B now.
    holding = new Map([["s1", "b"]]);
    expect(parentOf(states(), 0), "where the parent is now").toBe("b");
    holding = new Map();
    expect(parentOf(states(), 0), "no pane holds it any more").toBe(WorkspaceCarry.gone);
    expect(new WorkspaceCarry([tabOf([untitled("x"), undefined])], new Map()).keptFiles).toEqual(
      new Set(["x.bin"])
    );
  });

  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
  it("is tried again in the slots it was saved in, and carried on where a slot holds another", () => {
    const opened = untitled("b");
    const workspace = workspaceOf(tabOf([undefined, opened]), [
      tabOf([gone, undefined], [part("u2", "u1")]),
      tabOf([undefined, untitled("y")]),
    ]);
    const { workspace: merged, left } = withUnopened(workspace);
    expect(merged.unopened).toBeUndefined();
    expect(merged.tab.panes).toEqual([gone, opened]);
    expect(merged.tab.fragments).toHaveLength(1);
    expect(left).toEqual([
      { panes: [undefined, untitled("y")], activePane: 1, surface: SURFACE, fragments: [] },
    ]);
  });

  it("reads a project's slot with nothing in it as one with nothing", () => {
    const written = JSON.parse(
      JSON.stringify(workspaceOf(tabOf([gone, undefined]), [tabOf([undefined, gone])]))
    ) as Workspace;
    expect(written.unopened?.[0]?.panes[0]).toBeNull();
    expect(fromProjectFile(written).unopened?.[0]?.panes[0]).toBeUndefined();
  });
});
