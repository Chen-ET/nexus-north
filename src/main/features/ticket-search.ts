/**
 * 工单检索：按订单号或运单号查询历史客服工单。
 *
 * 客服在新建工单前先搜一下，确认这个订单/运单的问题是否已经登记过。
 * 订单号是包含匹配、运单号是精确匹配，后端分两个参数；这里并行请求后合并去重。
 */

export const TICKET_SEARCH_PAGE_SIZE = 8
const MAX_KEYWORD_LENGTH = 64
const MAX_RESPONSE_TEXT = 200
const REQUEST_TIMEOUT_MS = 12_000

export type TicketStatusTone = 'new' | 'active' | 'waiting' | 'done' | 'unknown'
/** 自动化/协同信息只表达业务结果，用独立色调，不沿用工单状态。 */
export type TicketMetaTone = 'success' | 'warning' | 'danger' | 'info' | 'active' | 'neutral'

export interface TicketSearchItem {
  id: number
  ticketNo: string
  title: string
  description: string
  solution: string
  status: string
  statusLabel: string
  statusTone: TicketStatusTone
  /** 统一成 `YYYY-MM-DD HH:mm`，取不到时为空字符串。 */
  createTime: string
  /** 自动化任务摘要：状态、回执单号、是否需要关注、回执时间。 */
  automationStatus: string
  automationStatusText: string
  automationOrderNo: string
  automationNeedsAttention: boolean
  automationAckedAt: string
  automationTone: TicketMetaTone
  /** 协同进度摘要：运单轨迹、仓库任务或售后群等。 */
  collaborationState: string
  collaborationStatusText: string
  collaborationSummary: string
  collaborationSource: string
  collaborationTime: string
  collaborationTone: TicketMetaTone
  /** 处理时间线入口详情：事件列表按时间倒序展示。 */
  timeline: TicketTimelineItem[]
}

export interface TicketTimelineItem {
  id: string
  time: string
  title: string
  content: string
}

export interface TicketSearchSuccess {
  ok: true
  keyword: string
  items: TicketSearchItem[]
  /** 命中数量超过展示上限。 */
  truncated: boolean
  /** 订单号/运单号只查到一侧，结果可能不完整。 */
  partial: boolean
}

export interface TicketSearchFailure {
  ok: false
  code: 'INVALID' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'UNAVAILABLE' | 'ERROR'
  message: string
}

export type TicketSearchOutcome = TicketSearchSuccess | TicketSearchFailure

export interface TicketSearchRequest {
  apiBaseUrl: string
  keyword: string
  accessToken: string
  tenantId: string
  pageSize?: number
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>
}

const STATUS_META: Record<string, { label: string; tone: TicketStatusTone }> = {
  NEW: { label: '新建', tone: 'new' },
  ASSIGNED: { label: '已分配', tone: 'active' },
  IN_PROGRESS: { label: '处理中', tone: 'active' },
  WAITING_EXTERNAL: { label: '等待外部', tone: 'waiting' },
  WAITING_CUSTOMER: { label: '等待客户', tone: 'waiting' },
  PENDING_CONFIRMATION: { label: '待确认', tone: 'waiting' },
  RESOLVED: { label: '已完成', tone: 'done' },
  CLOSED: { label: '已关闭', tone: 'done' }
}

/** 与服务端 automationStatusText 对应的语义色；未知状态保持中性。 */
export function automationTone(status: unknown): TicketMetaTone {
  switch (typeof status === 'string' ? status.trim().toUpperCase() : '') {
    case 'CREATED': return 'success'
    case 'CANCELLED':
    case 'IGNORED': return 'info'
    case 'FAILED':
    case 'CREATE_UNCANCELLABLE': return 'danger'
    case 'WAIT_CREATE':
    case 'CANCELLING':
    case 'CREATED_IGNORED': return 'warning'
    default: return 'neutral'
  }
}

/** 协同状态色：待处理黄、处理中蓝、完成绿、失败红、取消灰。 */
export function collaborationTone(state: unknown): TicketMetaTone {
  switch (typeof state === 'string' ? state.trim().toUpperCase() : '') {
    case 'PENDING': return 'warning'
    case 'PROCESSING': return 'active'
    case 'DONE': return 'success'
    case 'FAILED': return 'danger'
    case 'CANCELLED': return 'info'
    case 'NONE': return 'neutral'
    default: return 'neutral'
  }
}

/** 去掉控制字符和首尾空白；过长或为空时视为无效。 */
export function normalizeTicketKeyword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const keyword = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ')
  if (!keyword || keyword.length > MAX_KEYWORD_LENGTH) return null
  return keyword
}

