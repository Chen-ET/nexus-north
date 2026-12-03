const { test } = require('node:test')
const assert = require('node:assert/strict')
const { downloadWithFallback, sameUpdatePayload } = require('../dist/update-failover')
const { GiteeProvider, parseManifest, MANIFEST_START } = require('../dist/gitee-provider')
const hash = Buffer.alloc(64, 5).toString('base64')
const info = (host='gitee.com') => ({ version: '0.2.9', files: [{ url: `https://${host}/file.exe`, size: 100, sha512: hash }] })

test('Gitee 成功时不访问备用源，失败后只下载同版本同校验文件', async () => {
  let backups = 0; let downloaded = 0
  const backup = async () => { backups++; return { info: info('github.com'), download: async () => { downloaded++ } } }
  await downloadWithFallback({ expected: info(), primary: async () => {}, backup, onFallback() {} })
  assert.equal(backups, 0)
  await downloadWithFallback({ expected: info(), primary: async () => { throw Error('offline') }, backup, onFallback() {} })
  assert.equal(backups, 1); assert.equal(downloaded, 1)
  await assert.rejects(downloadWithFallback({ expected: info(), primary: async () => { throw Error('offline') }, backup: async () => ({ info: { ...info(), version:'0.3.0' }, download:async()=>{downloaded++} }), onFallback() {} }), /不一致/)
  assert.equal(downloaded, 1)
  assert.equal(sameUpdatePayload(info(), { ...info(), files:[{ ...info().files[0], size:101 }] }), false)
})

test('Gitee 提供器跳过未完成/预览版本，按版本号选择完整正式更新', async () => {
  const body = value => `${MANIFEST_START}${Buffer.from(JSON.stringify({ version:value.version, windows:value, mac:value })).toString('base64')} -->`
  const provider = new GiteeProvider({ repository:'topdust/nexus-north-releases' }, {}, { platform:'win32', isUseMultipleRangeRequest:false, executor:{} })
  provider.httpRequest = async () => JSON.stringify([
    { tag_name:'v0.3.0', body:'同步中', prerelease:false },
    { tag_name:'v0.2.9', body:body(info()), prerelease:false },
    { tag_name:'v0.4.0', body:body({ ...info(), version:'0.4.0' }), prerelease:true }
  ])
  assert.equal((await provider.getLatestVersion()).version, '0.2.9')
  assert.equal(provider.resolveFiles(await provider.getLatestVersion())[0].url.hostname, 'gitee.com')
  assert.equal(parseManifest('同步中'), undefined)
  assert.throws(()=>parseManifest(body(info('evil.example'))), /地址无效/)
  assert.throws(()=>parseManifest(body({ ...info(), files:[{...info().files[0],sha512:'invalid'}] })), /完整性/)
})
