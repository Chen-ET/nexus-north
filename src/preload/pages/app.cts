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
// 本地首页（desktop://home/）没有站点令牌，工单检索由主进程用桌面会话查询。
if (process.isMainFrame && window.location.protocol === 'desktop:' && window.location.hostname === 'home') {
  contextBridge.exposeInMainWorld('nexusHome', Object.freeze({
    version: 1,
    searchTickets: (keyword: string) => ipcRenderer.invoke('ticket-search:query', keyword),
    ticketTimeline: (ticketId: number) => ipcRenderer.invoke('ticket-timeline:query', ticketId)
  }))
}
