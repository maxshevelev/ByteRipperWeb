// The app's windows (Design/DESKTOP_WINDOWS.md, D1): where a new one goes, and how Exit walks them.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const projects = require("../projects.cjs");
const { register, cascadeFrom, reachableFrame, CASCADE } = require("../windows.cjs");

const workArea = { x: 0, y: 25, width: 1920, height: 1055 };

// Upstream: MultiWindowTests.testASecondWindowOpensAtAUsableSize.
test("a new window stands off the one in front, at its size", () => {
  assert.deepEqual(cascadeFrom({ x: 100, y: 100, width: 1400, height: 900 }, workArea), {
    x: 100 + CASCADE,
    y: 100 + CASCADE,
    width: 1400,
    height: 900,
  });
});

test("a cascade that would leave the screen starts again at the work area's corner", () => {
  assert.deepEqual(cascadeFrom({ x: 600, y: 170, width: 1400, height: 900 }, workArea), {
    x: 0,
    y: 25,
    width: 1400,
    height: 900,
  });
});

test("a window larger than the screen is brought within it", () => {
  const bounds = cascadeFrom({ x: 0, y: 25, width: 2500, height: 1200 }, workArea);
  assert.equal(bounds.width, workArea.width);
  assert.equal(bounds.height, workArea.height);
});

test("with no window in front, the system places the new one", () => {
  assert.equal(cascadeFrom(undefined, workArea), undefined);
});

/**
 * Windows whose pages answer the quit's question, each with an answer to the dialog over it, and a
 * structure kept in memory.
 */
function harness({ saved, toOpen, toSave, ownFrames, projectsWith = {} } = {}) {
  const app = Object.assign(new EventEmitter(), { quitCalled: 0, quit: () => app.quitCalled++ });
  const made = [];
  const asked = [];
  const written = [];
  let stayedHeard = 0;
  const displays = [{ workArea }];
  const framesWritten = [];
  const deps = {
    BrowserWindow: { getFocusedWindow: () => undefined },
    Menu: { setApplicationMenu: () => undefined },
    screen: { getDisplayMatching: () => ({ workArea }), getAllDisplays: () => displays },
    app,
    store: {
      read: () => saved,
      write: (value) => written.push(JSON.parse(JSON.stringify(value))),
    },
    confirmLeave: async (window) => {
      asked.push(window);
      return window.leaves;
    },
    onStayed: () => stayedHeard++,
    projects: {
      ...projects,
      ...projectsWith,
      recent: projects.recentStore(() =>
        path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-recent-")), "Recent.json")
      ),
    },
    pickProjectToOpen: async () => toOpen,
    pickProjectToSave: async () => toSave,
    createOwn: (kind, bounds, message, shown, beside, tabbed) => {
      const window = deps.create(
        bounds,
        { own: kind, show: message, ...(beside !== undefined || tabbed ? { tab: true } : {}) },
        shown,
        beside
      );
      // A tab (tabs.cjs) has a frame; a window of its own, as the help is, has none.
      if (beside === undefined && !tabbed) window.frame = undefined;
      else window.frame = window.tabFrame;
      window.visible = shown;
      return window;
    },
    ownFrames: {
      read: () => ownFrames,
      write: (value) => framesWritten.push(JSON.parse(JSON.stringify(value))),
    },
    // A tab, in a frame of its own or beside another (tabs.cjs): the frame shares its bounds.
    create: (bounds, launch, _shown, beside) => {
      let destroyed = false;
      const frame = beside?.tabFrame ?? { tabs: [], selected: undefined };
      const window = Object.assign(new EventEmitter(), {
        tabFrame: frame,
        frameKey: () => frame,
        tabIndex: () => frame.tabs.indexOf(window),
        isSelectedTab: () => frame.selected === window,
        bounds: beside?.bounds ?? bounds ?? { x: 10, y: 35, width: 1400, height: 900 },
        launch,
        asks: false,
        leaves: true,
        lastSnapshot: 0,
        forgot: [],
        calls: [],
        sent: [],
        answers: {},
        isDestroyed: () => destroyed,
        isMinimized: () => false,
        visible: true,
        show: () => {
          window.visible = true;
          frame.selected = window;
        },
        hide: () => {
          window.visible = false;
        },
        focus: () => window.emit("focus"),
        getBounds: () => window.bounds,
        destroy: () => {
          destroyed = true;
          window.emit("closed");
        },
        // A close as the ✕ asks for it: the shell's own handlers may hold it back.
        close: () => {
          let prevented = false;
          window.emit("close", { preventDefault: () => (prevented = true) });
          if (!prevented) window.destroy();
        },
        webContents: {
          send: (channel, message) => window.sent.push([channel, message]),
          executeJavaScript: async (code) => {
            const [, name, args] = /__byteripperShell\?\.(\w+)\?\.\((.*)\)$/s.exec(code) ?? [];
            const values = args ? JSON.parse(`[${args}]`) : [];
            window.calls.push([name, ...values]);
            if (name === "quit") {
              window.lastSnapshot++;
              return { asks: window.asks };
            }
            if (name === "forget") window.forgot.push(values[0]);
            return window.answers[name];
          },
        },
      });
      // As tabs.cjs: after the tab it is made beside, and selected.
      const at = beside === undefined ? -1 : frame.tabs.indexOf(beside);
      frame.tabs.splice(at < 0 ? frame.tabs.length : at + 1, 0, window);
      frame.selected = window;
      made.push(window);
      return window;
    },
  };
  const windows = register(deps);
  return { app, made, asked, written, framesWritten, windows, stayed: () => stayedHeard };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("a window made after another is cascaded off it", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  assert.deepEqual(made[1].bounds, { x: 10 + CASCADE, y: 35 + CASCADE, width: 1400, height: 900 });
});

