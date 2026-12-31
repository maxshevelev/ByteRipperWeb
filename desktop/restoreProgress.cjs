// The one window over the app while a restore runs (Design/WORKSPACE.md, "Restoring"): what the
// pages say of their restores taken together, and the window that shows it. Upstream's restore is
// the app's, one walk over every window (`RestoreProgress`); here every tab's page restores its own
// record and says how it stands, and the main process holds the progress and the window.

/** The steps, in order (`RestoreProgress.Step`). */
const STEPS = ["files", "changes", "parts", "windows"];

/** How long the window waits without a word from any page before it goes all the same. */
const RESTORE_STALL_MS = 60000;

/** How long its page may take to draw itself before the window is given up. */
const RESTORE_READY_MS = 3000;

/** How wide its page is, at the zoom of 100% (`.restore-window`). */
const RESTORE_WIDTH = 492;

/** A page's word on its restore, checked: what it may say and no more. */
function standingOf(given) {
  if (given === null || typeof given !== "object") return undefined;
  const { step, done, total, fraction, item, finished, bytes } = given;
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  if (!STEPS.includes(step) || !count(done) || !count(total) || done > total) return undefined;
  if (typeof fraction !== "number" || !(fraction >= 0 && fraction <= 1)) return undefined;
  if (typeof item !== "string" || item.length > 1000 || typeof finished !== "boolean") {
    return undefined;
  }
  if (bytes !== undefined && !(typeof bytes === "number" && bytes >= 0 && Number.isFinite(bytes))) {
    return undefined;
  }
  return { step, done, total, fraction, item, finished, ...(bytes === undefined ? {} : { bytes }) };
}

/**
 * One page's restore as it went: each step it has been at, as it last stood, and a step it went
 * past counted whole.
 */
function track(previous, standing, heard) {
  const steps = { ...(previous?.steps ?? {}) };
  const at = STEPS.indexOf(standing.step);
  for (const [index, step] of STEPS.entries()) {
    if (index >= at) break;
    const was = steps[step];
    steps[step] = { done: was?.total ?? 0, total: was?.total ?? 0, fraction: 1, bytes: was?.bytes };
  }
  steps[standing.step] = {
    done: standing.done,
    total: standing.total,
    fraction: standing.fraction,
    bytes: standing.bytes,
  };
  return { step: standing.step, item: standing.item, finished: standing.finished, steps, heard };
}

/**
 * How the restore stands over every page that runs it: the step the last of them is at — never
 * one the window has already gone past — its things counted over all of them, its bytes weighed
 * by each page's, and the document the page heard last at it is working on. Nothing once none
 * is at a step of its own any more: the windows' step is the shell's.
 *
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgress
 * @upstream-differs taken together from every tab's own, where upstream's restore is one
 */
function combine(tracks, floor = 0) {
  const running = tracks.filter((one) => !one.finished);
  if (running.length === 0) return undefined;
  const at = Math.max(floor, Math.min(...running.map((one) => STEPS.indexOf(one.step))));
  if (at >= STEPS.indexOf("windows")) return undefined;
  const step = STEPS[at];
  let done = 0;
  let total = 0;
  let weighed = 0;
  let weight = 0;
  let fractions = 0;
  let counted = 0;
  let item = "";
  let heard = -Infinity;
  for (const one of tracks) {
    const there = one.steps[step];
    if (there === undefined) continue;
    done += there.done;
    total += there.total;
    if (there.bytes !== undefined) {
      weighed += there.fraction * there.bytes;
      weight += there.bytes;
    }
    fractions += there.fraction;
    counted += 1;
    if (one.step === step && !one.finished && one.heard > heard) {
      heard = one.heard;
      item = one.item;
    }
  }
  const fraction =
    total > 0
      ? done / total
      : weight > 0
        ? weighed / weight
        : counted > 0
          ? fractions / counted
          : 0;
  return { step, done, total, fraction: Math.min(Math.max(fraction, 0), 1), item };
}

/**
 * Holds `other` out of reach on macOS, and answers what frees it. Electron's `setEnabled(false)`
 * lays a half-seen sheet over the window there, which hangs below its title bar: a grey plate out
 * of its place. So a clear window lies over the whole of it instead, its buttons included, and takes
 * what is pressed, and the window cannot take the keys. Nothing is dimmed, as upstream's modal
 * window dims nothing.
 *
 * @upstream-differs a clear window over each, where upstream runs the app modal for its panel
 */
function holdUnderGlass(BaseWindow, other) {
  const glass = new BaseWindow({
    ...other.getBounds(),
    parent: other,
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
  });
  // Said outright: a window lets presses through where it is clear, unless it was told.
  glass.setIgnoreMouseEvents(false);
  other.setFocusable(false);
  const cover = () => {
    if (!glass.isDestroyed() && !other.isDestroyed()) glass.setBounds(other.getBounds());
  };
  // A window not shown yet is not brought up by what lies over it.
  const show = () => {
    cover();
    if (!glass.isDestroyed()) glass.showInactive();
  };
  if (other.isVisible()) show();
  other.on("show", show);
  other.on("resize", cover);
  other.on("move", cover);
  return () => {
    if (!glass.isDestroyed()) glass.destroy();
    if (other.isDestroyed()) return;
    other.removeListener("show", show);
    other.removeListener("resize", cover);
    other.removeListener("move", cover);
    other.setFocusable(true);
  };
}

