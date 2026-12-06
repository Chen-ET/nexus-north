const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseReleaseNotes } = require('../../dist/main/updates/release-notes.js')

test('解析发布说明，保留换行并规范化 CRLF', () => {
  const parsed = parseReleaseNotes(JSON.stringify({ version: '0.2.68', notes: '## 更新\r\n\r\n- 修复右键菜单\r\n- 新增更新说明' }))
  assert.equal(parsed.version, '0.2.68')
  assert.equal(parsed.notes, '## 更新\n\n- 修复右键菜单\n- 新增更新说明')
})

test('拒绝缺失、空内容和非法版本，避免渲染脏数据', () => {
  assert.equal(parseReleaseNotes(''), null)
  assert.equal(parseReleaseNotes('not json'), null)
  assert.equal(parseReleaseNotes(JSON.stringify({ version: '0.2.68' })), null)
  assert.equal(parseReleaseNotes(JSON.stringify({ version: 'v0.2.68', notes: 'x' })), null)
  assert.equal(parseReleaseNotes(JSON.stringify({ version: '0.2.68', notes: '   ' })), null)
  assert.equal(parseReleaseNotes(JSON.stringify({ version: '0.2.68', notes: 42 })), null)
})

test('超长说明被截断，超大文件直接拒绝', () => {
  const long = parseReleaseNotes(JSON.stringify({ version: '1.0.0', notes: 'x'.repeat(9000) }))
  assert.equal(long.notes.length, 6000)
  assert.equal(parseReleaseNotes(JSON.stringify({ version: '1.0.0', notes: 'x'.repeat(30000) })), null)
})