test("the window last focused is the one in front", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[0].emit("focus");
  assert.equal(windows.windows()[0], made[0]);
  windows.makeWindow();
  assert.deepEqual(made[2].bounds.x, made[0].bounds.x + CASCADE, "cascaded off the focused one");
});

// Upstream: WorkspaceRestoreTests.testTheLastSnapshotCallsBackInsteadOfWaiting, the shell's half.
test("a quit has every window write its last snapshot, and then they all go", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  await windows.quit();
  assert.deepEqual(
    made.map((window) => window.lastSnapshot),
    [1, 1]
  );
  assert.equal(windows.windows().length, 0);
  assert.equal(app.quitCalled, 1);
});

test("a window holding work it cannot keep asks, and staying keeps every window", async () => {
  const { app, made, asked, windows, stayed } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.makeWindow();
  // Front to back: made[2], made[1], made[0].
  made[0].asks = true;
  made[1].asks = true;
  made[1].leaves = false;
  await windows.quit();
  assert.deepEqual(asked, [made[1]], "asked front to back, and the walk ends at the stay");
  assert.equal(windows.windows().length, 3, "nothing went before everyone agreed");
  assert.equal(app.quitCalled, 0);
  assert.equal(stayed(), 1);
  // A later quit asks again.
  made[1].leaves = true;
  await windows.quit();
  assert.deepEqual(asked, [made[1], made[1], made[0]]);
  assert.equal(windows.windows().length, 0);
});

test("a quit asked of the app walks the windows instead of dropping them", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  made[0].leaves = false;
  let prevented = false;
  app.emit("before-quit", { preventDefault: () => (prevented = true) });
  await settle();
  assert.equal(prevented, true);
  assert.equal(windows.windows().length, 1);
});

// Upstream: ProjectTests.testClosingTheLastWindowOfAProjectQuitsInstead, for the workspace.
test("closing the last window is the app quitting, keeping it", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  made[0].close();
  await settle();
  assert.equal(made[0].lastSnapshot, 1, "its last snapshot written before it went");
  assert.equal(app.quitCalled, 1);
});

test("a window closed while others stay leaves the workspace, its record forgotten", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-first", true);
  windows.hold(made[1], "w-second", true);
  made[0].close();
  await settle();
  assert.equal(made[0].lastSnapshot, 0, "a window closed on its own is not a quit");
  assert.deepEqual(made[1].forgot, ["w-first"]);
  assert.deepEqual(
    windows.structure().windows.map((one) => one.id),
    ["w-second"]
  );
});

// @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
test("a tab closed while it carries what did not open keeps its record, and the next launch opens it", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-carrying", true);
  windows.hold(made[1], "w-other", true);
  windows.setCarries(made[0], true);
  made[0].close();
  await settle();
  assert.deepEqual(made[1].forgot, [], "not forgotten");
  assert.deepEqual(
    made[1].calls.filter(([name]) => name === "keepCarried"),
    [["keepCarried", "w-carrying"]],
    "its record emptied of what was open"
  );
  const structure = windows.structure();
  assert.deepEqual(structure.carried, ["w-carrying"]);

  // The next launch: a tab for it behind the others, held, and once.
  const next = harness({ saved: structure });
  next.windows.launch();
  assert.deepEqual(
    next.made.map((window) => window.launch.id),
    ["w-carrying", "w-other"]
  );
  assert.deepEqual(next.made[1].launch.keep, ["w-other", "w-carrying"]);
  next.windows.hold(next.made[0], "w-carrying", true);
  next.windows.hold(next.made[1], "w-other", true);
  assert.equal(next.windows.structure().carried, undefined, "one of the windows again");
});

