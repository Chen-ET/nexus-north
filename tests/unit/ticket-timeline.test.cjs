const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  fetchTicketTimeline,
  mapTimelineEvent,
  normalizeTimelineReason,
  parseTicketTimelinePayload,
  ticketEventLabel
} = require('../../dist/main/features/ticket-timeline.js')

test('事件类型与状态原因转成中文展示文案', () => {
  assert.equal(ticketEventLabel('CREATED'), '工单已创建')
  assert.equal(ticketEventLabel('STATUS_CHANGED'), '状态已变更')
  assert.equal(ticketEventLabel('UNKNOWN_TYPE'), 'UNKNOWN_TYPE')
  assert.equal(ticketEventLabel(undefined), '处理记录')
  assert.equal(normalizeTimelineReason('NEW -> IN_PROGRESS'), '新建 → 处理中')
  assert.equal(normalizeTimelineReason('已分配处理'), '已分配处理')
})

test('时间线事件映射时间、标题和原因', () => {
  const item = mapTimelineEvent({
    id: 11,
    eventType: 'STATUS_CHANGED',
    eventTitle: '状态已变更',
    reason: 'IN_PROGRESS -> RESOLVED',
    eventTime: 1796976000000
  })
  assert.equal(item.id, '11')
  assert.match(item.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(item.title, '状态已变更')
  assert.equal(item.content, '处理中 → 已完成')
  assert.equal(mapTimelineEvent({ eventType: 'CREATED', eventTime: 1796976000000 }).title, '工单已创建')
  assert.equal(mapTimelineEvent({}), null)
})

test('解析时间线响应并按时间倒序', () => {
  const parsed = parseTicketTimelinePayload({
    code: 0,
    data: [
      { id: 1, eventType: 'CREATED', eventTime: 1000 },
      { id: 2, eventType: 'STATUS_CHANGED', reason: 'NEW -> IN_PROGRESS', eventTime: 2000 }
    ]
  })
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.items.map(item => item.id), ['2', '1'])
  assert.equal(parseTicketTimelinePayload({ code: 403, msg: '无权限' }).ok, false)
  assert.equal(parseTicketTimelinePayload({ code: 0, data: null }).ok, false)
})

function response(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
  })
}

test('按工单 ID 拉取时间线，携带登录令牌和租户', async () => {
  let calledUrl = ''
  let calledHeaders = {}
  const outcome = await fetchTicketTimeline({
    apiBaseUrl: 'https://work.example.com/prod-api',
    ticketId: 7,
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: (url, init) => {
      calledUrl = url
      calledHeaders = init.headers
      return response({ code: 0, data: [{ id: 1, eventType: 'CREATED', eventTime: 1000 }] })
    }
  })
  assert.equal(calledUrl, 'https://work.example.com/prod-api/customer-service/tickets/7/timeline')
  assert.equal(calledHeaders.Authorization, 'Bearer token')
  assert.equal(calledHeaders['tenant-id'], '1')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.items.length, 1)
})

test('时间线接口失败与非法工单编号给出可读提示', async () => {
  const unauthorized = await fetchTicketTimeline({
    apiBaseUrl: 'https://work.example.com/prod-api',
    ticketId: 7,
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: () => response({}, 401)
  })
  assert.equal(unauthorized.code, 'UNAUTHENTICATED')
  const invalid = await fetchTicketTimeline({
    apiBaseUrl: 'https://work.example.com/prod-api',
    ticketId: 0,
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: () => response({})
  })
  assert.equal(invalid.code, 'INVALID')
})