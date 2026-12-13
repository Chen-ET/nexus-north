import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import path from 'node:path'
export interface Rect { x: number; y: number; width: number; height: number }
export interface WindowState { bounds: Rect; maximized: boolean }
export type CloseBehavior = 'tray' | 'exit'
export type UpdateSourceMode = 'auto' | 'manual'
export interface Preferences {
  window?: WindowState
  closeBehavior?: CloseBehavior
  desktopNotificationsEnabled?: boolean
  updateSourceMode?: UpdateSourceMode
  updateSourceId?: string
  /** 客服工单连续录入悬浮窗的位置与尺寸。 */
  ticketComposeWindow?: WindowState
  /** 工单悬浮窗是否置顶，缺省为 true。 */
  ticketComposePinned?: boolean
  /** 工单创建成功后是否留在窗口继续新建，缺省 true。 */
  ticketComposeContinuous?: boolean
  /** 工单悬浮球位置（贴边后保存）。 */
  ticketBubblePosition?: { x: number; y: number }
  /** 桌面端设备唯一标识，用于登录审计。 */
  deviceId?: string
  /** 上次登录账号，登录窗口预填用；不保存密码。 */
  loginUsername?: string
  /** 用户选择“忽略此版本”的客户端版本；出现更新版本时仍会提醒。 */
  ignoredUpdateVersion?: string
  /** 是否按间隔自动检查 Web 更新；缺省关闭，只保留手动检查。 */
  webAutoCheckEnabled?: boolean
}
export function readPreferences(file: string): Preferences {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const preferences: Preferences = {}
    if (typeof raw.desktopNotificationsEnabled === 'boolean') preferences.desktopNotificationsEnabled = raw.desktopNotificationsEnabled
    if (raw.closeBehavior === 'tray' || raw.closeBehavior === 'exit') preferences.closeBehavior = raw.closeBehavior
    if (raw.updateSourceMode === 'auto' || raw.updateSourceMode === 'manual') preferences.updateSourceMode = raw.updateSourceMode
    if (typeof raw.updateSourceId === 'string' && /^[a-z0-9-]{1,40}$/.test(raw.updateSourceId)) preferences.updateSourceId = raw.updateSourceId
    if (typeof raw.ignoredUpdateVersion === 'string' && /^\d{1,6}(\.\d{1,6}){1,3}(-[0-9A-Za-z.-]{1,20})?$/.test(raw.ignoredUpdateVersion)) preferences.ignoredUpdateVersion = raw.ignoredUpdateVersion
    if (typeof raw.webAutoCheckEnabled === 'boolean') preferences.webAutoCheckEnabled = raw.webAutoCheckEnabled
    const b = raw.window?.bounds
    if (b && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k])) && b.width > 0 && b.height > 0) {
      preferences.window = { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: raw.window.maximized === true }
    }
    if (typeof raw.ticketComposeContinuous === 'boolean') preferences.ticketComposeContinuous = raw.ticketComposeContinuous
    const bubble = raw.ticketBubblePosition
    if (bubble && Number.isFinite(bubble.x) && Number.isFinite(bubble.y)) {
      preferences.ticketBubblePosition = { x: Number(bubble.x), y: Number(bubble.y) }
    }
    if (typeof raw.ticketComposePinned === 'boolean') preferences.ticketComposePinned = raw.ticketComposePinned
    if (typeof raw.deviceId === 'string' && /^[0-9a-fA-F-]{8,64}$/.test(raw.deviceId)) preferences.deviceId = raw.deviceId
    if (typeof raw.loginUsername === 'string' && /^[a-zA-Z0-9]{1,30}$/.test(raw.loginUsername)) preferences.loginUsername = raw.loginUsername
    const ticketBounds = raw.ticketComposeWindow?.bounds
    if (ticketBounds && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(ticketBounds[k])) && ticketBounds.width > 0 && ticketBounds.height > 0) {
      preferences.ticketComposeWindow = { bounds: { x: ticketBounds.x, y: ticketBounds.y, width: ticketBounds.width, height: ticketBounds.height }, maximized: false }
    }
    return preferences
  } catch { return {} }
}
export function writePreferences(file: string, preferences: Preferences): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, JSON.stringify(preferences, null, 2), 'utf8')
  renameSync(`${file}.tmp`, file)
}
export function restoreBounds(saved: Rect | undefined, displays: Rect[], primary: Rect): Rect {
  let area = primary
  if (saved) {
    const match = displays.find(d => saved.x < d.x + d.width - 100 && saved.x + saved.width > d.x + 100 && saved.y >= d.y && saved.y < d.y + d.height - 40)
    if (match) area = match
  }
  const width = Math.round(Math.min(area.width, Math.max(Math.min(1000, area.width), saved?.width ?? 1440)))
  const height = Math.round(Math.min(area.height, Math.max(Math.min(680, area.height), saved?.height ?? 960)))
  return {
    width, height,
    x: Math.round(Math.max(area.x, Math.min(saved?.x ?? area.x + (area.width - width) / 2, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(saved?.y ?? area.y + (area.height - height) / 2, area.y + area.height - height)))
  }
}
export function closeAction(preference: CloseBehavior | undefined, trayAvailable: boolean): CloseBehavior | 'ask' {
  if (!trayAvailable) return 'exit'
  return preference ?? 'ask'
}
