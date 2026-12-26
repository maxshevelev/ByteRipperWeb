import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORKSPACE_VERSION, type Workspace } from "@/core/workspace/workspace";
import {
  type DesktopProjectBridge,
  type DesktopWorkspaceBridge,
  installDesktopProjectForTesting,
  installDesktopWorkspaceForTesting,
} from "@/platform/desktop/desktopWindows";
import { KeptContentClient } from "@/state/sessions/keptContent";
import { operateHost } from "@/state/sessions/pageSessions";
import { currentProject } from "@/state/workspace/projectRecords";
import {
  askToSaveSession,
  enterProject,
  followProject,
  projectSaved,
  saveAsProject,
} from "@/state/workspace/projects";
import { stopWorkspaceQuestions } from "@/state/workspace/shellWorkspace";
import { workspaceId } from "@/state/workspace/workspaceIdentity";
import {
  keepWaitingWorkspace,
  pauseWorkspaceRecorder,
  recordInto,
  recordWorkspace,
  waitingKeeper,
} from "@/state/workspace/workspaceRecorder";
import { restoreWorkspace } from "@/state/workspace/workspaceRestorer";
import { workspaceStore } from "@/state/workspaceStore";

// The host's keeper, as the page reaches it: every request answered here and written down.
vi.mock("@/state/sessions/pageSessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/sessions/pageSessions")>()),
  operateHost: vi.fn(),
}));

const asked = vi.mocked(operateHost);
const askedFor = (name: string) => asked.mock.calls.filter(([one]) => one === name);

/** A project of the shell's, answering every record with `record`. */
function project(
  path: string,
  record: () => Promise<
    | {
        notOpen?: boolean;
        open?: { path: string; name: string } | null;
      }
    | undefined
  > = async () => undefined
) {
  const bridge = {
    record: vi.fn(async (_workspace: Workspace, _into?: string) => (await record()) ?? undefined),
    standing: vi.fn(async (_into: string) => (await record()) ?? undefined),
    keeps: vi.fn(async () => {}),
    kept: vi.fn(async () => undefined),
    window: async () => undefined,
    open: async () => ({}),
    saveAs: async () => ({ ok: true }),
    close: async () => {},
    recent: async () => [],
    clearRecent: async () => {},
  } satisfies DesktopProjectBridge;
  installDesktopProjectForTesting(bridge);
  return { bridge, shell: { path, name: path.replace(/\.brw$/, "") } };
}

/** A tab whose one file has kept changes, as a restore found it waiting for a click. */
const waitingWorkspace = {
  version: WORKSPACE_VERSION,
  tab: {
    panes: [
      {
        document: { kind: "file", file: { name: "chip.bin", size: 8, modified: 1, handle: "a" } },
        kept: { base: { kind: "file", serial: 0 }, log: { file: "edits-1.log", length: 4 } },
        selectionStart: 0,
        selectionEnd: 0,
        inputRegion: "hex",
        insertMode: false,
        topOffset: 0,
      },
      undefined,
    ],
    activePane: 0,
    surface: { minimapVisible: false },
    fragments: [],
  },
} as unknown as Workspace;

beforeEach(() => {
  asked.mockReset();
  asked.mockImplementation(async (name: string, args?: unknown) => {
    if (name === "keeper.commit") {
      return { ticket: 1, filled: (args as { workspace: Workspace }).workspace };
    }
    if (name === "keeper.recorded") return [];
    return undefined;
  });
});

afterEach(() => {
  keepWaitingWorkspace(false);
  recordInto(undefined);
  installDesktopProjectForTesting();
  installDesktopWorkspaceForTesting();
});

