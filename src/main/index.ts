import { app, BrowserWindow, WebContentsView, screen, Menu, Tray, nativeImage, dialog, shell, session, net, Notification, protocol, ipcMain, clipboard } from 'electron'
import { autoUpdater } from 'electron-updater'
import { confirmUpdateInstall } from './update-install'
import { buildUpdateSources, fastestSource, parseUpdateVersion, type UpdateSourceDefinition, type UpdateSourceProbe } from './update-sources'
import { MirrorProvider } from './mirror-provider'
import { UpdateProgressWindow } from './update-progress'
import { showAppDialog } from './app-dialog'
import { readPreferences, writePreferences, restoreBounds, closeAction, type Preferences } from './preferences'
import { RotatingLogger } from './logger'
import { connectionProblem, statusPage } from './connection'
import { BRAND } from './branding'
import { enforceMacInstallLocation } from './mac-install-location'
import { canDownloadUpdate, downloadPage, downloadAfterConfirmation } from './update-policy'
import { selectDmg, downloadDmg, verifyDmg, type DmgAsset } from './dmg-update'
import { NotificationGate } from './desktop-notifications'
import { isWorkspacePage, shouldPromptWebVersion } from './web-version'
import { decideUpdateNotice } from './update-notice-policy'
import { buildPageContextMenu, type ContextAction } from './context-menu'
import { parseReleaseNotes, type ReleaseNotes } from './release-notes'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { loadConfig, isTrustedUrl, isInternalNavigation, isExternalUrl, type DesktopConfig } from './config'

// Keep the existing profile directory while changing only the display name.
const profileDirectory = app.getPath('userData')
app.setName(BRAND.name)
app.setPath('userData', profileDirectory)
const smoke = !app.isPackaged && process.argv.includes('--smoke-test')
if (smoke) app.setPath('userData', path.join(app.getPath('temp'), `nexus-north-smoke-${process.pid}`))
protocol.registerSchemesAsPrivileged([{ scheme: 'desktop', privileges: { standard: true, secure: true } }])
const rendererRoot = path.join(app.getAppPath(), 'src', 'renderer')
let pageView: WebContentsView | undefined
function page(win?: BrowserWindow): Electron.WebContents {
  if ((!win || win === mainWindow) && pageView) return pageView.webContents
  return (win ?? mainWindow!).webContents
}
function titlebarHeight(): number {
  return process.platform === 'win32' ? 32 : process.platform === 'darwin' ? 38 : 0
}
function layoutPage(): void {
  if (!mainWindow || !pageView) return
  const [width, height] = mainWindow.getContentSize()
  const top = titlebarHeight()
  pageView.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) })
}
let mainWindow: BrowserWindow | undefined
let splashWindow: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let config: DesktopConfig
let failedUrl = ''
let lastVersion = ''
let versionTimer: NodeJS.Timeout | undefined
let businessHealthTimer: NodeJS.Timeout | undefined
let businessHealthBusy = false
let updateReady = false
let downloadedUpdateVersion = ''
let installPromptBusy = false
let updateBusy = false
let manualUpdateCheckPending = false
let pendingManualSourceId: string | undefined
let pendingManualDownload = false
let updateDownloading = false
let updatePercent = 0
let installedMacSigned = false
let dmgReady: { asset: DmgAsset; file: string } | undefined
let dmgAbort: AbortController | undefined
let dmgNotice: Notification | undefined
let dmgPromptBusy = false
let updateAvailableVersion = ''
let lastUpdateNoticeVersion = ''
let pendingUpdatePrompt = ''
let updateCenterWindow: BrowserWindow | undefined
let settingsMenuWindow: BrowserWindow | undefined
let homePresented = false
let selectedUpdateSource: UpdateSourceDefinition | undefined
let updateProgress: UpdateProgressWindow | undefined
let probeCache: { at: number; probes: UpdateSourceProbe[] } | undefined
let updateNotice: Notification | undefined
let webCheckBusy = false
let shellTimer: NodeJS.Timeout | undefined
let logger: RotatingLogger | undefined
let preferences: Preferences = {}
let preferencesFile = ''
let saveTimer: NodeJS.Timeout | undefined
let connectionTimer: NodeJS.Timeout | undefined
let loadingView: WebContentsView | undefined
let workspaceNavView: WebContentsView | undefined
let workspaceNavMode: boolean | undefined
let startupTimer: NodeJS.Timeout | undefined
let startupDelay: NodeJS.Timeout | undefined
let startupAnimationStarted = 0
let startupProgress = 0
let startupPace = 1
let startupNextPaceAt = 0
let startupReady = false
let startupFinished = false
let homeReady = false
let problem = connectionProblem('UNKNOWN')
let closePending = false
const notificationGate = new NotificationGate()
const businessNotifications = new Set<Notification>()
function resetNotificationContext(scope: string | null): void {
  if (scope !== notificationGate.getContext()) {
    for (const note of businessNotifications) note.close()
    businessNotifications.clear()
  }
  notificationGate.setContext(scope)
}
function setupNotificationBridge(): void {
  const allowed = (event: Electron.IpcMainInvokeEvent) => {
    if (!mainWindow || event.sender !== page() || event.senderFrame !== page().mainFrame) return false
    try { return new URL(event.senderFrame.url).origin === new URL(config.siteUrl).origin } catch { return false }
  }
  ipcMain.handle('desktop:context', (event, scope: unknown) => {
    if (!allowed(event) || !(scope === null || typeof scope === 'string' && /^\d{1,24}:\d{1,24}$/.test(scope))) return false
    resetNotificationContext(scope as string | null)
    return true
  })
  ipcMain.handle('desktop:notify', (event, payload: unknown) => {
    if (!allowed(event)) return false
    const message = notificationGate.accept(payload)
    if (!message) return false
    if (smoke && process.argv.includes('--smoke-notifications')) {
      pageView?.webContents.send('desktop:navigate', { scope: message.scope, route: message.route, id: message.id })
      return true
    }
    if (preferences.desktopNotificationsEnabled === false) return true
    if (!Notification.isSupported()) return false
    const note = new Notification({
      title: BRAND.name,
      subtitle: process.platform === 'darwin' ? message.title : undefined,
      body: `${message.title}\n${message.body}`,
      icon: path.join(app.getAppPath(), BRAND.icon),
      ...(process.platform === 'darwin' ? { sound: 'default' } : {})
    })
    businessNotifications.add(note)
    note.on('close', () => businessNotifications.delete(note))
    note.on('failed', (_event, error) => { businessNotifications.delete(note); log(`桌面通知失败: ${error}`) })
    note.on('click', () => {
      showMain()
      if (notificationGate.getContext() === message.scope && mainWindow && !mainWindow.isDestroyed()) {
        page().send('desktop:navigate', { scope: message.scope, route: message.route, id: message.id })
      }
    })
    note.show()
    return true
  })
}

