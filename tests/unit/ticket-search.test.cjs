const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  automationTone,
  buildTicketPageUrl,
  collaborationTone,
  mapTicketRow,
  mergeTicketRows,
  normalizeTicketKeyword,
  normalizeTicketTime,
  parseTicketPagePayload,
  searchTickets
} = require('../../dist/main/features/ticket-search.js')

test('单号只保留有效字符并限制长度', () => {
  assert.equal(normalizeTicketKeyword('  SF1234567890  '), 'SF1234567890')
  assert.equal(normalizeTicketKeyword(' 20001\n\t 3366 '), '20001 3366')
  assert.equal(normalizeTicketKeyword(''), null)
  assert.equal(normalizeTicketKeyword('   '), null)
  assert.equal(normalizeTicketKeyword('x'.repeat(65)), null)
  assert.equal(normalizeTicketKeyword(123), null)
})

test('订单号与运单号分别查询，保留部署前缀并编码关键词', () => {
  assert.equal(
    buildTicketPageUrl('https://work.example.com/prod-api', 'orderNo', 'SF 123/45'),
    'https://work.example.com/prod-api/customer-service/tickets/page?pageNo=1&pageSize=8&orderNo=SF+123%2F45'
  )
  assert.equal(
    buildTicketPageUrl('https://work.example.com/prod-api/', 'waybillNo', 'SF123', 99),
    'https://work.example.com/prod-api/customer-service/tickets/page?pageNo=1&pageSize=20&waybillNo=SF123'
  )
})

test('时间兼容本地时间字符串、ISO、数组与毫秒/秒时间戳', () => {
  assert.equal(normalizeTicketTime('2026-12-08 10:20:30'), '2026-12-08 10:20')
  assert.equal(normalizeTicketTime('2026-12-08T10:20:30.123'), '2026-12-08 10:20')
  assert.equal(normalizeTicketTime([2026, 12, 8, 10, 20, 30]), '2026-12-08 10:20')
  assert.equal(normalizeTicketTime([2026]), '')
  assert.equal(normalizeTicketTime('not-a-time'), '')
  assert.equal(normalizeTicketTime(null), '')
  assert.match(normalizeTicketTime(Date.now()), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.match(normalizeTicketTime(Math.floor(Date.now() / 1000)), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
})

test('工单行映射状态名称与轻量字段，无 id 但有工单号也保留', () => {
  const item = mapTicketRow({
    id: 7,
    ticketNo: 'CS-20261208-001',
    title: '商品破损',
    description: '客户反馈外箱破损',
    status: 'IN_PROGRESS',
    createTime: '2026-12-08 10:20:30'
  })
  assert.deepEqual(item, {
    id: 7,
    ticketNo: 'CS-20261208-001',
    title: '商品破损',
    description: '客户反馈外箱破损',
    solution: '',
    status: 'IN_PROGRESS',
    statusLabel: '处理中',
    statusTone: 'active',
    createTime: '2026-12-08 10:20',
    automationStatus: '',
    automationStatusText: '',
    automationOrderNo: '',
    automationNeedsAttention: false,
    automationAckedAt: '',
    automationTone: 'neutral',
    collaborationState: '',
    collaborationStatusText: '',
    collaborationSummary: '',
    collaborationSource: '',
    collaborationTime: '',
    collaborationTone: 'neutral'
  })
  assert.equal(mapTicketRow({ ticketNo: 'CS-2' }).id, 0)
  assert.equal(mapTicketRow({ id: 1 }).ticketNo, '')
  assert.equal(mapTicketRow({ id: 1 }).title, '未填写工单问题')
  assert.equal(mapTicketRow({ desc: 'x' }), null)
  assert.equal(mapTicketRow({ id: 1, status: 'UNKNOWN' }).statusLabel, 'UNKNOWN')
})

test('自动化与协同字段映射为可展示的状态、单号、摘要与时间', () => {
  const item = mapTicketRow({
    id: 7,
    ticketNo: 'CS-20261211-001',
    status: 'PENDING_CONFIRMATION',
    description: '少配件',
    solution: '补发',
    automationType: 'RESHIP',
    automationStatus: 'CREATED',
    automationStatusText: '已建单',
    automationOrderNo: 'SF1234567890',
    automationNeedsAttention: true,
    automationAckedAt: '2026-12-11 14:00:00',
    collaborationType: 'LOGISTICS',
    collaborationSource: '仓库协同',
    collaborationState: 'PROCESSING',
    collaborationStatusText: '仓库协同处理中',
    collaborationSummary: '处理方案：补发；等待仓库协同任务',
    collaborationTime: '2026-12-11 15:05:00'
  })
  assert.equal(item.automationStatus, 'CREATED')
  assert.equal(item.description, '少配件')
  assert.equal(item.solution, '补发')
  assert.equal(item.automationStatusText, '已建单')
  assert.equal(item.automationOrderNo, 'SF1234567890')
  assert.equal(item.automationNeedsAttention, true)
  assert.equal(item.automationAckedAt, '2026-12-11 14:00')
  assert.equal(item.automationTone, 'success')
  assert.equal(item.collaborationState, 'PROCESSING')
  assert.equal(item.collaborationStatusText, '仓库协同处理中')
  assert.equal(item.collaborationSummary, '处理方案：补发；等待仓库协同任务')
  assert.equal(item.collaborationTime, '2026-12-11 15:05')
  assert.equal(item.collaborationTone, 'active')
})

test('自动化与协同状态色调对应服务端语义', () => {
  assert.equal(automationTone('CREATED'), 'success')
  assert.equal(automationTone('WAIT_CREATE'), 'warning')
  assert.equal(automationTone('CANCELLING'), 'warning')
  assert.equal(automationTone('FAILED'), 'danger')
  assert.equal(automationTone('CREATE_UNCANCELLABLE'), 'danger')
  assert.equal(automationTone('CANCELLED'), 'info')
  assert.equal(automationTone('SOMETHING_ELSE'), 'neutral')
  assert.equal(collaborationTone('PENDING'), 'warning')
  assert.equal(collaborationTone('PROCESSING'), 'active')
  assert.equal(collaborationTone('DONE'), 'success')
  assert.equal(collaborationTone('FAILED'), 'danger')
  assert.equal(collaborationTone('CANCELLED'), 'info')
  assert.equal(collaborationTone('NONE'), 'neutral')
  assert.equal(collaborationTone(undefined), 'neutral')
})

test('解析分页响应，业务错误给出可读提示', () => {
  const page = parseTicketPagePayload({ code: 0, data: { list: [{ id: 1 }], total: 4 } })
  assert.deepEqual(page, { ok: true, rows: [{ id: 1 }], total: 4 })
  assert.deepEqual(parseTicketPagePayload({ list: [], total: 0 }), { ok: true, rows: [], total: 0 })
  assert.equal(parseTicketPagePayload({ code: 401, msg: '账号未登录' }).ok, false)
  assert.equal(parseTicketPagePayload({ code: 0, data: {} }).ok, false)
  assert.equal(parseTicketPagePayload(null).ok, false)
})

test('合并结果按工单去重、按时间倒序并限制展示条数', () => {
  const orderRows = [
    { id: 1, ticketNo: 'CS-1', title: '旧单', createTime: '2026-12-01 09:00:00' },
    { id: 2, ticketNo: 'CS-2', title: '新单', createTime: '2026-12-08 09:00:00' }
  ]
  const waybillRows = [
    { id: 2, ticketNo: 'CS-2', title: '新单', createTime: '2026-12-08 09:00:00' },
    { id: 3, ticketNo: 'CS-3', title: '中间单', createTime: '2026-12-05 09:00:00' }
  ]
  const merged = mergeTicketRows([orderRows, waybillRows])
  assert.deepEqual(merged.items.map(item => item.id), [2, 3, 1])
  assert.equal(merged.truncated, false)
  assert.equal(mergeTicketRows([orderRows, waybillRows], 2).truncated, true)
})

function response(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
  })
}

