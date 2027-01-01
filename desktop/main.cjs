// ByteRipper for Windows: the web edition in a window of its own.
//
// The page is served from a scheme of the app's own, `app://byteripper/`,
// registered as standard and secure. Both matter: a secure context is what
// the page's File System Access, its private storage (OPFS, which Duplicate
// needs) and the Cache API (yesterday's databases) all require, and a
// standard scheme is what gives the page an origin of its own for IndexedDB.
// `file://` would give neither.
const {
  app,
  BaseWindow,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
  WebContentsView,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const agent = require("./agent.cjs");
const codeAnalysis = require("./codeAnalysis.cjs");
const restoreProgress = require("./restoreProgress.cjs");
const updates = require("./update.cjs");
const appWindows = require("./windows.cjs");
const projects = require("./projects.cjs");
const { makeFrames } = require("./tabs.cjs");
const { SCHEMES, ground, palette, schemeStore } = require("./appearance.cjs");
const { checkedShape, checkedState, firstShape, menuTemplate } = require("./appMenu.cjs");
const hostDisk = require("./hostDisk.cjs");
const { pathsOfCommandLine, handedFilesBatch } = require("./handedFiles.cjs");
const { restrictedPathAnswer } = require("./fileAccess.cjs");
const { restoreCopies } = require("./beforeRestore.cjs");

const SCHEME = "app";
const HOST = "byteripper";
/** The web build is made for GitHub Pages, under this subdirectory. */
const BASE = "/ByteRipperWeb/";
const WEB_ROOT = path.join(__dirname, "web");
/** Zoom levels are logarithmic: 0.5 is a step of about 10 %, and −3…5 is 58…250 %. */
const LEAVE_PROMPT = {
  en: {
    leave: "Leave",
    stay: "Stay",
    message: "Close with unsaved changes?",
    detail: "The changes you made will be lost.",
  },
  ru: {
    leave: "Выйти",
    stay: "Остаться",
    message: "Закрыть без сохранения изменений?",
    detail: "Внесённые изменения будут потеряны.",
  },
  de: {
    leave: "Verlassen",
    stay: "Bleiben",
    message: "Mit ungesicherten Änderungen schließen?",
    detail: "Ihre Änderungen gehen verloren.",
  },
  uk: {
    leave: "Вийти",
    stay: "Залишитися",
    message: "Закрити з незбереженими змінами?",
    detail: "Внесені зміни буде втрачено.",
  },
};
/** The tab strip's words, in the system's language: upstream's New Tab, and the tab's ✕. */
const STRIP_WORDS = {
  en: {
    lang: "en",
    newTab: "New Tab",
    closeTab: "Close Tab",
    moveTab: "Move Tab to New Window",
    mergeAll: "Merge All Windows",
    showTabBar: "Show Tab Bar",
    hideTabBar: "Hide Tab Bar",
    restore: "Restore",
    minimize: "Minimize",
    maximize: "Maximize",
    close: "Close",
  },
  ru: {
    lang: "ru",
    newTab: "Новая вкладка",
    closeTab: "Закрыть вкладку",
    moveTab: "Переместить вкладку в новое окно",
    mergeAll: "Объединить все окна",
    showTabBar: "Показать панель вкладок",
    hideTabBar: "Скрыть панель вкладок",
    restore: "Восстановить",
    minimize: "Свернуть",
    maximize: "Развернуть",
    close: "Закрыть",
  },
  de: {
    lang: "de",
    newTab: "Neuer Tab",
    closeTab: "Tab schließen",
    moveTab: "Tab in neues Fenster bewegen",
    mergeAll: "Alle Fenster zusammenführen",
    showTabBar: "Tableiste einblenden",
    hideTabBar: "Tableiste ausblenden",
    restore: "Wiederherstellen",
    minimize: "Minimieren",
    maximize: "Maximieren",
    close: "Schließen",
  },
  uk: {
    lang: "uk",
    newTab: "Нова вкладка",
    closeTab: "Закрити вкладку",
    moveTab: "Перемістити вкладку в нове вікно",
    mergeAll: "Об’єднати всі вікна",
    showTabBar: "Показати панель вкладок",
    hideTabBar: "Сховати панель вкладок",
    restore: "Відновити",
    minimize: "Згорнути",
    maximize: "Розгорнути",
    close: "Закрити",
  },
};
/** The strip's words: the system's language until a page says which the app is set to. */
let stripWords = STRIP_WORDS.en;
const ZOOM_STEP = 0.5;
const ZOOM_MIN = -3;
const ZOOM_MAX = 5;

/** Where the zoom is kept between runs: beside the profile's other state. */
const zoomFile = () => path.join(app.getPath("userData"), "zoom.json");
const clampZoom = (level) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, level));

/**
 * Whether a window of one tab shows its strip (View ▸ Show Tab Bar), as last chosen in any window:
 * kept between runs beside the zoom, as AppKit keeps it in the app's defaults
 * (`NSWindowTabbingShoudShowTabBarKey`). Hidden until chosen.
 *
 * @upstream-differs AppKit's window tabbing keeps it, which upstream leaves to the system
 */
const tabBarFile = () => path.join(app.getPath("userData"), "tabbar.json");
const tabBarStore = (() => {
  let shown;
  return {
    shows() {
      if (shown === undefined) {
        try {
          shown = JSON.parse(fs.readFileSync(tabBarFile(), "utf8")).shown === true;
        } catch {
          shown = false;
        }
      }
      return shown;
    },
    keep(value) {
      shown = value === true;
      try {
        fs.writeFileSync(tabBarFile(), JSON.stringify({ shown }));
      } catch {
        // A choice not kept is the hidden strip again at the next start.
      }
    },
  };
})();

/** The app's theme as last chosen, beside the zoom: every page's first paint is in it. */
const schemeKept = schemeStore(() => path.join(app.getPath("userData"), "appearance.json"));

/** The zoom the last run ended with, or 100 % when there is none to trust. */
function savedZoom() {
  try {
    const { level } = JSON.parse(fs.readFileSync(zoomFile(), "utf8"));
    return Number.isFinite(level) ? clampZoom(level) : 0;
  } catch {
    return 0;
  }
}

