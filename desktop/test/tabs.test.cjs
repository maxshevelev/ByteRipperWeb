// Tabs in the desktop shell (Design/DESKTOP_TABS.md, T1): which tab is selected after a close, the
// keys that step through them, and how a frame closes with its tabs.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const {
  makeFrames,
  memoryTabBar,
  tornOffFrame,
  frameLayout,
  selectedAfterClosing,
  cycled,
  tabStep,
  STRIP_HEIGHT,
  TOOLBAR_HEIGHT,
} = require("../tabs.cjs");

test("the strip takes the top of the frame and the selected page the rest", () => {
  assert.deepEqual(frameLayout(1200, 800), {
    head: { x: 0, y: 0, width: 1200, height: 0 },
    toolbar: { x: 0, y: 0, width: 1200, height: 0 },
    strip: { x: 0, y: 0, width: 1200, height: STRIP_HEIGHT },
    page: { x: 0, y: STRIP_HEIGHT, width: 1200, height: 800 - STRIP_HEIGHT },
  });
  assert.equal(frameLayout(1200, 10).page.height, 0);
});

test("down the window: the title bar, the toolbar, the strip, the page", () => {
  assert.deepEqual(frameLayout(1200, 800, 36, 32, 47), {
    head: { x: 0, y: 0, width: 1200, height: 32 },
    toolbar: { x: 0, y: 32, width: 1200, height: 47 },
    strip: { x: 0, y: 79, width: 1200, height: 36 },
    page: { x: 0, y: 115, width: 1200, height: 685 },
  });
});

test("closing another tab keeps the selection; closing the selected one hands it to the right", () => {
  assert.equal(selectedAfterClosing([1, 2, 3], 1, 3), 1);
  assert.equal(selectedAfterClosing([1, 2, 3], 2, 2), 3);
  // The last tab hands over to its left-hand neighbour.
  assert.equal(selectedAfterClosing([1, 2, 3], 3, 3), 2);
  assert.equal(selectedAfterClosing([1], 1, 1), undefined);
});

test("stepping through the tabs goes round the ends", () => {
  assert.equal(cycled([1, 2, 3], 3, 1), 1);
  assert.equal(cycled([1, 2, 3], 1, -1), 3);
  assert.equal(cycled([], undefined, 1), undefined);
});

test("Ctrl+Tab and Ctrl+Page Down step forward, with Shift and Page Up back; nothing else does", () => {
  const key = (key, more = {}) => ({ type: "keyDown", control: true, key, ...more });
  assert.equal(tabStep(key("Tab")), 1);
  assert.equal(tabStep(key("Tab", { shift: true })), -1);
  assert.equal(tabStep(key("PageDown")), 1);
  assert.equal(tabStep(key("PageUp")), -1);
  // Ctrl+1 is a tool's, Alt+Tab the system's, and a key going up is no step.
  assert.equal(tabStep(key("1")), undefined);
  assert.equal(tabStep(key("Tab", { alt: true })), undefined);
  assert.equal(tabStep({ ...key("Tab"), type: "keyUp" }), undefined);
  assert.equal(tabStep({ type: "keyDown", key: "Tab" }), undefined);
});

/** The window's toolbar, as main.cjs gives it. */
const TOOLBAR = { url: "app://byteripper/index.html?part=toolbar", preload: "toolbar-preload.cjs" };

/** Electron's windows and views, as far as the frames use them. */
function fakeElectron() {
  let nextId = 1;
  const handlers = new Map();
  const created = [];
  class FakeContents extends EventEmitter {
    constructor() {
      super();
      this.id = nextId++;
      this.destroyed = false;
      this.sent = [];
      /** What the page answers a close: leave, or stay. */
      this.asks = false;
      /** The scripts run in it. */
      this.scripts = [];
      /** Whether the page answers a close a moment later, as one asking its reader does. */
      this.later = false;
    }
    isDestroyed() {
      return this.destroyed;
    }
    getTitle() {
      return `Tab ${this.id}`;
    }
    send(channel, value) {
      this.sent.push([channel, value]);
    }
    /**
     * The keyboard to this page. Never while its window is behind another: on Windows that would
     * bring the window forward (`keyboardTo` in tabs.cjs), so every test holds the shell to it.
     */
    focus() {
      if (this.window !== undefined && !this.window.focused) {
        throw new Error("the keyboard moved to a view whose window is not in front");
      }
      this.focused = (this.focused ?? 0) + 1;
    }
    /** What the strip answers for the place a tab let go across it takes. */
    executeJavaScript(script) {
      this.scripts.push(script);
      return Promise.resolve(this.stripIndex);
    }
    loadFile() {
      return Promise.resolve();
    }
    loadURL() {
      return Promise.resolve();
    }
    setWindowOpenHandler() {}
    close(options) {
      if (this.later) {
        this.later = false;
        setImmediate(() => this.close(options));
        return;
      }
      if (options?.waitForBeforeUnload === true && this.asks) {
        let leaves = false;
        this.emit("will-prevent-unload", { preventDefault: () => (leaves = true) });
        if (!leaves) return;
      }
      // Told of as Electron tells it: a plain close says nothing to the page.
      this.pagehide = options?.waitForBeforeUnload === true;
      this.destroyed = true;
      this.emit("destroyed");
    }
  }
  class WebContentsView {
    constructor() {
      this.webContents = new FakeContents();
    }
    setBounds(bounds) {
      this.bounds = bounds;
    }
    setBackgroundColor(color) {
      this.ground = color;
    }
  }
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      created.push(this);
      this.destroyed = false;
      this.focused = true;
      this.children = [];
      this.contentView = {
        addChildView: (view, index) => {
          view.webContents.window = this;
          this.children = this.children.filter((one) => one !== view);
          if (index === undefined) this.children.push(view);
          else this.children.splice(index, 0, view);
        },
        removeChildView: (view) => {
          this.children = this.children.filter((one) => one !== view);
        },
      };
    }
    isDestroyed() {
      return this.destroyed;
    }
    isFocused() {
      return this.focused;
    }
    isMinimized() {
      return false;
    }
    isMaximized() {
      return false;
    }
    isFullScreen() {
      return false;
    }
    getBounds() {
      return { x: 10, y: 20, width: 1000, height: 740 };
    }
    getContentBounds() {
      return this.content ?? { x: 0, y: 0, width: 1000, height: 700 };
    }
    isVisible() {
      return true;
    }
    setTitle(title) {
      this.title = title;
    }
    setMenu(menu) {
      this.menu = menu;
    }
    setIgnoreMouseEvents() {}
    setBackgroundColor(color) {
      this.ground = color;
    }
    setBounds(bounds) {
      this.bounds = bounds;
    }
    setPosition(x, y) {
      this.position = [x, y];
    }
    loadURL() {
      return Promise.resolve();
    }
    showInactive() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    focus() {
      this.focused = true;
    }
    show() {}
    close() {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      this.emit("close", event);
      if (!event.defaultPrevented) this.destroy();
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    }
  }
  const ipcMain = { on: (channel, handler) => handlers.set(channel, handler) };
  return { BrowserWindow, WebContentsView, ipcMain, handlers, created };
}

