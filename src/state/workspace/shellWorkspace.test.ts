import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
  type WindowLaunch,
} from "@/platform/desktop/desktopWindows";
import {
  forgetWorkspace,
  forgetWorkspacesExcept,
  keepCarried,
} from "@/state/workspace/shellWorkspace";
import {
  settleWorkspaceIdentity,
  WORKSPACE_KEY,
  workspaceId,
} from "@/state/workspace/workspaceIdentity";
import { allWorkspaceRecords, writeWorkspaceRecord } from "@/state/workspace/workspaceRecords";
import { fromProjectFile } from "@/state/workspace/workspaceRestorer";

// `Design/DESKTOP_WINDOWS.md`, D2: a window of the desktop shell is the workspace its launch names,
// and the record of a window closed for good goes.

/** A `sessionStorage` per test: the window's own. */
function freshSessionStorage(): void {
  const values = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

function launchWith(launch: WindowLaunch): void {
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({ launch: () => launch, hold: () => {} });
}

const tab = {
  panes: [
    {
      id: "a" as const,
      document: {
        kind: "untitled" as const,
        untitled: { id: "u", name: "Untitled", size: 1, dirty: true },
      },
      selectionStart: 0,
      selectionEnd: 0,
      inputRegion: "hex" as const,
      insertMode: false,
      topOffset: 0,
    },
    undefined,
  ],
  activePane: 0,
  surface: {},
  fragments: [],
};

async function recordFor(id: string, leftAt: number): Promise<void> {
  await writeWorkspaceRecord(id, {
    workspace: { version: 1, tab } as never,
    leftAt,
    handles: {},
  });
}

describe("a window of the desktop shell", () => {
  beforeEach(() => freshSessionStorage());
  afterEach(() => {
    installDesktopWorkspaceForTesting();
    resetWindowLaunchForTesting();
    for (const id of ["w-restored", "w-left", "w-closed", "w-kept"]) void forgetWorkspace(id);
  });

  it("is the workspace its launch restores", async () => {
    await recordFor("w-left", Date.now());
    launchWith({ id: "w-restored", adopt: false });
    expect(await settleWorkspaceIdentity(true)).toBe("w-restored");
  });

  it("opened with New Window takes up no workspace a tab left", async () => {
    await recordFor("w-left", Date.now());
    launchWith({ adopt: false });
    const id = await settleWorkspaceIdentity(true);
    expect(id).not.toBe("w-left");
  });

  it("opened by a launch that names none takes up the one left most recently", async () => {
    await recordFor("w-left", Date.now());
    launchWith({ adopt: true });
    expect(await settleWorkspaceIdentity(true)).toBe("w-left");
  });

  it("keeps its own id across a reload", async () => {
    sessionStorage.setItem(WORKSPACE_KEY, "w-own");
    launchWith({ id: "w-restored", adopt: false });
    expect(await settleWorkspaceIdentity(true)).toBe("w-own");
  });
});

describe("a window closed for good", () => {
  beforeEach(() => {
    freshSessionStorage();
    sessionStorage.setItem(WORKSPACE_KEY, "w-kept");
  });

  it("takes its record with it", async () => {
    await recordFor("w-closed", Date.now());
    await forgetWorkspace("w-closed");
    expect((await allWorkspaceRecords()).some((one) => one.id === "w-closed")).toBe(false);
  });

  it("is never this window itself", async () => {
    await recordFor(workspaceId(), Date.now());
    await forgetWorkspace(workspaceId());
    expect((await allWorkspaceRecords()).some((one) => one.id === "w-kept")).toBe(true);
  });

  it("is no record written since the launch began: a tab of this launch may have made it", async () => {
    const began = Date.now() - 1000;
    await recordFor("w-closed", began - 1);
    await recordFor("w-restored", began + 1);
    await forgetWorkspacesExcept([], began);
    const ids = (await allWorkspaceRecords()).map((one) => one.id);
    expect(ids).toContain("w-restored");
    expect(ids).not.toContain("w-closed");
  });

  it("is every record a launch did not name", async () => {
    await recordFor("w-restored", Date.now());
    await recordFor("w-closed", Date.now());
    await forgetWorkspacesExcept(["w-restored"]);
    const ids = (await allWorkspaceRecords()).map((one) => one.id).sort();
    expect(ids.filter((id) => id !== "w-kept")).toEqual(["w-restored"]);
  });
});

describe("a window closed while it carries what did not open", () => {
  beforeEach(() => {
    freshSessionStorage();
    sessionStorage.setItem(WORKSPACE_KEY, "w-kept");
  });
  afterEach(() => void forgetWorkspace("w-carrying"));

  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
  it("keeps its record with nothing open and what it carries", async () => {
    const unopened = [{ ...tab, panes: [undefined, tab.panes[0]] }];
    await writeWorkspaceRecord("w-carrying", {
      workspace: { version: 1, tab, unopened } as never,
      leftAt: Date.now(),
      handles: {},
    });
    await keepCarried("w-carrying");
    const record = (await allWorkspaceRecords()).find((one) => one.id === "w-carrying")?.record;
    expect(record?.workspace.tab.panes).toEqual([undefined, undefined]);
    expect(record?.workspace.unopened).toEqual(unopened);
  });

  it("leaves a record that carries nothing as it stands", async () => {
    await recordFor("w-carrying", Date.now());
    await keepCarried("w-carrying");
    const record = (await allWorkspaceRecords()).find((one) => one.id === "w-carrying")?.record;
    expect(record?.workspace.tab.panes[0]).toEqual(tab.panes[0]);
  });
});

describe("a window's workspace read back from a project's file", () => {
  it("has a slot with nothing open as a pane of nothing, not null", () => {
    const written = JSON.parse(
      JSON.stringify({ version: 1, tab: { ...tab, panes: [tab.panes[0], undefined] } })
    );
    expect(written.tab.panes[1]).toBeNull();
    const workspace = fromProjectFile(written);
    expect(workspace.tab.panes[1]).toBeUndefined();
    expect(workspace.tab.panes[0]).toEqual(tab.panes[0]);
  });
});
