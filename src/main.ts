import { app, BrowserWindow, WebContentsView, screen, Menu, Tray, nativeImage, dialog, shell, session, net, Notification, protocol, ipcMain } from 'electron'
import { autoUpdater } from 'electron-updater'
import { readPreferences, writePreferences, restoreBounds, closeAction, type Preferences } from './preferences'
import { RotatingLogger } from './logger'
import { connectionProblem, statusPage } from './connection'
import { BRAND } from './branding'
import { enforceMacInstallLocation } from './mac-install-location'
import { canDownloadUpdate, downloadPage, downloadAfterConfirmation } from './update-policy'
import { selectDmg, downloadDmg, verifyDmg, type DmgAsset } from './dmg-update'
import { NotificationGate } from './desktop-notifications'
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
let mainWindow: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let config: DesktopConfig
let failedUrl = ''
let lastVersion = ''
let versionTimer: NodeJS.Timeout | undefined
let updateReady = false
let updateBusy = false
let updateDownloading = false
let updatePercent = 0
let installedMacSigned = false
let dmgReady: { asset: DmgAsset; file: string } | undefined
let dmgAbort: AbortController | undefined
let dmgNotice: Notification | undefined
let dmgPromptBusy = false
let updateAvailableVersion = ''
let lastUpdateNoticeVersion = ''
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
let startupReady = false
let startupFinished = false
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
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return false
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
      mainWindow?.webContents.send('desktop:navigate', { scope: message.scope, route: message.route, id: message.id })
      return true
    }
    if (preferences.desktopNotificationsEnabled === false) return true
    if (!Notification.isSupported()) return false
    const note = new Notification({ title: BRAND.name, body: `${message.title}\n${message.body}`, icon: path.join(app.getAppPath(), BRAND.icon) })
    businessNotifications.add(note)
    note.on('close', () => businessNotifications.delete(note))
    note.on('failed', (_event, error) => { businessNotifications.delete(note); log(`桌面通知失败: ${error}`) })
    note.on('click', () => {
      showMain()
      if (notificationGate.getContext() === message.scope && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop:navigate', { scope: message.scope, route: message.route, id: message.id })
      }
    })
    note.show()
    return true
  })
}

