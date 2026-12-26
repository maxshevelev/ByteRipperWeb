// The tab strip's bridge (Design/DESKTOP_TABS.md): the frame's tabs in, the reader's choice out.
// The strip is a page of the shell's own, not the app's: it is given nothing else.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tabStrip", {
  onState: (callback) => ipcRenderer.on("strip:state", (_event, state) => callback(state)),
  onShadow: (callback) => ipcRenderer.on("strip:shadow", (_event, edges) => callback(edges)),
  onIncoming: (callback) => ipcRenderer.on("strip:incoming", (_event, at) => callback(at)),
  select: (id, spring) => ipcRenderer.send("strip:select", id, spring === true),
  close: (id) => ipcRenderer.send("strip:close", id),
  move: (id, index) => ipcRenderer.send("strip:move", id, index),
  drop: (id, x, y) => ipcRenderer.send("strip:drop", id, x, y),
  lift: (up, id, rect, grab) => ipcRenderer.send("strip:lift", up === true, id, rect, grab),
  onFloating: (callback) => ipcRenderer.on("strip:floating", () => callback()),
  onCancel: (callback) => ipcRenderer.on("strip:cancel", () => callback()),
  onLanded: (callback) => ipcRenderer.on("strip:landed", () => callback()),
  out: (out) => ipcRenderer.send("strip:out", out === true),
  onMenuKeys: (callback) => ipcRenderer.on("strip:menukeys", (_event, at) => callback(at)),
  unfocus: () => ipcRenderer.send("strip:unfocus"),
  run: (path) => ipcRenderer.send("strip:run", path),
  cover: (cover) => ipcRenderer.send("strip:cover", cover === true),
  spread: (spread) => ipcRenderer.send("strip:spread", spread === true),
  tabCommand: (id, command) => ipcRenderer.send("strip:tabcommand", id, command),
  windowCommand: (command) => ipcRenderer.send("strip:windowcommand", command),
  onTabMenu: (callback) =>
    ipcRenderer.on("strip:tabmenu", (_event, id, items) => callback(id, items)),
  overlay: (colors) => ipcRenderer.send("strip:overlay", colors),
  menu: (id) => ipcRenderer.send("strip:menu", id),
  newTab: () => ipcRenderer.send("strip:new"),
});