function setUp(more = {}) {
  const electron = fakeElectron();
  const frames = makeFrames({
    ...electron,
    // The strip shown in a window of one tab too, as View ▸ Show Tab Bar leaves it: what the
    // tests of the strip draw on. The tests of the choice itself give their own.
    tabBar: memoryTabBar(true),
    ...more,
    frameOptions: (bounds) => ({ ...bounds }),
    strip: { file: "tabstrip.html", preload: "tabstrip-preload.cjs" },
    words: { newTab: "New Tab", closeTab: "Close Tab" },
  });
  let quits = 0;
  const changed = [];
  frames.connect({
    newTab: () => undefined,
    quit: () => quits++,
    tabsChanged: (frame) => changed.push(frame),
    mayClose: (one) => one.mayClose,
  });
  const page = (frame, after) => {
    const view = new electron.WebContentsView();
    // The page's own handler, as main.cjs's: a page that asks hears the reader stay.
    view.webContents.on("will-prevent-unload", (event) => {
      if (frames.agreed(view.webContents)) event.preventDefault();
      else frames.stayed(view.webContents);
    });
    return frames.attach(frame, view, after);
  };
  const counted = () => quits;
  counted.bump = () => quits++;
  return { electron, frames, page, quits: counted, changed };
}

test("a new tab goes after the one it is made beside, and is selected", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  const between = page(frame, first);
  assert.deepEqual(
    frame.tabs.map((one) => one.id),
    [first.id, between.id, second.id]
  );
  assert.equal(frame.selected, between);
  // Only the selected tab's view is in the frame, under the strip.
  assert.deepEqual(frame.window.children, [between.view, frame.strip]);
});

// The strip's `+`, and New Tab on a tab's menu, ask for the tab beside the tab they were pressed
// in front of, in their own window — not another window's.
// @upstream ByteRipperTests/MultiWindowTests.swift#MultiWindowTests.testTheTabBarsPlusButtonReachesTheWindowController
test("the strip's + asks its own window for a tab, beside the one selected there", () => {
  const { electron, frames, page } = setUp();
  const asked = [];
  frames.connect({ newTab: (beside) => asked.push(beside), quit: () => undefined });
  const one = frames.newFrame();
  const first = page(one);
  const other = frames.newFrame();
  const elsewhere = page(other);
  electron.handlers.get("strip:new")({ sender: one.strip.webContents });
  assert.deepEqual(asked, [first]);
  electron.handlers.get("strip:tabcommand")(
    { sender: other.strip.webContents },
    elsewhere.id,
    "new"
  );
  assert.deepEqual(asked, [first, elsewhere]);
});

test("a window's focus heard after it has lost the front does not take the front back", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const only = page(frame);
  let told = 0;
  only.on("focus", () => told++);
  const before = only.webContents.focused ?? 0;
  // Windows: the event arrives once another window is in front; focusing the page would
  // activate this window again.
  frame.window.focused = false;
  frame.window.emit("focus");
  assert.equal(only.webContents.focused ?? 0, before);
  assert.equal(told, 0);
  frame.window.focused = true;
  frame.window.emit("focus");
  assert.equal(only.webContents.focused, before + 1);
  assert.equal(told, 1);
});

test("closing the selected tab selects its right-hand neighbour; the last tab takes the frame", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  first.focus();
  assert.equal(await first.close(), true);
  assert.equal(frame.selected, second);
  assert.equal(await second.close(), true);
  assert.equal(frame.window.isDestroyed(), true);
});

test("a tab whose reader stays is kept, and so is its frame, until it is closed again", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const kept = page(frame);
  kept.webContents.asks = true;
  assert.equal(await kept.close(), false);
  assert.equal(kept.isDestroyed(), false);
  // Asked again, it asks again: leaving this time, it goes.
  kept.webContents.asks = false;
  assert.equal(await kept.close(), true);
  assert.equal(frame.window.isDestroyed(), true);
});

// Upstream: PanelDockTab.mayClose, asked in the page (windows.cjs).
test("a tab the app has asked goes without its page asking again, or stays", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const kept = page(frame);
  // `beforeunload` would let it go, were it asked.
  kept.mayClose = Promise.resolve(false);
  assert.equal(await kept.close(), false);
  assert.equal(kept.isDestroyed(), false);
  // And here it would not.
  kept.webContents.asks = true;
  kept.mayClose = Promise.resolve(true);
  assert.equal(await kept.close(), true);
  assert.equal(kept.webContents.isDestroyed(), true);
  assert.equal(frame.window.isDestroyed(), true);
});

test("a tab the app has asked goes once its page has heard that it goes, and is gone", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  page(frame);
  const one = page(frame);
  one.mayClose = Promise.resolve(true);
  let closed;
  one.on("closed", () => {
    closed = one.webContents.isDestroyed();
  });
  assert.equal(await one.close(), true);
  assert.equal(closed, true);
  assert.equal(one.webContents.pagehide, true, "what it holds back until it goes is written");
});

test("a tab let go hears that it goes, asks nothing, and is waited for", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const one = page(frame);
  one.webContents.asks = true;
  one.webContents.later = true;
  const gone = one.leave();
  assert.equal(one.isDestroyed(), false);
  await gone;
  assert.equal(one.webContents.pagehide, true);
  assert.equal(frame.window.isDestroyed(), true);
  await one.leave();
});

test("a tab whose question fails stays, and holds up no other close", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const one = page(frame);
  const other = page(frame);
  one.mayClose = Promise.reject(new Error("no answer"));
  assert.equal(await one.close(), false);
  assert.equal(one.isDestroyed(), false);
  assert.equal(await other.close(), true);
  one.mayClose = Promise.resolve(true);
  assert.equal(await one.close(), true);
});

test("a tab gone while the app was asking it is not closed again", async () => {
  const { frames, page } = setUp();
  const one = page(frames.newFrame());
  let answer;
  one.mayClose = new Promise((resolve) => {
    answer = resolve;
  });
  const closing = one.close();
  await new Promise((resolve) => setImmediate(resolve));
  one.destroy();
  const again = [];
  one.webContents.close = (options) => again.push(options);
  answer(undefined);
  assert.equal(await closing, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(again, []);
});

test("closing a frame closes its tabs in turn and stops at the first whose reader stays", async () => {
  const { frames, page } = setUp();
  const other = frames.newFrame();
  page(other);
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  second.webContents.asks = true;
  frame.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.isDestroyed(), true);
  assert.equal(second.isDestroyed(), false);
  assert.equal(frame.window.isDestroyed(), false);
});

test("closing the last frame is the quit", async () => {
  const { frames, page, quits } = setUp();
  const frame = frames.newFrame();
  page(frame);
  page(frame);
  frame.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits(), 1);
  assert.equal(frame.window.isDestroyed(), false);
});

// With an app tab open in another window, the last dump's window closes tab by tab, each asking
// about its own work, and the app runs on with the app tab; that window closed then is the quit.
// @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.quitsInsteadOfClosing
// @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.shouldClose
test("the last frame of dumps closes tab by tab while a frame of an app tab stays", async () => {
  const { frames, page, quits, electron } = setUp();
  // The annotations moved to a window of their own: no dump in it.
  const notesFrame = frames.newFrame();
  frames.attach(notesFrame, new electron.WebContentsView(), undefined, "notes");
  const frame = frames.newFrame();
  const dump = page(frame);
  dump.mayClose = Promise.resolve(true);
  frame.window.close();
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits(), 0, "not the quit: the app tab keeps the app running");
  assert.equal(dump.isDestroyed(), true, "asked, and gone");
  assert.equal(notesFrame.window.isDestroyed(), false);
  // The app tab's window is the last of all now: closing it is the quit, which keeps it.
  notesFrame.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits(), 1);
  assert.equal(notesFrame.window.isDestroyed(), false);
});

