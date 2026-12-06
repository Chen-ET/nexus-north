import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('updateCenter', Object.freeze({
  probe: () => ipcRenderer.invoke('update-center:probe'),
  onProbe: (callback: (probe: unknown) => void) => {
    const listener = (_event: unknown, probe: unknown) => callback(probe)
    ipcRenderer.on('update-center:probe-result', listener)
    return () => ipcRenderer.removeListener('update-center:probe-result', listener)
  },
  onNotes: (callback: (payload: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload)
    ipcRenderer.on('update-center:notes', listener)
    return () => ipcRenderer.removeListener('update-center:notes', listener)
  },
  onProbeComplete: (callback: (result: unknown) => void) => {
    const listener = (_event: unknown, result: unknown) => callback(result)
    ipcRenderer.on('update-center:probe-complete', listener)
    return () => ipcRenderer.removeListener('update-center:probe-complete', listener)
  },
  run: (selection: { mode: 'auto' | 'manual'; sourceId: string }) => ipcRenderer.invoke('update-center:run', selection),
  close: () => ipcRenderer.invoke('update-center:close')
}))