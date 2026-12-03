const { test } = require('node:test')
const assert = require('node:assert/strict')
const { canDownloadUpdate, downloadPage } = require('../dist/update-policy.js')
test('Windows 可下载更新，Mac 仅在当前应用和新版本都正式签名时自动下载', () => {
  assert.equal(canDownloadUpdate('win32', false, false), true)
  assert.equal(canDownloadUpdate('darwin', false, true), false)
  assert.equal(canDownloadUpdate('darwin', true, false), false)
  assert.equal(canDownloadUpdate('darwin', true, true), true)
})
test('安装器下载入口指向公开 Release 页面而不是更新描述文件', () => {
  assert.equal(downloadPage('https://github.com/Chen-ET/nexus-north-releases/releases/latest/download/'), 'https://github.com/Chen-ET/nexus-north-releases/releases/latest')
})
