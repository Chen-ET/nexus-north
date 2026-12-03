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
}
export function readPreferences(file: string): Preferences {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const preferences: Preferences = {}
    if (typeof raw.desktopNotificationsEnabled === 'boolean') preferences.desktopNotificationsEnabled = raw.desktopNotificationsEnabled
    if (raw.closeBehavior === 'tray' || raw.closeBehavior === 'exit') preferences.closeBehavior = raw.closeBehavior
    if (raw.updateSourceMode === 'auto' || raw.updateSourceMode === 'manual') preferences.updateSourceMode = raw.updateSourceMode
    if (typeof raw.updateSourceId === 'string' && /^[a-z0-9-]{1,40}$/.test(raw.updateSourceId)) preferences.updateSourceId = raw.updateSourceId
    const b = raw.window?.bounds
    if (b && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k])) && b.width > 0 && b.height > 0) {
      preferences.window = { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: raw.window.maximized === true }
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