test("a tab that carries nothing any more is forgotten when it closes", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-first", true);
  windows.hold(made[1], "w-second", true);
  windows.setCarries(made[0], true);
  windows.setCarries(made[0], false);
  made[0].close();
  await settle();
  assert.deepEqual(made[1].forgot, ["w-first"]);
  assert.equal(windows.structure().carried, undefined);
});

test("a structure's carried ids already among its windows open one tab each", () => {
  const saved = {
    version: 1,
    windows: [{ id: "w-one", frame: { x: 0, y: 0, width: 900, height: 600 } }],
    carried: ["w-one", "w-two", "w-two", 7],
  };
  const { made, windows } = harness({ saved });
  windows.launch();
  assert.deepEqual(
    made.map((window) => window.launch.id),
    ["w-two", "w-one"]
  );
});

// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
test("what a restore had no free slot for opens in a tab of its own, behind the asker", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.hold(made[0], "w-asker", true);
  assert.equal(windows.openCarried(made[0], "w-apart"), true);
  assert.equal(made[1].launch.id, "w-apart");
  assert.equal(windows.windows()[0], made[0], "the asker stays in front");
});

test("the structure is the windows front to back with their ids and frames", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-back", true);
  windows.hold(made[1], "w-front", true);
  assert.deepEqual(windows.structure(), {
    version: 1,
    windows: [
      { id: "w-front", frame: made[1].bounds, window: 0, selected: true },
      { id: "w-back", frame: made[0].bounds, window: 1, selected: true },
    ],
  });
});

// Design/DESKTOP_TABS.md, T2: a window of tabs is written as its tabs, in strip order, each with
// its window's number and the shown one marked; read back, it is one window again.
test("a window's tabs are written in strip order under one window, the shown one marked", () => {
  const { made, windows } = harness();
  const first = windows.makeWindow();
  const second = windows.makeTab(first);
  first.show();
  windows.makeWindow();
  windows.hold(made[0], "t-one", true);
  windows.hold(made[1], "t-two", true);
  windows.hold(made[2], "w-other", true);
  assert.deepEqual(
    windows.structure().windows.map(({ id, window, selected }) => ({ id, window, selected })),
    [
      { id: "w-other", window: 0, selected: true },
      { id: "t-one", window: 1, selected: true },
      { id: "t-two", window: 1, selected: undefined },
    ]
  );
  assert.equal(second.tabFrame, first.tabFrame);
});

test("a launch makes a window's tabs again in one window, showing the one it showed", () => {
  const frame = { x: 50, y: 60, width: 1000, height: 700 };
  const { made, windows } = harness({
    saved: {
      version: 1,
      windows: [
        { id: "w-front", frame, window: 0 },
        { id: "t-one", frame, window: 1 },
        { id: "t-two", frame, window: 1, selected: true },
      ],
    },
  });
  windows.launch();
  const byId = (id) => made.find((one) => one.launch.id === id);
  assert.equal(byId("t-one").tabFrame, byId("t-two").tabFrame);
  assert.notEqual(byId("w-front").tabFrame, byId("t-one").tabFrame);
  assert.equal(byId("t-two").isSelectedTab(), true);
  // Strip order is kept: the first tab first.
  assert.deepEqual(
    byId("t-one").tabFrame.tabs.map((one) => one.launch.id),
    ["t-one", "t-two"]
  );
  // The tab made last is told what the app still holds.
  assert.deepEqual(made.at(-1).launch.keep, ["w-front", "t-one", "t-two"]);
});

test("entries without a window are windows of their own, as a build before tabs wrote them", () => {
  const { groupedWindows } = require("../windows.cjs");
  assert.deepEqual(
    groupedWindows([{ id: "a" }, { id: "b" }, { id: "c", window: 2 }, { id: "d", window: 2 }]).map(
      (group) => group.map((one) => one.id)
    ),
    [["a"], ["b"], ["c", "d"]]
  );
});

test("with the workspace not reopened at launch the structure names no window", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.hold(made[0], "w-one", false);
  assert.deepEqual(windows.structure(), { version: 1, windows: [] });
});

test("the structure is written as it stands before a quit asks anything", async () => {
  const { made, written, windows } = harness();
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  await windows.quit();
  assert.deepEqual(
    written.at(-1).windows.map((one) => one.id),
    ["w-one"]
  );
});

