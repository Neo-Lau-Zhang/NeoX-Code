'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Narrow, explicit bridge between the sandboxed renderer and the main process.
 * Nothing here exposes Node.js or arbitrary IPC channels to page scripts.
 */
contextBridge.exposeInMainWorld('neox', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch)
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    ready: () => ipcRenderer.invoke('ui:ready'),
    openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
    onOpenFile: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('app:open-file', listener);
      return () => ipcRenderer.removeListener('app:open-file', listener);
    }
  },
  dialog: {
    openFile: (opts) => ipcRenderer.invoke('dialog:open-file', opts),
    saveSource: (opts) => ipcRenderer.invoke('dialog:save-source', opts),
    openFolder: (opts) => ipcRenderer.invoke('dialog:open-folder', opts)
  },
  files: {
    read: (filePath, lang) => ipcRenderer.invoke('file:read', filePath, lang),
    write: (filePath, content, lang) => ipcRenderer.invoke('file:write', filePath, content, lang),
    exists: (filePath) => ipcRenderer.invoke('file:exists', filePath),
    folderList: (dir) => ipcRenderer.invoke('folder:list', dir),
    samplesList: () => ipcRenderer.invoke('samples:list'),
    tutorialGet: (lang) => ipcRenderer.invoke('tutorial:get', lang)
  },
  program: {
    compile: (payload) => ipcRenderer.invoke('program:compile', payload),
    buildExe: (payload) => ipcRenderer.invoke('program:build-exe', payload)
  },
  vm: {
    start: (payload) => ipcRenderer.invoke('vm:start', payload),
    send: (payload) => ipcRenderer.invoke('vm:send', payload),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('vm:event', listener);
      return () => ipcRenderer.removeListener('vm:event', listener);
    }
  }
});
