import { app, BrowserWindow, WebContentsView, screen, Menu, Tray, nativeImage, dialog, shell, session, net, Notification, protocol, ipcMain, clipboard } from 'electron'
import { autoUpdater } from 'electron-updater'
import { confirmUpdateInstall } from './updates/update-install'
import { buildUpdateSources, fastestSource, parseUpdateVersion, type UpdateSourceDefinition, type UpdateSourceProbe } from './updates/update-sources'
import { MirrorProvider } from './updates/mirror-provider'
import { UpdateProgressWindow } from './updates/update-progress'
import { showAppDialog, type AppDialogResult } from './core/app-dialog'
import { readPreferences, writePreferences, restoreBounds, closeAction, type Preferences } from './core/preferences'
import { RotatingLogger } from './core/logger'
import { connectionProblem, statusPage } from './core/connection'
import { BRAND } from './core/branding'
import { enforceMacInstallLocation } from './platform/mac-install-location'
import { canDownloadUpdate, downloadPage, downloadAfterConfirmation } from './updates/update-policy'
import { selectDmg, downloadDmg, verifyDmg, type DmgAsset } from './updates/dmg-update'
import { NotificationGate } from './features/desktop-notifications'
import { isWorkspacePage, parseWebVersion, shouldPromptWebVersion, type WebVersionInfo } from './updates/web-version'
import { WebUpdateNotice } from './updates/web-update-notice'
import { decideUpdateNotice } from './updates/update-notice-policy'
import { buildPageContextMenu, type ContextAction } from './features/context-menu'
import { parseReleaseNotes, type ReleaseNotes } from './updates/release-notes'
import { isPreviewableMediaUrl } from './features/media-preview'
import { buildDingAuthorizeUrl, extractDingAuthCode } from './auth/dingtalk-auth'
import { formatExpiryTime } from './core/profile-format'
import { buildTicketComposeUrl, parseTicketComposeEvent } from './features/ticket-compose'
import { normalizeTicketKeyword, searchTickets } from './features/ticket-search'
import { fetchTicketTimeline } from './features/ticket-timeline'
import { isWorkbenchRoute } from './features/workbench-routes'
import {
  buildSeedScript, CLEAR_WEB_SESSION_SCRIPT, dingLoginRequest, dingSelectAccountRequest, loginRequest,
  logoutRequest, profileRequest, refreshRequest, SessionStore, shouldRefresh, type DesktopProfile, type DesktopSession
} from './auth/desktop-auth'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { loadConfig, isTrustedUrl, isInternalNavigation, isExternalUrl, type DesktopConfig } from './core/config'

// Keep the existing profile directory while changing only the display name.
const profileDirectory = app.getPath('userData')
app.setName(BRAND.name)
app.setPath('userData', profileDirectory)
function bootLog(message: string): void {
  try { appendFileSync(path.join(app.getPath('temp'), 'nn-boot.log'), `${new Date().toISOString()} ${message}\n`) } catch { /* 忽略诊断日志失败 */ }
}
bootLog(`boot packaged=${app.isPackaged} version=${app.getVersion()} argv=${process.argv.slice(1).join(' ')}`)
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
let mediaPreviewWindow: BrowserWindow | undefined
let ticketComposeWindow: BrowserWindow | undefined
let ticketComposeSaveTimer: NodeJS.Timeout | undefined
let ticketComposeView: WebContentsView | undefined
let ticketComposeNav: WebContentsView | undefined
let ticketBubbleWindow: BrowserWindow | undefined
let loginWindow: BrowserWindow | undefined
let loginError = ''
let sessionStore: SessionStore | undefined
let seedingSession = false
let loginWindowForced = false
let loginWindowAuto = false
let profileCache: DesktopProfile | undefined
let pendingLoginResolve: ((ok: boolean) => void) | undefined
let loginGateActive = false
// 钉钉授权期间即使窗口意外关闭也不退出应用，兜底重开登录窗口。
let dingAuthActive = false
let homePresented = false
let selectedUpdateSource: UpdateSourceDefinition | undefined
let updateProgress: UpdateProgressWindow | undefined
let probeCache: { at: number; probes: UpdateSourceProbe[] } | undefined
let updateNotice: Notification | undefined
let webCheckBusy = false
let webCheckStartedAt = 0
// “Web 已发布新版本”弹窗单例：同一时间只允许一个，同版本不重复提示。
const webNotice = new WebUpdateNotice()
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
function setDesktopNotificationsEnabled(enabled: boolean): void {
  preferences.desktopNotificationsEnabled = enabled
  savePreferences()
  if (!enabled) {
    for (const note of businessNotifications) note.close()
    businessNotifications.clear()
  }
}
/** 工单创建成功提示：与“桌面业务通知”开关共用同一判断。 */
function notifyTicketCreated(ticketNo?: string): boolean {
  if (preferences.desktopNotificationsEnabled === false) return false
  if (!Notification.isSupported()) return false
  const continuous = ticketContinuous()
  const note = new Notification({
    title: BRAND.name,
    subtitle: process.platform === 'darwin' ? BRAND.tagline : undefined,
    body: continuous
      ? `工单已创建${ticketNo ? `：${ticketNo}` : ''}，可以继续录入下一条。`
      : `工单已创建${ticketNo ? `：${ticketNo}` : ''}，窗口已收入悬浮球。`,
    icon: windowIcon(),
    ...(process.platform === 'darwin' ? { sound: 'default' } : {})
  })
  businessNotifications.add(note)
  note.on('close', () => businessNotifications.delete(note))
  note.on('failed', (_event, error) => { businessNotifications.delete(note); log(`桌面通知失败: ${error}`) })
  note.show()
  return true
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
      icon: windowIcon(),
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
      else if (url === 'desktop://action/profile') void showProfileDialog()
      else if (url === 'desktop://action/settings') showSettingsMenu()
    })
    void workspaceNavView.webContents.loadURL(`desktop://workspace-nav/${workspace ? 'workspace' : ''}`)
      .then(() => { refreshClientUpdateBadge(); void updateWorkspaceProfile() })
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
function desktopApiConfig(): { baseUrl: string; tenantId: string } {
  return { baseUrl: config.siteUrl, tenantId: config.tenantId }
}
function sessions(): SessionStore {
  if (!sessionStore) sessionStore = new SessionStore()
  return sessionStore
}
function deviceInfo(): { deviceId: string; deviceName: string; platform: string; clientVersion: string } {
  if (!preferences.deviceId) { preferences.deviceId = randomUUID(); savePreferences() }
  return { deviceId: preferences.deviceId, deviceName: hostname().slice(0, 64), platform: process.platform, clientVersion: app.getVersion() }
}
async function ensureSession(): Promise<DesktopSession | null> {
  const session = await sessions().read()
  if (!session) return null
  if (!shouldRefresh(session.expiresTime)) return session
  try {
    const refreshed = await refreshRequest(desktopApiConfig(), session.refreshToken)
    await sessions().write(refreshed)
    return refreshed
  } catch (error) {
    log(`登录状态已过期: ${String(error)}`)
    sessions().clear()
    return null
  }
}
function openLoginWindow(error = '', forced = false, auto = false): void {
  loginError = error
  if (loginWindow && !loginWindow.isDestroyed()) {
    // 已打开的强制登录窗口不能被后续的普通打开请求降级为可关闭。
    if (forced) loginWindowForced = true
    loginWindow.show()
    loginWindow.focus()
    return
  }
  loginWindowForced = forced
  loginWindowAuto = auto
  const win = new BrowserWindow({
    width: 430, height: 570, frame: false, resizable: false, maximizable: false, fullscreenable: false, show: false, closable: !forced,
    backgroundColor: '#0b1a2c', title: `${BRAND.name} · 登录`,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      // desktop:// 只注册在应用会话上，登录窗口必须使用同一个分。
      partition: 'persist:nexus-north',
      preload: path.join(__dirname, '..', 'preload', 'windows', 'login.cjs')
    }
  })
  loginWindow = win
  log(`登录窗口创建 forced=${forced}`)
  win.on('show', () => log('登录窗口已显示'))
  win.on('closed', () => log('登录窗口已关闭'))
  win.setMenu(null)
  win.on('closed', () => { if (loginWindow === win) loginWindow = undefined })
  win.once('ready-to-show', () => win.show())
  const query = new URLSearchParams({ ...(forced ? { forced: '1' } : {}), ...(auto ? { auto: '1' } : {}) }).toString()
  void win.loadURL(`desktop://login/${query ? `?${query}` : ''}`).catch(error => log(`登录窗口加载失败: ${String(error)}`))
}
function closeLoginWindow(): void {
  const win = loginWindow
  loginWindow = undefined
  // 强制登录窗口设置了 closable=false，Windows 上 close() 可能被忽略，直接销毁确保关闭。
  if (win && !win.isDestroyed()) win.destroy()
}
/**
 * 启动登录闸门：认证通过前不创建主窗口。
 * 有本机会话时先显示“自动登录中”，至少 2 秒；失败则切成手动登录。
 */
