const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { selectDmg, downloadDmg } = require('../../dist/main/updates/dmg-update.js')
const bytes = Buffer.from('local DMG download fixture')
const hash = crypto.createHash('sha512').update(bytes).digest('base64')
function info() { return { version: '0.2.0', files: [
  { url: 'app-arm64.zip', sha512: hash, size: bytes.length },
  { url: 'app-arm64.dmg', sha512: hash, size: bytes.length },
  { url: 'app-x64.dmg', sha512: hash, size: bytes.length }
] } }
async function directory(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-dmg-test-'))
  t.after(async () => { assert.equal(path.dirname(dir), os.tmpdir()); await fs.rm(dir, { recursive: true, force: true }) })
  return dir
}
test('只选择对应架构的 HTTPS DMG，ZIP 不作为手动安装包', () => {
  assert.equal(selectDmg(info(), 'arm64', 'https://example.test/updates/').filename, 'app-arm64.dmg')
  assert.equal(selectDmg(info(), 'x64', 'https://example.test/updates/').filename, 'app-x64.dmg')
  assert.throws(() => selectDmg({ version: '0.2.0', files: [info().files[0]] }, 'arm64', 'https://example.test/'), /DMG/)
  assert.throws(() => selectDmg({ version: '0.2.0', files: [{ ...info().files[1], url: 'http://example.test/app-arm64.dmg' }] }, 'arm64', 'https://example.test/'), /HTTPS/)
})
test('流式下载完成并校验后才返回路径，重复检查复用已验证缓存', async t => {
  const dir = await directory(t)
  const asset = selectDmg(info(), 'arm64', 'https://example.test/updates/')
  let calls = 0
  const fetcher = async (_url, options) => { calls++; assert.equal(options.credentials, 'omit'); return new Response(bytes) }
  const progress = []
  const file = await downloadDmg(asset, dir, { fetcher, onProgress: value => progress.push(value) })
  assert.deepEqual(await fs.readFile(file), bytes)
  assert.equal(progress.at(-1), 100)
  assert.equal(await downloadDmg(asset, dir, { fetcher }), file)
  assert.equal(calls, 1)
  assert.deepEqual(await fs.readdir(dir), ['app-arm64.dmg'])
})
test('哈希或长度不匹配时清理临时文件，不把损坏包标记为可安装', async t => {
  const dir = await directory(t)
  const asset = selectDmg(info(), 'arm64', 'https://example.test/')
  await assert.rejects(downloadDmg(asset, dir, { fetcher: async () => new Response(Buffer.alloc(bytes.length)) }), /完整性|hash/i)
  assert.deepEqual(await fs.readdir(dir), [])
  await assert.rejects(downloadDmg(asset, dir, { fetcher: async () => new Response(Buffer.alloc(1)) }), /长度|size/i)
  assert.deepEqual(await fs.readdir(dir), [])
})