function log(message: string): void { if (logger) logger.write(message); else console.log(message) }
function focused(): BrowserWindow | undefined { return BrowserWindow.getFocusedWindow() ?? mainWindow }
function showMain(): void {
  if (!smoke && !homeReady) { if (splashWindow && !splashWindow.isDestroyed()) splashWindow.show(); return }
  if (mainWindow?.isMinimized()) mainWindow.restore()
  mainWindow?.show()
  mainWindow?.focus()
  layoutPage()
  positionWorkspaceNavigation()
}
function savePreferences(): void {
  try { if (preferencesFile) writePreferences(preferencesFile, preferences) } catch (error) { log(`保存偏好失败: ${String(error)}`) }
}
function saveWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return
  preferences.window = { bounds: mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() }
  savePreferences()
}
function scheduleSave(): void { if (saveTimer) clearTimeout(saveTimer); saveTimer = setTimeout(saveWindow, 300) }
function endLoading(): void {
  if (connectionTimer) clearTimeout(connectionTimer)
  if (loadingView) {
    mainWindow?.contentView.removeChildView(loadingView)
    loadingView.webContents.close()
    loadingView = undefined
  }
}
function positionWorkspaceNavigation(): void {
  if (!mainWindow || !workspaceNavView) return
  const [width] = mainWindow.getContentSize()
  if (process.platform === 'win32' || process.platform === 'darwin') workspaceNavView.setBounds({ x: 0, y: 0, width, height: titlebarHeight() })
  else workspaceNavView.setBounds({ x: Math.max(14, width - 140), y: 12, width: 126, height: 36 })
}
function hideWorkspaceNavigation(): void {
  if (!workspaceNavView) return
  mainWindow?.contentView.removeChildView(workspaceNavView)
  workspaceNavView.webContents.close()
  workspaceNavView = undefined
  workspaceNavMode = undefined
}
function showWorkspaceNavigation(workspace = true): void {
  if (!mainWindow) return
  if (!workspaceNavView) {
    workspaceNavMode = workspace
    workspaceNavView = new WebContentsView({ webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, partition: 'persist:nexus-north' } })
    workspaceNavView.setBackgroundColor('#22333f')
    workspaceNavView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    workspaceNavView.webContents.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (url === 'desktop://action/home') loadHome()
      else if (url === 'desktop://action/web-update') void checkWebVersion(true)
      else if (url === 'desktop://action/client-update') void openUpdateCenter()
      else if (url === 'desktop://action/settings') showSettingsMenu()
    })
    void workspaceNavView.webContents.loadURL(`desktop://workspace-nav/${workspace ? 'workspace' : ''}`)
      .then(() => refreshClientUpdateBadge())
      .catch(error => log(`工作台导航加载失败: ${error.message}`))
  } else if (workspaceNavMode !== workspace) {
    workspaceNavMode = workspace
    void workspaceNavView.webContents.executeJavaScript(`document.body.classList.toggle('workspace', ${workspace}); true`)
      .catch(error => log(`工作台导航切换失败: ${error.message}`))
  }
  mainWindow.contentView.removeChildView(workspaceNavView)
  mainWindow.contentView.addChildView(workspaceNavView)
  positionWorkspaceNavigation()
}
async function waitForWorkspaceNavigation(): Promise<void> {
  const view = workspaceNavView
  if (!view || view.webContents.isDestroyed() || !view.webContents.isLoading()) return
  await new Promise<void>(resolve => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      view.webContents.removeListener('did-stop-loading', finish)
      resolve()
    }
    view.webContents.once('did-stop-loading', finish)
    setTimeout(finish, 1200).unref()
  })
}
function beginLoading(): void {
  endLoading()
  if (!mainWindow) return
  failedUrl = ''
  loadingView = new WebContentsView({ webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, partition: 'persist:nexus-north' } })
  loadingView.setBackgroundColor('#26364b')
  loadingView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  loadingView.webContents.on('will-navigate', event => event.preventDefault())
  mainWindow.contentView.addChildView(loadingView)
  const resize = () => { if (mainWindow && loadingView) { const [width, height] = mainWindow.getContentSize(); const top = titlebarHeight(); loadingView.setBounds({ x: 0, y: top, width, height: height - top }) } }
  resize()
  const view = loadingView
  void view.webContents.loadURL('desktop://loading/').catch(error => {
    if (loadingView === view) log(`加载状态页失败: ${error.message}`)
  })
  connectionTimer = setTimeout(() => { pageView?.webContents.stop(); showFailure('TIMEOUT') }, 30000)
}
async function requestClose(): Promise<void> {
  if (!mainWindow || closePending) return
  const action = closeAction(preferences.closeBehavior, Boolean(tray))
  if (action === 'tray') { mainWindow.hide(); return }
  if (action === 'exit') { app.quit(); return }
  closePending = true
  try {
    const result = await showAppDialog({
      type: 'question', title: '关闭工作台', message: '关闭窗口后，希望如何处理工作台？',
      detail: '驻留托盘会继续运行页面；退出会关闭所有工作台窗口。',
      buttons: ['驻留托盘', '退出应用', '取消'], defaultId: config.closeToTray ? 0 : 1, cancelId: 2,
      checkboxLabel: '记住我的选择（可在托盘菜单修改）', checkboxChecked: true
    }, mainWindow)
    if (quitting || result.response === 2 || !mainWindow || mainWindow.isDestroyed()) return
    const selected = result.response === 0 ? 'tray' : 'exit'
    if (result.checkboxChecked) { preferences.closeBehavior = selected; savePreferences(); refreshTrayMenu() }
    if (selected === 'tray' && tray) mainWindow.hide(); else app.quit()
  } finally { closePending = false }
}
function closeSplash(): void {
  const splash = splashWindow
  splashWindow = undefined
  if (splash && !splash.isDestroyed()) splash.close()
}
function sendStartupProgress(value: number): void {
  if (!splashWindow || splashWindow.isDestroyed() || splashWindow.webContents.getURL() !== 'desktop://startup/') return
  void splashWindow.webContents.executeJavaScript(`window.updateStartupProgress?.(${Math.max(0, Math.min(100, value))})`).catch(() => {})
}
function updateStartupProgress(): void {
  if (!startupAnimationStarted || startupFinished) return
  const elapsed = Date.now() - startupAnimationStarted
  if (elapsed < 4000) {
    if (elapsed >= startupNextPaceAt) {
      startupPace = 0.45 + Math.random() * 1.55
      startupNextPaceAt = elapsed + 220 + Math.random() * 580
    }
    const ratio = elapsed / 4000
    const target = Math.min(99.5, ratio * 100)
    const catchUpRate = ratio > 0.86 ? 0.34 : 0.08 + startupPace * 0.08
    const catchUp = Math.max(0, target - startupProgress) * catchUpRate
    const jitter = (0.05 + Math.random() * 0.22) * startupPace
    const ceiling = Math.max(startupProgress, Math.min(99.5, target + startupPace * 4))
    startupProgress = Math.min(ceiling, startupProgress + catchUp + jitter)
  } else if (startupReady) startupProgress = 100
  else startupProgress = Math.min(99, startupProgress + Math.random() * 0.12)
  sendStartupProgress(startupProgress)
}
async function presentStartup(): Promise<void> {
  try {
    const display = screen.getPrimaryDisplay().workArea
    const displayRatio = display.width / display.height
    const splashHeight = Math.round(Math.min(500, Math.max(400, 800 / displayRatio)))
    const splashWidth = Math.round(splashHeight * displayRatio)
    splashWindow = new BrowserWindow({
      width: splashWidth, height: splashHeight, center: true, show: false, frame: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#060e19',
      webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true, partition: 'persist:nexus-north' }
    })
    const splash = splashWindow
    splash.once('ready-to-show', () => splash.show())
    splash.on('closed', () => { if (splashWindow === splash) splashWindow = undefined })
    splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    await splash.loadURL('desktop://startup/')
    startupAnimationStarted = Date.now()
    startupPace = 0.45 + Math.random() * 1.55
    startupNextPaceAt = 220 + Math.random() * 580
    startupTimer = setInterval(updateStartupProgress, 100)
    updateStartupProgress()
  } catch (error) { log(`启动页加载失败: ${String(error)}`); closeSplash(); loadHome() }
}
async function completeStartup(presentation: Promise<void>): Promise<void> {
  await presentation
  if (startupFinished || quitting) return
  if (!app.isPackaged && process.argv.includes('--smoke-startup') && mainWindow) throw new Error('启动动画期间不应创建主窗口')
  startupReady = true
  const remaining = Math.max(0, 4000 - (Date.now() - startupAnimationStarted))
  await new Promise<void>(resolve => {
    startupDelay = setTimeout(() => {
      startupProgress = 100
      sendStartupProgress(100)
      startupDelay = setTimeout(() => {
        if (splashWindow && !splashWindow.isDestroyed()) void splashWindow.webContents.executeJavaScript('window.fadeStartupOut?.()').catch(() => {})
        startupDelay = setTimeout(() => { startupFinished = true; resolve() }, 300)
      }, 500)
    }, remaining)
  })
}
function renderBusinessHealth(className: string, text: string): void {
  if (!pageView || pageView.webContents.isDestroyed()) return
  if (pageView.webContents.getURL() !== 'desktop://home/') return
  const payload = JSON.stringify({ className, text })
  void pageView.webContents.executeJavaScript(`(() => {
    const element = document.querySelector('[data-business-health]')
    if (!element) return false
    const state = ${payload}
    element.className = 'tile-health ' + state.className
    const label = element.querySelector('span')
    if (label) label.textContent = state.text
    return true
  })()`).catch(() => {})
}
async function probeBusinessHealth(): Promise<void> {
  if (businessHealthBusy || quitting || !config.siteUrl) return
  businessHealthBusy = true
  const started = performance.now()
  log(`开始探测业务可用性: ${config.siteUrl}`)
  try {
    const response = await session.fromPartition('persist:nexus-north').fetch(config.siteUrl, {
      method: 'GET', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(7000)
    })
    const latency = Math.max(1, Math.round(performance.now() - started))
    log(`业务可用性: HTTP ${response.status} ${latency}ms`)
    void response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) {
      renderBusinessHealth('is-warn', `可连接 · 需登录 · ${latency} ms`)
    } else if (response.status === 404 || response.status >= 500) {
      renderBusinessHealth('is-bad', `服务异常 · HTTP ${response.status}`)
    } else if (latency >= 1600) {
      renderBusinessHealth('is-warn', `连接较慢 · ${latency} ms`)
    } else {
      renderBusinessHealth('is-good', `在线 · ${latency} ms`)
    }
  } catch (error) {
    log(`业务可用性探测失败: ${String(error)}`)
    renderBusinessHealth('is-bad', '暂时无法连接')
  } finally {
    businessHealthBusy = false
  }
}
function startBusinessHealth(): void {
  stopBusinessHealth()
  void probeBusinessHealth()
  businessHealthTimer = setInterval(() => void probeBusinessHealth(), 30000)
  businessHealthTimer.unref()
}
function stopBusinessHealth(): void {
  if (businessHealthTimer) clearInterval(businessHealthTimer)
  businessHealthTimer = undefined
}
/** 当前是否真的停留在 Web 工作台，而不是公司首页、启动页或离线页。 */
function isWorkspaceActive(): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || !pageView || pageView.webContents.isDestroyed()) return false
  try {
    const url = pageView.webContents.getURL()
    return isWorkspacePage(url) && isInternalNavigation(url, config)
  } catch { return false }
}
function loadHome(): void {
  if (!mainWindow) return
  startupFinished = true
  if (startupTimer) clearInterval(startupTimer)
  if (startupDelay) clearTimeout(startupDelay)
  startupTimer = undefined
  startupDelay = undefined
  showWorkspaceNavigation(false)
  failedUrl = ''
  homeReady = false
  void page().loadURL('desktop://home/').then(async () => {
    await page().executeJavaScript('document.fonts.ready.then(() => true)')
    homeReady = true
    startBusinessHealth()
    const restoreAfterShow = Boolean(preferences.window?.maximized && !mainWindow!.isMaximized())
    await waitForWorkspaceNavigation()
    layoutPage()
    positionWorkspaceNavigation()
    // Paint the fully laid-out frame before handing over from the startup window.
    try { await Promise.all([page().capturePage(), workspaceNavView?.webContents.capturePage()]) } catch (error) { log(`首页首帧绘制失败: ${String(error)}`) }
    await new Promise<void>(resolve => setTimeout(resolve, 100))
    homePresented = true
    showMain()
    // 对已可见窗口调用 maximize()：尺寸不变，仅标记状态，不产生白边。
    if (restoreAfterShow) mainWindow!.maximize()
    // Close the startup window only after the fully-sized main frame is painted.
    await new Promise<void>(resolve => setTimeout(resolve, 120))
    closeSplash()
    // 启动阶段发现的新版本等首页就绪后再提示，避免弹窗被启动页遮挡。
    if (pendingUpdatePrompt) {
      const version = pendingUpdatePrompt
      pendingUpdatePrompt = ''
      void promptAvailableUpdate(version).catch(error => log(`更新提示失败: ${String(error)}`))
    }
    if (!app.isPackaged && process.argv.includes('--smoke-startup')) {
      if (!mainWindow!.isVisible() || splashWindow || !pageView || pageView.getBounds().y !== titlebarHeight()) throw new Error('主窗口切换或内容区域错误')
      log(`STARTUP_SMOKE_OK noMainDuringSplash=true elapsed=${Date.now() - startupAnimationStarted} contentY=${pageView.getBounds().y}`)
      app.quit()
    }
  }).catch(error => { log(`首页加载失败: ${error.message}`); if (!app.isPackaged && process.argv.includes('--smoke-startup')) app.exit(1) })
}
function loadSite(): void {
  if (!mainWindow) return
  stopBusinessHealth()
  failedUrl = ''
  // 业务 Web 固定浅色，避免 Windows 深色主题把表格/弹窗切成暗色。
  forceLightColorScheme(page())
  // 进入工作台会重新加载最新页面，重置基线，避免把刚加载的版本当成“待刷新”再提示一次。
  lastVersion = ''
  void page().loadURL(config.siteUrl).catch(error => log(`站点加载失败: ${error.message}`))
}
async function external(url: string): Promise<void> {
  if (!isExternalUrl(url)) return
  const result = await showAppDialog({
    type: 'question', title: '打开外部链接', message: '是否使用系统浏览器打开此链接？',
    detail: url, buttons: ['打开', '取消'], defaultId: 1, cancelId: 1
  }, focused())
  if (result.response === 0) await shell.openExternal(url)
}
const lightSchemeContents = new WeakSet<Electron.WebContents>()
function forceLightColorScheme(contents: Electron.WebContents): void {
  if (contents.isDestroyed()) return
  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
    if (!lightSchemeContents.has(contents)) lightSchemeContents.add(contents)
    void contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      media: '', features: [{ name: 'prefers-color-scheme', value: 'light' }]
    }).catch(error => log(`业务页浅色主题设置失败: ${String(error)}`))
  } catch (error) {
    log(`业务页浅色主题设置失败: ${String(error)}`)
  }
}
function runContextAction(action: ContextAction, contents: Electron.WebContents, params: Electron.ContextMenuParams): void {
  try {
    switch (action) {
      case 'open-image': if (isExternalUrl(params.srcURL)) void shell.openExternal(params.srcURL); break
      // 复用下载器：会弹出保存对话框、显示进度并在完成后通知。
      case 'save-image': if (params.srcURL) contents.downloadURL(params.srcURL); break
      case 'copy-image': contents.copyImageAt(params.x, params.y); break
      case 'copy-image-link': clipboard.writeText(params.srcURL); break
      case 'open-link': if (isExternalUrl(params.linkURL)) void shell.openExternal(params.linkURL); break
      case 'copy-link': clipboard.writeText(params.linkURL); break
      case 'copy': contents.copy(); break
      case 'cut': contents.cut(); break
      case 'paste': contents.paste(); break
      case 'select-all': contents.selectAll(); break
      case 'reload': contents.reload(); break
    }
  } catch (error) { log(`右键菜单操作失败: ${String(error)}`) }
}
/**
 * 业务页面右键菜单。主工作台、内嵌 iframe 和 window.open 子窗口都使用同一套，
 * 因此“工作台里打开的页面”也能另存图片、复制图片或链接。
 */