// Upstream: AppDelegate.rebuild — the front window made last, so it ends up in front.
test("a launch opens every window the structure names, the front one last and in front", () => {
  const saved = {
    version: 1,
    windows: [
      { id: "w-front", frame: { x: 100, y: 100, width: 1200, height: 800 } },
      { id: "w-back", frame: { x: 300, y: 200, width: 1000, height: 700 } },
    ],
  };
  const { made, windows } = harness({ saved });
  windows.launch();
  assert.deepEqual(
    made.map((window) => window.launch.id),
    ["w-back", "w-front"]
  );
  assert.deepEqual(made[1].bounds, saved.windows[0].frame);
  assert.equal(windows.windows()[0], made[1]);
  assert.deepEqual(
    made[1].launch.keep,
    ["w-front", "w-back"],
    "the front one is told what is held"
  );
  assert.equal(typeof made[1].launch.keptBefore, "number", "and since when");
  assert.equal(made[0].launch.keep, undefined);
  assert.equal(made[0].launch.adopt, false);
});

test("a launch with no structure opens one window, which may take up a workspace left", () => {
  const { made, windows } = harness();
  windows.launch();
  assert.equal(made.length, 1);
  assert.equal(made[0].launch.adopt, true);
  assert.equal(made[0].launch.id, undefined);
});

test("a new window takes up no workspace", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  assert.equal(made[0].launch.adopt, false);
});

test("a frame no screen shows any more is left to the system", () => {
  assert.equal(
    reachableFrame({ x: 4000, y: 100, width: 1200, height: 800 }, [workArea]),
    undefined
  );
  assert.deepEqual(reachableFrame({ x: 100, y: 100, width: 1200, height: 800 }, [workArea]), {
    x: 100,
    y: 100,
    width: 1200,
    height: 800,
  });
});

// Design/DESKTOP_WINDOWS.md, D3: a project is every window, and opening one replaces them all.

const projectFolder = (windows) => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-job-")), "Job.brw");
  fs.mkdirSync(folder);
  projects.write(folder, windows);
  return folder;
};
const tab = (name) => ({ version: 1, tab: { name } });

// Upstream: ProjectTests.testOpeningAProjectReplacesEverythingOpen.
test("opening a project replaces every window with the project's, the front one in front", async () => {
  const folder = projectFolder([
    { id: "w-front", frame: { x: 100, y: 100, width: 900, height: 700 }, workspace: tab("front") },
    { id: "w-back", workspace: tab("back") },
  ]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  windows.makeWindow();
  await windows.openProject(made[1], undefined, "Project");
  assert.equal(made[0].isDestroyed(), true);
  assert.equal(made[1].isDestroyed(), true);
  const opened = windows.windows();
  assert.deepEqual(
    opened.map((window) => window.launch.id),
    ["w-front", "w-back"]
  );
  assert.deepEqual(opened[0].launch.project, { path: folder, name: "Job" });
  assert.deepEqual(windows.projectWindow(opened[0]), tab("front"));
  assert.equal(windows.projectWindow(opened[0]), undefined, "handed over once");
  assert.equal(windows.currentProject(), folder);
});

// Design/DESKTOP_TABS.md, T2: a project keeps its windows' tabs as the session does.
test("a project's windows of tabs open as they were, and are written back so", async () => {
  const frame = { x: 100, y: 100, width: 900, height: 700 };
  const folder = projectFolder([
    { id: "t-one", frame, window: 0, workspace: tab("one") },
    { id: "t-two", frame, window: 0, selected: true, workspace: tab("two") },
    { id: "w-back", frame, window: 1, workspace: tab("back") },
    // Damaged: a window that is no number is a window of its own.
    { id: "w-null", frame, window: null, workspace: tab("null") },
  ]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const byId = (id) => windows.windows().find((one) => one.launch.id === id);
  assert.equal(byId("t-one").tabFrame, byId("t-two").tabFrame);
  assert.notEqual(byId("w-back").tabFrame, byId("t-one").tabFrame);
  assert.notEqual(byId("w-null").tabFrame, byId("w-back").tabFrame);
  assert.equal(byId("t-two").isSelectedTab(), true);
  assert.equal(windows.windows()[0].tabFrame, byId("t-one").tabFrame, "the front window in front");
  for (const one of windows.windows()) windows.projectRecorded(one, tab(one.launch.id));
  await windows.closeProject();
  const written = projects.read(folder);
  assert.deepEqual(
    written.map(({ workspace, window, selected }) => ({
      id: workspace.tab.name,
      window,
      selected,
    })),
    [
      { id: "t-one", window: 0, selected: undefined },
      { id: "t-two", window: 0, selected: true },
      { id: "w-back", window: 1, selected: true },
      { id: "w-null", window: 2, selected: true },
    ]
  );
});

test("a session holding nothing is not asked about before a project replaces it", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(
    made[0].calls.some(([name]) => name === "askSaveSession"),
    false
  );
  assert.equal(windows.currentProject(), folder);
});

// Upstream: AppDelegate.sessionHoldsAnything, which counts the Annotations, Agent and CPUID Lookup
// tabs as well as the dumps.
test("a session whose only content is an app tab is asked about before a project replaces it", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.openOwn("agent", undefined, true, first);
  made[0].answers.holdsAnything = false;
  made[0].answers.askSaveSession = "cancel";
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(
    made[0].calls.some(([name]) => name === "askSaveSession"),
    true
  );
  assert.equal(windows.currentProject(), undefined);
});

