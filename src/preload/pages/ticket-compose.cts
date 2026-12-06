import { contextBridge, ipcRenderer } from 'electron'

// 与通知桥接相同的来源限制：只在配置站点的顶层页面暴露，授权页等页面不可调用。
const expectedOrigin = process.argv.find(value => value.startsWith('--nexus-origin='))?.slice('--nexus-origin='.length)
if (process.isMainFrame && expectedOrigin && window.location.origin === expectedOrigin) {
  // 标题栏“持续新建”状态由主进程同步过来，默认勾选。
  let continuous = process.argv.find(value => value.startsWith('--nexus-continuous='))?.slice('--nexus-continuous='.length) !== '0'
  ipcRenderer.on('nexus:continuous', (_event, value: unknown) => { continuous = value !== false && value !== 0 })
  contextBridge.exposeInMainWorld('nexusTicket', Object.freeze({
    version: 1,
    send: (message: unknown) => ipcRenderer.send('ticket-compose:event', message),
    close: () => ipcRenderer.send('ticket-compose:close'),
    autoMinimize: () => !continuous,
    minimize: () => ipcRenderer.send('ticket-compose:minimize')
  }))
}