/** Kept as it is chosen, so a run that ends any way at all still has it. */
function rememberZoom(level) {
  try {
    fs.writeFileSync(zoomFile(), JSON.stringify({ level }));
  } catch {
    // A zoom that is not remembered is a zoom the reader sets again.
  }
}

// `npm start` runs Electron from the source tree, and a build made earlier may
// be open at the same time. Two processes on one profile fight over its locked
// databases — Chromium then says "Failed to reset the quota database" and takes
// a long time to start — so a development run keeps a profile of its own.
if (!app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "ByteRipper-dev"));
}

// One process, however often the app is launched (Design/DESKTOP_WINDOWS.md): a second launch
// hands itself to the first — which brings its window in front forward — and goes. Two processes
// on one profile would fight over its databases, and the Web Locks that keep one workspace and one
// project to one window do not reach from one process into another. The lock is the profile's,
// so it is taken after the development run has picked its own.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

/**
 * Whether an address is the app's own page — `app://byteripper/…`, or a `blob:`
 * it made. Only that page is given the bridge's answers, the permissions and
 * the window: anything else that ended up in the window would otherwise be
 * handed every permission and an installer.
 */
function isApp(address) {
  try {
    const url = new URL(String(address).replace(/^blob:/, ""));
    return url.protocol === `${SCHEME}:` && url.host === HOST;
  } catch {
    return false;
  }
}

/** Whether an IPC message came from the app's own page, in its own frame. */
function fromApp(event) {
  return isApp(event.senderFrame?.url);
}

/** The file under `web/` a request names, or nothing for a path outside it. */
function fileFor(requestUrl) {
  const { pathname } = new URL(requestUrl);
  const relative = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname.slice(1);
  const file = path.normalize(path.join(WEB_ROOT, decodeURIComponent(relative) || "index.html"));
  return file.startsWith(WEB_ROOT) ? file : undefined;
}

/**
 * The launch height: the standard 900, or the screen's usable height when that is less. Only
 * the screen bounds it — the three-quarters cap of an earlier port is gone, as upstream's
 * (`bd20f98`), since the landing screen is what decides how tall a launch window wants to
 * be.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.maxLaunchHeight
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.launchHeight
 */
function launchHeight(standard) {
  return Math.min(standard, screen.getPrimaryDisplay().workAreaSize.height);
}

/**
 * Where the workspace's structure is written — the windows front to back, each one's workspace id
 * and frame (Design/DESKTOP_WINDOWS.md, D2) — beside the profile, as upstream keeps its
 * `Workspace.json` in Application Support. Each window's tab is its page's own record.
 */
const structureFile = () => path.join(app.getPath("userData"), "Workspace", "Windows.json");

const structureStore = {
  read() {
    try {
      return JSON.parse(fs.readFileSync(structureFile(), "utf8"));
    } catch {
      return undefined;
    }
  },
  write(value) {
    const file = structureFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Whole or not at all: a quit half-way through a write leaves the last one.
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
    fs.renameSync(temporary, file);
  },
};

/** Where the app's own windows — the help, the annotations, the agent — last stood. */
const ownFramesFile = () => path.join(app.getPath("userData"), "Workspace", "OwnWindows.json");

const ownFramesStore = {
  read() {
    try {
      return JSON.parse(fs.readFileSync(ownFramesFile(), "utf8"));
    } catch {
      return undefined;
    }
  },
  write(value) {
    const file = ownFramesFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  },
};

/** The size each of the app's own windows opens at the first time, before it has a frame kept. */
const OWN_SIZES = {
  help: { width: 980, height: 760 },
  notes: { width: 760, height: 720 },
  agent: { width: 720, height: 720 },
  // Upstream's lookup window: 920 by 640 points.
  cpuid: { width: 920, height: 640 },
  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.init
  analysisServer: { width: 920, height: 640 },
};

/**
 * What a page may hand the app's own window to show — a help page's link, an annotation's id —
 * as plain data of a modest size, or nothing.
 */
function ownMessage(message) {
  if (message === undefined || message === null) return undefined;
  try {
    const text = JSON.stringify(message);
    return text.length <= 64 * 1024 ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** The projects opened lately, kept beside the structure. */
const recentProjects = projects.recentStore(() =>
  path.join(app.getPath("userData"), "Workspace", "RecentProjects.json")
);

/** What each window's page settles its workspace by, as its launch handed it. */
const launches = new WeakMap();

/** The words of each window's text-field menu, in its page's language, as the page handed them. */
const fieldMenus = new WeakMap();

/** Until the page has said, the field menu's words in English. */
const FIELD_MENU = { cut: "Cut", copy: "Copy", paste: "Paste", selectAll: "Select All" };

/**
 * A text field's right-click menu: Cut, Copy, Paste and Select All, the system's own editing
 * commands, each available as the field says it is. Electron brings a page no menu at all, and
 * the page leaves a field's right-click to whoever shows the standard one — the browser, or here.
 */
function showFieldMenu(window, params) {
  if (!params.isEditable) return;
  const words = fieldMenus.get(window.webContents) ?? FIELD_MENU;
  const can = params.editFlags;
  Menu.buildFromTemplate([
    { role: "cut", label: words.cut, enabled: can.canCut },
    { role: "copy", label: words.copy, enabled: can.canCopy },
    { role: "paste", label: words.paste, enabled: can.canPaste },
    { type: "separator" },
    { role: "selectAll", label: words.selectAll, enabled: can.canSelectAll },
  ]).popup({ window: owner(window) });
}

/** The app's tabs and their frames (Design/DESKTOP_TABS.md), once the app is ready. */
let frames;

/** The `BrowserWindow` a dialog or a menu goes over: a tab's frame, or the window itself. */
function owner(window) {
  return frames?.windowOf(window) ?? window;
}

/**
 * What an IPC message's page is to the windows: its tab, or the app's own window it is in. The
 * windows of the workspace are tabs (`tabs.cjs`); the help, the annotations, the agent and the
 * CPUID lookup stay windows of their own.
 */
function holderOf(contents) {
  const page = frames?.pageOf(contents);
  if (page !== undefined) return page;
  // Only a window whose own page this is: a tab's view also answers to its frame, and a tab on its
  // way out must not be taken for the frame.
  const window = BrowserWindow.fromWebContents(contents);
  return window?.webContents === contents ? window : null;
}

/** Where the agent service keeps the tools the pages last described (`agent.cjs`). */
const agentCatalogueFile = () => path.join(app.getPath("userData"), "agent-tools.json");

/** Where the app's menus are kept between runs (`appMenu.cjs`). */
const menuShapeFile = () => path.join(app.getPath("userData"), "menu-shape.json");

/** The app's menus: the last a page gave, kept from the last run, or the first ones. */
let menuShape;

/** Each page's word on its menu items; a page that has said nothing has its items greyed. */
const menuStates = new Map();

function loadMenuShape() {
  try {
    menuShape = checkedShape(JSON.parse(fs.readFileSync(menuShapeFile(), "utf8")));
  } catch {
    menuShape = undefined;
  }
  menuShape ??= firstShape();
}

/**
 * The app's commands the menu runs in the shell, for the page whose menu it is: they need no page,
 * and work over a tab that has not drawn yet.
 */
function runAppCommand(contents, name) {
  if (contents.isDestroyed()) return;
  const page = frames?.pageOf(contents);
  switch (name) {
    case "newWindow":
      windows.makeWindow();
      break;
    case "newTab":
      if (page === undefined) windows.makeWindow();
      else if (!frames.held(page)) windows.makeTab(page);
      break;
    case "closeWindow":
      if (page !== undefined) frames.closeFrameOf(page);
      else BrowserWindow.fromWebContents(contents)?.close();
      break;
    case "quit":
      void windows.quit();
      break;
    case "zoomIn":
      zoomBy(contents, 1);
      break;
    case "zoomOut":
      zoomBy(contents, -1);
      break;
    case "zoomReset":
      zoomBy(contents, 0);
      break;
    case "moveTab":
      if (page !== undefined) frames.moveToNewWindow(page);
      break;
    case "mergeAll":
      if (page !== undefined) frames.mergeAll(page);
      break;
    case "toggleTabBar":
      if (page !== undefined) frames.toggleTabBar(page);
      break;
  }
}

/** The window's page zoom one step in or out, or back to 100 % for 0, for every tab. */
function zoomBy(contents, step) {
  const level = clampZoom(step === 0 ? 0 : contents.getZoomLevel() + step * ZOOM_STEP);
  contents.setZoomLevel(level);
  rememberZoom(level);
  frames?.setZoom(level);
}

/** `contents`' menu bar: the app's menus as its page has them, in the window or tab it is. */
function showAppMenu(contents) {
  if (contents.isDestroyed()) {
    menuStates.delete(contents);
    return;
  }
  const holder = holderOf(contents);
  // Before the windows are up, a window being made: its menu follows once they are.
  if (!holder || windows === undefined || menuShape === undefined) return;
  const state = menuStates.get(contents) ?? checkedState(undefined);
  const template = menuTemplate(menuShape, state, {
    // Told to the page first, for the usage statistics: the command may close it.
    app: (name) => (_item, _window, event) => {
      void contents
        .executeJavaScript(
          `window.__byteripperAppCommand?.(${JSON.stringify(name)}, ${JSON.stringify(
            event?.triggeredByAccelerator === true ? "key" : "menu"
          )})`,
          true
        )
        .catch(() => {});
      runAppCommand(contents, name);
    },
    // View ▸ Show Tab Bar says Show or Hide as the tab's window stands, and is greyed in a window
    // of several tabs, as AppKit's is.
    stands: (name) => {
      if (name !== "toggleTabBar") return undefined;
      const bar = frames?.tabBarOf(frames.pageOf(contents));
      if (bar === undefined) return undefined;
      return {
        label: bar.shown ? stripWords.hideTabBar : stripWords.showTabBar,
        enabled: bar.enabled,
      };
    },
    // Clicked, or by the key the menu answers itself: the usage statistics tell the two apart.
    page: (id) => (_item, _window, event) =>
      void contents
        .executeJavaScript(
          `window.__byteripperMenuCommand?.(${JSON.stringify(id)}, ${JSON.stringify(
            event?.triggeredByAccelerator === true ? "key" : "menu"
          )})`,
          true
        )
        .catch(() => {}),
    // A dialog up in the window's tab holds the menus as it holds the strip and the toolbar, and
    // the window over the app while a restore runs holds every window's.
    held: windows.restoreHeld() || frames?.held(frames.pageOf(contents)) === true,
  });
  const options = state.options;
  // The page's words for the keyless menu's items, in the reader's language; the system's
  // English where the page sent none.
  const said = (label, fallback) => (typeof label === "string" && label !== "" ? label : fallback);
  // A Mac's first menu is the application's, whatever it is given. While a shortcut is being
  // typed in Settings (`keys: false`) it is the same menu without its keys — Hide, Hide Others
  // and Quit as plain items — so ⌘Q, ⌘H and ⌥⌘H reach the recorder rather than quitting or
  // hiding; the roles' own items would wear their keys whatever they were given.
  if (process.platform === "darwin")
    template.unshift(
      options.keys === false
        ? {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { label: said(options.appMenu?.hide, `Hide ${app.name}`), click: () => app.hide() },
              {
                label: said(options.appMenu?.hideOthers, "Hide Others"),
                click: () => Menu.sendActionToFirstResponder("hideOtherApplications:"),
              },
              { role: "unhide" },
              { type: "separator" },
              { label: said(options.appMenu?.quit, `Quit ${app.name}`), click: () => app.quit() },
            ],
          }
        : { role: "appMenu" }
    );
  windows.setMenu(holder, Menu.buildFromTemplate(template));
}

/** Asks over `window` whether to leave its unsaved work, in the system's language. */
function confirmLeave(window) {
  const words = LEAVE_PROMPT[app.getLocale().slice(0, 2)] ?? LEAVE_PROMPT.en;
  const choice = dialog.showMessageBoxSync(owner(window), {
    type: "warning",
    buttons: [words.leave, words.stay],
    defaultId: 1,
    cancelId: 1,
    message: words.message,
    detail: words.detail,
  });
  return choice === 0;
}

/** The options of a window of the app: at the bounds given, or the launch size. */
function windowOptions(bounds) {
  return {
    ...(bounds ?? { width: 1400, height: launchHeight(900) }),
    title: "ByteRipper",
    backgroundColor: ground(nativeTheme.shouldUseDarkColors),
  };
}

/**
 * The window's title bar is the strip's, with the menu in it (Design/DESKTOP_TABS.md, T7): on
 * Windows, and on a Mac only to debug it (`BYTERIPPER_TITLED=1`), whose own menu bar stays.
 */
const TITLED = process.platform !== "darwin" || process.env.BYTERIPPER_TITLED === "1";
/** The title row's height, which the system's window buttons over its right end take too. */
const TITLE_HEIGHT = 32;

/** A tab frame's window options: a window's, with the title bar handed to the strip when titled. */
function frameOptions(bounds) {
  if (!TITLED) return windowOptions(bounds);
  return {
    ...windowOptions(bounds),
    titleBarStyle: "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 12, y: 10 } }
      : {
          // The theme in force, until the strip says its own colours (`strip:overlay`).
          titleBarOverlay: {
            color: palette(nativeTheme.shouldUseDarkColors).strip,
            symbolColor: palette(nativeTheme.shouldUseDarkColors).text,
            height: TITLE_HEIGHT,
          },
        }),
  };
}

