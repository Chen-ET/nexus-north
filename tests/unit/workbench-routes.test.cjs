const { test } = require('node:test')
const assert = require('node:assert/strict')
const { WORKBENCH_ROUTES, buildWorkbenchAction, isWorkbenchRoute } = require('../../dist/main/features/workbench-routes.js')

test('业务模块只允许首页约定的工作台路由', () => {
  for (const route of WORKBENCH_ROUTES) assert.equal(isWorkbenchRoute(route), true, route)
  for (const value of ['/order/customer-service', '/order/customer-service/tickets/1', '//evil.test/order', 'https://evil.test', '/order/refund?x=1', '', null, 3]) {
    assert.equal(isWorkbenchRoute(value), false, String(value))
  }
})

test('业务模块链接使用 workspace 动作并编码目标路由', () => {
  assert.equal(
    buildWorkbenchAction('/order/serviceReg/customer-service/tickets'),
    'desktop://action/workspace?to=%2Forder%2FserviceReg%2Fcustomer-service%2Ftickets'
  )
})