test("cancelling the question keeps the session as it was", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = true;
  made[0].answers.askSaveSession = "cancel";
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(made[0].isDestroyed(), false);
  assert.equal(windows.currentProject(), undefined);
});

test("Don't Save asks every window about its changes, then discards each session", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  windows.makeWindow();
  for (const window of made) {
    window.answers.holdsAnything = true;
    window.answers.confirmDiscard = true;
  }
  made[1].answers.askSaveSession = "discard";
  const session = [...made];
  await windows.openProject(made[1], undefined, "Project");
  for (const window of session) {
    assert.equal(
      window.calls.some(([name]) => name === "confirmDiscard"),
      true
    );
    assert.equal(
      window.calls.some(([name]) => name === "discard"),
      true
    );
  }
  assert.equal(windows.currentProject(), folder);
});

test("a window that will not lose its changes keeps the session", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = true;
  made[0].answers.askSaveSession = "discard";
  made[0].answers.confirmDiscard = false;
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(windows.currentProject(), undefined);
  assert.equal(
    made[0].calls.some(([name]) => name === "discard"),
    false
  );
});

test("a path the page names is opened only when it is a recent project", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { windows, made } = harness();
  windows.makeWindow();
  assert.deepEqual(await windows.openProject(made[0], folder, "Project"), {});
  assert.equal(windows.currentProject(), undefined);
});

test("a folder that holds no project is said to be unreadable", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-empty-"));
  const { windows, made } = harness({ toOpen: empty });
  windows.makeWindow();
  const answer = await windows.openProject(made[0], undefined, "Project");
  assert.equal(answer.error, "unreadable");
});

// Upstream: ProjectTests.testSaveAsProjectWritesEveryWindow.
test("Save as Project… has every window record into the new project", async () => {
  const job = fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-"));
  const target = path.join(job, "Bench.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-back", true);
  windows.hold(made[1], "w-front", true);
  for (const [index, window] of made.entries()) {
    // The page answers by recording its workspace into the project, as `followProject` does.
    window.answers.projectChanged = true;
    window.webContents.executeJavaScript = ((original) => async (code) => {
      if (code.includes("projectChanged")) {
        windows.projectRecorded(window, tab(`window ${index}`));
        windows.projectKeeps(window, []);
      }
      return original(code);
    })(window.webContents.executeJavaScript);
  }
  const answer = await windows.saveAsProject(made[1], "Project");
  assert.equal(answer.ok, true);
  assert.equal(windows.currentProject(), target);
  for (const window of made) {
    const call = window.calls.find(([name]) => name === "projectChanged");
    assert.deepEqual(call, ["projectChanged", { path: target, name: "Bench" }, true]);
  }
  assert.deepEqual(
    projects.read(target).map((one) => [one.id, one.workspace.tab.name]),
    [
      ["w-front", "window 1"],
      ["w-back", "window 0"],
    ]
  );
  assert.equal(windows.structure().project, target);
});

// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
test("a project's tab opened apart is in the project's file before its page records", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.projectRecorded(one, tab("one"));
  windows.openCarried(one, "w-apart", tab("apart"));
  await windows.closeProject();
  assert.deepEqual(
    projects
      .read(folder)
      .map((entry) => entry.workspace.tab.name)
      .sort(),
    ["apart", "one"]
  );
});

// @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
test("a project's tab closed while it carries keeps its kept files, named or not yet", async () => {
  const folder = projectFolder([
    { id: "w-one", workspace: tab("one") },
    { id: "w-two", workspace: tab("two") },
  ]);
  fs.mkdirSync(path.join(folder, "Kept"), { recursive: true });
  fs.writeFileSync(path.join(folder, "Kept", "carried.bin"), "bytes");
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const byId = (id) => windows.windows().find((window) => window.launch.id === id);
  const [one, two] = [byId("w-one"), byId("w-two")];
  windows.hold(one, "w-one", true);
  windows.hold(two, "w-two", true);
  windows.projectRecorded(one, tab("one"));
  windows.projectKeeps(one, []);
  windows.projectRecorded(two, { ...tab("two"), unopened: [{ name: "gone" }] });
  windows.setCarries(two, true);
  // Closed before its page named the files it keeps.
  two.close();
  await windows.closeProject();
  assert.ok(fs.existsSync(path.join(folder, "Kept", "carried.bin")), "its kept file stays");
  const kept = projects.read(folder).find((entry) => entry.id === "w-two");
  assert.deepEqual(kept?.workspace.unopened, [{ name: "gone" }]);
  assert.equal(kept?.workspace.tab.name, undefined, "what was open went with it");
});

