// The app's windows (Design/DESKTOP_WINDOWS.md): one process, several windows, one workspace over
// them, as upstream's AppDelegate keeps them. What this file calls a window is a tab now
// (Design/DESKTOP_TABS.md): `create` makes the page in a tab, in a frame of its own or beside
// another tab (`tabs.cjs`), and answers it with what a window answered here. Each window holds the page — what a browser tab is, a
// window is here — and records its own tab under its workspace id, as a browser tab does. This
// keeps the rest: the windows front to back, each one's frame and id, written down so a launch
// opens them all again (D2); making a new one cascaded off the one in front (D1); quitting — every
// window asked first, the last snapshot written, then the exit; and the project the app has open,
// which holds every window and is replaced whole (D3).

const { ownStateOf, writtenOwnState } = require("./ownState.cjs");
const { RESTORE_STALL_MS, STEPS, combine, standingOf, track } = require("./restoreProgress.cjs");

/** How far a new window stands off the one in front of it, down and to the right. */
const CASCADE = 26;
/** How long the structure waits after a move before it is written: a drag is many moves. */
const WRITE_DELAY_MS = 500;
/** How long a page is given to write its last snapshot and answer whether it asks. */
const QUERY_TIMEOUT_MS = 5000;
/** How long the pages have between them to go, at a quit and at a project's switch. */
const PAGES_GO_MS = 1000;
/** How many times in a row a page asking its person something may not answer before it has hung. */
const MISSED_CALLS = 2;
/**
 * How long Save as Project waits for the restores still running: a restore that hangs on a file
 * does not hold the command for good.
 */
const RESTORE_WAIT_MS = 10000;
/**
 * How long a page is given to record itself into the project a Save as Project switches to — its
 * kept files copied there included — before it is taken as one that could not.
 */
const PROJECT_CHANGE_MS = 60000;

/**
 * Where a new window goes: off the window in front by one cascade step, or back at the work
 * area's top left when that would leave it hanging off the screen. Nothing in front: wherever the
 * system puts a new window.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.makeWindow
 * @upstream-differs AppKit cascades a window with no autosaved frame itself; Electron does not, so
 *   the step is worked out here
 */
function cascadeFrom(front, workArea) {
  if (front === undefined) return undefined;
  const width = Math.min(front.width, workArea.width);
  const height = Math.min(front.height, workArea.height);
  let x = front.x + CASCADE;
  let y = front.y + CASCADE;
  if (x + width > workArea.x + workArea.width) x = workArea.x;
  if (y + height > workArea.y + workArea.height) y = workArea.y;
  return { x, y, width, height };
}

/**
 * A recorded frame as it can be shown now: as it was while its title bar is on a screen, otherwise
 * nothing — the system places the window — since a screen unplugged since must not leave a window
 * out of reach.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.showWindow
 * @upstream-differs the frame is kept or dropped whole; AppKit's `constrainFrameRect` moves it
 */
function reachableFrame(frame, workAreas) {
  if (frame === undefined || !(frame.width > 0) || !(frame.height > 0)) return undefined;
  const bar = { x: frame.x, y: frame.y, width: frame.width, height: 30 };
  const meets = (area) =>
    bar.x < area.x + area.width &&
    bar.x + bar.width > area.x &&
    bar.y < area.y + area.height &&
    bar.y + bar.height > area.y;
  return workAreas.some(meets) ? frame : undefined;
}

/**
 * The structure as it is written: the windows front to back, each with its workspace id and frame,
 * or the project the app has open, whose own file holds its windows — only while every window
 * records itself (Settings ▸ General ▸ Reopen the workspace at launch).
 *
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#WindowState
 * @upstream ByteRipperApp/Workspace/RecentProjectsStore.swift#RecentProjectsStore.lastProject
 * @upstream-differs a window's tab is its page's own record, under the id written here
 */
function structureOf(entries, project, carried = []) {
  const tabs = entries.filter((one) => one.own === undefined);
  if (tabs.some((one) => one.restores !== true || typeof one.id !== "string")) {
    return { version: 1, windows: [] };
  }
  if (project !== undefined) return { version: 1, project, windows: [] };
  return {
    version: 1,
    windows: entries.map(({ restores: _restores, ...one }) => tabEntry(one)),
    // The tabs closed while they carried what their restore could not open: kept, by their ids,
    // for the next launch to open again. A build before it reads `windows` alone, and passes over
    // them.
    // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
    ...(carried.length === 0 ? {} : { carried: [...carried] }),
  };
}

/**
 * One tab as the structure and a project write it: its id and its frame's place, and — where the
 * window holds tabs — which window it is in (`window`, the same number for every tab of one window,
 * the windows numbered front to back) and whether it is the one the window shows (`selected`).
 * Both are optional: a build before tabs reads each tab as a window of its own, and loses nothing
 * (Design/DESKTOP_TABS.md, T2). A tab of the app's own — the Annotations, the Agent, Intel CPUID
 * Lookup, the Analysis Server — is an entry with its `own` kind in place of an id, at its place in
 * the strip, and for the Annotations the cards it had selected (`cards`), for the Analysis Server
 * its Code panels (`codePanels`); a build before them passes over an entry with no id, and loses
 * nothing either.
 *
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#AppTabState
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#AppTabState.codePanels
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#NotesState
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#WindowState.appTabs
 */
function tabEntry({ id, frame, window, selected, ...rest }) {
  return {
    ...(id === undefined ? {} : { id }),
    frame,
    ...(window === undefined ? {} : { window }),
    ...(selected === true ? { selected } : {}),
    ...rest,
  };
}

/**
 * `windows` — the app's tabs, front to back — as they are written: the windows front to back, the
 * tabs of each in the order of its strip, each with the number of its window and whether it is
 * shown. A window with no frame of its own (a test's) is a window of one tab.
 */
function inStripOrder(windows) {
  const frames = [];
  const tabsOf = new Map();
  for (const window of windows) {
    const key = window.frameKey?.() ?? window;
    if (!tabsOf.has(key)) {
      frames.push(key);
      tabsOf.set(key, []);
    }
    tabsOf.get(key).push(window);
  }
  return frames.flatMap((key, index) =>
    tabsOf
      .get(key)
      .sort((a, b) => (a.tabIndex?.() ?? 0) - (b.tabIndex?.() ?? 0))
      .map((window) => ({ window, index, selected: window.isSelectedTab?.() === true }))
  );
}

/**
 * The entries read back, as the windows to make: consecutive entries with the same `window` are
 * the tabs of one, in strip order; an entry without one is a window of its own.
 */
function groupedWindows(entries) {
  const groups = [];
  let last;
  for (const entry of entries) {
    const key = entry.window;
    if (key === undefined || key !== last || groups.length === 0) groups.push([entry]);
    else groups[groups.length - 1].push(entry);
    last = key;
  }
  return groups;
}

/**
 * @param deps.BrowserWindow Electron's
 * @param deps.Menu Electron's
 * @param deps.screen Electron's
 * @param deps.app Electron's
 * @param deps.create makes a window's page at the bounds given (or the system's place), handing it
 *   the launch it is to settle (`{ id?, adopt, keep?, project? }`); given a window as its fourth
 *   argument, as a tab beside that one instead
 * @param deps.store reads and writes the structure (`read()` → value or undefined, `write(value)`)
 * @param deps.projects projects on disk (`projects.cjs`), with `recent` its list of recent ones
 * @param deps.pickProjectToOpen asks, over a window, for a folder to open a project from
 * @param deps.pickProjectToSave asks, over a window, where to keep a project, suggesting a name
 * @param deps.confirmLeave asks, over a window whose page cannot ask itself, whether to leave its
 *   unsaved work; true to leave
 * @param deps.onGoing hears that a window's page is going (`true`), or stays after all (`false`):
 *   the agent's calls go to it no more
 * @param deps.onStayed hears that a quit or a close was given up because the reader stayed
 * @param deps.createOwn makes the window of one of the app's own kinds (`OWN_KINDS`) at the bounds
 *   given, handing its page what it is to show first — `(kind, bounds, message, shown, beside,
 *   tabbed)`: a tab after `beside`, or with `tabbed` a tab in a window of its own
 * @param deps.offersAnalysisServer whether there is a server for the Analysis Server's tab: a token is
 *   kept. Undefined while that is not known yet
 * @param deps.moveOwnTab moves a tab of the app's own kinds into the frame of the tab given
 * @param deps.firstOwnSize the size a window of one of those kinds opens at before it has one kept
 * @param deps.ownFrames reads and writes where each of those windows stood (`read()`, `write(value)`)
 * @param deps.showRestore puts up the one window over the app while a restore runs, holding every
 *   other out of reach (`restoreProgress.cjs`, `restoreWindow`): `{ update(state), close() }`; it
 *   is given what to call when its page cannot be shown, which takes it down
 * @param deps.onRestoreHeld hears that the window over the app comes up (`true`) or goes: the menus
 *   are held meanwhile
 */
