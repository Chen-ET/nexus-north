const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const yaml = require('js-yaml')
const { createVersion, compareVersions, validateRepository, assetName, mergeMetadata } = require('./release-metadata.cjs')
const root = path.resolve(__dirname, '..')
const source = require('../config/update-source.json')
const repository = validateRepository(source.repository)
const apiBase = `https://api.github.com/repos/${repository}`
function applyDownloadMirror(metadata) {
  if (!source.downloadMirror) return metadata
  for (const file of metadata.files) {
    if (!file.url.startsWith(`https://github.com/${repository}/releases/download/`)) throw new Error('Unexpected release download URL')
    file.url = source.downloadMirror + file.url
  }
  if (metadata.path) metadata.path = source.downloadMirror + metadata.path
  return metadata
}
function token() { if (!process.env.RELEASES_TOKEN) throw new Error('Configure RELEASES_TOKEN for the public download repository first'); return process.env.RELEASES_TOKEN }
async function request(endpoint, method = 'GET', body, optional = false) {
  const response = await fetch(`${apiBase}${endpoint}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${token()}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  })
  if (optional && response.status === 404) return null
  if (!response.ok) throw Object.assign(new Error(`GitHub ${method} ${endpoint}: HTTP ${response.status}`), { status: response.status })
  return response.status === 204 ? null : response.json()
}
function output(key, value) { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`) }
function summary(text) { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n') }
function releaseId() { const id = process.env.DESKTOP_RELEASE_ID; if (!/^\d+$/.test(id || '')) throw new Error('Invalid draft release ID'); return id }
function buildVersion() { const value = process.env.DESKTOP_RELEASE_VERSION; createVersion(value, 1, value); return value }
async function draft() {
  const release = await request(`/releases/${releaseId()}`)
  if (!release.draft || release.tag_name !== `v${buildVersion()}`) throw new Error('Only this build draft may be modified')
  return release
}
async function upload(release, name, bytes) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(name)) throw new Error('Invalid asset name')
  const url = new URL(release.upload_url.replace(/\{.*$/, ''))
  if (url.hostname !== 'uploads.github.com' || !url.pathname.startsWith(`/repos/${repository}/releases/`)) throw new Error('Unexpected GitHub upload URL')
  url.searchParams.set('name', name)
  const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(600000),
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) }, body: bytes })
  if (!response.ok) throw new Error(`Uploading ${name}: HTTP ${response.status}`)
  const asset = await response.json()
  if (asset.size !== bytes.length || asset.digest && asset.digest !== `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`) throw new Error(`Uploaded asset integrity mismatch: ${name}`)
  console.log(`Uploaded ${name} (${bytes.length} bytes)`)
}
async function download(asset) {
  const response = await fetch(`${apiBase}/releases/assets/${asset.id}`, {
    redirect: 'manual', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${token()}`, Accept: 'application/octet-stream' }
  })
  if (response.status === 302) {
    const url = new URL(response.headers.get('location'))
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.githubusercontent.com')) throw new Error('Unexpected release download host')
    // Do not forward the repository credential to the signed asset URL.
    const file = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!file.ok) throw new Error('Cannot download draft metadata')
    return file.text()
  }
  if (!response.ok || (response.headers.get('content-type') || '').includes('json')) throw new Error('Cannot read draft metadata')
  return response.text()
}
async function prepare() {
  const pkg = require('../package.json')
  let version = createVersion(pkg.version, process.env.GITHUB_RUN_NUMBER, process.env.REQUESTED_VERSION || '')
  const publishing = process.env.PUBLISH_UPDATE === 'true'
  output('publish', String(publishing)); output('repository', repository)
  if (!publishing) { output('version', version); output('release_id', '0'); summary(`## Build ${version}\nInstaller-only Artifacts; publishing disabled.`); return }
  if (process.env.BUILD_WINDOWS !== 'true' || process.env.BUILD_MACOS !== 'true') throw new Error('Publishing an update requires both Windows and macOS builds; disable publish_update for partial test builds')
  if (process.env.GITHUB_REF_NAME !== process.env.SOURCE_DEFAULT_BRANCH) throw new Error('Updates can only be published from the default branch')
  if (repository.toLowerCase() === (process.env.GITHUB_REPOSITORY || '').toLowerCase()) throw new Error('Use the separately approved public download repository')
  const repo = await request('')
  if (repo.private || repo.archived) throw new Error('Download repository must be public and active')
  let commits
  try { commits = await request('/commits?per_page=1') } catch (error) {
    if (error.status === 409) throw new Error(`下载仓库尚未初始化。请先在 https://github.com/${repository} 创建并提交 README.md，然后新建一次 Run workflow。`)
    throw error
  }
  if (!commits.length) throw new Error('Initialize the download repository with a README')
  const latest = await request('/releases/latest', 'GET', undefined, true)
  if (latest && compareVersions(version, String(latest.tag_name).replace(/^v/, '')) <= 0) {
    if (process.env.REQUESTED_VERSION) throw new Error('release_version must exceed the published version')
    version = createVersion(String(latest.tag_name).replace(/^v/, ''), 1, '')
  }
  output('version', version)
  const exists = await request(`/releases/tags/v${version}`, 'GET', undefined, true)
  if (exists) throw new Error('This version already exists; start a new workflow run instead of overwriting it')
  const release = await request('/releases', 'POST', { tag_name: `v${version}`, target_commitish: repo.default_branch, name: `Nexus North ${version}`, draft: true, prerelease: false, body: 'Build in progress. This draft is not the client update feed.' })
  output('release_id', release.id)
  summary(`## Build ${version}\nPrepared draft in ${repository}. It becomes visible only after every platform and metadata validation succeed.`)
}
function stamp() {
  const version = buildVersion()
  for (const filename of ['package.json', 'package-lock.json']) {
    const file = path.join(root, filename); const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    data.version = version
    if (data.packages?.['']) data.packages[''].version = version
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  }
  console.log(`Build version: ${version}`)
}
async function uploadPlatform(platform) {
  const version = buildVersion(); const release = await draft()
  if (!['windows', 'macos-arm64', 'macos-x64'].includes(platform)) throw new Error('Invalid platform')
  const directory = path.join(root, 'release', ...(platform === 'windows' ? [] : [platform]))
  const metadata = yaml.load(fs.readFileSync(path.join(directory, platform === 'windows' ? 'latest.yml' : 'latest-mac.yml'), 'utf8'))
  mergeMetadata([metadata], version, repository)
  for (const entry of metadata.files) {
    const name = assetName(entry.url); const bytes = fs.readFileSync(path.join(directory, name))
    if (bytes.length !== entry.size || crypto.createHash('sha512').update(bytes).digest('base64') !== entry.sha512) throw new Error(`Local update hash mismatch: ${name}`)
  }
  const files = fs.readdirSync(directory).filter(name => name.startsWith(`nexus-north-${version}-`) && /\.(exe|zip|dmg|blockmap)$/.test(name))
  const installExtension = platform === 'windows' ? '.exe' : '.dmg'
  if (!files.some(name => name.endsWith(installExtension))) throw new Error('Missing installer')
  if (platform !== 'windows' && !files.some(name => name.endsWith('.zip'))) throw new Error('Mac updater requires its ZIP payload')
  for (const name of files) await upload(release, name, fs.readFileSync(path.join(directory, name)))
  await upload(release, `${platform}.yml`, Buffer.from(yaml.dump(metadata)))
}
async function publish() {
  const release = await draft(); const version = buildVersion()
  const assets = await request(`/releases/${release.id}/assets?per_page=100`)
  const fragments = []
  for (const platform of ['windows', 'macos-arm64']) {
    const asset = assets.find(file => file.name === `${platform}.yml`)
    if (!asset) throw new Error(`Missing ${platform} metadata`)
    fragments.push({ asset, data: yaml.load(await download(asset)) })
  }
  const windows = applyDownloadMirror(mergeMetadata([fragments[0].data], version, repository))
  const mac = applyDownloadMirror(mergeMetadata(fragments.slice(1).map(fragment => fragment.data), version, repository))
  mac.macSigned = process.env.NEXUS_MAC_SIGN === '1'
  if (!mac.files.some(file => file.url.includes('-arm64.zip'))) throw new Error('Apple Silicon Mac ZIP is required')
  for (const metadata of [windows, mac]) for (const file of metadata.files) {
    const name = path.posix.basename(new URL(file.url.replace(source.downloadMirror, '')).pathname)
    const actual = assets.find(asset => asset.name === name)
    if (!actual || actual.size !== file.size) throw new Error(`Incomplete release asset: ${name}`)
  }
  await upload(release, 'latest.yml', Buffer.from(yaml.dump(windows)))
  await upload(release, 'latest-mac.yml', Buffer.from(yaml.dump(mac)))
  for (const fragment of fragments) await request(`/releases/assets/${fragment.asset.id}`, 'DELETE')
  const base = source.downloadMirror + `https://github.com/${repository}/releases/download/v${version}`
  const links = [
    `[Windows x64 安装器](${base}/nexus-north-${version}-x64-setup.exe)`,
    `[Mac Apple Silicon 安装器](${base}/nexus-north-${version}-mac-arm64.dmg)`
  ]
  const notes = `## Nexus North ${version}\n\n${links.map(link => '- ' + link).join('\n')}\n\nMac: ${mac.macSigned ? 'Developer ID 签名并公证。' : '本地 ad-hoc 签名的内测包，未进行 Apple 公证；自动安装和桌面通知都需要正式签名版本。'} macOS 仅发布 Apple Silicon，Intel 构建已停止。\n\n下载地址通过 ${source.downloadMirror} 镜像。客户端可点击“检查客户端更新”，更新不会强制重启未保存的工作。`
  // 更新中心读取该文件展示版本说明；与 latest.yml 同目录、同镜像。
  await upload(release, 'release-notes.json', Buffer.from(JSON.stringify({ version, notes, publishedAt: new Date().toISOString() }, null, 2)))
  const published = await request(`/releases/${release.id}`, 'PATCH', { draft: false, prerelease: false, make_latest: 'true', body: notes })
  summary(`${notes}\n\n[发布页面](${published.html_url})`)
  console.log(`Published ${published.html_url}`)
}
async function main() {
  const command = process.argv[2]
  if (command === 'prepare') await prepare()
  else if (command === 'stamp') stamp()
  else if (command === 'upload') await uploadPlatform(process.argv[3])
  else if (command === 'publish') await publish()
  else throw new Error('Expected prepare, stamp, upload or publish')
}
module.exports = { prepare, publish }
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })

