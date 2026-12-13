const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { readPreferences, writePreferences } = require('../../dist/main/core/preferences.js')

test('Web 自动检查默认关闭，只有明确的布尔值才视为开启', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'nn-preferences-')), 'preferences.json')
  assert.equal(readPreferences(file).webAutoCheckEnabled, undefined)
  writeFileSync(file, JSON.stringify({ webAutoCheckEnabled: true }))
  assert.equal(readPreferences(file).webAutoCheckEnabled, true)
  writeFileSync(file, JSON.stringify({ webAutoCheckEnabled: false }))
  assert.equal(readPreferences(file).webAutoCheckEnabled, false)
  // 字符串等非法值按默认关闭处理，不能被当成开启。
  writeFileSync(file, JSON.stringify({ webAutoCheckEnabled: 'true' }))
  assert.equal(readPreferences(file).webAutoCheckEnabled, undefined)
  const preferences = readPreferences(file)
  preferences.webAutoCheckEnabled = true
  writePreferences(file, preferences)
  assert.equal(readPreferences(file).webAutoCheckEnabled, true)
})