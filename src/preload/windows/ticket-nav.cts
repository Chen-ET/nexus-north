import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('ticketNav', Object.freeze({
  togglePin: () => ipcRenderer.invoke('ticket-nav:pin-toggle'),
  setContinuous: (value: boolean) => ipcRenderer.invoke('ticket-nav:continuous', value),
  onPinState: (callback: (pinned: boolean) => void) => {
    const listener = (_event: unknown, pinned: boolean) => callback(pinned)
    ipcRenderer.on('ticket-nav:pin-state', listener)
    return () => ipcRenderer.removeListener('ticket-nav:pin-state', listener)
  },
  close: () => ipcRenderer.send('ticket-nav:close')
}))