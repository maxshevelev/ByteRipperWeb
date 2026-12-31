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
function harness({
  offers = () => true,
  saved,
  toOpen,
  toSave,
  ownFrames,
  projectsWith = {},
  restoreStallMs,
} = {}) {
  const app = Object.assign(new EventEmitter(), { quitCalled: 0, quit: () => app.quitCalled++ });
  const made = [];
  const asked = [];
  const askedByShell = [];
  const written = [];
  const going = [];
  let stayedHeard = 0;
  const displays = [{ workArea }];
  const framesWritten = [];
  // The windows over the app a restore put up, each with what it was told, and the menus' hold.
  const restores = [];
  const menusHeld = [];
  const deps = {
    // A test may put another in its place (`restoreMaker`).
    showRestore: (onFail) => (deps.restoreMaker ? deps.restoreMaker(onFail) : restoreMade()),
    onRestoreHeld: (on) => menusHeld.push(on),
    ...(restoreStallMs === undefined ? {} : { restoreStallMs }),
  };
  function restoreMade() {
    const one = { states: [], closed: false };
    one.update = (state) => one.states.push(state);
    one.close = () => {
      one.closed = true;
    };
    restores.push(one);
    return one;
  }
  Object.assign(deps, {
    offersAnalysisServer: () => offers(),
    // A page's time to answer, short here: what is under test is what is done once it is up.
    queryTimeoutMs: 300,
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
      askedByShell.push(window);
      return window.leaves;
    },
    onGoing: (window, on) => going.push([window, on]),
    onStayed: () => stayedHeard++,
    projects: {
      ...projects,
      ...projectsWith,
      recent: projects.recentStore(() =>
        path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-recent-")), "Recent.json")
      ),
    },
    // A folder, or what answers the next one picked.
    pickProjectToOpen: async () => (typeof toOpen === "function" ? toOpen() : toOpen),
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
    create: (bounds, launch, _shown, beside, behind = false) => {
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
        // The page's own events: its process going, its loading again.
        page: new EventEmitter(),
        webContents: {
          isLoading: () => true,
          on: (name, listener) => window.page.on(name, listener),
          send: (channel, message) => window.sent.push([channel, message]),
          executeJavaScript: async (code) => {
            const [, name, args] = /__byteripperShell\?\.(\w+)\?\.\((.*)\)$/s.exec(code) ?? [];
            const values = args ? JSON.parse(`[${args}]`) : [];
            window.calls.push([name, ...values]);
            // A renderer gone answers nothing; a page that hangs never answers.
            if (window.crashed) throw new Error("the render process is gone");
            if (window.hangs) return new Promise(() => undefined);
            if (name === "isThere") return true;
            if (name === "unsaved") return window.unsaved;
            // Asked in the page, about its panels and files.
            if (name === "confirmClose") {
              asked.push(window);
              await window.thinks;
              return window.leaves;
            }
            // A page not up yet has no shell to answer with, for its first calls.
            if (name === "quit" && window.upAfter > 0) {
              window.upAfter--;
              return undefined;
            }
            if (name === "quit") {
              window.lastSnapshot++;
              const answer = { asks: window.asks };
              window.asksNext?.();
              return answer;
            }
            if (name === "forget") window.forgot.push(values[0]);
            return window.answers[name];
          },
        },
      });
      // As tabs.cjs: after the tab it is made beside, and selected — unless made behind the one
      // selected.
      const at = beside === undefined ? -1 : frame.tabs.indexOf(beside);
      frame.tabs.splice(at < 0 ? frame.tabs.length : at + 1, 0, window);
      if (!behind || frame.selected === undefined) frame.selected = window;
      made.push(window);
      return window;
    },
  });
  const windows = register(deps);
  return {
    app,
    deps,
    going,
    made,
    asked,
    askedByShell,
    written,
    framesWritten,
    windows,
    restores,
    menusHeld,
    stayed: () => stayedHeard,
  };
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

// Upstream: AppDelegate.quitAfterLastSnapshot — agreed, the quit takes one more snapshot.
test("a quit that asked has every window write its snapshot again before they go", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[0].asks = true;
  await windows.quit();
  assert.deepEqual(
    made.map((window) => window.lastSnapshot),
    [2, 2],
    "an edit made in the other window while one was asked is written too"
  );
  assert.equal(windows.windows().length, 0);
});

