const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildTicketComposeUrl, parseTicketComposeEvent } = require('../../dist/main/features/ticket-compose.js')

test('悬浮窗地址指向工单页并带嵌入参数，保留站点路径前缀', () => {
  assert.equal(
    buildTicketComposeUrl('https://yibei.yibeishipinkeji.xyz:30443/'),
    'https://yibei.yibeishipinkeji.xyz:30443/desktop/ticket-compose?embed=create-ticket'
  )
  assert.equal(
    buildTicketComposeUrl('https://example.test/app/'),
    'https://example.test/desktop/ticket-compose?embed=create-ticket'
  )
})

test('只接受页面约定的插入模式事件', () => {
  assert.deepEqual(parseTicketComposeEvent({ type: 'nuanyou:ticket-compose', event: 'created', ticketNo: 'CS-1' }),
    { event: 'created', ticketNo: 'CS-1' })
  assert.deepEqual(parseTicketComposeEvent({ type: 'nuanyou:ticket-compose', event: 'ready' }), { event: 'ready' })
  for (const raw of [
    null,
    'ready',
    { type: 'other', event: 'created' },
    { type: 'nuanyou:ticket-compose', event: 'submit' },
    { type: 'nuanyou:ticket-compose', event: 'created', ticketNo: 'x'.repeat(65) }
  ]) {
    const parsed = parseTicketComposeEvent(raw)
    assert.ok(parsed === null || parsed.event === 'created', String(JSON.stringify(raw)))
    if (parsed) assert.equal(parsed.ticketNo, undefined)
  }
})
test('可覆盖工单页路径，兼容菜单调整', () => {
  assert.equal(
    buildTicketComposeUrl('https://example.test/', '/order/customer-service/tickets'),
    'https://example.test/order/customer-service/tickets?embed=create-ticket'
  )
})