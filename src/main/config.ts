import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
const updateSource = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'config', 'update-source.json'), 'utf8')) as { feedUrl: string }

export interface DesktopConfig {
  siteUrl: string
  allowedOrigins: string[]
  authOrigins: string[]
  closeToTray: boolean
  webVersionUrl: string
  webVersionIntervalSeconds: number
  shellUpdateUrl: string
}

export function secureUrl(value: string, allowLocal = false): URL {
  const url = new URL(value)
  const local = allowLocal && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password) {
    throw new Error('地址必须使用 HTTPS；开发模式仅额外允许本机 HTTP，且不能包含用户名或密码。')
  }
  return url
}

export function parseConfig(raw: unknown, allowLocal = false): DesktopConfig {
  if (!raw || typeof raw !== 'object') throw new Error('配置必须是 JSON 对象')
  const value = raw as Record<string, unknown>
  if (typeof value.siteUrl !== 'string') throw new Error('缺少 siteUrl')
  const site = secureUrl(value.siteUrl, allowLocal)
  const origins = value.allowedOrigins ?? []
  if (!Array.isArray(origins) || origins.some(item => typeof item !== 'string')) throw new Error('allowedOrigins 必须是地址数组')
  const allowedOrigins = [...new Set([site.origin, ...origins.map(item => secureUrl(item, allowLocal).origin)])]
  const auth = value.authOrigins ?? []
  if (!Array.isArray(auth) || auth.some(item => typeof item !== 'string')) throw new Error('authOrigins 必须是 HTTPS 来源数组')
  const authOrigins = [...new Set(auth.map(item => secureUrl(item).origin))]
  const webVersionUrl = typeof value.webVersionUrl === 'string' ? value.webVersionUrl : ''
  if (webVersionUrl && secureUrl(webVersionUrl, allowLocal).origin !== site.origin) throw new Error('webVersionUrl 必须与站点同源')
  const shellUpdateUrl = typeof value.shellUpdateUrl === 'string' ? value.shellUpdateUrl : updateSource.feedUrl
  if (shellUpdateUrl) secureUrl(shellUpdateUrl)
  const interval = Number(value.webVersionIntervalSeconds ?? 300)
  if (!Number.isFinite(interval) || interval < 60) throw new Error('版本检测间隔必须至少为 60 秒')
  return {
    siteUrl: site.href, allowedOrigins, authOrigins, closeToTray: value.closeToTray !== false,
    webVersionUrl, webVersionIntervalSeconds: interval, shellUpdateUrl
  }
}

export function loadConfig(defaultPath: string, overridePath?: string, siteOverride?: string, allowLocal = false): DesktopConfig {
  const defaults = JSON.parse(readFileSync(defaultPath, 'utf8'))
  const override = overridePath && existsSync(overridePath) ? JSON.parse(readFileSync(overridePath, 'utf8')) : {}
  return parseConfig({ ...defaults, ...override, ...(siteOverride ? { siteUrl: siteOverride } : {}) }, allowLocal)
}

export function isTrustedUrl(value: string, config: DesktopConfig): boolean {
  try { const url = new URL(value); return !url.username && !url.password && config.allowedOrigins.includes(url.origin) } catch { return false }
}

// Authorization providers may navigate inside the app, but do not gain site permissions.
export function isInternalNavigation(value: string, config: DesktopConfig): boolean {
  if (isTrustedUrl(value, config)) return true
  try {
    const url = secureUrl(value)
    return config.authOrigins.includes(url.origin)
  } catch { return false }
}

export function isExternalUrl(value: string): boolean {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password } catch { return false }
}