test("a frame of a dump and an app tab, the last of all, is the quit that keeps both", async () => {
  const { frames, page, quits, electron } = setUp();
  const frame = frames.newFrame();
  const dump = page(frame);
  frames.attach(frame, new electron.WebContentsView(), dump, "agent");
  frame.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits(), 1);
  assert.equal(dump.isDestroyed(), false);
});

test("two frames closed together: the second's close is the quit once the first has gone", async () => {
  const { frames, page, quits } = setUp();
  const first = frames.newFrame();
  // Its reader takes a moment to answer, so the second close is asked for meanwhile.
  page(first).webContents.later = true;
  const second = frames.newFrame();
  const kept = page(second);
  first.window.close();
  second.window.close();
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.window.isDestroyed(), true);
  // The last frame of dumps quits, keeping the workspace, rather than closing tab by tab.
  assert.equal(quits(), 1);
  assert.equal(kept.isDestroyed(), false);
});

test("two frames closed together: the first one staying, the second closes on its own", async () => {
  const { frames, page, quits } = setUp();
  const first = frames.newFrame();
  const staying = page(first).webContents;
  staying.asks = true;
  staying.later = true;
  const second = frames.newFrame();
  page(second);
  first.window.close();
  second.window.close();
  // A second ✕ on the first while it asks is the same close, not another question after it.
  first.window.close();
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.window.isDestroyed(), false);
  assert.equal(second.window.isDestroyed(), true);
  assert.equal(quits(), 0);
});

test("a tab's ✕ while a frame closes takes its turn: the last dump's close is the quit", async () => {
  const { frames, page, quits } = setUp();
  const first = frames.newFrame();
  page(first).webContents.later = true;
  const second = frames.newFrame();
  const last = page(second);
  // As windows.cjs has it: the last window of the workspace going is the quit.
  last.on("close", (event) => {
    if ([first, second].some((one) => one !== last.frame && !one.window.isDestroyed())) return;
    event.preventDefault();
    quits.bump();
  });
  first.window.close();
  const closed = last.close();
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.window.isDestroyed(), true);
  assert.equal(await closed, false, "kept, by the quit");
  assert.equal(last.isDestroyed(), false);
  assert.equal(quits(), 1);
});

test("a frame of the app's own tabs closes alone while a frame of dumps stays", async () => {
  const { frames, page, quits, electron } = setUp();
  page(frames.newFrame());
  const notesFrame = frames.newFrame();
  frames.attach(notesFrame, new electron.WebContentsView(), undefined, "notes");
  notesFrame.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(quits(), 0);
  assert.equal(notesFrame.window.isDestroyed(), true);
});

// File ▸ Close Window over a tab that holds no dump — the Agent, Intel CPUID Lookup, the Analysis
// Server, the Annotations — is the shell's own command over every tab (`runAppCommand`): the
// window and every tab beside it, each asked in the ordinary way.
// @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.closeEveryTab
// @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testCloseAndCloseWindowWorkOverEachTab
test("Close Window over an app tab closes every tab beside it, each asked", async () => {
  const { frames, page, quits, electron } = setUp();
  page(frames.newFrame());
  for (const kind of ["agent", "cpuid", "analysisServer", "notes"]) {
    const frame = frames.newFrame();
    const own = frames.attach(frame, new electron.WebContentsView(), undefined, kind);
    const dump = page(frame);
    dump.mayClose = Promise.resolve(true);
    frames.closeFrameOf(own);
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(own.isDestroyed(), true, kind);
    assert.equal(dump.isDestroyed(), true, `${kind}: the dump beside it, asked`);
    assert.equal(frame.window.isDestroyed(), true, kind);
  }
  // A tab whose reader stays keeps the window, as a dump's Close Window does.
  const frame = frames.newFrame();
  const own = frames.attach(frame, new electron.WebContentsView(), undefined, "agent");
  const dump = page(frame);
  dump.webContents.asks = true;
  frames.closeFrameOf(own);
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(dump.isDestroyed(), false);
  assert.equal(frame.window.isDestroyed(), false);
  assert.equal(quits(), 0);
});

test("a tab's close asks first whether the app goes with it", async () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const only = page(frame);
  only.on("close", (event) => event.preventDefault());
  assert.equal(await only.close(), false);
  assert.equal(only.isDestroyed(), false);
});

test("the strip hears the frame's tabs and which is selected", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  const [channel, state] = frame.strip.webContents.sent.at(-1);
  assert.equal(channel, "strip:state");
  assert.deepEqual(
    state.tabs.map((one) => one.id),
    [first.id, second.id]
  );
  assert.equal(state.selected, second.id);
  assert.equal(frame.window.title, `Tab ${second.id}`);
});

// A tab is labelled by its page's title — the name of its files — whether or not it is the one
// shown, and anew when the page names itself again; the window takes the title of the one shown.
// @upstream ByteRipperTests/MultiWindowTests.swift#MultiWindowTests.testATabIsLabelledByItsWindowsTitle
test("a tab is labelled by its page's title, shown or not", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const behind = page(frame);
  const shown = page(frame);
  behind.webContents.getTitle = () => "bios.bin";
  behind.webContents.emit("page-title-updated");
  const [, state] = frame.strip.webContents.sent.at(-1);
  assert.deepEqual(
    state.tabs.map((one) => one.title),
    ["bios.bin", `Tab ${shown.id}`]
  );
  assert.equal(frame.window.title, `Tab ${shown.id}`, "the window's title is the shown tab's");
  assert.equal(frame.tabs.length, 2);
});

test("the strip's choice selects a tab of its own frame only", () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  page(frame);
  const elsewhere = frames.newFrame();
  const stranger = page(elsewhere);
  const select = electron.handlers.get("strip:select");
  select({ sender: frame.strip.webContents }, stranger.id);
  assert.notEqual(frame.selected, stranger);
  select({ sender: frame.strip.webContents }, first.id);
  assert.equal(frame.selected, first);
});

test("a close asked for again while the page answers waits for the same answer", async () => {
  const { frames, page } = setUp();
  page(frames.newFrame());
  const frame = frames.newFrame();
  const first = page(frame);
  page(frame);
  // The page takes its time over beforeunload: two closes, one answer.
  first.webContents.close = () => {};
  const once = first.close();
  const again = first.close();
  assert.equal(once, again);
  first.webContents.destroyed = true;
  first.webContents.emit("destroyed");
  assert.equal(await once, true);
});

test("focusing the tab already selected still says it is in front", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const only = page(frame);
  let heard = 0;
  only.on("focus", () => heard++);
  only.focus();
  assert.equal(heard, 1);
});

test("the strip takes a page's theme colours only as plain CSS colours, all of them", () => {
  const { stripColors } = require("../tabs.cjs");
  const theme = {
    strip: "#141417",
    tab: "#26262b",
    border: "#37373e",
    text: "#ececee",
    muted: "rgb(160 160 168)",
  };
  assert.deepEqual(stripColors(theme), theme);
  assert.equal(stripColors({ ...theme, tab: "url(x)" }), undefined);
  assert.equal(stripColors({ ...theme, text: "red; background: url(x)" }), undefined);
  assert.equal(stripColors({ strip: "#000" }), undefined);
  assert.equal(stripColors(null), undefined);
});

const LIGHT = {
  strip: "#e0e0e3",
  tab: "#fefefe",
  tabHover: "#fefefe",
  surface: "#ffffff",
  border: "#d6d6da",
  text: "#1b1b1f",
  muted: "#6a6a73",
};
const DARK = {
  strip: "#0d0d10",
  tab: "#323235",
  tabHover: "#323235",
  surface: "#1b1b1f",
  border: "#37373e",
  text: "#ececee",
  muted: "#a0a0a8",
};

