const { test } = require('node:test')
const assert = require('node:assert/strict')
const { shouldRefresh, buildSeedScript, CLEAR_WEB_SESSION_SCRIPT } = require('../../dist/main/auth/desktop-auth.js')

const session = {
  accessToken: 'access-1', refreshToken: 'refresh-1', expiresTime: '2026-12-07T10:00:00', userId: 1024
}

test('临近过期才刷新，时间无法解析时按已过期处理', () => {
  const now = Date.parse('2026-12-07T09:00:00')
  assert.equal(shouldRefresh('2026-12-07T12:00:00', now), false)
  assert.equal(shouldRefresh('2026-12-07T09:05:00', now), true)
  assert.equal(shouldRefresh('2026-12-07T08:59:59', now), true)
  assert.equal(shouldRefresh('not-a-date', now), true)
})

test('服务端 LocalDateTime 毫秒时间戳也能正确判断刷新，不再每次请求都刷新', () => {
  const now = Date.parse('2026-12-07T09:00:00')
  const later = now + 3 * 60 * 60 * 1000
  assert.equal(shouldRefresh(later, now), false)
  assert.equal(shouldRefresh(String(later), now), false)
  assert.equal(shouldRefresh(now + 5 * 60 * 1000, now), true)
  assert.equal(shouldRefresh(String(now + 5 * 60 * 1000), now), true)
})

test('注入脚本按 Web 缓存格式写入令牌、刷新令牌和租户', () => {
  const script = buildSeedScript(session, '1')
  assert.match(script, /localStorage\.setItem\('ACCESS_TOKEN'/)
  assert.match(script, /localStorage\.setItem\('REFRESH_TOKEN'/)
  assert.match(script, /localStorage\.setItem\('tenantId'/)
  // web-storage-cache 包装：{c,e,v}，v 是再序列化一次的值
  assert.match(script, /\{c:Date\.now\(\),e:253402271999000,v:/)
  assert.ok(script.includes(JSON.stringify(JSON.stringify('access-1'))))
})

test('令牌中的引号与换行不会破坏注入脚本', () => {
  const tricky = { ...session, accessToken: 'a"b\';alert(1);//\\n', refreshToken: 'r"r' }
  const script = buildSeedScript(tricky, '9')
  assert.ok(script.includes(JSON.stringify(JSON.stringify(tricky.accessToken))))
  assert.equal(script.includes("alert(1);//\\n'"), false)
})

test('退出脚本清理令牌与用户缓存', () => {
  for (const key of ['ACCESS_TOKEN', 'REFRESH_TOKEN', 'user', 'roleRouters']) {
    assert.ok(CLEAR_WEB_SESSION_SCRIPT.includes(`'${key}'`), key)
  }
})