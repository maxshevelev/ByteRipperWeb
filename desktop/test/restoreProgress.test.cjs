// The restore of every tab taken together for the one window over the app (restoreProgress.cjs).
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { combine, standingOf, track } = require("../restoreProgress.cjs");

const told = (step, done, total, more = {}) =>
  standingOf({
    step,
    done,
    total,
    fraction: total > 0 ? done / total : 0,
    item: "",
    finished: false,
    ...more,
  });

test("a page's word is taken only as a restore's", () => {
  assert.equal(standingOf(null), undefined);
  assert.equal(standingOf({ ...told("files", 0, 1), step: "elsewhere" }), undefined);
  assert.equal(standingOf({ ...told("files", 0, 1), done: 2 }), undefined);
  assert.equal(standingOf({ ...told("files", 0, 1), item: "x".repeat(1001) }), undefined);
  assert.equal(standingOf({ ...told("files", 0, 1), fraction: 2 }), undefined);
  assert.deepEqual(standingOf({ ...told("files", 0, 1), extra: "dropped" }), told("files", 0, 1));
});

test("the step is the last tab's, counted over every tab, and never goes back", () => {
  let one = track(undefined, told("files", 0, 1), 1);
  one = track(one, told("parts", 1, 2, { item: "part.bin" }), 3);
  const two = track(undefined, told("files", 0, 1, { item: "dump.bin" }), 2);
  assert.deepEqual(combine([one, two]), {
    step: "files",
    done: 1,
    total: 2,
    fraction: 0.5,
    item: "dump.bin",
  });
  // A step gone past counts whole, a tab still at it counts as far as it has got.
  assert.equal(combine([one, two], 2).step, "parts");
  assert.deepEqual(combine([one, two], 2), {
    step: "parts",
    done: 1,
    total: 2,
    fraction: 0.5,
    item: "part.bin",
  });
  one = track(one, told("parts", 2, 2, { finished: true }), 4);
  assert.equal(
    combine([one, { ...two, finished: true }]),
    undefined,
    "the windows' step is the shell's"
  );
});

test("bytes are weighed by each tab's", () => {
  const one = track(undefined, told("changes", 0, 0, { bytes: 300, fraction: 1 }), 1);
  const two = track(undefined, told("changes", 0, 0, { bytes: 100, fraction: 0 }), 2);
  assert.equal(combine([one, two]).fraction, 0.75);
});

// A stand-in for Electron's windows: what the window over the app does to them and to itself.
function fakeElectron() {
  const { EventEmitter } = require("node:events");
  const all = [];
  class Win extends EventEmitter {
    constructor(options = {}) {
      super();
      this.options = options;
      this.enabled = true;
      this.visible = false;
      this.destroyed = false;
      this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), {
        send: (channel, state) => this.sent.push([channel, state]),
        getZoomFactor: () => this.zoom ?? 1,
        setWindowOpenHandler: (handler) => {
          this.openHandler = handler;
        },
      });
      all.push(this);
    }
    static getAllWindows() {
      return all.filter((one) => !one.destroyed);
    }
    setAlwaysOnTop(on, level) {
      this.onTop = [on, level];
    }
    getContentSize() {
      return this.size ?? [this.options.width, this.options.height];
    }
    setContentSize(...size) {
      this.size = size;
    }
    center() {
      this.centred = (this.centred ?? 0) + 1;
    }
    isDestroyed() {
      return this.destroyed;
    }
    isEnabled() {
      return this.enabled;
    }
    setEnabled(on) {
      this.enabled = on;
    }
    isVisible() {
      return this.visible;
    }
    show() {
      this.visible = true;
    }
    destroy() {
      this.destroyed = true;
    }
    loadURL(url) {
      this.url = url;
      return Promise.resolve();
    }
  }
  const app = new EventEmitter();
  const ipcMain = new EventEmitter();
  return { Win, app, ipcMain };
}