/** The colours `frame`'s strip was last told. */
const stripTold = (frame) =>
  frame.strip.webContents.sent.filter(([channel]) => channel === "strip:state").at(-1)[1].colors;

// A page out of its window hears the system's theme change only once it is shown again.
test("a tab left in the other theme comes forward in the one in force", () => {
  let dark = false;
  const { frames, page } = setUp({ isDark: () => dark });
  const frame = frames.newFrame();
  const files = page(frame);
  frames.setColors(files, LIGHT);
  const empty = page(frame);
  frames.setColors(empty, { ...LIGHT, tab: LIGHT.surface, empty: true });
  const front = page(frame);
  frames.setColors(front, LIGHT);
  dark = true;
  frames.themeChanged();
  // Only the page in front has heard.
  frames.setColors(front, DARK);
  files.show();
  assert.equal(stripTold(frame).strip, DARK.strip);
  assert.equal(stripTold(frame).tab, DARK.tabHover);
  assert.equal(frame.window.ground, DARK.tabHover);
  assert.equal(files.view.ground, DARK.surface);
  empty.show();
  assert.equal(stripTold(frame).tab, DARK.surface);
  assert.equal(frame.window.ground, DARK.surface);
});

test("the theme changed, every window takes it at once, whichever of its pages have heard", () => {
  let dark = false;
  const { frames, page } = setUp({ isDark: () => dark });
  const one = frames.newFrame();
  const other = frames.newFrame();
  const here = page(one);
  const there = page(other);
  frames.setColors(here, LIGHT);
  frames.setColors(there, LIGHT);
  dark = true;
  // The first time the theme is seen, the first page to say it speaks for every window.
  frames.setColors(here, DARK);
  assert.equal(stripTold(other).strip, DARK.strip);
  assert.equal(other.window.ground, DARK.tabHover);
  // And back to one seen before: on the change itself, no page having said a word.
  dark = false;
  frames.themeChanged();
  for (const frame of [one, other]) {
    assert.equal(stripTold(frame).strip, LIGHT.strip);
    assert.equal(frame.window.ground, LIGHT.tabHover);
  }
});

test("a theme changed while no page could hear it is the window's all the same", () => {
  let dark = false;
  const { palette } = require("../appearance.cjs");
  const { frames, page } = setUp({ isDark: () => dark, palette });
  const frame = frames.newFrame();
  const only = page(frame);
  frames.setColors(only, LIGHT);
  dark = true;
  frames.themeChanged();
  assert.equal(stripTold(frame).strip, palette(true).strip);
  assert.equal(frame.window.ground, palette(true).tab);
  assert.equal(only.view.ground, palette(true).surface);
});

test("the strip takes a raised panel's edges only as numbers, its right past its left", () => {
  const { panelShadow } = require("../tabs.cjs");
  assert.deepEqual(panelShadow({ left: 16.4, right: 900, top: 31.6 }), {
    left: 16,
    right: 900,
    top: 32,
  });
  assert.equal(panelShadow(null), undefined);
  assert.equal(panelShadow({ left: 0, right: 10 }), undefined);
  assert.equal(panelShadow({ left: 10, right: 10, top: 0 }), undefined);
  assert.equal(panelShadow({ left: "0", right: 10, top: 0 }), undefined);
  assert.equal(panelShadow({ left: 0, right: Number.POSITIVE_INFINITY, top: 0 }), undefined);
});

// Design/DESKTOP_TABS.md, T3: tabs between frames and along the strip.
test("Move Tab to New Window carries the tab, alive, into a frame of its own", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  let moved = 0;
  second.on("move", () => moved++);
  frames.moveToNewWindow(second);
  assert.notEqual(second.frame, frame);
  assert.equal(second.isDestroyed(), false);
  assert.deepEqual(second.frame.tabs, [second]);
  assert.deepEqual(frame.tabs, [first]);
  assert.equal(frame.selected, first);
  assert.ok(second.frame.window.children.includes(second.view));
  assert.ok(!frame.window.children.includes(second.view));
  assert.ok(moved > 0, "the workspace hears the tab's place changed");
  // A frame of one tab is a window of its own already.
  const before = frames.frames().length;
  frames.moveToNewWindow(first);
  assert.equal(frames.frames().length, before);
});

// @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.keepOwnSize
// @upstream ByteRipperTests/CPUIDLookupWindowTests.swift#CPUIDLookupWindowTests.testTakenOutTheTabTakesTheWindowsOwnSize
test("an app tab taken out into a window takes the size its own window last had", () => {
  const { electron, frames, page } = setUp();
  const kept = new Map([["agent", { width: 720, height: 600 }]]);
  const keeps = [];
  frames.connect({
    newTab: () => undefined,
    quit: () => undefined,
    ownSize: {
      read: (kind) => kept.get(kind),
      keep: (kind, bounds) => keeps.push([kind, bounds.width, bounds.height]),
    },
  });
  const frame = frames.newFrame();
  const dump = page(frame);
  const agent = frames.attach(frame, new electron.WebContentsView(), dump, "agent");
  // A window of several tabs resized gives no tab a size of its own.
  frame.window.emit("resized");
  assert.deepEqual(keeps, []);

  frames.moveToNewWindow(agent);
  const options = agent.frame.window.options;
  assert.deepEqual([options.width, options.height], [720, 600], "its own size, not the dumps'");
  assert.notEqual(agent.frame, frame);
  // Standing alone, resized by hand: that is its own size from now on.
  agent.frame.window.emit("resized");
  assert.deepEqual(keeps, [["agent", 1000, 740]]);
  // Moved, it keeps the place with the size that is its own, not the window's of the moment; a
  // window of several tabs moved keeps nothing.
  agent.frame.window.emit("moved");
  frame.window.emit("moved");
  assert.deepEqual(keeps.slice(1), [["agent", 720, 600]]);

  // A dump's tab taken out keeps the window's size.
  const second = page(frame);
  frames.moveToNewWindow(second);
  assert.equal(second.frame.window.options.width, 1000);
});

test("Merge All Windows gathers every frame's tabs after the frame's own, and closes the rest", () => {
  const { frames, page } = setUp();
  const one = frames.newFrame();
  const a = page(one);
  const two = frames.newFrame();
  const b = page(two);
  const c = page(two);
  const three = frames.newFrame();
  const d = page(three);
  frames.mergeAll(a);
  assert.deepEqual(one.tabs, [a, b, c, d]);
  assert.equal(one.selected, a);
  assert.equal(two.window.isDestroyed(), true);
  assert.equal(three.window.isDestroyed(), true);
  for (const tab of [b, c, d]) assert.equal(tab.isDestroyed(), false);
  assert.equal(frames.canMerge(), false);
});

test("a tab dragged along the strip takes its new place, and only within its own frame", () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  const a = page(frame);
  const b = page(frame);
  const c = page(frame);
  const move = electron.handlers.get("strip:move");
  move({ sender: frame.strip.webContents }, c.id, 0);
  assert.deepEqual(frame.tabs, [c, a, b]);
  assert.equal(c.tabIndex(), 0);
  move({ sender: frame.strip.webContents }, a.id, 99);
  assert.deepEqual(frame.tabs, [c, b, a]);
  const elsewhere = frames.newFrame();
  const stranger = page(elsewhere);
  move({ sender: frame.strip.webContents }, stranger.id, 0);
  assert.deepEqual(frame.tabs, [c, b, a]);
});

