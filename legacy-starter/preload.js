const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("inspectorAPI", {
  attach: id => ipcRenderer.invoke("inspector:attach", id),
  snapshot: id => ipcRenderer.invoke("inspector:snapshot", id),
  resources: id => ipcRenderer.invoke("inspector:resources", id),
  network: id => ipcRenderer.invoke("inspector:network", id),
  export: (id, selection) => ipcRenderer.invoke("inspector:export", id, selection),
  openExternal: url => ipcRenderer.invoke("browser:open-external", url),
  onNetwork: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("network:update", listener);
    return () => ipcRenderer.removeListener("network:update", listener);
  }
});