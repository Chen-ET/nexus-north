const { test } = require('node:test')
const assert = require('node:assert/strict')
const { WebUpdateNotice } = require('../../dist/main/updates/web-update-notice.js')

test('同一时间只保留一个弹窗，弹窗开着时新版本只合并', () => {
  const notice = new WebUpdateNotice()
  assert.equal(notice.decide('v1', false), 'prompt')
  notice.begin('v1')
  assert.equal(notice.isOpen, true)
  // 检测间隔 60 秒，同一版本和新版本都不能再排队弹一次。
  assert.equal(notice.decide('v1', false), 'merge')
  assert.equal(notice.decide('v2', false), 'merge')
  notice.merge('v2')
  notice.merge('v3')
  assert.deepEqual(notice.settle('v1'), { version: 'v3', merged: true })
  assert.equal(notice.isOpen, false)
})

test('用户选“稍后”后，同一版本自动检测不再重复弹窗', () => {
  const notice = new WebUpdateNotice()
  notice.begin('v1')
  notice.settle('v1')
  for (let i = 0; i < 10; i++) assert.equal(notice.decide('v1', false), 'skip')
  // 手动“检查 Web 更新”仍要给出当前状态。
  assert.equal(notice.decide('v1', true), 'prompt')
})

test('弹窗期间合并进来的新版本，下一轮单独提示一次', () => {
  const notice = new WebUpdateNotice()
  notice.begin('v1')
  notice.merge('v2')
  assert.deepEqual(notice.settle('v1'), { version: 'v2', merged: true })
  assert.equal(notice.decide('v2', false), 'prompt')
  notice.begin('v2')
  notice.settle('v2')
  assert.equal(notice.decide('v2', false), 'skip')
  assert.equal(notice.decide('v3', false), 'prompt')
})

test('刷新失败会清掉提示记录，下一次自动检测可以再弹', () => {
  const notice = new WebUpdateNotice()
  notice.begin('v1')
  notice.merge('v2')
  notice.settle('v1')
  notice.reset()
  assert.equal(notice.isOpen, false)
  assert.equal(notice.decide('v1', false), 'prompt')
  assert.equal(notice.decide('v2', false), 'prompt')
})

test('没有版本号的空值不会误判为已提示', () => {
  const notice = new WebUpdateNotice()
  assert.equal(notice.decide('', false), 'prompt')
  notice.begin('')
  notice.merge('')
  assert.deepEqual(notice.settle(''), { version: '', merged: false })
})