test("a merge leaves alone a frame whose tab is asking, and closing it never closes a tab moved away", async () => {
  const { frames, page } = setUp();
  const front = frames.newFrame();
  const here = page(front);
  const closing = frames.newFrame();
  const asking = page(closing);
  const other = page(closing);
  // The first tab's page takes its time over its question.
  asking.webContents.close = () => {};
  closing.window.close();
  await new Promise((resolve) => setImmediate(resolve));
  frames.mergeAll(here);
  assert.deepEqual(front.tabs, [here], "the closing frame is not merged");
  frames.moveTab(asking, front);
  assert.equal(asking.frame, closing, "a tab asking is not carried");
  // Carried away by hand, the other tab is not closed when the frame's close goes on.
  frames.moveTab(other, front);
  asking.webContents.destroyed = true;
  asking.webContents.emit("destroyed");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(other.isDestroyed(), false);
  assert.equal(other.frame, front);
});

test("a page gone with its dialog up holds the strip no more", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  const one = page(frame);
  frames.setModal(one, true);
  one.webContents.emit("render-process-gone");
  assert.equal(frames.held(one), false);
  assert.equal(frame.strip.webContents.sent.at(-1)[1].modal, false);
});

test("a dialog up in the selected tab holds the strip, the tab keys and the tab commands", () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  const first = page(frame);
  const second = page(frame);
  frames.setModal(second, true);
  assert.equal(frame.strip.webContents.sent.at(-1)[1].modal, true);
  electron.handlers.get("strip:select")({ sender: frame.strip.webContents }, first.id);
  assert.equal(frame.selected, second);
  const key = { preventDefault() {} };
  second.webContents.emit("before-input-event", key, {
    type: "keyDown",
    control: true,
    key: "Tab",
  });
  assert.equal(frame.selected, second);
  const other = frames.newFrame();
  const elsewhere = page(other);
  frames.mergeAll(elsewhere);
  assert.deepEqual(frame.tabs, [first, second], "a held window is not merged away");
  frames.setModal(second, false);
  electron.handlers.get("strip:select")({ sender: frame.strip.webContents }, first.id);
  assert.equal(frame.selected, first);
});

test("a tab let go on a strip goes in at its place; let go elsewhere it opens a window there", async () => {
  const { electron, frames, page } = setUp();
  const one = frames.newFrame();
  const a = page(one);
  const b = page(one);
  const two = frames.newFrame();
  const c = page(two);
  const d = page(two);
  two.window.content = { x: 2000, y: 100, width: 800, height: 600 };
  two.strip.webContents.stripIndex = 1;
  const drop = electron.handlers.get("strip:drop");
  // Under the other window's strip, not on it: a window of its own instead.
  const count = frames.frames().length;
  drop({ sender: one.strip.webContents }, b.id, 2100, 100 + STRIP_HEIGHT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames.frames().length, count + 1);
  frames.moveTab(b, one);
  drop({ sender: one.strip.webContents }, b.id, 2100, 110);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(b.frame, two);
  assert.deepEqual(two.tabs, [c, b, d]);
  assert.equal(two.selected, b);
  assert.deepEqual(one.tabs, [a]);
  // Off every strip: a window of its own, under the pointer.
  const before = frames.frames().length;
  drop({ sender: two.strip.webContents }, d.id, 500, 900);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames.frames().length, before + 1);
  assert.deepEqual(d.frame.tabs, [d]);
  assert.equal(d.isDestroyed(), false);
  // A window of one tab let go off every strip stays as it is.
  const alone = frames.frames().length;
  drop({ sender: d.frame.strip.webContents }, d.id, 500, 900);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames.frames().length, alone);
  // Its strip let go on another window's: the window goes, the tab joins.
  drop({ sender: one.strip.webContents }, a.id, 2100, 110);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a.frame, two);
  assert.equal(one.window.isDestroyed(), true);
});

test("of strips overlapping where a tab is let go, the window last in front takes it", async () => {
  const { electron, frames, page } = setUp();
  const one = frames.newFrame();
  const a = page(one);
  page(one);
  const back = frames.newFrame();
  page(back);
  const front = frames.newFrame();
  page(front);
  for (const frame of [back, front])
    frame.window.content = { x: 2000, y: 100, width: 800, height: 600 };
  back.window.emit("focus");
  front.window.emit("focus");
  electron.handlers.get("strip:drop")({ sender: one.strip.webContents }, a.id, 2100, 110);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a.frame, front);
});

test("a tab is not carried into a window that began closing or put up a dialog while its strip answered", async () => {
  for (const meanwhile of [
    (into) => (into.closing = true),
    (into) => (into.selected.modal = true),
  ]) {
    const { electron, frames, page } = setUp();
    const one = frames.newFrame();
    const a = page(one);
    page(one);
    const two = frames.newFrame();
    page(two);
    two.window.content = { x: 2000, y: 100, width: 800, height: 600 };
    let answer;
    two.strip.webContents.executeJavaScript = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    electron.handlers.get("strip:drop")({ sender: one.strip.webContents }, a.id, 2100, 110);
    meanwhile(two);
    answer(0);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(a.frame, one);
  }
});

test("a window torn off keeps the source's normal size and stays within the work area", () => {
  const source = {
    getBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    getNormalBounds: () => ({ x: 100, y: 100, width: 1000, height: 700 }),
    getContentBounds: () => ({ x: 0, y: 30, width: 1920, height: 1050 }),
  };
  const area = { x: 0, y: 25, width: 1920, height: 1050 };
  assert.deepEqual(tornOffFrame(source, { x: 500, y: 5 }, area), {
    x: 440,
    y: 25,
    width: 1000,
    height: 700,
  });
  const corner = tornOffFrame(source, { x: 1900, y: 1070 }, area);
  assert.equal(corner.x + corner.width, 1920);
  assert.equal(corner.y + corner.height, 1075);
});

/** A tab of `frame` taken hold of and pulled off its strip, as the strip reports it. */
async function pullOut(electron, frame, page) {
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:lift")(
    sender,
    true,
    page.id,
    { x: 0, y: 5, width: 200, height: 29 },
    {
      x: 10,
      y: 10,
    }
  );
  electron.handlers.get("strip:out")(sender, true);
  await new Promise((resolve) => setImmediate(resolve));
}

test("the picture of a tab pulled out goes when its frame closes, its strip reloads, or the app is left", async () => {
  for (const end of ["closed", "reload", "blur", "dialog"]) {
    const { electron, frames, page } = setUp({ cursor: () => ({ x: 400, y: 400 }) });
    const frame = frames.newFrame();
    page(frame);
    const b = page(frame);
    await pullOut(electron, frame, b);
    assert.equal(frame.lifted, true);
    const ghosts = () => electron.created.filter((one) => one.options.alwaysOnTop === true);
    assert.equal(ghosts().length, 1);
    assert.equal(ghosts()[0].visible, true);
    if (end === "closed") frame.window.destroy();
    if (end === "reload") frame.strip.webContents.emit("did-finish-load");
    if (end === "blur") frame.window.emit("blur");
    if (end === "dialog") frames.setModal(frame.selected, true);
    assert.equal(ghosts()[0].visible, false, end);
    if (end !== "closed") {
      assert.equal(frame.lifted, false, end);
      assert.deepEqual(frame.strip.bounds, frameLayout(1000, 700).strip, end);
      assert.ok(
        frame.strip.webContents.sent.some(([channel]) => channel === "strip:cancel"),
        end
      );
    }
  }
});

