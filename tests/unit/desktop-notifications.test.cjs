const { test } = require('node:test')
const assert = require('node:assert/strict')
const { NotificationGate, safeRoute } = require('../../dist/main/features/desktop-notifications.js')
test('只接受当前账号明确开启桌面渠道的消息并按消息 ID 去重', () => {
  const gate = new NotificationGate()
  gate.setContext('1:7')
  const payload = { scope: '1:7', id: '101', desktopNotification: true, title: '任务完成', body: '已完成', route: '/tasks/1' }
  assert.equal(gate.accept({ ...payload, desktopNotification: false }), null)
  assert.equal(gate.accept({ ...payload, scope: '1:8' }), null)
  assert.equal(gate.accept(payload).route, '/tasks/1')
  assert.equal(gate.accept(payload), null)
  gate.setContext('1:8')
  assert.equal(gate.accept({ ...payload, id: '102' }), null)
})
test('跳转仅允许站内路由，拒绝外部协议与伪装路径', () => {
  for (const route of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/%2f%2fevil.test']) assert.equal(safeRoute(route), null)
  assert.equal(safeRoute('/bpm/task?id=1'), '/bpm/task?id=1')
})