// A window that cannot say what it holds is not one with nothing to lose: it is asked, by the
// shell's own question, which it cannot hold up.
test("a quit asks over a window whose page cannot answer, and leaving it is the person's", async () => {
  const { app, made, asked, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[0].crashed = true;
  made[0].leaves = false;
  await windows.quit();
  assert.deepEqual(asked, [made[0]], "the window that could not say is asked; the other is not");
  assert.equal(windows.windows().length, 2, "staying keeps every window");
  made[0].leaves = true;
  await windows.quit();
  assert.equal(windows.windows().length, 0, "and leaving quits");
  assert.equal(app.quitCalled, 1);
});

test("a page not up yet is given its time, and asks nothing once it answers", async () => {
  const { app, made, asked, windows } = harness();
  windows.makeWindow();
  made[0].upAfter = 1;
  await windows.quit();
  assert.deepEqual(asked, [], "its answer came within the time, and it holds nothing");
  assert.equal(app.quitCalled, 1);
});

test("a window that comes to hold something while another is asked is asked too, once", async () => {
  const { app, made, asked, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[1].asks = true;
  // made[0] answers no first, and yes from the next call on: an edit made under the question.
  made[0].asksNext = () => {
    made[0].asksNext = undefined;
    made[0].asks = true;
  };
  made[0].leaves = false;
  await windows.quit();
  assert.deepEqual(asked, [made[1], made[0]]);
  assert.equal(windows.windows().length, 2, "its stay keeps every window");
  assert.equal(app.quitCalled, 0);
});

test("a quit asks over a window whose page hangs, once its time is up", {
  timeout: 15000,
}, async () => {
  const { app, made, asked, windows } = harness();
  windows.makeWindow();
  made[0].hangs = true;
  await windows.quit();
  assert.deepEqual(asked, [made[0]]);
  assert.equal(
    made[0].calls.some(([name]) => name === "confirmClose"),
    false,
    "a page known to hang is not waited for again"
  );
  assert.equal(app.quitCalled, 1);
});

// Upstream: AppDelegate.askToClose, PanelDockTab.confirmClose.
test("a quit has each window's own page ask, panel by panel, keeping what the workspace holds", async () => {
  const { app, made, asked, askedByShell, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  await windows.quit();
  assert.deepEqual(asked, [made[0]]);
  assert.deepEqual(askedByShell, [], "the shell has no question of its own to ask");
  assert.deepEqual(
    made[0].calls.filter(([name]) => name === "confirmClose"),
    [["confirmClose", true]]
  );
  assert.equal(app.quitCalled, 1);
});

test("the person may think as long as they like while the page is there", async () => {
  const { app, made, askedByShell, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  let answer;
  made[0].thinks = new Promise((resolve) => {
    answer = resolve;
  });
  const quitting = windows.quit();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(askedByShell, [], "past the time a page has to answer, several times over");
  answer();
  await quitting;
  assert.equal(app.quitCalled, 1);
});

test("a page that hangs or goes under its question ends in the shell's own", async () => {
  for (const fails of ["hangs", "goes", "is loaded again"]) {
    const { app, made, askedByShell, windows } = harness();
    windows.makeWindow();
    made[0].asks = true;
    made[0].thinks = new Promise(() => undefined);
    made[0].leaves = false;
    const quitting = windows.quit();
    await settle();
    if (fails === "hangs") made[0].hangs = true;
    else if (fails === "is loaded again") made[0].page.emit("did-finish-load");
    else made[0].page.emit("render-process-gone");
    await quitting;
    assert.deepEqual(askedByShell, [made[0]], fails);
    assert.equal(
      made[0].calls.some(([name]) => name === "stopConfirming"),
      fails !== "goes",
      "a page that comes round finds nobody waiting; one that has gone is not called"
    );
    assert.equal(app.quitCalled, 0, "and staying is the person's to choose");
  }
});

test("a page asked while it loads is waited for, its load no end to the question", async () => {
  const { app, made, askedByShell, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  let loading = true;
  made[0].webContents.isLoadingMainFrame = () => loading;
  let answer;
  made[0].thinks = new Promise((resolve) => {
    answer = resolve;
  });
  const quitting = windows.quit();
  await settle();
  loading = false;
  made[0].page.emit("did-finish-load");
  await settle();
  assert.deepEqual(askedByShell, []);
  answer();
  await quitting;
  assert.equal(app.quitCalled, 1);
});

test("a page asked while it loads, and loaded again after, ends in the shell's own question", async () => {
  const { made, askedByShell, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  made[0].webContents.isLoadingMainFrame = () => true;
  made[0].thinks = new Promise(() => undefined);
  const quitting = windows.quit();
  await settle();
  made[0].page.emit("did-finish-load");
  await settle();
  made[0].page.emit("did-finish-load");
  await quitting;
  assert.deepEqual(askedByShell, [made[0]]);
});

test("a window that closes under its question has nothing left to ask", async () => {
  const { app, made, askedByShell, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[0].asks = true;
  made[0].thinks = new Promise(() => undefined);
  const quitting = windows.quit();
  await settle();
  made[0].destroy();
  await quitting;
  assert.deepEqual(askedByShell, []);
  assert.equal(app.quitCalled, 1);
});

test("a window opened while another is asked is asked before it goes", async () => {
  const { app, made, asked, windows } = harness();
  windows.makeWindow();
  made[0].asks = true;
  let answer;
  made[0].thinks = new Promise((resolve) => {
    answer = resolve;
  });
  const quitting = windows.quit();
  await settle();
  windows.makeWindow();
  made[1].asks = true;
  made[1].leaves = false;
  answer();
  await quitting;
  assert.deepEqual(asked, [made[0], made[1]]);
  assert.equal(app.quitCalled, 0);
});

// Upstream: PanelDockTab.mayClose — a tab closed on its own.
test("a tab's own close asks in its page about everything it holds", async () => {
  const { made, asked, askedByShell, windows, stayed } = harness();
  windows.makeWindow();
  windows.makeWindow();
  assert.equal(await windows.mayClose(made[0]), undefined, "nothing to ask: the ordinary close");
  made[0].unsaved = 2;
  made[0].leaves = false;
  assert.equal(await windows.mayClose(made[0]), false);
  assert.equal(stayed(), 1);
  assert.equal(made[0].isSelectedTab(), true, "brought to the front to ask");
  made[0].leaves = true;
  assert.equal(await windows.mayClose(made[0]), true);
  assert.deepEqual(asked, [made[0], made[0]]);
  assert.deepEqual(askedByShell, []);
  assert.deepEqual(
    made[0].calls.filter(([name]) => name === "confirmClose"),
    [
      ["confirmClose", false],
      ["confirmClose", false],
    ]
  );
});

test("a tab that closes records nothing more; one its beforeunload kept records again", async () => {
  const { made, windows } = harness();
  for (let i = 0; i < 4; i++) windows.makeWindow();
  const told = (window) => window.calls.filter(([name]) => name === "leaves");
  await windows.mayClose(made[0]);
  assert.deepEqual(made[0].calls.at(-1), ["leaves", true], "with nothing to ask about, too");
  made[1].unsaved = 1;
  await windows.mayClose(made[1]);
  assert.deepEqual(made[1].calls.at(-1), ["leaves", true], "once it has agreed");
  made[2].unsaved = 1;
  made[2].leaves = false;
  await windows.mayClose(made[2]);
  assert.deepEqual(told(made[2]), [], "a tab that stays is told nothing");
  made[3].hangs = true;
  await windows.mayClose(made[3]);
  assert.deepEqual(told(made[3]), [], "one that hangs is not waited for a second time");
  windows.stays(made[0]);
  assert.deepEqual(made[0].calls.at(-1), ["leaves", false]);
});

test("a quit lets each page hear that it goes, and one that never does not hold it", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  const left = [];
  made[0].leave = async () => {
    left.push(app.quitCalled);
    made[0].destroy();
  };
  made[1].leave = () => new Promise(() => undefined);
  await windows.quit();
  assert.deepEqual(left, [0], "before the app goes");
  assert.equal(made[1].isDestroyed(), true);
  assert.equal(app.quitCalled, 1);
});

/** A project opened over one window, whose page is still going when `during` is done. */
async function duringSwitch(during, { fails = false } = {}) {
  const frame = { x: 10, y: 35, width: 900, height: 700 };
  const folder = projectFolder(
    (fails ? ["one", "two"] : ["one"]).map((name) => ({ workspace: tab(name), frame }))
  );
  const held = harness({ toOpen: folder });
  const { made, windows } = held;
  windows.makeWindow();
  const [old] = made;
  let release;
  old.leave = () => new Promise((resolve) => (release = resolve));
  const opening = windows.openProject(old, undefined, "Project");
  await settle();
  assert.equal(typeof release, "function", "its page is going");
  if (fails) {
    // One of the project's two windows is made before the other cannot be.
    const { getAllDisplays } = held.deps.screen;
    held.deps.screen.getAllDisplays = () => {
      if (made.length === 1) return getAllDisplays();
      held.deps.screen.getAllDisplays = getAllDisplays;
      throw new Error("no displays");
    };
  }
  await during(held, old);
  release();
  if (fails) await assert.rejects(opening);
  else await opening;
  await settle();
  return { ...held, folder, old };
}

// The switch waits for its pages to go, about 30 ms: what the system or a page asks for meanwhile
// is for the project's windows, not for one that is going, nor among them unknown to the project.
test("a file from the Finder during a project's switch reaches the project's window", async () => {
  const { made, windows, old } = await duringSwitch(({ windows }) => {
    windows.handFiles(["/bench/late.bin"]);
  });
  assert.equal(made.length, 2);
  assert.deepEqual(windows.takeHanded(old), []);
  assert.deepEqual(windows.takeHanded(made[1]), [{ paths: ["/bench/late.bin"], atHand: false }]);
});

test("a file its window had not taken yet goes to the project's window with the switch", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].webContents.isLoading = () => false;
  windows.handFiles(["/bench/early.bin"]);
  // Its page asks for them only once it is told to go: they are not opened there to be closed.
  made[0].leave = async () => assert.deepEqual(windows.takeHanded(made[0]), []);
  await windows.openProject(made[0], undefined, "Project");
  assert.deepEqual(windows.takeHanded(made[1]), [{ paths: ["/bench/early.bin"], atHand: false }]);
});

test("a tab opened during a switch waits for the project's window, and is in the project's file", async () => {
  const { made, windows, folder } = await duringSwitch(({ made, windows }, old) => {
    assert.equal(windows.makeTab(old), undefined);
    assert.equal(made.length, 1, "none made among the windows that go");
  });
  assert.equal(made.length, 3);
  assert.equal(made[2].tabFrame, made[1].tabFrame, "beside the project's");
  windows.hold(made[1], "w-one", true);
  windows.hold(made[2], "w-late", true);
  assert.equal(windows.projectRecorded(made[2], tab("late"), folder), undefined);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(
    projects
      .read(folder)
      .map((one) => one.id)
      .sort(),
    ["w-late", "w-one"]
  );
});

test("the other ways in wait for a switch too, each once and in its order", async () => {
  const { made, windows } = await duringSwitch(({ made, windows }, old) => {
    windows.openOwn("analysisServer", undefined, true, old);
    windows.openHanded({ kind: "paths", from: "w", paths: ["/bench/a.bin"] }, old);
    // A pane of a window that is going went with it: no tab waits for it.
    windows.openHanded({ kind: "pane", from: "w", slot: "a", copy: false }, old);
    windows.makeWindow();
    windows.reopen();
    windows.bringForward();
    assert.equal(made.length, 1);
  });
  assert.deepEqual(
    made.slice(2).map((one) => one.launch.own ?? one.launch.handover?.kind ?? "empty"),
    ["analysisServer", "paths", "empty"]
  );
  assert.equal(made[3].tabFrame, made[1].tabFrame);
  assert.equal(windows.windows().length, 3);
});

test("a switch that failed leaves one empty window, and the project as its file holds it", async () => {
  const { app, made, windows, folder } = await duringSwitch(() => undefined, { fails: true });
  assert.deepEqual(windows.windows(), [made.at(-1)]);
  assert.equal(made.at(-1).launch.project, undefined);
  assert.equal(windows.currentProject(), undefined);
  assert.equal(made.length, 3);
  assert.equal(projects.read(folder).length, 2);
  assert.equal(app.quitCalled, 0);
});

test("the agent's calls go to no page that is going, and to one that stays after all", async () => {
  const { going, made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  assert.equal(await windows.mayClose(made[0]), undefined);
  assert.deepEqual(going, [[made[0], true]]);
  windows.stays(made[0]);
  assert.deepEqual(going.splice(0), [
    [made[0], true],
    [made[0], false],
  ]);
  made[0].unsaved = 1;
  made[0].leaves = false;
  assert.equal(await windows.mayClose(made[0]), false);
  assert.deepEqual(going, [], "it said no, and was never going");
  made[1].hangs = true;
  await windows.quit();
  assert.deepEqual(new Set(going.map(([window]) => window)), new Set(made));
});

test("what waited for a switch that failed waits no longer", async () => {
  const { windows } = await duringSwitch(({ windows }) => void windows.makeTab(), { fails: true });
  assert.equal(windows.windows().length, 1);
  windows.makeWindow();
  assert.equal(windows.windows().length, 2, "nor does what comes after it");
});

test("the system's quit during a switch waits for the project's windows", async () => {
  const prevented = [];
  const { app } = await duringSwitch(({ app }, old) => {
    old.destroy();
    app.emit("before-quit", { preventDefault: () => prevented.push(true) });
  });
  await settle();
  assert.equal(prevented.length, 1);
  assert.equal(app.quitCalled, 1);
});

test("a window asked for while the app is leaving is not made, and none is left standing", async () => {
  const { app, made, windows } = harness({ toOpen: projectFolder([{ workspace: tab("one") }]) });
  windows.makeWindow();
  let release;
  made[0].leave = () => new Promise((resolve) => (release = resolve));
  const quitting = windows.quit();
  await settle();
  assert.equal(typeof release, "function");
  windows.makeWindow();
  windows.makeTab(made[0]);
  windows.handFiles(["/bench/late.bin"]);
  windows.bringForward();
  windows.reopen();
  windows.openOwn("help");
  assert.deepEqual(await windows.openProject(made[0], undefined, "Project"), {});
  assert.equal(made.length, 1);
  assert.equal(windows.currentProject(), undefined);
  // One that comes up all the same, whatever made it, goes with the rest.
  windows.launch();
  assert.equal(windows.windows().length, 2);
  release();
  await quitting;
  assert.equal(windows.windows().length, 0);
  assert.equal(app.quitCalled, 1);
});

test("a tab whose page hangs or has gone closes by the shell's own question", async () => {
  const { made, askedByShell, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  made[0].hangs = true;
  made[1].page.emit("render-process-gone");
  made[1].leaves = false;
  assert.equal(await windows.mayClose(made[0]), true);
  assert.equal(await windows.mayClose(made[1]), false);
  assert.deepEqual(askedByShell, [made[0], made[1]]);
});

test("a tab still loading closes in the ordinary way, asking nothing", async () => {
  const { made, asked, windows } = harness();
  windows.makeWindow();
  made[0].webContents.isLoadingMainFrame = () => true;
  made[0].hangs = true;
  assert.equal(await windows.mayClose(made[0]), undefined);
  assert.deepEqual(asked, []);
});

// Upstream: AnalysisServerDockTests.testQuittingAsksThisTabAndIsAnsweredWhenCancelled.
test("a quit asks the Analysis Server's tab too, last, and its Cancel keeps everything", async () => {
  const { app, made, asked, windows, stayed } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  windows.openOwn("analysisServer", {}, true, made[0]);
  windows.makeWindow();
  made[0].asks = true;
  made[1].asks = true;
  made[1].leaves = false;
  await windows.quit();
  assert.deepEqual(asked, [made[0], made[1]]);
  assert.equal(made[1].isSelectedTab(), true, "in front to ask");
  assert.equal(app.quitCalled, 0);
  assert.equal(stayed(), 1);
  assert.equal(windows.windows().length, 2);
  made[1].leaves = true;
  await windows.quit();
  assert.equal(app.quitCalled, 1);
  assert.equal(made[1].isDestroyed(), true);
});

// With the Analysis Server's tab open the last dump's close is no quit: the dump goes, its panels
// are not asked about, and the app runs on with the tab — whose own close, the last of all, is the
// quit that asks about them.
// @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.quitsInsteadOfClosing
// @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.windowShouldClose
test("the last dump's close leaves the Analysis Server's tab, whose own close is the quit", async () => {
  const { app, made, asked, written, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const server = windows.openOwn("analysisServer", {}, true, made[0]);
  server.asks = true;
  server.leaves = false;
  made[0].close();
  await settle();
  assert.equal(made[0].isDestroyed(), true, "the dump went");
  assert.deepEqual(asked, [], "the server's panels are not its to ask about");
  assert.equal(app.quitCalled, 0);
  assert.equal(made[0].lastSnapshot, 0, "no quit's snapshot");
  let prevented = false;
  const event = { preventDefault: () => (prevented = true) };
  server.emit("close", event);
  assert.equal(prevented, true, "the last of all quits instead of closing");
  await event.quit;
  assert.deepEqual(asked, [server], "the quit asks about its panels");
  assert.equal(app.quitCalled, 0, "and its Cancel keeps it");
  assert.equal(server.isDestroyed(), false);
  server.leaves = true;
  server.close();
  await settle();
  await settle();
  assert.equal(app.quitCalled, 1);
  assert.deepEqual(
    written.at(-1).windows.map((one) => one.own),
    ["analysisServer"],
    "kept for the next launch"
  );
});

// Upstream: AnalysisServerDockTests.testAnEditedPanelIsAskedAboutBeforeTheTabCloses, and
// testACleanPanelIsNotAskedAbout.
test("the Analysis Server's tab closed on its own asks about its panels", async () => {
  const { made, asked, askedByShell, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const tab = windows.openOwn("analysisServer", {}, true, made[0]);
  assert.equal(await windows.mayClose(tab), undefined, "nothing to lose, nothing asked");
  tab.unsaved = 1;
  tab.leaves = false;
  assert.equal(await windows.mayClose(tab), false);
  assert.deepEqual(asked, [tab]);
  assert.deepEqual(askedByShell, []);
  tab.page.emit("render-process-gone");
  assert.equal(await windows.mayClose(tab), false);
  assert.deepEqual(askedByShell, [tab], "its page gone, the shell asks");
});

test("an Analysis Server's tab gone under its question does not hold the quit", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const tab = windows.openOwn("analysisServer", {}, true, made[0]);
  tab.asks = true;
  tab.thinks = new Promise(() => undefined);
  const quitting = windows.quit();
  await settle();
  tab.destroy();
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(app.quitCalled, 1, "at once, not once its page has missed its calls");
  await quitting;
  assert.equal(app.quitCalled, 1);
});

test("Don't Save asks the Analysis Server's tab as well, each in front to ask", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const server = windows.openOwn("analysisServer", {}, true, made[0]);
  windows.makeTab(made[0]);
  const [first, , second] = made;
  first.answers = { holdsAnything: true, askSaveSession: "discard", confirmDiscard: true };
  second.answers = { confirmDiscard: true };
  server.answers.confirmDiscard = false;
  server.unsaved = 1;
  await windows.openProject(first, undefined, "Project");
  assert.equal(server.isSelectedTab(), true);
  assert.equal(windows.currentProject(), undefined, "its Cancel keeps the session");
  server.answers.confirmDiscard = true;
  await windows.openProject(first, undefined, "Project");
  assert.equal(windows.currentProject(), folder);
});

test("a page of the app's own kinds has nothing the shell asks about", async () => {
  const { made, asked, windows } = harness();
  windows.makeWindow();
  windows.openOwn("agent", undefined, true, made[0]);
  made[1].unsaved = 1;
  assert.equal(await windows.mayClose(made[1]), undefined);
  assert.deepEqual(asked, []);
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
test("a tab of the server's code alone is not among the windows written", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeTab(made[0]);
  const ids = () => windows.structure().windows.map((one) => one.id);
  windows.hold(made[0], "w-one", true);
  windows.hold(made[1], "w-code", true, true);
  assert.deepEqual(ids(), ["w-one"]);
  windows.hold(made[1], "w-code", true, false);
  assert.deepEqual(ids(), ["w-one", "w-code"]);
});

test("a tab of the server's code alone is not in the project's file, and is again once it holds a file", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  await windows.openProject(made[0], undefined, "Project");
  windows.makeTab(made[1]);
  windows.hold(made[1], "w-one", true);
  windows.hold(made[2], "w-code", true);
  windows.projectRecorded(made[2], tab("code"), folder);
  const inProject = async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return projects.read(folder).map((one) => one.id);
  };
  assert.deepEqual(await inProject(), ["w-one", "w-code"]);
  windows.hold(made[2], "w-code", true, true);
  assert.deepEqual(await inProject(), ["w-one"]);
  windows.hold(made[2], "w-code", true, false);
  assert.deepEqual(await inProject(), ["w-one"], "not before it records what it holds now");
  windows.projectRecorded(made[2], tab("file"), folder);
  assert.deepEqual(await inProject(), ["w-one", "w-code"]);
});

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

test("Don't Save asks a tab opened while another asked, and one that holds more by then", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  windows.makeWindow();
  const [behind, front] = made;
  front.answers = { holdsAnything: true, askSaveSession: "discard", confirmDiscard: true };
  let release;
  behind.answers = { confirmDiscard: new Promise((resolve) => (release = resolve)) };
  // A file agreed to be lost is held still, and is not asked about for ever.
  front.unsaved = 1;
  const opening = windows.openProject(front, undefined, "Project");
  await settle();
  const count = (window, call) => window.calls.filter(([name]) => name === call).length;
  assert.equal(count(front, "confirmDiscard"), 1);
  assert.equal(count(behind, "confirmDiscard"), 1);
  windows.makeWindow();
  const late = made[2];
  late.unsaved = 1;
  late.answers = { confirmDiscard: true };
  front.unsaved = 2;
  release(true);
  await opening;
  assert.equal(count(late, "confirmDiscard"), 1);
  assert.equal(count(late, "discard"), 1);
  assert.equal(count(front, "confirmDiscard"), 2);
  assert.equal(count(behind, "confirmDiscard"), 1);
  assert.equal(windows.currentProject(), folder);
});

test("a quit whose question fails stays, and the next one asks again", async () => {
  const { app, made, windows, stayed } = harness();
  windows.makeWindow();
  made[0].asks = true;
  const { show } = made[0];
  made[0].show = () => {
    throw new Error("no window to show");
  };
  await assert.rejects(windows.quit());
  assert.equal(stayed(), 1);
  assert.equal(app.quitCalled, 0);
  made[0].show = show;
  await windows.quit();
  assert.equal(app.quitCalled, 1);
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
  // Its restore is over, and it carries what did not open.
  windows.setRestoring(two, false, false);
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
  windows.setRestoring(one, false, false);
  windows.setRestoring(two, false, false);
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
  windows.setRestoring(two, false, false);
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

test("a tab made for a record is restoring before its page has said anything", async () => {
  const { made, windows } = harness({
    saved: { windows: [{ id: "w-back" }, { id: "w-front" }] },
  });
  windows.launch();
  const byId = (id) => made.find((window) => window.launch.id === id);
  windows.hold(byId("w-front"), "w-front", true);
  // Its page has not held it yet, nor said how its restore stands.
  byId("w-back").close();
  await settle();
  assert.deepEqual(byId("w-front").forgot, [], "not forgotten");
  assert.deepEqual(windows.structure().carried, ["w-back"], "opened again at the next launch");
});

test("a tab held but not yet said restoring is kept whole as well", async () => {
  const { made, windows } = harness({
    saved: { windows: [{ id: "w-back" }, { id: "w-front" }] },
  });
  windows.launch();
  const byId = (id) => made.find((window) => window.launch.id === id);
  windows.hold(byId("w-back"), "w-back", true);
  windows.hold(byId("w-front"), "w-front", true);
  byId("w-back").close();
  await settle();
  assert.deepEqual(byId("w-front").forgot, []);
  assert.deepEqual(windows.structure().carried, ["w-back"]);
});

test("a tab whose page said its restore is over is forgotten when it closes", async () => {
  const { made, windows } = harness({
    saved: { windows: [{ id: "w-back" }, { id: "w-front" }] },
  });
  windows.launch();
  const byId = (id) => made.find((window) => window.launch.id === id);
  windows.hold(byId("w-back"), "w-back", true);
  windows.hold(byId("w-front"), "w-front", true);
  windows.setRestoring(byId("w-back"), false, false);
  byId("w-back").close();
  await settle();
  assert.deepEqual(byId("w-front").forgot, ["w-back"]);
  assert.equal(windows.structure().carried, undefined);
});

test("a new empty tab is not one that is kept", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeTab(made[0]);
  windows.hold(made[0], "w-first", true);
  windows.hold(made[1], "w-new", true);
  made[1].close();
  await settle();
  assert.deepEqual(made[0].forgot, ["w-new"]);
  assert.equal(windows.structure().carried, undefined);
});

test("a project's tab closed before its page has said anything keeps its workspace", async () => {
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
  byId("w-two").close();
  await windows.closeProject();
  assert.equal(
    projects.read(folder).find((entry) => entry.id === "w-two")?.workspace.tab.name,
    "two"
  );
});

test("Save as Project… waits for a restore still running, not for a tab waiting for its click", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-restoring", true);
  windows.hold(made[1], "w-waiting", true);
  windows.setRestoring(made[0], true, false);
  windows.setRestoring(made[1], true, true);
  for (const window of made) window.answers.projectChanged = true;
  const saving = windows.saveAsProject(made[1], "New");
  await settle();
  const told = () =>
    made.filter((window) => window.calls.some(([name]) => name === "projectChanged"));
  assert.deepEqual(told(), [], "nothing switched while a restore runs");
  windows.setRestoring(made[0], false, false);
  assert.equal((await saving).ok, true);
  assert.equal(told().length, 2);
});

test("Save as Project… refuses while a restore hangs, and switches nothing", async (t) => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.hold(made[0], "w-hanging", true);
  windows.setRestoring(made[0], true, false);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saving = windows.saveAsProject(made[0], "New");
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  t.mock.timers.tick(10000);
  const answer = await saving;
  assert.deepEqual([answer.ok, answer.error], [false, "unwritable"]);
  assert.equal(
    made[0].calls.some(([name]) => name === "projectChanged"),
    false
  );
  assert.equal(fs.existsSync(target), false);
});

test("Save as Project… keeps the project being left reachable while the pages move into the new one", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toOpen: folder, toSave: target });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.hold(one, "w-one", true);
  windows.setRestoring(one, false, false);
  one.answers.projectChanged = true;
  let leftWhileMoving;
  one.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("projectChanged")) {
      leftWhileMoving = windows.projectBeingLeft();
      windows.projectRecorded(one, tab("one"));
      windows.projectKeeps(one, []);
    }
    return original(code);
  })(one.webContents.executeJavaScript);
  assert.equal((await windows.saveAsProject(one, "New")).ok, true);
  assert.equal(leftWhileMoving, folder);
  assert.equal(windows.projectBeingLeft(), undefined, "and not after");
});