test("a press and a pull along the strip shows no picture, and one window serves every drag", async () => {
  const { electron, frames, page } = setUp({ cursor: () => ({ x: 400, y: 400 }) });
  const frame = frames.newFrame();
  const a = page(frame);
  const b = page(frame);
  const sender = { sender: frame.strip.webContents };
  const ghosts = () => electron.created.filter((one) => one.options.alwaysOnTop === true);
  electron.handlers.get("strip:lift")(sender, true, a.id, { x: 0, y: 5, width: 200, height: 29 });
  electron.handlers.get("strip:lift")(sender, false);
  assert.ok(ghosts().every((one) => one.visible !== true));
  await pullOut(electron, frame, b);
  electron.handlers.get("strip:lift")(sender, false);
  await pullOut(electron, frame, a);
  assert.equal(ghosts().length, 1);
  // Another frame's strip says nothing about this drag.
  const other = frames.newFrame();
  page(other);
  electron.handlers.get("strip:out")({ sender: other.strip.webContents }, false);
  assert.equal(ghosts()[0].visible, true);
  electron.handlers.get("strip:lift")(sender, false);
  assert.equal(ghosts()[0].visible, false);
});

test("a drag along the strip ends when the app is left, the picture never shown", () => {
  const { electron, frames, page } = setUp({ cursor: () => ({ x: 400, y: 400 }) });
  const frame = frames.newFrame();
  const a = page(frame);
  page(frame);
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:lift")(sender, true, a.id, { x: 0, y: 5, width: 200, height: 29 });
  frame.window.emit("blur");
  assert.equal(frame.lifted, false);
  assert.ok(frame.strip.webContents.sent.some(([channel]) => channel === "strip:cancel"));
});

test("a tab let go back on its strip is told its picture is gone, and a move refused redraws it", () => {
  const { electron, frames, page } = setUp({ cursor: () => ({ x: 400, y: 400 }) });
  const frame = frames.newFrame();
  const a = page(frame);
  page(frame);
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:out")(sender, false);
  assert.equal(frame.strip.webContents.sent.at(-1)[0], "strip:landed");
  electron.handlers.get("strip:move")(sender, a.id, frame.tabs.indexOf(a));
  assert.equal(frame.strip.webContents.sent.at(-1)[0], "strip:state");
});

test("a tab of a window of one let go off every strip is drawn back on its strip", async () => {
  const { electron, frames, page } = setUp({ cursor: () => ({ x: 4000, y: 4000 }) });
  const frame = frames.newFrame();
  const a = page(frame);
  frame.strip.webContents.sent.length = 0;
  electron.handlers.get("strip:drop")({ sender: frame.strip.webContents }, a.id, 4000, 4000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frame.tabs.length, 1);
  assert.equal(frame.strip.webContents.sent.at(-1)?.[0], "strip:state");
});

test("the strip is one height at its own zoom, whatever another window's strip is at", () => {
  const { electron, frames, page } = setUp();
  const one = frames.newFrame();
  page(one);
  const two = frames.newFrame();
  page(two);
  // Nothing a strip's page sends changes it.
  assert.equal(electron.handlers.get("strip:height"), undefined);
  one.strip.webContents.getZoomFactor = () => 1.45;
  frames.setZoom(2);
  assert.equal(one.strip.bounds.height, 53);
  assert.equal(two.strip.bounds.height, STRIP_HEIGHT);
});

test("a drop that fails half way draws the tab back on its strip", async () => {
  const { electron, frames, page } = setUp({
    cursor: () => {
      throw new Error("no cursor");
    },
  });
  const frame = frames.newFrame();
  const a = page(frame);
  page(frame);
  frame.strip.webContents.sent.length = 0;
  electron.handlers.get("strip:drop")({ sender: frame.strip.webContents }, a.id, 10, 10);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frame.strip.webContents.sent.at(-1)?.[0], "strip:state");
});

test("TOOLBAR_HEIGHT is the height the toolbar's page holds its band to", () => {
  const css = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../../src/app/app.css"),
    "utf8"
  );
  assert.equal(TOOLBAR_HEIGHT, Number(css.match(/--shell-toolbar-height: (\d+)px;/)[1]));
});

test("STRIP_HEIGHT is the height the strip's measures add up to", () => {
  const html = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../tabstrip.html"),
    "utf8"
  );
  const px = (name) => Number(html.match(new RegExp(`--${name}: (\\d+)px;`))[1]);
  // The strip's top, then the tab: its card with a gap above and below.
  assert.equal(STRIP_HEIGHT, px("strip-top") + px("gap") + px("card-height") + px("gap"));
});

test("a tab brought forward under a drag keeps the page the drag came from under it, till the next", () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  const a = page(frame);
  const b = page(frame);
  const c = page(frame);
  a.show();
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:select")(sender, b.id, true);
  assert.equal(frame.selected, b);
  // The source under the new page, both under the strip.
  assert.deepEqual(frame.window.children.slice(0, 3), [a.view, b.view, frame.strip]);
  // Springing on to another keeps the drag's source still, and lets the page between go.
  electron.handlers.get("strip:select")(sender, c.id, true);
  assert.deepEqual(frame.window.children.slice(0, 3), [a.view, c.view, frame.strip]);
  assert.ok(!frame.window.children.includes(b.view));
  electron.handlers.get("strip:select")(sender, a.id);
  assert.equal(frame.selected, a);
  assert.ok(!frame.window.children.includes(b.view));
  assert.ok(!frame.window.children.includes(c.view));
  assert.equal(frame.window.children.filter((one) => one === a.view).length, 1);
});

test("a strip loaded again with a tab's menu open no longer lies over the window", () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  page(frame);
  electron.handlers.get("strip:spread")({ sender: frame.strip.webContents }, true);
  assert.equal(frame.strip.bounds.height, frame.window.getContentBounds().height);
  frame.strip.webContents.emit("did-finish-load");
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT);
  electron.handlers.get("strip:spread")({ sender: frame.strip.webContents }, true);
  frame.strip.webContents.emit("render-process-gone");
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT);
});

test("a titled frame's strip draws the selected tab's menu, and an item chosen there runs", () => {
  const { electron, frames, page } = setUp({ titled: true, titleHeight: 32 });
  const frame = frames.newFrame();
  const a = page(frame);
  const ran = [];
  const menu = {
    items: [
      {
        label: "&File",
        type: "submenu",
        submenu: {
          items: [
            { label: "New Tab", accelerator: "CmdOrCtrl+T", click: (...args) => ran.push(args) },
            { type: "separator", label: "" },
            { label: "Close", enabled: false, click: () => ran.push("closed") },
          ],
        },
      },
    ],
  };
  a.setMenu(menu);
  const state = frame.strip.webContents.sent
    .filter(([channel]) => channel === "strip:state")
    .at(-1)[1];
  assert.equal(state.titled, true);
  assert.equal(state.menu[0].label, "&File");
  assert.equal(state.menu[0].submenu[0].accelerator, "CmdOrCtrl+T");
  assert.equal(state.menu[0].submenu[2].enabled, false);
  const run = electron.handlers.get("strip:run");
  // Only the title bar runs the menu: the strip's word is not taken.
  run({ sender: frame.strip.webContents }, [0, 0]);
  const sender = { sender: frame.head.webContents };
  run(sender, [0, 2]);
  run(sender, [0, 1]);
  run(sender, [0]);
  run(sender, ["x"]);
  assert.equal(ran.length, 0);
  run(sender, [0, 0]);
  assert.equal(ran.length, 1);
  assert.equal(ran[0][1], frame.window);
  // A list dropped down: the title bar over the window, then back; the strip cannot.
  const head = { sender: frame.head.webContents };
  electron.handlers.get("strip:cover")({ sender: frame.strip.webContents }, true);
  assert.equal(frame.head.bounds.height, 32);
  electron.handlers.get("strip:cover")(head, true);
  assert.equal(frame.head.bounds.height, 700);
  electron.handlers.get("strip:cover")(head, false);
  assert.equal(frame.head.bounds.height, 32);
});

