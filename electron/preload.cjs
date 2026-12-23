const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', {
  isDesktop: true,
  winMinimize: () => ipcRenderer.invoke('digicam:win-minimize'),
  winMaximize: () => ipcRenderer.invoke('digicam:win-maximize'),
  winClose: () => ipcRenderer.invoke('digicam:win-close'),
  saveJpg: (filename, dataUrl) => ipcRenderer.invoke('digicam:save-jpg', { filename, dataUrl }),
  saveAllJpgs: (photos) => ipcRenderer.invoke('digicam:save-all', photos),
  openImageDialog: () => ipcRenderer.invoke('digicam:open-image'),
  openVideoDialog: () => ipcRenderer.invoke('digicam:open-video'),
  registerVideoPath: (filePath) => ipcRenderer.invoke('digicam:register-video-path', filePath),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },
  videoExportStart: (opts) => ipcRenderer.invoke('digicam:video-export-start', opts),
  videoExportFrame: (uint8Array) => ipcRenderer.invoke('digicam:video-export-frame', uint8Array),
  videoExportFinish: () => ipcRenderer.invoke('digicam:video-export-finish'),
  videoExportCancel: () => ipcRenderer.invoke('digicam:video-export-cancel'),
  camSaveRecording: (opts) => ipcRenderer.invoke('digicam:cam-save-recording', opts),
  revealPath: (targetPath) => ipcRenderer.invoke('digicam:reveal-path', targetPath),
});
