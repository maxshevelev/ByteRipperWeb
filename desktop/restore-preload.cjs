// The bridge of the window over the app while a restore runs (Design/WORKSPACE.md, "Restoring"):
// how the restore stands, in, and how tall the page is, out. The window is the app's page in its restore part; it is given this
// and nothing of what a tab's page may ask of the shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("byteripperRestore", {
  fit: (height) => ipcRenderer.send("restore:fit", height),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("restore:state", listener);
    // Whatever was sent before this listened is lost: the shell sends it again.
    ipcRenderer.send("restore:ready");
    return () => ipcRenderer.removeListener("restore:state", listener);
  },
});
