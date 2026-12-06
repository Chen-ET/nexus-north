const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const yaml = require('js-yaml')
const { prepare, publish } = require('../../scripts/ci-release.cjs')
const repository = 'Chen-ET/nexus-north-releases'
const version = '0.1.12'
function fixture(t, missing = false) {
  const originalFetch = global.fetch
  const originalEnv = { ...process.env }
  process.env.RELEASES_TOKEN = 'test-only-token'
  process.env.DESKTOP_RELEASE_ID = '42'
  process.env.DESKTOP_RELEASE_VERSION = version
  process.env.NEXUS_MAC_SIGN = '0'
  delete process.env.GITHUB_STEP_SUMMARY
  const entry = name => ({ url: name, size: 100, sha512: 'test-hash' })
  const documents = [
    { version, files: [entry(`nexus-north-${version}-x64-setup.exe`)] },
    { version, files: [entry(`nexus-north-${version}-mac-arm64.zip`), entry(`nexus-north-${version}-mac-arm64.dmg`)] }
  ]
  const fragments = ['windows.yml', 'macos-arm64.yml'].map((name, index) => ({ id: index + 1, name }))
  let assets = [...fragments, ...documents.flatMap(document => document.files.map((file, index) => ({ id: 10 + index, name: file.url, size: file.size })))]
  if (missing) assets = assets.filter(asset => !asset.name.endsWith('mac-arm64.zip'))
  const uploaded = new Map()
  const deleted = []
  let published = false
  const json = data => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
  global.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.hostname === 'release-assets.githubusercontent.com') {
      assert.equal(options.headers?.Authorization, undefined, '不能将仓库凭据转发给下载 CDN')
      return new Response(yaml.dump(documents[Number(url.pathname.slice(1)) - 1]), { headers: { 'Content-Type': 'application/octet-stream' } })
    }
    assert.equal(options.headers.Authorization, 'Bearer test-only-token')
    if (url.hostname === 'uploads.github.com') {
      const bytes = Buffer.from(options.body)
      uploaded.set(url.searchParams.get('name'), yaml.load(bytes.toString()))
      return json({ size: bytes.length, digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}` })
    }
    assert.equal(url.hostname, 'api.github.com')
    if (options.method === 'PATCH') {
      assert.equal(uploaded.size, 3)
      assert.equal(deleted.length, 2)
      assert.equal(JSON.parse(options.body).draft, false)
      published = true
      return json({ html_url: `https://github.com/${repository}/releases/tag/v${version}` })
    }
    if (options.method === 'DELETE') { deleted.push(url.pathname); return new Response(null, { status: 204 }) }
    if (url.pathname.endsWith('/releases/42/assets')) return json(assets)
    const id = /\/releases\/assets\/(\d+)$/.exec(url.pathname)?.[1]
    if (id) return new Response(null, { status: 302, headers: { Location: `https://release-assets.githubusercontent.com/${id}` } })
    if (url.pathname.endsWith('/releases/42')) return json({ id: 42, draft: true, tag_name: `v${version}`, upload_url: `https://uploads.github.com/repos/${repository}/releases/42/assets{?name,label}` })
    throw new Error('Unexpected fixture request')
  }
  t.after(() => {
    global.fetch = originalFetch
    for (const key of ['RELEASES_TOKEN', 'DESKTOP_RELEASE_ID', 'DESKTOP_RELEASE_VERSION', 'NEXUS_MAC_SIGN', 'GITHUB_STEP_SUMMARY']) {
      if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key]
    }
  })
  return { uploaded, published: () => published }
}
test('空下载仓库返回初始化 README 指引，不自动创建公开提交', async t => {
  const originalFetch = global.fetch
  const keys = ['RELEASES_TOKEN', 'PUBLISH_UPDATE', 'BUILD_WINDOWS', 'BUILD_MACOS', 'GITHUB_REF_NAME', 'SOURCE_DEFAULT_BRANCH', 'GITHUB_REPOSITORY', 'GITHUB_RUN_NUMBER', 'REQUESTED_VERSION', 'GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY']
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  Object.assign(process.env, { RELEASES_TOKEN: 'test-only-token', PUBLISH_UPDATE: 'true', BUILD_WINDOWS: 'true', BUILD_MACOS: 'true', GITHUB_REF_NAME: 'master', SOURCE_DEFAULT_BRANCH: 'master', GITHUB_REPOSITORY: 'Chen-ET/nexus-north', GITHUB_RUN_NUMBER: '99', REQUESTED_VERSION: '' })
  delete process.env.GITHUB_OUTPUT; delete process.env.GITHUB_STEP_SUMMARY
  global.fetch = async (url, options) => {
    assert.equal(options.method, 'GET')
    if (String(url).includes('/commits?')) return new Response(JSON.stringify({ message: 'Git Repository is empty.' }), { status: 409 })
    return new Response(JSON.stringify({ private: false, archived: false, default_branch: 'main' }), { status: 200 })
  }
  t.after(() => {
    global.fetch = originalFetch
    for (const key of keys) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key] }
  })
  await assert.rejects(prepare(), /README/)
})
test('全部安装文件就绪后合并 Apple Silicon 元数据，再将草稿变为公开更新', async t => {
  const state = fixture(t)
  await publish()
  assert.equal(state.published(), true)
  const mac = state.uploaded.get('latest-mac.yml')
  assert.equal(mac.files.length, 2)
  assert.equal(mac.macSigned, false)
  assert.ok(mac.files.every(file => file.url.startsWith(`https://ghfast.top/https://github.com/${repository}/releases/download/v${version}/`)))
  assert.equal(state.uploaded.get('latest.yml').files.length, 1)
  assert.ok(state.uploaded.get('latest.yml').files[0].url.startsWith('https://ghfast.top/https://github.com/'))
  const notes = state.uploaded.get('release-notes.json')
  assert.equal(notes.version, version)
  assert.match(notes.notes, new RegExp(`Nexus North ${version.replace(/\./g, '\\.')}`))
})
test('安装文件缺失时不公开半成品，也不上传更新描述', async t => {
  const state = fixture(t, true)
  await assert.rejects(publish(), /Incomplete release asset/)
  assert.equal(state.published(), false)
  assert.equal(state.uploaded.size, 0)
})