function runLoginGate(): Promise<boolean> {
  return new Promise(resolve => {
    loginGateActive = true
    pendingLoginResolve = resolve
    const auto = sessions().hasStored()
    openLoginWindow('', true, auto)
    if (auto) void autoLoginThroughGate()
  })
}
async function autoLoginThroughGate(): Promise<void> {
  const started = Date.now()
  const session = await ensureSession()
  const remain = Math.max(0, 2000 - (Date.now() - started))
  if (remain) await new Promise(resolve => setTimeout(resolve, remain))
  if (session) {
    log(`自动登录成功 userId=${session.userId}`)
    pendingLoginResolve?.(true)
    pendingLoginResolve = undefined
    closeLoginWindow()
    return
  }
  loginError = '登录状态已失效，请重新输入账号密码'
  loginWindowAuto = false
  log('自动登录失败，切换为手动登录')
  if (loginWindow && !loginWindow.isDestroyed()) loginWindow.webContents.send('desktop-login:manual', { error: loginError })
}
/** 钉钉扫码授权页；回调地址用已注册的站点地址，客户端在跳转前截获 code。 */
function openDingAuthWindow(): Promise<string | null> {
  return new Promise(resolve => {
    dingAuthActive = true
    const callback = new URL(config.dingTalk.redirectUri)
    const win = new BrowserWindow({
      width: 520, height: 700, parent: loginWindow && !loginWindow.isDestroyed() ? loginWindow : undefined,
      modal: false, show: false, title: `钉钉登录 · ${BRAND.name}`, backgroundColor: '#ffffff', autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        partition: 'persist:nexus-north'
      }
    })
    let settled = false
    const finish = (code: string | null): void => {
      if (settled) return
      settled = true
      dingAuthActive = false
      log(`钉钉授权回调 code=${code ? code.length : 0}`)
      resolve(code)
      // 避免在导航事件中同步关闭窗口，下一轮再销毁。
      setTimeout(() => { if (!win.isDestroyed()) win.destroy() }, 0)
    }
    const intercept = (event: Electron.Event, url: string): void => {
      try {
        const target = new URL(url)
        if (target.origin !== callback.origin || target.pathname !== callback.pathname) return
        event.preventDefault()
        const authCode = extractDingAuthCode(url, config.dingTalk.redirectUri)
        log(`钉钉回调拦截 ${target.origin}${target.pathname} code=${authCode ? 'ok' : 'none'}`)
        finish(authCode)
      } catch { /* 忽略无法解析的跳转 */ }
    }
    win.webContents.on('will-redirect', intercept)
    win.webContents.on('will-navigate', intercept)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.on('closed', () => finish(null))
    win.once('ready-to-show', () => win.show())
    void win.loadURL(buildDingAuthorizeUrl(config.dingTalk)).catch(error => {
      if (settled) return
      const message = String((error as Error)?.message || error)
      // 授权成功跳回回调地址时，导航会被拦截并中止，ERR_ABORTED 属于正常流程，不能当成取消。
      if (message.includes('ERR_ABORTED')) return
      log(`钉钉登录页打开失败: ${message}`)
      finish(null)
    })
  })
}
/** 登录成功后的统一收尾：保存会话并按是否启动登录继续。 */
async function finishLogin(session: DesktopSession, forced: boolean): Promise<void> {
  await sessions().write(session)
  profileCache = undefined
  void refreshDesktopProfile(true)
  if (session.username) { preferences.loginUsername = session.username.slice(0, 30); savePreferences() }
  loginError = ''
  webCheckBusy = false
  webCheckStartedAt = 0
  log(`桌面端登录成功 userId=${session.userId}`)
  if (forced) {
    if (pendingLoginResolve) {
      pendingLoginResolve(true)
      pendingLoginResolve = undefined
      return
    }
    // 退出登录后重新登录：与冷启动保持一致，回到本地“工作导航”首页，不直接进 Web 工作台。
    closeLoginWindow()
    mainWindow?.show()
    loadHome()
    void updateWorkspaceProfile()
    return
  }
  closeLoginWindow()
  await enterWorkspace(session)
}
function setupLoginIpc(): void {
  const fromLogin = (event: Electron.IpcMainInvokeEvent) => Boolean(loginWindow && !loginWindow.isDestroyed() && event.sender === loginWindow.webContents)
  ipcMain.handle('desktop-login:context', event => {
    if (!fromLogin(event)) return null
    return {
      host: new URL(config.siteUrl).host, version: app.getVersion(),
      username: preferences.loginUsername || '', error: loginError,
      forced: loginWindowForced, auto: loginWindowAuto
    }
  })
  ipcMain.handle('desktop-login:submit', async (event, input: unknown) => {
    if (!fromLogin(event) || !input || typeof input !== 'object') return { ok: false, error: '请求无效' }
    const { username, password } = input as { username?: unknown; password?: unknown }
    if (typeof username !== 'string' || typeof password !== 'string') return { ok: false, error: '账号或密码不能为空' }
    try {
      const forced = loginWindowForced
      const session = await loginRequest(desktopApiConfig(), { username: username.trim(), password }, deviceInfo())
      await finishLogin(session, forced)
      return { ok: true }
    } catch (error) {
      const message = String((error as Error)?.message || error).slice(0, 160)
      loginError = message
      log(`桌面端登录失败: ${message}`)
      return { ok: false, error: message }
    }
  })
  ipcMain.handle('desktop-login:ding', async event => {
    if (!fromLogin(event)) return { ok: false, error: '请求无效' }
    const forced = loginWindowForced
    try {
      const code = await openDingAuthWindow()
      if (!code) return { ok: false, error: '已取消钉钉登录' }
      log(`钉钉登录请求开始 code=${code.length}`)
      const result = await Promise.race([
        dingLoginRequest(desktopApiConfig(), code),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('连接服务器超时，请检查网络后重试')), 20000))
      ])
      log(`钉钉登录请求完成 session=${Boolean(result.session)} accounts=${result.accounts?.length ?? 0}`)
      if (result.session) {
        await finishLogin(result.session, forced)
        return { ok: true }
      }
      if (result.ticket && result.accounts && result.accounts.length > 1) {
        return { ok: false, needAccount: true, ticket: result.ticket, accounts: result.accounts }
      }
      return { ok: false, error: result.accounts?.length === 1 ? '钉钉账号未绑定系统用户' : '钉钉未返回可用账号' }
    } catch (error) {
      const message = String((error as Error)?.message || error).slice(0, 160)
      loginError = message
      log(`钉钉登录失败: ${message}`)
      return { ok: false, error: message }
    }
  })
  ipcMain.handle('desktop-login:ding-select', async (event, input: unknown) => {
    if (!fromLogin(event) || !input || typeof input !== 'object') return { ok: false, error: '请求无效' }
    const { ticket, userId } = input as { ticket?: unknown; userId?: unknown }
    if (typeof ticket !== 'string' || !ticket || typeof userId !== 'number' || !Number.isFinite(userId)) {
      return { ok: false, error: '账号选择无效' }
    }
    const forced = loginWindowForced
    try {
      const session = await dingSelectAccountRequest(desktopApiConfig(), ticket, userId)
      await finishLogin(session, forced)
      return { ok: true }
    } catch (error) {
      const message = String((error as Error)?.message || error).slice(0, 160)
      log(`钉钉账号选择失败: ${message}`)
      return { ok: false, error: message }
    }
  })
  ipcMain.on('desktop-login:cancel', event => {
    if (!loginWindow || loginWindow.isDestroyed() || event.sender !== loginWindow.webContents) return
    // 启动登录没有主窗口也没有托盘，取消即退出应用，避免卡在无法操作的界面。
    if (loginWindowForced) { app.quit(); return }
    closeLoginWindow()
  })
}
async function enterWorkspace(session: DesktopSession, route?: string): Promise<void> {
  if (!mainWindow) return
  void refreshDesktopProfile(true)
  void updateWorkspaceProfile()
  stopBusinessHealth()
  failedUrl = ''
  // 业务 Web 固定浅色，避免 Windows 深色主题把表格/弹窗切成暗色。
  forceLightColorScheme(page())
  // 进入工作台会重新加载最新页面，重置基线，避免把刚加载的版本当成“待刷新”再提示一次。
  lastVersion = ''
  // 自动检查关闭时也静默记录一次基线，让工作台里的手动检查第一次就能判断版本变化。
  void syncWebVersionBaseline()
  try {
    // 先在同源登录页写入令牌，再进入工作台：Web 路由守卫会直接认作已登录，不再要求重复输入密码。
    seedingSession = true
    await page().loadURL(new URL('/login', config.siteUrl).href)
    await page().executeJavaScript(buildSeedScript(session, config.tenantId))
  } catch (error) {
    log(`写入登录状态失败: ${String(error)}`)
  } finally {
    seedingSession = false
  }
  // 首页业务模块可带一个白名单内的路由；其他情况仍进入工作台首页。
  const target = route && isWorkbenchRoute(route) ? new URL(route, config.siteUrl).href : config.siteUrl
  void page().loadURL(target).catch(error => log(`站点加载失败: ${error.message}`))
  showMain()
}
/** 标题栏账号入口：显示头像与姓名，未登录时显示“未登录”。 */
function resolveAvatar(value: string | undefined): string {
  if (!value) return 'desktop://assets/app.png'
  try { return /^https?:/i.test(value) ? value : new URL(value, config.siteUrl).href } catch { return 'desktop://assets/app.png' }
}
async function workspaceProfileState(): Promise<{ name: string; avatar: string }> {
  const session = await sessions().read()
  const name = profileCache?.nickname || session?.nickname || session?.username || '未登录'
  const avatar = resolveAvatar(profileCache?.avatar || session?.avatar)
  return { name, avatar }
}
/** 拉取服务端真实用户资料，账号弹窗和标题栏都以它为准。 */
async function refreshDesktopProfile(force = false): Promise<DesktopProfile | undefined> {
  const session = await sessions().read()
  if (!session) { profileCache = undefined; return undefined }
  if (profileCache && !force) return profileCache
  try {
    profileCache = await profileRequest(desktopApiConfig(), session.accessToken)
    void updateWorkspaceProfile()
    return profileCache
  } catch (error) {
    log(`读取账号资料失败: ${String(error)}`)
    return profileCache
  }
}
async function updateWorkspaceProfile(): Promise<void> {
  if (!workspaceNavView) return
  const { name, avatar } = await workspaceProfileState()
  void workspaceNavView.webContents.executeJavaScript(`(() => {
    const image = document.getElementById('profile-avatar'); const label = document.getElementById('profile-name')
    if (image) image.src = ${JSON.stringify(avatar)}
    if (label) label.textContent = ${JSON.stringify(name)}
    return true
  })()`).catch(() => undefined)
}
async function showProfileDialog(): Promise<void> {
  const session = await sessions().read()
  if (!session) {
    // 未登录时点击账号入口直接打开登录窗口，而不是只弹一段说明。
    openLoginWindow()
    return
  }
  // 以服务端真实资料为准；读取失败时退回本机会话里的字段。
  const profile = await refreshDesktopProfile(true)
  const detail = [
    `账号：${profile?.username || session.username || '—'}`,
    profile?.mobile ? `手机号：${profile.mobile}` : '',
    profile?.deptName ? `部门：${profile.deptName}` : '',
    `令牌到期：${formatExpiryTime(session.expiresTime)}`
  ].filter(Boolean).join('\n')
  const result = await showAppDialog({
    type: 'info', title: '账号信息',
    message: profile?.nickname || session.nickname || session.username || '已登录用户',
    detail: `${detail}\n\n退出登录会清除本机保存的登录状态，需要重新输入账号密码。`,
    buttons: ['退出登录', '关闭'], defaultId: 1, cancelId: 1
  }, focused())
  void updateWorkspaceProfile()
  if (result.response === 0) await logoutDesktop()
}
async function logoutDesktop(): Promise<void> {
  webCheckBusy = false
  webCheckStartedAt = 0
  const current = await sessions().read()
  sessions().clear()
  profileCache = undefined
  void updateWorkspaceProfile()
  if (current) {
    try { await logoutRequest(desktopApiConfig(), current.accessToken) } catch (error) { log(`退出登录接口失败: ${String(error)}`) }
  }
  mainWindow?.hide()
  // 只清认证相关的 localStorage 键，页面引导、主题等界面偏好保留。
  try {
    if (pageView) {
      const currentUrl = new URL(page().getURL())
      if (currentUrl.origin !== new URL(config.siteUrl).origin) await page().loadURL(new URL('/login', config.siteUrl).href)
      await page().executeJavaScript(CLEAR_WEB_SESSION_SCRIPT)
    }
  } catch (error) { log(`清理 Web 登录态失败: ${String(error)}`) }
  // Cookie/IndexedDB 等仍整体清理，但不再清空 localStorage。
  try {
    await session.fromPartition('persist:nexus-north').clearStorageData({
      origin: new URL(config.siteUrl).origin,
      storages: ['cookies', 'indexdb', 'cachestorage', 'serviceworkers', 'filesystem', 'shadercache']
    })
  } catch (error) { log(`清理站点存储失败: ${String(error)}`) }
  // 退出后不保留工作台：关闭相关窗口，隐藏主窗口，回到登录界面。
  if (ticketComposeWindow && !ticketComposeWindow.isDestroyed()) ticketComposeWindow.close()
  if (ticketBubbleWindow && !ticketBubbleWindow.isDestroyed()) ticketBubbleWindow.destroy()
  ticketBubbleWindow = undefined
  updateCenterWindow?.close()
  stopBusinessHealth()
  resetNotificationContext(null)
  // 不调用 loadHome：它会在加载完成后 showMain，把刚隐藏的主窗口又显示出来。
  mainWindow?.hide()
  openLoginWindow('', true)
  log('已退出登录')
}
function loadSite(route?: string): void {
  if (!mainWindow) return
  void (async () => {
    const session = await ensureSession()
    if (!session) { openLoginWindow(); return }
    await enterWorkspace(session, route)
  })()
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
/** 附件图片在应用内预览，不再询问是否用系统浏览器打开。 */
function openMediaPreview(url: string): void {
  if (mediaPreviewWindow && !mediaPreviewWindow.isDestroyed()) mediaPreviewWindow.close()
  const win = new BrowserWindow({
    width: 980, height: 760, minWidth: 420, minHeight: 320, title: `${BRAND.name} · 图片预览`,
    backgroundColor: '#0b1a2c', autoHideMenuBar: true, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, partition: 'persist:nexus-north' }
  })
  mediaPreviewWindow = win
  win.setMenu(null)
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { if (mediaPreviewWindow === win) mediaPreviewWindow = undefined })
  attachPageContextMenu(win.webContents)
  void win.loadURL(`desktop://media/?url=${encodeURIComponent(url)}`).catch(error => log(`图片预览打开失败: ${String(error)}`))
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
      // 复制/打开的是顶层页面当前地址（含 SPA 路由），不是被点中的链接或 iframe。
      case 'copy-page-url': {
        const pageUrl = contents.getURL()
        if (isExternalUrl(pageUrl)) clipboard.writeText(pageUrl)
        break
      }
      case 'open-external': {
        const pageUrl = contents.getURL()
        if (isExternalUrl(pageUrl)) void shell.openExternal(pageUrl).catch(error => log(`外部浏览器打开失败: ${String(error)}`))
        break
      }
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
    const allowed = url.startsWith('desktop://home/') || url.startsWith('desktop://media/') || url === 'desktop://offline/' || isInternalNavigation(url, config)
    if (!allowed) return
    const items = buildPageContextMenu({
      isEditable: params.isEditable,
      selectionText: params.selectionText,
      linkURL: params.linkURL,
      mediaType: params.mediaType,
      srcURL: params.srcURL,
      // 仅业务站点页面提供“复制当前网页链接 / 在外部浏览器打开”，授权页与 desktop:// 本地页不显示。
      pageURL: isTrustedUrl(url, config) ? url : ''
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
  if (process.platform === 'win32') win.setAppDetails({ appId: BRAND.appId, appIconPath: windowIcoPath(), relaunchDisplayName: BRAND.name })
  const contents = page(win)
  attachPageContextMenu(contents)
  contents.on('did-finish-load', () => {
    if (isInternalNavigation(contents.getURL(), config)) forceLightColorScheme(contents)
  })
  contents.on('page-title-updated', event => { event.preventDefault(); win.setTitle(BRAND.name) })
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    const isMac = process.platform === 'darwin'
    const modifier = input.control || input.meta
    if (!isMac && win === mainWindow && input.alt && key === 'home') {
      event.preventDefault()
      loadHome()
    } else if ((!isMac && key === 'f5') || (modifier && key === 'r')) {
      event.preventDefault()
      if (win === mainWindow && failedUrl) loadSite()
      else if (input.shift || (!isMac && input.control && key === 'f5')) contents.reloadIgnoringCache()
      else contents.reload()
    } else if (modifier && key === 'q') {
      event.preventDefault()
      app.quit()
    } else if (isMac && input.meta && key === 'w') {
      // macOS 惯例：⌘W 关闭当前窗口，主窗口只隐藏、应用继续驻留。
      event.preventDefault()
      if (win === mainWindow) win.hide()
      else win.close()
    } else if (!isMac && key === 'f11') {
      event.preventDefault()
      win.setFullScreen(!win.isFullScreen())
    }
  })
  const guard = (event: Electron.Event, url: string) => {
    if (win === mainWindow && url.startsWith('desktop://action/')) {
      event.preventDefault()
      const current = contents.getURL()
      const isHome = current === 'desktop://home/' || current.startsWith('desktop://home/#')
      let action = ''
      let route: string | undefined
      try {
        const target = new URL(url)
        action = target.pathname.replace(/^\/+/, '')
        const to = target.searchParams.get('to')
        if (to && isWorkbenchRoute(to)) route = to
      } catch { return }
      if (action === 'workspace' && isHome) loadSite(route)
      else if (action === 'ticket-compose' && isHome) openTicketComposer()
      else if (action === 'web-update' && isHome) void checkWebVersion(true)
      else if (current === 'desktop://offline/') {
        if (url === 'desktop://action/retry') loadSite()
        else if (url === 'desktop://action/home') loadHome()
        else if (url === 'desktop://action/logs') void shell.openPath(app.getPath('logs'))
      }
      return
    }
    if (isPreviewableMediaUrl(url)) { event.preventDefault(); openMediaPreview(url); return }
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
    if (isPreviewableMediaUrl(url)) { openMediaPreview(url); return { action: 'deny' } }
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
        const note = new Notification({ title: BRAND.name, body: `下载完成：${item.getFilename()}`, icon: windowIcon() })
        note.on('click', () => shell.showItemInFolder(item.getSavePath()))
        note.show()
      } else if (state === 'interrupted') {
        void showAppDialog({ type: 'warning', title: '下载中断', message: '下载中断，请回到页面重新下载。' }, mainWindow)
      }
    })
  })
}
/** Web 自动检查默认关闭，只保留手动检查；用户可在设置菜单或托盘菜单里开启。 */
function webAutoCheckEnabled(): boolean {
  return preferences.webAutoCheckEnabled === true
}
// 每次开关都会推进令牌，避免“开启后马上关闭”时残留的异步检查又装回定时器。
let webAutoCheckToken = 0
function stopWebAutoCheck(): void {
  webAutoCheckToken++
  if (versionTimer) { clearInterval(versionTimer); versionTimer = undefined }
}
/** 开启自动检查：先静默建立一次基线，之后按配置间隔检测。 */
async function startWebAutoCheck(): Promise<void> {
  stopWebAutoCheck()
  const token = webAutoCheckToken
  if (!config.webVersionUrl) return
  await checkWebVersion()
  if (token !== webAutoCheckToken) return
  versionTimer = setInterval(() => void checkWebVersion(), config.webVersionIntervalSeconds * 1000)
  versionTimer.unref()
}
function setWebAutoCheck(enabled: boolean): void {
  preferences.webAutoCheckEnabled = enabled
  savePreferences()
  if (enabled) void startWebAutoCheck().catch(error => log(`Web 自动检查启动失败: ${String(error)}`))
  else stopWebAutoCheck()
  log(`Web 自动更新检查已${enabled ? '开启' : '关闭'}`)
  refreshTrayMenu()
}
async function fetchWebVersionInfo(): Promise<WebVersionInfo> {
  const response = await net.fetch(config.webVersionUrl, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const text = await response.text()
  if (text.length > 16384) throw new Error('版本文件过大')
  const info = parseWebVersion(text)
  if (!info) throw new Error('版本文件格式不正确')
  return info
}
/**
 * 静默记录当前版本基线：自动检查关闭时也要有基线，
 * 否则工作台里第一次手动“检查 Web 更新”只能建立基线、判断不出新版本。
 */
async function syncWebVersionBaseline(): Promise<void> {
  if (!config.webVersionUrl) return
  try {
    lastVersion = (await fetchWebVersionInfo()).version
    log(`Web 版本基线：${lastVersion}`)
  } catch (error) {
    log(`Web 版本基线读取失败: ${String(error)}`)
  }
}
async function checkWebVersion(manual = false): Promise<void> {
  // 自动检查默认关闭：关闭后残留的定时器也不能再弹窗，手动检查不受影响。
  if (!manual && !webAutoCheckEnabled()) return
  if (!config.webVersionUrl) {
    if (manual) await showAppDialog({
      title: 'Web 版本检测',
      message: '尚未配置 Web 版本文件。',
      detail: `部署同源静态文件 /desktop-version.json 后，在以下用户配置中设置 webVersionUrl：\n${path.join(app.getPath('userData'), 'desktop.json')}\n\n未配置时仍可通过 Ctrl+R 刷新，现有 Web 不受影响。`
    }, mainWindow)
    return
  }
  // 弹窗被窗口隐藏打断时 finally 可能不执行，加超时自愈，避免后续点击一直没反应。
  if (webCheckBusy && Date.now() - webCheckStartedAt < 60000) return
  webCheckBusy = true
  webCheckStartedAt = Date.now()
  try {
    const info = await fetchWebVersionInfo()
    const changed = Boolean(lastVersion && lastVersion !== info.version)
    const inWorkspace = isWorkspaceActive()
    let pathname = '/'
    try { pathname = new URL(page().getURL()).pathname } catch { /* 保留默认值 */ }
    const affected = shouldPromptWebVersion(inWorkspace, changed, { scope: info.scope, routes: info.routes, pathname })
    if (!affected) {
      // 不在工作台，或本次是局部更新且与当前页面无关：只更新基线，不弹窗。
      lastVersion = info.version
      if (changed) log(`Web 已更新到 ${info.version}（${info.scope}${info.routes.length ? ' ' + info.routes.join(',') : ''}），当前页面 ${pathname} 未受影响，仅更新基线`)
      if (manual) {
        const detail = !inWorkspace
          ? (changed
            ? '检测到版本已更新，但当前在首页或启动页，没有需要刷新的工作台页面；进入工作台时会直接加载最新版本。'
            : '当前在首页或启动页，没有需要刷新的工作台页面；进入工作台时会加载最新版本。')
          : (info.routes.length
            ? `本次更新范围为 ${info.routes.join('、')}，与当前页面无关；已更新检测基线，下次打开相关页面会直接加载新版本。`
            : '未检测到 Web 版本变化。')
        await showAppDialog({ title: 'Web 版本检测', message: `Web 版本：${info.version}`, detail }, mainWindow)
      }
      return
    }
    // 弹窗单例：检测间隔只有 60 秒，弹窗还开着时又检测到新版本只合并记录，
    // 不排队再弹一次，避免攒出多个一模一样的弹窗、要点 n 次。
    const decision = webNotice.decide(info.version, manual)
    if (decision === 'merge') {
      webNotice.merge(info.version)
      log(`Web 新版本 ${info.version} 在提示期间发布，合并到当前弹窗`)
      return
    }
    if (decision === 'skip') {
      if (changed) log(`Web ${info.version} 已提示过，本次不再重复弹窗`)
      return
    }
    webNotice.begin(info.version)
    let result: AppDialogResult
    try {
      result = await showAppDialog({
        type: 'info', title: 'Web 已发布新版本', message: 'Web 已发布新版本', detail: `版本：${info.version}\n请先保存编辑内容、完成上传和生成任务，再刷新。`,
        buttons: ['稍后', '刷新页面'], defaultId: 0, cancelId: 0
      }, mainWindow)
    } catch (error) {
      webNotice.reset()
      throw error
    }
    // 弹窗关闭即解除单例；期间合并进来的新版本在下一轮检测里单独提示一次。
    const settled = webNotice.settle(info.version)
    const latest = settled.version
    if (settled.merged) log(`Web 在提示期间又更新到 ${settled.version}，刷新会直接使用最新版本`)
    if (result.response === 1) {
      const contents = pageView?.webContents
      if (!contents || contents.isDestroyed()) {
        webNotice.reset()
        await showAppDialog({ type: 'warning', title: 'Web 刷新失败', message: '没有可刷新的工作台页面', detail: '检测基线未更新，下次检查会再次提示。' }, mainWindow)
        return
      }
      try {
        // 记录刷新前的地址：Web 刷新后若被路由/会话碰回首页，尽量恢复到原页面。
        const refreshTarget = contents.getURL()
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
        try {
          const target = new URL(refreshTarget)
          const landed = new URL(contents.getURL())
          const isLogin = landed.pathname.replace(/\/+$/, '').endsWith('/login')
          const isHome = landed.pathname === '/' || landed.pathname === '/index'
          if (!isLogin && isHome && target.origin === landed.origin && target.pathname !== landed.pathname) {
            log(`Web 刷新后落到 ${landed.pathname}，恢复原页面 ${target.pathname}`)
            await contents.loadURL(refreshTarget)
          }
        } catch (error) {
          log(`恢复刷新前页面失败: ${String(error)}`)
        }
        // 页面已重新加载，基线对齐到弹窗期间看到的最新版本，避免刚刷新又提示一次。
        lastVersion = latest
        log(`Web 页面已刷新到 ${latest}`)
      } catch (error) {
        webNotice.reset()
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
  } finally { webCheckBusy = false; webCheckStartedAt = 0 }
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
      dmgNotice = new Notification({ title: BRAND.name, body: `版本 ${asset.version} 的 DMG 已下载，点击确认打开安装包。`, icon: windowIcon() })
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
const releaseNotesCache = new Map<string, ReleaseNotes | null>()
/**
 * 更新说明与安装包走同一批镜像：优先探测成功的低延迟源，失败再退到官方直连；
 * 镜像站能访问时不会只依赖 GitHub。
 */
async function probeReleaseNotes(probes: UpdateSourceProbe[], preferredFeed?: string): Promise<ReleaseNotes | null> {
  const feeds: string[] = []
  const push = (feed: string | undefined): void => {
    if (!feed) return
    if (!feed.startsWith('https://')) return
    if (!feeds.includes(feed)) feeds.push(feed)
  }
  push(preferredFeed)
  for (const probe of probes.filter(item => item.ok).sort((left, right) => (left.latencyMs || 0) - (right.latencyMs || 0))) push(probe.feed)
  // 探测失败可能只是 latest.yml 瞬时超时，说明文件仍值得再试一次官方源。
  push(probes.find(probe => probe.official)?.feed)
  for (const probe of probes) push(probe.feed)
  for (const feed of feeds.slice(0, 5)) {
    if (releaseNotesCache.has(feed)) {
      const cached = releaseNotesCache.get(feed)
      if (cached) return cached
      continue
    }
    const notes = await fetchReleaseNotes(feed)
    releaseNotesCache.set(feed, notes)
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
  // Windows 习惯单击唤起工作台；macOS 单击保留状态栏菜单。
  tray.on('click', () => { if (process.platform !== 'darwin') showMain() })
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
  if (command === 'logout') { void logoutDesktop(); return }
  if (command === 'notify-toggle') {
    setDesktopNotificationsEnabled(preferences.desktopNotificationsEnabled === false)
    refreshTrayMenu(); return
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
  // 没有配置 Web 版本文件时不显示自动检查开关。
  if (config.webVersionUrl) params.set('webauto', webAutoCheckEnabled() ? '1' : '0')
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
    if (command === 'web-auto-toggle') {
      setWebAutoCheck(!webAutoCheckEnabled())
      void menu.webContents.executeJavaScript(`document.querySelector('#web-auto').classList.toggle('checked', ${webAutoCheckEnabled()})`)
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
/** 客服工单「连续录入」悬浮窗：置顶小窗，提交后停留在第一步继续录入。 */
function saveTicketComposeBounds(): void {
  if (!ticketComposeWindow || ticketComposeWindow.isDestroyed() || ticketComposeWindow.isMinimized()) return
  preferences.ticketComposeWindow = { bounds: ticketComposeWindow.getNormalBounds(), maximized: false }
  savePreferences()
}
function ticketComposeBounds(): { x: number; y: number; width: number; height: number } {
  const primary = screen.getPrimaryDisplay().workArea
  const saved = preferences.ticketComposeWindow?.bounds
  const area = saved ? screen.getDisplayMatching(saved).workArea : primary
  // 默认尺寸与 Web 端新建工单弹窗（1480 × 约 960）保持一致，窗口内放大后再由用户自行调整。
  const fallback = { width: Math.min(1480, area.width - 60), height: Math.min(960, area.height - 60) }
  const bounds = restoreBounds(saved, [area], area)
  if (!saved) {
    return {
      ...fallback,
      x: area.x + Math.round((area.width - fallback.width) / 2),
      y: area.y + Math.round((area.height - fallback.height) / 2)
    }
  }
  return { ...bounds, width: Math.min(bounds.width, area.width), height: Math.min(bounds.height, area.height) }
}
function installApplicationMenu(): void {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu', label: BRAND.name },
      { role: 'editMenu' },
      { role: 'windowMenu' }
    ]))
    return
  }
  Menu.setApplicationMenu(null)
}
/** macOS 的置顶窗口需要显式跨工作区，否则会被其他应用的全屏空间遮住。 */
function applyAlwaysOnTop(win: BrowserWindow, pinned: boolean): void {
  win.setAlwaysOnTop(pinned, 'floating')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(pinned, { visibleOnFullScreen: pinned })
}
function ticketContinuous(): boolean {
  return preferences.ticketComposeContinuous !== false
}
let windowIconPath = ''
/** 窗口图标必须是磁盘上的真实文件：asar 内路径在 Windows 任务栏会回退成 Electron 图标。 */
function windowIcoPath(): string {
  const packaged = path.join(process.resourcesPath, 'app.ico')
  return app.isPackaged && existsSync(packaged) ? packaged : path.join(app.getAppPath(), BRAND.windowsIcon)
}
function windowIcon(): string {
  return windowIconPath || path.join(app.getAppPath(), BRAND.icon)
}
function ticketPinned(): boolean {
  return preferences.ticketComposePinned !== false
}
function ticketTitleHeight(): number {
  return process.platform === 'darwin' ? 38 : 32
}
function layoutTicketComposer(): void {
  if (!ticketComposeWindow || ticketComposeWindow.isDestroyed()) return
  const [width, height] = ticketComposeWindow.getContentSize()
  const top = ticketTitleHeight()
  if (ticketComposeNav) ticketComposeNav.setBounds({ x: 0, y: 0, width, height: top })
  if (ticketComposeView) ticketComposeView.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) })
}
function toggleTicketPin(): boolean {
  const pinned = !ticketPinned()
  preferences.ticketComposePinned = pinned
  savePreferences()
  if (ticketComposeWindow && !ticketComposeWindow.isDestroyed()) applyAlwaysOnTop(ticketComposeWindow, pinned)
  if (ticketComposeNav && !ticketComposeNav.webContents.isDestroyed()) {
    ticketComposeNav.webContents.send('ticket-nav:pin-state', pinned)
  }
  log(`工单悬浮窗置顶：${pinned ? '开' : '关'}`)
  return pinned
}
/** 工单窗最小化后贴边显示的悬浮球，点一下恢复窗口。 */
function showTicketBubble(): void {
  if (!ticketComposeWindow || ticketComposeWindow.isDestroyed()) return
  if (ticketBubbleWindow && !ticketBubbleWindow.isDestroyed()) { ticketBubbleWindow.showInactive(); return }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const size = 64
  const saved = preferences.ticketBubblePosition
  const bubble = new BrowserWindow({
    width: size, height: size,
    x: saved?.x ?? area.x + area.width - size - 18,
    y: saved?.y ?? area.y + Math.round(area.height / 2 - size / 2),
    frame: false, transparent: true, resizable: false, movable: true, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, show: false, focusable: true,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      partition: 'persist:nexus-north',
      preload: path.join(__dirname, '..', 'preload', 'windows', 'bubble.cjs')
    }
  })
  ticketBubbleWindow = bubble
  bubble.setMenu(null)
  bubble.setAlwaysOnTop(true, 'floating')
  if (process.platform === 'darwin') bubble.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  bubble.on('closed', () => { if (ticketBubbleWindow === bubble) ticketBubbleWindow = undefined })
  bubble.once('ready-to-show', () => {
    if (saved) {
      const pos = clampBubblePosition(saved.x, saved.y)
      bubble.setPosition(pos.x, pos.y)
    }
    bubble.showInactive()
  })
  void bubble.loadURL('desktop://bubble/').catch(error => log(`工单悬浮球加载失败: ${String(error)}`))
}
function restoreTicketComposer(): void {
  if (ticketBubbleWindow && !ticketBubbleWindow.isDestroyed()) ticketBubbleWindow.destroy()
  ticketBubbleWindow = undefined
  const win = ticketComposeWindow
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  applyAlwaysOnTop(win, ticketPinned())
}
function clampBubblePosition(x: number, y: number): { x: number; y: number } {
  const bubble = ticketBubbleWindow
  if (!bubble || bubble.isDestroyed()) return { x, y }
  const [width, height] = bubble.getSize()
  const area = screen.getDisplayNearestPoint({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) }).workArea
  return {
    x: Math.min(Math.max(Math.round(x), area.x), area.x + area.width - width),
    y: Math.min(Math.max(Math.round(y), area.y), area.y + area.height - height)
  }
}
function moveTicketBubble(x: number, y: number): void {
  const bubble = ticketBubbleWindow
  if (!bubble || bubble.isDestroyed()) return
  const position = clampBubblePosition(x, y)
  bubble.setPosition(position.x, position.y)
}
/** 拖动结束后吸附到最近的屏幕边缘，并记住位置。 */
function snapTicketBubble(): { x: number; y: number } {
  const bubble = ticketBubbleWindow
  if (!bubble || bubble.isDestroyed()) return { x: 0, y: 0 }
  const [width, height] = bubble.getSize()
  const bounds = bubble.getBounds()
  const area = screen.getDisplayNearestPoint({ x: bounds.x + width / 2, y: bounds.y + height / 2 }).workArea
  const margin = 12
  const edges = [
    { edge: 'left', distance: Math.abs(bounds.x - (area.x + margin)), x: area.x + margin, y: bounds.y },
    { edge: 'right', distance: Math.abs(bounds.x - (area.x + area.width - width - margin)), x: area.x + area.width - width - margin, y: bounds.y },
    { edge: 'top', distance: Math.abs(bounds.y - (area.y + margin)), x: bounds.x, y: area.y + margin },
    { edge: 'bottom', distance: Math.abs(bounds.y - (area.y + area.height - height - margin)), x: bounds.x, y: area.y + area.height - height - margin }
  ].sort((left, right) => left.distance - right.distance)
  const target = clampBubblePosition(edges[0].x, edges[0].y)
  bubble.setPosition(target.x, target.y)
  preferences.ticketBubblePosition = target
  savePreferences()
  log(`悬浮球贴边 ${edges[0].edge} (${target.x},${target.y})`)
  return target
}
async function openTicketComposer(): Promise<void> {
  // 未登录不允许直接打开工单窗，避免退出登录后仍能操作业务。
  const session = await sessions().read()
  if (!session) {
    openLoginWindow('登录后才能新建客服工单', true)
    return
  }
  if (ticketComposeWindow && !ticketComposeWindow.isDestroyed()) {
    ticketComposeWindow.show()
    ticketComposeWindow.moveTop()
    ticketComposeWindow.focus()
    // 复用时同步标题栏与页面状态，避免界面勾选与页面判断不一致。
    if (ticketComposeView && !ticketComposeView.webContents.isDestroyed()) {
      ticketComposeView.webContents.send('nexus:continuous', ticketContinuous())
    }
    return
  }
  const win = new BrowserWindow({
    ...ticketComposeBounds(), minWidth: 480, minHeight: 560,
    title: '新建客服工单', backgroundColor: '#f5f7fb', alwaysOnTop: ticketPinned(), show: false,
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#f5f7fb', symbolColor: '#334155', height: 32 } }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 12, y: 10 } }
        : { frame: false })
  })
  ticketComposeWindow = win
  win.setMenu(null)
  applyAlwaysOnTop(win, ticketPinned())

  const page = new WebContentsView({ webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    partition: 'persist:nexus-north',
    preload: path.join(__dirname, '..', 'preload', 'pages', 'ticket-compose.cjs'),
    additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`, `--nexus-continuous=${ticketContinuous() ? '1' : '0'}`]
  } })
  ticketComposeView = page
  page.setBackgroundColor('#f5f7fb')
  win.contentView.addChildView(page)
  attachPageContextMenu(page.webContents)
  // 防止把文件拖进窗口时页面被导航到 file:// 等地址。
  page.webContents.on('will-navigate', (event, url) => {
    try { if (new URL(url).origin !== new URL(config.siteUrl).origin) event.preventDefault() } catch { event.preventDefault() }
  })
  page.webContents.setWindowOpenHandler(({ url }) => {
    if (isPreviewableMediaUrl(url)) { openMediaPreview(url); return { action: 'deny' } }
    void external(url).catch(error => log(error.message))
    return { action: 'deny' }
  })

  const nav = new WebContentsView({ webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    partition: 'persist:nexus-north',
    preload: path.join(__dirname, '..', 'preload', 'windows', 'ticket-nav.cjs')
  } })
  ticketComposeNav = nav
  nav.setBackgroundColor('#f5f7fb')
  win.contentView.addChildView(nav)
  const mode = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : ''
  void nav.webContents.loadURL(`desktop://ticket-nav/?pinned=${ticketPinned() ? '1' : '0'}&continuous=${ticketContinuous() ? '1' : '0'}&mode=${mode}`)
    .catch(error => log(`工单标题栏加载失败: ${String(error)}`))
  layoutTicketComposer()

  const scheduleSave = () => {
    if (ticketComposeSaveTimer) clearTimeout(ticketComposeSaveTimer)
    ticketComposeSaveTimer = setTimeout(saveTicketComposeBounds, 300)
  }
  win.on('resize', () => { layoutTicketComposer(); scheduleSave() })
  win.on('move', scheduleSave)
  // 最小化不落到任务栏：隐藏窗口并显示贴边悬浮球。
  win.on('minimize', () => { win.hide(); showTicketBubble() })
  win.on('close', saveTicketComposeBounds)
  win.on('closed', () => {
    if (ticketComposeWindow === win) ticketComposeWindow = undefined
    if (ticketComposeView && !ticketComposeView.webContents.isDestroyed()) ticketComposeView.webContents.close()
    ticketComposeView = undefined
    if (ticketComposeNav && !ticketComposeNav.webContents.isDestroyed()) ticketComposeNav.webContents.close()
    ticketComposeNav = undefined
    if (ticketBubbleWindow && !ticketBubbleWindow.isDestroyed()) ticketBubbleWindow.destroy()
    ticketBubbleWindow = undefined
    if (ticketComposeSaveTimer) clearTimeout(ticketComposeSaveTimer)
    ticketComposeSaveTimer = undefined
  })
  // 创建后立即显示：页面首次加载可能较慢，等 ready-to-show 会让用户以为没反应。
  win.show()
  win.moveTop()
  win.focus()
  win.once('ready-to-show', () => {
    applyAlwaysOnTop(win, ticketPinned())
    layoutTicketComposer()
  })
  // 登录跳转可能丢掉查询串；回到工单页后补回嵌入参数，最多重试两次避免异常循环。
  let composeRedirects = 0
  page.webContents.on('did-navigate', (_event, url) => {
    try {
      const target = new URL(url)
      if (target.pathname.replace(/\/+$/, '').endsWith(config.ticketComposePath.replace(/\/+$/, ''))
        && target.searchParams.get('embed') !== 'create-ticket' && composeRedirects < 2) {
        composeRedirects++
        void page.webContents.loadURL(buildTicketComposeUrl(config.siteUrl, config.ticketComposePath))
          .catch(error => log(`工单悬浮窗恢复嵌入模式失败: ${String(error)}`))
      }
    } catch { /* 忽略无法解析的地址 */ }
  })
  void (async () => {
    try {
      // 先在同源页面写入令牌：从首页直接开工单窗时，工作台可能还没写过登录态。
      await page.webContents.loadURL(new URL('/login', config.siteUrl).href)
      await page.webContents.executeJavaScript(buildSeedScript(session, config.tenantId))
    } catch (error) {
      log(`工单悬浮窗写入登录状态失败: ${String(error)}`)
    }
    try {
      await page.webContents.loadURL(buildTicketComposeUrl(config.siteUrl, config.ticketComposePath))
    } catch (error) {
      log(`工单悬浮窗加载失败: ${String(error)}`)
    }
  })()
}

function setupTicketComposeIpc(): void {
  ipcMain.handle('ticket-nav:pin-toggle', event => {
    if (!ticketComposeNav || ticketComposeNav.webContents.isDestroyed() || event.sender !== ticketComposeNav.webContents) return ticketPinned()
    return toggleTicketPin()
  })
  ipcMain.handle('compose-bubble:position', event => {
    if (!ticketBubbleWindow || ticketBubbleWindow.isDestroyed() || event.sender !== ticketBubbleWindow.webContents) return null
    return ticketBubbleWindow.getBounds()
  })
  ipcMain.on('compose-bubble:move', (event, input: unknown) => {
    if (!ticketBubbleWindow || ticketBubbleWindow.isDestroyed() || event.sender !== ticketBubbleWindow.webContents) return
    const value = input as { x?: unknown; y?: unknown }
    if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return
    moveTicketBubble(Number(value.x), Number(value.y))
  })
  ipcMain.handle('compose-bubble:settle', event => {
    if (!ticketBubbleWindow || ticketBubbleWindow.isDestroyed() || event.sender !== ticketBubbleWindow.webContents) return null
    return snapTicketBubble()
  })
  ipcMain.handle('ticket-nav:continuous', (event, value: unknown) => {
    if (!ticketComposeNav || ticketComposeNav.webContents.isDestroyed() || event.sender !== ticketComposeNav.webContents) return ticketContinuous()
    preferences.ticketComposeContinuous = value !== false
    savePreferences()
    if (ticketComposeView && !ticketComposeView.webContents.isDestroyed()) ticketComposeView.webContents.send('nexus:continuous', value !== false)
    log(`工单窗口持续新建：${ticketContinuous() ? '开' : '关'}`)
    return ticketContinuous()
  })
  ipcMain.on('compose-bubble:restore', event => {
    if (ticketBubbleWindow && !ticketBubbleWindow.isDestroyed() && event.sender === ticketBubbleWindow.webContents) restoreTicketComposer()
  })
  ipcMain.on('ticket-nav:close', event => {
    if (ticketComposeNav && !ticketComposeNav.webContents.isDestroyed() && event.sender === ticketComposeNav.webContents) ticketComposeWindow?.close()
  })
  const fromCompose = (event: Electron.IpcMainEvent) => Boolean(ticketComposeView && !ticketComposeView.webContents.isDestroyed() && event.sender === ticketComposeView.webContents)
  ipcMain.on('ticket-compose:event', (event, payload: unknown) => {
    if (!fromCompose(event)) return
    const parsed = parseTicketComposeEvent(payload)
    if (!parsed) return
    if (parsed.event === 'created') {
      log(`工单悬浮窗已创建工单${parsed.ticketNo ? ` ${parsed.ticketNo}` : ''}`)
      if (!ticketContinuous()) ticketComposeWindow?.minimize()
      notifyTicketCreated(parsed.ticketNo)
      return
    }
    if (parsed.event === 'closed') ticketComposeWindow?.close()
  })
  ipcMain.on('ticket-compose:close', event => { if (fromCompose(event)) ticketComposeWindow?.close() })
  ipcMain.on('ticket-compose:minimize', event => { if (fromCompose(event)) ticketComposeWindow?.minimize() })
}
/**
 * 首页“工单检索”只接受本地首页主框架的请求，并用当前桌面会话直接查工单分页接口。
 * 订单号/运单号是业务数据，日志里只记录长度。
 */
function setupTicketSearchIpc(): void {
  ipcMain.handle('ticket-search:query', async (event, raw: unknown) => {
    if (!pageView || pageView.webContents.isDestroyed() || event.sender !== pageView.webContents) {
      return { ok: false, code: 'INVALID', message: '当前页面不支持工单检索' }
    }
    try {
      const frame = event.senderFrame
      if (!frame || frame !== pageView.webContents.mainFrame) return { ok: false, code: 'INVALID', message: '当前页面不支持工单检索' }
      const url = new URL(frame.url)
      if (url.protocol !== 'desktop:' || url.hostname !== 'home') return { ok: false, code: 'INVALID', message: '当前页面不支持工单检索' }
    } catch {
      return { ok: false, code: 'INVALID', message: '当前页面不支持工单检索' }
    }
    const keyword = normalizeTicketKeyword(raw)
    if (!keyword) return { ok: false, code: 'INVALID', message: '请输入订单号或运单号' }
    const session = await ensureSession()
    if (!session) return { ok: false, code: 'UNAUTHENTICATED', message: '登录状态已失效，请重新登录后再检索' }
    log(`工单检索 keywordLength=${keyword.length}`)
    return searchTickets({
      apiBaseUrl: new URL(config.webApiPath, config.siteUrl).href,
      keyword,
      accessToken: session.accessToken,
      tenantId: config.tenantId,
      fetchImpl: (url, init) => net.fetch(url, init)
    })
  })
}
/** 首页工单检索的“处理时间线”：点击时才按工单 ID 拉取，不在分页接口里预取。 */
function setupTicketTimelineIpc(): void {
  ipcMain.handle('ticket-timeline:query', async (event, raw: unknown) => {
    if (!pageView || pageView.webContents.isDestroyed() || event.sender !== pageView.webContents) {
      return { ok: false, code: 'INVALID', message: '当前页面不支持处理时间线' }
    }
    try {
      const frame = event.senderFrame
      if (!frame || frame !== pageView.webContents.mainFrame) return { ok: false, code: 'INVALID', message: '当前页面不支持处理时间线' }
      const url = new URL(frame.url)
      if (url.protocol !== 'desktop:' || url.hostname !== 'home') return { ok: false, code: 'INVALID', message: '当前页面不支持处理时间线' }
    } catch {
      return { ok: false, code: 'INVALID', message: '当前页面不支持处理时间线' }
    }
    const ticketId = Number(raw)
    if (!Number.isInteger(ticketId) || ticketId <= 0) return { ok: false, code: 'INVALID', message: '工单编号无效' }
    const session = await ensureSession()
    if (!session) return { ok: false, code: 'UNAUTHENTICATED', message: '登录状态已失效，请重新登录后再查看' }
    log(`工单时间线 ticketId=${ticketId}`)
    return fetchTicketTimeline({
      apiBaseUrl: new URL(config.webApiPath, config.siteUrl).href,
      ticketId,
      accessToken: session.accessToken,
      tenantId: config.tenantId,
      fetchImpl: (url, init) => net.fetch(url, init)
    })
  })
}
async function openUpdateCenter(): Promise<void> {
  if (!mainWindow) return
  if (!updateCenterWindow || updateCenterWindow.isDestroyed()) {
    updateCenterWindow = new BrowserWindow({
      width: 760, height: 700, parent: mainWindow, modal: false, frame: false, resizable: true, minWidth: 640, minHeight: 520,
      minimizable: false, maximizable: false, fullscreenable: false, show: false, backgroundColor: '#0a1828',
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        partition: 'persist:nexus-north', preload: path.join(__dirname, '..', 'preload', 'windows', 'update-center.cjs')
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
      // 优先使用推荐源（通常是当前最快镜像）的说明，避免只读 GitHub。
      const notes = await probeReleaseNotes(probes, fastestSource(probes)?.feed)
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
    { label: '退出登录', click: () => afterMenuClose(() => { void logoutDesktop() }) },
    { type: 'separator' },
    { label: '桌面业务通知', type: 'checkbox', checked: preferences.desktopNotificationsEnabled !== false, click: item => {
      setDesktopNotificationsEnabled(item.checked); refreshTrayMenu()
    } },
    { label: '发送测试通知', click: () => afterMenuClose(sendTestNotification) },
    ...(process.platform === 'darwin' ? [{ label: '打开系统通知设置', click: () => { void shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension') } }] : []),
    { label: 'Web 自动检查更新', type: 'checkbox', checked: webAutoCheckEnabled(), click: item => setWebAutoCheck(item.checked) },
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
    if (local.hostname === 'assets' && local.pathname === '/app.png') return net.fetch(pathToFileURL(windowIcon()).href)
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
    if (local.hostname === 'media' && local.pathname === '/') {
      return new Response(readFileSync(path.join(rendererRoot, 'media', 'preview.html')), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'ticket-nav' && local.pathname === '/') {
      const mode = local.searchParams.get('mode') === 'win' ? 'win' : local.searchParams.get('mode') === 'mac' ? 'mac' : ''
      const html = readFileSync(path.join(rendererRoot, 'ticket-nav', 'index.html'), 'utf8')
        .replace('<body>', `<body class="${mode}">`)
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'bubble' && local.pathname === '/') {
      return new Response(readFileSync(path.join(rendererRoot, 'bubble', 'index.html')), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'login') {
      const files: Record<string, string> = { '/': 'index.html', '/login.css': 'login.css', '/login.js': 'login.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(rendererRoot, 'login', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname !== 'offline' && local.hostname !== 'loading') return new Response('', { status: 404 })
    return new Response(statusPage(local.hostname === 'loading', problem, config.siteUrl, BRAND.name), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  })
}
function createMainWindow(): void {
  log('创建主窗口')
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
  ...(process.platform === 'win32'
    ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#22333f', symbolColor: '#edf6ff', height: 32 } }
    : process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : {}),
  webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
    partition: 'persist:nexus-north', backgroundThrottling: false,
    preload: path.join(__dirname, '..', 'preload', 'pages', 'app.cjs'), additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`, `--nexus-continuous=${ticketContinuous() ? '1' : '0'}`]
  }
})
pageView = new WebContentsView({ webPreferences: {
  nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
  partition: 'persist:nexus-north', backgroundThrottling: false,
  preload: path.join(__dirname, '..', 'preload', 'pages', 'app.cjs'), additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`, `--nexus-continuous=${ticketContinuous() ? '1' : '0'}`]
} })
mainWindow.contentView.addChildView(pageView)
pageView.setBackgroundColor('#26364b')
// Web 自己退出登录（跳回 /login）时同步清除本机会话，避免再次进入工作台还带着旧令牌。
pageView.webContents.on('did-navigate', (_event, url) => {
  if (seedingSession) return
  void (async () => {
    try {
      const pathname = new URL(url).pathname.replace(/\/+$/, '')
      if (!pathname.endsWith('/login')) return
      const existing = await sessions().read()
      if (!existing) return
      sessions().clear()
      void updateWorkspaceProfile()
      log('检测到 Web 已退出登录，已清除本机会话')
    } catch { /* 非 HTTP 地址忽略 */ }
  })()
})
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
  if (quitting) return
  event.preventDefault()
  // macOS 惯例：关闭窗口只隐藏，应用继续驻留 Dock，退出走 ⌘Q 或菜单。
  if (process.platform === 'darwin') { mainWindow?.hide(); return }
  void requestClose().catch(error => log(`关闭窗口失败: ${String(error)}`))
})
mainWindow.on('closed', () => {
  mainWindow = undefined
  if (!quitting && process.platform !== 'darwin') app.quit()
})
}

async function start(): Promise<void> {
  bootLog('start() entered')
  installApplicationMenu()
  if (process.platform === 'win32') app.setAppUserModelId(BRAND.appId)
  const packagedIcon = path.join(process.resourcesPath, 'app.png')
  windowIconPath = app.isPackaged && existsSync(packagedIcon) ? packagedIcon : path.join(app.getAppPath(), BRAND.icon)
  logger = new RotatingLogger(app.getPath('logs'))
  preferencesFile = path.join(app.getPath('userData'), 'preferences.json')
  preferences = readPreferences(preferencesFile)
  log(`应用启动 ${app.getVersion()}`)
  const defaultPath = app.isPackaged ? path.join(process.resourcesPath, 'desktop.json') : path.join(app.getAppPath(), 'config', 'desktop.json')
  const overridePath = process.env.NEXUS_DESKTOP_CONFIG || path.join(app.getPath('userData'), 'desktop.json')
  config = loadConfig(defaultPath, overridePath, app.isPackaged ? undefined : process.env.NEXUS_DESKTOP_URL, !app.isPackaged)
  let closeFixture: (() => void) | undefined
  if (smoke && process.argv.includes('--smoke-notifications')) {
    const fixture = await (await import('./smoke/smoke-notifications')).notificationFixture()
    config.siteUrl = fixture.url; config.allowedOrigins = [new URL(fixture.url).origin]; closeFixture = fixture.close
  }
  registerDesktopProtocol()
  setupSession()
  setupNotificationBridge()
  setupUpdateCenterIpc()
  setupTicketComposeIpc()
  setupTicketSearchIpc()
  setupTicketTimelineIpc()
  setupLoginIpc()
  if (!smoke) await completeStartup(presentStartup())
  // 启动动画结束即关闭启动页：它始终置顶，若留到进入首页才关，会盖住登录窗口并拦截点击。
  if (!smoke) closeSplash()
  if (!smoke) {
    // 强制登录：认证通过前不创建主窗口，先显示登录或自动登录窗口。
    const ready = await runLoginGate()
    if (!ready) return
  }
  createMainWindow()
  // 主窗口已创建，登录窗口可以安全关闭；同时解除“登录期间不退出”的保护。
  loginGateActive = false
  closeLoginWindow()
  const smokeWindow = mainWindow!
    const seedSmokeSession = async (): Promise<void> => {
      if (sessions().hasStored()) return
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
    }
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
      updateProgress = new UpdateProgressWindow({ parent: () => smokeWindow, install: () => {}, later: () => {} })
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
      }, smokeWindow)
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
      const { runExperienceSmoke } = await import('./smoke/smoke-experience')
      await runExperienceSmoke(smokeWindow, {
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
    if (process.argv.includes('--smoke-site-text')) {
      // 发布前端后用它确认真实运行时不白屏：登录页至少应渲染出可读文本。
      let bodyText = 0
      for (let attempt = 0; attempt < 20; attempt++) {
        bodyText = await page().executeJavaScript('document.body.innerText.trim().length')
        if (bodyText > 20) break
        await new Promise(resolve => setTimeout(resolve, 300))
      }
      log(`SITE_TEXT_SMOKE ${JSON.stringify({ bodyText })}`)
      if (!(bodyText > 20)) throw new Error('站点渲染为空白页')
    }
    if (process.argv.includes('--smoke-home')) {
      startBusinessHealth()
      const { smokeHome } = await import('./smoke/smoke-home')
      await smokeHome(smokeWindow, page(), process.env.NEXUS_HOME_SCREENSHOT_DIR)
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
    if (process.argv.includes('--smoke-media-preview')) {
      openMediaPreview('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
      await new Promise(resolve => setTimeout(resolve, 800))
      const preview = mediaPreviewWindow
      if (!preview) throw new Error('图片预览窗口未创建')
      const previewState = await preview.webContents.executeJavaScript(`(async () => {
        const image = document.getElementById('image')
        if (!image.complete) await new Promise(resolve => { image.onload = resolve; image.onerror = resolve })
        return {
          width: image.naturalWidth,
          protocol: location.protocol,
          errorHidden: getComputedStyle(document.getElementById('error')).display === 'none'
        }
      })()`)
      log(`MEDIA_PREVIEW_SMOKE ${JSON.stringify(previewState)}`)
      if (previewState.protocol !== 'desktop:' || !previewState.width) throw new Error('附件图片未在应用内预览')
      preview.close()
    }
    if (process.argv.includes('--smoke-desktop-login')) {
      // 1. 令牌注入脚本在真实页面执行，确认 Web 缓存键可写可清
      const seeded = await page().executeJavaScript(buildSeedScript({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh', expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1
      }, '1'))
      const stored = await page().executeJavaScript(`({ access: Boolean(localStorage.getItem('ACCESS_TOKEN')), tenant: Boolean(localStorage.getItem('tenantId')) })`)
      await page().executeJavaScript(CLEAR_WEB_SESSION_SCRIPT)
      const cleared = await page().executeJavaScript(`localStorage.getItem('ACCESS_TOKEN') === null`)
      log(`DESKTOP_SEED_SMOKE ${JSON.stringify({ seeded, ...stored, cleared })}`)
      if (!seeded || !stored.access || !stored.tenant || !cleared) throw new Error('登录令牌注入 Web 失败')
      // 2. 登录窗口渲染与桥接
      openLoginWindow('冒烟测试')
      await new Promise(resolve => setTimeout(resolve, 600))
      const loginWin = loginWindow
      if (!loginWin) throw new Error('登录窗口未创建')
      const loginState = await loginWin.webContents.executeJavaScript(`({
        inputs: document.querySelectorAll('input').length,
        bridge: typeof window.desktopLogin,
        title: document.querySelector('h1')?.textContent,
        error: document.querySelector('#error')?.textContent,
        errorVisible: document.querySelector('#error')?.hidden === false,
        ding: document.querySelector('#ding')?.textContent || ''
      })`)
      log(`DESKTOP_LOGIN_SMOKE ${JSON.stringify(loginState)}`)
      if (loginState.inputs !== 2 || loginState.bridge !== 'object' || loginState.title !== '登录工作台') throw new Error('登录窗口结构不正确')
      await loginWin.webContents.executeJavaScript(`window.desktopLogin.cancel(), true`)
      await new Promise(resolve => setTimeout(resolve, 300))
      if (loginWindow) throw new Error('取消后登录窗口未关闭')
    }
    if (process.argv.includes('--smoke-auto-success')) {
      // 模拟“会话有效”的自动登录：闸门应放行，并且登录窗口由启动流程关闭。
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
      const gateResult = await runLoginGate()
      await new Promise(resolve => setTimeout(resolve, 400))
      const state = { gateResult, windowClosed: !loginWindow }
      log(`AUTO_SUCCESS_SMOKE ${JSON.stringify(state)}`)
      if (!gateResult || !state.windowClosed) throw new Error('自动登录成功后应关闭登录窗口并放行启动')
      sessions().clear()
    }
    if (process.argv.includes('--smoke-auto-login')) {
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        // 故意使用临近过期的令牌：触发刷新失败，从而走到“自动登录失败切手动”的分支。
        expiresTime: new Date(Date.now() + 60_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
      const started = Date.now()
      const gate = runLoginGate()
      await new Promise(resolve => setTimeout(resolve, 300))
      const autoState = await loginWindow!.webContents.executeJavaScript(`({ autoVisible: !document.querySelector('#auto-state').hidden, formHidden: document.querySelector('#form').hidden })`)
      if (process.env.NEXUS_LOGIN_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_LOGIN_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_LOGIN_SCREENSHOT, 'auto-login.png'), (await loginWindow!.webContents.capturePage()).toPNG())
      }
      await new Promise(resolve => setTimeout(resolve, 2800))
      const manualState = await loginWindow!.webContents.executeJavaScript(`({ autoVisible: !document.querySelector('#auto-state').hidden, formHidden: document.querySelector('#form').hidden, error: document.querySelector('#error').textContent })`)
      const elapsed = Date.now() - started
      log(`AUTO_LOGIN_SMOKE ${JSON.stringify({ autoState, manualState, elapsed })}`)
      if (!autoState.autoVisible || !autoState.formHidden) throw new Error('有会话时应先显示自动登录中')
      if (manualState.autoVisible || manualState.formHidden) throw new Error('自动登录失败后应切回手动登录表单')
      if (elapsed < 2000) throw new Error('自动登录展示时间不足 2 秒')
      pendingLoginResolve?.(false)
      pendingLoginResolve = undefined
      closeLoginWindow()
      void gate
    }
    if (process.argv.includes('--smoke-profile-login')) {
      sessions().clear()
      await showProfileDialog()
      await new Promise(resolve => setTimeout(resolve, 500))
      const opened = Boolean(loginWindow)
      log(`PROFILE_LOGIN_SMOKE ${JSON.stringify({ opened })}`)
      if (!opened) throw new Error('未登录时点击账号入口应打开登录窗口')
      closeLoginWindow()
    }
    if (process.argv.includes('--smoke-forced-login')) {
      sessions().clear()
      openLoginWindow('', true)
      await new Promise(resolve => setTimeout(resolve, 700))
      if (!loginWindow) throw new Error('强制登录窗口未创建')
      const context = await loginWindow.webContents.executeJavaScript(`window.desktopLogin.context()`)
      const state = { forced: context?.forced === true, stillOpen: Boolean(loginWindow), closable: loginWindow?.isClosable() }
      if (process.env.NEXUS_LOGIN_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_LOGIN_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_LOGIN_SCREENSHOT, 'login-window.png'), (await loginWindow!.webContents.capturePage()).toPNG())
      }
      log(`FORCED_LOGIN_SMOKE ${JSON.stringify(state)}`)
      if (!state.forced || !state.stillOpen || state.closable !== false) throw new Error('强制登录窗口行为不正确')
      closeLoginWindow()
    }
    if (process.argv.includes('--smoke-logout')) {
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
      void updateWorkspaceProfile()
      await new Promise(resolve => setTimeout(resolve, 400))
      const profileLabel = await workspaceNavView!.webContents.executeJavaScript(`document.getElementById('profile-name').textContent`)
      const navLayout = await workspaceNavView!.webContents.executeJavaScript(`(() => {
        const profile = document.getElementById('profile')
        const settings = document.querySelector('.settings-button')
        const p = profile.getBoundingClientRect(); const s = settings.getBoundingClientRect()
        return { gap: Math.round(s.left - p.right), region: getComputedStyle(profile).getPropertyValue('-webkit-app-region') || getComputedStyle(profile).getPropertyValue('app-region') }
      })()`)
      log(`NAV_LAYOUT_SMOKE ${JSON.stringify(navLayout)}`)
      if (navLayout.gap < 2 || navLayout.gap > 20) throw new Error('账号入口未紧靠设置')
      if (navLayout.region && navLayout.region !== 'no-drag') throw new Error('账号入口仍处于拖拽区域，无法点击')
      if (process.env.NEXUS_NAV_SCREENSHOT) {
        const { mkdirSync, writeFileSync } = await import('node:fs')
        mkdirSync(process.env.NEXUS_NAV_SCREENSHOT, { recursive: true })
        writeFileSync(path.join(process.env.NEXUS_NAV_SCREENSHOT, 'titlebar-profile.png'), (await workspaceNavView!.webContents.capturePage()).toPNG())
      }
      await logoutDesktop()
      await new Promise(resolve => setTimeout(resolve, 1500))
      const afterLogout = await workspaceNavView!.webContents.executeJavaScript(`document.getElementById('profile-name').textContent`)
      const state = { profileLabel, afterLogout, sessionCleared: await sessions().read() === null, url: page().getURL() }
      log(`LOGOUT_SMOKE ${JSON.stringify(state)}`)
      if (profileLabel !== '冒烟账号' || afterLogout !== '未登录' || !state.sessionCleared) throw new Error('退出登录未清空状态')
      loadSite()
      await new Promise(resolve => setTimeout(resolve, 1200))
      if (!loginWindow) throw new Error('退出后进入工作台应重新要求登录')
      closeLoginWindow()
      log('LOGOUT_SMOKE_OK')
    }
    if (process.argv.includes('--smoke-bubble')) {
      await seedSmokeSession()
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 2500))
      const composeWin = ticketComposeWindow
      if (!composeWin) throw new Error('工单窗口未创建')
      composeWin.minimize()
      await new Promise(resolve => setTimeout(resolve, 1200))
      const bubbleVisible = Boolean(ticketBubbleWindow && ticketBubbleWindow.isVisible())
      const hiddenAfterMinimize = !composeWin.isVisible()
      const size = composeWin.getBounds()
      if (process.env.NEXUS_BUBBLE_SCREENSHOT && ticketBubbleWindow) {
        try {
          const { mkdirSync, writeFileSync } = await import('node:fs')
          mkdirSync(process.env.NEXUS_BUBBLE_SCREENSHOT, { recursive: true })
          writeFileSync(path.join(process.env.NEXUS_BUBBLE_SCREENSHOT, 'bubble.png'), (await ticketBubbleWindow.webContents.capturePage()).toPNG())
        } catch (error) { log(`悬浮球截图失败: ${String(error)}`) }
      }
      restoreTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 600))
      const state = { bubbleVisible, hiddenAfterMinimize, restored: composeWin.isVisible(), bubbleGone: !ticketBubbleWindow, size: { width: size.width, height: size.height } }
      log(`BUBBLE_SMOKE ${JSON.stringify(state)}`)
      if (!bubbleVisible || !hiddenAfterMinimize || !state.restored || !state.bubbleGone) throw new Error('悬浮球行为不正确')
      if (size.width < 1200) throw new Error('工单窗口默认宽度未与 Web 对齐')
      composeWin.close()
    }
    if (process.argv.includes('--smoke-update-center')) {
      await openUpdateCenter()
      await new Promise(resolve => setTimeout(resolve, 1200))
      const center = updateCenterWindow
      if (!center || center.isDestroyed()) throw new Error('更新中心未打开')
      const layout = await center.webContents.executeJavaScript(`(() => {
        const main = document.querySelector('main')
        const footer = document.querySelector('footer')
        // 注入长说明，确保内容确实溢出、需要滚动。
        const card = document.querySelector('#notes-card')
        if (card) { card.hidden = false; const body = document.querySelector('#notes-body'); if (body) body.textContent = '长更新说明 '.repeat(400) }
        footer.scrollIntoView({ block: 'end' })
        const rect = footer.getBoundingClientRect()
        return {
          scrollable: main.scrollHeight > main.clientHeight,
          footerVisible: rect.bottom <= window.innerHeight + 1 && rect.top >= 0,
          footerBottom: Math.round(rect.bottom),
          footerHeight: Math.round(rect.height),
          bodyHeight: document.body.getBoundingClientRect().height,
          mainHeight: Math.round(main.getBoundingClientRect().height),
          buttonBottom: Math.round(document.querySelector('#run').getBoundingClientRect().bottom),
          viewport: window.innerHeight
        }
      })()`)
      log(`UPDATE_CENTER_SMOKE ${JSON.stringify(layout)}`)
      if (!layout.scrollable) throw new Error('更新内容超长时应可滚动')
      if (!layout.footerVisible) throw new Error('更新中心底部按钮不可见')
      if (process.env.NEXUS_UPDATE_SCREENSHOT) {
        try {
          await new Promise(resolve => setTimeout(resolve, 400))
          const { mkdirSync, writeFileSync } = await import('node:fs')
          mkdirSync(process.env.NEXUS_UPDATE_SCREENSHOT, { recursive: true })
          writeFileSync(path.join(process.env.NEXUS_UPDATE_SCREENSHOT, 'update-center.png'), (await center.webContents.capturePage()).toPNG())
        } catch (error) { log(`更新中心截图失败: ${String(error)}`) }
      }
      center.close()
    }
    if (process.argv.includes('--smoke-notify-off')) {
      const saved = preferences.desktopNotificationsEnabled
      preferences.desktopNotificationsEnabled = false
      const before = businessNotifications.size
      const shown = notifyTicketCreated('SMOKE-NOTIFY')
      const state = { shown, added: businessNotifications.size - before }
      preferences.desktopNotificationsEnabled = saved
      log(`NOTIFY_OFF_SMOKE ${JSON.stringify(state)}`)
      if (shown || state.added !== 0) throw new Error('关闭桌面业务通知后仍创建了工单通知')
    }
    if (process.argv.includes('--smoke-ding-close')) {
      // 复现“钉钉授权回调后所有窗口关闭”：打开真实登录窗 → 点钉钉 → 把授权窗导航到回调地址。
      await new Promise(resolve => setTimeout(resolve, 800))
      sessions().clear()
      loginGateActive = true
      openLoginWindow('', true)
      await new Promise(resolve => setTimeout(resolve, 1200))
      if (!loginWindow) throw new Error('登录窗口未创建')
      await loginWindow.webContents.executeJavaScript("document.querySelector('#ding').click(), true")
      await new Promise(resolve => setTimeout(resolve, 2500))
      const authWin = BrowserWindow.getAllWindows().find(win => win !== loginWindow && win !== splashWindow && win !== mainWindow)
      if (!authWin) throw new Error('钉钉授权窗口未创建')
      log('钉钉授权复现：关闭授权窗口')
      authWin.destroy()
      await new Promise(resolve => setTimeout(resolve, 800))
      const state = {
        loginAlive: Boolean(loginWindow && !loginWindow.isDestroyed()),
        authGone: authWin.isDestroyed(),
        windows: BrowserWindow.getAllWindows().length
      }
      log(`DING_CLOSE_SMOKE ${JSON.stringify(state)}`)
      if (!state.loginAlive || !state.authGone) throw new Error('授权窗口关闭后登录窗口不应消失')
      closeLoginWindow()
      loginGateActive = false
    }
    if (process.argv.includes('--smoke-relogin')) {
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
      await logoutDesktop()
      await new Promise(resolve => setTimeout(resolve, 800))
      await finishLogin({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      }, true)
      await new Promise(resolve => setTimeout(resolve, 1500))
      const state = {
        mainVisible: Boolean(mainWindow && mainWindow.isVisible()),
        loginClosed: !loginWindow,
        seeded: Boolean(await sessions().read())
      }
      log(`RELOGIN_SMOKE ${JSON.stringify(state)}`)
      // 冒烟用的是假令牌，资料接口会 401 并清理会话，这里只校验窗口流程。
      if (!state.mainVisible || !state.loginClosed) throw new Error('退出后重新登录应恢复工作台')
      const landing = page().getURL()
      log(`RELOGIN_LANDING ${landing}`)
      if (!landing.startsWith('desktop://home/')) throw new Error('重新登录后应回到工作导航首页')
    }
    if (process.argv.includes('--smoke-logout-flow')) {
      await sessions().write({
        accessToken: 'smoke-access', refreshToken: 'smoke-refresh',
        expiresTime: new Date(Date.now() + 3600_000).toISOString(), userId: 1, username: 'smoke', nickname: '冒烟账号'
      })
      await logoutDesktop()
      await new Promise(resolve => setTimeout(resolve, 800))
      const state = {
        sessionCleared: !(await sessions().read()),
        mainHidden: Boolean(mainWindow && !mainWindow.isVisible()),
        loginOpen: Boolean(loginWindow)
      }
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 300))
      const state2 = { ...state, composeBlocked: !ticketComposeWindow }
      log(`LOGOUT_FLOW_SMOKE ${JSON.stringify(state2)}`)
      if (!state2.sessionCleared || !state2.mainHidden || !state2.loginOpen || !state2.composeBlocked) {
        throw new Error('退出登录后应回到登录界面且不能打开工单窗')
      }
      closeLoginWindow()
      // 冒烟结束前把页面复位到本地首页，供统一校验使用。
      loadHome()
      await new Promise(resolve => setTimeout(resolve, 600))
    }
    if (process.argv.includes('--smoke-continuous')) {
      await seedSmokeSession()
      await new Promise(resolve => setTimeout(resolve, 800))
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 2500))
      const composeWin = ticketComposeWindow
      const navView = ticketComposeNav
      const pageView = ticketComposeView
      if (!composeWin || !navView || !pageView) throw new Error('工单窗口组件未创建')
      const initialChecked = await navView.webContents.executeJavaScript("document.getElementById('continuous').checked")
      // 勾选状态下创建成功：应保持窗口、不收起，由页面自己重置流程。
      await pageView.webContents.executeJavaScript("window.nexusTicket.send({ type: 'nuanyou:ticket-compose', event: 'created', ticketNo: 'SMOKE-0' })")
      await new Promise(resolve => setTimeout(resolve, 700))
      const stayedOpenWhenChecked = composeWin.isVisible() && !ticketBubbleWindow
      await navView.webContents.executeJavaScript("document.getElementById('continuous').click()")
      await new Promise(resolve => setTimeout(resolve, 200))
      await pageView.webContents.executeJavaScript("window.nexusTicket.send({ type: 'nuanyou:ticket-compose', event: 'created', ticketNo: 'SMOKE-1' })")
      await new Promise(resolve => setTimeout(resolve, 1500))
      const state = {
        initialChecked,
        stayedOpenWhenChecked,
        continuousOff: preferences.ticketComposeContinuous === false,
        windowHidden: !composeWin.isVisible(),
        bubbleVisible: Boolean(ticketBubbleWindow && ticketBubbleWindow.isVisible())
      }
      log(`CONTINUOUS_SMOKE ${JSON.stringify(state)}`)
      if (!state.stayedOpenWhenChecked) throw new Error('勾选持续新建时，创建后不应收起为悬浮球')
      if (!state.initialChecked || !state.continuousOff || !state.windowHidden || !state.bubbleVisible) {
        throw new Error('未勾选持续新建时，创建后应收起为悬浮球')
      }
      preferences.ticketComposeContinuous = true
      savePreferences()
      restoreTicketComposer()
      composeWin.close()
    }
    if (process.argv.includes('--smoke-compose-close')) {
      await seedSmokeSession()
      await new Promise(resolve => setTimeout(resolve, 800))
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 600))
      const earlyVisible = Boolean(ticketComposeWindow?.isVisible())
      await new Promise(resolve => setTimeout(resolve, 1900))
      const composeView = ticketComposeView
      if (!composeView) throw new Error('工单页面视图未创建')
      const bridge = await composeView.webContents.executeJavaScript('typeof window.nexusTicket')
      await composeView.webContents.executeJavaScript('window.nexusTicket.close(), true')
      await new Promise(resolve => setTimeout(resolve, 800))
      const state = { bridge, earlyVisible, closed: !ticketComposeWindow }
      log(`COMPOSE_CLOSE_SMOKE ${JSON.stringify(state)}`)
      if (bridge !== 'object' || !state.closed) throw new Error('工单取消/关闭未生效')
      if (!earlyVisible) throw new Error('工单窗口创建后未立即显示')
    }
    if (process.argv.includes('--smoke-bubble-drag')) {
      await seedSmokeSession()
      await new Promise(resolve => setTimeout(resolve, 800))
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 2500))
      const composeWin = ticketComposeWindow
      if (!composeWin) throw new Error('工单窗口未创建')
      composeWin.minimize()
      await new Promise(resolve => setTimeout(resolve, 1000))
      const bubble = ticketBubbleWindow
      if (!bubble) throw new Error('悬浮球未创建')
      moveTicketBubble(420, 320)
      await new Promise(resolve => setTimeout(resolve, 200))
      const settled = snapTicketBubble()
      const bounds = bubble.getBounds()
      const area = screen.getDisplayNearestPoint({ x: bounds.x + 8, y: bounds.y + 8 }).workArea
      const nearEdge = bounds.x <= area.x + 14 || bounds.x + bounds.width >= area.x + area.width - 14
        || bounds.y <= area.y + 14 || bounds.y + bounds.height >= area.y + area.height - 14
      const saved = preferences.ticketBubblePosition
      log(`BUBBLE_DRAG_SMOKE ${JSON.stringify({ settled, saved, bounds: { x: bounds.x, y: bounds.y }, nearEdge })}`)
      if (!saved || !nearEdge || saved.x !== bounds.x || saved.y !== bounds.y) throw new Error('悬浮球拖动或贴边记忆不正确')
      restoreTicketComposer()
      composeWin.close()
    }
    if (process.argv.includes('--smoke-pin')) {
      await seedSmokeSession()
      openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 2500))
      const composeWin = ticketComposeWindow
      const navView = ticketComposeNav
      if (!composeWin || !navView) throw new Error('工单窗口或标题栏未创建')
      const before = composeWin.isAlwaysOnTop()
      const after = toggleTicketPin()
      await new Promise(resolve => setTimeout(resolve, 250))
      const toggled = composeWin.isAlwaysOnTop()
      const navState = await navView.webContents.executeJavaScript(`({
        pinned: document.getElementById('pin')?.dataset.pinned || '',
        title: document.querySelector('.title')?.textContent || '',
        height: document.querySelector('body')?.getBoundingClientRect().height || 0
      })`)
      toggleTicketPin()
      if (process.env.NEXUS_PIN_SCREENSHOT) {
        try {
          composeWin.show()
          await new Promise(resolve => setTimeout(resolve, 600))
          const { mkdirSync, writeFileSync } = await import('node:fs')
          mkdirSync(process.env.NEXUS_PIN_SCREENSHOT, { recursive: true })
          writeFileSync(path.join(process.env.NEXUS_PIN_SCREENSHOT, 'ticket-nav.png'), (await navView.webContents.capturePage()).toPNG())
        } catch (error) { log(`标题栏截图失败: ${String(error)}`) }
      }
      const state = { before, after, toggled, navState }
      log(`PIN_SMOKE ${JSON.stringify(state)}`)
      if (after === before || toggled !== after) throw new Error('置顶状态未切换')
      if (!navState.title || navState.pinned !== (after ? '1' : '0')) throw new Error('标题栏置顶按钮状态不正确')
      composeWin.close()
    }
    if (process.argv.includes('--smoke-ticket-compose')) {
      await seedSmokeSession()
      // 从首页“快捷功能”入口点击，验证入口、动作拦截与窗口创建整条链路。
      const clicked = await page().executeJavaScript(`(() => {
        const item = document.querySelector('.quick-item')
        if (!item) return false
        item.click()
        return true
      })()`)
      if (!clicked) openTicketComposer()
      await new Promise(resolve => setTimeout(resolve, 3000))
      const compose = ticketComposeWindow
      const composePage = ticketComposeView
      if (!compose || !composePage) throw new Error('工单悬浮窗未创建')
      // 等待“写入登录态 → 打开工单页”两次导航完成。
      for (let attempt = 0; attempt < 40; attempt++) {
        if (composePage.webContents.getURL().includes(config.ticketComposePath)) break
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      const state = await composePage.webContents.executeJavaScript(`({ protocol: location.protocol, pathname: location.pathname, bridge: typeof window.nexusTicket })`)
      const probe = await composePage.webContents.executeJavaScript("(() => { try { localStorage.setItem('SMOKE_PROBE', '1'); return { url: location.href, token: localStorage.getItem('ACCESS_TOKEN'), tenant: localStorage.getItem('tenantId') } } catch (error) { return { error: String(error) } } })()")
      log(`TICKET_COMPOSE_PROBE ${JSON.stringify(probe)}`)
      const summary = { ...state, seeded: Boolean(probe?.token), alwaysOnTop: compose.isAlwaysOnTop(), visible: compose.isVisible() }
      log(`TICKET_COMPOSE_SMOKE ${JSON.stringify(summary)}`)
      if (state.protocol !== 'https:' || state.bridge !== 'object' || !summary.alwaysOnTop) throw new Error('工单悬浮窗配置不正确')
      // 冒烟用的是假令牌，接口 401 会被 Web 清掉 ACCESS_TOKEN；用 tenantId 证明种子脚本已执行。
      if (!probe?.tenant) throw new Error('工单悬浮窗未写入登录态')
      compose.close()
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
    const invalidMenu = process.platform !== 'darwin' && (Menu.getApplicationMenu() !== null || smokeWindow.isMenuBarVisible())
    if (!validPage || result.node !== 'undefined' || result.isolated !== 'undefined' || invalidMenu) throw new Error(`Smoke failed: ${JSON.stringify(result)}`)
    result.menuBarVisible = process.platform === 'darwin' ? false : smokeWindow.isMenuBarVisible()
    if (smokeWindow.getTitle() !== BRAND.name || app.getName() !== BRAND.name || nativeImage.createFromPath(windowIcon()).isEmpty()) throw new Error('Branding smoke failed')
    result.appName = app.getName()
    result.windowTitle = smokeWindow.getTitle()
    clearTimeout(timeout)
    log(`SMOKE_OK ${JSON.stringify(result)}`)
    app.quit()
    return
  }
  try { makeTray() } catch (error) { log(`托盘初始化失败，关闭窗口将退出应用: ${String(error)}`) }
  // Web 自动检查默认关闭，只有用户在设置里开启后才定时检测；手动检查始终可用。
  if (config.webVersionUrl && webAutoCheckEnabled()) await startWebAutoCheck()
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
  // macOS 从 Dock 重新打开：没有主窗口时重建，而不是退出。
  if (process.platform === 'darwin') {
    try { createMainWindow(); loadHome(); return } catch (error) { log(`重建主窗口失败: ${String(error)}`) }
  }
  quitting = true
  app.quit()
  setTimeout(() => app.exit(0), 200)
}
process.on('unhandledRejection', reason => log(`未处理的异步异常: ${String(reason)}`))
process.on('uncaughtException', error => log(`主进程异常: ${(error as Error)?.stack || String(error)}`))
function startSingleInstance(attempt = 0): void {
  if (!app.requestSingleInstanceLock()) {
    bootLog(`single-instance lock failed attempt=${attempt}`)
    if (attempt < 8) setTimeout(() => startSingleInstance(attempt + 1), 250)
    else { bootLog('single-instance lock gave up, quitting'); app.quit() }
    return
  }
  app.on('second-instance', recoverMain)
  app.on('before-quit', () => {
    log('应用准备退出')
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
  app.on('window-all-closed', () => {
    if (quitting) return
    // macOS 关掉窗口后保持应用存活，由 Dock 图标重新唤起。
    if (process.platform === 'darwin') return
    const windows = BrowserWindow.getAllWindows().length
    log(`窗口全部关闭 tray=${Boolean(tray)} gate=${loginGateActive} ding=${dingAuthActive} windows=${windows}`)
    if (tray || loginGateActive || dingAuthActive) {
      // 登录/授权阶段窗口意外消失时兜底恢复登录窗口，而不是退出应用。
      if (!tray && !mainWindow && !loginWindow) {
        setTimeout(() => {
          if (!mainWindow && !loginWindow) {
            log('登录阶段窗口丢失，重新打开登录窗口')
            openLoginWindow('网络连接中断，请重试', true)
          }
        }, 300)
      }
      return
    }
    app.quit()
  })
  app.on('render-process-gone', (_event, contents, details) => log(`渲染进程退出: ${details.reason} ${contents.getURL()}`))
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
