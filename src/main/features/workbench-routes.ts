/** 首页“业务模块”允许进入的工作台路由白名单；不在列表里的地址一律回落到工作台首页。 */
export const WORKBENCH_ROUTES = [
  '/order/serviceReg/customer-service/tickets',
  '/order/allorders',
  '/order/refund',
  '/order/claims'
] as const

export type WorkbenchRoute = (typeof WORKBENCH_ROUTES)[number]

const allowed = new Set<string>(WORKBENCH_ROUTES)

export function isWorkbenchRoute(value: unknown): value is WorkbenchRoute {
  return typeof value === 'string' && allowed.has(value)
}

/** 与首页链接保持同一格式，便于单测和脚本生成。 */
export function buildWorkbenchAction(route: WorkbenchRoute): string {
  return `desktop://action/workspace?to=${encodeURIComponent(route)}`
}