/** Holds `other` out of reach, and answers what frees it. */
function holdDisabled(other) {
  other.setEnabled(false);
  return () => {
    if (!other.isDestroyed()) other.setEnabled(true);
  };
}

/**
 * The window over the app: a page of the app's in its restore part, over every other window,
 * which are held out of reach until it goes — each made meanwhile too. Shown at once.
 *
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.show
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.holdTheApp
 * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.close
 * @param deps.BrowserWindow Electron's
 * @param deps.BaseWindow Electron's, which knows every window — a tab's frame among them
 * @param deps.app Electron's, whose new windows are held as they are made
 * @param deps.url the app's page in its restore part
 * @param deps.preload `restore-preload.cjs`
 * @param deps.ipcMain where the page says it is ready for the state
 * @param deps.background the window's colour before its page is drawn
 * @param deps.onQuit the system's gesture to close the window — Alt+F4 — quits the app, as a quit
 *   goes on past upstream's (`preventsApplicationTerminationWhenModal`)
 * @param deps.onFail its page did not load, went, or has not drawn itself in `readyMs`: the window
 *   is not left holding the others while it shows nothing
 * @param deps.readyMs how long the page may take (`RESTORE_READY_MS`)
 * @param deps.platform the system, whose windows are held in its own way
 * @returns `{ update(state), close() }`
 */
function restoreWindow({
  BrowserWindow,
  BaseWindow = BrowserWindow,
  app,
  url,
  preload,
  ipcMain,
  background,
  onQuit,
  onFail,
  readyMs = RESTORE_READY_MS,
  platform = process.platform,
}) {
  const window = new BrowserWindow({
    // Until its page says what it comes to (`fit`).
    width: RESTORE_WIDTH,
    height: 210,
    useContentSize: true,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: background,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload,
    },
  });
  window.setAlwaysOnTop(true, "modal-panel");
  const frees = [];
  const hold = (other) => {
    if (other === window || other.isDestroyed() || !other.isEnabled()) return;
    frees.push(platform === "darwin" ? holdUnderGlass(BaseWindow, other) : holdDisabled(other));
  };
  for (const other of BaseWindow.getAllWindows()) hold(other);
  const made = (_event, other) => hold(other);
  app.on("browser-window-created", made);
  let state;
  const tell = () => {
    if (state !== undefined && !window.isDestroyed())
      window.webContents.send("restore:state", state);
  };
  // As tall as its page comes to (`.restore-window`), so the margin under the last line is the one
  // over the first. The page is drawn at the app's zoom, which every page of the app shares: a
  // window of a fixed size cut its last line off in an app zoomed in.
  const fit = (event, height) => {
    if (event.sender !== window.webContents || window.isDestroyed()) return;
    if (typeof height !== "number" || !(height > 0 && height <= 1000)) return;
    const zoom = window.webContents.getZoomFactor();
    const size = [Math.ceil(RESTORE_WIDTH * zoom), Math.ceil(height * zoom)];
    const [width, tall] = window.getContentSize();
    if (width === size[0] && tall === size[1]) return;
    window.setContentSize(...size);
    window.center();
  };
  // Shown once its page has drawn itself and asks how the restore stands — before, the window would
  // be an empty plate for as long as the page takes to load.
  const ready = (event) => {
    if (event.sender !== window.webContents) return;
    clearTimeout(unready);
    tell();
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  };
  const failed = () => {
    if (!closed) onFail?.();
  };
  const unready = setTimeout(failed, readyMs);
  unready.unref?.();
  window.webContents.on("did-fail-load", failed);
  window.webContents.on("render-process-gone", failed);
  ipcMain.on("restore:fit", fit);
  ipcMain.on("restore:ready", ready);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadURL(url).catch(failed);
  let closed = false;
  window.on("close", (event) => {
    if (closed) return;
    event.preventDefault();
    onQuit?.();
  });
  return {
    update(next) {
      state = next;
      tell();
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(unready);
      app.removeListener("browser-window-created", made);
      ipcMain.removeListener("restore:fit", fit);
      ipcMain.removeListener("restore:ready", ready);
      // The others free first: a window destroyed while they are held hands the focus to another
      // program on Windows.
      for (const free of frees) free();
      if (!window.isDestroyed()) window.destroy();
    },
  };
}

module.exports = {
  STEPS,
  RESTORE_STALL_MS,
  RESTORE_READY_MS,
  standingOf,
  track,
  combine,
  restoreWindow,
};