describe("a session saved as a project", () => {
  // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveSession
  it("is discarded once the project holds it, and not before", async () => {
    const { shell } = project("/bench/New.brw");
    expect(await followProject(shell, true)).toBe(true);
    expect(askedFor("keeper.removeFolder"), "the project is not on disk yet").toEqual([]);
    await projectSaved();
    expect(askedFor("keeper.removeFolder")).toEqual([
      ["keeper.removeFolder", { folder: { kind: "session", workspace: workspaceId() } }],
    ]);
    // Said again, it has nothing left to discard.
    await projectSaved();
    expect(askedFor("keeper.removeFolder")).toHaveLength(1);
  });

  it("waits for a pane being taken over before it records, rather than answering it could not", async () => {
    const { shell } = project("/bench/New.brw");
    pauseWorkspaceRecorder(true);
    setTimeout(() => pauseWorkspaceRecorder(false), 120);
    expect(await followProject(shell, true)).toBe(true);
  });

  it("is kept when the window could not record into the project", async () => {
    const { shell } = project("/bench/New.brw", async () => {
      throw new Error("The disk is full.");
    });
    expect(await followProject(shell, true)).toBe(false);
    await projectSaved();
    expect(askedFor("keeper.removeFolder")).toEqual([]);
  });

  it("is a project's own left alone: saved from one project into another", async () => {
    const { shell } = project("/bench/New.brw");
    expect(await followProject(shell, false)).toBe(true);
    await projectSaved();
    expect(askedFor("keeper.removeFolder")).toEqual([]);
  });

  it("is kept when the window went back before the project was written", async () => {
    const { shell } = project("/bench/New.brw");
    await followProject(shell, true);
    await followProject(undefined, false, true);
    await projectSaved();
    expect(askedFor("keeper.removeFolder")).toEqual([]);
  });
});

describe("a tab waiting for its click when the app's project changes", () => {
  const copiedFrom = () =>
    askedFor("keeper.copyFiles").map(([, args]) => (args as { from: unknown }).from);

  it("is recorded into the new project with its kept files, and reads them there", async () => {
    const found = new KeptContentClient({ kind: "session", workspace: "w-waits" });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    const { bridge, shell } = project("/bench/New.brw");
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(true);
    expect(askedFor("keeper.copyFiles")).toEqual([
      [
        "keeper.copyFiles",
        {
          from: { kind: "session", workspace: "w-waits" },
          to: { kind: "project", project: "/bench/New.brw" },
          files: ["edits-1.log"],
          required: true,
        },
      ],
    ]);
    expect(bridge.record).toHaveBeenCalledWith(waitingWorkspace, "/bench/New.brw");
    expect(bridge.keeps).toHaveBeenCalledWith(["edits-1.log"], "/bench/New.brw");
    expect(waitingKeeper(found)?.folder).toEqual({ kind: "project", project: "/bench/New.brw" });
    // Once: the project holds it now.
    expect(await recordWorkspace(true)).toBe(false);
    expect(askedFor("keeper.copyFiles")).toHaveLength(1);
    // Back where it was, it reads them where the restore found them.
    recordInto(undefined, true);
    expect(waitingKeeper(found)).toBe(found);
  });

  it("is not written again into the project it was opened from", async () => {
    const found = new KeptContentClient({ kind: "project", project: "/bench/Old.brw" });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    const { bridge, shell } = project("/bench/Old.brw");
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(false);
    expect(bridge.record).not.toHaveBeenCalled();
    expect(askedFor("keeper.copyFiles")).toEqual([]);
  });

  it("is copied at each save from the project it was saved into last: session, B, C", async () => {
    const found = new KeptContentClient({ kind: "session", workspace: workspaceId() });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    expect(await followProject(project("/bench/B.brw").shell, true)).toBe(true);
    await projectSaved();
    expect(askedFor("keeper.removeFolder"), "the session is gone").toHaveLength(1);
    expect(await followProject(project("/bench/C.brw").shell, false)).toBe(true);
    await projectSaved();
    expect(copiedFrom()).toEqual([
      { kind: "session", workspace: workspaceId() },
      { kind: "project", project: "/bench/B.brw" },
    ]);
    expect(waitingKeeper(found)?.folder).toEqual({ kind: "project", project: "/bench/C.brw" });
  });

  it("is copied at each save from the project it was saved into last: A, B, C", async () => {
    const found = new KeptContentClient({ kind: "project", project: "/bench/A.brw" });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    enterProject(project("/bench/A.brw").shell);
    expect(await followProject(project("/bench/B.brw").shell, false)).toBe(true);
    await projectSaved();
    expect(await followProject(project("/bench/C.brw").shell, false)).toBe(true);
    await projectSaved();
    expect(copiedFrom()).toEqual([
      { kind: "project", project: "/bench/A.brw" },
      { kind: "project", project: "/bench/B.brw" },
    ]);
  });

  it("reads them in B again when the save into C went back, and copies nothing for it", async () => {
    const found = new KeptContentClient({ kind: "session", workspace: workspaceId() });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    const b = project("/bench/B.brw").shell;
    await followProject(b, true);
    await projectSaved();
    expect(await followProject(project("/bench/C.brw").shell, false)).toBe(true);
    // C could not be written: back into B.
    const back = project("/bench/B.brw");
    await followProject(b, false, true);
    expect(copiedFrom()).toHaveLength(2);
    expect(back.bridge.record, "B holds it as it waits").not.toHaveBeenCalled();
    expect(waitingKeeper(found)?.folder).toEqual({ kind: "project", project: "/bench/B.brw" });
  });
});

