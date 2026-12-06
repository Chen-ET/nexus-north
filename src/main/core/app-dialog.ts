import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'

export interface AppDialogOptions {
  type?: 'none' | 'info' | 'warning' | 'error' | 'question'
  title?: string
  message: string
  detail?: string
  buttons?: string[]
  defaultId?: number
  cancelId?: number
  checkboxLabel?: string
  checkboxChecked?: boolean
}
export interface AppDialogResult { response: number; checkboxChecked: boolean }
interface DialogState {
  options: Required<Pick<AppDialogOptions, 'type' | 'message' | 'buttons' | 'defaultId' | 'cancelId'>> & AppDialogOptions
  window: BrowserWindow
  resolve: (result: AppDialogResult) => void
  settled: boolean
}

const states = new Map<number, DialogState>()
let ipcInstalled = false
let queue: Promise<unknown> = Promise.resolve()

function normalize(options: AppDialogOptions): DialogState['options'] {
  const buttons = Array.isArray(options.buttons) && options.buttons.length ? options.buttons.map(String).slice(0, 4) : ['确定']
  const defaultId = Number.isInteger(options.defaultId) ? Math.min(Math.max(options.defaultId!, 0), buttons.length - 1) : 0
  const cancelId = Number.isInteger(options.cancelId) ? Math.min(Math.max(options.cancelId!, 0), buttons.length - 1) : defaultId
  return { ...options, type: options.type || 'info', message: options.message, buttons, defaultId, cancelId }
}

function finish(state: DialogState, response: number, checkboxChecked: boolean): void {
  if (state.settled) return
  state.settled = true
  states.delete(state.window.webContents.id)
  state.resolve({ response: Math.min(Math.max(response, 0), state.options.buttons.length - 1), checkboxChecked })
  if (!state.window.isDestroyed()) state.window.close()
}

function installIpc(): void {
  if (ipcInstalled) return
  ipcInstalled = true
  ipcMain.handle('app-dialog:get', event => {
    const state = states.get(event.sender.id)
    if (!state) return null
    const { options } = state
    return {
      type: options.type, title: options.title || 'Nexus North', message: options.message,
      detail: options.detail || '', buttons: options.buttons, defaultId: options.defaultId, cancelId: options.cancelId,
      checkboxLabel: options.checkboxLabel || '', checkboxChecked: options.checkboxChecked !== false
    }
  })
  ipcMain.handle('app-dialog:submit', (event, input: unknown) => {
    const state = states.get(event.sender.id)
    if (!state || !input || typeof input !== 'object') return false
    const { response, checkboxChecked } = input as { response?: unknown; checkboxChecked?: unknown }
    if (!Number.isInteger(response)) return false
    finish(state, response as number, checkboxChecked === true)
    return true
  })
  ipcMain.handle('app-dialog:resize', (event, height: unknown) => {
    const state = states.get(event.sender.id)
    if (!state || !Number.isFinite(height)) return false
    state.window.setContentSize(520, Math.round(Math.min(560, Math.max(238, Number(height)))))
    return true
  })
  ipcMain.handle('app-dialog:close', event => {
    const state = states.get(event.sender.id)
    if (state) finish(state, state.options.cancelId || 0, false)
  })
}

async function open(options: AppDialogOptions, parent?: BrowserWindow): Promise<AppDialogResult> {
  installIpc()
  const normalized = normalize(options)
  if (!parent || parent.isDestroyed()) parent = undefined
  const window = new BrowserWindow({
    width: 520, height: 360, parent, modal: Boolean(parent), frame: false, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false, show: false,
    backgroundColor: '#0a1828', title: normalized.title,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      partition: 'persist:nexus-north', preload: path.join(__dirname, '..', '..', 'preload', 'windows', 'dialog.cjs')
    }
  })
  window.setMenu(null)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return new Promise<AppDialogResult>(resolve => {
    const state: DialogState = { options: normalized, window, resolve, settled: false }
    states.set(window.webContents.id, state)
    window.on('closed', () => { if (!state.settled) finish(state, normalized.cancelId || 0, false) })
    window.once('ready-to-show', () => window.show())
    window.loadURL('desktop://dialog/').catch(() => finish(state, normalized.cancelId || 0, false))
  })
}

export function showAppDialog(options: AppDialogOptions, parent?: BrowserWindow): Promise<AppDialogResult> {
  const run = queue.then(() => open(options, parent))
  queue = run.catch(() => undefined)
  return run
}

