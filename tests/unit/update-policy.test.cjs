const { test } = require('node:test')
const assert = require('node:assert/strict')
const { canDownloadUpdate, downloadPage, downloadAfterConfirmation } = require('../../dist/main/updates/update-policy.js')
test('原生更新安装路径：Windows 启用，Mac 需当前应用和新版本都正式签名', () => {
  assert.equal(canDownloadUpdate('win32', false, false), true)
  assert.equal(canDownloadUpdate('darwin', false, true), false)
  assert.equal(canDownloadUpdate('darwin', true, false), false)
  assert.equal(canDownloadUpdate('darwin', true, true), true)
})
test('后台检查和选择稍后均不下载，明确确认后只启动一次下载', async () => {
  let prompts = 0; let downloads = 0
  const ask = async () => { prompts++; return true }
  const start = () => { downloads++ }
  assert.equal(await downloadAfterConfirmation(false, ask, start), false)
  assert.equal(prompts, 0); assert.equal(downloads, 0)
  assert.equal(await downloadAfterConfirmation(true, async () => false, start), false)
  assert.equal(downloads, 0)
  assert.equal(await downloadAfterConfirmation(true, ask, start), true)
  assert.equal(prompts, 1); assert.equal(downloads, 1)
})
test('安装器下载入口指向公开 Release 页面而不是更新描述文件', () => {
  assert.equal(downloadPage('https://github.com/Chen-ET/nexus-north-releases/releases/latest/download/'), 'https://github.com/Chen-ET/nexus-north-releases/releases/latest')
})

