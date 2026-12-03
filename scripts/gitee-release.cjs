const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const yaml = require('js-yaml')
const source = require('../update-source.json')

const repository = source.windows.repository
const root = path.resolve(__dirname, '..')
const apiBase = `https://gitee.com/api/v5/repos/${repository}`
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const MANIFEST_START = '<!-- nexus-update-v1:'
const token = () => { if (!process.env.GITEE_TOKEN) throw new Error('请配置 GITEE_TOKEN 后再发布 Windows 版本'); return process.env.GITEE_TOKEN }
const compare = (a, b) => {
  if (!stable.test(a) || !stable.test(b)) throw new Error('版本号必须为 major.minor.patch')
  const first = a.split('.').map(Number); const second = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (first[i] !== second[i]) return Math.sign(first[i] - second[i])
  return 0
}
function parseManifest(body) {
  const encoded = body.match(/<!-- nexus-update-v1:([A-Za-z0-9+/=]+) -->/)?.[1]
  if (!encoded) return undefined
  const value = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
  if (!value || !stable.test(value.version) || !value.windows || value.windows.version !== value.version || !Array.isArray(value.windows.files) || !value.windows.files.length) throw new Error('Gitee 版本信息格式错误')
  for (const file of value.windows.files) {
    const url = new URL(file.url)
    if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !/\.exe$/.test(url.pathname)) throw new Error('Gitee 安装包地址无效')
    if (!(file.size > 0) || Buffer.from(file.sha512 || '', 'base64').length !== 64) throw new Error('Gitee 安装包缺少完整性信息')
  }
  return value
}
async function request(endpoint, method = 'GET', values, optional = false, fetcher = fetch) {
  const url = new URL(apiBase + endpoint)
  let body
  if (method === 'GET') url.searchParams.set('access_token', token())
  else if (values instanceof FormData) body = values
  else {
    body = new URLSearchParams(Object.entries(values || {}).map(([key, value]) => [key, String(value)]))
    body.set('access_token', token())
  }
  const response = await fetcher(url, { method, body, redirect: 'error', signal: AbortSignal.timeout(values instanceof FormData ? 60 * 60 * 1000 : 60000) })
  if (optional && response.status === 404) return null
  if (!response.ok) throw new Error(`Gitee ${method} ${endpoint}: HTTP ${response.status}`)
  return response.status === 204 ? null : response.json()
}
const tag = version => `v${version}`
async function releaseByTag(version, fetcher = fetch) {
  return request(`/releases/tags/${encodeURIComponent(tag(version))}`, 'GET', undefined, true, fetcher)
}
async function latestPublished(fetcher = fetch) {
  const releases = await request('/releases?per_page=100&direction=desc', 'GET', undefined, false, fetcher)
  if (!Array.isArray(releases)) throw new Error('Gitee 版本列表格式错误')
  return releases.filter(release => !release.prerelease && release.tag_name?.startsWith('v')).map(release => {
    try { return parseManifest(release.body || '') } catch { return undefined }
  }).filter(Boolean).sort((a, b) => compare(b.version, a.version))[0]
}
async function ensurePreview(version, fetcher = fetch) {
  const repo = await request('', 'GET', undefined, false, fetcher)
  if (repo.private || !repo.default_branch) throw new Error('Gitee 分发仓库必须公开且已经初始化')
  const existing = await releaseByTag(version, fetcher)
  if (existing) {
    if (!existing.prerelease && parseManifest(existing.body || '')?.version === version) {
      console.log(`Gitee ${version} 已发布，不覆盖`)
      return existing
    }
    if (!existing.prerelease) throw new Error('Gitee 同版本正式版本已存在，拒绝覆盖')
    console.log(`复用 Gitee 预览版本 ${tag(version)}`)
    return existing
  }
  const release = await request('/releases', 'POST', {
    tag_name: tag(version), name: `Nexus North ${version} (Windows)`,
    body: 'Windows 安装包上传与校验中，此预览版本不会进入客户端更新。',
    target_commitish: repo.default_branch, prerelease: true
  }, false, fetcher)
  console.log(`Gitee Windows 预览版本已创建 ${tag(version)}`)
  return release
}
async function attachments(releaseId, fetcher = fetch) {
  const result = await request(`/releases/${releaseId}/attach_files?per_page=100`, 'GET', undefined, false, fetcher)
  if (!Array.isArray(result)) throw new Error('Gitee 附件列表格式错误')
  return result
}
function windowsMetadata(version) {
  const file = path.join(root, 'release', 'latest.yml')
  const metadata = yaml.load(fs.readFileSync(file, 'utf8'))
  if (!metadata || metadata.version !== version || !Array.isArray(metadata.files) || metadata.files.length !== 1) throw new Error('Windows 更新清单无效')
  return metadata
}
async function uploadWindows(version, fetcher = fetch) {
  const release = await ensurePreview(version, fetcher)
  if (!release.prerelease) return release
  const metadata = windowsMetadata(version)
  const existing = await attachments(release.id, fetcher)
  for (const entry of metadata.files) {
    const name = path.posix.basename(new URL(entry.url, 'https://github.com/').pathname)
    if (!name.startsWith(`nexus-north-${version}-`) || !/^[A-Za-z0-9._-]+\.exe$/.test(name)) throw new Error('安装包名称与版本不一致')
    const current = existing.find(asset => asset.name === name)
    if (current) {
      if (current.size === entry.size) { console.log(`Gitee 安装包已存在: ${name}`); continue }
      await request(`/releases/${release.id}/attach_files/${current.id}`, 'DELETE', undefined, false, fetcher)
    }
    const local = path.join(root, 'release', name)
    const bytes = await fsp.readFile(local)
    if (bytes.length !== entry.size || crypto.createHash('sha512').update(bytes).digest('base64') !== entry.sha512) throw new Error(`本地安装包校验失败: ${name}`)
    console.log(`开始上传 Gitee Windows 安装包: ${name} (${(bytes.length / 1048576).toFixed(1)} MiB)`)
    const form = new FormData()
    form.set('file', await fs.openAsBlob(local), name)
    const uploaded = await request(`/releases/${release.id}/attach_files`, 'POST', form, false, fetcher)
    if (!uploaded || uploaded.name !== name || uploaded.size !== entry.size) throw new Error('Gitee 上传回执不一致')
    const url = new URL(uploaded.browser_download_url, 'https://gitee.com')
    if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !url.pathname.endsWith(`/${name}`)) throw new Error('Gitee 未返回可用的安装包下载地址')
    console.log(`Gitee Windows 安装包上传完成: ${name}`)
  }
  return release
}
async function publishWindows(version, fetcher = fetch) {
  const release = await ensurePreview(version, fetcher)
  if (!release.prerelease) { console.log('Gitee 版本已正式发布'); return }
  const metadata = windowsMetadata(version)
  const existing = await attachments(release.id, fetcher)
  for (const entry of metadata.files) {
    const name = path.posix.basename(new URL(entry.url, 'https://github.com/').pathname)
    const asset = existing.find(item => item.name === name)
    if (!asset || asset.size !== entry.size) throw new Error(`Gitee 安装包不完整: ${name}`)
    const url = new URL(asset.browser_download_url, 'https://gitee.com')
    if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !url.pathname.endsWith(`/${name}`)) throw new Error(`Gitee 安装包地址不可用: ${name}`)
    entry.url = url.href
  }
  metadata.path = metadata.files[0].url
  metadata.sha512 = metadata.files[0].sha512
  const manifest = { version, windows: metadata }
  const marker = `${MANIFEST_START}${Buffer.from(JSON.stringify(manifest)).toString('base64')} -->`
  const notes = [`## Nexus North ${version} (Windows)`, '', `- [${path.posix.basename(new URL(metadata.path).pathname)}](${metadata.path})`, '', 'Windows 构建与分发：Gitee。macOS 由 GitHub 独立发布。', '', marker].join('\n')
  if (!parseManifest(notes)) throw new Error('最终更新描述校验失败')
  await request(`/releases/${release.id}`, 'PATCH', { tag_name: tag(version), name: `Nexus North ${version} (Windows)`, body: notes, prerelease: false }, false, fetcher)
  console.log(`Published https://gitee.com/${repository}/releases/tag/${tag(version)}`)
}
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} 失败`)
}
async function pipeline() {
  const base = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  const latest = await latestPublished()
  let version = process.env.REQUESTED_VERSION
  if (!version) {
    const next = latest ? latest.version.split('.').map(Number) : base.split('.').map(Number)
    if (latest) next[2] += 1
    version = next.join('.')
    if (compare(version, base) < 0) version = base
  }
  compare(version, version)
  console.log(`Windows Gitee build version: ${version}`)
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['version', version, '--no-git-tag-version'])
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci'])
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'])
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dist:win', '--', '--publish', 'never'])
  await uploadWindows(version)
  await publishWindows(version)
}
async function main() {
  const command = process.argv[2]
  const version = process.env.DESKTOP_RELEASE_VERSION
  if (command === 'pipeline') await pipeline()
  else if (command === 'prepare') await ensurePreview(version)
  else if (command === 'upload') await uploadWindows(version)
  else if (command === 'publish') await publishWindows(version)
  else throw new Error('Expected pipeline, prepare, upload or publish')
}
module.exports = { parseManifest, compare, ensurePreview, uploadWindows, publishWindows, MANIFEST_START }
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })