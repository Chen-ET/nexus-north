import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('updateCenter', Object.freeze({
  probe: () => ipcRenderer.invoke('update-center:probe'),
  run: (selection: { mode: 'auto' | 'manual'; sourceId: string }) => ipcRenderer.invoke('update-center:run', selection),
  close: () => ipcRenderer.invoke('update-center:close')
}))