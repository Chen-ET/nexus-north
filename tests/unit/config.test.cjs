const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseConfig, isTrustedUrl, isInternalNavigation, isExternalUrl } = require('../../dist/main/core/config.js')
const base = { siteUrl: 'https://work.example.com', allowedOrigins: [] }

test('钉钉扫码登录默认使用生产配置，可被覆盖并校验', () => {
  const defaults = parseConfig(base)
  assert.equal(defaults.dingTalk.clientId, 'dingt9jxauvqgbtn2ezq')
  assert.equal(defaults.dingTalk.corpId, 'ding2e65d81b2ee32357')
  assert.equal(defaults.dingTalk.scope, 'openid corpid')
  assert.ok(defaults.dingTalk.redirectUri.startsWith('https://'))
  const override = parseConfig({ ...base, dingTalk: { clientId: 'dingabcdefg', scope: 'openid' } })
  assert.equal(override.dingTalk.clientId, 'dingabcdefg')
  assert.equal(override.dingTalk.scope, 'openid')
  assert.equal(override.dingTalk.corpId, defaults.dingTalk.corpId)
  assert.throws(() => parseConfig({ ...base, dingTalk: { clientId: '../bad' } }))
  assert.throws(() => parseConfig({ ...base, dingTalk: { redirectUri: 'http://insecure.test/cb' } }))
})

test('钉钉授权和工作台回调可在 App 内导航，授权域名不获得业务权限', () => {
  const config = parseConfig({ ...base, authOrigins: ['https://login.dingtalk.com'] })
  assert.equal(isInternalNavigation('https://login.dingtalk.com/oauth2/auth?redirect_uri=https%3A%2F%2Fwork.example.com%2Fsocial-login', config), true)
  assert.equal(isInternalNavigation('https://work.example.com/social-login?code=test', config), true)
  assert.equal(isTrustedUrl('https://login.dingtalk.com', config), false)
  for (const url of ['https://login.dingtalk.com.evil.test', 'http://login.dingtalk.com', 'https://login.dingtalk.com:444', 'https://user@login.dingtalk.com']) assert.equal(isInternalNavigation(url, config), false)
  assert.throws(() => parseConfig({ ...base, authOrigins: ['http://login.dingtalk.com'] }))
})

test('站点匹配必须使用完整 origin，拒绝伪装域名及凭据', () => {
  const config = parseConfig(base)
  assert.equal(isTrustedUrl('https://work.example.com/login', config), true)
  for (const url of ['https://work.example.com.evil.test', 'https://work.example.com:444', 'http://work.example.com', 'https://user@work.example.com', 'javascript:alert(1)', 'file:///C:/Windows']) {
    assert.equal(isTrustedUrl(url, config), false, url)
  }
})
test('生产配置禁止 HTTP，开发仅允许本机 HTTP', () => {
  assert.throws(() => parseConfig({ siteUrl: 'http://127.0.0.1:3000' }))
  assert.equal(parseConfig({ siteUrl: 'http://127.0.0.1:3000' }, true).siteUrl, 'http://127.0.0.1:3000/')
  assert.throws(() => parseConfig({ siteUrl: 'http://192.168.1.1' }, true))
  assert.throws(() => parseConfig({ siteUrl: 'https://u:p@example.com' }))
})
test('Web 检测仅允许同源版本文件并限制检测频率', () => {
  assert.throws(() => parseConfig({ ...base, webVersionUrl: 'https://evil.test/version.json' }))
  assert.throws(() => parseConfig({ ...base, webVersionIntervalSeconds: 0 }))
  assert.equal(parseConfig({ ...base, webVersionUrl: 'https://work.example.com/version.json' }).webVersionIntervalSeconds, 300)
})
test('Web 接口前缀默认生产环境，允许覆盖且必须为站内路径', () => {
  const config = parseConfig(base)
  assert.equal(config.webApiPath, '/prod-api')
  assert.equal(parseConfig({ siteUrl: 'http://127.0.0.1:3000' }, true).webApiPath, '/admin-api')
  assert.equal(parseConfig({ ...base, webApiPath: '/admin-api/' }).webApiPath, '/admin-api')
  for (const value of ['admin-api', 'https://evil.test/api', '/api?x=1', '../api']) {
    assert.throws(() => parseConfig({ ...base, webApiPath: value }), String(value))
  }
})
test('新窗口来源由显式配置决定，外链不允许系统协议', () => {
  const config = parseConfig({ ...base, allowedOrigins: ['https://login.example.com'] })
  assert.equal(isTrustedUrl('https://login.example.com/callback', config), true)
  assert.equal(isTrustedUrl('https://other.example.com', config), false)
  for (const url of ['file:///C:/test', 'powershell:run', 'javascript:alert(1)', 'https://u:p@example.com']) assert.equal(isExternalUrl(url), false)
  assert.equal(isExternalUrl('https://docs.example.com'), true)
})

