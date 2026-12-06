import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('updateProgress', Object.freeze({
  get: () => ipcRenderer.invoke('update-progress:get'),
  action: (action: 'install' | 'later') => ipcRenderer.invoke('update-progress:action', action),
  onState: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state)
    ipcRenderer.on('update-progress:state', listener)
    return () => ipcRenderer.removeListener('update-progress:state', listener)
  }
}))