function attachPageContextMenu(contents: Electron.WebContents): void {
  contents.on('context-menu', (_event, params) => {
    let url = ''
    try { url = contents.getURL() } catch { return }
    const allowed = url.startsWith('desktop://home/') || url === 'desktop://offline/' || isInternalNavigation(url, config)
    if (!allowed) return
    const items = buildPageContextMenu({
      isEditable: params.isEditable,
      selectionText: params.selectionText,
      linkURL: params.linkURL,
      mediaType: params.mediaType,
      srcURL: params.srcURL
    })
    const template = items.map(item => item.separator
      ? { type: 'separator' as const }
      : { label: item.label, click: () => runContextAction(item.action!, contents, params) })
    Menu.buildFromTemplate(template).popup({ window: BrowserWindow.fromWebContents(contents) ?? mainWindow })
  })
}
function attachWindow(win: BrowserWindow): void {
  if (process.platform !== 'darwin') win.setMenu(null)
  win.setTitle(BRAND.name)
  if (process.platform !== 'darwin') win.setIcon(path.join(app.getAppPath(), BRAND.icon))
  if (process.platform === 'win32') win.setAppDetails({ appId: BRAND.appId, appIconPath: path.join(app.getAppPath(), BRAND.windowsIcon), relaunchDisplayName: BRAND.name })
  const contents = page(win)
  attachPageContextMenu(contents)
  contents.on('did-finish-load', () => {
    if (isInternalNavigation(contents.getURL(), config)) forceLightColorScheme(contents)
  })
  contents.on('page-title-updated', event => { event.preventDefault(); win.setTitle(BRAND.name) })
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    const modifier = input.control || input.meta
    if (win === mainWindow && input.alt && key === 'home') {
      event.preventDefault()
      loadHome()
    } else if (key === 'f5' || (modifier && key === 'r')) {
      event.preventDefault()
      if (win === mainWindow && failedUrl) loadSite()
      else if (input.shift || input.control && key === 'f5') contents.reloadIgnoringCache()
      else contents.reload()
    } else if (modifier && key === 'q') { event.preventDefault(); app.quit() }
    else if (key === 'f11') { event.preventDefault(); win.setFullScreen(!win.isFullScreen()) }
  })
  const guard = (event: Electron.Event, url: string) => {
    if (win === mainWindow && url.startsWith('desktop://action/')) {
      event.preventDefault()
      const current = contents.getURL()
      const isHome = current === 'desktop://home/' || current.startsWith('desktop://home/#')
      if (url === 'desktop://action/workspace' && isHome) loadSite()
      else if (url === 'desktop://action/web-update' && isHome) void checkWebVersion(true)
      else if (current === 'desktop://offline/') {
        if (url === 'desktop://action/retry') loadSite()
        else if (url === 'desktop://action/home') loadHome()
        else if (url === 'desktop://action/logs') void shell.openPath(app.getPath('logs'))
      }
      return
    }
    if (url === 'desktop://home/' || url.startsWith('desktop://home/#') || url === 'desktop://offline/' || isInternalNavigation(url, config)) return
    event.preventDefault()
    if (smoke) { log(`SMOKE_UNTRUSTED_NAVIGATION ${url}`); app.exit(1); return }
    void external(url).catch(error => log(error.message))
  }
  contents.on('will-navigate', guard)
  contents.on('will-redirect', guard)
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || isInternalNavigation(url, config)) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        width: 1200, height: 800, autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, partition: 'persist:nexus-north' }
      } }
    }
    void external(url).catch(error => log(error.message))
    return { action: 'deny' }
  })
  contents.on('did-create-window', child => attachWindow(child))
  contents.on('render-process-gone', (_event, details) => {
    log(`渲染进程退出: ${details.reason}`)
    if (win === mainWindow && !quitting) showFailure('RENDERER')
  })
}
function showFailure(code: number | string): void {
  problem = connectionProblem(code)
  log(`页面连接失败: ${problem.code} ${problem.title}`)
  endLoading()
  showWorkspaceNavigation(false)
  failedUrl = config.siteUrl
  if (mainWindow && !mainWindow.isDestroyed()) void page().loadURL('desktop://offline/').catch(error => log(error.message))
}
function setupSession(): void {
  const ses = session.fromPartition('persist:nexus-north')
  // Only the trusted page can request notifications. Microphone/camera need explicit native approval.
  ses.setPermissionCheckHandler((_contents, permission, origin) =>
    isTrustedUrl(origin, config) && ['notifications', 'media', 'clipboard-sanitized-write', 'fullscreen'].includes(permission))
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = details.requestingUrl || contents.getURL()
    if (!isTrustedUrl(origin, config)) { callback(false); return }
    if (['clipboard-sanitized-write', 'fullscreen'].includes(permission)) { callback(true); return }
    if (!['notifications', 'media'].includes(permission)) { callback(false); return }
    void showAppDialog({
      type: 'question', title: permission === 'media' ? '设备权限' : '通知权限',
      message: permission === 'media' ? '允许此站点使用摄像头或麦克风？' : '允许此站点发送系统通知？',
      detail: origin, buttons: ['允许', '拒绝'], defaultId: 1, cancelId: 1
    }, BrowserWindow.fromWebContents(contents) ?? mainWindow).then(result => callback(result.response === 0)).catch(() => callback(false))
  })
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ title: '保存下载文件', defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())) })
    item.on('updated', (_event, state) => {
      mainWindow?.setProgressBar(state === 'interrupted' ? -1 : item.getTotalBytes() > 0 ? item.getReceivedBytes() / item.getTotalBytes() : 2)
    })
    item.once('done', (_event, state) => {
      mainWindow?.setProgressBar(-1)
      log(`下载结束: ${state}`)
      if (state === 'completed' && Notification.isSupported()) {
        const note = new Notification({ title: BRAND.name, body: `下载完成：${item.getFilename()}`, icon: path.join(app.getAppPath(), BRAND.icon) })
        note.on('click', () => shell.showItemInFolder(item.getSavePath()))
        note.show()
      } else if (state === 'interrupted') {
        void showAppDialog({ type: 'warning', title: '下载中断', message: '下载中断，请回到页面重新下载。' }, mainWindow)
      }
    })
  })
}
async function checkWebVersion(manual = false): Promise<void> {
  if (!config.webVersionUrl) {
    if (manual) await showAppDialog({
      title: 'Web 版本检测',
      message: '尚未配置 Web 版本文件。',
      detail: `部署同源静态文件 /desktop-version.json 后，在以下用户配置中设置 webVersionUrl：\n${path.join(app.getPath('userData'), 'desktop.json')}\n\n未配置时仍可通过 Ctrl+R 刷新，现有 Web 不受影响。`
    }, mainWindow)
    return
  }
  if (webCheckBusy) return
  webCheckBusy = true
  try {
    const response = await net.fetch(config.webVersionUrl, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    if (text.length > 16384) throw new Error('版本文件过大')
    const data = JSON.parse(text) as { version?: unknown }
    if (typeof data.version !== 'string' || !data.version.trim() || data.version.length > 200) throw new Error('版本文件必须包含有效 version 字符串')
    const changed = Boolean(lastVersion && lastVersion !== data.version)
    const inWorkspace = isWorkspaceActive()
    if (!shouldPromptWebVersion(inWorkspace, changed)) {
      // 首页、启动页、离线页没有可刷新的工作台页面：只更新基线，不弹窗。
      lastVersion = data.version
      if (changed) log(`Web 已更新到 ${data.version}，当前不在工作台，仅更新检测基线`)
      if (manual) {
        await showAppDialog(inWorkspace
          ? { title: 'Web 版本检测', message: '未检测到 Web 版本变化。', detail: `当前检测基线：${lastVersion}` }
          : {
            title: 'Web 版本检测',
            message: `Web 版本：${data.version}`,
            detail: changed
              ? '检测到版本已更新，但当前在首页或启动页，没有需要刷新的工作台页面；进入工作台时会直接加载最新版本。'
              : '当前在首页或启动页，没有需要刷新的工作台页面；进入工作台时会加载最新版本。'
          }, mainWindow)
      }
      return
    }
    const result = await showAppDialog({
      type: 'info', title: 'Web 已发布新版本', message: 'Web 已发布新版本', detail: `版本：${data.version}\n请先保存编辑内容、完成上传和生成任务，再刷新。`,
      buttons: ['稍后', '刷新页面'], defaultId: 0, cancelId: 0
    }, mainWindow)
    if (result.response === 1) {
      const contents = pageView?.webContents
      if (!contents || contents.isDestroyed()) {
        await showAppDialog({ type: 'warning', title: 'Web 刷新失败', message: '没有可刷新的工作台页面', detail: '检测基线未更新，下次检查会再次提示。' }, mainWindow)
        return
      }
      try {
        await new Promise<void>((resolve, reject) => {
          let settled = false
          let timer: NodeJS.Timeout | undefined
          const cleanup = (): void => {
            contents.removeListener('did-finish-load', onFinish)
            contents.removeListener('did-fail-load', onFail)
            if (timer) clearTimeout(timer)
          }
          const fail = (error: Error): void => {
            if (settled) return
            settled = true
            cleanup()
            reject(error)
          }
          const onFinish = (): void => {
            if (settled) return
            settled = true
            cleanup()
            if (contents.getURL().startsWith('desktop://offline/')) reject(new Error('刷新后进入了离线页面'))
            else resolve()
          }
          const onFail = (_event: Electron.Event, code: number, description: string, _url: string, isMainFrame: boolean): void => {
            if (!isMainFrame || code === -3) return
            fail(new Error(`${description || '页面加载失败'}（${code}）`))
          }
          contents.once('did-finish-load', onFinish)
          contents.on('did-fail-load', onFail)
          timer = setTimeout(() => fail(new Error('刷新超时，页面未在 20 秒内完成加载')), 20000)
          contents.reloadIgnoringCache()
        })
        lastVersion = data.version
        log(`Web 页面已刷新到 ${data.version}`)
      } catch (error) {
        log(`Web 页面刷新失败: ${String(error)}`)
        await showAppDialog({
          type: 'warning', title: 'Web 刷新失败', message: '没有完成页面刷新',
          detail: `${String(error)}\n检测基线未更新，下次检查会再次提示。`
        }, mainWindow)
      }
    }
  } catch (error) {
    log(`Web 版本检测失败: ${String(error)}`)
    if (manual) await showAppDialog({ type: 'warning', title: 'Web 版本检测', message: '无法检测 Web 更新', detail: String(error) }, mainWindow)
  } finally { webCheckBusy = false }
}
async function openDownloadedDmg(confirm = true): Promise<void> {
  if (!dmgReady || quitting || dmgPromptBusy) return
  dmgPromptBusy = true
  try {
    const ready = dmgReady
    if (!await verifyDmg(ready.file, ready.asset)) {
      dmgReady = undefined; updateReady = false
      await showAppDialog({ type: 'warning', title: 'Mac 更新安装包', message: '安装包已丢失或校验失败，请重新检查更新下载。' }, mainWindow)
      return
    }
    if (confirm) {
      const answer = await showAppDialog({
        title: 'Mac 更新已下载',
        message: `Mac 更新 ${ready.asset.version} 已下载`,
        detail: '文件完整性校验已通过。打开 DMG 后，请保存工作并退出旧客户端，再将新版应用拖入 Applications。macOS 仍会按系统规则检查应用。',
        buttons: ['稍后', '打开 DMG 安装包'], defaultId: 0, cancelId: 0
      }, mainWindow)
      if (answer.response !== 1 || quitting) return
    }
    if (!await verifyDmg(ready.file, ready.asset)) {
      dmgReady = undefined; updateReady = false
      await showAppDialog({ type: 'warning', title: 'Mac 更新安装包', message: '安装包发生变化，请重新下载。' }, mainWindow)
      return
    }
    const error = await shell.openPath(ready.file)
    if (error) await showAppDialog({ type: 'warning', title: 'Mac 更新安装包', message: '无法打开 DMG 安装包', detail: error }, mainWindow)
  } finally { dmgPromptBusy = false }
}
async function fetchMacDmg(asset: DmgAsset, manual: boolean, useProgress = false): Promise<void> {
  updateDownloading = true; updatePercent = 0
  dmgAbort = new AbortController()
  try {
    const file = await downloadDmg(asset, path.join(app.getPath('userData'), 'updates', 'mac-dmg'), {
      fetcher: (url, options) => net.fetch(url, options), signal: dmgAbort.signal,
      onProgress: (percent, stats) => {
        updatePercent = percent
        if (!useProgress) return
        const bytesPerSecond = stats?.bytesPerSecond || 0
        const remaining = bytesPerSecond > 0 && stats ? (stats.total - stats.transferred) / bytesPerSecond : 0
        updateProgress?.update({
          phase: percent >= 100 ? 'ready' : 'downloading', percent, transferred: stats?.transferred || 0,
          total: stats?.total || asset.size, bytesPerSecond, etaSeconds: remaining,
          message: percent >= 100 ? 'DMG 已下载并校验完成。' : '正在下载 DMG 安装包，完成后可直接打开。'
        })
      }
    })
    dmgReady = { asset, file }; updateReady = true; downloadedUpdateVersion = asset.version; updateDownloading = false; dmgAbort = undefined
    if (quitting) return
    log(`Mac DMG 更新已完成完整性校验，版本 ${asset.version}`)
    if (useProgress && updateProgress?.isOpen) updateProgress.ready(asset.version, '打开 DMG')
    else if (mainWindow?.isVisible() && mainWindow.isFocused()) await openDownloadedDmg()
    else if (Notification.isSupported()) {
      dmgNotice = new Notification({ title: BRAND.name, body: `版本 ${asset.version} 的 DMG 已下载，点击确认打开安装包。`, icon: path.join(app.getAppPath(), BRAND.icon) })
      dmgNotice.on('click', () => { showMain(); void openDownloadedDmg().catch(error => log(String(error))) })
      dmgNotice.on('close', () => { dmgNotice = undefined })
      dmgNotice.show()
    }
  } catch (error) {
    log(`下载 Mac DMG 更新失败: ${String(error)}`)
    if (useProgress) updateProgress?.fail('DMG 下载失败，请检查网络后重新检查更新。')
    else if (manual && !quitting) await showAppDialog({ type: 'warning', title: 'Mac 更新安装包', message: 'Mac 更新安装包下载失败', detail: '请检查网络并重试。校验失败的临时文件不会用于安装。' }, mainWindow)
  } finally { updateDownloading = false; dmgAbort = undefined }
}
function refreshClientUpdateBadge(): void {
  if (!workspaceNavView || workspaceNavView.webContents.isDestroyed()) return
  const version = updateAvailableVersion
  const label = updateReady ? '客户端更新已下载，点击安装' : version ? `发现客户端新版本 ${version}` : ''
  void workspaceNavView.webContents.executeJavaScript(`(() => {
    const badge = document.querySelector('#client-update')
    if (!badge) return
    badge.hidden = ${version ? 'false' : 'true'}
    badge.title = ${JSON.stringify(label)}
    badge.setAttribute('aria-label', ${JSON.stringify(label || '客户端更新')})
  })()`).catch(() => {})
}
function markUpdateAvailable(version: string): void {
  updateAvailableVersion = version
  refreshTrayMenu()
  refreshClientUpdateBadge()
}
function ignoreUpdateVersion(version: string): void {
  preferences.ignoredUpdateVersion = version
  savePreferences()
  lastUpdateNoticeVersion = version
  updateAvailableVersion = ''
  updateNotice?.close()
  refreshTrayMenu()
  refreshClientUpdateBadge()
  log(`已忽略客户端版本 ${version}，出现更新版本后会再次提醒`)
}
/**
 * 自动检查发现新版本时的提示：不静默下载，由用户决定。
 * “去更新”进入更新中心；“忽略此版本”持久化到偏好，同一版本不再提醒。
 */
async function promptAvailableUpdate(version: string): Promise<void> {
  const decision = decideUpdateNotice(version, preferences.ignoredUpdateVersion, lastUpdateNoticeVersion)
  if (decision === 'ignore') { updateAvailableVersion = ''; refreshTrayMenu(); refreshClientUpdateBadge(); return }
  if (decision === 'already-notified') return
  if (!homeReady) { pendingUpdatePrompt = version; markUpdateAvailable(version); return }
  lastUpdateNoticeVersion = version
  markUpdateAvailable(version)
  updateNotice?.close()
  showMain()
  const answer = await showAppDialog({
    type: 'question', title: '发现客户端更新',
    message: `发现新版本 ${version}`,
    detail: `当前版本：${app.getVersion()}。去更新中心可查看版本说明并决定是否下载；忽略后此版本不再提醒，直到出现更新版本。`,
    buttons: ['忽略此版本', '稍后', '去更新'], defaultId: 2, cancelId: 1
  }, mainWindow)
  if (answer.response === 2) { await openUpdateCenter(); return }
  if (answer.response === 0) ignoreUpdateVersion(version)
}
function updateSources(): UpdateSourceDefinition[] {
  try {
    const source = JSON.parse(readFileSync(path.join(app.getAppPath(), 'config', 'update-source.json'), 'utf8')) as {
      repository?: string; mirrors?: Array<{ id: string; label: string; prefix: string }>
    }
    if (typeof source.repository === 'string' && Array.isArray(source.mirrors)) return buildUpdateSources(source.repository, source.mirrors)
  } catch (error) { log(`更新源配置读取失败: ${String(error)}`) }
  return buildUpdateSources('Chen-ET/nexus-north-releases', [])
}
function applyUpdateSource(source: UpdateSourceDefinition): void {
  selectedUpdateSource = source
  autoUpdater.setFeedURL({
    provider: 'custom', updateProvider: MirrorProvider, feedUrl: source.feed, prefix: source.prefix
  } as Parameters<typeof autoUpdater.setFeedURL>[0])
}
function configureUpdateSource(): void {
  applyUpdateSource(updateSources()[0])
}
async function probeSource(source: UpdateSourceDefinition): Promise<UpdateSourceProbe> {
  const metadata = process.platform === 'darwin' ? 'latest-mac.yml' : 'latest.yml'
  const started = Date.now()
  try {
    const response = await net.fetch(source.feed + metadata, { cache: 'no-store', signal: AbortSignal.timeout(7000) })
    const latencyMs = Date.now() - started
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const version = parseUpdateVersion(await response.text())
    if (!version) throw new Error('清单缺少版本号')
    return { id: source.id, label: source.label, official: source.official, feed: source.feed, ok: true, latencyMs, version }
  } catch (error) {
    return { id: source.id, label: source.label, official: source.official, feed: source.feed, ok: false, latencyMs: Date.now() - started, error: String(error).slice(0, 120) }
  }
}
async function fetchReleaseNotes(feed: string): Promise<ReleaseNotes | null> {
  try {
    const url = new URL('release-notes.json', feed)
    if (url.protocol !== 'https:') return null
    const response = await net.fetch(url.href, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(7000) })
    if (!response.ok) return null
    return parseReleaseNotes(await response.text())
  } catch (error) {
    log(`读取更新说明失败: ${String(error)}`)
    return null
  }
}
/** 依次尝试延迟最低的可用源；旧版本若没有 release-notes.json 会自动落到下一个源。 */
async function probeReleaseNotes(probes: UpdateSourceProbe[]): Promise<ReleaseNotes | null> {
  const candidates = probes.filter(probe => probe.ok).sort((left, right) => (left.latencyMs || 0) - (right.latencyMs || 0)).slice(0, 3)
  for (const candidate of candidates) {
    const notes = await fetchReleaseNotes(candidate.feed)
    if (notes) return notes
  }
  return null
}
async function probeUpdateSources(force = false): Promise<UpdateSourceProbe[]> {
  return probeUpdateSourcesStreaming(undefined, force)
}
async function probeUpdateSourcesStreaming(onResult?: (probe: UpdateSourceProbe) => void, force = false): Promise<UpdateSourceProbe[]> {
  if (!force && probeCache && Date.now() - probeCache.at < 30000) {
    for (const probe of probeCache.probes) onResult?.(probe)
    return probeCache.probes
  }
  const probes = await Promise.all(updateSources().map(async source => {
    const probe = await probeSource(source)
    onResult?.(probe)
    return probe
  }))
  probeCache = { at: Date.now(), probes }
  return probes
}
async function chooseUpdateSource(preferredId?: string): Promise<UpdateSourceDefinition> {
  const sources = updateSources()
  const saved = preferences.updateSourceMode === 'manual' ? sources.find(source => source.id === preferences.updateSourceId) : undefined
  if (preferredId) return sources.find(source => source.id === preferredId) || sources[0]
  if (saved) return saved
  const probes = await probeUpdateSources()
  const fastest = fastestSource(probes)
  return sources.find(source => source.id === fastest?.id) || sources[0]
}
function newerVersion(candidate: string, current: string): boolean {
  const left = String(candidate || '').split('.').map(value => Number.parseInt(value, 10) || 0)
  const right = String(current || '').split('.').map(value => Number.parseInt(value, 10) || 0)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] || 0) - (right[index] || 0)
    if (difference) return difference > 0
  }
  return false
}
async function checkShellUpdate(manual = false, sourceId?: string, downloadImmediately = false): Promise<void> {
  if (!app.isPackaged || !config.shellUpdateUrl) {
    if (manual) await showAppDialog({ title: '客户端更新', message: '客户端更新尚未启用。', detail: '请使用已配置更新源的安装版；开发模式不执行安装包更新。' }, mainWindow)
    return
  }
  if (updateBusy || updateDownloading) {
    if (manual && updateBusy && !updateDownloading) {
      manualUpdateCheckPending = true
      pendingManualSourceId = sourceId
      pendingManualDownload = downloadImmediately
      return
    }
    if (manual) await showAppDialog({ title: '客户端更新', message: `正在下载客户端更新（${Math.floor(updatePercent)}%）` }, mainWindow)
    return
  }
  updateBusy = true
  try {
    const source = await chooseUpdateSource(sourceId)
    applyUpdateSource(source)
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable) {
      updateAvailableVersion = ''; updateNotice?.close(); refreshTrayMenu(); refreshClientUpdateBadge()
      if (manual) await showAppDialog({ title: '客户端更新', message: '当前客户端已是最新版本。', detail: `当前版本：${app.getVersion()}` }, mainWindow)
      return
    }
    const latestVersion = result.updateInfo.version
    if (updateReady && downloadedUpdateVersion && !newerVersion(latestVersion, downloadedUpdateVersion)) {
      updateAvailableVersion = downloadedUpdateVersion
      refreshTrayMenu()
      refreshClientUpdateBadge()
      if (manual) {
        if (downloadImmediately) updateProgress?.ready(downloadedUpdateVersion, dmgReady ? '打开 DMG' : '立即更新')
        else await installShellUpdate()
      }
      return
    }
    if (updateReady) {
      updateReady = false
      downloadedUpdateVersion = ''
      updateProgress?.close()
    }
    updateAvailableVersion = latestVersion
    refreshTrayMenu()
    refreshClientUpdateBadge()
    const signed = (result.updateInfo as typeof result.updateInfo & { macSigned?: boolean }).macSigned === true
    const version = latestVersion
    const startDownload = (): void => {
      updateNotice?.close()
      if (!canDownloadUpdate(process.platform, installedMacSigned, signed)) {
        if (process.platform === 'darwin') {
          const arch = process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64'
          const asset = selectDmg(result.updateInfo, arch, config.shellUpdateUrl)
          updateProgress?.show({ phase: 'preparing', version, percent: 0, transferred: 0, total: asset.size, bytesPerSecond: 0, etaSeconds: 0, message: '正在准备下载 DMG 安装包…', actionLabel: '打开 DMG' })
          void fetchMacDmg(asset, true, true)
        } else {
          void shell.openExternal(downloadPage(config.shellUpdateUrl))
        }
        return
      }
      updateProgress?.show({ phase: 'preparing', version, percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, etaSeconds: 0, message: '正在连接更新源并准备下载…', actionLabel: '立即更新' })
      updateDownloading = true; updatePercent = 0
      void autoUpdater.downloadUpdate().catch(error => {
        updateDownloading = false
        log(`下载客户端更新失败: ${String(error)}`)
        updateProgress?.fail('下载失败，请检查网络或更换更新源后重试。')
      })
    }
    if (downloadImmediately) startDownload()
    else await downloadAfterConfirmation(manual, async () => {
      const answer = await showAppDialog({
        type: 'question', title: '发现客户端更新',
        message: `发现新版本 ${version}，是否下载更新？`,
        detail: `当前版本：${app.getVersion()}。选择“稍后”不会下载，下载完成后可在进度窗口中安装。`,
        buttons: ['稍后', '下载更新'], defaultId: 0, cancelId: 0
      }, mainWindow)
      return answer.response === 1
    }, startDownload)
    if (!manual) await promptAvailableUpdate(version)
  } catch (error) {
    log(`客户端更新检查失败: ${String(error)}`)
    if (manual) await showAppDialog({ type: 'warning', title: '客户端更新', message: '暂时无法检查客户端更新', detail: `请检查网络或更换更新源。\n当前源：${selectedUpdateSource?.label || config.shellUpdateUrl}\n${String(error).slice(0, 300)}` }, mainWindow)
  } finally {
    updateBusy = false
    if (manualUpdateCheckPending && !quitting) {
      manualUpdateCheckPending = false
      const source = pendingManualSourceId
      const direct = pendingManualDownload
      pendingManualSourceId = undefined
      pendingManualDownload = false
      setTimeout(() => { void checkShellUpdate(true, source, direct) }, 150)
    }
  }
}
function setupUpdater(): void {
  if (!app.isPackaged || !config.shellUpdateUrl) return
  try { installedMacSigned = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).nexusMacSigned === true } catch { installedMacSigned = false }
  configureUpdateSource()
  autoUpdater.disableDifferentialDownload = true
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  updateProgress = new UpdateProgressWindow({
    parent: () => mainWindow,
    install: () => {
      if (dmgReady) { void openDownloadedDmg(false); return }
      if (!updateReady || quitting) return
      quitting = true
      autoUpdater.quitAndInstall()
    },
    later: () => {}
  })
  autoUpdater.on('update-available', info => { updateAvailableVersion = info.version; refreshTrayMenu(); refreshClientUpdateBadge() })
  autoUpdater.on('download-progress', progress => {
    updatePercent = progress.percent
    const bytesPerSecond = Math.max(0, progress.bytesPerSecond || 0)
    const remaining = bytesPerSecond > 0 && progress.total > 0 ? (progress.total - progress.transferred) / bytesPerSecond : 0
    updateProgress?.update({
      phase: 'downloading', percent: progress.percent, transferred: progress.transferred, total: progress.total,
      bytesPerSecond, etaSeconds: remaining, message: '更新正在后台下载，完成后可在这里直接安装。'
    })
  })
  autoUpdater.on('error', error => {
    log(`客户端更新错误: ${error.message}`)
    if (updateDownloading) updateProgress?.fail('下载失败，请检查网络或更换更新源后重试。')
  })
  autoUpdater.on('update-downloaded', () => {
    updateDownloading = false; updateReady = true; downloadedUpdateVersion = updateAvailableVersion; updatePercent = 100
    refreshTrayMenu()
    refreshClientUpdateBadge()
    if (updateProgress?.isOpen) {
      showMain()
      updateProgress.ready(updateAvailableVersion, '立即更新')
    } else {
      showMain()
      void installShellUpdate().catch(error => log(`安装确认失败: ${String(error)}`))
    }
  })
  void checkShellUpdate()
  shellTimer = setInterval(() => void checkShellUpdate(), 4 * 60 * 60 * 1000)
  shellTimer.unref()
}
async function installShellUpdate(): Promise<void> {
  if (dmgReady) { await openDownloadedDmg(); return }
  if (!updateReady) { await showAppDialog({ title: '客户端更新', message: '当前没有已下载的更新。' }, mainWindow); return }
  if (installPromptBusy || quitting) return
  installPromptBusy = true
  try {
    await confirmUpdateInstall({ appName: BRAND.name,
      ask: options => showAppDialog(options, mainWindow),
      isQuitting: () => quitting,
      install: () => { quitting = true; autoUpdater.quitAndInstall() }
    })
  } finally { installPromptBusy = false }
}
function makeTray(): void {
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), process.platform === 'darwin' ? BRAND.macTrayIcon : BRAND.trayIcon))
  if (process.platform === 'darwin') icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip(BRAND.name)
  refreshTrayMenu()
  tray.on('double-click', showMain)
}
function refreshTrayMenu(): void {
  tray?.setContextMenu(buildApplicationMenu())
}
function closeSettingsMenu(): void {
  if (settingsMenuWindow && !settingsMenuWindow.isDestroyed()) settingsMenuWindow.close()
  settingsMenuWindow = undefined
}
function runSettingsCommand(command: string): void {
  if (command === 'home') { showMain(); loadHome(); return }
  if (command === 'workspace') { showMain(); loadSite(); return }
  if (command === 'refresh') { showMain(); if (failedUrl) loadSite(); else pageView?.webContents.reload(); return }
  if (command === 'notify-toggle') {
    preferences.desktopNotificationsEnabled = preferences.desktopNotificationsEnabled === false
    savePreferences(); refreshTrayMenu(); return
  }
  if (command === 'test-notification') { sendTestNotification(); return }
  if (command === 'check-update') { void openUpdateCenter(); return }
  if (command === 'install-update') { void installShellUpdate(); return }
  if (command === 'logs') { void shell.openPath(app.getPath('logs')); return }
  if (command === 'close-ask') { delete preferences.closeBehavior; savePreferences(); refreshTrayMenu(); return }
  if (command === 'close-tray') { preferences.closeBehavior = 'tray'; savePreferences(); refreshTrayMenu(); return }
  if (command === 'close-exit') { preferences.closeBehavior = 'exit'; savePreferences(); refreshTrayMenu(); return }
  if (command === 'quit') { app.quit() }
}
function showSettingsMenu(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (settingsMenuWindow && !settingsMenuWindow.isDestroyed()) { closeSettingsMenu(); return }
  const bounds = mainWindow.getBounds()
  const width = 310
  const height = 410
  const workArea = screen.getDisplayMatching(bounds).workArea
  const x = Math.min(Math.max(workArea.x + 8, bounds.x + bounds.width - width - 14), workArea.x + workArea.width - width - 8)
  let y = bounds.y + titlebarHeight() + 6
  if (y + height > workArea.y + workArea.height - 8) y = workArea.y + workArea.height - height - 8
  const params = new URLSearchParams({
    notifications: preferences.desktopNotificationsEnabled !== false ? '1' : '0',
    close: preferences.closeBehavior || 'ask',
    version: updateAvailableVersion || '',
    ready: updateReady ? '1' : '0'
  })
  const menu = new BrowserWindow({
    width, height, x, y, parent: mainWindow, modal: false, frame: false, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false, show: false, skipTaskbar: true,
    roundedCorners: true, hasShadow: true, backgroundColor: '#0a1828',
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      partition: 'persist:nexus-north'
    }
  })
  settingsMenuWindow = menu
  menu.setMenu(null)
  menu.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  menu.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('desktop://action/menu/')) return
    event.preventDefault()
    const command = url.slice('desktop://action/menu/'.length)
    if (command === 'notify-toggle') {
      runSettingsCommand(command)
      void menu.webContents.executeJavaScript(`document.querySelector('#notify').classList.toggle('checked', ${preferences.desktopNotificationsEnabled !== false})`)
      return
    }
    if (command === 'close-ask' || command === 'close-tray' || command === 'close-exit') {
      runSettingsCommand(command)
      void menu.webContents.executeJavaScript(`document.querySelectorAll('[data-close]').forEach(node => node.classList.toggle('checked', node.dataset.close === ${JSON.stringify(preferences.closeBehavior || 'ask')}))`)
      return
    }
    closeSettingsMenu()
    if (command !== 'close') runSettingsCommand(command)
  })
  menu.on('blur', () => { if (!menu.webContents.isDevToolsOpened()) closeSettingsMenu() })
  menu.on('closed', () => { if (settingsMenuWindow === menu) settingsMenuWindow = undefined })
  menu.once('ready-to-show', () => { menu.show(); menu.focus() })
  void menu.loadURL(`desktop://settings-menu/?${params.toString()}`).catch(error => log(`设置菜单加载失败: ${error.message}`))
}
async function openUpdateCenter(): Promise<void> {
  if (!mainWindow) return
  if (!updateCenterWindow || updateCenterWindow.isDestroyed()) {
    updateCenterWindow = new BrowserWindow({
      width: 700, height: 610, parent: mainWindow, modal: false, frame: false, resizable: false,
      minimizable: false, maximizable: false, fullscreenable: false, show: false, backgroundColor: '#0a1828',
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        partition: 'persist:nexus-north', preload: path.join(__dirname, '..', 'preload', 'update-center.cjs')
      }
    })
    updateCenterWindow.setMenu(null)
    updateCenterWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    updateCenterWindow.once('ready-to-show', () => updateCenterWindow?.show())
    updateCenterWindow.on('closed', () => { updateCenterWindow = undefined })
    await updateCenterWindow.loadURL('desktop://update/')
  }
  updateCenterWindow.show()
  updateCenterWindow.focus()
}
let probeSequence = 0
function setupUpdateCenterIpc(): void {
  const fromCenter = (event: Electron.IpcMainInvokeEvent) => Boolean(updateCenterWindow && !updateCenterWindow.isDestroyed() && event.sender === updateCenterWindow.webContents)
  ipcMain.handle('update-center:probe', async event => {
    // 更新说明与更新源同源：优先用延迟最低的可用源读取，失败再换下一个。
    if (!fromCenter(event)) return null
    const contents = event.sender
    const probeId = ++probeSequence
    const alive = () => !contents.isDestroyed() && updateCenterWindow?.webContents === contents
    const sources = updateSources()
    void probeUpdateSourcesStreaming(probe => {
      if (alive()) contents.send('update-center:probe-result', { probeId, probe })
    }, true).then(async probes => {
      if (alive()) contents.send('update-center:probe-complete', { probeId, recommendedId: fastestSource(probes)?.id || '' })
      const notes = await probeReleaseNotes(probes)
      if (alive()) contents.send('update-center:notes', { probeId, notes })
    }).catch(error => {
      log(`更新源探测失败: ${String(error)}`)
      if (alive()) contents.send('update-center:probe-complete', { probeId, recommendedId: '' })
    })
    return {
      probeId, currentVersion: app.getVersion(), platform: process.platform,
      sources: sources.map(({ id, label, official, feed }) => ({ id, label, official, feed })),
      mode: preferences.updateSourceMode || 'auto',
      selectedId: preferences.updateSourceId
    }
  })
  ipcMain.handle('update-center:run', async (event, input: unknown) => {
    if (!fromCenter(event) || !input || typeof input !== 'object') return false
    const { mode, sourceId } = input as { mode?: unknown; sourceId?: unknown }
    if (mode !== 'auto' && mode !== 'manual') return false
    const source = updateSources().find(item => item.id === sourceId)
    if (!source) return false
    preferences.updateSourceMode = mode
    preferences.updateSourceId = source.id
    savePreferences()
    updateCenterWindow?.close()
    setTimeout(() => { void checkShellUpdate(true, source.id, true) }, 180)
    return true
  })
  ipcMain.handle('update-center:close', event => { if (fromCenter(event)) updateCenterWindow?.close() })
}
function afterMenuClose(action: () => void): void {
  // Native menus close on the next turn; opening a modal dialog synchronously
  // can make the first click appear to do nothing on Windows.
  setTimeout(action, 120)
}
function sendTestNotification(): void {
  if (!Notification.isSupported()) {
    void showAppDialog({ type: 'warning', title: '桌面通知', message: '当前系统不支持桌面通知。' }, mainWindow)
    return
  }
  let reported = false
  let shown = false
  const report = (detail: string): void => {
    if (reported) return
    reported = true
    void showAppDialog({ type: 'warning', title: '桌面通知未生效', message: '系统没有显示测试通知', detail }, mainWindow)
  }
  const note = new Notification({
    title: BRAND.name,
    subtitle: process.platform === 'darwin' ? BRAND.tagline : undefined,
    body: '桌面通知测试：看到这条消息说明通知权限和签名正常。',
    silent: false,
    ...(process.platform === 'darwin' ? { sound: 'default' } : {})
  })
  note.once('show', () => { shown = true; log('测试桌面通知已显示') })
  note.once('failed', (_event, error) => {
    log(`测试桌面通知失败: ${error}`)
    report(process.platform === 'darwin'
      ? `当前 Mac 构建未获得系统通知授权，或应用未使用 Developer ID 签名。\n\n线上清单显示该包为未签名版本。macOS 的 UNNotification 要求有效代码签名；请改用已签名并公证的 Mac 构建，并在“系统设置 → 通知 → Nexus North”中允许通知。\n\n${String(error)}`
      : String(error))
  })
  note.show()
  setTimeout(() => {
    if (!reported && !shown) report(process.platform === 'darwin'
      ? '如果通知中心没有出现，请打开“系统设置 → 通知 → Nexus North”，确认允许通知，并检查当前包是否为 Developer ID 签名版本。'
      : '请检查 Windows 系统通知设置。')
  }, 1800).unref()
}
function buildApplicationMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: '进入工作台', click: () => { showMain(); loadSite() } }, { label: '公司首页', click: () => { showMain(); loadHome() } },
    { label: '刷新页面', click: () => { showMain(); if (failedUrl) loadSite(); else pageView?.webContents.reload() } },
    { type: 'separator' },
    { label: '桌面业务通知', type: 'checkbox', checked: preferences.desktopNotificationsEnabled !== false, click: item => {
      preferences.desktopNotificationsEnabled = item.checked; savePreferences(); refreshTrayMenu()
    } },
    { label: '发送测试通知', click: () => afterMenuClose(sendTestNotification) },
    ...(process.platform === 'darwin' ? [{ label: '打开系统通知设置', click: () => { void shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension') } }] : []),
    { label: updateAvailableVersion ? `检查客户端更新（${updateAvailableVersion}）` : '检查客户端更新', click: () => afterMenuClose(() => { void openUpdateCenter() }) },
    { label: '安装已下载的更新', click: () => afterMenuClose(() => { void installShellUpdate() }) },
    { label: '打开日志目录', click: () => { void shell.openPath(app.getPath('logs')) } },
    { label: '关闭窗口时', submenu: [
      { label: '每次询问', type: 'radio', checked: !preferences.closeBehavior, click: () => { delete preferences.closeBehavior; savePreferences(); refreshTrayMenu() } },
      { label: '驻留托盘', type: 'radio', checked: preferences.closeBehavior === 'tray', click: () => { preferences.closeBehavior = 'tray'; savePreferences(); refreshTrayMenu() } },
      { label: '退出应用', type: 'radio', checked: preferences.closeBehavior === 'exit', click: () => { preferences.closeBehavior = 'exit'; savePreferences(); refreshTrayMenu() } }
    ] },
    { type: 'separator' }, { label: '退出', click: () => app.quit() }
  ])
}
let desktopProtocolRegistered = false
function registerDesktopProtocol(): void {
  if (desktopProtocolRegistered) return
  desktopProtocolRegistered = true
  session.fromPartition('persist:nexus-north').protocol.handle('desktop', request => {
    const local = new URL(request.url)
    if (local.hostname === 'assets' && local.pathname === '/app.png') return net.fetch(pathToFileURL(path.join(app.getAppPath(), BRAND.icon)).href)
    if (local.hostname === 'settings-menu') {
      const files: Record<string, string> = { '/': 'menu.html', '/menu.css': 'menu.css', '/menu.js': 'menu.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'settings-menu', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'shared' && local.pathname === '/glass-theme.css') {
      return new Response(readFileSync(path.join(rendererRoot, 'shared', 'glass-theme.css')), { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'home') {
      const files: Record<string, string> = {
        '/': 'index.html', '/styles.css': 'styles.css', '/effects.css': 'effects.css', '/effects.js': 'effects.js', '/home.js': 'home.js',
        '/assets/workspace.svg': 'assets/workspace.svg', '/assets/guide.svg': 'assets/guide.svg', '/assets/security.svg': 'assets/security.svg'
      }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'home', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'startup') {
      const files: Record<string, string> = { '/': 'startup.html', '/startup.css': 'startup.css', '/startup.js': 'startup.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'startup', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'dialog') {
      const files: Record<string, string> = { '/': 'dialog.html', '/dialog.css': 'dialog.css', '/dialog.js': 'dialog.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'dialog', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'update-progress') {
      const files: Record<string, string> = { '/': 'progress.html', '/progress.css': 'progress.css', '/progress.js': 'progress.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'update-progress', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'update') {
      const files: Record<string, string> = { '/': 'update.html', '/update.css': 'update.css', '/update.js': 'update.js', '/notes.css': 'notes.css' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'update', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'workspace-nav' && (local.pathname === '/' || local.pathname === '/workspace')) {
      const mode = process.platform === 'win32' ? 'titlebar' : process.platform === 'darwin' ? 'titlebar mac-titlebar' : 'floating'
      const workspace = local.pathname === '/workspace' ? ' workspace' : ''
      const html = readFileSync(path.join(rendererRoot, 'workspace-nav', 'workspace-nav.html'), 'utf8').replace('<body>', `<body class="${mode}${workspace}">`)
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname !== 'offline' && local.hostname !== 'loading') return new Response('', { status: 404 })
    return new Response(statusPage(local.hostname === 'loading', problem, config.siteUrl, BRAND.name), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  })
}
async function start(): Promise<void> {
  if (process.platform === 'win32') app.setAppUserModelId(BRAND.appId)
  logger = new RotatingLogger(app.getPath('logs'))
  preferencesFile = path.join(app.getPath('userData'), 'preferences.json')
  preferences = readPreferences(preferencesFile)
  log(`应用启动 ${app.getVersion()}`)
  const defaultPath = app.isPackaged ? path.join(process.resourcesPath, 'desktop.json') : path.join(app.getAppPath(), 'config', 'desktop.json')
  const overridePath = process.env.NEXUS_DESKTOP_CONFIG || path.join(app.getPath('userData'), 'desktop.json')
  config = loadConfig(defaultPath, overridePath, app.isPackaged ? undefined : process.env.NEXUS_DESKTOP_URL, !app.isPackaged)
  let closeFixture: (() => void) | undefined
  if (smoke && process.argv.includes('--smoke-notifications')) {
    const fixture = await (await import('./smoke-notifications')).notificationFixture()
    config.siteUrl = fixture.url; config.allowedOrigins = [new URL(fixture.url).origin]; closeFixture = fixture.close
  }
  registerDesktopProtocol()
  setupSession()
  setupNotificationBridge()
  setupUpdateCenterIpc()
  if (!smoke) await completeStartup(presentStartup())
  const primary = screen.getPrimaryDisplay().workArea
  const bounds = restoreBounds(preferences.window?.bounds, screen.getAllDisplays().map(display => display.workArea), primary)
  // 若偏好记录为最大化，直接用最大化等效几何创建窗口（含 Windows 8px overshoot），
  // 避免隐藏窗口调用 maximize() 时先短暂显示产生白边。
  const startupWindow = preferences.window?.maximized
    ? { width: primary.width + 16, height: primary.height + 16, x: primary.x - 8, y: primary.y - 8 }
    : bounds
  mainWindow = new BrowserWindow({
    ...startupWindow, title: BRAND.name, minWidth: Math.min(1000, bounds.width), minHeight: Math.min(680, bounds.height), show: false, backgroundColor: '#26364b',
    paintWhenInitiallyHidden: true,
    icon: path.join(app.getAppPath(), BRAND.icon),
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#22333f', symbolColor: '#edf6ff', height: 32 } }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
        : {}),
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
      partition: 'persist:nexus-north', backgroundThrottling: false,
      preload: path.join(__dirname, '..', 'preload', 'app.cjs'), additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`]
    }
  })
  pageView = new WebContentsView({ webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    partition: 'persist:nexus-north', backgroundThrottling: false,
    preload: path.join(__dirname, '..', 'preload', 'app.cjs'), additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`]
  } })
  mainWindow.contentView.addChildView(pageView)
  pageView.setBackgroundColor('#26364b')
  layoutPage()
  attachWindow(mainWindow)
  mainWindow.on('resize', scheduleSave)
  mainWindow.on('move', scheduleSave)
  mainWindow.on('maximize', scheduleSave)
  mainWindow.on('unmaximize', scheduleSave)
  mainWindow.on('show', () => { layoutPage(); positionWorkspaceNavigation() })
  mainWindow.on('resize', () => { layoutPage(); positionWorkspaceNavigation(); if (loadingView && mainWindow) { const [width, height] = mainWindow.getContentSize(); const top = titlebarHeight(); loadingView.setBounds({ x: 0, y: top, width, height: height - top }) } })
  mainWindow.once('ready-to-show', () => {
    // The main window is shown only by the startup hand-off below.
    // Keep its native background in sync with the custom titlebar.
    mainWindow?.setBackgroundColor('#26364b')
  })
  page().on('did-start-navigation', (_event, url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) resetNotificationContext(null)
    if (isMainFrame && !inPlace && isInternalNavigation(url, config)) { beginLoading(); showWorkspaceNavigation(); forceLightColorScheme(page()) }
    else if (isMainFrame && !inPlace) { showWorkspaceNavigation(false) }
  })
  page().on('did-navigate', (_event, url, responseCode) => {
    if (isInternalNavigation(url, config) && responseCode >= 400) showFailure(responseCode)
  })
  page().on('did-finish-load', () => {
    endLoading()
  })
  page().on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && !url.startsWith('desktop:')) showFailure(code)
  })
  mainWindow.on('close', event => {
    saveWindow()
    if (!quitting) { event.preventDefault(); void requestClose().catch(error => log(`关闭窗口失败: ${String(error)}`)) }
  })
  mainWindow.on('closed', () => { mainWindow = undefined; if (!quitting) app.quit() })
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { role: 'appMenu', label: BRAND.name }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]) : null)
  if (smoke) {
    if (process.argv.includes('--smoke-client-badge')) {
      updateAvailableVersion = '0.2.45'
      showWorkspaceNavigation(false)
      for (let attempt = 0; attempt < 30; attempt++) {
        if (workspaceNavView && !workspaceNavView.webContents.isLoading()) break
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      refreshClientUpdateBadge()
      await new Promise(resolve => setTimeout(resolve, 200))
      const badge = await workspaceNavView!.webContents.executeJavaScript(`(() => {
        const node = document.querySelector('#client-update')
        return { hidden: node.hidden, title: node.title, href: node.getAttribute('href'), dot: Boolean(node.querySelector('i')) }
      })()`)
      if (process.env.NEXUS_BADGE_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_BADGE_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_BADGE_SCREENSHOT, 'titlebar-badge.png'), (await workspaceNavView!.webContents.capturePage()).toPNG())
      }
      log(`CLIENT_BADGE_SMOKE ${JSON.stringify(badge)}`)
      if (badge.hidden || !badge.title.includes('0.2.45') || badge.href !== 'desktop://action/client-update' || !badge.dot) throw new Error('客户端更新徽标状态错误')
      app.quit()
      return
    }
    if (process.argv.includes('--smoke-update-progress')) {
      updateProgress = new UpdateProgressWindow({ parent: () => mainWindow, install: () => {}, later: () => {} })
      updateProgress.show({
        phase: 'downloading', version: '0.2.29', percent: 42, transferred: 47_500_000, total: 113_150_000,
        bytesPerSecond: 6_300_000, etaSeconds: 11, message: '更新正在后台下载，完成后可在这里直接安装。', actionLabel: '立即更新'
      })
      let progressWindow: BrowserWindow | undefined
      for (let attempt = 0; attempt < 50 && !progressWindow; attempt++) {
        progressWindow = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('desktop://update-progress/'))
        if (!progressWindow) await new Promise(resolve => setTimeout(resolve, 100))
      }
      if (!progressWindow) throw new Error('更新进度窗口未创建')
      if (progressWindow.webContents.isLoading()) await new Promise<void>(resolve => progressWindow!.webContents.once('did-stop-loading', () => resolve()))
      await new Promise(resolve => setTimeout(resolve, 350))
      const downloading = await progressWindow.webContents.executeJavaScript(`({
        title: document.querySelector('#title').textContent,
        percent: document.querySelector('#percent').textContent,
        speed: document.querySelector('#speed').textContent,
        eta: document.querySelector('#eta').textContent,
        width: document.querySelector('#progress-fill').style.width,
        actions: document.querySelectorAll('#actions button').length,
        gradient: getComputedStyle(document.body).backgroundImage.includes('linear-gradient')
      })`)
      if (process.env.NEXUS_PROGRESS_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_PROGRESS_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_PROGRESS_SCREENSHOT, 'downloading.png'), (await progressWindow.webContents.capturePage()).toPNG())
      }
      updateProgress.ready('0.2.29')
      await new Promise(resolve => setTimeout(resolve, 250))
      const ready = await progressWindow.webContents.executeJavaScript(`({
        title: document.querySelector('#title').textContent,
        percent: document.querySelector('#percent').textContent,
        actions: [...document.querySelectorAll('#actions button')].map(button => button.textContent)
      })`)
      if (process.env.NEXUS_PROGRESS_SCREENSHOT) {
        const { writeFileSync } = await import('node:fs')
        writeFileSync(path.join(process.env.NEXUS_PROGRESS_SCREENSHOT, 'ready.png'), (await progressWindow.webContents.capturePage()).toPNG())
      }
      log(`UPDATE_PROGRESS_SMOKE ${JSON.stringify({ downloading, ready })}`)
      if (downloading.percent !== '42%' || downloading.actions !== 0 || ready.percent !== '100%' || ready.actions.join(',') !== '稍后,立即更新') throw new Error('更新进度窗口状态错误')
      updateProgress.close()
      app.quit()
      return
    }
    if (process.argv.includes('--smoke-dialog')) {
      const answerPromise = showAppDialog({
        type: 'warning', title: '客户端更新', message: '发现新版本 0.2.29',
        detail: '当前版本：0.2.28。选择“稍后”不会下载，下载完成后仍由你确认安装。',
        buttons: ['稍后', '立即下载'], defaultId: 1, cancelId: 0,
        checkboxLabel: '记住我的选择（可在设置中修改）', checkboxChecked: false
      }, mainWindow)
      let dialogWindow: BrowserWindow | undefined
      for (let attempt = 0; attempt < 50 && !dialogWindow; attempt++) {
        dialogWindow = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('desktop://dialog/'))
        if (!dialogWindow) await new Promise(resolve => setTimeout(resolve, 100))
      }
      if (!dialogWindow) throw new Error('自定义弹窗未创建')
      if (dialogWindow.webContents.isLoading()) await new Promise<void>(resolve => dialogWindow!.webContents.once('did-stop-loading', () => resolve()))
      await new Promise(resolve => setTimeout(resolve, 250))
      const snapshot = await dialogWindow.webContents.executeJavaScript(`({
        title: document.querySelector('#window-title').textContent,
        brand: document.querySelector('.titlebar strong').textContent,
        icon: document.querySelector('.titlebar img').getAttribute('src'),
        message: document.querySelector('#message').textContent,
        buttons: [...document.querySelectorAll('footer button')].map(button => button.textContent),
        gradient: getComputedStyle(document.body).backgroundImage.includes('linear-gradient'),
        checkbox: Boolean(document.querySelector('#remember').classList.contains('show'))
      })`)
      if (process.env.NEXUS_DIALOG_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_DIALOG_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_DIALOG_SCREENSHOT, 'dialog.png'), (await dialogWindow.webContents.capturePage()).toPNG())
      }
      await dialogWindow.webContents.executeJavaScript(`document.querySelector('#checkbox').click(); document.querySelector('[data-index="1"]').click(); true`)
      const answer = await answerPromise
      log(`DIALOG_SMOKE ${JSON.stringify({ ...snapshot, response: answer.response, checked: answer.checkboxChecked })}`)
      if (snapshot.brand !== 'Nexus North' || snapshot.buttons.length !== 2 || !snapshot.gradient || !snapshot.checkbox || answer.response !== 1 || !answer.checkboxChecked) throw new Error('自定义弹窗样式或交互错误')
      app.quit()
      return
    }
    if (process.argv.includes('--smoke-notifications')) {
      const timeout = setTimeout(() => { closeFixture?.(); log('NOTIFICATION_SMOKE_TIMEOUT'); app.exit(1) }, 15000)
      const verified = new Promise<void>((resolve, reject) => {
        page().on('page-title-updated', (_event, title) => {
          if (title === 'BRIDGE_OK') resolve()
          if (title.startsWith('BRIDGE_FAIL:')) reject(new Error(title))
        })
      })
      await page().loadURL(config.siteUrl)
      await verified
      clearTimeout(timeout); closeFixture?.()
      log('NOTIFICATION_SMOKE_OK preload=true channelFilter=true accountIsolation=true deduplication=true navigation=true')
      app.quit()
      return
    }
    if (process.argv.includes('--smoke-experience')) {
      const timeout = setTimeout(() => { log('EXPERIENCE_SMOKE_TIMEOUT'); app.exit(1) }, 30000)
      const { runExperienceSmoke } = await import('./smoke-experience')
      await runExperienceSmoke(mainWindow, {
        setSite: url => { config.siteUrl = url; config.allowedOrigins = [new URL(url).origin] },
        contents: page(), loadHome, loadSite, hasLoading: () => Boolean(loadingView), saveWindow, preferencesFile
      })
      clearTimeout(timeout)
      app.quit()
      return
    }
    const dingLogin = process.argv.includes('--smoke-dingtalk')
    const online = dingLogin || process.argv.includes('--smoke-site')
    const timeout = setTimeout(() => { log('SMOKE_TIMEOUT'); app.exit(1) }, 45000)
    await page().loadURL(online ? config.siteUrl : 'desktop://home/')
    if (process.argv.includes('--smoke-home')) {
      startBusinessHealth()
      const { smokeHome } = await import('./smoke-home')
      await smokeHome(mainWindow, page(), process.env.NEXUS_HOME_SCREENSHOT_DIR)
      if (process.argv.includes('--smoke-update-center')) {
        await openUpdateCenter()
        await new Promise(resolve => setTimeout(resolve, 300))
        const early = await updateCenterWindow!.webContents.executeJavaScript(`({
          rows: document.querySelectorAll('.source-row').length,
          version: document.querySelector('#current-version').textContent,
          pending: document.querySelectorAll('.latency.pending').length,
          hint: document.querySelector('#hint').textContent
        })`)
        log(`UPDATE_CENTER_EARLY ${JSON.stringify(early)}`)
        if (process.env.NEXUS_UPDATE_SCREENSHOT) {
          const { mkdirSync, writeFileSync } = await import('node:fs')
          mkdirSync(process.env.NEXUS_UPDATE_SCREENSHOT, { recursive: true })
          writeFileSync(path.join(process.env.NEXUS_UPDATE_SCREENSHOT, 'update-center.png'), (await updateCenterWindow!.webContents.capturePage()).toPNG())
        }
        if (early.rows < 4 || !early.version) throw new Error('更新中心未立即显示基础信息')
        await new Promise(resolve => setTimeout(resolve, 9000))
        const snapshot = await updateCenterWindow!.webContents.executeJavaScript(`(async () => {
          const first = { rows: document.querySelectorAll('.source-row').length, page: document.querySelector('#page-label').textContent }
          document.querySelector('#next-page').click()
          await new Promise(resolve => setTimeout(resolve, 120))
          return {
            ...first,
            officialLast: document.querySelector('.source-row:last-child .official')?.textContent === '官方',
            currentVersion: document.querySelector('#current-version').textContent,
            runEnabled: !document.querySelector('#run').disabled,
            latencies: [...document.querySelectorAll('.latency')].map(node => node.textContent),
            notesPresent: Boolean(document.querySelector('#notes-card')),
            notesRadius: getComputedStyle(document.querySelector('#notes-card')).borderRadius
          }
        })()`)
        log(`UPDATE_CENTER_SMOKE ${JSON.stringify(snapshot)}`)
        if (snapshot.rows < 4 || !snapshot.officialLast) throw new Error('更新中心源列表不完整')
        if (!snapshot.notesPresent || snapshot.notesRadius !== '12px') throw new Error('更新中心更新说明区域或样式未加载')
      }
    }
    if (dingLogin) {
      const contents = page()
      const authorizedPage = new Promise<void>(resolve => {
        const loaded = () => {
          if (new URL(contents.getURL()).origin === 'https://login.dingtalk.com') {
            contents.removeListener('did-finish-load', loaded)
            resolve()
          }
        }
        contents.on('did-finish-load', loaded)
      })
      await contents.executeJavaScript(`new Promise((resolve, reject) => {
        const deadline = Date.now() + 10000;
        const attempt = () => {
          const button = document.querySelector('.login-social-list .anticon');
          if (button) { button.click(); resolve(true); return; }
          if (Date.now() > deadline) { reject(new Error('未找到钉钉登录入口')); return; }
          setTimeout(attempt, 100);
        };
        attempt();
      })`)
      await authorizedPage
    }
    const result = await page().executeJavaScript('({ title: document.title, url: location.href, node: typeof require, isolated: typeof process })')
    const validPage = dingLogin ? new URL(result.url).origin === 'https://login.dingtalk.com' : online ? isTrustedUrl(result.url, config) : result.url === 'desktop://home/' && result.title.includes('工作导航')
    if (dingLogin) result.url = new URL(result.url).origin + new URL(result.url).pathname
    const invalidMenu = process.platform !== 'darwin' && (Menu.getApplicationMenu() !== null || mainWindow.isMenuBarVisible())
    if (!validPage || result.node !== 'undefined' || result.isolated !== 'undefined' || invalidMenu) throw new Error(`Smoke failed: ${JSON.stringify(result)}`)
    result.menuBarVisible = process.platform === 'darwin' ? false : mainWindow.isMenuBarVisible()
    if (mainWindow.getTitle() !== BRAND.name || app.getName() !== BRAND.name || nativeImage.createFromPath(path.join(app.getAppPath(), BRAND.icon)).isEmpty()) throw new Error('Branding smoke failed')
    result.appName = app.getName()
    result.windowTitle = mainWindow.getTitle()
    clearTimeout(timeout)
    log(`SMOKE_OK ${JSON.stringify(result)}`)
    app.quit()
    return
  }
  try { makeTray() } catch (error) { log(`托盘初始化失败，关闭窗口将退出应用: ${String(error)}`) }
  if (config.webVersionUrl) {
    await checkWebVersion()
    versionTimer = setInterval(() => void checkWebVersion(), config.webVersionIntervalSeconds * 1000)
    versionTimer.unref()
  }
  setupUpdater()
  loadHome()
}
function startupFailure(error: unknown): void {
  log(String(error))
  if (!smoke) dialog.showErrorBox('客户端启动失败', String(error))
  app.exit(1)
}
function recoverMain(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (splashWindow && !splashWindow.isDestroyed() && !startupFinished) splashWindow.show()
    else showMain()
    return
  }
  if (splashWindow && !splashWindow.isDestroyed()) { splashWindow.show(); return }
  quitting = true
  app.quit()
  setTimeout(() => app.exit(0), 200)
}
function startSingleInstance(attempt = 0): void {
  if (!app.requestSingleInstanceLock()) {
    if (attempt < 8) setTimeout(() => startSingleInstance(attempt + 1), 250)
    else app.quit()
    return
  }
  app.on('second-instance', recoverMain)
  app.on('before-quit', () => {
    quitting = true
    updateCenterWindow?.close()
    updateProgress?.close()
    closeSplash(); dmgAbort?.abort(); dmgNotice?.close(); updateNotice?.close(); resetNotificationContext(null); saveWindow()
    if (saveTimer) clearTimeout(saveTimer); if (startupTimer) clearInterval(startupTimer); if (startupDelay) clearTimeout(startupDelay)
    hideWorkspaceNavigation(); endLoading(); if (pageView && !pageView.webContents.isDestroyed()) pageView.webContents.close(); pageView = undefined; if (versionTimer) clearInterval(versionTimer); stopBusinessHealth(); if (shellTimer) clearInterval(shellTimer)
    tray?.destroy(); tray = undefined
    const watchdog = setTimeout(() => app.exit(0), 1800)
    watchdog.unref()
  })
  app.on('will-quit', () => { closeSplash(); tray?.destroy(); tray = undefined })
  app.on('window-all-closed', () => { if (!tray) app.quit() })
  app.on('activate', recoverMain)
  void app.whenReady().then(start).catch(startupFailure)
}
if (process.platform === 'darwin' && app.isPackaged) {
  // Gate installation before taking the profile lock or creating any business window.
  void app.whenReady().then(async () => {
    registerDesktopProtocol()
    const result = await enforceMacInstallLocation({
      platform: process.platform, packaged: app.isPackaged,
      inApplications: () => app.isInApplicationsFolder(),
      askMove: async () => {
        const answer = await showAppDialog({
          type: 'question', title: `安装 ${BRAND.name}`, message: `请先将 ${BRAND.name} 安装到“应用程序”`,
          detail: '从安装磁盘、下载目录或桌面直接运行不可用。移动完成后将重新打开应用；如出现系统授权，请按 macOS 提示处理。',
          buttons: ['移到应用程序并重新打开', '退出'], defaultId: 0, cancelId: 1
        })
        return answer.response === 0
      },
      move: options => app.moveToApplicationsFolder(options),
      confirmConflict: type => {
        if (type === 'existsAndRunning') {
          dialog.showMessageBoxSync({ type: 'info', title: BRAND.name, message: `旧版 ${BRAND.name} 正在运行`, detail: '请保存工作并退出旧版，再重新打开安装包。', buttons: ['确定'] })
          return false
        }
        return dialog.showMessageBoxSync({
          type: 'question', title: BRAND.name, message: `应用程序目录已有 ${BRAND.name}，是否替换？`,
          detail: '确认后将替换现有应用。登录数据和用户偏好仍保存在独立用户目录中。',
          buttons: ['取消', '替换并继续'], defaultId: 0, cancelId: 0
        }) === 1
      },
      showFailure: async message => { await showAppDialog({ type: 'warning', title: `安装 ${BRAND.name}`, message: '需要先完成安装', detail: message, buttons: ['退出'] }) }
    })
    if (result === 'continue') startSingleInstance()
    else if (result === 'exit') app.quit()
  }).catch(startupFailure)
} else startSingleInstance()