describe("what Save as Project and Open Project left (G147)", () => {
  it("a tab waiting for its click whose kept content is gone answers which tab and which file", async () => {
    const found = new KeptContentClient({ kind: "session", workspace: "w-waits" });
    keepWaitingWorkspace(true, { workspace: waitingWorkspace, keeper: found });
    asked.mockImplementation(async (name: string) =>
      name === "keeper.copyFiles" ? ["edits-1.log"] : undefined
    );
    const { bridge, shell } = project("/bench/New.brw");
    expect(await followProject(shell, true)).toEqual({
      lacks: { tab: ["chip.bin"], file: "chip.bin" },
    });
    expect(bridge.record, "nothing written that names what is gone").not.toHaveBeenCalled();
    // Once: the next answer is the next record's.
    pauseWorkspaceRecorder(true);
    expect(await followProject(shell, true, true)).toBe(false);
    pauseWorkspaceRecorder(false);
    asked.mockImplementation(async () => []);
    expect(await followProject(shell, true)).toBe(true);
  });

  it("says which tab and which file when the save did not hold for it", async () => {
    installDesktopProjectForTesting({
      ...project("/bench/New.brw").bridge,
      saveAs: async () => ({
        ok: false,
        error: "unwritable",
        name: "New",
        lacks: { tab: ["chip.bin", "ec.bin"], file: "chip.bin" },
      }),
    });
    await saveAsProject();
    expect(workspaceStore.getSnapshot().alert).toMatchObject({
      title: "The project could not be written.",
      message:
        "The unsaved content of “chip.bin” is missing. It belongs to the tab not yet reopened: chip.bin, ec.bin.",
    });
    workspaceStore.update((state) => ({ ...state, alert: undefined }));
  });

  it("sends every request with the project it is meant for", async () => {
    const { bridge, shell } = project("/bench/New.brw");
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(true);
    expect(bridge.record.mock.calls[0]?.[1]).toBe("/bench/New.brw");
  });

  it("follows the shell to the project open when a record of its is refused for one that is not", async () => {
    const a = { path: "/bench/A.brw", name: "/bench/A" };
    const { shell } = project("/bench/B.brw", async () => ({ notOpen: true, open: a }));
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(false);
    await vi.waitFor(() => expect(currentProject()?.id).toBe("/bench/A.brw"));
  });

  it("follows the shell too when its kept files are refused, and no record is ever sent", async () => {
    const a = { path: "/bench/A.brw", name: "/bench/A" };
    // The host writes the kept files first; one refused leaves the snapshot without a record.
    asked.mockImplementation(async (name: string) =>
      name === "keeper.commit" ? { ticket: 1 } : undefined
    );
    const { bridge, shell } = project("/bench/B.brw", async () => ({ notOpen: true, open: a }));
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(false);
    expect(bridge.record).not.toHaveBeenCalled();
    expect(bridge.standing).toHaveBeenCalledWith("/bench/B.brw");
    await vi.waitFor(() => expect(currentProject()?.id).toBe("/bench/A.brw"));
  });

  it("stays in the project open when a kept file could not be written, and says it was not recorded", async () => {
    asked.mockImplementation(async (name: string) =>
      name === "keeper.commit" ? { ticket: 1 } : undefined
    );
    const { shell } = project("/bench/B.brw");
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(currentProject()?.id).toBe("/bench/B.brw");
  });

  it("goes nowhere when the shell refuses a record while a command moves the app", async () => {
    const { shell } = project("/bench/B.brw", async () => ({ notOpen: true }));
    enterProject(shell);
    expect(await recordWorkspace(true)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(currentProject()?.id).toBe("/bench/B.brw");
  });

  it("takes its question to save the session down, as Cancel, when a quit cancelled the command", async () => {
    const answer = askToSaveSession();
    stopWorkspaceQuestions();
    expect(await answer).toBe("cancel");
  });
});

describe("a tab the shell made for a record", () => {
  it("says its restore is over when there was none to run", async () => {
    const restoring = vi.fn();
    installDesktopWorkspaceForTesting({
      launch: () => ({ id: "w-made", adopt: false }),
      hold: () => {},
      restoring,
    } as unknown as DesktopWorkspaceBridge);
    await restoreWorkspace();
    expect(restoring.mock.calls.at(-1)).toEqual([workspaceId(), false, false]);
  });
});
