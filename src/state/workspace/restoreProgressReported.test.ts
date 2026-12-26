import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "@/core/crypto/sha256";
import type { RestoreStanding, RestoreStep } from "@/core/workspace/restoreProgress";
import { type KeptContent, WORKSPACE_VERSION, type Workspace } from "@/core/workspace/workspace";
import {
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { KeptContentClient } from "@/state/sessions/keptContent";
import { restoreFrom, restoreProgressNow } from "@/state/workspace/workspaceRestorer";
import { closePane, closePart, paneState, workspaceStore } from "@/state/workspaceStore";

const content: KeptContent = {
  id: "kept",
  base: { kind: "bytes", file: "kept.bin", serial: 0, hash: "" },
  head: 0,
  nextSerial: 1,
};

/** A keeper whose kept changes lay nothing over a file, and whose untitled bytes are `bytes`. */
const keeper = (bytes: Uint8Array) =>
  ({
    apply: async () => undefined,
    adopt: async () => ({ joins: [], undoneJoins: [] }),
    keep: async () => content,
    hold: async () => undefined,
    bytesOf: async () => bytes,
    forgetReadBacks: async () => undefined,
    takeHistoriesLost: async () => [],
  }) as unknown as KeptContentClient;

const pane = (id: string, document: unknown) => ({
  id,
  document,
  selectionStart: 0,
  selectionEnd: 0,
  inputRegion: "hex" as const,
  insertMode: false,
  topOffset: 0,
});

beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

let told: RestoreStanding[];
let shown: number;

beforeEach(() => {
  told = [];
  shown = 0;
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({
    launch: () => ({ adopt: false }),
    hold: () => {},
    restoreProgress: (_id, standing) => told.push(standing),
    restoreShown: async () => {
      shown += 1;
    },
  });
});

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  workspaceStore.update((state) => ({ ...state, dock: EMPTY_DOCK, alert: undefined }));
  installDesktopWorkspaceForTesting();
  resetWindowLaunchForTesting();
});

/**
 * A restore says what it is doing: its steps in order, the file it opens and checks, and each step
 * done to its end — told to the shell for the window over the app, which is down before the
 * warning.
 *
 * @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testARestoreReportsItsStepsAndWhatItOpens
 * @upstream-differs a tab's own restore, told to the shell, which takes the tabs together
 */
describe("a restore's progress", () => {
  it("reports its steps and what it opens, and waits for the window to go", async () => {
    const bytes = Uint8Array.of(1, 2, 3, 4);
    const file = new File([bytes], "dump.bin", { lastModified: 5 });
    const handle = {
      kind: "file",
      name: "dump.bin",
      queryPermission: async () => "granted" as PermissionState,
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;
    const stamp = {
      name: "dump.bin",
      size: 4,
      modified: 5,
      handle: "a",
      sha256: [...sha256(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    };
    const workspace = {
      version: WORKSPACE_VERSION,
      tab: {
        panes: [{ ...pane("a", { kind: "file", file: stamp }), kept: content }, undefined],
        activePane: 0,
        surface: { minimapVisible: false },
        fragments: [
          {
            pane: pane("p", {
              kind: "untitled",
              untitled: { name: "Loose", content, dirty: true },
            }),
            surface: { minimapVisible: false },
          },
        ],
      },
    } as unknown as Workspace;
    await restoreFrom({ workspace, leftAt: 0, handles: { a: handle } }, false, keeper(bytes));
    const steps: RestoreStep[] = [];
    for (const one of told) if (steps.at(-1) !== one.step) steps.push(one.step);
    expect(steps).toEqual(["files", "changes", "parts"]);
    const items = new Set(told.map((one) => one.item));
    expect(items.has("dump.bin"), [...items].join(", ")).toBe(true);
    expect(items.has("Loose")).toBe(true);
    // The files' step done whole before the next began, the file's bytes read and checked.
    const last = (step: RestoreStep) => told.filter((one) => one.step === step).at(-1);
    expect(last("files")?.fraction).toBe(1);
    expect(last("changes")).toMatchObject({ fraction: 1, bytes: 8 });
    expect(restoreProgressNow().fraction, "the tab, its part and its panel counted once").toBe(1);
    expect(told.at(-1)?.finished).toBe(true);
    expect(shown, "the warning waited for the window to go").toBe(1);
  });

  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
  it("tells nothing of a workspace with nothing in it: no window is shown", async () => {
    const workspace = {
      version: WORKSPACE_VERSION,
      tab: {
        panes: [undefined, undefined],
        activePane: 0,
        surface: { minimapVisible: false },
        fragments: [],
      },
    } as unknown as Workspace;
    await restoreFrom({ workspace, leftAt: 0, handles: {} }, false, keeper(Uint8Array.of()));
    expect(told).toEqual([]);
    expect(shown).toBe(0);
  });
});