const PAGE_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  preload: path.join(__dirname, "preload.cjs"),
};

/**
 * The app's page in `contents`, with what keeps it the app's: links out go to the system's
 * browser, the field menu, the question about unsaved work over `window()`, its zoom, and the
 * launch it is to settle.
 */
function preparePage(contents, window, launch) {
  // A link out of the help — [[web:https://…]] — or out of a module's
  // description — http, https or mailto, as upstream's NSWorkspace opens —
  // opens in the system's browser or mail, never in a second app window.
  contents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:\/\/|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // The window shows the app and nothing else: a link that would take it away —
  // a file dropped on it, a page that sets `location` — goes nowhere, and a web
  // link goes to the system's browser as the help's links do.
  contents.on("will-navigate", (event, url) => {
    if (isApp(url)) return;
    event.preventDefault();
    if (url.startsWith("https://")) void shell.openExternal(url);
  });
  contents.on("will-redirect", (event, url) => {
    if (!isApp(url)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("context-menu", (_event, params) => showFieldMenu(window(), params));
  // A close asks in the page itself, panel by panel (`windows.cjs`, `mayClose`). What is left is a
  // page going some other way — loaded again — or holding something since it was asked: it arms
  // `beforeunload` while anything is unsaved. A browser asks the reader; Electron, given no
  // handler, silently keeps the page. So the shell asks, in the system's language, and lets it go
  // when the answer is to leave.
  contents.on("will-prevent-unload", (event) => {
    if (frames?.agreed(contents) === true) {
      event.preventDefault();
      return;
    }
    // A tab asks about its own work in front, not over whichever tab the frame shows.
    frames?.pageOf(contents)?.show();
    if (confirmLeave(window())) {
      event.preventDefault();
    } else {
      frames?.stayed(contents);
      windows.stays(window());
      updates.stayed();
    }
  });
  // Electron does not keep a page's zoom between runs. It is set again once the
  // page is up, which is when the zoom of its origin exists to be set.
  contents.once("did-finish-load", () => contents.setZoomLevel(savedZoom()));
  launches.set(contents, launch ?? { adopt: false });
  // The app's menu bar from the first frame, its page's items greyed until it says otherwise.
  menuStates.set(contents, checkedState(undefined));
  showAppMenu(contents);
  contents.once("destroyed", () => menuStates.delete(contents));
  void contents.loadURL(`${SCHEME}://${HOST}${BASE}index.html`);
}

/** The windows `createWindow` made, whose ground follows the theme as the frames' does. */
const ownWindows = new Set();

/** One of the app's own windows — the help, the annotations, the agent, the CPUID lookup. */
function createWindow(bounds, launch, shown = true) {
  const window = new BrowserWindow({
    ...windowOptions(bounds),
    show: shown,
    webPreferences: PAGE_PREFERENCES,
  });
  ownWindows.add(window);
  window.once("closed", () => ownWindows.delete(window));
  preparePage(window.webContents, () => window, launch);
  return window;
}

/**
 * A tab of the workspace (Design/DESKTOP_TABS.md): the page in a view of its own, in a frame of its
 * own at the bounds given — or, `beside` a tab, in that one's frame. An empty tab (New Tab, the
 * strip's `+`) and an app tab go after every tab there is, as a Mac's do; a tab made of what
 * `beside` handed over (Open in New Tab, a pane or panel dragged into a new tab) is its child and
 * goes right after it (the owner's decisions, 2026-12-09 and 2026-12-10).
 */
function createPage(bounds, launch, shown = true, beside = undefined, behind = false) {
  const view = new WebContentsView({ webPreferences: PAGE_PREFERENCES });
  // The theme's ground until the page paints its own, so a new tab does not flash white in a dark one.
  view.setBackgroundColor(ground(nativeTheme.shouldUseDarkColors));
  const frame =
    beside !== undefined && !beside.isDestroyed() ? beside.frame : frames.newFrame(bounds, shown);
  const child = launch?.handover !== undefined && beside?.frame === frame;
  const page = frames.attach(frame, view, child ? beside : frame.tabs.at(-1), launch?.own, behind);
  preparePage(view.webContents, () => page, launch);
  return page;
}

/** The app's windows, once the app is ready. */
let windows;
/** The agent service, once it is up. */
let agentService;

app.whenReady().then(() => {
  loadMenuShape();
  stripWords = STRIP_WORDS[app.getLocale().slice(0, 2)] ?? STRIP_WORDS.en;
  if (!primary) return;
  // Before any window: until a page has read the setting, each paints itself in the theme it is
  // told the system has, which is this.
  nativeTheme.themeSource = schemeKept.read();
  nativeTheme.on("updated", () => {
    frames.themeChanged();
    for (const window of ownWindows) {
      if (!window.isDestroyed()) window.setBackgroundColor(ground(nativeTheme.shouldUseDarkColors));
    }
  });
  frames = makeFrames({
    isDark: () => nativeTheme.shouldUseDarkColors,
    palette,
    BrowserWindow,
    WebContentsView,
    ipcMain,
    frameOptions,
    titled: TITLED,
    titleHeight: TITLE_HEIGHT,
    tabBar: tabBarStore,
    strip: {
      file: path.join(__dirname, "tabstrip.html"),
      preload: path.join(__dirname, "tabstrip-preload.cjs"),
    },
    // The window's one toolbar (T8): the app's page in its toolbar part.
    toolbar: {
      url: `${SCHEME}://${HOST}${BASE}index.html?part=toolbar`,
      preload: path.join(__dirname, "toolbar-preload.cjs"),
    },
    words: stripWords,
    // Move Tab to New Window cascades as New Window does, kept on the display.
    cascade: (bounds) =>
      appWindows.cascadeFrom(bounds, screen.getDisplayMatching(bounds).workArea) ?? bounds,
    // A tab let go is placed by the system's cursor, in the windows' own coordinates on every
    // display, and a window torn off is kept on the display it is let go on.
    cursor: () => screen.getCursorScreenPoint(),
    workAreaAt: (point) => screen.getDisplayNearestPoint(point).workArea,
  });
  frames.setZoom(savedZoom());
  /** The code-analysis client, once it is up. */
  let codeAnalysisShell;
  windows = appWindows.register({
    BrowserWindow,
    Menu,
    screen,
    app,
    create: createPage,
    store: structureStore,
    projects: { ...projects, recent: recentProjects },
    // A project is a folder: the system's own panel picks one, and gives its path.
    pickProjectToOpen: async (window) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(owner(window), {
        properties: ["openDirectory"],
      });
      return canceled ? undefined : filePaths[0];
    },
    pickProjectToSave: async (window, name) => {
      const { canceled, filePath } = await dialog.showSaveDialog(owner(window), {
        defaultPath: path.join(app.getPath("documents"), name),
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      return canceled || !filePath ? undefined : filePath;
    },
    confirmLeave: async (window) => confirmLeave(window),
    onGoing: (window, going) => agentService?.leaves(window.webContents, going),
    onStayed: () => updates.stayed(),
    createOwn: (kind, bounds, message, shown, beside, tabbed = false) => {
      const launch = {
        adopt: false,
        own: kind,
        ...(beside === undefined && !tabbed ? {} : { tab: true }),
        ...(message === undefined ? {} : { show: message }),
      };
      // Beside a tab: a tab of that one's frame, with no toolbar of its own (tabs.cjs, `own`).
      if (beside !== undefined) {
        return createPage(undefined, launch, shown, beside);
      }
      // A tab in a window of its own: one a workspace kept standing alone.
      if (tabbed) return createPage(bounds ?? OWN_SIZES[kind], launch, shown);
      return createWindow(bounds ?? OWN_SIZES[kind], launch, shown);
    },
    ownFrames: ownFramesStore,
    firstOwnSize: (kind) => OWN_SIZES[kind],
    offersAnalysisServer: () => codeAnalysisShell?.offersAnalysisServer(),
    // @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.show
    moveOwnTab: (tab, beside) => {
      if (beside.frame !== undefined && !frames.held(tab)) frames.moveTab(tab, beside.frame);
    },
    // The one window over the app while a restore runs: the app's page in its restore part, in the
    // app's language and theme, given nothing but how the restore stands.
    // @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow
    showRestore: (onFail) =>
      restoreProgress.restoreWindow({
        BrowserWindow,
        BaseWindow,
        app,
        ipcMain,
        url: `${SCHEME}://${HOST}${BASE}index.html?part=restore`,
        preload: path.join(__dirname, "restore-preload.cjs"),
        background: ground(nativeTheme.shouldUseDarkColors),
        onQuit: () => void windows.quit(),
        onFail,
      }),
    // The menus held while it is up, as a dialog in a tab holds its window's.
    onRestoreHeld: () => {
      for (const contents of menuStates.keys()) showAppMenu(contents);
    },
  });
  // Pages made while the windows were coming up get their menus now.
  for (const contents of menuStates.keys()) showAppMenu(contents);
  frames.connect({
    newTab: (beside) => windows.makeTab(beside),
    quit: () => windows.quit(),
    mayClose: (page) => windows.mayClose(page),
    ownSize: {
      read: (kind) => windows.ownSizeOf(kind),
      keep: (kind, bounds) => windows.keepOwnSize(kind, bounds),
    },
    // View ▸ Show Tab Bar reads as the window now stands, in the menu of each of its tabs.
    tabsChanged: (frame) => {
      for (const page of frame.tabs) {
        if (!page.webContents.isDestroyed() && menuStates.has(page.webContents)) {
          showAppMenu(page.webContents);
        }
      }
    },
  });
  protocol.handle(SCHEME, (request) => {
    const file = fileFor(request.url);
    if (file === undefined) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // What the page asks the browser for — opening and saving files, the
  // clipboard — is what the app is for, and there is no one else to ask. The
  // app's page, that is: nothing else is given anything.
  session.defaultSession.setPermissionRequestHandler((contents, _permission, grant, details) =>
    grant(isApp(details?.requestingUrl || contents.getURL()))
  );
  session.defaultSession.setPermissionCheckHandler((_contents, _permission, origin, details) =>
    isApp(details?.requestingUrl || origin)
  );
  // A folder Chromium keeps from pages — the Desktop itself, the home folder,
  // Windows, Program Files — chosen in a file picker. Chrome explains and
  // offers the picker again; Electron asks this event, and with no one
  // answering the picker never returns: it stays on the screen after Save, and
  // every picker after it is refused as "already active". The user chose the
  // folder in the system's own dialog, and the app writes only what it has
  // shown and been told to, so the app's page is let in, the way a program is.
  session.defaultSession.on("file-system-access-restricted", (_event, details, answer) =>
    answer(restrictedPathAnswer(details, isApp))
  );

  // Never Electron's default menu, which carries Reload — it would throw every open file away:
  // the app's own, in every window (`showAppMenu`), from what the last run kept.
  Menu.setApplicationMenu(null);

  // Whether this is a run from the source tree, which the page's usage statistics never count.
  ipcMain.on("app:development", (event) => {
    event.returnValue = !app.isPackaged;
  });

  // Whether a thing done once a launch — the usage statistics' settings — is still to be done: the
  // first window to ask does it, and every later one is told it is done.
  const doneThisLaunch = new Set();
  ipcMain.on("app:firstOfLaunch", (event, key) => {
    const first = typeof key === "string" && !doneThisLaunch.has(key);
    if (first) doneThisLaunch.add(key);
    event.returnValue = first;
  });

  // The app's menu bar (`appMenu.cjs`): the app's menus, the shell's, with each page's word on how
  // its items stand. A page's command runs in that page as a user gesture: Chromium shows a file
  // picker — Open…, Save As… — only to code handling one, and a message over IPC carries none.
  ipcMain.on("menu:shape", (event, given) => {
    if (!fromApp(event)) return;
    setMenuShape(checkedShape(given));
  });
  function setMenuShape(shape) {
    if (shape === undefined) return;
    const text = JSON.stringify(shape);
    if (text === JSON.stringify(menuShape)) return;
    menuShape = shape;
    try {
      fs.writeFileSync(menuShapeFile(), text);
    } catch {
      // Kept for this run only: the next start shows the first menus until a page speaks.
    }
    for (const contents of menuStates.keys()) showAppMenu(contents);
  }
  ipcMain.on("menu:state", (event, given) => {
    if (!fromApp(event)) return;
    menuStates.set(event.sender, checkedState(given));
    showAppMenu(event.sender);
  });

  // The View menu's zoom: the window's page zoom, which is the only zoom the
  // page has (Help ▸ Moving around). Chromium's own Ctrl+Plus/Minus went with
  // the default menu, so the menu answers them.
  ipcMain.on("menu:field", (event, labels) => {
    if (!fromApp(event)) return;
    const words = {};
    for (const key of Object.keys(FIELD_MENU)) {
      words[key] = typeof labels?.[key] === "string" ? labels[key] : FIELD_MENU[key];
    }
    fieldMenus.set(event.sender, words);
  });

  // Where a raised panel stands in the tab's page, for the strip to carry its shadow on.
  ipcMain.on("tabs:shadow", (event, edges) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) frames.setShadow(page, edges);
  });

  // The theme's colours for the tab strip, from the tab's page (Design/DESKTOP_TABS.md).
  ipcMain.on("tabs:colors", (event, colors) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    // The app's theme for what the system draws for it — a tab's menu, the window's buttons — which
    // otherwise follows the system's whatever the app is set to: one theme for the whole app.
    // Before the colours, which are taken for the theme in force.
    const scheme = colors?.scheme;
    if (SCHEMES.includes(scheme)) {
      schemeKept.keep(scheme);
      if (nativeTheme.themeSource !== scheme) nativeTheme.themeSource = scheme;
    }
    if (page !== undefined) frames.setColors(page, colors);
  });

  // The words of the strip and of a tab's menu, in the language the app is set to.
  ipcMain.on("tabs:words", (event, given) => {
    if (!fromApp(event) || given === null || typeof given !== "object") return;
    const words = {};
    for (const key of Object.keys(STRIP_WORDS.en)) {
      if (typeof given[key] !== "string" || given[key].length > 200) return;
      words[key] = given[key];
    }
    stripWords = words;
    frames.setWords(words);
  });

  // What the tab's toolbar shows: the window's one toolbar draws the selected tab's
  // (Design/DESKTOP_TABS.md, T8).
  ipcMain.on("tabs:toolbar-state", (event, state) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) frames.setToolbarState(page, state);
  });

  ipcMain.on("zoom", (event, step) => {
    if (!fromApp(event)) return;
    zoomBy(event.sender, step);
  });

  // File ▸ Exit: every window writes its last snapshot and asks about what it cannot keep, front
  // to back, and only then do they all go.
  ipcMain.on("quit", (event) => {
    if (fromApp(event)) void windows.quit();
  });
  // Which workspace a window's page is to be (D2): the one its launch restores, or a fresh one.
  ipcMain.on("window:launch", (event) => {
    event.returnValue = fromApp(event) ? (launches.get(event.sender) ?? { adopt: false }) : null;
  });
  // The page says which workspace it is, and whether it records it.
  ipcMain.on("workspace:hold", (event, id, restores, leftOut) => {
    if (!fromApp(event) || typeof id !== "string") return;
    const window = holderOf(event.sender);
    if (window) windows.hold(window, id, restores === true, leftOut === true);
  });
  // A window's workspace, copied before its restore reads it, and its word on how the restore
  // went: the launch's copies stay while a restore has not opened everything.
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreWorkspace
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
  let copies;
  const restoreCopiesOfLaunch = () => {
    copies ??= restoreCopies(path.dirname(structureFile()));
    return copies;
  };
  ipcMain.handle("workspace:copy-before-restore", (event, id, workspace) =>
    fromApp(event) ? restoreCopiesOfLaunch().copy(id, workspace) : undefined
  );
  ipcMain.on("workspace:restore-noted", (event, id, openedEverything) => {
    if (fromApp(event)) restoreCopiesOfLaunch().noted(id, openedEverything === true);
  });
  // Whether the page carries what its restore could not open, and a tab of its own for what it
  // carried and had no free slot for.
  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
  ipcMain.on("workspace:carries", (event, _id, carrying) => {
    const window = fromApp(event) ? holderOf(event.sender) : null;
    if (window) windows.setCarries(window, carrying === true);
  });
  ipcMain.on("workspace:restoring", (event, _id, on, waiting) => {
    const window = fromApp(event) ? holderOf(event.sender) : null;
    if (window) windows.setRestoring(window, on === true, waiting === true);
  });
  // How a window's restore stands, for the one window over the app (`restoreProgress.cjs`).
  ipcMain.on("workspace:restore-progress", (event, _id, standing) => {
    const window = fromApp(event) ? holderOf(event.sender) : null;
    if (window) windows.restoreProgress(window, standing);
  });
  ipcMain.handle("workspace:restore-shown", (event) => {
    const window = fromApp(event) ? holderOf(event.sender) : null;
    return window ? windows.restoreShown() : undefined;
  });
  ipcMain.handle("workspace:open-carried", (event, id, workspace) => {
    const window = fromApp(event) ? holderOf(event.sender) : null;
    if (!window || typeof id !== "string" || !/^[A-Za-z0-9-]{1,100}$/.test(id)) return false;
    return windows.openCarried(window, id, workspace);
  });
  // File ▸ New Window and File ▸ Close Window.
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newWindow
  // A window torn off with a pane or files (D5) is told whom to take them from: the page's word,
  // passed on as it is, which the new page answers only through the other windows.
  ipcMain.on("window:new", (event, handover) => {
    if (!fromApp(event)) return;
    const valid =
      handover !== null &&
      typeof handover === "object" &&
      (handover.kind === "pane" || handover.kind === "files" || handover.kind === "paths") &&
      typeof handover.from === "string" &&
      (handover.kind !== "paths" ||
        (Array.isArray(handover.paths) && handover.paths.every((one) => typeof one === "string")));
    // Upstream's Open in New Tab and its New Tab strip: what is handed over opens in a tab beside
    // the one that asked, selected (Design/DESKTOP_TABS.md, T5); from an app's own window, a frame.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
    // File ▸ New Window, with nothing handed over, stays a window.
    if (!valid) {
      windows.makeWindow();
      return;
    }
    const page = frames.pageOf(event.sender);
    if (page === undefined || !frames.held(page)) windows.openHanded(handover, page);
  });
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.closeWindow
  // A tab's page closes its frame, every tab in it; an app's own window, itself.
  ipcMain.on("window:close", (event) => {
    if (!fromApp(event)) return;
    const page = frames.pageOf(event.sender);
    // The annotations' tab closes as a tab, not its window.
    if (page?.own !== undefined) void page.close();
    else if (page !== undefined) frames.closeFrameOf(page);
    else BrowserWindow.fromWebContents(event.sender)?.close();
  });
  // File ▸ New Tab, and Close on a tab with nothing left in it (Design/DESKTOP_TABS.md, T1).
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newWindowForTab
  ipcMain.on("tab:new", (event) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined && !frames.held(page)) windows.makeTab(page);
  });
  // Window ▸ Move Tab to New Window and Merge All Windows (T3).
  ipcMain.on("tab:move-to-new-window", (event) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) frames.moveToNewWindow(page);
  });
  ipcMain.on("tab:toggle-bar", (event) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) frames.toggleTabBar(page);
  });
  ipcMain.on("tab:merge-all", (event) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) frames.mergeAll(page);
  });
  ipcMain.on("tab:modal", (event, up) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page === undefined) return;
    frames.setModal(page, up === true);
    // The menus grey with it, and stand again when it goes.
    showAppMenu(event.sender);
  });
  ipcMain.on("tab:close", (event) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) void page.close();
  });
  // A tab made of files, left with nothing in it.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
  ipcMain.on("tab:left-empty", (event, shownElsewhere) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) windows.closeEmptyNewTab(page, shownElsewhere === true);
  });
  // The app's own windows (D7): Help ▸ …, Window ▸ Annotations and Agent open the one window of
  // the kind, or bring it forward, at what the page names.
  ipcMain.on("window:own", (event, kind, message) => {
    if (!fromApp(event) || typeof kind !== "string") return;
    // A tab of the kind opens in the window of the tab it was asked from, after its last tab.
    windows.openOwn(kind, ownMessage(message), true, frames.pageOf(event.sender));
  });
  // An app tab's word on what it shows, kept with the workspace: the Annotations' cards selected,
  // the Analysis Server's Code panels.
  ipcMain.handle("own:state", (event, state) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    const taken = page === undefined ? undefined : windows.setOwnState(page, state);
    // A page loaded again brings back the panels it said last, not those of the launch.
    if (taken?.codePanels !== undefined) {
      launches.set(event.sender, { ...launches.get(event.sender), show: taken });
    }
  });

  // Settings opened or put away in an app tab's page: the Analysis Server's does not go under it.
  ipcMain.on("own:settings", (event, up) => {
    const page = fromApp(event) ? frames.pageOf(event.sender) : undefined;
    if (page !== undefined) windows.setSettingsUp(page, up === true);
  });

  // Projects (D3): every window's, written by this process into the folder of the one open. A page
  // names a key to keep bytes under, never a path to write; the one path it may name is a recent
  // project's, to open it.
  const sender = (event) => (fromApp(event) ? holderOf(event.sender) : null);
  const openFolder = () => {
    const folder = windows.currentProject();
    if (folder === undefined) throw new Error("No project is open.");
    return folder;
  };
  ipcMain.handle("project:window", (event) => {
    const window = sender(event);
    return window ? windows.projectWindow(window) : undefined;
  });
  // Each names the project the page means it for, taken only while that one is open (G147).
  const projectNamed = (into) => (typeof into === "string" ? into : null);
  ipcMain.handle("project:record", (event, workspace, into) => {
    const window = sender(event);
    if (window) return windows.projectRecorded(window, workspace, projectNamed(into));
  });
  ipcMain.handle("project:standing", (event, into) => {
    if (sender(event)) return windows.projectStanding(projectNamed(into));
  });
  ipcMain.handle("project:keeps", (event, keys, into) => {
    const window = sender(event);
    if (window && Array.isArray(keys)) windows.projectKeeps(window, keys, projectNamed(into));
  });
  // A kept document's content (P5–P6 of the persistent-undo port): its log, its base, written,
  // read, cut back and put on the disk by name, under the open project's `Kept/` and nowhere else.
  // The session host's disk (Design/FILE_SESSIONS.md, S7): a port for the page to hand to the
  // host, answered here. Every window asks for one; the host keeps whichever is still there.
  ipcMain.on("host:port", (event) => {
    if (!fromApp(event)) return;
    const { port1, port2 } = new MessageChannelMain();
    hostDisk.serve(
      port1,
      app.getPath("userData"),
      () => windows.currentProject(),
      () => windows.projectBeingLeft()
    );
    event.sender.postMessage("host:port", null, [port2]);
  });
  ipcMain.handle("project:kept", (event, request, into) => {
    if (!sender(event)) throw new Error("Not the app's page.");
    const folder = openFolder();
    if (projectNamed(into) !== folder) throw new Error("That project is not open.");
    const at = Number(request?.at ?? 0);
    if (!Number.isSafeInteger(at) || at < 0) throw new Error("Not a place in a kept file.");
    switch (request?.op) {
      case "write":
        if (!(request.bytes instanceof Uint8Array)) throw new Error("Not bytes.");
        return projects.writeLog(folder, request.name, at, request.bytes);
      case "read": {
        const count = Number(request.count);
        if (!Number.isSafeInteger(count) || count < 0 || count > 64 << 20) {
          throw new Error("Not a length to read.");
        }
        return projects.readLog(folder, request.name, at, count);
      }
      case "truncate":
        return projects.truncateLog(folder, request.name, at);
      case "sync":
        return projects.syncLog(folder, request.name);
      case "size":
        return projects.keptSize(folder, request.name);
      default:
        throw new Error(`Unknown kept request: ${request?.op}`);
    }
  });
  ipcMain.handle("project:open", (event, given, suggestedName) => {
    const window = sender(event);
    return window
      ? windows.openProject(
          window,
          typeof given === "string" ? given : undefined,
          String(suggestedName)
        )
      : {};
  });
  ipcMain.handle("project:save-as", (event, suggestedName) => {
    const window = sender(event);
    return window ? windows.saveAsProject(window, String(suggestedName)) : { ok: false };
  });
  ipcMain.handle("project:close", (event) => {
    if (sender(event)) return windows.closeProject();
  });
  ipcMain.handle("project:recent", (event) => (sender(event) ? recentProjects.list() : []));
  ipcMain.handle("project:clear-recent", (event) => {
    if (!sender(event)) return;
    recentProjects.clear();
    windows.projectsChanged();
  });
  ipcMain.handle("project:current", (event) =>
    sender(event) ? (windows.projectInfo() ?? null) : null
  );

  // Show in Its Window (D4): the window holding a file brings itself forward. A page cannot raise
  // its own window; the windows find the file among themselves (`openOnce.ts`).
  ipcMain.on("window:focus", (event) => {
    const window = sender(event);
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  // Files dropped from another app — the Finder, the Explorer — bring the app forward with the
  // window they fell on, so the keyboard works in it at once: a drop by itself leaves the app it
  // came from in front.
  // @upstream ByteRipperApp/DragDrop/DragDrop.swift#DropFocus.take
  ipcMain.on("window:drop-focus", (event) => {
    const window = sender(event);
    if (!window) return;
    if (process.platform === "darwin") app.focus({ steal: true });
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });

  updates.register(
    ipcMain,
    { fromWebContents: (contents) => owner(holderOf(contents)) },
    fromApp,
    () => void windows.quit()
  );
  // The code-analysis client is the app's too (Design/CODE_ANALYSIS_CLIENT.md): one connection
  // and one mirror for every window, the token kept here, never in a page. Made before the agent
  // service, which runs the client's tools itself (10f).
  codeAnalysisShell = codeAnalysis.register(ipcMain, fromApp, app, {
    restoreEpisode: () => windows.restoreEpisode(),
  });
  codeAnalysisShell.subscribe({ status: () => windows.analysisServerChanged() });
  // The review kit of the analysis server, as prompts and resources (10k), and as a tool for an
  // agent that reads no resources; its roles sign with this computer's name, and nothing else is
  // told it.
  const kitContent = codeAnalysisShell.agentContent(() => codeAnalysis.reviewKitMachineName());
  // The agent service is the app's, and runs here, apart from every window and tab (the owner's
  // decision, 2026-12-09): a window turns it on, and it goes on whatever is closed. The tools the
  // pages last described are kept, so it answers before a window has come up.
  agentService = agent.register(ipcMain, fromApp, app, {
    catalogue: {
      read: () => JSON.parse(fs.readFileSync(agentCatalogueFile(), "utf8")),
      write: (value) => fs.writeFileSync(agentCatalogueFile(), JSON.stringify(value)),
    },
    // `ghidra_create` by a node asks the window holding the dump for the node's image.
    ownTools: (windows) => [
      ...codeAnalysisShell.agentTools(windows),
      ...(kitContent === undefined ? [] : [kitContent.rulesTool()]),
    ],
    content: kitContent,
    // The tools of the code are listed by the account's level on the server, as it changes.
    access: {
      now: () => codeAnalysisShell.agentAccess(),
      changed: (listener) => codeAnalysisShell.subscribe({ access: listener }),
    },
    // A call with every dump's tab closed, an app tab open, runs in a dump's tab made beside it.
    openWindow: () => windows.windowForAgent(),
    closeWindow: (contents) => windows.closeMadeForAgent(contents),
    pagesComing: () => windows.dumpTabOpen(),
  });

  // Files handed to the app (`handedFiles.cjs`): what came before the windows were up, and
  // what this launch's own command line names, open once the launch has made its windows.
  windows.launch();
  handed.add([
    ...handedEarly.splice(0),
    ...pathsOfCommandLine(process.argv, process.cwd(), app.isPackaged),
  ]);

  // The page of a window takes what was handed to it once it is up.
  ipcMain.handle("files:take", (event) => {
    const window = sender(event);
    return window ? windows.takeHanded(window) : [];
  });
});

/** Files handed before the windows were up, kept for the launch to open. */
const handedEarly = [];
/**
 * The files of one gesture gathered into one batch: a Mac hands them one event apiece, back to
 * back, and two dropped together are a comparison, not a window apiece.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.handedFiles
 */
const handed = handedFilesBatch((paths) => {
  if (windows === undefined) handedEarly.push(...paths);
  else windows.handFiles(paths);
});

// A second launch hands its command line over: the files it names, dropped on the shortcut or
// opened from Explorer, go where the first launch's windows decide; with none, the window in
// front comes forward.
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.application
app.on("second-instance", (_event, argv, workingDirectory) => {
  const paths = pathsOfCommandLine(argv, workingDirectory, app.isPackaged);
  if (paths.length > 0) handed.add(paths);
  else windows?.bringForward();
});
// A Mac hands each file dropped on the Dock icon, or opened from the Finder, as an event.
app.on("open-file", (event, file) => {
  event.preventDefault();
  handed.add([file]);
});
// A Mac's Dock icon clicked with every window closed.
app.on("activate", () => {
  windows?.reopen();
});
