// What the page may ask of the shell: to show its command menu as the window's
// menu bar, and to zoom the window. Data crosses, nothing else — the page keeps
// its commands.
// A chosen item comes back through main.cjs, not through here: it has to
// arrive as a user gesture, which a message over IPC is not.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

// The agent service's end of the page (Design/PORT_AGENT.md): the service runs in the main
// process, and a page shows what it says, turns its switch, and runs the calls it is sent.
const listen = (channel, callback) => {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// A port crosses into the page as a message, which is the one way a port reaches the main world.
ipcRenderer.on("host:port", (event) =>
  window.postMessage("byteripper:host-port", "*", event.ports)
);

contextBridge.exposeInMainWorld("byteripperDesktop", {
  // Run from the source tree, not installed: the page sends no usage statistics.
  development: ipcRenderer.sendSync("app:development") === true,
  firstOfLaunch: (key) => ipcRenderer.sendSync("app:firstOfLaunch", key) === true,
  agent: {
    setEnabled: (on) => ipcRenderer.invoke("agent:enable", on),
    info: () => ipcRenderer.invoke("agent:info"),
    file: (request) => ipcRenderer.invoke("agent:file", request),
    mint: () => ipcRenderer.sendSync("agent:mint"),
    service: {
      status: () => ipcRenderer.invoke("agent:status"),
      onStatus: (callback) => listen("agent:status", callback),
      log: () => ipcRenderer.invoke("agent:log"),
      onLog: (callback) => listen("agent:log", callback),
      clearLog: () => ipcRenderer.send("agent:clearLog"),
      resetToolStats: () => ipcRenderer.send("agent:resetToolStats"),
      usageCalls: () => ipcRenderer.sendSync("agent:usageCalls"),
      catalogue: (offer) => ipcRenderer.send("agent:catalogue", offer),
      runner: (runner) => ipcRenderer.send("agent:runner", runner),
      onCall: (callback) => listen("agent:call", callback),
      onCancel: (callback) => listen("agent:cancel", callback),
      answer: (id, answer) => ipcRenderer.send("agent:answer", id, answer),
      failed: (id, how, message) => ipcRenderer.send("agent:failed", id, how, message),
      progress: (id, progress, total, message) =>
        ipcRenderer.send("agent:progress", id, progress, total, message),
    },
  },
  // The code-analysis client, the app's, in the main process (Design/CODE_ANALYSIS_CLIENT.md): its
  // few questions — the connection, the settings shown (whether a token is kept, never the token),
  // a choice, the mirror's modules and its index, a module, an object — and what it says as they
  // change.
  codeAnalysis: {
    request: (request) => ipcRenderer.invoke("codeAnalysis:request", request),
    onStatus: (callback) => listen("codeAnalysis:status", callback),
    onSettings: (callback) => listen("codeAnalysis:settings", callback),
    onChanged: (callback) => listen("codeAnalysis:changed", callback),
    onCatalogue: (callback) => listen("codeAnalysis:catalogue", () => callback()),
    onTranslations: (callback) => listen("codeAnalysis:translations", () => callback()),
  },
  // The full path of a file the person opened — through the picker, the file input or a drop —
  // which a page is never told; and that file read again by it.
  files: {
    pathOf: (file) => {
      try {
        return webUtils.getPathForFile(file) || undefined;
      } catch {
        return undefined;
      }
    },
    file: (request) => ipcRenderer.invoke("file:read", request),
  },
  setMenuShape: (menus) => ipcRenderer.send("menu:shape", menus),
  setMenuState: (state) => ipcRenderer.send("menu:state", state),
  setFieldMenu: (labels) => ipcRenderer.send("menu:field", labels),
  setTabColors: (colors) => ipcRenderer.send("tabs:colors", colors),
  setPanelShadow: (edges) => ipcRenderer.send("tabs:shadow", edges),
  setTabWords: (words) => ipcRenderer.send("tabs:words", words),
  setToolbarState: (state) => ipcRenderer.send("tabs:toolbar-state", state),
  zoom: (step) => ipcRenderer.send("zoom", step),
  quit: () => ipcRenderer.send("quit"),
  newWindow: (handover) => ipcRenderer.send("window:new", handover),
  // Tabs (Design/DESKTOP_TABS.md): File ▸ New Tab, and Close on a tab with nothing left in it.
  newTab: () => ipcRenderer.send("tab:new"),
  closeTab: () => ipcRenderer.send("tab:close"),
  newTabLeftEmpty: (shownElsewhere) => ipcRenderer.send("tab:left-empty", shownElsewhere),
  setModal: (up) => ipcRenderer.send("tab:modal", up === true),
  moveTabToNewWindow: () => ipcRenderer.send("tab:move-to-new-window"),
  mergeAllWindows: () => ipcRenderer.send("tab:merge-all"),
  toggleTabBar: () => ipcRenderer.send("tab:toggle-bar"),
  // Files the system handed the app — dropped on its shortcut, opened from Explorer — that the
  // shell gave this window: told when some come, and taken once the page is up.
  handed: {
    take: () => ipcRenderer.invoke("files:take"),
    onHanded: (callback) => listen("files:handed", callback),
  },
  // The workspace this window's page is (Design/DESKTOP_WINDOWS.md, D2): what its launch restores,
  // asked once as the page starts, and the page's word back on which it is and whether it records.
  workspace: {
    launch: () => ipcRenderer.sendSync("window:launch"),
    hold: (id, restores, leftOut) =>
      ipcRenderer.send("workspace:hold", id, restores, leftOut === true),
    // Before a restore reads the window's workspace, a copy of it; after, how it went.
    copyBeforeRestore: (id, workspace) =>
      ipcRenderer.invoke("workspace:copy-before-restore", id, workspace),
    noteRestore: (id, openedEverything) =>
      ipcRenderer.send("workspace:restore-noted", id, openedEverything),
    // Whether the page carries what its restore could not open; a tab of its own for what it had
    // no free slot for.
    carries: (id, carrying) => ipcRenderer.send("workspace:carries", id, carrying),
    restoring: (id, on, waiting) => ipcRenderer.send("workspace:restoring", id, on, waiting),
    // How its restore stands, for the window over the app; and once that window is down.
    restoreProgress: (id, standing) => ipcRenderer.send("workspace:restore-progress", id, standing),
    restoreShown: () => ipcRenderer.invoke("workspace:restore-shown"),
    openCarried: (id, workspace) => ipcRenderer.invoke("workspace:open-carried", id, workspace),
  },
  // Projects (D3): every window's, kept by the shell in the folder of the one open.
  project: {
    window: () => ipcRenderer.invoke("project:window"),
    record: (workspace, into) => ipcRenderer.invoke("project:record", workspace, into),
    standing: (into) => ipcRenderer.invoke("project:standing", into),
    keeps: (keys, into) => ipcRenderer.invoke("project:keeps", keys, into),
    kept: (request, into) => ipcRenderer.invoke("project:kept", request, into),
    open: (path, suggestedName) => ipcRenderer.invoke("project:open", path, suggestedName),
    saveAs: (suggestedName) => ipcRenderer.invoke("project:save-as", suggestedName),
    close: () => ipcRenderer.invoke("project:close"),
    recent: () => ipcRenderer.invoke("project:recent"),
    clearRecent: () => ipcRenderer.invoke("project:clear-recent"),
    current: () => ipcRenderer.invoke("project:current"),
    onChanged: (callback) => listen("project:changed", () => callback()),
  },
  // The session host's disk (Design/FILE_SESSIONS.md, S7): a port to the shell, handed to the
  // page as a message, which the page hands on to the host in its worker.
  askHostPort: () => ipcRenderer.send("host:port"),
  closeWindow: () => ipcRenderer.send("window:close"),
  // The app's own windows (D7): the help, the annotations, the agent — one of each, opened or
  // brought forward at what is named, and in such a window, the next thing it is asked to show.
  own: {
    open: (kind, message) => ipcRenderer.send("window:own", kind, message),
    onShow: (callback) => listen("own:show", callback),
    // What the app's tab shows, which the workspace keeps: the Annotations' cards selected, the
    // Analysis Server's Code panels. Answered once the shell has it.
    setState: (state) => ipcRenderer.invoke("own:state", state),
    // Whether Settings is up in this tab: the Analysis Server's stays while the token is entered.
    setSettingsUp: (up) => ipcRenderer.send("own:settings", up),
    // Through the shell, which keeps where the window stood: a page's own `window.close()` ends
    // the page and leaves the shell nothing to hear.
    close: () => ipcRenderer.send("window:close"),
  },
  // Show in Its Window (D4): this window brought forward.
  focusWindow: () => ipcRenderer.send("window:focus"),
  // Files dropped from another app: the app comes forward with this window.
  takeDropFocus: () => ipcRenderer.send("window:drop-focus"),
  canInstallUpdate: ipcRenderer.sendSync("update:installable"),
  installUpdate: (version) => ipcRenderer.invoke("update:install", version),
  latestRelease: () => ipcRenderer.invoke("update:latest"),
  cancelUpdate: () => ipcRenderer.send("update:cancel"),
  onUpdateProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("update:progress", listener);
    return () => ipcRenderer.removeListener("update:progress", listener);
  },
});
