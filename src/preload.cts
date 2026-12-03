import { contextBridge, ipcRenderer } from 'electron'
const expectedOrigin = process.argv.find(value => value.startsWith('--nexus-origin='))?.slice('--nexus-origin='.length)
if (process.isMainFrame && expectedOrigin && window.location.origin === expectedOrigin) {
  contextBridge.exposeInMainWorld('nexusDesktop', Object.freeze({
    version: 1,
    setContext: (scope: string | null) => ipcRenderer.invoke('desktop:context', scope),
    notify: (message: unknown) => ipcRenderer.invoke('desktop:notify', message),
    onNavigate: (callback: (target: { scope: string; route: string; id: string }) => void) => {
      const listener = (_event: unknown, target: { scope: string; route: string; id: string }) => callback(target)
      ipcRenderer.on('desktop:navigate', listener)
      return () => ipcRenderer.removeListener('desktop:navigate', listener)
    }
  }))
}