test("in a titled frame Alt alone, F10 and Alt with a menu's access key take the keyboard to the menu", () => {
  const { frames, page } = setUp({ titled: true, titleHeight: 32 });
  const frame = frames.newFrame();
  const a = page(frame);
  a.setMenu({
    items: [
      { label: "&File", type: "submenu", submenu: { items: [] } },
      { label: "Edit", type: "submenu", submenu: { items: [] } },
      { label: "Bookmarks", type: "submenu", submenu: { items: [] } },
    ],
  });
  const keys = () =>
    frame.head.webContents.sent.filter(([channel]) => channel === "strip:menukeys");
  const press = (input) => {
    let prevented = false;
    a.view.webContents.emit(
      "before-input-event",
      { preventDefault: () => (prevented = true) },
      input
    );
    return prevented;
  };
  // Alt alone, pressed and let go.
  press({ type: "keyDown", key: "Alt", alt: true });
  press({ type: "keyUp", key: "Alt", alt: false });
  assert.deepEqual(keys().at(-1), ["strip:menukeys", null]);
  // Alt as part of a chord is not.
  press({ type: "keyDown", key: "Alt", alt: true });
  press({ type: "keyDown", key: "ArrowLeft", code: "ArrowLeft", alt: true });
  press({ type: "keyUp", key: "Alt" });
  assert.equal(keys().length, 1);
  assert.equal(press({ type: "keyDown", key: "F10", code: "F10" }), true);
  assert.equal(keys().length, 2);
  // Alt+E: Edit's first letter; Alt+B: Bookmarks'; Alt+Q: no menu, left to the page.
  assert.equal(press({ type: "keyDown", key: "e", code: "KeyE", alt: true }), true);
  assert.deepEqual(keys().at(-1), ["strip:menukeys", 1]);
  press({ type: "keyDown", key: "b", code: "KeyB", alt: true });
  assert.deepEqual(keys().at(-1), ["strip:menukeys", 2]);
  assert.equal(press({ type: "keyDown", key: "q", code: "KeyQ", alt: true }), false);
});

test("a menu's access keys: the letter after & first, then each item's first letter not taken", () => {
  const { frames, page } = setUp({ titled: true, titleHeight: 32 });
  const frame = frames.newFrame();
  const a = page(frame);
  a.setMenu({
    items: [
      { label: "Save", type: "normal" },
      { label: "Sa&ve As", type: "normal" },
      { label: "Select", type: "normal" },
      { label: "", type: "separator" },
      { label: "Fish && Chips", type: "normal" },
    ],
  });
  const menu = frame.strip.webContents.sent
    .filter(([channel]) => channel === "strip:state")
    .at(-1)[1].menu;
  assert.deepEqual(
    menu.map((one) => [one.text, one.access]),
    [
      ["Save", "s"],
      ["Save As", "v"],
      ["Select", "e"],
      ["", undefined],
      ["Fish & Chips", "f"],
    ]
  );
});

test("the window's toolbar lies between the title bar and the strip, the page under the strip", () => {
  const { frames } = setUp({ titled: true, titleHeight: 32, toolbar: TOOLBAR });
  const frame = frames.newFrame();
  assert.deepEqual(frame.bar.bounds, { x: 0, y: 32, width: 1000, height: 43 });
  assert.deepEqual(frame.strip.bounds, { x: 0, y: 75, width: 1000, height: STRIP_HEIGHT });
  // Over the strip, under the title bar: a list from either hangs over what is below it.
  assert.deepEqual(frame.window.children, [frame.strip, frame.bar, frame.head]);
});

