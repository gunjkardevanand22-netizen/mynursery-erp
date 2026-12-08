'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('anmDesktop', Object.freeze({
  isDesktop: true,
  getAppInfo: () => ipcRenderer.invoke('anm:get-app-info'),
  openLicenseFileDialog: () => ipcRenderer.invoke('anm:pick-license-file'),
  openDataFolder: () => ipcRenderer.invoke('anm:open-data-dir'),
  restartApp: () => ipcRenderer.invoke('anm:restart-app'),
}));
