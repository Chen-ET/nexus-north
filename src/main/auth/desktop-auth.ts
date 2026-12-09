import { app, net, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** 桌面端登录会话，令牌由 desktop-api 签发。 */
export interface DesktopSession {
  accessToken: string
  refreshToken: string
  /** 服务端返回的过期时间：ISO 字符串或 LocalDateTime 序列化后的毫秒时间戳。 */
  expiresTime: string | number
  userId: number
  username?: string
  nickname?: string
  avatar?: string
}

export interface DesktopApiConfig {
  baseUrl: string
  tenantId: string
}

export interface LoginInput {
  username: string
  password: string
  captchaVerification?: string
}

export interface DeviceInfo {
  deviceId: string
  deviceName: string
  platform: string
  clientVersion: string
}

/** 距离过期不足该时长时提前刷新，避免请求途中过期。 */
const REFRESH_THRESHOLD_MS = 10 * 60 * 1000
/** web-storage-cache 的远期过期时间（9999-12-31），与 Web 端一致。 */
const FAR_FUTURE = 253402271999000

function toEpochMillis(value: string | number): number {
  if (typeof value === 'number') return value
  const text = value.trim()
  if (/^\d{10,16}$/.test(text)) {
    const numeric = Number(text)
    return numeric < 1e12 ? numeric * 1000 : numeric
  }
  return Date.parse(text)
}

export function shouldRefresh(expiresTime: string | number, now = Date.now(), thresholdMs = REFRESH_THRESHOLD_MS): boolean {
  const expiresAt = toEpochMillis(expiresTime)
  if (!Number.isFinite(expiresAt)) return true
  return expiresAt - now <= thresholdMs
}

function storageWrapper(value: string): string {
  return `JSON.stringify({c:Date.now(),e:${FAR_FUTURE},v:${JSON.stringify(JSON.stringify(value))}})`
}

/**
 * 把桌面端登录得到的令牌写入内嵌 Web 的 localStorage。
 * Web 使用 web-storage-cache，值格式为 `{c,e,v}`，v 是再序列化一次的原值。
 */
export function buildSeedScript(session: DesktopSession, tenantId: string): string {
  return `(() => { try {
    localStorage.setItem('ACCESS_TOKEN', ${storageWrapper(session.accessToken)})
    localStorage.setItem('REFRESH_TOKEN', ${storageWrapper(session.refreshToken)})
    localStorage.setItem('tenantId', ${storageWrapper(tenantId)})
    return true
  } catch (error) { return false } })()`
}

/** 退出登录时清掉 Web 的令牌与用户缓存，避免下次进入工作台仍是旧账号。 */
export const CLEAR_WEB_SESSION_SCRIPT = `(() => { try {
  for (const key of ['ACCESS_TOKEN', 'REFRESH_TOKEN', 'user', 'roleRouters']) localStorage.removeItem(key)
  return true
} catch (error) { return false } })()`

interface ApiEnvelope<T> {
  code?: number
  msg?: string
  data?: T
}

interface LoginData {
  userId?: number
  accessToken?: string
  refreshToken?: string
  expiresTime?: string | number
  username?: string
  nickname?: string
  avatar?: string
}

function toSession(data: LoginData | undefined): DesktopSession {
  if (!data || !data.accessToken || !data.refreshToken || !data.userId) throw new Error('登录返回数据不完整')
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    expiresTime: data.expiresTime || new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    userId: data.userId,
    username: data.username,
    nickname: data.nickname,
    avatar: data.avatar
  }
}

async function request<T>(config: DesktopApiConfig, pathname: string, init: RequestInit): Promise<T> {
  const url = new URL(pathname, config.baseUrl).href
  const response = await net.fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'tenant-id': config.tenantId, ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error(`服务返回 ${response.status}`)
  const body = await response.json() as ApiEnvelope<T>
  if (body.code !== 0) throw new Error(body.msg || '请求失败')
  return body.data as T
}

