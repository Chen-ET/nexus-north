const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readReleaseNotes, buildReleaseBody } = require('../../scripts/release-notes.cjs')

test('按版本读取维护好的发布说明', () => {
  const notes = readReleaseNotes('0.2.119')
  assert.ok(notes)
  assert.match(notes, /更新中心/)
})

test('版本说明缺失时回退到 default.md', () => {
  assert.equal(readReleaseNotes('9.9.9'), readReleaseNotes('1.0.0'))
  assert.match(readReleaseNotes('9.9.9'), /稳定性/)
})

test('非法版本号返回 null', () => {
  for (const value of ['', 'abc', '1.2.3.4.5', undefined, null]) assert.equal(readReleaseNotes(value), null)
})

test('发布正文包含版本、下载链接与版本说明', () => {
  const body = buildReleaseBody({
    version: '0.2.119',
    links: ['[Windows x64 安装器](https://example.test/setup.exe)'],
    macSigned: false,
    downloadMirror: 'https://mirror.test/'
  })
  assert.match(body, /## Nexus North 0\.2\.119/)
  assert.match(body, /setup\.exe/)
  assert.match(body, /更新中心支持滚动/)
  assert.match(body, /mirror\.test/)
  // 更新内容放在正文末尾，下载链接与说明在前。
  assert.ok(body.indexOf('更新中心支持滚动') > body.indexOf('setup.exe'))
  assert.ok(body.indexOf('更新中心支持滚动') > body.indexOf('mirror.test'))
  assert.doesNotMatch(body, /\n{3,}/)
})