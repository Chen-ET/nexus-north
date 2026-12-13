/** 工单处理时间线：检索结果里按需展开，点击时再请求详情时间线接口。 */
import { normalizeTicketTime } from './ticket-search'

const REQUEST_TIMEOUT_MS = 12_000
const MAX_TEXT = 240

export interface TicketTimelineItem {
  id: string
  time: string
  title: string
  content: string
}

export interface TicketTimelineSuccess {
  ok: true
  items: TicketTimelineItem[]
}

export interface TicketTimelineFailure {
  ok: false
  code: 'INVALID' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'UNAVAILABLE' | 'ERROR'
  message: string
}

export type TicketTimelineOutcome = TicketTimelineSuccess | TicketTimelineFailure

export interface TicketTimelineRequest {
  apiBaseUrl: string
  ticketId: number
  accessToken: string
  tenantId: string
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>
}

const EVENT_LABELS: Record<string, string> = {
  TICKET_UPDATED: '工单已编辑',
  CREATED: '工单已创建',
  STATUS_CHANGED: '状态已变更',
  ASSIGNED: '已分配处理',
  REASSIGNED: '已重新分配',
  UNASSIGNED: '已取消分配',
  CONVERSATION_ADDED: '已追加会话',
  COLLABORATION_TASK_ADDED: '已创建协同任务',
  ATTACHMENT_ADDED: '已添加附件',
  SLA_BREACHED: 'SLA 已超时',
  SERVICE_GROUP_PUSHED: '已推送售后群',
  SERVICE_GROUP_SKIPPED: '已跳过售后群推送',
  AUTOMATION_TASK_CREATED: '已生成自动化任务',
  AUTOMATION_TASK_ACKED: '自动化执行结果',
  AUTOMATION_TASK_REQUEUED: '自动化任务已重新排队',
  AUTOMATION_TASK_FAILED: '自动化任务入队失败'
}

const STATUS_LABELS: Record<string, string> = {
  NEW: '新建',
  ASSIGNED: '已分配',
  IN_PROGRESS: '处理中',
  WAITING_EXTERNAL: '等待外部',
  WAITING_CUSTOMER: '等待客户',
  PENDING_CONFIRMATION: '待确认',
  RESOLVED: '已完成',
  CLOSED: '已关闭'
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function idText(value: unknown, max: number): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value)).slice(0, max)
  return text(value, max)
}

export function ticketEventLabel(type: unknown): string {
  const code = typeof type === 'string' ? type.trim().toUpperCase() : ''
  return EVENT_LABELS[code] || code || '处理记录'
}

/** 状态变更原因里的状态码转中文，箭头统一成 →。 */
export function normalizeTimelineReason(value: unknown): string {
  const raw = text(value, MAX_TEXT)
  return raw
    .replace(/\b(NEW|ASSIGNED|IN_PROGRESS|WAITING_EXTERNAL|WAITING_CUSTOMER|PENDING_CONFIRMATION|RESOLVED|CLOSED)\b/g, code => STATUS_LABELS[code] || code)
    .replace(/\s*->\s*/g, ' → ')
}

export function mapTimelineEvent(raw: unknown): TicketTimelineItem | null {
  if (!raw || typeof raw !== 'object') return null
  const event = raw as Record<string, unknown>
  const id = idText(event.id, 64) || idText(event.eventId, 64)
  const time = normalizeTicketTime(event.eventTime) || normalizeTicketTime(event.createTime)
  const title = text(event.eventTitle, 80) || (event.eventType ? ticketEventLabel(event.eventType) : '')
  const content = normalizeTimelineReason(event.reason ?? event.eventContent ?? event.content)
  if (!title && !content) return null
  return { id: id || `${time}-${title}`.slice(0, 64), time, title: title || '处理记录', content }
}

export interface ParsedTimeline {
  ok: true
  items: TicketTimelineItem[]
}

export interface FailedTimeline {
  ok: false
  message: string
}

export function parseTicketTimelinePayload(raw: unknown): ParsedTimeline | FailedTimeline {
  if (!raw || typeof raw !== 'object') return { ok: false, message: '时间线返回格式异常' }
  const body = raw as Record<string, unknown>
  if (typeof body.code === 'number' && body.code !== 0) {
    return { ok: false, message: text(body.msg, 120) || '时间线返回异常' }
  }
  const list = Array.isArray(body.data) ? body.data : Array.isArray(raw) ? raw : null
  if (!list) return { ok: false, message: '时间线返回格式异常' }
  const items = list.map(mapTimelineEvent).filter((item): item is TicketTimelineItem => Boolean(item))
  items.sort((left, right) => {
    if (left.time && right.time && left.time !== right.time) return right.time.localeCompare(left.time)
    const leftId = Number(left.id)
    const rightId = Number(right.id)
    return Number.isFinite(leftId) && Number.isFinite(rightId) ? rightId - leftId : 0
  })
  return { ok: true, items }
}

function failure(code: TicketTimelineFailure['code'], message: string): TicketTimelineFailure {
  return { ok: false, code, message }
}

function httpFailure(status: number): TicketTimelineFailure {
  if (status === 401) return failure('UNAUTHENTICATED', '登录状态已失效，请重新登录后再查看')
  if (status === 403) return failure('FORBIDDEN', '当前账号没有工单查询权限')
  if (status >= 500) return failure('UNAVAILABLE', '时间线服务暂时不可用，请稍后重试')
  return failure('ERROR', `时间线服务返回 HTTP ${status}`)
}

export async function fetchTicketTimeline(input: TicketTimelineRequest): Promise<TicketTimelineOutcome> {
  const ticketId = Number.isFinite(input.ticketId) ? Math.trunc(input.ticketId) : 0
  if (ticketId <= 0) return failure('INVALID', '工单编号无效')
  if (!input.apiBaseUrl || !input.accessToken) return failure('UNAUTHENTICATED', '登录状态已失效，请重新登录后再查看')
  const base = input.apiBaseUrl.replace(/\/+$/, '')
  const url = `${base}/customer-service/tickets/${ticketId}/timeline`
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'tenant-id': input.tenantId,
    Authorization: `Bearer ${input.accessToken}`
  }
  try {
    const response = await input.fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!response.ok) return httpFailure(response.status)
    const parsed = parseTicketTimelinePayload(await response.json())
    if (!parsed.ok) return failure('ERROR', parsed.message)
    return { ok: true, items: parsed.items }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return timedOut
      ? failure('UNAVAILABLE', '时间线加载超时，请稍后重试')
      : failure('ERROR', '无法连接时间线服务，请检查网络后重试')
  }
}