/** `window`'s page answers `projectChanged` by recording `name` into the project, as `followProject` does. */
const recordsInto = (windows, window, name, answer = true) => {
  window.answers.projectChanged = answer;
  window.sentCode = [];
  window.webContents.executeJavaScript = ((original) => async (code) => {
    window.sentCode.push(code);
    if (code.includes("projectChanged") && !code.includes(", false, true)")) {
      windows.projectRecorded(window, tab(name));
      windows.projectKeeps(window, []);
    }
    return original(code);
  })(window.webContents.executeJavaScript);
};

test("a quit asked while Save as Project waits for a restore waits for the save", async () => {
  const target = projectFolder([{ id: "w-earlier", workspace: tab("earlier") }]);
  const { made, windows, app } = harness({ toSave: target });
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  windows.setRestoring(made[0], true, false);
  recordsInto(windows, made[0], "one");
  const saving = windows.saveAsProject(made[0], "New");
  await settle();
  const quitting = windows.quit();
  await settle();
  assert.equal(app.quitCalled, 0, "the quit waits");
  windows.setRestoring(made[0], false, false);
  assert.equal((await saving).ok, true);
  await quitting;
  assert.deepEqual(
    projects.read(target).map((entry) => [entry.id, entry.workspace.tab.name]),
    [["w-one", "one"]],
    "the project holds the window, not nothing"
  );
});

test("one project command at a time: a second save or an open waits for nothing and does nothing", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const other = projectFolder([{ id: "w-other", workspace: tab("other") }]);
  const { made, windows } = harness({ toSave: target, toOpen: other });
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  windows.setRestoring(made[0], true, false);
  recordsInto(windows, made[0], "one");
  const saving = windows.saveAsProject(made[0], "New");
  await settle();
  assert.deepEqual(await windows.saveAsProject(made[0], "Again"), { ok: false });
  assert.deepEqual(await windows.openProject(made[0], undefined, "Project"), {});
  assert.equal(windows.currentProject(), undefined, "nothing opened meanwhile");
  windows.setRestoring(made[0], false, false);
  assert.equal((await saving).ok, true);
  assert.equal(windows.currentProject(), target);
});

test("Save as Project… does not hold when a page could not record itself, and goes back", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  windows.hold(made[1], "w-two", true);
  recordsInto(windows, made[0], "one");
  recordsInto(windows, made[1], "two", false);
  const answer = await windows.saveAsProject(made[1], "New");
  assert.equal(answer.ok, false);
  assert.equal(answer.error, "unwritable");
  assert.equal(windows.currentProject(), undefined);
  for (const window of made) {
    assert.match(
      window.sentCode.filter((code) => code.includes("projectChanged")).at(-1) ?? "",
      /projectChanged\?\.\(undefined, false, true\)$/,
      "back where it was"
    );
    assert.deepEqual(
      window.calls.filter(([name]) => name === "projectSaved"),
      []
    );
  }
});

test("Save as Project… holds when a window closed while the pages recorded", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  windows.hold(made[1], "w-two", true);
  recordsInto(windows, made[0], "one");
  made[1].webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("projectChanged")) {
      made[1].destroy();
      return undefined;
    }
    return original(code);
  })(made[1].webContents.executeJavaScript);
  assert.equal((await windows.saveAsProject(made[0], "New")).ok, true);
  assert.deepEqual(
    projects.read(target).map((entry) => entry.id),
    ["w-one"]
  );
});