// @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.holdTheApp
// @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.close
test("the window over the app holds every other until it goes, and shows once its page is drawn", () => {
  const { restoreWindow } = require("../restoreProgress.cjs");
  const { Win, app, ipcMain } = fakeElectron();
  const tab = new Win();
  const alreadyHeld = new Win();
  alreadyHeld.enabled = false;
  let quits = 0;
  const shown = restoreWindow({
    platform: "win32",
    BrowserWindow: Win,
    app,
    ipcMain,
    url: "app://x/index.html?part=restore",
    preload: "/p.cjs",
    background: "#fff",
    onQuit: () => quits++,
  });
  const popup = Win.getAllWindows().at(-1);
  assert.equal(popup.options.webPreferences.sandbox, true);
  assert.equal(popup.options.webPreferences.nodeIntegration, false);
  assert.deepEqual(popup.onTop, [true, "modal-panel"]);
  assert.equal(tab.enabled, false);
  // Not shown before its page asks: an empty plate otherwise.
  assert.equal(popup.visible, false);
  shown.update({ step: "files", done: 0, total: 1, fraction: 0, item: "" });
  ipcMain.emit("restore:ready", { sender: tab.webContents });
  assert.equal(popup.visible, false);
  ipcMain.emit("restore:ready", { sender: popup.webContents });
  assert.equal(popup.visible, true);
  assert.deepEqual(popup.sent.at(-1)[0], "restore:state");
  assert.deepEqual(popup.openHandler(), { action: "deny" });
  // A window made meanwhile is held too.
  const later = new Win();
  app.emit("browser-window-created", {}, later);
  assert.equal(later.enabled, false);
  // Its system close quits, as a quit goes on past it.
  let prevented = false;
  popup.emit("close", { preventDefault: () => (prevented = true) });
  assert.equal(prevented, true);
  assert.equal(quits, 1);
  shown.close();
  assert.equal(popup.destroyed, true);
  assert.equal(tab.enabled, true);
  assert.equal(later.enabled, true);
  // What was held before it stays held.
  assert.equal(alreadyHeld.enabled, false);
  assert.equal(app.listenerCount("browser-window-created"), 0);
  assert.equal(ipcMain.listenerCount("restore:ready"), 0);
});

// The page is drawn at the app's zoom: a window of a fixed size cut its last line off.
test("the window over the app is as large as its page at the app's zoom", () => {
  const { restoreWindow } = require("../restoreProgress.cjs");
  const { Win, app, ipcMain } = fakeElectron();
  const tab = new Win();
  const shown = restoreWindow({
    platform: "win32",
    BrowserWindow: Win,
    app,
    ipcMain,
    url: "u",
    preload: "p",
  });
  const popup = Win.getAllWindows().at(-1);
  const fit = (height, sender = popup.webContents) =>
    ipcMain.emit("restore:fit", { sender }, height);
  fit(210);
  assert.equal(popup.centred, undefined, "it stands as it is");
  popup.zoom = 1.2;
  fit(210);
  assert.deepEqual(popup.getContentSize(), [591, 252]);
  assert.equal(popup.centred, 1);
  for (const height of [0, -1, Number.NaN, 1e6, "300", undefined]) fit(height);
  fit(300, tab.webContents);
  assert.deepEqual(popup.getContentSize(), [591, 252]);
  shown.close();
  assert.equal(ipcMain.listenerCount("restore:fit"), 0);
});

