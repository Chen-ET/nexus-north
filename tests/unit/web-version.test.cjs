const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isWorkspacePage, parseWebVersion, routeMatches, shouldPromptWebVersion } = require('../../dist/main/updates/web-version.js')

test('公司首页、启动页和离线页都不算工作台页面', () => {
  for (const url of ['desktop://home/', 'desktop://home/#/index', 'desktop://offline/', 'desktop://splash/', 'about:blank', '']) {
    assert.equal(isWorkspacePage(url), false, url)
  }
  assert.equal(isWorkspacePage('https://yibei.yibeishipinkeji.xyz:30443/'), true)
  assert.equal(isWorkspacePage('http://localhost:3000/index'), true)
})

test('只在工作台页面且版本确实变化时提示，首页只静默更新基线', () => {
  assert.equal(shouldPromptWebVersion(false, true), false)
  assert.equal(shouldPromptWebVersion(false, false), false)
  assert.equal(shouldPromptWebVersion(true, false), false)
  assert.equal(shouldPromptWebVersion(true, true), true)
})
test('版本文件可声明 scope 与 routes', () => {
  const info = parseWebVersion(JSON.stringify({ version: 'v1', scope: 'pages', routes: ['/order', 'bad', 3] }))
  assert.deepEqual(info, { version: 'v1', scope: 'pages', routes: ['/order'] })
  assert.deepEqual(parseWebVersion('{"version":"v2"}'), { version: 'v2', scope: 'shell', routes: [] })
  assert.equal(parseWebVersion('{"scope":"pages"}'), null)
  assert.equal(parseWebVersion('not json'), null)
})

test('路径前缀匹配只命中声明页面', () => {
  const routes = ['/order/customer-service', '/product/media']
  assert.equal(routeMatches(routes, '/order/customer-service/tickets'), true)
  assert.equal(routeMatches(routes, '/order/customer-service'), true)
  assert.equal(routeMatches(routes, '/order/other'), false)
  assert.equal(routeMatches(['/'], '/anything'), true)
})

test('局部更新只在与当前页面相关时提示', () => {
  const options = { scope: 'pages', routes: ['/order/customer-service'], pathname: '/index' }
  assert.equal(shouldPromptWebVersion(true, true, options), false)
  assert.equal(shouldPromptWebVersion(true, true, { ...options, pathname: '/order/customer-service/tickets' }), true)
  assert.equal(shouldPromptWebVersion(true, true, { scope: 'shell', routes: [], pathname: '/index' }), true)
  assert.equal(shouldPromptWebVersion(true, true, { scope: 'pages', routes: [], pathname: '/index' }), true)
  assert.equal(shouldPromptWebVersion(false, true, { ...options, pathname: '/order/customer-service' }), false)
})