test("Save as Project… leaves the closed tabs a project kept with that project", async () => {
  const folder = projectFolder([
    { id: "w-one", workspace: tab("one") },
    { id: "w-two", workspace: tab("two") },
  ]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toOpen: folder, toSave: target });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const byId = (id) => windows.windows().find((window) => window.launch.id === id);
  const [one, two] = [byId("w-one"), byId("w-two")];
  windows.hold(one, "w-one", true);
  windows.hold(two, "w-two", true);
  windows.projectRecorded(one, tab("one"));
  windows.projectKeeps(one, []);
  windows.projectRecorded(two, { ...tab("two"), unopened: [{ name: "gone" }] });
  windows.projectKeeps(two, []);
  windows.setCarries(two, true);
  two.close();
  one.answers.projectChanged = true;
  one.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("projectChanged")) {
      windows.projectRecorded(one, tab("one"));
      windows.projectKeeps(one, []);
    }
    return original(code);
  })(one.webContents.executeJavaScript);
  assert.equal((await windows.saveAsProject(one, "New")).ok, true);
  assert.deepEqual(
    projects.read(target).map((entry) => entry.id),
    ["w-one"],
    "the new project names no tab whose files it has not"
  );
  assert.ok(
    projects.read(folder).some((entry) => entry.id === "w-two"),
    "the old project keeps it"
  );
});

test("a project's tabs are in its file as they were seeded, recorded or not", async () => {
  const carrying = { ...tab("two"), unopened: [{ name: "gone" }] };
  const folder = projectFolder([
    { id: "w-one", workspace: { ...tab("one"), unopened: [{ name: "one" }] } },
    { id: "w-two", workspace: carrying },
    { id: "w-three", workspace: { ...tab("three"), unopened: [{ name: "three" }] } },
  ]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const byId = (id) => windows.windows().find((window) => window.launch.id === id);
  for (const id of ["w-one", "w-two", "w-three"]) windows.hold(byId(id), id, true);
  windows.projectRecorded(byId("w-one"), tab("one, recorded"));
  // Closed while it carries, before its page ever recorded.
  const two = byId("w-two");
  windows.setCarries(two, true);
  two.close();
  await windows.closeProject();
  const written = projects.read(folder);
  assert.deepEqual(written.map((entry) => entry.id).sort(), ["w-one", "w-three", "w-two"]);
  assert.deepEqual(written.find((entry) => entry.id === "w-two")?.workspace.unopened, [
    { name: "gone" },
  ]);
  assert.equal(written.find((entry) => entry.id === "w-three")?.workspace.tab.name, "three");
});

test("a tab closed in the middle of its restore keeps its record whole", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-restoring", true);
  windows.hold(made[1], "w-other", true);
  windows.setRestoring(made[0], true);
  made[0].close();
  await settle();
  assert.deepEqual(made[1].forgot, [], "not forgotten");
  assert.deepEqual(
    made[1].calls.filter(([name]) => name === "keepCarried"),
    [],
    "nor emptied of what had not come back yet"
  );
  assert.deepEqual(windows.structure().carried, ["w-restoring"], "opened again at the next launch");
});