test("a hung restore's tab closed ends Save as Project's wait at once", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-hung", true);
  windows.hold(made[1], "w-two", true);
  windows.setRestoring(made[0], true, false);
  recordsInto(windows, made[1], "two");
  const started = Date.now();
  const saving = windows.saveAsProject(made[1], "New");
  await settle();
  made[0].close();
  assert.equal((await saving).ok, true);
  assert.ok(Date.now() - started < 2000, "not after the bound");
});

test("a tab whose page's process went has Save as Project refused at once", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-gone", true);
  windows.hold(made[1], "w-two", true);
  windows.setRestoring(made[0], true, false);
  recordsInto(windows, made[1], "two");
  const started = Date.now();
  const saving = windows.saveAsProject(made[1], "New");
  await settle();
  made[0].page.emit("render-process-gone");
  const answer = await saving;
  assert.equal(answer.ok, false);
  assert.equal(answer.error, "unwritable");
  assert.ok(Date.now() - started < 2000, "not after the bound");
  assert.equal(windows.currentProject(), undefined, "nothing switched");
});

test("a page that goes while it records into the new project does not hold the save for good", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toOpen: folder, toSave: target });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.hold(one, "w-one", true);
  windows.setRestoring(one, false, false);
  one.webContents.executeJavaScript = ((original) => async (code) => {
    // The forward switch never answers: the page's process goes in the middle of it.
    if (code.includes("projectChanged") && !code.includes(", false, true)")) {
      setImmediate(() => one.page.emit("render-process-gone"));
      return new Promise(() => {});
    }
    return original(code);
  })(one.webContents.executeJavaScript);
  const started = Date.now();
  const answer = await windows.saveAsProject(one, "New");
  assert.ok(Date.now() - started < 2000, "not after the bound");
  assert.equal(answer.ok, false);
  assert.equal(windows.projectBeingLeft(), undefined, "the project left is not readable any more");
  assert.equal(windows.currentProject(), folder);
});

test("Save as Project… that fails leaves the project being left as it was recorded", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "Bad.brw");
  const { made, windows } = harness({
    toOpen: folder,
    toSave: target,
    projectsWith: { holdsProject: (one) => one !== target && projects.holdsProject(one) },
  });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.hold(one, "w-one", true);
  windows.setRestoring(one, false, false);
  windows.projectRecorded(one, tab("one, recorded"));
  windows.projectKeeps(one, []);
  one.frame = one.tabFrame;
  const notes = windows.openOwn("notes", undefined, true, one);
  const told = () => notes.sent.filter(([channel]) => channel === "project:changed").length;
  const before = told();
  assert.equal((await windows.saveAsProject(one, "Bad")).ok, false);
  assert.equal(windows.currentProject(), folder);
  assert.equal(told(), before + 1, "an app tab reads again which project is open");
  await windows.closeProject();
  assert.deepEqual(
    projects.read(folder).map((entry) => [entry.id ?? entry.own, entry.workspace?.tab.name]),
    [
      ["w-one", "one, recorded"],
      ["notes", undefined],
    ]
  );
});

for (const [how, saveAs] of [
  ["the folder itself", (folder) => folder],
  [
    "a link to it",
    (folder) => {
      const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-link-")), "Job.brw");
      fs.symlinkSync(folder, link);
      return link;
    },
  ],
]) {
  test(`Save as Project… over the project open, chosen as ${how}, writes it where it stands, Kept files and all`, async () => {
    const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
    fs.mkdirSync(path.join(folder, "Kept"));
    fs.writeFileSync(path.join(folder, "Kept", "doc-1.log"), "kept");
    const { made, windows } = harness({ toOpen: folder, toSave: saveAs(folder) });
    windows.makeWindow();
    made[0].answers.holdsAnything = false;
    await windows.openProject(made[0], undefined, "Project");
    const [one] = windows.windows();
    windows.hold(one, "w-one", true);
    windows.setRestoring(one, true, true);
    windows.projectRecorded(one, tab("one, latest"));
    windows.projectKeeps(one, ["doc-1.log"]);
    assert.deepEqual(await windows.saveAsProject(one, "Job"), { ok: true });
    assert.equal(windows.currentProject(), folder);
    assert.equal(fs.readFileSync(path.join(folder, "Kept", "doc-1.log"), "utf8"), "kept");
    assert.deepEqual(
      projects.read(folder).map((entry) => [entry.id, entry.workspace.tab.name]),
      [["w-one", "one, latest"]]
    );
    assert.equal(
      one.calls.some(([name]) => name === "projectChanged"),
      false,
      "nothing switched"
    );
  });
}

/** A page whose answer to the shell's question `name` comes only when the test gives it. */
const answersLater = (window, name) => {
  let give;
  const answer = new Promise((resolve) => {
    give = resolve;
  });
  window.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes(`.${name}?.(`)) {
      window.calls.push([name]);
      return answer;
    }
    return original(code);
  })(window.webContents.executeJavaScript);
  return (value) => give(value);
};

test("a quit asked while Open Project's question goes unanswered cancels the command", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { app, made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = true;
  answersLater(made[0], "askSaveSession");
  const opening = windows.openProject(made[0], undefined, "Project");
  await settle();
  await windows.quit();
  assert.deepEqual(await opening, {});
  assert.equal(app.quitCalled, 1);
  assert.equal(windows.currentProject(), undefined);
});

test("a quit asked before Open Project comes to its question keeps it from being asked", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { app, made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  const holdsWork = answersLater(made[0], "holdsAnything");
  const opening = windows.openProject(made[0], undefined, "Project");
  await settle();
  const quitting = windows.quit();
  await settle();
  holdsWork(true);
  assert.deepEqual(await opening, {});
  await quitting;
  assert.equal(
    made[0].calls.some(([name]) => name === "askSaveSession"),
    false
  );
  assert.equal(app.quitCalled, 1);
});

test("Save as Project… over the project open says so when the write fails", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  let fails = false;
  const { made, windows } = harness({
    toOpen: folder,
    toSave: folder,
    projectsWith: {
      write: (...args) => {
        if (fails) throw new Error("disk full");
        return projects.write(...args);
      },
    },
  });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.hold(one, "w-one", true);
  windows.setRestoring(one, false, false);
  fails = true;
  const answer = await windows.saveAsProject(one, "Project");
  assert.deepEqual([answer.ok, answer.error], [false, "unwritable"]);
});

test("the same folder is known by its name in another case, where the disk knows none", (t) => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-case-")), "Job.brw");
  fs.mkdirSync(folder);
  const other = path.join(path.dirname(folder), "job.brw");
  if (!fs.existsSync(other)) return t.skip("the disk tells the two apart");
  assert.equal(projects.isSameFolder(other, folder), true);
  assert.equal(projects.isSameFolder(path.join(path.dirname(folder), "New.brw"), folder), false);
});

test("a late answer to a question a quit cancelled does nothing", { timeout: 5000 }, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { app, made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = true;
  made[0].answers.confirmDiscard = true;
  // The person stays when the quit asks about their work: the window is still there to answer.
  made[0].asks = true;
  made[0].leaves = false;
  const answer = answersLater(made[0], "askSaveSession");
  const opening = windows.openProject(made[0], undefined, "Project");
  await settle();
  await windows.quit();
  assert.equal(app.quitCalled, 0);
  answer("discard");
  assert.deepEqual(await opening, {});
  await settle();
  assert.equal(made[0].isDestroyed(), false);
  assert.equal(windows.currentProject(), undefined);
  assert.equal(
    made[0].calls.some(([name]) => name === "confirmDiscard" || name === "discard"),
    false
  );
  // The next command is not taken for cancelled: the page answers Don't Save at once now.
  assert.deepEqual(await windows.openProject(made[0], undefined, "Project"), {});
  assert.equal(windows.currentProject(), folder);
});

test("a quit asked while a window's Don't Save question goes unanswered cancels the command", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { app, made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  windows.makeWindow();
  for (const window of made) window.answers.holdsAnything = true;
  made[1].answers.askSaveSession = "discard";
  made[0].answers.confirmDiscard = true;
  answersLater(made[1], "confirmDiscard");
  const opening = windows.openProject(made[1], undefined, "Project");
  await settle();
  await windows.quit();
  assert.deepEqual(await opening, {});
  assert.equal(app.quitCalled, 1);
  assert.equal(
    made.some((window) => window.calls.some(([name]) => name === "discard")),
    false
  );
});

test("the window asked closing ends the question, and the session stays", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  windows.makeWindow();
  for (const window of made) window.answers.holdsAnything = true;
  answersLater(made[1], "askSaveSession");
  const opening = windows.openProject(made[1], undefined, "Project");
  await settle();
  made[1].destroy();
  assert.deepEqual(await opening, {});
  assert.equal(windows.currentProject(), undefined);
  assert.equal(made[0].isDestroyed(), false);
});

test("a quit asked while Save as Project's folder panel is up waits for the panel, then goes on", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  let close;
  const panel = new Promise((resolve) => {
    close = resolve;
  });
  const { app, made, windows } = harness({ toOpen: folder, toSave: panel });
  windows.makeWindow();
  made[0].answers.holdsAnything = true;
  made[0].answers.askSaveSession = "save";
  const opening = windows.openProject(made[0], undefined, "Project");
  await settle();
  const quitting = windows.quit();
  await settle();
  assert.equal(app.quitCalled, 0, "the panel is the person's");
  close(undefined);
  await quitting;
  assert.deepEqual(await opening, {});
  assert.equal(app.quitCalled, 1);
  assert.equal(windows.currentProject(), undefined);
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

// Upstream: ProjectTests.testClosingAProjectAsksAboutWhatItDoesNotHold.
test("Close Project asks about what the project does not hold, and staying keeps it open", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, asked, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const window = windows.windows()[0];
  window.asks = true;
  window.leaves = false;
  await windows.closeProject();
  assert.deepEqual(asked, [window], "the window holding what the project does not is asked");
  assert.equal(windows.currentProject(), folder, "cancelled, the project stays open");
  assert.deepEqual(windows.windows(), [window], "and nothing closes");
  // Agreed, it goes, as Close Project does.
  window.leaves = true;
  await windows.closeProject();
  assert.equal(windows.currentProject(), undefined);
  assert.notEqual(windows.windows()[0], window);
});

test("a quit asked while Close Project's question goes unanswered cancels the command", {
  timeout: 5000,
}, async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { app, made, askedByShell, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const window = windows.windows()[0];
  // Its page has put the project's tab back: a tab still restoring is not asked at a quit.
  windows.setRestoring(window, false);
  window.asks = true;
  window.thinks = new Promise(() => undefined);
  const closing = windows.closeProject();
  await settle();
  // The quit asks on its own account, and this time the person leaves.
  window.thinks = undefined;
  await windows.quit();
  await closing;
  assert.deepEqual(askedByShell, [], "a question cancelled is not put again by the shell");
  const names = window.calls.map(([name]) => name);
  assert.equal(names.filter((name) => name === "stopConfirming").length, 1);
  assert.ok(
    names.indexOf("stopConfirming") < names.lastIndexOf("confirmClose"),
    "the page is told the command is over before the quit asks"
  );
  assert.equal(app.quitCalled, 1);
  assert.equal(windows.currentProject(), folder, "left open: it comes back at the next launch");
});

