const { test } = require('node:test')
const assert = require('node:assert/strict')
const { formatExpiryTime } = require('../../dist/main/core/profile-format.js')

test('ISO 与数组形式的时间都能格式化', () => {
  const iso = formatExpiryTime('2026-12-06T21:00:00')
  assert.notEqual(iso, '未知')
  assert.match(iso, /2026/)
  const array = formatExpiryTime([2026, 12, 6, 21, 0, 0])
  assert.equal(array, iso)
  assert.notEqual(formatExpiryTime(1765035600000), '未知')
  assert.equal(formatExpiryTime('1765035600000'), formatExpiryTime(1765035600000))
})

test('缺失或非法时间返回“未知”', () => {
  for (const value of [undefined, null, '', 'not-a-date', [], {}]) {
    assert.equal(formatExpiryTime(value), '未知')
  }
})