function register({
  BrowserWindow,
  Menu,
  screen,
  app,
  create,
  store,
  projects,
  pickProjectToOpen,
  pickProjectToSave,
  confirmLeave,
  onGoing,
  onStayed,
  createOwn,
  ownFrames,
  moveOwnTab = undefined,
  offersAnalysisServer = () => true,
  firstOwnSize = undefined,
  queryTimeoutMs = QUERY_TIMEOUT_MS,
  showRestore = undefined,
  onRestoreHeld = undefined,
  restoreStallMs = RESTORE_STALL_MS,
}) {
  /** Front to back. */
  const order = [];
  /** Each window's own menu bar, as the page last handed it over. */
  const menus = new WeakMap();
  /** Each window's workspace id, and whether its page records it. */
  const holds = new WeakMap();
  /**
   * Whether each window's page carries what its restore could not open
   * (`WorkspaceRecorder.carry`): such a tab, closed, is kept rather than forgotten.
   */
  const carries = new WeakMap();
  /**
   * Whether each window's page is still restoring its record — or waiting for a click to: closed
   * then, its record is kept whole, and its id carried to the next launch.
   */
  const restoringNow = new WeakMap();
  /** Which of those wait for the person's click, with nothing running: no wait ends them. */
  const waitingNow = new WeakMap();
  /** Called whenever a page says how its restore stands: what waits for the restores to end. */
  const restoreHeard = new Set();
  /** The project a Save as Project leaves, while the pages move what waits into the new one. */
  let projectLeft;
  /**
   * The project command running — Save as Project, Open Project, Close Project — while it runs:
   * another is not let in, and a quit waits for it.
   */
  let projectWork;
  /**
   * While the project command running waits for a person's answer to one of its questions: what
   * cancels the question, as a quit asked meanwhile does (`quit`).
   */
  let cancelQuestion;
  /** Whether a quit has cancelled the project command running: it goes no further. */
  let workCancelled = false;
  /** Whether a quit waits for the project command running: a question it comes to is not asked. */
  let quitWaits = false;
  /** The windows whose page's process has gone: they answer nothing until it loads again. */
  const pageGone = new WeakSet();
  /** What waits for a window to close or for its page's process to go. */
  const goneWaiters = new WeakMap();
  /** What waits for each window's page to be loaded (`whenLoaded`). */
  const loadWaiters = new WeakMap();
  /**
   * The ids of the session's tabs closed while they carried something: their records stay, with
   * nothing open and what they carried, and the next launch opens a tab for each.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
   * @upstream-differs upstream's carry is the app's and outlives every window; here it is a tab's
   *   record, which a tab closing leaves in place
   */
  const carried = new Set();
  /** As `carried`, for the open project: each closed tab's workspace and the kept files it names. */
  const projectCarried = new Map();
  /** Set while a quit asks the windows; the order is not rewritten meanwhile. */
  let quitting = false;
  /** Set once every window has agreed, so the windows go and the quit that follows is let through. */
  let leaving = false;
  /** Set while every window is closed for others: a project opened or closed. */
  let switching = false;
  /** What was asked for from outside while the windows were being replaced (`outside`). */
  const heldBack = [];
  let pendingWrite;
  let pendingProjectWrite;

  /**
   * The project the app has open, by its folder; nothing for the session without one.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.currentProject
   */
  let project;
  /** Each window's workspace as its page last recorded it into the project. */
  let projectTabs = new WeakMap();
  /** The names of the files each window's page keeps in the project's `Kept/`. */
  let projectKeys = new WeakMap();
  /** The workspace a window opened with a project restores, as the project's file holds it. */
  const projectSeeds = new WeakMap();

  const live = () => order.filter((window) => !window.isDestroyed());
  const front = () => live()[0];
  /** Whether there is a tab at all, a window's or the app's own: a session a project can hold. */
  const anyTab = () => live().length > 0 || ownTabs().length > 0;
  const projectInfo = () =>
    project === undefined ? undefined : { path: project, name: projects.projectName(project) };

  function toFront(window) {
    const at = order.indexOf(window);
    if (at > 0) {
      order.splice(at, 1);
      order.unshift(window);
    }
  }

  const frameOf = (window) => window.getNormalBounds?.() ?? window.getBounds();

  /**
   * The tabs of the app's own kinds open now, as tabs (`OWN_TABS`): what a workspace keeps of them
   * besides the windows' tabs.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.openAppTabs
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.openNotesWindow
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openAppTabWindows
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.appTabs
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.agentWindowIfMade
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.cpuidLookupWindowIfMade
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.analysisServerWindowIfMade
   * @upstream-differs one list of the kinds made, where upstream asks each kind whether it was made
   */
  function ownTabs() {
    return [...own.entries()]
      .filter(
        ([kind, tab]) => OWN_TABS.includes(kind) && !tab.isDestroyed() && tab.frame !== undefined
      )
      .map(([, tab]) => tab);
  }

  /**
   * Every tab that holds documents: the windows' own, the one in front first, and the Analysis
   * Server's while it is open, whose panels are documents too — what closing, and quitting, ask.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.tabsWithPanels
   */
  function tabsWithPanels() {
    const server = own.get(PANELS_KIND);
    return server === undefined ? live() : [...live(), server];
  }

  /** An app tab's entry: its kind, and what its page said of itself (`ownState.cjs`). */
  function ownEntry(tab) {
    return { own: ownKindOf(tab), ...writtenOwnState(ownStates.get(tab)) };
  }

  /**
   * What an app tab's page last said of itself: the Annotations' cards selected, the Analysis
   * Server's Code panels.
   */
  const ownStates = new WeakMap();

  /** The structure as it stands now. */
  function structure() {
    return structureOf(
      inStripOrder([...kept(), ...ownTabs()]).map(({ window, index, selected }) => {
        if (ownKindOf(window) !== undefined) {
          return { ...ownEntry(window), frame: frameOf(window), window: index, selected };
        }
        const hold = holds.get(window);
        return {
          id: hold?.id,
          restores: hold?.restores,
          frame: frameOf(window),
          window: index,
          selected,
        };
      }),
      project,
      [...carried].filter((id) => !live().some((window) => holds.get(window)?.id === id))
    );
  }

  /** Writes the structure now. Nothing is written once the app has gone. */
  function writeNow() {
    clearTimeout(pendingWrite);
    pendingWrite = undefined;
    if (leaving) return;
    try {
      store.write(structure());
    } catch {
      // A structure that is not written is a launch that opens one window; the work is in the pages.
    }
  }

  /**
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.record
   * @upstream-differs only the structure, written when it changes; each page records its own tab
   */
  function record() {
    if (quitting || leaving || switching) return;
    clearTimeout(pendingWrite);
    pendingWrite = setTimeout(writeNow, WRITE_DELAY_MS);
    if (project !== undefined) recordProject();
  }

  /**
   * Writes the open project's file now: every window that has recorded into it, front to back,
   * with its id and frame; and once every window has said what it keeps, the bytes none of them
   * names any more go. Answers whether this write went through and the project holds its file: a
   * file left from an earlier write is not this one.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.record
   */
  function writeProjectNow() {
    clearTimeout(pendingProjectWrite);
    pendingProjectWrite = undefined;
    if (project === undefined) return false;
    const windows = kept();
    const entries = inStripOrder([
      ...windows.filter((window) => projectTabs.has(window)),
      ...ownTabs(),
    ]).map(({ window, index, selected }) =>
      ownKindOf(window) !== undefined
        ? tabEntry({ ...ownEntry(window), frame: frameOf(window), window: index, selected })
        : tabEntry({
            id: holds.get(window)?.id,
            frame: frameOf(window),
            window: index,
            selected,
            workspace: projectTabs.get(window),
          })
    );
    // A tab closed while it carried something stays in the project as a window of its own.
    for (const [id, one] of projectCarried)
      entries.push(tabEntry({ id, workspace: one.workspace }));
    let written = false;
    try {
      projects.write(project, entries);
      written = true;
      if (
        windows.every((window) => projectKeys.has(window)) &&
        [...projectCarried.values()].every((one) => one.keys !== undefined)
      ) {
        const keys = new Set([
          ...windows.flatMap((window) => [...projectKeys.get(window)]),
          ...[...projectCarried.values()].flatMap((one) => [...one.keys]),
        ]);
        projects.removeKeptExcept(project, keys);
      }
    } catch {
      // The next snapshot tries again; what was written last stays.
    }
    return written && projects.holdsProject(project);
  }

  function recordProject() {
    if (quitting || leaving || switching) return;
    clearTimeout(pendingProjectWrite);
    pendingProjectWrite = setTimeout(writeProjectNow, WRITE_DELAY_MS);
  }

  /** Calls one of the page's answers to the shell (`shellWorkspace.ts`) and waits for it. */
  function call(window, name, ...args) {
    if (window.isDestroyed()) return Promise.resolve(undefined);
    // `undefined` is no JSON: written as it is, or the call would not parse — the way back of a
    // Save as Project that failed from the session sends a project of none.
    const list = args
      .map((one) => (one === undefined ? "undefined" : JSON.stringify(one)))
      .join(", ");
    return window.webContents
      .executeJavaScript(`window.__byteripperShell?.${name}?.(${list})`)
      .catch(() => undefined);
  }

  /** As `call`, but a page that does not answer in time is taken as having nothing to say. */
  function callBriefly(window, name, ...args) {
    const late = new Promise((resolve) => setTimeout(() => resolve(undefined), queryTimeoutMs));
    return Promise.race([call(window, name, ...args), late]);
  }

  /**
   * A new window: cascaded off the one in front, or at the frame and with the workspace a launch
   * restores. While a project is open the window is the project's.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.makeWindow
   */
  function makeWindow(restored, beside, behind = false) {
    const anchor = front();
    const bounds =
      beside !== undefined
        ? undefined
        : restored?.frame !== undefined
          ? reachableFrame(
              restored.frame,
              screen.getAllDisplays().map((display) => display.workArea)
            )
          : anchor === undefined
            ? undefined
            : cascadeFrom(
                anchor.getBounds(),
                screen.getDisplayMatching(anchor.getBounds()).workArea
              );
    const info = projectInfo();
    const launch = {
      ...(restored?.id === undefined ? {} : { id: restored.id }),
      adopt: restored?.adopt === true,
      ...(restored?.keep === undefined ? {} : { keep: restored.keep }),
      ...(restored?.keptBefore === undefined ? {} : { keptBefore: restored.keptBefore }),
      ...(info === undefined ? {} : { project: info }),
      ...(restored?.handover === undefined ? {} : { handover: restored.handover }),
    };
    const window =
      beside === undefined
        ? create(bounds, launch)
        : create(undefined, launch, true, beside, behind);
    // A tab with a record to restore is restoring from the start, before its page has said
    // anything: closed meanwhile — its page loading, reading the record — it is kept whole. Its
    // page says when the restore is over, or that there was none. An empty new tab has nothing to
    // restore, and is not marked.
    if (restored?.id !== undefined || restored?.seed !== undefined) restoringNow.set(window, true);
    if (restored?.seed !== undefined) {
      projectSeeds.set(window, restored.seed);
      // The project's file names the tab from the start, as it was seeded: a tab closed, or an
      // app that falls, before its page records keeps what the file held of it. Its kept files
      // are not known yet, so nothing of the project's is cleaned meanwhile.
      if (project !== undefined) projectTabs.set(window, restored.seed);
    }
    // One made behind the selected tab is not the one in front until it is brought there.
    if (behind) order.push(window);
    else order.unshift(window);
    window.on("focus", () => {
      toFront(window);
      // A Mac has one menu bar, the key window's.
      if (process.platform === "darwin") Menu.setApplicationMenu(menus.get(window) ?? null);
      record();
    });
    window.on("move", record);
    window.on("resize", record);
    // The last window closing is the app quitting, kept in the workspace as it stands — the same
    // walk as Exit, so its last snapshot is written before the page goes. Not while an app tab is
    // open: the dump's tab then asks about its own work and goes, and the app runs on with the app
    // tab (`ownTabs`), whose own close is the quit once it is the last (`keepOwnTab`).
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.applicationShouldTerminateAfterLastWindowClosed
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.quitsInsteadOfClosing
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.windowShouldClose
    window.on("close", (event) => {
      // An agent's empty tab, its turn to close come: the person may have taken it meanwhile, or
      // the last app tab gone and this one be the last of all (`closeMadeForAgent`).
      if (goingForAgent.has(window) && !mayGoForAgent(window)) return event.preventDefault();
      if (leaving || quitting || switching || live().length > 1 || ownTabs().length > 0) return;
      event.preventDefault();
      // Handed back to a tab's close (`tabs.cjs`), whose queue waits for the quit's questions.
      event.quit = quit();
    });
    watchPage(window);
    window.on("closed", () => {
      const at = order.indexOf(window);
      if (at >= 0) order.splice(at, 1);
      // What waits for its restore, or for its answer, waits no longer.
      wakeGone(window);
      if (leaving || quitting || switching) return;
      // A window closed while others stay leaves the workspace, and what its page kept goes —
      // unless it carries what its restore could not open: then its record stays, with nothing
      // open, and the next launch opens it again. A page that does not answer keeps it as it is.
      const hold = holds.get(window);
      // With no window of the workspace left, an app tab's page does it: the app runs on.
      const next = front() ?? appTabAlone();
      // Its id is the one it was made for until its page has said which it is.
      const id = hold?.id ?? restored?.id;
      if (id !== undefined && restoringNow.get(window) === true) keepWhole(window, id);
      else if (hold?.id !== undefined && carries.get(window) === true) {
        keepCarried(window, hold.id, next);
      } else if (hold?.id !== undefined && next !== undefined) void call(next, "forget", hold.id);
      record();
    });
    return window;
  }

  /**
   * The app's own windows — the help, the annotations, the agent, the CPUID lookup, the
   * analysis server's catalogue — one of each kind at most, made the first time it is asked for.
   * The help belongs to the app and not to the workspace: no project holds it, the structure does
   * not list it, and it does not keep the app running once the last tab has closed. The app tabs
   * (`OWN_TABS`) are the workspace's as upstream's are: kept with it, and one open keeps the app
   * running when the last dump's tab closes (`ownTabs`).
   *
   * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.instance
   * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.cpuidLookupWindowController
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.analysisServerWindowController
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAnalysisServerWindow
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.show
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.isOpen
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAgentWindow
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showCPUIDLookupWindow
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.appTabAnchor
   * @upstream-differs the help is a window of its own (D7); the annotations, the agent and the
   *   CPUID lookup are tabs beside the dumps, as upstream's (`OWN_TABS`)
   */
  const own = new Map();
  let ownFramesHeld;

  function framesOfOwn() {
    if (ownFramesHeld === undefined) {
      try {
        const read = ownFrames?.read();
        ownFramesHeld = read !== null && typeof read === "object" ? read : {};
      } catch {
        ownFramesHeld = {};
      }
    }
    return ownFramesHeld;
  }

  /**
   * The size a tab of the app's own kinds last had in a window of its own, or its first size: the
   * frame its own window is kept with, which a tab standing alone resized keeps too.
   *
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.giveOwnSize
   * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.ownSizeKey
   * @upstream-differs kept by kind in one record, where upstream gives each kind a defaults key
   */
  function ownSizeOf(kind) {
    const kept = framesOfOwn()[kind];
    return kept !== undefined && kept.width > 0 && kept.height > 0
      ? { width: kept.width, height: kept.height }
      : firstOwnSize?.(kind);
  }

  /** A tab of the app's own standing alone resized by hand: its window's frame is its own. */
  function keepOwnSize(kind, bounds) {
    if (!OWN_TABS.includes(kind)) return;
    framesOfOwn()[kind] = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    try {
      ownFrames?.write(framesOfOwn());
    } catch {
      // A size not kept is the first one next time.
    }
  }

  function rememberOwnFrame(kind, window) {
    if (window.isDestroyed()) return;
    framesOfOwn()[kind] = frameOf(window);
    try {
      ownFrames?.write(framesOfOwn());
    } catch {
      // A frame not kept is a window made at the system's place next time.
    }
  }

  /**
   * Opens the app's window of `kind`, or brings forward the one there is, and has it show
   * `message` (the help's page, an annotation): what a page asks for with Help ▸ …, Window ▸ …
   * With `shown` false the window is made, when it is not there, without coming on screen.
   * Answers the window. The annotations, the agent and the CPUID lookup are tabs (`OWN_TABS`),
   * one of each, which join the window they are asked from — `asker`, the tab the command came
   * from, an app tab included, or else the one in front — moved there from wherever they stand,
   * as upstream's `show(tabbedWith:)` does; with no window of the workspace, the app tab open, or
   * else a tab standing alone in a window of its own (`appTabAlone`).
   *
   * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.show
   */
  function openOwn(kind, message, shown = true, asker = undefined) {
    if (!OWN_KINDS.includes(kind)) return undefined;
    if (withoutServer(kind)) return undefined;
    const beside = !OWN_TABS.includes(kind)
      ? undefined
      : asker !== undefined && !asker.isDestroyed() && asker.frame !== undefined
        ? asker
        : (front() ?? appTabAlone());
    let there = own.get(kind);
    // Asked for from another window, the tab moves into it: from another window's tabs, or from a
    // window of its own, which is made again as a tab there (upstream's a6665420).
    if (
      shown &&
      there !== undefined &&
      !there.isDestroyed() &&
      beside?.frame !== undefined &&
      beside !== there &&
      there.frame !== beside.frame
    ) {
      if (there.frame !== undefined) {
        moveOwnTab?.(there, beside);
      } else {
        own.delete(kind);
        there.destroy();
        there = undefined;
      }
    }
    if (there !== undefined && !there.isDestroyed()) {
      if (shown) {
        if (there.isMinimized()) there.restore();
        there.show();
        there.focus();
      }
      if (message !== undefined) there.webContents.send("own:show", message);
      return there;
    }
    // A tab beside the one asked from, as upstream's are, not a window of its own (the owner's
    // decisions, 2026-12-09).
    if (beside !== undefined && beside.frame !== undefined) {
      const tab = createOwn(kind, undefined, message, shown, beside);
      keepOwnTab(kind, tab);
      tab.focus?.();
      return tab;
    }
    const kept = framesOfOwn()[kind];
    const bounds =
      kept === undefined
        ? undefined
        : reachableFrame(
            kept,
            screen.getAllDisplays().map((display) => display.workArea)
          );
    // No tab to stand beside: a tab standing alone, in a window of its own that the next app tab
    // asked for joins, as upstream's tabbable window (G130).
    if (OWN_TABS.includes(kind) && beside === undefined) {
      const tab = createOwn(kind, bounds ?? ownSizeOf(kind), message, shown, undefined, true);
      keepOwnTab(kind, tab);
      tab.focus?.();
      return tab;
    }
    const window = createOwn(kind, bounds, message, shown);
    own.set(kind, window);
    window.on("focus", () => {
      // A Mac's one menu bar stays the workspace window's in front, whose commands it runs.
      if (process.platform === "darwin") {
        const behind = front();
        Menu.setApplicationMenu(behind === undefined ? null : (menus.get(behind) ?? null));
      }
    });
    window.on("moved", () => rememberOwnFrame(kind, window));
    window.on("resized", () => rememberOwnFrame(kind, window));
    window.on("close", () => rememberOwnFrame(kind, window));
    window.on("closed", () => {
      if (own.get(kind) === window) own.delete(kind);
    });
  }

  /** Whether `kind` is the Analysis Server's tab, and there is no token: no server to show. */
  const withoutServer = (kind) => kind === "analysisServer" && offersAnalysisServer() === false;

  /** Whether the connection was last heard of with a server to show, or before that is known. */
  let serverOffered = true;
  /** The app's tabs whose page has Settings up. */
  const settingsUp = new WeakSet();
  /** Settings over the page: a tab under it does not go, since the token is entered there. */
  const inSettings = (tab) => settingsUp.has(tab) && !pageGone.has(tab);

  /** An app tab's page says whether Settings is up in it; put away, a tab without a token goes. */
  function setSettingsUp(tab, up) {
    if (up) {
      settingsUp.add(tab);
    } else if (settingsUp.delete(tab)) {
      void analysisServerChanged();
    }
  }

  /**
   * The connection's state changed: once the token is gone the Analysis Server's tab goes with it,
   * asked first about an edited panel, as at a quit. On Cancel it stays with its edit. A tab the
   * session brought back before the token was looked for goes the same way.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.closeAnalysisServerWithoutToken
   * @upstream-differs asked once, as the token goes: a later word of the same state asks nothing.
   *   And not while Settings is up in the tab: there it is a dialog of the page, which would go with
   *   the tab as a server without a token is chosen, before one could be entered
   */
  async function analysisServerChanged() {
    if (offersAnalysisServer() !== false) {
      serverOffered = true;
      return;
    }
    if (!serverOffered || quitting || leaving || switching) return;
    const tab = own.get("analysisServer");
    const open = tab !== undefined && !tab.isDestroyed();
    if (open && inSettings(tab)) return;
    serverOffered = false;
    if (!open) return;
    if ((await mayClose(tab)) === false || tab.isDestroyed()) return;
    // While a question was up a token may have been entered, Settings opened, or a quit begun,
    // which asks for itself: given up, it looks at the token again.
    if (offersAnalysisServer() !== false || inSettings(tab) || quitting || leaving || switching) {
      serverOffered = true;
      stays(tab);
      return;
    }
    // Not the app's last window: that would leave nothing on screen.
    if (live().length === 0 && !ownTabs().some((one) => one !== tab)) makeWindow(undefined, tab);
    tab.destroy();
  }

  /**
   * With no window of the workspace open, the app tab an app tab asked for joins: the first of the
   * app's tabs open, in upstream's order of them — the Analysis Server's among them.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.appTabAnchor
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openAppTabWindows
   */
  function appTabAlone() {
    return OWN_TABS.map((kind) => own.get(kind)).find(
      (tab) => tab !== undefined && !tab.isDestroyed() && tab.frame !== undefined
    );
  }

  /** Which of the app's own kinds `window` is, or nothing for a window of the workspace. */
  function ownKindOf(window) {
    for (const [kind, one] of own) if (one === window) return kind;
    return undefined;
  }

  /**
   * File ▸ New Tab and the strip's `+`: an empty tab beside `beside`, in its frame, selected
   * (Design/DESKTOP_TABS.md, T1). While a project is open the tab is the project's.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newWindowForTab
   */
  function makeTab(beside) {
    if (beside === undefined || beside.isDestroyed()) return makeWindow();
    const window = makeWindow(undefined, beside);
    window.focus();
    return window;
  }

  /**
   * `run`, a window or a tab asked for from outside — a command, a page, the system. While every
   * window is closed for a project's, it waits for the project's windows: made at once it would
   * stand among them unknown to the project, and a file given to a window that is going would go
   * with it. Once the app is leaving it does nothing: a window made then would keep it open.
   *
   * @web-only upstream closes its windows in one go, with nothing let in between
   */
  function outside(run) {
    if (leaving) return undefined;
    if (!switching) return run();
    heldBack.push(run);
    return undefined;
  }

  /** What waited for the switch, now that it is over or has failed: each by itself. */
  function runHeldBack() {
    for (const run of heldBack.splice(0)) {
      try {
        run();
      } catch (error) {
        console.error(error);
      }
    }
  }

  /**
   * A tab for what a page handed over, beside `page`, in front — or, `page` gone in a switch
   * meanwhile, nothing: the pane or the files it offered went with it. Paths are the system's.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
   */
  function openHanded(handover, page) {
    if (page !== undefined && page.isDestroyed()) {
      if (handover.kind !== "paths") return;
      page = front();
    }
    const made = makeWindow({ handover }, page);
    // Files in a tab of their own: the tab made of them knows the one they were let go on — the
    // strip's, the zone's — and the system's have none (`closeEmptyNewTab`).
    if (handover.kind === "files" || handover.kind === "paths") {
      madeForFiles.set(made, handover.kind === "files" || handover.dropped === true ? page : null);
    }
    if (page !== undefined) made.focus();
  }

  /**
   * The tabs made of files, by the tab they were let go on, or null for none (`openHanded`).
   */
  const madeForFiles = new WeakMap();
  /** Those of them being closed as empty, which take no more files (`takeHanded`). */
  const goingEmpty = new WeakSet();

  /**
   * A tab made of files in which nothing opened — a file is open elsewhere and stays there or was
   * shown there, or could not be read — is not left behind: it goes, unless no tab was let go on
   * and it is the only dump tab. The tab the files were let go on comes back to the front, unless a
   * file was shown where it is open, or another window has the keyboard now. `shownElsewhere` is
   * the page's word for the first, as the tab that shows the file may come forward only after this
   * one has gone. Whether it goes.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.openInNewTab
   */
  function closeEmptyNewTab(page, shownElsewhere = false) {
    if (!madeForFiles.has(page) || page.isDestroyed()) return false;
    const anchor = madeForFiles.get(page);
    if (anchor == null && !live().some((one) => one !== page)) return false;
    // No window has it while a drop from another app is still bringing the app forward.
    const wasInFront =
      !shownElsewhere && (BrowserWindow.getFocusedWindow() == null || page.isFocused?.() === true);
    goingEmpty.add(page);
    void Promise.resolve(page.close()).then((closed) => {
      goingEmpty.delete(page);
      const untaken = handed.get(page) ?? [];
      if (closed === false) {
        if (untaken.length > 0) page.webContents.send("files:handed");
        return;
      }
      if (wasInFront && anchor != null && !anchor.isDestroyed()) anchor.focus();
      // Handed to it meanwhile, while it said what could not be opened: they do not go with it.
      handed.delete(page);
      for (const { paths } of untaken) outside(() => handFiles(paths));
    });
    return true;
  }

  /** The window's page says whether it carries what its restore could not open. */
  function setCarries(window, on) {
    carries.set(window, on === true);
  }

  /**
   * The window's page says whether its record is still being restored, and whether only because it
   * waits for the person's click.
   */
  function setRestoring(window, on, waiting) {
    restoringNow.set(window, on === true);
    waitingNow.set(window, on === true && waiting === true);
    if (!live().some(runsRestore)) episode = undefined;
    for (const heard of [...restoreHeard]) heard();
  }

  /**
   * The restore running now — a launch's windows or a project's being put back — for as long as
   * any of them runs its restore: what is the restore's and no one page's (`ServerSilence`) is
   * kept on it. Once none runs, the next is another.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.isRestoring
   */
  let episode;
  function restoreEpisode() {
    if (!live().some(runsRestore)) {
      episode = undefined;
      return undefined;
    }
    episode ??= {};
    return episode;
  }

  /** Whether a restore is running in `window` now: one that waits for a click is not. */
  const runsRestore = (window) =>
    !window.isDestroyed() &&
    !pageGone.has(window) &&
    restoringNow.get(window) === true &&
    waitingNow.get(window) !== true;

  /** Each window's restore as its page has told it (`restoreProgress.cjs`, `track`). */
  const restoreTracks = new WeakMap();
  /** The windows whose page does not answer: their restore holds the window over the app no more. */
  const hung = new WeakSet();
  /** In which order the pages were heard, for the document the window names. */
  let heardCount = 0;
  /**
   * The window over the app while a restore runs: its handle, the step it shows — never one it
   * has gone past — what waits for it to go, and the timer that takes it down when no page has
   * said anything for too long.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   */
  let restoreUp;
  /**
   * What the launch, or the opening of a project, brought to the front — an app's own tab among
   * them: it has the focus again once the window over the app is down.
   */
  let restoreFront;

  /**
   * How `window`'s restore stands, as its page says: the first word of a restore with something to
   * put back brings the window over the app up, at once.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.show
   * @upstream-differs up at a page's first word, where upstream's comes up before the first window:
   *   only a page knows whether its record has anything in it
   */
  function restoreProgress(window, given) {
    const standing = standingOf(given);
    if (standing === undefined || window.isDestroyed() || leaving || quitting) return;
    heardCount += 1;
    restoreTracks.set(window, track(restoreTracks.get(window), standing, heardCount));
    if (restoreUp === undefined) {
      // Once down — through, or taken down by the timer or for a page that does not answer — it
      // is not raised again within this restore: the person may be at work in the other tabs.
      if (standing.finished || showRestore === undefined || restoreEpisode()?.windowWent) return;
      let handle;
      try {
        handle = showRestore(() => restoreDown());
      } catch {
        return;
      }
      if (handle === undefined) return;
      restoreUp = {
        handle,
        floor: 0,
        waiters: [],
        stall: undefined,
        project: projectInfo()?.name,
      };
      onRestoreHeld?.(true);
    }
    restoreMoved();
  }

  /**
   * The restore of every window taken together: one that has not said anything yet counts as at
   * its first step, one whose restore ended — done, failed, waiting for a click, its page gone or
   * not answering — as through.
   */
  function restoresTold() {
    return live().flatMap((window) => {
      const runs = runsRestore(window) && !hung.has(window);
      const told = restoreTracks.get(window);
      if (told === undefined) {
        return runs
          ? [
              {
                step: "files",
                item: "",
                finished: false,
                heard: 0,
                steps: { files: { done: 0, total: 1, fraction: 0 } },
              },
            ]
          : [];
      }
      return [runs ? told : { ...told, finished: true }];
    });
  }

  /**
   * The window over the app told how the restore stands, or — every window through — the windows
   * arranged and the window taken down. A page that says nothing for `restoreStallMs` takes it down
   * too: the window over the app never stays.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   */
  function restoreMoved() {
    const up = restoreUp;
    if (up === undefined) return;
    clearTimeout(up.stall);
    const standing = combine(restoresTold(), up.floor);
    if (standing !== undefined) {
      up.floor = STEPS.indexOf(standing.step);
      up.handle.update({ ...standing, project: up.project });
      up.stall = setTimeout(restoreDown, restoreStallMs);
      // Nothing the process waits for.
      up.stall.unref?.();
      return;
    }
    // Every window arranged, one by one, and the one in front made the key window.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
    const all = live();
    for (const [index] of all.entries()) {
      up.handle.update({
        step: "windows",
        done: index + 1,
        total: all.length,
        fraction: (index + 1) / Math.max(all.length, 1),
        item: "",
        project: up.project,
      });
    }
    restoreDown();
    // The tab the launch brought to the front has the focus again — an app's own tab too; nothing
    // else is selected over it.
    const there =
      restoreFront !== undefined && !restoreFront.isDestroyed() ? restoreFront : front();
    there?.focus();
  }

  /**
   * The window over the app down, and every other free again; what waited for it goes on — the
   * warnings among it, which come after it.
   *
   * @upstream ByteRipperApp/Workspace/RestoreProgress.swift#RestoreProgressWindow.close
   */
  function restoreDown() {
    const up = restoreUp;
    if (up === undefined) return;
    restoreUp = undefined;
    const running = restoreEpisode();
    if (running !== undefined) running.windowWent = true;
    clearTimeout(up.stall);
    try {
      up.handle.close();
    } finally {
      onRestoreHeld?.(false);
      for (const resolve of up.waiters) resolve();
    }
  }

  /** Settles once the window over the app is down: at once when there is none. */
  function restoreShown() {
    const up = restoreUp;
    if (up === undefined) return Promise.resolve();
    return new Promise((resolve) => up.waiters.push(resolve));
  }

  /**
   * Whether a restore runs that holds the app: the window over it is up. A restore with nothing to
   * put back puts none up, and ends before anything could wait for it.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.isRestoring
   */
  const restoreRuns = () => restoreUp !== undefined;

  /**
   * Settles once the window over the app is down and, after it, once no page runs its restore any
   * more — bounded (`restoresEnded`): a window taken down by the timer leaves pages still being
   * filled.
   */
  const restoreOver = () => restoreShown().then(() => restoresEnded(live()));

  /** Whether what comes in waits for a restore: its window up, or taken down with pages still at it. */
  const restoreHolds = () =>
    restoreRuns() || (restoreEpisode()?.windowWent === true && live().some(runsRestore));

  // Whatever a page says of its restore, and its going, moves the window over the app on.
  restoreHeard.add(() => restoreMoved());

  /** A page whose process went answers nothing and runs no restore; loaded again, it is a page. */
  function watchPage(window) {
    window.webContents.on?.("render-process-gone", () => {
      pageGone.add(window);
      wakeGone(window);
    });
    // A page that does not answer holds the window over the app no longer; answering again, its
    // restore counts as it stands.
    window.webContents.on?.("unresponsive", () => {
      hung.add(window);
      restoreMoved();
    });
    window.webContents.on?.("responsive", () => {
      hung.delete(window);
      restoreMoved();
    });
    window.webContents.on?.("did-finish-load", () => {
      pageGone.delete(window);
      for (const resolve of loadWaiters.get(window) ?? []) resolve();
      loadWaiters.delete(window);
    });
  }

  /** Settles when the page in `window` has next been loaded. */
  function whenLoaded(window) {
    return new Promise((resolve) => {
      if (window.isDestroyed()) return;
      loadWaiters.set(window, [...(loadWaiters.get(window) ?? []), resolve]);
    });
  }

  /**
   * Settles when the page in `window` has been loaded again, what it was asked gone with the page
   * before it. The load of one still loading now is not that: it is asked once it is there.
   */
  async function whenLoadedAgain(window) {
    if (!window.isDestroyed() && window.webContents.isLoadingMainFrame?.() === true) {
      await whenLoaded(window);
    }
    await whenLoaded(window);
  }

  /** `window` closed, or its page's process went: what waits for it, or for a restore, is told. */
  function wakeGone(window) {
    for (const resolve of goneWaiters.get(window) ?? []) resolve();
    goneWaiters.delete(window);
    if (!live().some(runsRestore)) episode = undefined;
    for (const heard of [...restoreHeard]) heard();
  }

  /** Settles when `window` closes or its page's process goes. */
  function whenGone(window) {
    return new Promise((resolve) => {
      if (window.isDestroyed() || pageGone.has(window)) {
        resolve();
        return;
      }
      goneWaiters.set(window, [...(goneWaiters.get(window) ?? []), resolve]);
    });
  }

  /**
   * One of the page's answers, as `call` gets it — or `undefined` once the window has closed, its
   * page's process has gone, or `PROJECT_CHANGE_MS` has passed: a page that will never answer
   * does not hold the command for good.
   */
  async function answerOf(window, name, ...args) {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(undefined), PROJECT_CHANGE_MS);
    });
    try {
      return await Promise.race([call(window, name, ...args), whenGone(window), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One of the page's questions, put to the person in it: `{ value }`, what the page answered, or
   * nothing in it when there is no answer to come — the window has closed, its page's process has
   * gone, the page was loaded again, or it has hung — or `{ cancelled: true }` once `cancelled`
   * settles. No time limit on the person, who may think as long as they like: the page itself is
   * asked meanwhile whether it is there, and one that misses `MISSED_CALLS` in a row is taken as
   * hung, so what waits for the answer is never held for good. A page whose answer is no longer
   * waited for is told so, and its walk ends: its questions come down, and it closes nothing for a
   * command that is over.
   */
  async function putToPerson(window, name, args, cancelled = undefined) {
    let over = false;
    let answered = false;
    const hung = async () => {
      for (let missed = 0; !over && missed < MISSED_CALLS; ) {
        await new Promise((resolve) => setTimeout(resolve, queryTimeoutMs));
        if (over) return {};
        missed = (await callBriefly(window, "isThere")) === true ? 0 : missed + 1;
      }
      return {};
    };
    try {
      return await Promise.race([
        call(window, name, ...args).then((value) => {
          answered = true;
          return { value };
        }),
        whenGone(window).then(() => ({})),
        whenLoadedAgain(window).then(() => ({})),
        hung(),
        ...(cancelled === undefined ? [] : [cancelled.then(() => ({ cancelled: true }))]),
      ]);
    } finally {
      over = true;
      if (!answered && !window.isDestroyed() && !pageGone.has(window)) {
        void call(window, "stopConfirming");
      }
    }
  }

  /**
   * Runs a project command's `ask`, handing it what settles when a quit cancels the command: its
   * answer, or `undefined` — taken as Cancel — once the command was cancelled.
   */
  async function cancellable(ask) {
    if (quitWaits) {
      workCancelled = true;
      return undefined;
    }
    const cancelled = new Promise((resolve) => {
      cancelQuestion = resolve;
    });
    try {
      const answer = await ask(cancelled);
      // An answer after the cancel is no answer: the command does nothing with it.
      return workCancelled ? undefined : answer;
    } finally {
      cancelQuestion = undefined;
    }
  }

  /**
   * A project command's question to the person in `window`, and its answer — or `undefined`, taken
   * as Cancel, when none is to come (`putToPerson`) or a quit has cancelled the command.
   */
  async function question(window, name) {
    return cancellable(async (cancelled) => (await putToPerson(window, name, [], cancelled)).value);
  }

  /**
   * Runs `work`, a project command, alone: `busy` — what it answers — while another runs. A quit
   * waits for the one running (`quit`).
   */
  async function alone(work, busy) {
    if (projectWork !== undefined || leaving) return busy;
    workCancelled = false;
    const running = work();
    projectWork = running.catch(() => undefined);
    try {
      return await running;
    } finally {
      projectWork = undefined;
    }
  }

  /**
   * Until no window of `windows` runs its restore any more, or `RESTORE_WAIT_MS` has gone by: what
   * a restore still running would record goes into the place it started in.
   */
  function restoresEnded(windows) {
    if (!windows.some(runsRestore)) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(late);
        restoreHeard.delete(heard);
        resolve();
      };
      const heard = () => {
        if (!windows.some(runsRestore)) done();
      };
      const late = setTimeout(done, RESTORE_WAIT_MS);
      restoreHeard.add(heard);
    });
  }

  /**
   * A tab closed in the middle of its restore, or waiting for a click: its record is not touched —
   * what had not come back yet is in it still — and its id is carried to the next launch; in a
   * project its workspace stays as the project's file held it.
   */
  function keepWhole(window, id) {
    if (project !== undefined) {
      const workspace = projectTabs.get(window);
      if (workspace !== undefined) {
        projectCarried.set(id, { workspace, keys: projectKeys.get(window) });
        recordProject();
      }
      return;
    }
    carried.add(id);
  }

  /**
   * A tab closed while it carried something: the session's record is emptied of what was open, by
   * another window's page, and its id kept for the next launch; a project keeps the tab's
   * workspace, so emptied, as a window of its own, and the kept files it names.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.carry
   */
  function keepCarried(window, id, next) {
    if (project !== undefined) {
      const workspace = projectTabs.get(window);
      const unopened = workspace?.unopened;
      projectCarried.set(id, {
        workspace:
          Array.isArray(unopened) && unopened.length > 0
            ? { version: workspace.version, tab: EMPTY_TAB, unopened }
            : workspace,
        // Unknown while the page has not named its files yet: then nothing is cleaned while the
        // closed tab is kept, rather than its files going.
        keys: projectKeys.get(window),
      });
      recordProject();
      return;
    }
    carried.add(id);
    if (next !== undefined) void call(next, "keepCarried", id);
  }

  /**
   * A tab of its own, behind the others, for workspace `id`, which carries what `asker`'s restore
   * had no free slot for — seeded with `workspace` in a project.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   */
  function openCarried(asker, id, workspace) {
    if (quitting || leaving || switching) return false;
    const seeded = project !== undefined && workspace !== undefined;
    makeWindow({ id, ...(seeded ? { seed: workspace } : {}) });
    // In a project the tab is in the project's file at once (`makeWindow`), before its page
    // records: a crash or a quit before then keeps it.
    if (seeded) recordProject();
    if (asker !== undefined && !asker.isDestroyed()) asker.focus();
    return true;
  }

  /**
   * The window's page says which workspace it is, whether it records it, and whether it is left out
   * of what is written: a tab showing a module of the analysis server's catalogue alone.
   */
  function hold(window, id, restores, leftOut = false) {
    holds.set(window, { id: String(id), restores: restores === true, leftOut });
    // It is recorded into the project afresh once it holds anything else.
    if (leftOut) {
      projectTabs.delete(window);
      projectKeys.delete(window);
    }
    record();
  }

  /**
   * The tabs that are written: every one but those read from the analysis server.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
   */
  const kept = () => live().filter((window) => holds.get(window)?.leftOut !== true);

  /** The window's menu bar, from the page in it. */
  function setMenu(window, menu) {
    menus.set(window, menu);
    // A tab shows its menu only while it is the frame's selected one (`tabs.cjs`).
    const focused = window.isFocused?.() ?? BrowserWindow.getFocusedWindow() === window;
    if (process.platform === "darwin" && focused) Menu.setApplicationMenu(menu);
    // A tab keeps it on a Mac as well, for a title bar that draws it (`tabs.cjs`, T7).
    if (process.platform !== "darwin" || window.frame !== undefined) window.setMenu(menu);
  }

  /**
   * The page's last snapshot, written, and whether leaving it would lose work it must ask about.
   * A page that cannot say — it hangs, its renderer has gone, or it is not up yet and has nothing
   * to answer with — is given the time a page has, asked again meanwhile, and then asked about as
   * one that would: what it holds is not known to be nothing, and the question is the shell's own,
   * which a page that cannot answer does not hold up, so leaving is always the person's to choose.
   *
   * @upstream-differs upstream's windows answer on the spot or with a sheet the quit waits for, and
   *   a window there that cannot answer is an app that cannot quit
   */
  async function query(window) {
    silent.delete(window);
    const deadline = Date.now() + queryTimeoutMs;
    for (;;) {
      const answer = await callBriefly(window, "quit");
      if (answer !== undefined && answer !== null) return answer.asks === true;
      if (window.isDestroyed()) return false;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, queryTimeoutMs)));
    }
    silent.add(window);
    return true;
  }
  /** The windows that could not say, at the last `query`: not called again while it goes on. */
  const silent = new WeakSet();

  /**
   * What closing `window` asks, asked in its own page: each panel holding something a close would
   * lose, innermost first, a part offered Update in Parent, and then its files — but for what the
   * workspace holds as it is, with `keeping`. Answers whether it may go. A page that cannot ask —
   * it hangs, before the question or under it, or its process has gone — does not hold the answer
   * up: the shell asks its own question over the window instead.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab.confirmClose
   * @upstream-differs a page is a process of its own that may hang or go; upstream's window is asked
   *   in the app's own
   */
  async function confirmClose(window, keeping, cancelled = undefined) {
    if (!silent.has(window) && !pageGone.has(window)) {
      const answer = await putToPerson(window, "confirmClose", [keeping], cancelled);
      if (answer.cancelled === true) return false;
      if (typeof answer.value === "boolean") return answer.value;
      if (window.isDestroyed()) return true;
    }
    return confirmLeave(window);
  }

  /**
   * Every tab that holds documents written and asked whether it holds work the workspace cannot
   * keep, and each that does asked about it in turn, the window in front first and the Analysis
   * Server's tab last, brought forward to ask: answers whether
   * every one agreed, stopping at the first that says no. An answer takes time in which a window
   * could change, or a new one open, so once any was asked everything is written and asked again: a
   * window that holds something by then, and has not agreed yet, is asked too, once.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.askToClose
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.recordFinal
   */
  async function askToClose(ask, leftOut = () => false) {
    const agreed = new Set();
    for (;;) {
      const windows = tabsWithPanels().filter((window) => !leftOut(window));
      const asks = await Promise.all(
        windows.map((window) => (agreed.has(window) && silent.has(window) ? false : query(window)))
      );
      // A project that cannot be written is left as upstream leaves it: its last snapshot is
      // written in the background, and a failure there stops nothing.
      // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeKept
      writeProjectNow();
      const asking = windows.filter((window, index) => asks[index] && !agreed.has(window));
      if (asking.length === 0) return true;
      for (const window of asking) {
        if (window.isDestroyed()) continue;
        window.show();
        window.focus();
        if (!(await ask(window))) return false;
        agreed.add(window);
      }
    }
  }

  /**
   * What a tab's own close asks (`tabs.cjs`): whether it may go now, asked in its page about
   * everything it holds, since a tab closed on its own leaves the workspace — or nothing said, for
   * a page with nothing to ask about, which closes in the ordinary way.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.mayClose
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.windowShouldClose
   */
  async function mayClose(window) {
    if (!tabsWithPanels().includes(window)) return undefined;
    // A page still loading holds nothing yet, and what its restore would bring back is kept.
    if (!pageGone.has(window) && window.webContents.isLoadingMainFrame?.() === true) {
      return undefined;
    }
    let late;
    silent.delete(window);
    const said = pageGone.has(window)
      ? { gone: true }
      : await Promise.race([
          call(window, "unsaved").then((count) => ({ count })),
          whenGone(window).then(() => ({ gone: true })),
          new Promise((resolve) => {
            late = setTimeout(() => resolve({ gone: true }), queryTimeoutMs);
          }),
        ]);
    clearTimeout(late);
    if (window.isDestroyed()) return true;
    if (said.gone === true) silent.add(window);
    else if (!(said.count > 0)) {
      await leaves(window);
      return undefined;
    }
    window.show();
    const agreed = await confirmClose(window, false);
    if (agreed) await leaves(window);
    else onStayed?.();
    return agreed;
  }

  /**
   * The page in `window` told that it goes: it records nothing any more, and what it was recording
   * is through. A record written on its way out would come after the one that forgets it, or that
   * leaves in it only what it carries. No call of the agent's is sent to it either: an edit it
   * answered as made would go with it. A page known not to answer is not waited for.
   *
   * @web-only a tab here writes a record of its own, where upstream's next snapshot leaves it out
   */
  async function leaves(window) {
    if (!window.isDestroyed()) onGoing?.(window, true);
    if (silent.has(window) || pageGone.has(window)) return;
    await callBriefly(window, "leaves", true);
  }

  /** Its own `beforeunload` kept `window` after all: it records, and runs calls, as before. */
  function stays(window) {
    if (window === undefined || window.isDestroyed()) return;
    onGoing?.(window, false);
    void call(window, "leaves", false);
  }

  /**
   * Every one of `tabs` gone, each page told so first: what it holds back until it goes — the
   * functions seen last, the counts of the agent's calls — is written. `PAGES_GO_MS` for all of
   * them and no more; one that hangs goes without.
   *
   * @upstream-differs upstream's windows go with the process, whose own quit writes what they held
   */
  async function letGo(tabs) {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, PAGES_GO_MS);
    });
    await Promise.race([
      Promise.allSettled(
        tabs.map(async (tab) => {
          await leaves(tab);
          await tab.leave?.();
        })
      ),
      late,
    ]);
    clearTimeout(timer);
    for (const tab of tabs) if (!tab.isDestroyed()) tab.destroy();
  }

  /**
   * File ▸ Exit, ⌘Q, the last window's ✕ and the update installer: the structure is written as it
   * stands, every page writes its last snapshot and says whether it holds work it cannot keep,
   * and each that does asks, the window in front first — and only once every one has agreed do
   * the windows go. An answer to stay keeps them all, as upstream's quit does.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.applicationShouldTerminate
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.askBeforeQuitting
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.freezeOrder
   * @upstream-differs no "You have N documents…" question first: each window asks in turn, which
   *   is the Review Changes… path upstream's question leads to
   */
  async function quit() {
    // A project command at one of its questions has switched nothing yet: it is cancelled, so a
    // page that never answers does not hold the quit. Any other ends first — half-way, it would
    // leave its project half-written; a folder panel up is the person's, and is waited for.
    if (cancelQuestion !== undefined) {
      workCancelled = true;
      cancelQuestion();
    }
    quitWaits = true;
    try {
      while (projectWork !== undefined) await projectWork;
    } finally {
      quitWaits = false;
    }
    if (quitting || leaving || switching) return;
    // Half a restore holds nothing of its own to ask about: the workspace written for it is the one
    // it reads. Only the tabs running their restore are left out of the questions; every other is
    // asked, and gives its last snapshot, as ever — the window over the app may have gone with
    // people at work in them.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.applicationShouldTerminate
    const restoring = new Set(live().filter(runsRestore));
    restoreDown();
    writeNow();
    const frozen = structure();
    quitting = true;
    // A file saved under a new name in the questions is written by that name, as upstream's quit
    // takes one more snapshot once it is agreed.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.quitAfterLastSnapshot
    let agreed = false;
    try {
      agreed = await askToClose(
        (window) => confirmClose(window, true),
        (window) => restoring.has(window)
      );
    } finally {
      // A question that failed is no word to go, and the next Exit asks again.
      if (!agreed) {
        quitting = false;
        // What the pages said while they were asked was not written then.
        record();
        onStayed?.();
        // The token may have gone while they were asked.
        void analysisServerChanged();
      }
    }
    if (!agreed) return;
    writeLastPanels(frozen);
    leaving = true;
    await letGo([...live(), ...own.values()]);
    // Whatever stands all the same goes too: one window left would keep the app open, and Exit
    // does nothing any more.
    for (const one of [...live(), ...own.values()]) if (!one.isDestroyed()) one.destroy();
    app.quit();
  }

  /**
   * The structure as it stood when the quit began, with the Analysis Server's Code panels as its
   * page said them last, answering the quit. A project's file has them already (`askToClose`).
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.quitAfterLastSnapshot
   */
  function writeLastPanels(frozen) {
    const server = own.get(PANELS_KIND);
    const at = frozen.windows.findIndex((one) => one.own === PANELS_KIND);
    if (server === undefined || server.isDestroyed() || at < 0) return;
    const { codePanels: _before, ...entry } = frozen.windows[at];
    const windows = frozen.windows.with(at, { ...entry, ...ownEntry(server) });
    try {
      store.write({ ...frozen, windows });
    } catch {
      // What was written as the quit began stays.
    }
  }

  // ⌘Q from a Mac's application menu, and the system's own quit: the same walk as Exit.
  app.on("before-quit", (event) => {
    // Between a switch's windows there may be none: the quit waits for the project's (`quit`).
    if (leaving || (!switching && !anyTab())) return;
    event.preventDefault();
    void quit();
  });
  // The help does not hold the app open: the last tab closing is the quit, which takes it with it
  // (`quit`).
  app.on("window-all-closed", () => {
    if (switching) return;
    leaving = true;
    app.quit();
  });

  /**
   * Every window closed — what each holds is written or answered for already — and `windows`
   * opened in their place, the front one made last and focused. What is asked for from outside
   * meanwhile, and the files no page has taken yet, wait for them (`outside`). Where they cannot
   * be made there is one empty window and no project: an empty one of the project's would be
   * written over what its file holds.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeEverythingKept
   */
  async function replaceWindows(windows) {
    switching = true;
    // The app's tabs go with the session they were part of; the project's own come back with it.
    // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeEverythingKept
    const tabs = [...live(), ...ownTabs()];
    try {
      if (tabs.length > 0) await letGo(tabs);
      projectTabs = new WeakMap();
      projectKeys = new WeakMap();
      const shown = makeAll(windows.length === 0 ? [{}] : windows);
      switching = false;
      restoreFront = shown ?? front();
      restoreFront?.focus();
      writeNow();
    } catch (error) {
      project = undefined;
      for (const one of [...live(), ...ownTabs()]) if (!one.isDestroyed()) one.destroy();
      throw error;
    } finally {
      switching = false;
      const untaken = tabs.flatMap((tab) => handed.get(tab) ?? []);
      heldBack.unshift(
        ...untaken.map(
          ({ paths }) =>
            () =>
              handFiles(paths)
        )
      );
      runHeldBack();
      // A project of app tabs alone is opened as it is, with no empty window beside them.
      // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
      if (live().length === 0 && ownTabs().length === 0) makeWindow();
    }
  }

  /**
   * The windows `list` holds, front to back — its entries grouped into windows of tabs
   * (`groupedWindows`) — made back to front, so the front one ends up in front: each window's tabs
   * in strip order, and the one it showed shown. `last` goes to the tab made last. Answers the tab
   * the front window shows.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   */
  function makeAll(list, last = {}) {
    const groups = groupedWindows(list).reverse();
    // `last` goes to the workspace's tab made last, not to an app tab made after it.
    const lastTab = groups.flat().findLast((one) => one.own === undefined);
    let shown;
    for (const group of groups) {
      let previous;
      let chosen;
      for (const one of group) {
        let made;
        if (one.own !== undefined) {
          made = restoreOwnTab(one, previous);
          if (made === undefined) continue;
        } else {
          made = makeWindow(one === lastTab ? { ...one, ...last } : one, previous);
        }
        previous = made;
        if (one.selected === true || chosen === undefined) chosen = made;
      }
      chosen?.show?.();
      shown = chosen ?? shown;
    }
    return shown;
  }

  /**
   * An app tab a workspace kept, put back after `previous`, the tab before it in its window — or,
   * first in a window that holds only app tabs, in a window of its own at the frame kept — with the
   * Annotations' cards selected again, or the Analysis Server's Code panels to bring back. A kind
   * this build does not know, or one already open, is passed over.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreAppTabs
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.restore
   * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.restore
   * @upstream-differs made in strip order with the windows' tabs, where upstream adds them at their
   *   places once the windows are made
   */
  function restoreOwnTab(entry, previous) {
    const kind = entry.own;
    if (!OWN_TABS.includes(kind) || own.get(kind)?.isDestroyed() === false) return undefined;
    if (withoutServer(kind)) return undefined;
    const kept = writtenOwnState(ownStateOf(kind, entry));
    const message = Object.keys(kept).length > 0 ? kept : undefined;
    const bounds =
      previous === undefined
        ? reachableFrame(
            entry.frame,
            screen.getAllDisplays().map((display) => display.workArea)
          )
        : undefined;
    const tab =
      previous !== undefined
        ? createOwn(kind, undefined, message, true, previous)
        : createOwn(kind, bounds ?? ownSizeOf(kind), message, true, undefined, true);
    if (tab === undefined) return undefined;
    // Kept as read until the page says otherwise: a quit before it is up loses nothing.
    if (message !== undefined) ownStates.set(tab, kept);
    keepOwnTab(kind, tab);
    return tab;
  }

  /**
   * `tab` the app's one of `kind`, recorded where it stands as it opens, moves and closes. The
   * last tab of the app closing is the quit, which keeps it with the rest: what it holds is asked
   * there (`quit`), as upstream's app tab terminates the app rather than close.
   *
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.shouldClose
   */
  function keepOwnTab(kind, tab) {
    own.set(kind, tab);
    watchPage(tab);
    tab.on("close", (event) => {
      if (leaving || quitting || switching || live().length > 0) return;
      if (ownTabs().some((one) => one !== tab)) return;
      event.preventDefault();
      // Handed back to a tab's close (`tabs.cjs`), whose queue waits for the quit's questions.
      event.quit = quit();
    });
    tab.on("closed", () => {
      wakeGone(tab);
      if (own.get(kind) === tab) own.delete(kind);
      record();
    });
    tab.on("move", record);
    tab.on("focus", record);
    record();
  }

  /**
   * The page of an app tab says what it shows: the Annotations' cards selected, the Analysis
   * Server's Code panels. Answers what was taken of it.
   */
  function setOwnState(tab, state) {
    const taken = ownStateOf(ownKindOf(tab), state);
    if (taken === undefined) return undefined;
    ownStates.set(tab, taken);
    record();
    return taken;
  }

  /** The windows a project holds, opened in place of every window open now. */
  async function openProjectWindows(folder, windows) {
    project = folder;
    // What the session or the project left carried goes with it, as upstream's `switchTo` lets
    // its carry go; a project's own come back as its windows.
    carried.clear();
    projectCarried.clear();
    await replaceWindows(
      windows.map((one) =>
        typeof one.own === "string"
          ? ownRestored(one)
          : {
              ...(typeof one.id === "string" ? { id: one.id } : {}),
              ...(one.frame === undefined ? {} : { frame: one.frame }),
              ...(Number.isInteger(one.window) ? { window: one.window } : {}),
              ...(one.selected === true ? { selected: true } : {}),
              seed: one.workspace,
            }
      )
    );
  }

  /**
   * Clears the app for another project: the open project is written and goes, asked only about
   * what it does not hold (`closeKept`); the session without a project, when it holds anything, is
   * offered to be saved as one, and otherwise each window asks about what would be lost. Answers
   * whether to go on — or, the session saved as a project that did not hold, what the page is to
   * say of it.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.leaveCurrentSession
   */
  async function leaveCurrent(issuer, suggestedName) {
    if (project !== undefined) return closeKept();
    const windows = live();
    const holding = await Promise.all(
      windows.map((window) => callBriefly(window, "holdsAnything"))
    );
    // The Annotations, Agent or CPUID Lookup tab is something a project would keep as well.
    // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.sessionHoldsAnything
    if (!holding.some((one) => one === true) && ownTabs().length === 0) return true;
    const answer = await question(issuer, "askSaveSession");
    // A save that did not hold says why, as the command it was asked for would (G147).
    if (answer === "save") {
      const saved = await saveAsProjectNow(issuer, suggestedName);
      if (saved.ok === true) return true;
      return saved.error === undefined
        ? false
        : { error: saved.error, name: saved.name, ...(saved.lacks ? { lacks: saved.lacks } : {}) };
    }
    if (answer !== "discard") return false;
    // While one tab asks, the others are the person's still: a tab opened meanwhile is asked too,
    // and one that holds more than it held when it agreed, again.
    const agreed = new Map();
    for (;;) {
      const asking = [];
      for (const window of tabsWithPanels()) {
        const held = await callBriefly(window, "unsaved");
        if (!agreed.has(window) || held > agreed.get(window)) asking.push([window, held]);
      }
      if (asking.length === 0) break;
      for (const [window, held] of asking) {
        if (window.isDestroyed()) continue;
        // In front to ask, where it has something to ask about.
        if (held > 0) {
          window.show();
          window.focus();
        }
        if ((await question(window, "confirmDiscard")) !== true) return false;
        // What it agreed to lose is still there, a file not saved.
        agreed.set(window, (await callBriefly(window, "unsaved")) ?? 0);
      }
    }
    await Promise.all(live().map((window) => answerOf(window, "discard")));
    return true;
  }

  /**
   * File ▸ Open Project… and Open Recent Project: the project in a folder — or in the one project
   * folder inside it — opened in place of every window. A path the page names is opened only when
   * it is one of the recent projects. Answers what the page is to say.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.openProject
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.openRecentProject
   */
  function openProject(issuer, given, suggestedName) {
    // One opened while another is being put back waits for it: its windows are still being filled.
    // @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.openProject
    if (projectWork === undefined && !leaving && restoreHolds()) {
      return restoreOver().then(() =>
        leaving || quitting ? {} : openProject(issuer, given, suggestedName)
      );
    }
    return alone(() => openProjectNow(issuer, given, suggestedName), {});
  }

  async function openProjectNow(issuer, given, suggestedName) {
    if (given !== undefined && !projects.recent.has(given)) return {};
    const chosen = given ?? (await pickProjectToOpen(issuer));
    if (chosen === undefined) return {};
    const folder = projects.locate(chosen);
    const loaded =
      folder === undefined ? { failure: { kind: "unreadable" } } : projects.load(folder);
    const windows = loaded.windows;
    // A newer build's project, or one older than any this build reads, is refused with a reason.
    if (windows === undefined) {
      return { error: loaded.failure.kind, name: projects.projectName(chosen) };
    }
    // Open already: a window of it comes forward, over the app's tab it may have been asked from.
    if (folder === project) {
      const there = front();
      there?.show();
      there?.focus();
      return {};
    }
    const left = await leaveCurrent(issuer, suggestedName);
    if (left !== true) return left === false ? {} : left;
    projects.recent.record(folder);
    await openProjectWindows(folder, windows);
    return {};
  }

  /**
   * File ▸ Save as Project…: every window — the session, or the open project — written into a new
   * project, which is then the one open.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveAsProject
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.saveSession
   */
  function saveAsProject(issuer, suggestedName) {
    return alone(() => saveAsProjectNow(issuer, suggestedName), { ok: false });
  }

  async function saveAsProjectNow(issuer, suggestedName) {
    const before = project;
    const name = project === undefined ? suggestedName : projects.projectName(project);
    const chosen = await pickProjectToSave(issuer, `${name}.brw`);
    if (chosen === undefined) return { ok: false };
    // A page whose process went records nothing: refused at once, not after the wait.
    if (live().some((window) => pageGone.has(window))) {
      return { ok: false, error: "unwritable", name: projects.projectName(chosen) };
    }
    // A restore still running records into the place it started in, and a tab of it would be
    // left out of the new project: it is let finish first. A tab that waits for its click is
    // recorded into the new project by its page, what waits included.
    await restoresEnded(live());
    // The Analysis Server's Code panels go into the project as they stand now.
    const server = own.get(PANELS_KIND);
    if (server !== undefined && !server.isDestroyed() && !pageGone.has(server)) {
      await callBriefly(server, "quit");
    }
    // One that hangs would be left out, and what it holds with it: nothing is switched, and the
    // answer is upstream's own, whose recorder writes no project while a restore runs.
    if (live().some(runsRestore) || live().some((window) => pageGone.has(window))) {
      return { ok: false, error: "unwritable", name: projects.projectName(chosen) };
    }
    // The app may have moved on meanwhile — a quit, another project — and nothing at the chosen
    // folder is touched then.
    if (quitting || leaving || switching || project !== before || !anyTab()) {
      return { ok: false };
    }
    const was = project;
    const windows = live();
    // The project being left keeps what it had up to now.
    if (was !== undefined) {
      await Promise.all(windows.map((window) => callBriefly(window, "quit")));
      const written = writeProjectNow();
      // Saved over itself, the project is written where it stands, its Kept files with it:
      // emptied first, it would lose what a tab waiting for its click holds only there.
      // @upstream-differs upstream removes the folder chosen first, the project open included; it
      //   has no tabs waiting for a click whose content is only in that folder's Kept files
      if (projects.isSameFolder(chosen, was)) {
        return written
          ? { ok: true }
          : { ok: false, error: "unwritable", name: projects.projectName(chosen) };
      }
    }
    let folder;
    try {
      folder = projects.prepare(chosen, name);
    } catch {
      return { ok: false, error: "unwritable", name: projects.projectName(chosen) };
    }
    project = folder;
    const tabsBefore = projectTabs;
    const keysBefore = projectKeys;
    projectTabs = new WeakMap();
    projectKeys = new WeakMap();
    // The project being left stays readable while the pages move into the new one what waits for
    // a click there (`hostDisk.cjs`).
    // The closed tabs kept with what they carried are let go with the place being left, as
    // upstream's switchTo lets the carry go (`carry = nil`). A project being left keeps them in
    // its file, written above, with its Kept files. The session being left is discarded once the
    // project holds the windows (`projectSaved`), as upstream's `discardSession` removes the
    // session's folder: what its closed tabs carried goes with it there too, and their records
    // go at the next launch's cleaning.
    const carriedBefore = new Set(carried);
    const projectCarriedBefore = new Map(projectCarried);
    carried.clear();
    projectCarried.clear();
    const info = projectInfo();
    let answers;
    projectLeft = was;
    try {
      answers = await Promise.all(
        windows.map((window) => answerOf(window, "projectChanged", info, was === undefined))
      );
    } finally {
      projectLeft = undefined;
    }
    // A page that could not record itself into the project is a project without that window: the
    // save does not hold. One that closed meanwhile has nothing to record.
    const unrecorded = windows.some(
      (window, index) => answers[index] !== true && !window.isDestroyed()
    );
    // A tab waiting for its click whose kept content is gone says which it is, and which file.
    const lacks = answers.map(lackOf).find((one) => one !== undefined);
    if (unrecorded || !writeProjectNow()) {
      project = was;
      // What the windows had recorded there, and the files they named, as before.
      projectTabs = tabsBefore;
      projectKeys = keysBefore;
      for (const id of carriedBefore) carried.add(id);
      for (const [id, one] of projectCarriedBefore) projectCarried.set(id, one);
      const back = projectInfo();
      // Back where they were, with what the switch let go: nothing recorded there loses it.
      await Promise.all(
        windows.map((window) => answerOf(window, "projectChanged", back, false, true))
      );
      // An app tab that read which project is open meanwhile reads it again.
      projectsChanged();
      return {
        ok: false,
        error: "unwritable",
        name: projects.projectName(folder),
        ...(lacks === undefined ? {} : { lacks }),
      };
    }
    // The next launch is told of the project before the session goes: stopped between the two, it
    // opens the project, not a session of empty tabs.
    projects.recent.record(folder);
    writeNow();
    projectsChanged();
    // The project holds them now: the session each window kept before goes, as upstream
    // discards it once the project is on disk.
    await Promise.all(windows.map((window) => answerOf(window, "projectSaved")));
    return { ok: true };
  }

  /**
   * What a page's answer to `projectChanged` says a tab waiting for its click could not be saved
   * without — its files' names and the file whose kept content is gone — or nothing.
   */
  function lackOf(answer) {
    const lacks = answer?.lacks;
    const text = (one) => typeof one === "string" && one.length <= 1024;
    if (!Array.isArray(lacks?.tab) || lacks.tab.length > 64 || !lacks.tab.every(text)) return;
    if (!text(lacks.file)) return;
    return { tab: [...lacks.tab], file: lacks.file };
  }

  /**
   * The open project written, and every window that holds what it does not — a part's bytes the
   * project cannot keep, say — asked over in turn, the one in front first, as a quit asks. Answers
   * whether every one agreed: an answer to stay keeps the project open and every window as it is.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeKept
   */
  function closeKept() {
    return askToClose(
      async (window) =>
        (await cancellable((cancelled) => confirmClose(window, true, cancelled))) === true
    );
  }

  /**
   * Every page told that the project open, or the list of recent ones, is another now: a window's
   * page is moved to a project by the commands themselves, an app tab's shows the app's.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.refreshProjectName
   */
  function projectsChanged() {
    for (const tab of [...live(), ...ownTabs()]) {
      if (!pageGone.has(tab)) tab.webContents.send("project:changed");
    }
  }

  /**
   * File ▸ Close Project: the project left as it stands — everything in it is written already,
   * and what it does not hold is asked about — and one empty window in place of its windows.
   *
   * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.closeProject
   */
  function closeProject() {
    return alone(closeProjectNow, undefined);
  }

  async function closeProjectNow() {
    if (project === undefined) return;
    if (!(await closeKept())) return;
    project = undefined;
    projectCarried.clear();
    await replaceWindows([]);
  }

  /** What the window's page restores from the project, once. */
  function projectWindow(window) {
    const seed = projectSeeds.get(window);
    projectSeeds.delete(window);
    return seed;
  }

  /**
   * The window's page recorded its workspace into project `into`. Taken only while that is the
   * project open: a page's record that comes after a Save as Project went back, or one a page
   * sends that never heard of the way back, would put into the open project what was meant for
   * another (G147). Refused, the page is told so — and, when no command is moving the app between
   * projects, which one is open, for a page that missed the way back to follow.
   */
  function projectRecorded(window, workspace, into = project) {
    const refused = projectStanding(into);
    if (refused !== undefined) return refused;
    projectTabs.set(window, workspace);
    recordProject();
    return undefined;
  }

  /** What a page is told of project `into` when it is not the one open; nothing while it is. */
  function projectStanding(into) {
    if (project !== undefined && into === project) return undefined;
    if (projectWork !== undefined || quitting || leaving || switching) return { notOpen: true };
    return { notOpen: true, open: projectInfo() ?? null };
  }

  /** The window's page says which bytes it keeps in project `into` — taken while it is open. */
  function projectKeeps(window, keys, into = project) {
    if (project === undefined || into !== project) return;
    projectKeys.set(window, new Set(keys.filter(projects.isKeptName)));
  }

  /**
   * The launch: the project open when the app was last closed, or every window the workspace
   * holds, the one in front made last so it ends up in front, or one window when it holds none —
   * which may take up the workspace a tab left before there were several windows.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.applicationDidFinishLaunching
   */
  function launch() {
    let saved;
    try {
      saved = store.read();
    } catch {
      saved = undefined;
    }
    if (typeof saved?.project === "string") {
      const windows = projects.read(saved.project);
      if (windows !== undefined) {
        // None is open yet to go first: they are made here and now.
        openProjectWindows(saved.project, windows).catch((error) => {
          console.error("the project could not be opened at launch", error);
        });
        return;
      }
    }
    const windows = Array.isArray(saved?.windows)
      ? saved.windows.filter((one) => typeof one?.id === "string" || typeof one?.own === "string")
      : [];
    // The tabs closed while they carried something, each a window of its own behind the others.
    const open = new Set(windows.map((one) => one.id));
    const kept = Array.isArray(saved?.carried)
      ? [...new Set(saved.carried.filter((id) => typeof id === "string" && !open.has(id)))]
      : [];
    windows.push(...kept.map((id) => ({ id })));
    if (windows.length === 0) {
      // The one window a launch that restored nothing makes: files that started the launch go
      // into it, where its page finds it empty, rather than into a second window beside it.
      atHand = makeWindow({ adopt: true });
      return;
    }
    const keep = windows.flatMap((one) => (typeof one.id === "string" ? [one.id] : []));
    // The tab made last — in the front window — is told which workspaces the app still holds, so
    // the records of tabs closed for good can go.
    const shown = makeAll(
      windows.map((one) =>
        typeof one.own === "string"
          ? ownRestored(one)
          : {
              id: one.id,
              ...(one.frame === undefined ? {} : { frame: one.frame }),
              ...(Number.isInteger(one.window) ? { window: one.window } : {}),
              ...(one.selected === true ? { selected: true } : {}),
            }
      ),
      // Only what was there before this launch may go: a tab of this launch may write a record
      // of its own — what a restore opens apart — before the cleaning reaches it.
      { keep, keptBefore: Date.now() }
    );
    // App tabs alone come back alone; kinds this build does not know, or none at all, are one
    // empty window.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
    if (live().length === 0 && ownTabs().length === 0) atHand = makeWindow({ adopt: true });
    restoreFront = shown ?? front();
    restoreFront?.focus();
  }

  /** An app tab's entry as read back: its kind, its window's place, and what it showed. */
  function ownRestored(one) {
    return {
      own: one.own,
      ...(one.frame === undefined ? {} : { frame: one.frame }),
      ...(Number.isInteger(one.window) ? { window: one.window } : {}),
      ...(one.selected === true ? { selected: true } : {}),
      ...writtenOwnState(ownStateOf(one.own, one)),
    };
  }

  /** The window a launch that restored nothing made, for the first files handed to take. */
  let atHand;
  /** The files handed to each window, kept until its page is up to take them. */
  const handed = new WeakMap();

  /**
   * Files the system handed the app, one batch of them: to the window the launch made, while it
   * is there, or else to the one in front, whose page decides where they go — its own window, the
   * one that has the file open already, or a new one (`HandedFilesPlacement`). With no window at
   * all, a new one takes them.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openHandedFiles
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.launchWindowAtHand
   */
  function handFiles(paths) {
    if (paths.length === 0) return;
    let target = atHand !== undefined && !atHand.isDestroyed() ? atHand : undefined;
    atHand = undefined;
    // The window made for these files, or by the launch they started, may take them; any other
    // is a window someone works in, and they go to a window of their own.
    let made = target !== undefined;
    target ??= front();
    if (target === undefined) {
      target = makeWindow();
      made = true;
    }
    const list = handed.get(target) ?? [];
    list.push({ paths, atHand: made });
    // Files given to a tab made for an agent's call make it the person's.
    madeForAgent.delete(target);
    handed.set(target, list);
    if (!target.webContents.isLoading()) target.webContents.send("files:handed");
  }

  /** What was handed to `window`, taken by its page once it is up. */
  function takeHanded(window) {
    // It is going, and would open them only to close: they are for the window that comes.
    if (switching || leaving || goingEmpty.has(window)) return [];
    const list = handed.get(window) ?? [];
    handed.delete(window);
    return list;
  }

  /** A second launch hands itself over: the window in front comes forward, or the app tab. */
  function bringForward() {
    const window = front() ?? appTabAlone();
    if (window === undefined) {
      makeWindow();
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  /** A Mac's Dock icon clicked: a window, where there is none — an app tab is one. */
  function reopen() {
    if (live().length === 0 && ownTabs().length === 0) makeWindow();
  }

  /**
   * An agent's call with no window of the workspace to run it: a dump's tab beside the app tab in
   * front, whose page runs it once it is up. Nothing while one is there, or still coming up.
   *
   * @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
   */
  function windowForAgent() {
    if (quitting || leaving || live().some((one) => !goingForAgent.has(one))) return;
    // Behind the tab selected, its focus untouched — the person may be typing in it — as a tab
    // opened in the background is; `show` brings forward the tab it shows a file in.
    const tab = makeWindow(undefined, appTabAlone(), true);
    madeForAgent.add(tab);
    // The person's once they do anything in it.
    tab.once("focus", () => madeForAgent.delete(tab));
  }

  /** The tabs `windowForAgent` made, while they are the agent's. */
  const madeForAgent = new WeakSet();
  /** Those of them closing: a call coming meanwhile has a tab made for it afresh. */
  const goingForAgent = new WeakSet();

  /**
   * The tab made for an agent's call, whose page is `contents`, left with nothing in it: it goes,
   * as an empty tab closes, unless it is the last of all — then it stays, rather than quit the app
   * — or the person has taken it (`windowForAgent`). Whether it goes.
   */
  function closeMadeForAgent(contents) {
    const tab = live().find((one) => one.webContents === contents);
    if (tab === undefined || quitting || leaving || switching || !mayGoForAgent(tab)) return false;
    goingForAgent.add(tab);
    // Its close waits its turn behind a question put in another tab, and may be refused then: a
    // tab that stays runs calls again.
    void Promise.resolve(tab.close()).finally(() => {
      goingForAgent.delete(tab);
      if (!tab.isDestroyed() && !leaving && !switching) onGoing?.(tab, false);
    });
    return true;
  }

  /** Whether `tab` is still the agent's, and not the last of all. */
  function mayGoForAgent(tab) {
    return madeForAgent.has(tab) && (live().length > 1 || ownTabs().length > 0);
  }

  return {
    // What comes from outside (`outside`); the launch and a switch make theirs by themselves.
    makeWindow: (restored, beside) => outside(() => makeWindow(restored, beside)),
    // The tab it was asked beside may have gone in a switch: beside the project's in front, then.
    makeTab: (beside) => outside(() => makeTab(beside?.isDestroyed() ? front() : beside)),
    openHanded: (handover, page) => outside(() => openHanded(handover, page)),
    closeEmptyNewTab,
    launch,
    // Files handed while a restore runs wait for it, as a project does: the page in front is
    // still being filled.
    // @upstream-differs upstream opens them at once, in windows its restore's window holds
    handFiles: (paths) =>
      restoreHolds()
        ? void restoreOver().then(() => outside(() => handFiles(paths)))
        : outside(() => handFiles(paths)),
    reopen: () => outside(reopen),
    windowForAgent: () => outside(windowForAgent),
    closeMadeForAgent,
    // A dump's tab is open, one made for an agent's call and closing aside: with no page of the
    // workspace said yet, a call waits for it (`RunnerTransport.coming`).
    dumpTabOpen: () => live().some((one) => !goingForAgent.has(one)),
    takeHanded,
    hold,
    setCarries,
    setRestoring,
    restoreEpisode,
    restoreProgress,
    restoreShown,
    restoreHeld: () => restoreUp !== undefined,
    openCarried,
    setMenu,
    quit,
    mayClose,
    bringForward: () => outside(bringForward),
    openProject,
    saveAsProject,
    closeProject,
    stays,
    projectBeingLeft: () => projectLeft,
    projectWindow,
    projectRecorded,
    projectKeeps,
    projectStanding,
    currentProject: () => project,
    projectInfo,
    projectsChanged,
    windows: live,
    structure,
    openOwn: (...asked) => outside(() => openOwn(...asked)),
    analysisServerChanged: () => outside(() => void analysisServerChanged()),
    ownKindOf,
    setOwnState,
    setSettingsUp,
    ownSizeOf,
    keepOwnSize,
  };
}

/** A tab with nothing open, as a page writes one: what a tab closed while it carried keeps. */
const EMPTY_TAB = {
  panes: [null, null],
  activePane: 0,
  surface: { minimapVisible: false },
  fragments: [],
};

/**
 * The app's own windows, by kind: the help book, the annotations, the agent's log and Intel CPUID
 * Lookup (`cpuid`), the analysis server's catalogue (`analysisServer`).
 *
 * @web-only a browser holds them as panels of the tab's dock
 */
const OWN_KINDS = ["help", "notes", "agent", "cpuid", "analysisServer"];
/** The app's own kinds that open as a tab beside the workspace's, not a window of their own. */
const OWN_TABS = ["notes", "agent", "cpuid", "analysisServer"];
/** The one of them with a dock: documents open in panels over it, which closing it asks about. */
const PANELS_KIND = "analysisServer";

module.exports = {
  register,
  cascadeFrom,
  reachableFrame,
  structureOf,
  inStripOrder,
  groupedWindows,
  CASCADE,
  OWN_KINDS,
};