/** 构造工单分页接口地址；base 允许带部署前缀（如 /prod-api）。 */
export function buildTicketPageUrl(
  apiBaseUrl: string,
  field: 'orderNo' | 'waybillNo',
  keyword: string,
  pageSize = TICKET_SEARCH_PAGE_SIZE
): string {
  const base = apiBaseUrl.replace(/\/+$/, '')
  const url = new URL(`${base}/customer-service/tickets/page`)
  url.searchParams.set('pageNo', '1')
  url.searchParams.set('pageSize', String(clampPageSize(pageSize)))
  url.searchParams.set(field, keyword)
  return url.href
}

function clampPageSize(value: number): number {
  if (!Number.isFinite(value)) return TICKET_SEARCH_PAGE_SIZE
  return Math.max(1, Math.min(20, Math.trunc(value)))
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 兼容 `2026-12-08T10:20:30`、`2026-12-08 10:20:30`、数组和毫秒/秒时间戳。 */
export function normalizeTicketTime(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value < 1e12 ? value * 1000 : value)
    if (!Number.isNaN(date.getTime())) {
      const pad = (part: number) => String(part).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }
  }
  if (Array.isArray(value)) {
    const [year, month, day, hour, minute] = value as number[]
    if ([year, month, day].every(part => Number.isFinite(part))) {
      const pad = (part: number) => String(part).padStart(2, '0')
      return `${year}-${pad(month)}-${pad(day)} ${pad(hour || 0)}:${pad(minute || 0)}`
    }
    return ''
  }
  if (typeof value !== 'string') return ''
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}` : ''
}

export function mapTicketRow(raw: unknown): TicketSearchItem | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const numericId = Number(row.id)
  const id = Number.isFinite(numericId) && numericId > 0 ? Math.trunc(numericId) : 0
  const ticketNo = text(row.ticketNo, 64)
  if (!id && !ticketNo) return null
  const status = text(row.status, 32).toUpperCase()
  const meta = STATUS_META[status] ?? { label: status || '状态未知', tone: 'unknown' as const }
  const automationStatus = text(row.automationStatus, 32).toUpperCase()
  const collaborationState = text(row.collaborationState, 32).toUpperCase()
  return {
    id,
    ticketNo,
    title: text(row.title, MAX_RESPONSE_TEXT) || '未填写工单问题',
    description: text(row.description, MAX_RESPONSE_TEXT),
    solution: text(row.solution, MAX_RESPONSE_TEXT),
    status,
    statusLabel: meta.label,
    statusTone: meta.tone,
    createTime: normalizeTicketTime(row.createTime),
    automationStatus,
    automationStatusText: text(row.automationStatusText, 80) || automationStatus,
    automationOrderNo: text(row.automationOrderNo, 64),
    automationNeedsAttention: row.automationNeedsAttention === true || row.automationNeedsAttention === 'true',
    automationAckedAt: normalizeTicketTime(row.automationAckedAt),
    automationTone: automationTone(automationStatus),
    collaborationState,
    collaborationStatusText: text(row.collaborationStatusText, 80) || collaborationState,
    collaborationSummary: text(row.collaborationSummary, 160),
    collaborationSource: text(row.collaborationSource, 40),
    collaborationTime: normalizeTicketTime(row.collaborationTime),
    collaborationTone: collaborationTone(collaborationState),
    timeline: buildTimeline(row)
  }
}

/** 把时间线事件映射为可展示条目，服务端可能返回 events/timeline/history。 */
function buildTimeline(row: Record<string, unknown>): TicketTimelineItem[] {
  const rawList = Array.isArray(row.events) ? row.events
    : Array.isArray(row.timeline) ? row.timeline
      : Array.isArray(row.history) ? row.history
        : []
  const items: TicketTimelineItem[] = []
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue
    const event = raw as Record<string, unknown>
    const id = text(event.id, 64) || text(event.eventId, 64) || String(items.length)
    const time = normalizeTicketTime(event.time) || normalizeTicketTime(event.createTime) || normalizeTicketTime(event.createdAt)
    const title = text(event.title, 80) || text(event.eventType, 80) || text(event.type, 80) || text(event.name, 80)
    const content = text(event.content, MAX_RESPONSE_TEXT) || text(event.description, MAX_RESPONSE_TEXT) || text(event.remark, MAX_RESPONSE_TEXT) || text(event.detail, MAX_RESPONSE_TEXT)
    if (title || content) items.push({ id, time, title: title || '记录', content })
  }
  return items
}

export interface ParsedTicketPage {
  ok: true
  rows: unknown[]
  total: number
}

export interface FailedTicketPage {
  ok: false
  message: string
}

/** 解析后端统一响应 `{ code, msg, data: { list, total } }`，也兼容直接返回分页对象。 */
export function parseTicketPagePayload(raw: unknown): ParsedTicketPage | FailedTicketPage {
  if (!raw || typeof raw !== 'object') return { ok: false, message: '工单服务返回格式异常' }
  const body = raw as Record<string, unknown>
  if (typeof body.code === 'number' && body.code !== 0) {
    const message = text(body.msg, 120)
    return { ok: false, message: message || '工单服务返回异常' }
  }
  const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body
  if (!Array.isArray(data.list)) return { ok: false, message: '工单服务返回格式异常' }
  const total = Number(data.total)
  return { ok: true, rows: data.list, total: Number.isFinite(total) ? total : data.list.length }
}

/** 合并订单号与运单号两组结果：按工单去重、按创建时间倒序、只保留最近若干条。 */
export function mergeTicketRows(
  groups: unknown[][],
  limit = TICKET_SEARCH_PAGE_SIZE
): { items: TicketSearchItem[]; truncated: boolean } {
  const max = clampPageSize(limit)
  const byKey = new Map<string, TicketSearchItem>()
  for (const rows of groups) {
    for (const row of rows) {
      const item = mapTicketRow(row)
      if (!item) continue
      const key = item.id ? `id:${item.id}` : `no:${item.ticketNo}`
      if (!byKey.has(key)) byKey.set(key, item)
    }
  }
  const sorted = [...byKey.values()].sort((left, right) => {
    if (left.createTime && right.createTime && left.createTime !== right.createTime) {
      return right.createTime.localeCompare(left.createTime)
    }
    return right.id - left.id
  })
  return { items: sorted.slice(0, max), truncated: sorted.length > max }
}

function failure(code: TicketSearchFailure['code'], message: string): TicketSearchFailure {
  return { ok: false, code, message }
}

function httpFailure(status: number): TicketSearchFailure {
  if (status === 401) return failure('UNAUTHENTICATED', '登录状态已失效，请重新登录后再检索')
  if (status === 403) return failure('FORBIDDEN', '当前账号没有工单查询权限')
  if (status >= 500) return failure('UNAVAILABLE', '工单服务暂时不可用，请稍后重试')
  return failure('ERROR', `工单服务返回 HTTP ${status}`)
}

interface PageOutcome {
  ok: boolean
  rows: unknown[]
  total: number
  truncated: boolean
  error?: TicketSearchFailure
}

async function requestPage(
  fetchImpl: TicketSearchRequest['fetchImpl'],
  url: string,
  headers: Record<string, string>
): Promise<PageOutcome> {
  try {
    const response = await fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!response.ok) {
      return { ok: false, rows: [], total: 0, truncated: false, error: httpFailure(response.status) }
    }
    const parsed = parseTicketPagePayload(await response.json())
    if (!parsed.ok) {
      return { ok: false, rows: [], total: 0, truncated: false, error: failure('ERROR', parsed.message) }
    }
    return { ok: true, rows: parsed.rows, total: parsed.total, truncated: parsed.total > parsed.rows.length }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return {
      ok: false,
      rows: [],
      total: 0,
      truncated: false,
      error: timedOut
        ? failure('UNAVAILABLE', '检索超时，请检查网络后重试')
        : failure('ERROR', '无法连接工单服务，请检查网络后重试')
    }
  }
}

/**
 * 同时按订单号和运单号查询。任一侧成功都有结果；两侧都失败时优先返回登录/权限错误。
 */
export async function searchTickets(input: TicketSearchRequest): Promise<TicketSearchOutcome> {
  const keyword = normalizeTicketKeyword(input.keyword)
  if (!keyword) return failure('INVALID', '请输入订单号或运单号')
  if (!input.apiBaseUrl || !input.accessToken) return failure('UNAUTHENTICATED', '登录状态已失效，请重新登录后再检索')
  const pageSize = clampPageSize(input.pageSize ?? TICKET_SEARCH_PAGE_SIZE)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'tenant-id': input.tenantId,
    Authorization: `Bearer ${input.accessToken}`
  }
  const outcomes = await Promise.all([
    requestPage(input.fetchImpl, buildTicketPageUrl(input.apiBaseUrl, 'orderNo', keyword, pageSize), headers),
    requestPage(input.fetchImpl, buildTicketPageUrl(input.apiBaseUrl, 'waybillNo', keyword, pageSize), headers)
  ])
  const succeeded = outcomes.filter(outcome => outcome.ok)
  if (!succeeded.length) {
    const errors = outcomes.map(outcome => outcome.error).filter((error): error is TicketSearchFailure => Boolean(error))
    // 401 优先于 403：令牌整体失效时，不要让某个接口的权限提示掩盖重新登录。
    const rank: Record<TicketSearchFailure['code'], number> = { UNAUTHENTICATED: 0, FORBIDDEN: 1, UNAVAILABLE: 2, ERROR: 3, INVALID: 4 }
    const prioritized = [...errors].sort((left, right) => rank[left.code] - rank[right.code])[0]
    return prioritized ?? failure('ERROR', '检索失败，请稍后重试')
  }
  const merged = mergeTicketRows(succeeded.map(outcome => outcome.rows), pageSize)
  return {
    ok: true,
    keyword,
    items: merged.items,
    truncated: merged.truncated || succeeded.some(outcome => outcome.truncated),
    partial: succeeded.length !== outcomes.length
  }
}