// Upstream: AppDelegate.closeKept — once a window was asked, everything is recorded again.
test("Close Project that asked has every window write again before the project closes", async () => {
  const folder = projectFolder([{ workspace: tab("one") }, { workspace: tab("two") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one, two] = windows.windows();
  one.asks = true;
  const before = [one.lastSnapshot, two.lastSnapshot];
  await windows.closeProject();
  assert.deepEqual(
    [one.lastSnapshot - before[0], two.lastSnapshot - before[1]],
    [2, 2],
    "asked once before the question, and again after it"
  );
  assert.equal(windows.currentProject(), undefined);
});

test("Close Project asks over a window whose page cannot answer", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, asked, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const window = windows.windows()[0];
  window.crashed = true;
  window.leaves = false;
  await windows.closeProject();
  assert.deepEqual(asked, [window]);
  assert.equal(windows.currentProject(), folder, "a stay keeps the project open");
  window.leaves = true;
  await windows.closeProject();
  assert.equal(windows.currentProject(), undefined);
});

// Upstream: AppDelegate.closeKept — leaving a project for another asks the same question first.
test("opening another project over one that does not hold everything asks first", async () => {
  const first = projectFolder([{ workspace: tab("one") }]);
  const second = projectFolder([{ workspace: tab("two") }]);
  const picked = [first, second];
  const { made, asked, windows } = harness({ toOpen: () => picked.shift() });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(windows.currentProject(), first);
  const window = windows.windows()[0];
  window.asks = true;
  window.leaves = false;
  await windows.openProject(window, undefined, "Project");
  assert.deepEqual(asked, [window]);
  assert.equal(windows.currentProject(), first, "a stay opens nothing");
  assert.deepEqual(windows.windows(), [window]);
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

// File ▸ New Tab asks the window it was chosen in: the tab joins that window's frame, beside it,
// not the window in front.
// @upstream ByteRipperTests/MultiWindowTests.swift#MultiWindowTests.testNewTabAsksTheWindowItCameFrom
test("New Tab makes its tab in the window it was chosen in", () => {
  const { made, windows } = harness();
  const asking = windows.makeWindow();
  const front = windows.makeWindow();
  front.focus();
  const tab = windows.makeTab(asking);
  assert.equal(tab, made.at(-1));
  assert.equal(tab.tabFrame, asking.tabFrame, "in the window it was asked from");
  assert.notEqual(tab.tabFrame, front.tabFrame);
  assert.deepEqual(asking.tabFrame.tabs, [asking, tab], "beside it");
});

test("an own window opens where it stood when it was closed", () => {
  const { made, windows, framesWritten } = harness({
    ownFrames: { help: { x: 300, y: 200, width: 700, height: 600 } },
  });
  windows.openOwn("help");
  assert.deepEqual(made[0].bounds, { x: 300, y: 200, width: 700, height: 600 });
  made[0].bounds = { x: 320, y: 220, width: 700, height: 600 };
  made[0].close();
  assert.deepEqual(framesWritten.at(-1), { help: { x: 320, y: 220, width: 700, height: 600 } });
  windows.openOwn("help");
  assert.equal(made.length, 2, "made again once closed");
});

// Asked for while no window of the workspace is open, an app tab joins the app tab open, or else
// stands alone in a window of its own, where it stood (G130).
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.appTabAnchor
for (const kind of ["notes", "agent", "cpuid", "analysisServer"]) {
  test(`with no window of the workspace, ${kind} joins the app tab there is`, () => {
    const { made, windows } = harness({
      ownFrames: { [kind]: { x: 300, y: 200, width: 700, height: 600 } },
    });
    const other = kind === "notes" ? "agent" : "notes";
    windows.openOwn(other);
    assert.deepEqual([made[0].launch.own, made[0].launch.tab], [other, true], "a tab alone");
    assert.notEqual(made[0].frame, undefined);
    windows.openOwn(kind);
    assert.equal(made[1].frame, made[0].frame, "beside it, in its window");
    assert.deepEqual([made[1].launch.own, made[1].launch.tab], [kind, true]);
    // Alone, it stands where it stood.
    made[0].close();
    made[1].destroy();
    windows.openOwn(kind);
    assert.deepEqual(made[2].bounds, { x: 300, y: 200, width: 700, height: 600 });
    assert.notEqual(made[2].frame, made[0].frame, "a window of its own");
    assert.deepEqual(
      windows.structure().windows.map((one) => one.own),
      [kind],
      "kept with the workspace as a tab"
    );
  });
}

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
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  windows.openOwn("agent");
  windows.openOwn("agent");
  assert.equal(made.length, 2, "asked for again, the one there is comes forward");
  made[1].close();
  assert.equal(made[1].isDestroyed(), true);
  windows.openOwn("agent");
  assert.equal(made.length, 3, "made again once closed");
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

/** A Code panel of the catalogue's, as the server tab's page tells it. */
const codePanel = (digits, isRaised = false) => ({
  module: digits.repeat(32),
  code: { manifest: "{}", showsC: true },
  bookmarks: [{ row: 16, name: "entry" }],
  isRaised,
});

// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreAppTabs
test("the analysis server's panels are kept with its tab, and handed to its page at a launch", () => {
  const { made, windows } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  const server = windows.openOwn("analysisServer", undefined, true, first);
  const codePanels = [codePanel("ab"), codePanel("cd", true)];
  assert.deepEqual(windows.setOwnState(server, { codePanels }), { codePanels });
  assert.equal(windows.setOwnState(server, { cards: ["n-1"] }), undefined, "another kind's word");
  assert.equal(windows.setOwnState(first, { codePanels }), undefined, "a dump's tab has none");
  const saved = JSON.parse(JSON.stringify(windows.structure()));
  assert.deepEqual(saved.windows[1].codePanels, codePanels);

  const again = harness({ saved });
  again.windows.launch();
  const back = again.made.find((one) => one.launch.own === "analysisServer");
  assert.deepEqual(back.launch.show, { codePanels });
  again.windows.hold(
    again.made.find((one) => one !== back),
    "t-one",
    true
  );
  // Kept as read until the page says otherwise, whatever closes before it is up.
  const entry = () => again.windows.structure().windows.find((one) => one.own !== undefined);
  assert.deepEqual(entry().codePanels, codePanels);
  again.windows.setOwnState(back, { codePanels: [] });
  assert.equal("codePanels" in entry(), false);
  assert.equal(made.length, 2);
});

// @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testWithoutATokenThereIsNoAnalysisServerTab
test("without a token there is no Analysis Server tab, and an open one goes with the token", async () => {
  let offered = false;
  const { made, app, windows } = harness({ offers: () => offered });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  assert.equal(windows.openOwn("analysisServer", undefined, true, first), undefined);
  assert.equal(made.length, 1);
  offered = true;
  const server = windows.openOwn("analysisServer", undefined, true, first);
  windows.analysisServerChanged();
  await settle();
  assert.equal(server.isDestroyed(), false);
  const saved = JSON.parse(JSON.stringify(windows.structure()));
  offered = false;
  windows.analysisServerChanged();
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(server.isDestroyed(), true);
  assert.equal(first.isDestroyed(), false);
  assert.equal(app.quitCalled, 0);

  const again = harness({ saved, offers: () => false });
  again.windows.launch();
  assert.deepEqual(
    again.made.map((one) => one.launch.own),
    [undefined],
    "a session's tab is passed over"
  );
});

test("the Analysis Server tab the session brought back goes once no token is found", async () => {
  let offered;
  const saved = { windows: [{ own: "analysisServer", selected: true }] };
  const { made, app, windows } = harness({ saved, offers: () => offered });
  windows.launch();
  assert.equal(made.length, 1);
  offered = false;
  windows.analysisServerChanged();
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(made[0].isDestroyed(), true);
  assert.equal(made.length, 2, "not the app's last window: an empty one stands in its place");
  assert.equal(made[1].isDestroyed(), false);
  assert.equal(app.quitCalled, 0);
});

// @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testTheTokensGoingAsksAboutAnEditedPanel
test("the token's going asks about an edited panel of the Analysis Server's tab", async () => {
  let offered = true;
  const { asked, windows } = harness({ offers: () => offered });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  const server = windows.openOwn("analysisServer", undefined, true, first);
  server.unsaved = 1;
  server.leaves = false;
  const change = async (now) => {
    offered = now;
    windows.analysisServerChanged();
    for (let i = 0; i < 4; i++) await settle();
  };
  await change(false);
  assert.deepEqual(asked, [server]);
  assert.equal(server.isDestroyed(), false, "Cancel keeps the tab");
  await change(false);
  assert.equal(asked.length, 1, "asked once");
  await change(true);
  server.leaves = true;
  await change(false);
  assert.equal(asked.length, 2);
  assert.equal(server.isDestroyed(), true, "Don't Save lets it go");
});

test("the Analysis Server's tab does not go from under its Settings, where the token is entered", async () => {
  let offered = true;
  const { windows } = harness({ offers: () => offered });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  const server = windows.openOwn("analysisServer", undefined, true, first);
  const settled = async () => {
    for (let i = 0; i < 4; i++) await settle();
  };
  const change = async (now) => {
    offered = now;
    windows.analysisServerChanged();
    await settled();
  };
  windows.setSettingsUp(server, true);
  await change(false);
  assert.equal(server.isDestroyed(), false);
  await change(true);
  windows.setSettingsUp(server, false);
  await settled();
  assert.equal(server.isDestroyed(), false, "a token was entered");
  windows.setSettingsUp(server, true);
  await change(false);
  windows.setSettingsUp(server, false);
  await settled();
  assert.equal(server.isDestroyed(), true, "put away without one");
});

test("a token gone while Exit asks closes the tab once the exit is given up", async () => {
  let offered = true;
  const { app, windows } = harness({ offers: () => offered });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  const server = windows.openOwn("analysisServer", undefined, true, first);
  first.asks = true;
  first.leaves = false;
  const quit = windows.quit();
  offered = false;
  windows.analysisServerChanged();
  assert.equal(server.isDestroyed(), false);
  await quit;
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(app.quitCalled, 0);
  assert.equal(server.isDestroyed(), true);
  assert.equal(first.isDestroyed(), false);
});

/** A server tab whose page tells its panels as it answers a quit, as `startShellTab` does. */
function tellingPanels(windows, server, codePanels) {
  server.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("quit")) windows.setOwnState(server, { codePanels });
    return original(code);
  })(server.webContents.executeJavaScript);
}

// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.quitAfterLastSnapshot
test("a quit keeps the analysis server's panels as its page said them last", async () => {
  const { app, made, windows, written } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  const server = windows.openOwn("analysisServer", undefined, true, first);
  windows.setOwnState(server, { codePanels: [codePanel("ab")] });
  tellingPanels(windows, server, [codePanel("cd", true)]);
  await windows.quit();
  assert.equal(app.quitCalled, 1);
  assert.deepEqual(written.at(-1).windows[1].codePanels, [codePanel("cd", true)]);
  // The order and the tabs are those of the moment the quit began.
  assert.deepEqual(
    written.at(-1).windows.map((one) => one.id ?? one.own),
    ["t-one", "analysisServer"]
  );
  assert.equal(made.length, 2);
});

test("a quit given up writes the panels its page said meanwhile", async () => {
  const { app, windows, written } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  const server = windows.openOwn("analysisServer", undefined, true, first);
  windows.setOwnState(server, { codePanels: [codePanel("ab")] });
  tellingPanels(windows, server, [codePanel("cd", true)]);
  first.asks = true;
  first.leaves = false;
  await windows.quit();
  assert.equal(app.quitCalled, 0);
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.deepEqual(written.at(-1).windows[1].codePanels, [codePanel("cd", true)]);
});

test("a quit whose page closed its last panel keeps none", async () => {
  const { windows, written } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  const server = windows.openOwn("analysisServer", undefined, true, first);
  windows.setOwnState(server, { codePanels: [codePanel("ab")] });
  tellingPanels(windows, server, []);
  await windows.quit();
  assert.equal("codePanels" in written.at(-1).windows[1], false);
});

test("Save as Project has the analysis server's panels as they stand", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "Bench.brw");
  const { windows } = harness({ toSave: target });
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  first.answers.projectChanged = true;
  first.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("projectChanged")) {
      windows.projectRecorded(first, tab("one"));
      windows.projectKeeps(first, []);
    }
    return original(code);
  })(first.webContents.executeJavaScript);
  const server = windows.openOwn("analysisServer", undefined, true, first);
  tellingPanels(windows, server, [codePanel("ab", true)]);
  assert.equal((await windows.saveAsProject(first, "Bench")).ok, true);
  const entry = projects.read(target).find((one) => one.own === "analysisServer");
  assert.deepEqual(entry.codePanels, [codePanel("ab", true)]);
});

// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAnalysisServerWindow
test("the analysis server's catalogue is a tab of the window it is asked from, one for the app", () => {
  const { made, windows } = harness();
  const first = windows.makeWindow();
  first.frame = first.tabFrame;
  windows.hold(first, "t-one", true);
  windows.openOwn("analysisServer", undefined, true, first);
  const tab = made.at(-1);
  assert.equal(tab.launch.own, "analysisServer");
  assert.equal(tab.launch.tab, true);
  assert.equal(tab.tabFrame, first.tabFrame);
  // Asked for again, the same tab: no second.
  const before = made.length;
  windows.openOwn("analysisServer", undefined, true, first);
  assert.equal(made.length, before);
  // Kept with the workspace at its place, as the other app tabs are.
  assert.deepEqual(
    windows.structure().windows.map((one) => one.own ?? one.id),
    ["t-one", "analysisServer"]
  );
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

// G147: what the reviews of Save as Project and Open Project left.

test("a tab waiting for its click whose kept content is gone is named, with the file", async () => {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toSave: target });
  windows.makeWindow();
  windows.makeWindow();
  windows.hold(made[0], "w-one", true);
  windows.hold(made[1], "w-waits", true);
  recordsInto(windows, made[0], "one");
  made[1].answers.projectChanged = { lacks: { tab: ["chip.bin", "ec.bin"], file: "chip.bin" } };
  const answer = await windows.saveAsProject(made[0], "New");
  assert.deepEqual(answer, {
    ok: false,
    error: "unwritable",
    name: "New",
    lacks: { tab: ["chip.bin", "ec.bin"], file: "chip.bin" },
  });
  assert.equal(windows.currentProject(), undefined, "the save did not hold");
  // What a page says that is no such answer is not passed on.
  for (const lacks of [
    { tab: "chip.bin", file: "chip.bin" },
    { tab: ["chip.bin"], file: 7 },
  ]) {
    made[1].answers.projectChanged = { lacks };
    const odd = await windows.saveAsProject(made[0], "New");
    assert.equal(odd.error, "unwritable");
    assert.equal(odd.lacks, undefined, JSON.stringify(lacks));
  }
});

test("Open Project says why the session it was to save first could not be", async () => {
  const other = projectFolder([{ id: "w-other", workspace: tab("other") }]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "New.brw");
  const { made, windows } = harness({ toOpen: other, toSave: target });
  windows.makeWindow();
  windows.hold(made[0], "w-waits", true);
  made[0].answers.holdsAnything = true;
  made[0].answers.askSaveSession = "save";
  made[0].answers.projectChanged = { lacks: { tab: ["chip.bin"], file: "chip.bin" } };
  const answer = await windows.openProject(made[0], undefined, "Project");
  assert.deepEqual(answer, {
    error: "unwritable",
    name: "New",
    lacks: { tab: ["chip.bin"], file: "chip.bin" },
  });
  assert.equal(windows.currentProject(), undefined, "nothing opened");
});

test("a page's record for a project no longer open is not taken, and the page is told which is", async () => {
  const folder = projectFolder([{ id: "w-one", workspace: tab("one") }]);
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-save-")), "Bad.brw");
  const { made, windows } = harness({
    toOpen: folder,
    toSave: target,
    projectsWith: { holdsProject: (one) => one !== target && projects.holdsProject(one) },
  });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const [one] = windows.windows();
  windows.hold(one, "w-one", true);
  windows.setRestoring(one, false, false);
  assert.equal(windows.projectRecorded(one, tab("one, recorded"), folder), undefined);
  windows.projectKeeps(one, [], folder);
  // While the save runs, a record for the project being left is not taken into the new one, and
  // the page is not sent anywhere: the command does that.
  let meanwhile;
  one.webContents.executeJavaScript = ((original) => async (code) => {
    if (code.includes("projectChanged") && !code.includes(", false, true)")) {
      meanwhile = windows.projectRecorded(one, tab("one, late"), folder);
      windows.projectRecorded(one, tab("one, in Bad"), target);
      windows.projectKeeps(one, ["doc-9.log"], target);
    }
    return original(code);
  })(one.webContents.executeJavaScript);
  one.answers.projectChanged = true;
  assert.equal((await windows.saveAsProject(one, "Bad")).ok, false);
  assert.deepEqual(meanwhile, { notOpen: true });
  assert.equal(windows.currentProject(), folder, "back where it was");
  // The page's answer coming after the step back — or a page that never heard of it — is not taken
  // into the project open, and the page is told which one that is.
  assert.deepEqual(windows.projectRecorded(one, tab("one, after"), target), {
    notOpen: true,
    open: { path: folder, name: projects.projectName(folder) },
  });
  assert.deepEqual(windows.projectStanding(target), {
    notOpen: true,
    open: { path: folder, name: projects.projectName(folder) },
  });
  assert.equal(windows.projectStanding(folder), undefined);
  windows.projectKeeps(one, ["doc-9.log"], target);
  assert.deepEqual(windows.projectRecorded(one, tab("one, unnamed"), null), {
    notOpen: true,
    open: { path: folder, name: projects.projectName(folder) },
  });
  await windows.closeProject();
  assert.deepEqual(
    projects.read(folder).map((entry) => [entry.id, entry.workspace.tab.name]),
    [["w-one", "one, recorded"]]
  );
});

test("a page's record with no project open is not taken, and the page is told there is none", () => {
  const { made, windows } = harness();
  windows.makeWindow();
  assert.deepEqual(windows.projectRecorded(made[0], tab("one"), "/bench/Gone.brw"), {
    notOpen: true,
    open: null,
  });
});

// The last dump's tab closed with an app tab open (upstream's `quitsInsteadOfClosing` and
// `AppTabWindow.shouldClose`): the app runs on with the app tab, and what follows from no window
// of the workspace being open.
// @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.quitsInsteadOfClosing
// @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.shouldClose
for (const kind of ["notes", "agent", "cpuid", "analysisServer"]) {
  test(`with ${kind} open, the last dump's tab goes and the app runs on`, async () => {
    const { app, made, windows } = harness();
    windows.makeWindow();
    made[0].frame = made[0].tabFrame;
    windows.hold(made[0], "w-dump", true);
    const tab = windows.openOwn(kind, undefined, true, made[0]);
    made[0].close();
    await settle();
    assert.equal(made[0].isDestroyed(), true);
    assert.equal(made[0].lastSnapshot, 0, "no quit");
    assert.equal(app.quitCalled, 0);
    assert.deepEqual(tab.forgot, ["w-dump"], "its record forgotten by the app tab's page");
    assert.deepEqual(
      windows.structure().windows.map((one) => [one.id, one.own]),
      [[undefined, kind]],
      "the workspace is the app tab"
    );
  });
}

test("an app tab closed while a dump's tab stays only closes", async () => {
  const { app, made, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const notes = windows.openOwn("notes", undefined, true, made[0]);
  notes.close();
  await settle();
  assert.equal(notes.isDestroyed(), true);
  assert.equal(app.quitCalled, 0);
  assert.equal(made[0].lastSnapshot, 0);
});

test("of two app tabs and no dump, the first closed only closes, the last is the quit", async () => {
  const { app, made, written, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const notes = windows.openOwn("notes", undefined, true, made[0]);
  const agent = windows.openOwn("agent", undefined, true, made[0]);
  made[0].close();
  notes.close();
  await settle();
  assert.equal(notes.isDestroyed(), true);
  assert.equal(app.quitCalled, 0);
  agent.close();
  await settle();
  await settle();
  assert.equal(app.quitCalled, 1);
  assert.deepEqual(
    written.at(-1).windows.map((one) => one.own),
    ["agent"],
    "the app tab kept, for the next launch"
  );
});

test("a dump closed carrying, with only an app tab left, is kept by the app tab's page", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  windows.hold(made[0], "w-carrying", true);
  windows.setCarries(made[0], true);
  const agent = windows.openOwn("agent", undefined, true, made[0]);
  made[0].close();
  await settle();
  assert.deepEqual(
    agent.calls.filter(([name]) => name === "keepCarried"),
    [["keepCarried", "w-carrying"]],
    "its record emptied of what was open, not left whole to come back"
  );
  assert.deepEqual(windows.structure().carried, ["w-carrying"]);
});

test("a launch of app tabs alone puts them back with no empty window beside them", () => {
  const saved = {
    version: 1,
    windows: [{ own: "agent", frame: { x: 0, y: 25, width: 900, height: 600 }, window: 0 }],
  };
  const { made, windows } = harness({ saved });
  windows.launch();
  assert.deepEqual(
    made.map((one) => one.launch.own),
    ["agent"]
  );
});

test("a launch whose app tabs this build does not know is one empty window", () => {
  const saved = { version: 1, windows: [{ own: "telescope", window: 0 }] };
  const { made, windows } = harness({ saved });
  windows.launch();
  assert.equal(made.length, 1);
  assert.equal(made[0].launch.own, undefined);
});

test("a project of app tabs alone is opened with no empty window beside them", async () => {
  const folder = projectFolder([{ own: "notes", window: 0, selected: true }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers = { holdsAnything: false };
  await windows.openProject(made[0], undefined, "Project");
  assert.equal(windows.currentProject(), folder);
  assert.deepEqual(windows.windows(), [], "no window of the workspace");
  assert.deepEqual(
    made.filter((one) => !one.isDestroyed()).map((one) => one.launch.own),
    ["notes"]
  );
});

// Upstream: AppDelegate.saveAsProject and closeProject, which any window in front may be given.
test("app tabs alone are saved as a project from one of them, and closed with it", async () => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-project-")), "T.brw");
  const { made, windows } = harness({ toSave: folder });
  const notes = windows.openOwn("notes");
  const agent = windows.openOwn("agent", undefined, true, notes);
  assert.deepEqual(await windows.saveAsProject(agent, "Project"), { ok: true });
  assert.equal(windows.currentProject(), folder);
  assert.deepEqual(windows.projectInfo(), { path: folder, name: "T" });
  assert.deepEqual(
    projects.read(folder).map((one) => one.own),
    ["notes", "agent"]
  );
  for (const tab of [notes, agent]) {
    assert.deepEqual(
      tab.sent.filter(([channel]) => channel === "project:changed").length,
      1,
      "told that the project is another"
    );
  }
  await windows.closeProject();
  assert.equal(windows.currentProject(), undefined);
  const left = made.filter((one) => !one.isDestroyed());
  assert.deepEqual(
    left.map((one) => one.launch.own),
    [undefined],
    "one empty window, the app's tabs gone with the project"
  );
  assert.deepEqual(
    projects.read(folder).map((one) => one.own),
    ["notes", "agent"],
    "and the project as it stood"
  );
});

test("with no tab left, a Save as Project whose panel was up does nothing", async () => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-project-")), "T.brw");
  const { deps, made } = harness();
  let choose;
  deps.pickProjectToSave = () => new Promise((resolve) => (choose = () => resolve(folder)));
  const windows = register(deps);
  windows.openOwn("notes");
  const saving = windows.saveAsProject(made[0], "Project");
  await settle();
  made[0].destroy();
  choose();
  assert.deepEqual(await saving, { ok: false });
  assert.equal(fs.existsSync(folder), false);
});

test("a project asked for from an app tab alone asks in that tab about the session", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { windows } = harness({ toOpen: folder });
  const notes = windows.openOwn("notes");
  notes.answers.askSaveSession = "cancel";
  await windows.openProject(notes, undefined, "Project");
  assert.equal(windows.currentProject(), undefined);
  assert.equal(notes.isDestroyed(), false);
  notes.answers.askSaveSession = "discard";
  await windows.openProject(notes, undefined, "Project");
  assert.equal(windows.currentProject(), folder);
  assert.equal(notes.isDestroyed(), true);
});