test("a window whose page does not load, goes or does not draw itself is given up", async () => {
  const { restoreWindow } = require("../restoreProgress.cjs");
  for (const end of ["fail", "gone", "late"]) {
    const { Win, app, ipcMain } = fakeElectron();
    new Win();
    let failed = 0;
    const shown = restoreWindow({
      platform: "win32",
      BrowserWindow: Win,
      app,
      ipcMain,
      url: "app://x/index.html?part=restore",
      preload: "/p.cjs",
      background: "#fff",
      onFail: () => failed++,
      readyMs: 20,
    });
    const popup = Win.getAllWindows().at(-1);
    if (end === "fail") popup.webContents.emit("did-fail-load");
    if (end === "gone") popup.webContents.emit("render-process-gone");
    if (end === "late") await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(failed >= 1, end);
    shown.close();
  }
  // Drawn in time, it is not given up.
  const { Win, app, ipcMain } = fakeElectron();
  let failed = 0;
  restoreWindow({
    platform: "win32",
    BrowserWindow: Win,
    app,
    ipcMain,
    url: "u",
    preload: "p",
    onFail: () => failed++,
    readyMs: 20,
  });
  ipcMain.emit("restore:ready", { sender: Win.getAllWindows().at(-1).webContents });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(failed, 0);
});

test("the others are free before the window over the app is destroyed", () => {
  const { restoreWindow } = require("../restoreProgress.cjs");
  const { Win, app, ipcMain } = fakeElectron();
  const tab = new Win();
  const shown = restoreWindow({
    platform: "win32",
    BrowserWindow: Win,
    app,
    ipcMain,
    url: "u",
    preload: "p",
  });
  const popup = Win.getAllWindows().at(-1);
  let tabFreeAtDestroy;
  const destroy = popup.destroy.bind(popup);
  popup.destroy = () => {
    tabFreeAtDestroy = tab.enabled;
    destroy();
  };
  shown.close();
  assert.equal(tabFreeAtDestroy, true);
});

// A disabled window has a half-seen sheet hung below its title bar on macOS.
test("on macOS every other window is held under a clear one of its own size", () => {
  const { restoreWindow } = require("../restoreProgress.cjs");
  const { Win, app, ipcMain } = fakeElectron();
  const glasses = [];
  class Glass {
    constructor(options) {
      this.options = options;
      this.shown = 0;
      this.destroyed = false;
      glasses.push(this);
    }
    static getAllWindows() {
      return Win.getAllWindows();
    }
    setIgnoreMouseEvents(on) {
      this.ignores = on;
    }
    setBounds(bounds) {
      this.bounds = bounds;
    }
    showInactive() {
      this.shown += 1;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const windowAt = (bounds, visible) => {
    const events = new EventEmitter();
    return Object.assign(new Win(), {
      visible,
      place: bounds,
      getBounds() {
        return this.place;
      },
      setFocusable(on) {
        this.focusable = on;
      },
      events,
      on: events.on.bind(events),
      removeListener: events.removeListener.bind(events),
    });
  };
  const seen = windowAt({ x: 10, y: 20, width: 800, height: 600 }, true);
  const unseen = windowAt({ x: 0, y: 0, width: 400, height: 300 }, false);
  const shown = restoreWindow({
    BrowserWindow: Win,
    BaseWindow: Glass,
    app,
    ipcMain,
    url: "u",
    preload: "p",
    platform: "darwin",
  });
  assert.equal(glasses.length, 2);
  assert.deepEqual(
    glasses.map((one) => [one.options.parent, one.options.transparent, one.ignores, one.shown]),
    [
      [seen, true, false, 1],
      [unseen, true, false, 0],
    ]
  );
  assert.deepEqual(glasses[0].bounds, seen.place);
  assert.deepEqual([seen.enabled, seen.focusable, unseen.focusable], [true, false, false]);
  // The windows are placed while the restore runs.
  seen.place = { x: 50, y: 60, width: 900, height: 700 };
  seen.events.emit("resize");
  assert.deepEqual(glasses[0].bounds, seen.place);
  unseen.events.emit("show");
  assert.equal(glasses[1].shown, 1);

  shown.close();
  assert.ok(glasses.every((one) => one.destroyed));
  assert.deepEqual([seen.focusable, unseen.focusable], [true, true]);
  assert.deepEqual(
    ["show", "resize", "move"].map((name) => seen.events.listenerCount(name)),
    [0, 0, 0]
  );
});