export async function loginRequest(config: DesktopApiConfig, input: LoginInput, device: DeviceInfo): Promise<DesktopSession> {
  const data = await request<LoginData>(config, '/desktop-api/system/auth/login', {
    method: 'POST',
    body: JSON.stringify({ ...input, ...device })
  })
  return toSession(data)
}

export async function refreshRequest(config: DesktopApiConfig, refreshToken: string): Promise<DesktopSession> {
  const data = await request<LoginData>(config, `/desktop-api/system/auth/refresh-token?refreshToken=${encodeURIComponent(refreshToken)}`, {
    method: 'POST'
  })
  return toSession(data)
}

export interface DesktopProfile {
  id?: number
  username?: string
  nickname?: string
  avatar?: string
  deptId?: number
  deptName?: string
  mobile?: string
  email?: string
  status?: number
}

export interface DingAccount {
  userId: number
  username?: string
  nickname?: string
  name?: string
  deptName?: string
  remark?: string
}

export interface DingLoginResult {
  session?: DesktopSession
  ticket?: string
  accounts?: DingAccount[]
}

interface DingLoginData extends LoginData {
  ticket?: string
  accounts?: DingAccount[]
}

export async function dingLoginRequest(config: DesktopApiConfig, code: string): Promise<DingLoginResult> {
  const data = await request<DingLoginData>(config, `/desktop-api/system/auth/ding-login?code=${encodeURIComponent(code)}`, { method: 'GET' })
  if (!data.accessToken && data.ticket) {
    return { ticket: data.ticket, accounts: Array.isArray(data.accounts) ? data.accounts : [] }
  }
  return { session: toSession(data) }
}

export async function dingSelectAccountRequest(config: DesktopApiConfig, ticket: string, userId: number): Promise<DesktopSession> {
  const data = await request<LoginData>(config, '/desktop-api/system/auth/ding-login/select-account', {
    method: 'POST', body: JSON.stringify({ ticket, userId })
  })
  return toSession(data)
}

/** 用当前令牌读取服务端真实用户资料，账号弹窗与标题栏都以此为准。 */
export async function profileRequest(config: DesktopApiConfig, accessToken: string): Promise<DesktopProfile> {
  return request<DesktopProfile>(config, '/desktop-api/system/auth/profile', {
    method: 'GET', headers: { Authorization: `Bearer ${accessToken}` }
  })
}

export async function logoutRequest(config: DesktopApiConfig, accessToken: string): Promise<void> {
  await request<boolean>(config, '/desktop-api/system/auth/logout', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }
  })
}

/** 令牌持久化：优先使用系统安全存储（Windows DPAPI / macOS Keychain），不可用时退回明文并记录。 */
export class SessionStore {
  private readonly file: string

  constructor(directory = app.getPath('userData')) {
    this.file = path.join(directory, 'desktop-session.bin')
  }

  /** 是否存在本机会话文件；用于启动时决定是否先展示“自动登录中”。 */
  hasStored(): boolean {
    return existsSync(this.file)
  }

  async read(): Promise<DesktopSession | null> {
    try {
      if (!existsSync(this.file)) return null
      const raw = readFileSync(this.file, 'utf8')
      const json = raw.startsWith('enc:')
        ? (await safeStorage.decryptStringAsync(Buffer.from(raw.slice(4), 'base64'))).result
        : raw
      const parsed = JSON.parse(json) as DesktopSession
      if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.userId) return null
      return parsed
    } catch {
      return null
    }
  }

  async write(session: DesktopSession): Promise<void> {
    mkdirSync(path.dirname(this.file), { recursive: true })
    const json = JSON.stringify(session)
    const available = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
      ? await safeStorage.isAsyncEncryptionAvailable()
      : safeStorage.isEncryptionAvailable()
    const payload = available
      ? `enc:${(await safeStorage.encryptStringAsync(json)).toString('base64')}`
      : json
    writeFileSync(`${this.file}.tmp`, payload, 'utf8')
    renameSync(`${this.file}.tmp`, this.file)
  }

  clear(): void {
    try { rmSync(this.file, { force: true }) } catch { /* 文件不存在时忽略 */ }
  }
}