test("a project's tab closed in the middle of its restore keeps its workspace whole", async () => {
  const folder = projectFolder([
    { id: "w-one", workspace: tab("one") },
    { id: "w-two", workspace: tab("two") },
  ]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const byId = (id) => windows.windows().find((window) => window.launch.id === id);
  windows.hold(byId("w-one"), "w-one", true);
  windows.hold(byId("w-two"), "w-two", true);
  windows.setRestoring(byId("w-two"), true);
  byId("w-two").close();
  await windows.closeProject();
  assert.equal(
    projects.read(folder).find((entry) => entry.id === "w-two")?.workspace.tab.name,
    "two"
  );
});

test("Save as Project… tells the pages when the project is written, and takes them back if not", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  let holds = true;
  const { made, windows } = harness({
    toSave: target,
    projectsWith: { holdsProject: () => holds },
  });
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  made[0].answers.projectChanged = true;
  assert.equal((await windows.saveAsProject(made[0], "New")).ok, true);
  assert.deepEqual(
    made[0].calls.filter(([name]) => name === "projectSaved"),
    [["projectSaved"]]
  );
  // A second one that cannot be written: back, with what the switch let go.
  made[0].calls.length = 0;
  holds = false;
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "Bad.brw");
  const failing = harness({ toSave: other, projectsWith: { holdsProject: () => holds } });
  failing.windows.makeWindow();
  failing.windows.hold(failing.made[0], "w-one", true);
  failing.made[0].answers.projectChanged = true;
  const sent = [];
  failing.made[0].webContents.executeJavaScript = ((original) => async (code) => {
    sent.push(code);
    return original(code).catch(() => undefined);
  })(failing.made[0].webContents.executeJavaScript);
  assert.equal((await failing.windows.saveAsProject(failing.made[0], "Bad")).ok, false);
  assert.match(
    sent.filter((code) => code.includes("projectChanged")).at(-1) ?? "",
    /projectChanged\?\.\(undefined, false, true\)$/,
    "back where it was, as a way back"
  );
  assert.deepEqual(
    failing.made[0].calls.filter(([name]) => name === "projectSaved"),
    []
  );
});

test("the next launch is told of a new project before the session it came from goes", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows, written } = harness({ toSave: target });
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  made[0].answers.projectChanged = true;
  const run = made[0].webContents.executeJavaScript;
  let known;
  made[0].webContents.executeJavaScript = (code) => {
    if (code.includes("projectSaved")) known = written.at(-1);
    return run(code);
  };
  assert.equal((await windows.saveAsProject(made[0], "New")).ok, true);
  assert.equal(known?.project, target);
});

test("Close Project leaves one empty window and no project", async () => {
  const folder = projectFolder([{ workspace: tab("one") }, { workspace: tab("two") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  await windows.closeProject();
  const left = windows.windows();
  assert.equal(left.length, 1);
  assert.equal(left[0].launch.project, undefined);
  assert.equal(left[0].launch.adopt, false);
  assert.equal(windows.currentProject(), undefined);
});

// Upstream: RecentProjectsStore.lastProject — the project open at the last quit opens again.
test("a launch opens the project the structure names", () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const { made, windows } = harness({ saved: { version: 1, project: folder, windows: [] } });
  windows.launch();
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].launch.project, { path: folder, name: "Job" });
  assert.equal(made[0].launch.id, "w-one");
});

test("a launch whose project is gone opens one window", () => {
  const { made, windows } = harness({
    saved: { version: 1, project: "/nowhere/Gone.brw", windows: [] },
  });
  windows.launch();
  assert.equal(made.length, 1);
  assert.equal(made[0].launch.project, undefined);
});

// The app's own windows (D7): the help, the annotations, the agent.

// Upstream: NotesWindowController.instance — one window, made the first time it is asked for.
test("the app's own window of a kind is made once, and asked again it shows what is named", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.openOwn("help", { link: { kind: "topic", id: "overview" } });
  windows.openOwn("help", { link: { kind: "topic", id: "settings" } });
  assert.equal(made.length, 2);
  assert.deepEqual(made[1].launch, {
    own: "help",
    show: { link: { kind: "topic", id: "overview" } },
  });
  assert.deepEqual(made[1].sent, [["own:show", { link: { kind: "topic", id: "settings" } }]]);
  assert.equal(windows.ownKindOf(made[1]), "help");
  assert.equal(windows.ownKindOf(made[0]), undefined);
});

test("a kind the app has no window of is not made", () => {
  const { made, windows } = harness();
  windows.openOwn("settings");
  assert.equal(made.length, 0);
});

test("the app's own windows are not the workspace's", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.hold(made[0], "w1", true);
  windows.openOwn("notes");
  made[1].emit("focus");
  assert.deepEqual(windows.windows(), [made[0]]);
  assert.deepEqual(
    windows.structure().windows.map((one) => one.id),
    ["w1"]
  );
});

test("an own window opens where it stood when it was closed", () => {
  const { made, windows, framesWritten } = harness({
    ownFrames: { notes: { x: 300, y: 200, width: 700, height: 600 } },
  });
  windows.openOwn("notes");
  assert.deepEqual(made[0].bounds, { x: 300, y: 200, width: 700, height: 600 });
  made[0].bounds = { x: 320, y: 220, width: 700, height: 600 };
  made[0].close();
  assert.deepEqual(framesWritten.at(-1), { notes: { x: 320, y: 220, width: 700, height: 600 } });
  windows.openOwn("notes");
  assert.equal(made.length, 2, "made again once closed");
});

