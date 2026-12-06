import { BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'

export type UpdateProgressPhase = 'preparing' | 'downloading' | 'ready' | 'error'
export interface UpdateProgressState {
  phase: UpdateProgressPhase
  version: string
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
  etaSeconds: number
  message: string
  actionLabel: string
}
export interface UpdateProgressHooks {
  parent: () => BrowserWindow | undefined
  install: () => void
  later: () => void
}

let ipcInstalled = false
let current: UpdateProgressWindow | undefined

export class UpdateProgressWindow {
  private window: BrowserWindow | undefined
  private state: UpdateProgressState = {
    phase: 'preparing', version: '', percent: 0, transferred: 0, total: 0,
    bytesPerSecond: 0, etaSeconds: 0, message: '正在准备下载更新…', actionLabel: '立即更新'
  }
  constructor(private readonly hooks: UpdateProgressHooks) {
    current = this
    if (ipcInstalled) return
    ipcInstalled = true
    ipcMain.handle('update-progress:get', event => current?.owns(event.sender.id) ? current!.state : null)
    ipcMain.handle('update-progress:action', (event, action: unknown) => {
      if (!current?.owns(event.sender.id)) return false
      if (action === 'install') current.hooks.install()
      else if (action === 'later') current.hooks.later()
      current.close()
      return true
    })
  }
  private owns(id: number): boolean { return Boolean(this.window && !this.window.isDestroyed() && this.window.webContents.id === id) }
  get isOpen(): boolean { return Boolean(this.window && !this.window.isDestroyed()) }
  show(state: Partial<UpdateProgressState> = {}): void {
    this.state = { ...this.state, ...state }
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send('update-progress:state', this.state)
      this.window.show(); this.window.focus()
      return
    }
    const parent = this.hooks.parent()
    this.window = new BrowserWindow({
      width: 540, height: 360, parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: false, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, show: false, backgroundColor: '#0a1828', title: 'Nexus North 更新',
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        partition: 'persist:nexus-north', preload: path.join(__dirname, '..', '..', 'preload', 'windows', 'update-progress.cjs')
      }
    })
    this.window.setMenu(null)
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.once('ready-to-show', () => this.window?.show())
    this.window.webContents.once('did-finish-load', () => this.window?.webContents.send('update-progress:state', this.state))
    this.window.on('closed', () => { this.window = undefined })
    void this.window.loadURL('desktop://update-progress/')
  }
  update(patch: Partial<UpdateProgressState>): void {
    this.state = { ...this.state, ...patch }
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('update-progress:state', this.state)
  }
  ready(version: string, actionLabel = '立即更新'): void {
    this.update({ phase: 'ready', version, percent: 100, transferred: this.state.total, etaSeconds: 0, bytesPerSecond: 0, message: '更新已下载完成，可以立即安装。', actionLabel })
    this.show()
  }
  fail(message: string): void {
    this.update({ phase: 'error', message, bytesPerSecond: 0, etaSeconds: 0 })
    this.show()
  }
  close(): void {
    if (this.window && !this.window.isDestroyed()) this.window.close()
    this.window = undefined
  }
}
