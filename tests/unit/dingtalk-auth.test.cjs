const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildDingAuthorizeUrl, extractDingAuthCode } = require('../../dist/main/auth/dingtalk-auth.js')

const config = {
  clientId: 'dingt9jxauvqgbtn2ezq',
  corpId: 'ding2e65d81b2ee32357',
  redirectUri: 'https://yibeishipinkeji.xyz/social-login?type=ding&redirect=/index',
  scope: 'openid corpid'
}

test('授权地址包含钉钉要求的参数', () => {
  const url = new URL(buildDingAuthorizeUrl(config))
  assert.equal(url.origin + url.pathname, 'https://login.dingtalk.com/oauth2/auth')
  assert.equal(url.searchParams.get('client_id'), config.clientId)
  assert.equal(url.searchParams.get('corpId'), config.corpId)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), 'openid corpid')
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri)
})

test('只从注册的回调地址提取授权码', () => {
  assert.equal(extractDingAuthCode('https://yibeishipinkeji.xyz/social-login?type=ding&code=abc123', config.redirectUri), 'abc123')
  assert.equal(extractDingAuthCode('https://yibeishipinkeji.xyz/social-login?authCode=xyz', config.redirectUri), 'xyz')
  assert.equal(extractDingAuthCode('https://evil.test/social-login?code=abc', config.redirectUri), null)
  assert.equal(extractDingAuthCode('https://yibeishipinkeji.xyz/other?code=abc', config.redirectUri), null)
  assert.equal(extractDingAuthCode('https://yibeishipinkeji.xyz/social-login?type=ding', config.redirectUri), null)
  assert.equal(extractDingAuthCode('not a url', config.redirectUri), null)
})

test('超长授权码被拒绝，避免异常参数进入请求', () => {
  const long = 'a'.repeat(3000)
  assert.equal(extractDingAuthCode(`https://yibeishipinkeji.xyz/social-login?code=${long}`, config.redirectUri), null)
})