test("the toolbar shows the selected tab's state; a new tab shows the last one, disabled, and its own page at once", () => {
  const { frames, page } = setUp({ toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const state = { items: [{ id: "goTo", key: "goTo0", disabled: false }] };
  frames.setToolbarState(a, state);
  assert.deepEqual(frame.bar.webContents.sent.at(-1), ["bar:state", state]);
  const b = page(frame);
  assert.equal(frame.selected, b);
  assert.ok(!frame.window.children.includes(a.view));
  assert.ok(frame.window.children.includes(b.view));
  const [channel, shown] = frame.bar.webContents.sent.at(-1);
  assert.equal(channel, "bar:state");
  assert.equal(shown.inert, true);
  assert.equal(shown.items[0].disabled, true);
  a.show();
  assert.deepEqual(frame.bar.webContents.sent.at(-1), ["bar:state", state]);
});

test("a dialog up in the selected tab holds the toolbar under its shade, and lets it go after", () => {
  const { frames, page } = setUp({ toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const state = { items: [{ id: "goTo", key: "goTo0", disabled: false }] };
  frames.setToolbarState(a, state);
  frames.setModal(a, true);
  assert.deepEqual(frame.bar.webContents.sent.at(-1), ["bar:state", { ...state, modal: true }]);
  frames.setModal(a, false);
  assert.deepEqual(frame.bar.webContents.sent.at(-1), ["bar:state", state]);
});

test("a panel raised in the selected tab casts its shadow on the strip and the toolbar, each from its own top", () => {
  const { frames, page } = setUp({ toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const shadowOf = (view, channel) =>
    view.webContents.sent.filter(([sent]) => sent === channel).at(-1)?.[1];
  frames.setShadow(a, { left: 16, right: 900, top: 30 });
  // The page stands under the toolbar (43) and the strip (36): the panel's top is that far below
  // each view's own.
  assert.deepEqual(shadowOf(frame.strip, "strip:shadow"), { left: 16, right: 900, top: 66 });
  assert.deepEqual(shadowOf(frame.bar, "bar:shadow"), { left: 16, right: 900, top: 109 });
  // Another tab chosen, with no panel up: the shadow goes.
  page(frame);
  assert.equal(shadowOf(frame.strip, "strip:shadow"), null);
  assert.equal(shadowOf(frame.bar, "bar:shadow"), null);
  a.show();
  assert.deepEqual(shadowOf(frame.strip, "strip:shadow"), { left: 16, right: 900, top: 66 });
});

test("the toolbar is one height at its zoom, whatever its page says", () => {
  const { electron, frames, page } = setUp({ toolbar: TOOLBAR });
  const one = frames.newFrame();
  page(one);
  // Nothing a toolbar's page sends changes it.
  assert.equal(electron.handlers.get("bar:height"), undefined);
  assert.equal(one.bar.bounds.height, 43);
  one.bar.webContents.getZoomFactor = () => 1.1;
  frames.setZoom(1);
  assert.equal(one.bar.bounds.height, 48);
  assert.equal(one.strip.bounds.y, 48);
});

test("a toolbar told its state before it listened is told again once it does", () => {
  const { electron, frames, page } = setUp({ toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const state = { items: [{ id: "goTo", key: "goTo0", disabled: false }] };
  frames.setToolbarState(a, state);
  frame.bar.webContents.sent.length = 0;
  electron.handlers.get("bar:ready")({ sender: frame.bar.webContents });
  assert.deepEqual(frame.bar.webContents.sent.at(-1), ["bar:state", state]);
  // Nobody else's page can ask for it.
  electron.handlers.get("bar:ready")({ sender: a.view.webContents });
  assert.equal(frame.bar.webContents.sent.length, 1);
});

test("a toolbar command runs in the selected tab; a list dropped from it covers the window", () => {
  const { electron, frames, page } = setUp({ toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const sender = { sender: frame.bar.webContents };
  // Nothing for a tab that has not said its toolbar: the one shown is another's, inert.
  electron.handlers.get("bar:run")(sender, "wordSize", "4");
  assert.equal(a.webContents.scripts.length, 0);
  frames.setToolbarState(a, { items: [] });
  electron.handlers.get("bar:run")(sender, "wordSize", "4");
  assert.match(a.webContents.scripts.at(-1), /__byteripperToolbarCommand\?\.\("wordSize", "4"\)/);
  // Nothing that is not a command's name, and nothing from anywhere but the toolbar.
  electron.handlers.get("bar:run")(sender, "x); alert(1", undefined);
  electron.handlers.get("bar:run")({ sender: frame.strip.webContents }, "goTo");
  assert.equal(a.webContents.scripts.length, 1);
  electron.handlers.get("bar:cover")(sender, true);
  assert.deepEqual(frame.bar.bounds, { x: 0, y: 0, width: 1000, height: 700 });
  electron.handlers.get("bar:cover")(sender, false);
  assert.equal(frame.bar.bounds.height, 43);
});

test("a tab torn off opens its window with the pointer on its strip, wherever the strip lies", () => {
  const source = {
    getNormalBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
    getBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
    getContentBounds: () => ({ x: 0, y: 30, width: 1000, height: 670 }),
  };
  const high = tornOffFrame(source, { x: 500, y: 400 }, undefined, 36, 0);
  const low = tornOffFrame(source, { x: 500, y: 400 }, undefined, 36, 75);
  assert.equal(high.y - low.y, 75);
});

test("a strip being dragged stays where the drag began, whatever lays the frame out meanwhile", () => {
  const { electron, frames, page } = setUp({ titled: true, titleHeight: 32, toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const a = page(frame);
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:lift")(sender, true, a.id, { x: 0, y: 0, width: 200, height: 29 });
  // The zoom changed meanwhile: the toolbar grows, the strip being dragged stays.
  frame.bar.webContents.getZoomFactor = () => 1.4;
  frames.setZoom(2);
  assert.equal(frame.strip.bounds.y, 75);
  electron.handlers.get("strip:lift")(sender, false);
  assert.equal(frame.strip.bounds.y, 93);
  // The title bar cannot lift the strip.
  electron.handlers.get("strip:lift")({ sender: frame.head.webContents }, true, a.id);
  assert.equal(frame.lifted, false);
});

test("a frame's title bar closes with it", () => {
  const { frames, page } = setUp({ titled: true, titleHeight: 32 });
  const frame = frames.newFrame();
  page(frame);
  frame.window.destroy();
  assert.equal(frame.head.webContents.isDestroyed(), true);
});

test("a tab's menu is the strip's own: it spreads the strip over the window and runs its commands", async () => {
  const { electron, frames, page } = setUp();
  const frame = frames.newFrame();
  const a = page(frame);
  const sender = { sender: frame.strip.webContents };
  electron.handlers.get("strip:spread")(sender, true);
  assert.ok(frame.strip.bounds.height > 36);
  electron.handlers.get("strip:spread")(sender, false);
  assert.equal(frame.strip.bounds.height, 36);
  page(frame);
  electron.handlers.get("strip:tabcommand")(sender, a.id, "close");
  // A tab's close takes its turn among the closes (`closeFrame`).
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frame.tabs.includes(a), false);
});

test("the app's zoom is every strip's: set on each and told to it", () => {
  const { frames, page } = setUp();
  const frame = frames.newFrame();
  page(frame);
  let level;
  frame.strip.webContents.setZoomLevel = (one) => {
    level = one;
  };
  frames.setZoom(1.5);
  assert.equal(level, 1.5);
});

// View ▸ Show Tab Bar, as AppKit's window tabbing has it (measured on macOS 15, 2026-12-09): a
// window of one tab has no strip until it is shown there, the choice is the app's for windows to
// come and for a window left with one tab, and a window of several tabs always shows it.
// @upstream-differs AppKit's `toggleTabBar:`, which upstream takes from the system
test("a window of one tab hides its strip until View ▸ Show Tab Bar shows it", () => {
  const tabBar = memoryTabBar();
  const { frames, page, changed } = setUp({ tabBar, toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const first = page(frame);
  assert.equal(frame.strip.bounds.height, 0);
  assert.equal(first.view.bounds.y, TOOLBAR_HEIGHT, "the page right under the toolbar");
  assert.deepEqual(frames.tabBarOf(first), { shown: false, enabled: true });

  const second = page(frame);
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT, "several tabs always show it");
  assert.deepEqual(frames.tabBarOf(second), { shown: true, enabled: false });
  frames.toggleTabBar(second);
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT, "nor can it be hidden there");
  assert.ok(changed.includes(frame), "the menus are told");

  second.destroy();
  assert.equal(frame.strip.bounds.height, 0, "left with one tab, hidden again");
  frames.toggleTabBar(first);
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT);
  assert.equal(tabBar.shows(), true, "the choice is the app's");

  const other = frames.newFrame();
  page(other);
  assert.equal(other.strip.bounds.height, STRIP_HEIGHT, "a new window takes the choice");
  frames.toggleTabBar(other.tabs[0]);
  assert.equal(other.strip.bounds.height, 0);
  assert.equal(frame.strip.bounds.height, STRIP_HEIGHT, "a window already open keeps its own");
  page(frame).destroy();
  assert.equal(frame.strip.bounds.height, 0, "left with one tab, it takes the latest choice");
});

test("an app tab alone with its strip hidden says its name in the toolbar", () => {
  const { frames, electron } = setUp({ tabBar: memoryTabBar(), toolbar: TOOLBAR });
  const frame = frames.newFrame();
  const view = new electron.WebContentsView();
  const notes = frames.attach(frame, view, undefined, "notes");
  frames.setToolbarState(notes, { items: [] });
  const told = () =>
    frame.bar.webContents.sent.filter(([channel]) => channel === "bar:state").at(-1)[1];
  assert.deepEqual(told().title, { text: notes.webContents.getTitle(), own: "notes" });
  frames.toggleTabBar(notes);
  assert.equal(told().title, undefined, "the strip says it");
});

test("a tab let go over the toolbar of a window without a strip joins that window", async () => {
  const { frames, page } = setUp({
    tabBar: memoryTabBar(),
    toolbar: TOOLBAR,
    cursor: () => ({ x: 50, y: 20 }),
  });
  const into = frames.newFrame();
  page(into);
  const from = frames.newFrame();
  page(from);
  const carried = page(from);
  from.window.content = { x: 2000, y: 0, width: 1000, height: 700 };
  into.strip.webContents.stripIndex = 1;
  assert.equal(await frames.dropTab(carried, { x: 50, y: 20 }), true);
  assert.equal(carried.frame, into);
  assert.equal(into.strip.bounds.height, STRIP_HEIGHT, "two tabs show the strip");
});