test("closing the last window of the workspace quits, taking the app's own windows with it", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  windows.openOwn("help");
  made[0].close();
  await settle();
  assert.equal(app.quitCalled, 1);
  assert.equal(made[1].isDestroyed(), true);
});

// The agent service is the app's, run apart from every window (the owner's decision, 2026-12-09):
// the Agent window is one of each kind, and closing it closes it.
// Upstream: AgentUITests (the Agent window, a tab of its own, closes as a tab).
test("the Agent window is one for the app, and closing it closes it", () => {
  const { made, windows } = harness();
  windows.openOwn("agent");
  windows.openOwn("agent");
  assert.equal(made.length, 1, "asked for again, the one there is comes forward");
  made[0].close();
  assert.equal(made[0].isDestroyed(), true);
  windows.openOwn("agent");
  assert.equal(made.length, 2, "made again once closed");
});

// The Annotations, the Agent and Intel CPUID Lookup are kept with the workspace at their places
// among the tabs, and a launch puts them back there, the Annotations with the cards it had selected.
// Upstream: WorkspaceTests.testAppTabsAreOptionalAndKeptWhenWritten.
// @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAppTabsAreOptionalAndKeptWhenWritten
test("app tabs are kept with the workspace at their places, and a launch puts them back", () => {
  const { made, windows } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  windows.openOwn("notes", undefined, true, first);
  windows.setOwnState(made.at(-1), { cards: ["n-1", "n-2"] });
  const saved = windows.structure();
  assert.deepEqual(
    saved.windows.map(({ id, own, cards, window, selected }) => ({
      id,
      own,
      cards,
      window,
      selected,
    })),
    [
      { id: "t-one", own: undefined, cards: undefined, window: 0, selected: undefined },
      { id: undefined, own: "notes", cards: ["n-1", "n-2"], window: 0, selected: true },
    ]
  );

  const again = harness({ saved: JSON.parse(JSON.stringify(saved)) });
  again.windows.launch();
  const named = (one) => one.launch.own ?? one.launch.id;
  const tab = (name) => again.made.find((one) => named(one) === name);
  assert.deepEqual(tab("t-one").tabFrame.tabs.map(named), ["t-one", "notes"]);
  assert.equal(tab("notes").isSelectedTab(), true);
  assert.deepEqual(tab("notes").launch.show, { cards: ["n-1", "n-2"] });
  // The workspaces still held are the dumps' tabs only.
  assert.deepEqual(tab("t-one").launch.keep, ["t-one"]);
  // Asked for again, the one put back comes forward: no second of a kind.
  again.windows.openOwn("notes", undefined, true, tab("t-one"));
  assert.equal(again.made.filter((one) => one.launch.own === "notes").length, 1);
});

// Upstream: WorkspaceTests.testAWindowWithOnlyAnAppTabIsNotEmpty.
// @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAWindowWithOnlyAnAppTabIsNotEmpty
test("a window that held only app tabs comes back as a window of them, where it stood", () => {
  const frame = { x: 50, y: 60, width: 700, height: 500 };
  const { made, windows } = harness({
    saved: {
      version: 1,
      windows: [
        { own: "cpuid", frame, window: 0, selected: true },
        { own: "agent", frame, window: 0 },
        { id: "t-one", frame: { x: 0, y: 25, width: 1000, height: 700 }, window: 1 },
      ],
    },
  });
  windows.launch();
  const named = (one) => one.launch.own ?? one.launch.id;
  const cpuid = made.find((one) => named(one) === "cpuid");
  assert.equal(
    cpuid.launch.tab,
    true,
    "a tab in a window of its own, not a window of the help's kind"
  );
  assert.deepEqual(cpuid.bounds, frame);
  assert.deepEqual(cpuid.tabFrame.tabs.map(named), ["cpuid", "agent"]);
  assert.equal(cpuid.isSelectedTab(), true);
  assert.notEqual(cpuid.tabFrame, made.find((one) => named(one) === "t-one").tabFrame);
  assert.deepEqual(made.find((one) => named(one) === "t-one").launch.keep, ["t-one"]);
});

test("a kind this build does not know is passed over", () => {
  const { made, windows } = harness({
    saved: {
      version: 1,
      windows: [
        { own: "later", window: 0 },
        { id: "t-one", window: 0 },
      ],
    },
  });
  windows.launch();
  assert.deepEqual(
    made.map((one) => one.launch.id),
    ["t-one"]
  );
});

test("a structure whose dumps do not all restore keeps no app tab either", () => {
  const { windows } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", false);
  windows.openOwn("agent", undefined, true, first);
  assert.deepEqual(windows.structure().windows, []);
});
