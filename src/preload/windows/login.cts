import { contextBridge, ipcRenderer } from 'electron'

// 登录窗口只加载本地页面，不暴露任何远程内容；这里只桥接登录动作。
contextBridge.exposeInMainWorld('desktopLogin', Object.freeze({
  context: () => ipcRenderer.invoke('desktop-login:context'),
  submit: (input: { username: string; password: string }) => ipcRenderer.invoke('desktop-login:submit', input),
  cancel: () => ipcRenderer.send('desktop-login:cancel'),
  dingLogin: () => ipcRenderer.invoke('desktop-login:ding'),
  dingSelect: (ticket: string, userId: number) => ipcRenderer.invoke('desktop-login:ding-select', { ticket, userId }),
  onManual: (callback: (payload: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload)
    ipcRenderer.on('desktop-login:manual', listener)
    return () => ipcRenderer.removeListener('desktop-login:manual', listener)
  }
}))