const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isWorkspacePage, shouldPromptWebVersion } = require('../../dist/main/updates/web-version.js')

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