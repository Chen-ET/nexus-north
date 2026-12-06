/** 客服工单连续录入悬浮窗使用的地址与事件校验。 */
export const TICKET_COMPOSE_PATH = '/desktop/ticket-compose'
export const TICKET_COMPOSE_EMBED = 'create-ticket'
export const TICKET_COMPOSE_EVENT_TYPE = 'nuanyou:ticket-compose'

export type TicketComposeEventName = 'ready' | 'created' | 'closed'

export interface TicketComposeEvent {
  event: TicketComposeEventName
  ticketNo?: string
}

export function buildTicketComposeUrl(siteUrl: string, path = TICKET_COMPOSE_PATH): string {
  const url = new URL(path, siteUrl)
  url.searchParams.set('embed', TICKET_COMPOSE_EMBED)
  return url.href
}

export function parseTicketComposeEvent(raw: unknown): TicketComposeEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as { type?: unknown; event?: unknown; ticketNo?: unknown }
  if (data.type !== TICKET_COMPOSE_EVENT_TYPE) return null
  if (data.event !== 'ready' && data.event !== 'created' && data.event !== 'closed') return null
  const ticketNo = typeof data.ticketNo === 'string' && data.ticketNo.length <= 64 ? data.ticketNo : undefined
  return { event: data.event, ...(ticketNo ? { ticketNo } : {}) }
}