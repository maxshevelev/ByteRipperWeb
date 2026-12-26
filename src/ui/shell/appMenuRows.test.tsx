import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import {
  type DesktopProjectBridge,
  installDesktopProjectForTesting,
  type ShellProject,
} from "@/platform/desktop/desktopWindows";
import { followProjects, projectsStore } from "@/state/workspace/projectRecords";
import { closeProject, projectQuestionStore } from "@/state/workspace/projects";
import { startShellAppTab, startShellTab } from "@/state/workspace/shellWorkspace";
import { dismissAlert, reportAlert } from "@/state/workspaceStore";
import { AppDialogs } from "@/ui/shell/AppDialogs";
import { appMenuEntries, projectMenuEntries } from "@/ui/shell/appMenuRows";
import {
  type DesktopBridge,
  type NativeMenuItem,
  type NativeMenuState,
  publishNativeMenuState,
  publishProjectRows,
} from "@/ui/shell/desktopMenu";
import type { MenuEntry } from "@/ui/shell/menuModel";

// The app's own commands over a tab of the app's own: a project's commands, About, and what they
// put on the screen there. Upstream's reach the app delegate whatever window is in front.

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The shell's projects, with what is open and what was lately. */
function shell(open: ShellProject | null, recent: readonly ShellProject[]) {
  const state = { open, recent, closed: 0, changed: () => {}, listening: false };
  installDesktopProjectForTesting({
    current: async () => state.open,
    recent: async () => state.recent,
    clearRecent: async () => {
      state.recent = [];
    },
    close: async () => {
      state.closed++;
    },
    onChanged: (callback: () => void) => {
      state.changed = callback;
      state.listening = true;
      return () => {
        state.listening = false;
      };
    },
  } as unknown as DesktopProjectBridge);
  return state;
}

const BENCH: ShellProject = { path: "/bench/Bench.brw", name: "Bench" };
const OTHER: ShellProject = { path: "/bench/Other.brw", name: "Other" };

const drawn = (entries: readonly MenuEntry[]) =>
  entries.flatMap((entry) =>
    entry.kind === "separator" || entry.kind === "heading"
      ? []
      : [[entry.label, entry.disabled !== true, entry.checked]]
  );

beforeEach(() => projectsStore.update(() => ({ current: undefined, recent: [] })));
afterEach(() => {
  installDesktopProjectForTesting();
  delete (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop;
});

describe("the app's commands over a tab of its own", () => {
  /** @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.validateMenuItem */
  it("offers the projects' commands and About, Close Project once one is open", () => {
    shell(null, []);
    expect(drawn(appMenuEntries())).toEqual([
      ["About ByteRipper", true, undefined],
      ["Open Project…", true, undefined],
      ["Save as Project…", true, undefined],
      ["Close Project", false, undefined],
    ]);
    projectsStore.update(() => ({
      current: { id: BENCH.path, name: BENCH.name },
      recent: [BENCH, OTHER].map((one) => ({ id: one.path, name: one.name })),
    }));
    expect(drawn(appMenuEntries()).slice(1)).toEqual([
      ["Open Project…", true, undefined],
      ["Bench", true, true],
      ["Other", true, false],
      ["Clear Menu", true, undefined],
      ["Save as Project…", true, undefined],
      ["Close Project", true, undefined],
    ]);
  });

  it("keeps the projects' commands out of a browser", () => {
    installDesktopProjectForTesting(null);
    expect(drawn(appMenuEntries())).toEqual([["About ByteRipper", true, undefined]]);
  });

  it("knows the project the shell has open, and hears that it is another", async () => {
    const state = shell(BENCH, [BENCH]);
    const stop = followProjects(true);
    await settled();
    expect(projectsStore.getSnapshot()).toEqual({
      current: { id: BENCH.path, name: "Bench" },
      recent: [{ id: BENCH.path, name: "Bench" }],
    });
    await closeProject();
    expect(state.closed).toBe(1);
    state.open = null;
    state.recent = [];
    state.changed();
    await settled();
    expect(projectsStore.getSnapshot()).toEqual({ current: undefined, recent: [] });
    await closeProject();
    expect(state.closed).toBe(1);
    stop();
    expect(state.listening).toBe(false);
  });

  it("leaves a dump's page in the project its commands moved it to", async () => {
    shell(OTHER, [OTHER]);
    projectsStore.update(() => ({ current: { id: BENCH.path, name: "Bench" }, recent: [] }));
    const stop = followProjects(false);
    await settled();
    expect(projectsStore.getSnapshot().current?.name).toBe("Bench");
    expect(projectsStore.getSnapshot().recent).toHaveLength(1);
    stop();
  });

  it("hands the shell its rows once for each change, known by the ids they stand under", () => {
    shell(null, []);
    const rows: (readonly NativeMenuItem[])[] = [];
    const states: NativeMenuState[] = [];
    (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop = {
      setProjectRows: (items: readonly NativeMenuItem[]) => rows.push(items),
      setMenuState: (state: NativeMenuState) => states.push(state),
    } as Partial<DesktopBridge>;
    const projects = { current: undefined, recent: [{ id: OTHER.path, name: "Other" }] };
    const file = projectMenuEntries(projects);
    publishProjectRows(file);
    publishProjectRows(file);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.at(0)).toMatchObject({ label: "Open Project…", group: "projects" });
    expect(rows[0]?.at(-1)).toMatchObject({ label: "Close Project", group: "projects" });
    publishNativeMenuState(appMenuEntries(projects));
    const stands = states.at(-1)?.items ?? {};
    for (const item of rows[0] ?? [])
      if (item.id !== undefined) expect(stands).toHaveProperty([item.id]);
    expect(stands["m:File:Other"]).toEqual({ enabled: true, checked: false });
    expect(stands[MenuCommandID.closeProject]?.enabled).toBe(false);
  });
});

describe("a project's question in a tab of the app's own", () => {
  interface Answers {
    askSaveSession(): Promise<string>;
    stopConfirming(): void;
    isThere(): boolean;
  }
  for (const [name, start] of [
    ["one without a dock", startShellAppTab],
    ["the Analysis Server's", () => startShellTab()],
  ] as const) {
    /** @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.askToSaveSessionAsProject */
    it(`is asked in ${name}, and comes down when nobody waits for it`, async () => {
      vi.stubGlobal("window", globalThis);
      const stop = start();
      const answers = (globalThis as { __byteripperShell?: Answers }).__byteripperShell as Answers;
      expect(answers.isThere()).toBe(true);
      const asked = answers.askSaveSession();
      expect(renderToStaticMarkup(<AppDialogs />)).toContain(
        "Save the current session as a project?"
      );
      projectQuestionStore.getSnapshot().ask?.("discard");
      expect(await asked).toBe("discard");
      const again = answers.askSaveSession();
      answers.stopConfirming();
      expect(await again).toBe("cancel");
      stop();
      vi.unstubAllGlobals();
    });
  }

  it("shows why a command could not be done", () => {
    reportAlert("The project could not be read.", "Bench", "problem");
    expect(renderToStaticMarkup(<AppDialogs />)).toContain("The project could not be read.");
    dismissAlert();
  });
});
