// The window's one toolbar's bridge (Design/DESKTOP_TABS.md, T8): the selected tab's toolbar in,
// a control's command out. The toolbar is the app's page in its toolbar part; it is given this
// and nothing of what a tab's page may ask of the shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("byteripperToolbar", {
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("bar:state", listener);
    // Whatever was sent before this listened is lost: the shell sends it again.
    ipcRenderer.send("bar:ready");
    return () => ipcRenderer.removeListener("bar:state", listener);
  },
  onShadow: (callback) => {
    const listener = (_event, edges) => callback(edges);
    ipcRenderer.on("bar:shadow", listener);
    return () => ipcRenderer.removeListener("bar:shadow", listener);
  },
  run: (command, arg) => ipcRenderer.send("bar:run", command, arg),
  cover: (covering) => ipcRenderer.send("bar:cover", covering === true),
});
