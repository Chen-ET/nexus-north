/**
 * Web 版本提示只对真正打开的工作台页面生效。
 * 公司首页（desktop://home/）、启动页和离线页没有可刷新的 Web 页面，
 * 这些场景只更新版本基线，不弹窗打断用户。
 */
export function isWorkspacePage(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}

export type WebUpdateScope = 'shell' | 'pages'

export interface WebVersionInfo {
  version: string
  /** shell：入口/公共代码变化，需要整页刷新；pages：仅部分页面变化。 */
  scope: WebUpdateScope
  /** scope=pages 时受影响的路径前缀；为空表示所有页面。 */
  routes: string[]
}

const MAX_VERSION = 200
const MAX_ROUTES = 40
const MAX_ROUTE_LENGTH = 200

/** 解析 /desktop-version.json：除 version 外，可选声明 scope 与 routes。 */
export function parseWebVersion(text: string): WebVersionInfo | null {
  if (typeof text !== 'string' || !text.trim() || text.length > 16384) return null
  try {
    const data = JSON.parse(text) as { version?: unknown; scope?: unknown; routes?: unknown }
    if (typeof data.version !== 'string') return null
    const version = data.version.trim()
    if (!version || version.length > MAX_VERSION) return null
    const scope: WebUpdateScope = data.scope === 'pages' ? 'pages' : 'shell'
    const routes: string[] = []
    if (Array.isArray(data.routes)) {
      for (const value of data.routes.slice(0, MAX_ROUTES)) {
        if (typeof value !== 'string') continue
        const route = value.trim()
        if (!route.startsWith('/') || route.length > MAX_ROUTE_LENGTH) continue
        if (!routes.includes(route)) routes.push(route)
      }
    }
    return { version, scope, routes }
  } catch {
    return null
  }
}

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed || '/'
}

/** 当前路径是否落在声明受影响的页面前缀内。 */
export function routeMatches(routes: string[], pathname: string): boolean {
  const current = normalizePath(pathname)
  return routes.some(route => {
    const target = normalizePath(route)
    return target === '/' || current === target || current.startsWith(`${target}/`)
  })
}

export interface WebPromptOptions {
  scope: WebUpdateScope
  routes: string[]
  pathname: string
}

/**
 * 是否提示刷新：
 * - 不在工作台或版本未变化：不提示；
 * - scope=shell（或未声明）：照常提示；
 * - scope=pages 且声明了 routes：只有当前页面受影响才提示，否则只更新基线，
 *   用户下次打开该页面时自然使用新版本。
 */
export function shouldPromptWebVersion(inWorkspace: boolean, changed: boolean, options?: WebPromptOptions): boolean {
  if (!inWorkspace || !changed) return false
  if (!options || options.scope !== 'pages') return true
  if (!options.routes.length) return true
  return routeMatches(options.routes, options.pathname)
}