test('同时查订单号和运单号并合并结果', async () => {
  const calls = []
  const outcome = await searchTickets({
    apiBaseUrl: 'https://work.example.com/prod-api',
    keyword: 'SF123',
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: (url, init) => {
      calls.push({ url, headers: init.headers })
      const field = new URL(url).searchParams.has('orderNo') ? 'orderNo' : 'waybillNo'
      return response({
        code: 0,
        data: {
          list: field === 'orderNo'
            ? [{ id: 1, ticketNo: 'CS-1', title: '订单问题', createTime: '2026-12-01 09:00:00' }]
            : [{ id: 2, ticketNo: 'CS-2', title: '运单问题', createTime: '2026-12-08 09:00:00' }],
          total: 1
        }
      })
    }
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].headers.Authorization, 'Bearer token')
  assert.equal(calls[0].headers['tenant-id'], '1')
  assert.equal(outcome.ok, true)
  assert.deepEqual(outcome.items.map(item => item.id), [2, 1])
  assert.equal(outcome.partial, false)
  assert.equal(outcome.truncated, false)
})

test('一侧失败仍返回另一侧结果并标记部分结果', async () => {
  const outcome = await searchTickets({
    apiBaseUrl: 'https://work.example.com/prod-api',
    keyword: 'SF123',
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: url => new URL(url).searchParams.has('orderNo')
      ? response({ code: 500, msg: '内部错误' })
      : response({ code: 0, data: { list: [{ id: 2, ticketNo: 'CS-2', title: '运单问题' }], total: 1 } })
  })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.partial, true)
  assert.equal(outcome.items.length, 1)
})

test('两侧都失败时优先提示登录或权限问题', async () => {
  const outcome = await searchTickets({
    apiBaseUrl: 'https://work.example.com/prod-api',
    keyword: 'SF123',
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: url => new URL(url).searchParams.has('orderNo')
      ? response({}, 403)
      : response({}, 401)
  })
  assert.deepEqual(outcome, { ok: false, code: 'UNAUTHENTICATED', message: '登录状态已失效，请重新登录后再检索' })
})

test('空关键词和缺少会话不发起请求', async () => {
  let called = false
  const fetchImpl = () => { called = true; return response({}) }
  const empty = await searchTickets({ apiBaseUrl: 'https://work.example.com/prod-api', keyword: '  ', accessToken: 'token', tenantId: '1', fetchImpl })
  assert.equal(empty.code, 'INVALID')
  const anonymous = await searchTickets({ apiBaseUrl: 'https://work.example.com/prod-api', keyword: 'SF1', accessToken: '', tenantId: '1', fetchImpl })
  assert.equal(anonymous.code, 'UNAUTHENTICATED')
  assert.equal(called, false)
})

test('网络超时给出可重试提示', async () => {
  const timeout = new Error('timed out')
  timeout.name = 'TimeoutError'
  const outcome = await searchTickets({
    apiBaseUrl: 'https://work.example.com/prod-api',
    keyword: 'SF1',
    accessToken: 'token',
    tenantId: '1',
    fetchImpl: () => Promise.reject(timeout)
  })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'UNAVAILABLE')
  assert.match(outcome.message, /超时/)
})
