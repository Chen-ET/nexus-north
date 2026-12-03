import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('appDialog', Object.freeze({
  get: () => ipcRenderer.invoke('app-dialog:get'),
  submit: (response: number, checkboxChecked: boolean) => ipcRenderer.invoke('app-dialog:submit', { response, checkboxChecked }),
  resize: (height: number) => ipcRenderer.invoke('app-dialog:resize', height),
  close: () => ipcRenderer.invoke('app-dialog:close')
}))