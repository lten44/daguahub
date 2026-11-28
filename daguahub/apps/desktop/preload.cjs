// 渲染进程与桌面壳之间的最小桥：只暴露只读信息与几个白名单动作。
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("daguahubDesktop", {
  /** 是否跑在 Electron 壳里（网页里用来隐藏/显示桌面专属控件） */
  isDesktop: true,
  info: () => ipcRenderer.invoke("desktop:info"),
  openLogs: () => ipcRenderer.invoke("desktop:openLogs"),
  openData: () => ipcRenderer.invoke("desktop:openData"),
  releaseVram: () => ipcRenderer.invoke("desktop:releaseVram"),
});