function log(message: string): void { if (logger) logger.write(message); else console.log(message) }
function focused(): BrowserWindow | undefined { return BrowserWindow.getFocusedWindow() ?? mainWindow }
function showMain(): void { if (mainWindow?.isMinimized()) mainWindow.restore(); mainWindow?.show(); mainWindow?.focus() }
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
  if (process.platform === 'win32') workspaceNavView.setBounds({ x: 0, y: 0, width, height: 32 })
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
  if (!workspaceNavView || workspaceNavMode !== workspace) {
    hideWorkspaceNavigation()
    workspaceNavMode = workspace
    workspaceNavView = new WebContentsView({ webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, partition: 'persist:nexus-north' } })
    workspaceNavView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    workspaceNavView.webContents.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (url === 'desktop://action/home') loadHome()
    })
    void workspaceNavView.webContents.loadURL(`desktop://workspace-nav/${workspace ? 'workspace' : ''}`).catch(error => log(`工作台导航加载失败: ${error.message}`))
  }
  mainWindow.contentView.removeChildView(workspaceNavView)
  mainWindow.contentView.addChildView(workspaceNavView)
  positionWorkspaceNavigation()
}
function beginLoading(): void {
  endLoading()
  if (!mainWindow) return
  failedUrl = ''
  loadingView = new WebContentsView({ webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, partition: 'persist:nexus-north' } })
  loadingView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  loadingView.webContents.on('will-navigate', event => event.preventDefault())
  mainWindow.contentView.addChildView(loadingView)
  const resize = () => { if (mainWindow && loadingView) { const [width, height] = mainWindow.getContentSize(); const top = process.platform === 'win32' ? 32 : 0; loadingView.setBounds({ x: 0, y: top, width, height: height - top }) } }
  resize()
  const view = loadingView
  void view.webContents.loadURL('desktop://loading/').catch(error => {
    if (loadingView === view) log(`加载状态页失败: ${error.message}`)
  })
  connectionTimer = setTimeout(() => { mainWindow?.webContents.stop(); showFailure('TIMEOUT') }, 30000)
}
async function requestClose(): Promise<void> {
  if (!mainWindow || closePending) return
  const action = closeAction(preferences.closeBehavior, Boolean(tray))
  if (action === 'tray') { mainWindow.hide(); return }
  if (action === 'exit') { app.quit(); return }
  closePending = true
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question', title: '关闭工作台', message: '关闭窗口后，希望如何处理工作台？',
      detail: '驻留托盘会继续运行页面；退出会关闭所有工作台窗口。',
      buttons: ['驻留托盘', '退出应用', '取消'], defaultId: config.closeToTray ? 0 : 1, cancelId: 2,
      checkboxLabel: '记住我的选择（可在托盘菜单修改）', checkboxChecked: true
    })
    if (quitting || result.response === 2 || !mainWindow || mainWindow.isDestroyed()) return
    const selected = result.response === 0 ? 'tray' : 'exit'
    if (result.checkboxChecked) { preferences.closeBehavior = selected; savePreferences(); refreshTrayMenu() }
    if (selected === 'tray' && tray) mainWindow.hide(); else app.quit()
  } finally { closePending = false }
}
function sendStartupProgress(value: number): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.getURL() !== 'desktop://startup/') return
  void mainWindow.webContents.executeJavaScript(`window.updateStartupProgress?.(${Math.max(0, Math.min(100, value))})`).catch(() => {})
}
function updateStartupProgress(): void {
  if (!startupAnimationStarted || startupFinished) return
  const elapsed = Date.now() - startupAnimationStarted
  if (elapsed < 7000) {
    const target = Math.min(99.5, elapsed / 7000 * 100)
    const catchUp = Math.max(0, target - startupProgress) * 0.22
    startupProgress = Math.min(target, startupProgress + catchUp + 0.12 + Math.random() * 0.3)
  } else if (startupReady) startupProgress = 100
  else startupProgress = Math.min(99, startupProgress + Math.random() * 0.15)
  sendStartupProgress(startupProgress)
}
async function presentStartup(): Promise<void> {
  if (!mainWindow) return
  if (process.platform === 'win32') showWorkspaceNavigation(false)
  try {
    await mainWindow.loadURL('desktop://startup/')
    startupAnimationStarted = Date.now()
    startupTimer = setInterval(updateStartupProgress, 100)
    updateStartupProgress()
  } catch (error) { log(`启动页加载失败: ${String(error)}`); loadHome() }
}
async function completeStartup(presentation: Promise<void>): Promise<void> {
  await presentation
  if (startupFinished || quitting) return
  startupReady = true
  const remaining = Math.max(0, 7000 - (Date.now() - startupAnimationStarted))
  startupDelay = setTimeout(() => {
    startupProgress = 100
    sendStartupProgress(100)
    startupDelay = setTimeout(() => { startupFinished = true; loadHome() }, 700)
  }, remaining)
}
function loadHome(): void {
  if (!mainWindow) return
  startupFinished = true
  if (startupTimer) clearInterval(startupTimer)
  if (startupDelay) clearTimeout(startupDelay)
  startupTimer = undefined
  startupDelay = undefined
  hideWorkspaceNavigation()
  if (process.platform === 'win32') showWorkspaceNavigation(false)
  failedUrl = ''
  void mainWindow.loadURL('desktop://home/').catch(error => log(`首页加载失败: ${error.message}`))
}
function loadSite(): void {
  if (!mainWindow) return
  failedUrl = ''
  void mainWindow.loadURL(config.siteUrl).catch(error => log(`站点加载失败: ${error.message}`))
}
async function external(url: string): Promise<void> {
  if (!isExternalUrl(url)) return
  const result = await dialog.showMessageBox(focused()!, {
    type: 'question', title: '打开外部链接', message: '是否使用系统浏览器打开此链接？',
    detail: url, buttons: ['打开', '取消'], defaultId: 1, cancelId: 1
  })
  if (result.response === 0) await shell.openExternal(url)
}
function attachWindow(win: BrowserWindow): void {
  if (process.platform !== 'darwin') win.setMenu(null)
  win.setTitle(BRAND.name)
  if (process.platform !== 'darwin') win.setIcon(path.join(app.getAppPath(), BRAND.icon))
  if (process.platform === 'win32') win.setAppDetails({ appId: BRAND.appId, appIconPath: path.join(app.getAppPath(), BRAND.windowsIcon), relaunchDisplayName: BRAND.name })
  const contents = win.webContents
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
      if (url === 'desktop://action/workspace' && current === 'desktop://home/') loadSite()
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
  hideWorkspaceNavigation()
  if (process.platform === 'win32') showWorkspaceNavigation(false)
  failedUrl = config.siteUrl
  if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL('desktop://offline/').catch(error => log(error.message))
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
    void dialog.showMessageBox(BrowserWindow.fromWebContents(contents) ?? mainWindow!, {
      type: 'question', message: permission === 'media' ? '允许此站点使用摄像头或麦克风？' : '允许此站点发送系统通知？',
      detail: origin, buttons: ['允许', '拒绝'], defaultId: 1, cancelId: 1
    }).then(result => callback(result.response === 0)).catch(() => callback(false))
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
        void dialog.showMessageBox(mainWindow!, { type: 'warning', message: '下载中断，请回到页面重新下载。' })
      }
    })
  })
}
async function checkWebVersion(manual = false): Promise<void> {
  if (!config.webVersionUrl) {
    if (manual) await dialog.showMessageBox({ message: '尚未配置 Web 版本文件。', detail: '当前已打开页面可通过 Ctrl+R 刷新，启动时会重新访问线上站点。' })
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
    if (!lastVersion) lastVersion = data.version
    if (changed) {
      const result = await dialog.showMessageBox(mainWindow!, {
        type: 'info', message: 'Web 已发布新版本', detail: `版本：${data.version}\n请先保存编辑内容、完成上传和生成任务，再刷新。`,
        buttons: ['稍后', '刷新页面'], defaultId: 0, cancelId: 0
      })
      if (result.response === 1) { lastVersion = data.version; focused()?.webContents.reloadIgnoringCache() }
    } else if (manual) await dialog.showMessageBox({ message: '未检测到 Web 版本变化。', detail: `当前检测基线：${lastVersion}` })
  } catch (error) {
    log(`Web 版本检测失败: ${String(error)}`)
    if (manual) await dialog.showMessageBox({ type: 'warning', message: '无法检测 Web 更新', detail: String(error) })
  } finally { webCheckBusy = false }
}
async function openDownloadedDmg(): Promise<void> {
  if (!dmgReady || quitting || dmgPromptBusy) return
  dmgPromptBusy = true
  try {
    const ready = dmgReady
    if (!await verifyDmg(ready.file, ready.asset)) {
      dmgReady = undefined; updateReady = false
      await dialog.showMessageBox({ type: 'warning', message: '安装包已丢失或校验失败，请重新检查更新下载。' })
      return
    }
    const answer = await dialog.showMessageBox(mainWindow!, {
      message: `Mac 更新 ${ready.asset.version} 已下载`,
      detail: '文件完整性校验已通过。打开 DMG 后，请保存工作并退出旧客户端，再将新版应用拖入 Applications。macOS 仍会按系统规则检查应用。',
      buttons: ['稍后', '打开 DMG 安装包'], defaultId: 0, cancelId: 0
    })
    if (answer.response !== 1 || quitting) return
    if (!await verifyDmg(ready.file, ready.asset)) {
      dmgReady = undefined; updateReady = false
      await dialog.showMessageBox({ type: 'warning', message: '安装包发生变化，请重新下载。' })
      return
    }
    const error = await shell.openPath(ready.file)
    if (error) await dialog.showMessageBox({ type: 'warning', message: '无法打开 DMG 安装包', detail: error })
  } finally { dmgPromptBusy = false }
}
async function fetchMacDmg(asset: DmgAsset, manual: boolean): Promise<void> {
  updateDownloading = true; updatePercent = 0
  dmgAbort = new AbortController()
  try {
    const file = await downloadDmg(asset, path.join(app.getPath('userData'), 'updates', 'mac-dmg'), {
      fetcher: (url, options) => net.fetch(url, options), signal: dmgAbort.signal,
      onProgress: percent => { updatePercent = percent }
    })
    dmgReady = { asset, file }; updateReady = true; updateDownloading = false; dmgAbort = undefined
    if (quitting) return
    log(`Mac DMG 更新已完成完整性校验，版本 ${asset.version}`)
    if (mainWindow?.isVisible() && mainWindow.isFocused()) await openDownloadedDmg()
    else if (Notification.isSupported()) {
      dmgNotice = new Notification({ title: BRAND.name, body: `版本 ${asset.version} 的 DMG 已下载，点击确认打开安装包。`, icon: path.join(app.getAppPath(), BRAND.icon) })
      dmgNotice.on('click', () => { showMain(); void openDownloadedDmg().catch(error => log(String(error))) })
      dmgNotice.on('close', () => { dmgNotice = undefined })
      dmgNotice.show()
    }
  } catch (error) {
    log(`下载 Mac DMG 更新失败: ${String(error)}`)
    if (manual && !quitting) await dialog.showMessageBox({ type: 'warning', message: 'Mac 更新安装包下载失败', detail: '请检查网络并重试。校验失败的临时文件不会用于安装。' })
  } finally { updateDownloading = false; dmgAbort = undefined }
}
function announceAvailableUpdate(version: string): void {
  updateAvailableVersion = version
  refreshTrayMenu()
  if (lastUpdateNoticeVersion === version || !Notification.isSupported()) return
  lastUpdateNoticeVersion = version
  updateNotice?.close()
  const notice = new Notification({ title: BRAND.name, body: `发现客户端新版本 ${version}，点击后可选择是否下载。`, icon: path.join(app.getAppPath(), BRAND.icon) })
  updateNotice = notice
  notice.on('click', () => { showMain(); void checkShellUpdate(true) })
  notice.on('close', () => { if (updateNotice === notice) updateNotice = undefined })
  notice.show()
}
async function checkShellUpdate(manual = false): Promise<void> {
  if (!app.isPackaged || !config.shellUpdateUrl) {
    if (manual) await dialog.showMessageBox({ message: '客户端更新尚未启用。', detail: '请使用已配置更新源的安装版；开发模式不执行安装包更新。' })
    return
  }
  if (updateReady) { if (manual) await installShellUpdate(); return }
  if (updateBusy || updateDownloading) {
    if (manual) await dialog.showMessageBox({ message: updateDownloading ? `正在下载客户端更新（${Math.floor(updatePercent)}%）` : '正在检查客户端更新，请稍候。' })
    return
  }
  updateBusy = true
  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable) {
      updateAvailableVersion = ''; updateNotice?.close(); refreshTrayMenu()
      if (manual) await dialog.showMessageBox({ message: '当前客户端已是最新版本。', detail: `当前版本：${app.getVersion()}` })
      return
    }
    updateAvailableVersion = result.updateInfo.version
    refreshTrayMenu()
    const signed = (result.updateInfo as typeof result.updateInfo & { macSigned?: boolean }).macSigned === true
    await downloadAfterConfirmation(manual, async () => {
      const answer = await dialog.showMessageBox({
        message: `发现新版本 ${result.updateInfo.version}，是否下载更新？`,
        detail: `当前版本：${app.getVersion()}。选择“稍后”不会下载。下载完成后仍由你确认安装。`,
        buttons: ['稍后', '下载更新'], defaultId: 0, cancelId: 0
      })
      return answer.response === 1
    }, () => {
      updateNotice?.close()
      if (!canDownloadUpdate(process.platform, installedMacSigned, signed)) {
        if (process.platform === 'darwin') {
          const arch = process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64'
          const asset = selectDmg(result.updateInfo, arch, config.shellUpdateUrl)
          void fetchMacDmg(asset, true)
        } else {
          void shell.openExternal(downloadPage(config.shellUpdateUrl))
        }
        return
      }
      updateDownloading = true; updatePercent = 0
      void autoUpdater.downloadUpdate().catch(error => { updateDownloading = false; log(`下载客户端更新失败: ${String(error)}`) })
    })
    if (!manual) announceAvailableUpdate(result.updateInfo.version)
  } catch (error) {
    log(`客户端更新检查失败: ${String(error)}`)
    if (manual) await dialog.showMessageBox({ type: 'warning', message: '暂时无法检查客户端更新', detail: '请检查网络，并确认公开下载仓库已成功发布更新。首次发布前或下载地址不可访问时会出现此提示。' })
  } finally { updateBusy = false }
}
function setupUpdater(): void {
  if (!app.isPackaged || !config.shellUpdateUrl) return
  try { installedMacSigned = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).nexusMacSigned === true } catch { installedMacSigned = false }
  autoUpdater.setFeedURL({ provider: 'generic', url: config.shellUpdateUrl })
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.on('update-available', info => { updateAvailableVersion = info.version; refreshTrayMenu() })
  autoUpdater.on('download-progress', progress => { updatePercent = progress.percent })
  autoUpdater.on('error', error => { updateDownloading = false; log(`客户端更新错误: ${error.message}`) })
  autoUpdater.on('update-downloaded', () => {
    updateDownloading = false; updateReady = true; updatePercent = 100
    void dialog.showMessageBox(mainWindow!, { message: '客户端更新已下载。', detail: '请先保存工作，再通过托盘菜单“安装已下载的更新”重启安装。' })
  })
  void checkShellUpdate()
  shellTimer = setInterval(() => void checkShellUpdate(), 4 * 60 * 60 * 1000)
  shellTimer.unref()
}
async function installShellUpdate(): Promise<void> {
  if (dmgReady) { await openDownloadedDmg(); return }
  if (!updateReady) { await dialog.showMessageBox({ message: '当前没有已下载的更新。' }); return }
  const result = await dialog.showMessageBox({ message: '保存工作并重启安装更新？', buttons: ['取消', '重启安装'], defaultId: 0, cancelId: 0 })
  if (result.response === 1) { quitting = true; autoUpdater.quitAndInstall() }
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
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: '进入工作台', click: () => { showMain(); loadSite() } }, { label: '公司首页', click: () => { showMain(); loadHome() } },
    { label: '刷新页面', click: () => { showMain(); if (failedUrl) loadSite(); else mainWindow?.reload() } },
    { type: 'separator' },
    { label: '桌面业务通知', type: 'checkbox', checked: preferences.desktopNotificationsEnabled !== false, click: item => {
      preferences.desktopNotificationsEnabled = item.checked; savePreferences(); refreshTrayMenu()
    } },
    { label: '检查 Web 更新', click: () => { void checkWebVersion(true) } },
    { label: updateAvailableVersion ? `检查客户端更新（${updateAvailableVersion}）` : '检查客户端更新', click: () => { void checkShellUpdate(true) } },
    { label: '安装已下载的更新', click: () => { void installShellUpdate() } },
    { label: '打开日志目录', click: () => { void shell.openPath(app.getPath('logs')) } },
    { label: '关闭窗口时', submenu: [
      { label: '每次询问', type: 'radio', checked: !preferences.closeBehavior, click: () => { delete preferences.closeBehavior; savePreferences(); refreshTrayMenu() } },
      { label: '驻留托盘', type: 'radio', checked: preferences.closeBehavior === 'tray', click: () => { preferences.closeBehavior = 'tray'; savePreferences(); refreshTrayMenu() } },
      { label: '退出应用', type: 'radio', checked: preferences.closeBehavior === 'exit', click: () => { preferences.closeBehavior = 'exit'; savePreferences(); refreshTrayMenu() } }
    ] },
    { type: 'separator' }, { label: '退出', click: () => app.quit() }
  ]))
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
  session.fromPartition('persist:nexus-north').protocol.handle('desktop', request => {
    const local = new URL(request.url)
    if (local.hostname === 'assets' && local.pathname === '/app.png') return net.fetch(pathToFileURL(path.join(app.getAppPath(), BRAND.icon)).href)
    if (local.hostname === 'home') {
      const files: Record<string, string> = {
        '/': 'index.html', '/styles.css': 'styles.css', '/home.js': 'home.js',
        '/assets/workspace.svg': 'assets/workspace.svg', '/assets/guide.svg': 'assets/guide.svg', '/assets/security.svg': 'assets/security.svg'
      }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(app.getAppPath(), 'home', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'startup') {
      const files: Record<string, string> = { '/': 'startup.html', '/startup.css': 'startup.css', '/startup.js': 'startup.js' }
      const file = files[local.pathname] || ''
      if (!file) return new Response('', { status: 404 })
      const contentType = file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      return new Response(readFileSync(path.join(app.getAppPath(), 'home', file)), { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } })
    }
    if (local.hostname === 'workspace-nav' && (local.pathname === '/' || local.pathname === '/workspace')) {
      const mode = process.platform === 'win32' ? 'titlebar' : 'floating'
      const workspace = local.pathname === '/workspace' ? ' workspace' : ''
      const html = readFileSync(path.join(app.getAppPath(), 'home', 'workspace-nav.html'), 'utf8').replace('<body>', `<body class="${mode}${workspace}">`)
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (local.hostname !== 'offline' && local.hostname !== 'loading') return new Response('', { status: 404 })
    return new Response(statusPage(local.hostname === 'loading', problem, config.siteUrl, BRAND.name), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  })
  setupSession()
  setupNotificationBridge()
  const primary = screen.getPrimaryDisplay().workArea
  const bounds = restoreBounds(preferences.window?.bounds, screen.getAllDisplays().map(display => display.workArea), primary)
  mainWindow = new BrowserWindow({
    ...bounds, title: BRAND.name, minWidth: Math.min(1000, bounds.width), minHeight: Math.min(680, bounds.height), show: false,
    icon: path.join(app.getAppPath(), BRAND.icon),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#ffffff', symbolColor: '#12263f', height: 32 } } : {}),
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
      partition: 'persist:nexus-north', backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'), additionalArguments: [`--nexus-origin=${new URL(config.siteUrl).origin}`]
    }
  })
  attachWindow(mainWindow)
  if (preferences.window?.maximized) mainWindow.maximize()
  mainWindow.on('resize', scheduleSave)
  mainWindow.on('move', scheduleSave)
  mainWindow.on('maximize', scheduleSave)
  mainWindow.on('unmaximize', scheduleSave)
  mainWindow.on('resize', () => { positionWorkspaceNavigation(); if (loadingView && mainWindow) { const [width, height] = mainWindow.getContentSize(); const top = process.platform === 'win32' ? 32 : 0; loadingView.setBounds({ x: 0, y: top, width, height: height - top }) } })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.on('did-start-navigation', (_event, url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) resetNotificationContext(null)
    if (isMainFrame && !inPlace && isInternalNavigation(url, config)) { beginLoading(); showWorkspaceNavigation() }
    else if (isMainFrame && !inPlace) { if (process.platform === 'win32') showWorkspaceNavigation(false); else hideWorkspaceNavigation() }
  })
  mainWindow.webContents.on('did-navigate', (_event, url, responseCode) => {
    if (isInternalNavigation(url, config) && responseCode >= 400) showFailure(responseCode)
  })
  mainWindow.webContents.on('did-finish-load', () => {
    endLoading()
  })
  mainWindow.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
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
  const startupPresentation = smoke ? Promise.resolve() : presentStartup()
  if (smoke) {
    if (process.argv.includes('--smoke-notifications')) {
      const timeout = setTimeout(() => { closeFixture?.(); log('NOTIFICATION_SMOKE_TIMEOUT'); app.exit(1) }, 15000)
      const verified = new Promise<void>((resolve, reject) => {
        mainWindow!.webContents.on('page-title-updated', (_event, title) => {
          if (title === 'BRIDGE_OK') resolve()
          if (title.startsWith('BRIDGE_FAIL:')) reject(new Error(title))
        })
      })
      await mainWindow.loadURL(config.siteUrl)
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
        loadSite, hasLoading: () => Boolean(loadingView), saveWindow, preferencesFile
      })
      clearTimeout(timeout)
      app.quit()
      return
    }
    const dingLogin = process.argv.includes('--smoke-dingtalk')
    const online = dingLogin || process.argv.includes('--smoke-site')
    const timeout = setTimeout(() => { log('SMOKE_TIMEOUT'); app.exit(1) }, 45000)
    await mainWindow.loadURL(online ? config.siteUrl : 'desktop://home/')
    if (dingLogin) {
      const contents = mainWindow.webContents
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
    const result = await mainWindow.webContents.executeJavaScript('({ title: document.title, url: location.href, node: typeof require, isolated: typeof process })')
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
  mainWindow.show()
  if (config.webVersionUrl) {
    await checkWebVersion()
    versionTimer = setInterval(() => void checkWebVersion(), config.webVersionIntervalSeconds * 1000)
    versionTimer.unref()
  }
  setupUpdater()
  void completeStartup(startupPresentation).catch(startupFailure)
}
function startupFailure(error: unknown): void {
  log(String(error))
  if (!smoke) dialog.showErrorBox('客户端启动失败', String(error))
  app.exit(1)
}
function startSingleInstance(): void {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  app.on('second-instance', showMain)
  app.on('before-quit', () => { quitting = true; dmgAbort?.abort(); dmgNotice?.close(); updateNotice?.close(); resetNotificationContext(null); saveWindow(); if (saveTimer) clearTimeout(saveTimer); if (startupTimer) clearInterval(startupTimer); if (startupDelay) clearTimeout(startupDelay); hideWorkspaceNavigation(); endLoading(); if (versionTimer) clearInterval(versionTimer); if (shellTimer) clearInterval(shellTimer); tray?.destroy() })
  app.on('window-all-closed', () => { if (!tray) app.quit() })
  app.on('activate', showMain)
  void app.whenReady().then(start).catch(startupFailure)
}
if (process.platform === 'darwin' && app.isPackaged) {
  // Gate installation before taking the profile lock or creating any business window.
  void app.whenReady().then(async () => {
    const result = await enforceMacInstallLocation({
      platform: process.platform, packaged: app.isPackaged,
      inApplications: () => app.isInApplicationsFolder(),
      askMove: async () => {
        const answer = await dialog.showMessageBox({
          type: 'question', title: BRAND.name, message: `请先将 ${BRAND.name} 安装到“应用程序”`,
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
      showFailure: async message => { await dialog.showMessageBox({ type: 'warning', title: BRAND.name, message: '需要先完成安装', detail: message, buttons: ['退出'] }) }
    })
    if (result === 'continue') startSingleInstance()
    else if (result === 'exit') app.quit()
  }).catch(startupFailure)
} else startSingleInstance()
