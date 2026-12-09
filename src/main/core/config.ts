import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
const updateSource = JSON.parse(readFileSync(path.join(__dirname, '..', '..', '..', 'config', 'update-source.json'), 'utf8')) as { feedUrl: string }

export interface DesktopConfig {
  siteUrl: string
  allowedOrigins: string[]
  authOrigins: string[]
  closeToTray: boolean
  webVersionUrl: string
  webVersionIntervalSeconds: number
  shellUpdateUrl: string
  /** desktop-api 使用的租户编号，缺省为 1。 */
  tenantId: string
  /** 钉钉扫码登录参数，缺省与 Web 端生产配置一致。 */
  dingTalk: DingTalkConfig
  /** 客服工单页面路径，快捷功能悬浮窗使用。 */
  ticketComposePath: string
  /** Web 接口前缀，工单检索直接调用后台接口时使用；生产为 /prod-api。 */
  webApiPath: string
}

export interface DingTalkConfig {
  clientId: string
  corpId: string
  redirectUri: string
  scope: string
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
  const tenantId = typeof value.tenantId === 'string' || typeof value.tenantId === 'number' ? String(value.tenantId).trim() : '1'
  if (!/^\d{1,18}$/.test(tenantId)) throw new Error('tenantId 必须是数字')
  const dingTalk = parseDingTalk(value.dingTalk, allowLocal)
  const ticketComposePath = typeof value.ticketComposePath === 'string' && value.ticketComposePath.trim()
    ? value.ticketComposePath.trim()
    : '/desktop/ticket-compose'
  if (!/^\/[A-Za-z0-9/_-]{2,120}$/.test(ticketComposePath)) throw new Error('ticketComposePath 必须是以 / 开头的路径')
  const webApiPath = typeof value.webApiPath === 'string' && value.webApiPath.trim()
    ? value.webApiPath.trim().replace(/\/+$/, '')
    : site.protocol === 'http:' ? '/admin-api' : '/prod-api'
  if (!/^\/[A-Za-z0-9/_-]{1,120}$/.test(webApiPath)) throw new Error('webApiPath 必须是以 / 开头的路径')
  return {
    siteUrl: site.href, allowedOrigins, authOrigins, closeToTray: value.closeToTray !== false,
    webVersionUrl, webVersionIntervalSeconds: interval, shellUpdateUrl, tenantId, dingTalk, ticketComposePath, webApiPath
  }
}

const DEFAULT_DINGTALK: DingTalkConfig = {
  clientId: 'dingt9jxauvqgbtn2ezq',
  corpId: 'ding2e65d81b2ee32357',
  redirectUri: 'https://yibeishipinkeji.xyz/social-login?type=ding&redirect=/index',
  scope: 'openid corpid'
}

export function parseDingTalk(raw: unknown, allowLocal = false): DingTalkConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const text = (key: keyof DingTalkConfig): string =>
    typeof value[key] === 'string' && String(value[key]).trim() ? String(value[key]).trim() : DEFAULT_DINGTALK[key]
  const clientId = text('clientId')
  const corpId = text('corpId')
  if (!/^[A-Za-z0-9]{6,64}$/.test(clientId)) throw new Error('dingTalk.clientId 格式不正确')
  if (!/^[A-Za-z0-9]{6,64}$/.test(corpId)) throw new Error('dingTalk.corpId 格式不正确')
  const redirect = secureUrl(text('redirectUri'), allowLocal)
  const scope = text('scope')
  if (!scope) throw new Error('dingTalk.scope 不能为空')
  return { clientId, corpId, redirectUri: redirect.href, scope }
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
