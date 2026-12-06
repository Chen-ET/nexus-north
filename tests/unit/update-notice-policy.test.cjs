const { test } = require('node:test')
const assert = require('node:assert/strict')
const { decideUpdateNotice } = require('../../dist/main/updates/update-notice-policy.js')

test('用户忽略过的同一版本不再主动提示', () => {
  assert.equal(decideUpdateNotice('0.2.64', '0.2.64', ''), 'ignore')
  assert.equal(decideUpdateNotice('0.2.64', '0.2.63', ''), 'prompt')
  assert.equal(decideUpdateNotice('0.2.64', undefined, ''), 'prompt')
})

test('同一次运行中同一版本只提示一次，稍后不反复弹窗', () => {
  assert.equal(decideUpdateNotice('0.2.64', undefined, '0.2.64'), 'already-notified')
  assert.equal(decideUpdateNotice('0.2.65', '0.2.64', '0.2.64'), 'prompt')
})

test('没有可用版本号时不提示', () => {
  assert.equal(decideUpdateNotice('', '0.2.64', ''), 'already-notified')
})