// Upstream: AppDelegate.openProject, whose first guard brings the last window forward.
test("the project open already, asked for from an app tab, brings a window of it forward", async () => {
  const folder = projectFolder([{ workspace: tab("one") }]);
  const { made, windows } = harness({ toOpen: folder });
  windows.makeWindow();
  made[0].answers.holdsAnything = false;
  await windows.openProject(made[0], undefined, "Project");
  const dump = windows.windows()[0];
  dump.frame = dump.tabFrame;
  const notes = windows.openOwn("notes", undefined, true, dump);
  assert.equal(dump.isSelectedTab(), false);
  assert.deepEqual(await windows.openProject(notes, undefined, "Project"), {});
  assert.equal(dump.isSelectedTab(), true);
  assert.equal(notes.isDestroyed(), false);
});

test("the system's quit with app tabs alone is the quit, which writes them", async () => {
  const { app, written, windows } = harness();
  windows.openOwn("notes");
  let prevented = false;
  app.emit("before-quit", { preventDefault: () => (prevented = true) });
  assert.equal(prevented, true);
  await settle();
  assert.deepEqual(
    written.at(-1).windows.map((one) => one.own),
    ["notes"]
  );
  assert.equal(app.quitCalled, 1);
});

test("with only an app tab, the Dock and a second launch bring it, and make no window", () => {
  const { made, windows } = harness();
  windows.openOwn("cpuid");
  windows.reopen();
  assert.equal(made.length, 1);
  made[0].visible = false;
  windows.bringForward();
  assert.equal(made.length, 1);
  assert.equal(made[0].visible, true);
});

test("files handed with only an app tab open go to a window of their own", () => {
  const { made, windows } = harness();
  const notes = windows.openOwn("notes");
  windows.handFiles(["/bench/one.bin"]);
  assert.equal(made.length, 2);
  assert.equal(made[1].launch.own, undefined);
  assert.notEqual(made[1].tabFrame, notes.tabFrame, "not beside the app tab");
});

// @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
test("an agent's call with only an app tab open makes a dump's tab beside it, once", () => {
  const { made, windows } = harness();
  const agent = windows.openOwn("agent");
  windows.windowForAgent();
  assert.equal(made.length, 2);
  assert.equal(made[1].launch.own, undefined);
  assert.equal(made[1].tabFrame, agent.tabFrame, "beside the app tab, as upstream's");
  windows.windowForAgent();
  assert.equal(made.length, 2, "one coming up already: none more");
});

// A tab made for an agent's call and left empty by it goes; a dump's tab the person opened, or the
// made one as the last tab of all, stays.
// Made behind: the tab selected keeps the selection and the keyboard — the person may be typing
// an annotation — as a tab opened in the background does.
test("the tab made for an agent's call is made behind the tab selected, which keeps the focus", () => {
  const { made, windows } = harness();
  const notes = windows.openOwn("notes");
  let focused = 0;
  notes.on("focus", () => focused++);
  windows.windowForAgent();
  const forAgent = made.at(-1);
  assert.equal(forAgent.tabFrame, notes.tabFrame);
  assert.equal(notes.tabFrame.selected, notes, "the selection untouched");
  assert.equal(focused, 0, "nor the keyboard taken and given back");
  assert.equal(windows.dumpTabOpen(), true);
});

// The person's at their first action there: selected, or a file given to it.
test("a tab made for an agent's call that the person has used is theirs, and stays", async () => {
  const { made, windows } = harness();
  windows.openOwn("notes");
  windows.windowForAgent();
  const selected = made.at(-1);
  selected.emit("focus");
  assert.equal(windows.closeMadeForAgent(selected.webContents), false);
  assert.equal(selected.isDestroyed(), false);

  const other = harness();
  other.windows.openOwn("agent");
  other.windows.windowForAgent();
  const given = other.made.at(-1);
  other.windows.handFiles(["/bench/one.bin"]);
  assert.deepEqual(other.made.length, 2, "the files went to it, in front of the dumps");
  assert.equal(other.windows.closeMadeForAgent(given.webContents), false);
});

// Closing, it is open no more to the agent: a call then has a tab made for it afresh.
test("while the made tab closes, an agent's call has another made, and is not waiting for it", async () => {
  const { made, windows } = harness();
  windows.openOwn("notes");
  windows.windowForAgent();
  const forAgent = made.at(-1);
  forAgent.close = () => new Promise(() => undefined);
  assert.equal(windows.closeMadeForAgent(forAgent.webContents), true);
  assert.equal(windows.dumpTabOpen(), false, "the one going is not waited for");
  windows.windowForAgent();
  assert.equal(made.length, 3);
});

// Its close waits its turn behind a question put in another tab (`tabs.cjs`, `inTurn`).
test("the made tab taken by the person before its turn to close stays, and runs calls again", async () => {
  /** The made tab asked to close, `meanwhile` done before its turn comes. */
  const closedAfter = async (meanwhile) => {
    const { app, made, windows, going } = harness();
    const notes = windows.openOwn("notes");
    windows.windowForAgent();
    const forAgent = made.at(-1);
    const close = forAgent.close;
    let turn;
    forAgent.close = () =>
      new Promise((resolve) => {
        turn = () => resolve(close());
      });
    assert.equal(windows.closeMadeForAgent(forAgent.webContents), true);
    meanwhile(forAgent, notes);
    turn();
    for (let i = 0; i < 3; i++) await settle();
    assert.equal(app.quitCalled ?? 0, 0);
    return { gone: forAgent.isDestroyed(), told: going.filter(([one]) => one === forAgent) };
  };
  assert.equal((await closedAfter(() => undefined)).gone, true);
  const taken = await closedAfter((tab) => tab.emit("focus"));
  assert.equal(taken.gone, false);
  assert.deepEqual(
    taken.told.map(([, on]) => on),
    [false],
    "the agent's calls run there again"
  );
  const last = await closedAfter((_, notes) => notes.close());
  assert.equal(last.gone, false, "the last tab of all by then: closing it would be the quit");
  assert.deepEqual(
    last.told.map(([, on]) => on),
    [false]
  );
});

test("the dump's tab made for an agent's call goes once it is left empty, and only that one", async () => {
  const { app, made, windows } = harness();
  const notes = windows.openOwn("notes");
  windows.windowForAgent();
  const forAgent = made[1];
  const person = windows.makeWindow();
  windows.closeMadeForAgent(person.webContents);
  await settle();
  assert.equal(person.isDestroyed(), false, "not one made for a call");
  windows.closeMadeForAgent(forAgent.webContents);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(forAgent.isDestroyed(), true);
  assert.equal(notes.isDestroyed(), false);
  assert.equal(app.quitCalled ?? 0, 0);

  const alone = harness();
  const last = alone.windows.openOwn("agent");
  alone.windows.windowForAgent();
  last.close();
  for (let i = 0; i < 3; i++) await settle();
  alone.windows.closeMadeForAgent(alone.made[1].webContents);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(alone.made[1].isDestroyed(), false, "the last tab of all stays");
  assert.equal(alone.app.quitCalled ?? 0, 0);
});

// The Analysis Server's tab, the last of all, closed: the quit it is keeps its panels as its page
// said them answering the quit, as the quit from the menu does (11g's `writeLastPanels`).
// @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.shouldClose
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.quitAfterLastSnapshot
test("the server's tab closed as the last of all keeps its panels as its page said them last", async () => {
  const { app, made, windows, written } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const server = windows.openOwn("analysisServer", undefined, true, made[0]);
  windows.setOwnState(server, { codePanels: [codePanel("ab")] });
  made[0].close();
  await settle();
  const told = [codePanel("ab"), codePanel("cd", true)];
  tellingPanels(windows, server, told);
  server.close();
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(app.quitCalled, 1);
  const last = written.at(-1).windows;
  assert.deepEqual(
    last.map((one) => one.own),
    ["analysisServer"]
  );
  assert.deepEqual(last[0].codePanels, told);
});

// Files dropped on a tab that holds no dump open in one new tab beside it; a tab that ended with
// nothing in it goes again, and the tab the files fell on comes back — unless the file was shown
// where it is open and that window has the keyboard now.
// @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
// @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testAFileThatIsGoneLeavesNoEmptyTab
// @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testAFileOpenInAnotherTabIsShownThereOrMoved
test("a tab made of files dropped on an app tab goes again when it ends empty", async () => {
  const { deps, made, windows } = harness();
  windows.makeWindow();
  made[0].frame = made[0].tabFrame;
  const agent = windows.openOwn("agent", undefined, true, made[0]);
  const handover = { kind: "paths", from: "", paths: ["/bench/gone.bin"], dropped: true };
  windows.openHanded(handover, agent);
  const tab = made.at(-1);
  assert.equal(tab.launch.handover, handover, "handed the paths as they were dropped");
  assert.equal(tab.tabFrame, agent.tabFrame, "beside the tab they fell on");
  let focused = 0;
  agent.on("focus", () => focused++);
  // Nobody has the keyboard while the drop brings the app forward: the agent's tab comes back.
  deps.BrowserWindow.getFocusedWindow = () => null;
  assert.equal(windows.closeEmptyNewTab(tab), true);
  await settle();
  assert.equal(tab.isDestroyed(), true);
  assert.equal(focused, 1);
  assert.equal(windows.closeEmptyNewTab(tab), false, "gone already");

  // Shown where it is open, in a window that has the keyboard now: that window keeps it.
  windows.openHanded(handover, agent);
  const shown = made.at(-1);
  deps.BrowserWindow.getFocusedWindow = () => made[0];
  shown.isFocused = () => false;
  assert.equal(windows.closeEmptyNewTab(shown), true);
  await settle();
  assert.equal(shown.isDestroyed(), true);
  assert.equal(focused, 1);

  // Shown in a tab that has not come forward yet: the agent's does not step in its way.
  windows.openHanded(handover, agent);
  const early = made.at(-1);
  deps.BrowserWindow.getFocusedWindow = () => null;
  assert.equal(windows.closeEmptyNewTab(early, true), true);
  await settle();
  assert.equal(early.isDestroyed(), true);
  assert.equal(focused, 1);

  // A tab made for a pane, or none made for anything, is not one of these.
  windows.openHanded({ kind: "pane", from: "x", slot: "a", copy: false }, made[0]);
  assert.equal(windows.closeEmptyNewTab(made.at(-1)), false);
  assert.equal(made.at(-1).isDestroyed(), false);
  assert.equal(windows.closeEmptyNewTab(made[0]), false);
  assert.equal(made[0].isDestroyed(), false);
});

// The files of the New Tab strip, and the system's, are opened in a new tab as the zone's are: one
// in which nothing opened goes, the strip's tab coming back to the front — unless it is the only
// dump tab.
// @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
// @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testAnEmptyNewWindowStaysOnlyWhenItIsTheLast
test("an empty new tab of files goes beside another dump tab and stays when it is the only one", async () => {
  const { deps, made, windows } = harness();
  windows.makeWindow();
  const source = made[0];
  let focused = 0;
  source.on("focus", () => focused++);
  deps.BrowserWindow.getFocusedWindow = () => null;

  // Let go on the strip of a dump's tab: it goes, and that tab comes back.
  windows.openHanded({ kind: "files", from: "x", ask: "1" }, source);
  const strip = made.at(-1);
  assert.equal(windows.closeEmptyNewTab(strip), true);
  await settle();
  assert.equal(strip.isDestroyed(), true);
  assert.equal(focused, 1);

  // Handed by the system, beside another dump tab: it goes.
  windows.openHanded({ kind: "paths", from: "x", paths: ["/bench/gone.bin"] }, source);
  const handed = made.at(-1);
  assert.equal(windows.closeEmptyNewTab(handed), true);
  await settle();
  assert.equal(handed.isDestroyed(), true);

  // The only dump tab: it stays.
  const alone = harness();
  alone.windows.openHanded({ kind: "paths", from: "x", paths: ["/bench/gone.bin"] }, undefined);
  const last = alone.made.at(-1);
  assert.equal(alone.made.length, 1);
  assert.equal(alone.windows.closeEmptyNewTab(last), false);
  assert.equal(last.isDestroyed(), false);
});

