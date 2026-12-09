// The window's one toolbar's bridge (Design/DESKTOP_TABS.md, T8): the selected tab's toolbar in,
// a control's command out. The toolbar is the app's page in its toolbar part; it is given this
// and nothing of what a tab's page may ask of the shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("byteripperToolbar", {
  onState: (callback) => {
    ipcRenderer.on("bar:state", (_event, state) => callback(state));
    // Whatever was sent before this listened is lost: the shell sends it again.
    ipcRenderer.send("bar:ready");
  },
  run: (command, arg) => ipcRenderer.send("bar:run", command, arg),
  height: (css) => ipcRenderer.send("bar:height", css),
  cover: (covering) => ipcRenderer.send("bar:cover", covering === true),
});
