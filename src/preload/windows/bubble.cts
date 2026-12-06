import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('composeBubble', Object.freeze({
  restore: () => ipcRenderer.send('compose-bubble:restore'),
  position: () => ipcRenderer.invoke('compose-bubble:position'),
  moveTo: (x: number, y: number) => ipcRenderer.send('compose-bubble:move', { x, y }),
  settle: () => ipcRenderer.invoke('compose-bubble:settle')
}))