test("files the system hands an empty new tab as it goes are for the next one", async () => {
  const { deps, made, windows } = harness();
  windows.makeWindow();
  const source = made[0];
  deps.BrowserWindow.getFocusedWindow = () => null;
  windows.openHanded({ kind: "paths", from: "x", paths: ["/bench/gone.bin"] }, source);
  const empty = made.at(-1);
  empty.focus();
  // Dropped on the app's icon while the tab still says what it could not open.
  windows.handFiles(["/bench/second.bin"]);

  assert.equal(windows.closeEmptyNewTab(empty), true);
  // Its page asks once more before it is gone: nothing is given to it.
  assert.deepEqual(windows.takeHanded(empty), []);
  await settle();
  assert.equal(empty.isDestroyed(), true);
  const taken = made
    .filter((one) => !one.isDestroyed())
    .flatMap((one) => windows.takeHanded(one).flatMap(({ paths }) => paths));
  assert.deepEqual(taken, ["/bench/second.bin"]);
});

// @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testARestoreAsksASilentServerOnce
// @upstream-differs the shell's half: one restore over every window, while any of them runs it
test("a restore over several windows is one, until none of them runs it", async () => {
  const { made, windows } = harness();
  windows.makeWindow();
  windows.makeWindow();
  assert.equal(windows.restoreEpisode(), undefined, "no restore runs");
  windows.setRestoring(made[0], true);
  windows.setRestoring(made[1], true);
  const first = windows.restoreEpisode();
  assert.ok(first !== undefined);
  windows.setRestoring(made[0], false);
  assert.equal(windows.restoreEpisode(), first, "the other window's restore is the same one");
  made[1].close();
  await settle();
  assert.equal(windows.restoreEpisode(), undefined, "its last window gone, it ends");
  windows.setRestoring(made[0], true);
  assert.notEqual(windows.restoreEpisode(), first, "the next restore is another");
});

/** A page's word on its restore. */
const standing = (step, done, total, more = {}) => ({
  step,
  done,
  total,
  fraction: total > 0 ? done / total : 0,
  item: "",
  finished: false,
  ...more,
});

// @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testTheRestoreWindowHoldsTheAppAndLetsItGo
// @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testARestoreReportsItsStepsAndWhatItOpens
// @upstream-differs the shell's half: one window over every tab's restore, which each page tells
test("a restore shows how it stands in one window over the app, which goes by itself first", async () => {
  const { made, windows, restores, menusHeld } = harness();
  windows.makeWindow();
  windows.makeWindow();
  const [one, two] = made;
  windows.setRestoring(one, true);
  windows.setRestoring(two, true);
  windows.restoreProgress(one, standing("files", 0, 1, { item: "dump.bin" }));
  assert.equal(restores.length, 1, "one window, at the first word");
  assert.deepEqual(menusHeld, [true], "the menus held under it");
  assert.deepEqual(
    restores[0].states.at(-1),
    { step: "files", done: 0, total: 2, fraction: 0, item: "dump.bin", project: undefined },
    "the files of both tabs counted, the one heard from named"
  );
  windows.restoreProgress(one, standing("changes", 0, 0, { bytes: 100, item: "dump.bin" }));
  assert.equal(restores[0].states.at(-1).step, "files", "the other tab is still opening its files");
  assert.equal(restores[0].states.at(-1).done, 1);
  windows.restoreProgress(two, standing("parts", 0, 3, { item: "Volume" }));
  windows.restoreProgress(one, standing("changes", 0, 0, { bytes: 100, fraction: 0.5 }));
  assert.equal(restores[0].states.at(-1).step, "changes");
  assert.equal(restores[0].states.at(-1).fraction, 0.5);
  windows.restoreProgress(one, standing("parts", 1, 2, { item: "part.bin" }));
  assert.deepEqual(restores[0].states.at(-1), {
    step: "parts",
    done: 1,
    total: 5,
    fraction: 0.2,
    item: "part.bin",
    project: undefined,
  });
  // One tab through waits for the window to go before it warns.
  let warned = false;
  windows.restoreProgress(one, standing("parts", 2, 2, { finished: true }));
  const shown = windows.restoreShown().then(() => {
    warned = true;
  });
  await settle();
  assert.equal(warned, false, "not while the other tab is still restoring");
  assert.equal(restores[0].closed, false);
  windows.restoreProgress(two, standing("parts", 3, 3, { finished: true }));
  await shown;
  assert.equal(restores[0].states.at(-1).step, "windows", "the windows arranged last");
  assert.equal(restores[0].closed, true, "down by itself");
  assert.deepEqual(menusHeld, [true, false], "and the menus free again");
  assert.equal(warned, true);
  assert.equal(restores.length, 1);
});

// @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testARestoreWindowClosedAtOnceHoldsNothing
test("a restore with nothing to put back, or over at its first word, shows no window", () => {
  const { made, windows, restores, menusHeld } = harness();
  windows.makeWindow();
  windows.setRestoring(made[0], true);
  windows.setRestoring(made[0], false);
  windows.restoreProgress(made[0], standing("parts", 1, 1, { finished: true }));
  assert.equal(restores.length, 0);
  assert.deepEqual(menusHeld, []);
});

test("the window over the app never stays: a page gone, not answering, closed or failed lets it go", async () => {
  for (const end of ["crash", "hang", "close", "fail"]) {
    const { made, windows, restores } = harness();
    windows.makeWindow();
    windows.makeWindow();
    const [one, two] = made;
    windows.setRestoring(one, true);
    windows.setRestoring(two, true);
    windows.restoreProgress(one, standing("files", 0, 1));
    windows.restoreProgress(two, standing("parts", 1, 1, { finished: true }));
    if (end === "crash") one.page.emit("render-process-gone");
    if (end === "hang") one.page.emit("unresponsive");
    if (end === "close") one.destroy();
    // A restore that failed says it is over without having finished.
    if (end === "fail") windows.setRestoring(one, false);
    await settle();
    assert.equal(restores[0].closed, true, end);
  }
});

test("the window over the app goes when no page has said anything for too long", async () => {
  const { made, windows, restores } = harness({ restoreStallMs: 20 });
  windows.makeWindow();
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("changes", 0, 0, { bytes: 10 }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(restores[0].closed, true);
  await windows.restoreShown();
});

// @upstream ByteRipperTests/WorkspaceRestoreTests.swift#WorkspaceRestoreTests.testAnAlertOverTheRestoreWindowKeepsItsOwnAnswer
// @upstream-differs no question is put over the window here: a quit in the middle asks nothing, as
//   upstream's `applicationShouldTerminate` answers while restoring
test("a quit in the middle of a restore asks nothing, and the window over the app goes", async () => {
  const { app, made, asked, windows, restores } = harness();
  windows.makeWindow();
  made[0].asks = true;
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  // Down as the quit begins, before anything is written or any window closed.
  const quitting = windows.quit();
  assert.equal(restores[0].closed, true);
  await quitting;
  assert.deepEqual(asked, [], "no question");
  assert.equal(app.quitCalled, 1);
});

test("a project opened while a restore runs waits for it", async () => {
  let picked = 0;
  const { made, windows, restores } = harness({
    toOpen: () => {
      picked += 1;
      return undefined;
    },
  });
  windows.makeWindow();
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  const opening = windows.openProject(made[0]);
  await settle();
  assert.equal(picked, 0, "not while the restore runs");
  windows.restoreProgress(made[0], standing("parts", 1, 1, { finished: true }));
  windows.setRestoring(made[0], false);
  await opening;
  assert.equal(restores[0].closed, true);
  assert.equal(picked, 1, "once it is over");
});

test("taken down by the timer, the window over the app does not come back in that restore, and a quit asks the other tabs", async () => {
  const { app, made, asked, windows, restores } = harness({ restoreStallMs: 20 });
  windows.makeWindow();
  windows.makeWindow();
  const [restoring, working] = made;
  working.asks = true;
  windows.setRestoring(restoring, true);
  windows.restoreProgress(restoring, standing("changes", 0, 0, { bytes: 10 }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(restores[0].closed, true);
  // The page goes on with its restore: no second window over the tabs people are at work in.
  windows.restoreProgress(restoring, standing("changes", 0, 0, { bytes: 10, fraction: 0.5 }));
  assert.equal(restores.length, 1);
  // A quit now asks the tab at work, and leaves out only the one still restoring.
  working.leaves = false;
  await windows.quit();
  assert.deepEqual(asked, [working]);
  assert.equal(app.quitCalled, 0, "staying was answered");
});

test("a page that stopped answering and answers again brings no second window over the app", async () => {
  const { made, windows, restores } = harness();
  windows.makeWindow();
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  made[0].page.emit("unresponsive");
  assert.equal(restores[0].closed, true);
  made[0].page.emit("responsive");
  windows.restoreProgress(made[0], standing("parts", 0, 1));
  assert.equal(restores.length, 1);
  // The next restore is another, and has its window.
  windows.setRestoring(made[0], false);
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  assert.equal(restores.length, 2);
});

test("files handed after the window went by the timer wait for the page still restoring", async () => {
  const { made, windows } = harness({ restoreStallMs: 20 });
  windows.makeWindow();
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("changes", 0, 0, { bytes: 10 }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  windows.handFiles(["/bench/a.bin"]);
  await settle();
  assert.deepEqual(windows.takeHanded(made[0]), [], "not into the page still restoring");
  windows.setRestoring(made[0], false);
  await settle();
  assert.deepEqual(windows.takeHanded(made[0]), [{ paths: ["/bench/a.bin"], atHand: false }]);
});

test("after a restore the tab the launch brought to the front has the focus, an app's tab too", async () => {
  const saved = {
    version: 1,
    windows: [
      { id: "t-one", window: 0 },
      { own: "notes", window: 0, selected: true },
    ],
  };
  const { made, windows } = harness({ saved });
  windows.launch();
  const notes = made.find((one) => one.launch.own === "notes");
  const dump = made.find((one) => one.launch.id === "t-one");
  assert.equal(notes.isSelectedTab(), true);
  let focused = 0;
  notes.on("focus", () => focused++);
  windows.setRestoring(dump, true);
  windows.restoreProgress(dump, standing("files", 0, 1));
  windows.restoreProgress(dump, standing("parts", 1, 1, { finished: true }));
  await settle();
  assert.equal(notes.isSelectedTab(), true, "the dump's tab not selected over it");
  assert.equal(focused, 1);
});

test("a window over the app that cannot be made, or whose page fails, holds nothing", async () => {
  const { made, windows, deps, menusHeld } = harness();
  windows.makeWindow();
  deps.restoreMaker = () => {
    throw new Error("no window");
  };
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  assert.equal(windows.restoreHeld(), false);
  assert.deepEqual(menusHeld, []);
  // Its page failing takes it down.
  let fail;
  deps.restoreMaker = (onFail) => {
    fail = onFail;
    deps.restoreMaker = undefined;
    return deps.showRestore();
  };
  windows.setRestoring(made[0], false);
  windows.setRestoring(made[0], true);
  windows.restoreProgress(made[0], standing("files", 0, 1));
  assert.equal(windows.restoreHeld(), true);
  fail();
  assert.equal(windows.restoreHeld(), false);
  await windows.restoreShown();
});
