const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const yaml = require('js-yaml')
const source = require('../update-source.json')
const { validateRepository, compareVersions } = require('./release-metadata.cjs')
const { parseManifest, MANIFEST_START } = require('../dist/gitee-provider')

const repository = validateRepository(source.primary.repository)
const token = () => { if (!process.env.GITEE_TOKEN) throw new Error('请配置 GitHub Secret GITEE_TOKEN 后再发布到 Gitee'); return process.env.GITEE_TOKEN }
const version = () => { const value = process.env.DESKTOP_RELEASE_VERSION; compareVersions(value, value); return value }
const apiBase = `https://gitee.com/api/v5/repos/${repository}`

async function request(endpoint, method = 'GET', values, optional = false, fetcher = fetch) {
  const url = new URL(apiBase + endpoint)
  let body
  if (method === 'GET') url.searchParams.set('access_token', token())
  else if (values instanceof FormData) {
    body = values
  } else {
    body = new URLSearchParams(Object.entries(values || {}).map(([key, value]) => [key, String(value)]))
    body.set('access_token', token())
  }
  const response = await fetcher(url, { method, body, redirect: 'error', signal: AbortSignal.timeout(values instanceof FormData ? 45 * 60 * 1000 : 60000) })
  if (optional && response.status === 404) return null
  if (!response.ok) throw new Error(`Gitee ${method} ${endpoint}: HTTP ${response.status}`)
  return response.status === 204 ? null : response.json()
}

async function releaseByTag(tag, fetcher = fetch) {
  return request(`/releases/tags/${encodeURIComponent(tag)}`, 'GET', undefined, true, fetcher)
}

async function ensurePreview(fetcher = fetch) {
  const value = version()
  const repo = await request('', 'GET', undefined, false, fetcher)
  if (repo.private || !repo.default_branch) throw new Error('Gitee 分发仓库必须公开且已经初始化')
  const tag = `v${value}`
  const existing = await releaseByTag(tag, fetcher)
  if (existing) {
    if (!existing.prerelease && parseManifest(existing.body || '')?.version === value) {
      console.log(`Gitee ${value} 已发布，不覆盖现有版本`)
      return existing
    }
    if (!existing.prerelease && !parseManifest(existing.body || '')) throw new Error('Gitee 同版本正式 Release 已存在且描述不可识别，拒绝覆盖')
    console.log(`复用 Gitee 预览版本 ${tag}`)
    return existing
  }
  const release = await request('/releases', 'POST', {
    tag_name: tag, name: `Nexus North ${value}`,
    body: '附件正在从各平台构建机直接上传并校验。附件齐全前不会进入客户端更新源。',
    target_commitish: repo.default_branch, prerelease: true
  }, false, fetcher)
  if (!Number.isSafeInteger(release.id) || release.id <= 0) throw new Error('Gitee Release ID 无效')
  console.log(`Gitee 预览版本已创建 https://gitee.com/${repository}/releases/tag/${tag}`)
  return release
}

async function attachments(releaseId, fetcher = fetch) {
  const result = await request(`/releases/${releaseId}/attach_files?per_page=100`, 'GET', undefined, false, fetcher)
  if (!Array.isArray(result)) throw new Error('Gitee 附件列表格式错误')
  return result
}

function releaseFiles(platform) {
  if (!['windows', 'macos-arm64', 'macos-x64'].includes(platform)) throw new Error('Invalid platform')
  const directory = path.join(path.resolve(__dirname, '..'), 'release', ...(platform === 'windows' ? [] : [platform]))
  const name = platform === 'windows' ? 'latest.yml' : 'latest-mac.yml'
  const metadata = yaml.load(fs.readFileSync(path.join(directory, name), 'utf8'))
  if (!metadata || metadata.version !== version() || !Array.isArray(metadata.files) || !metadata.files.length) throw new Error(`${name} 版本或文件列表无效`)
  return { directory, metadata, files: metadata.files }
}

async function hashFile(file) {
  const hash = crypto.createHash('sha512'); let size = 0
  for await (const chunk of fs.createReadStream(file)) { hash.update(chunk); size += chunk.length }
  return { size, sha512: hash.digest('base64') }
}

async function uploadOne(releaseId, directory, entry, existing, fetcher = fetch) {
  const name = path.posix.basename(new URL(entry.url, 'https://github.com/').pathname)
  if (!name.startsWith(`nexus-north-${version()}-`) || !/^[A-Za-z0-9._-]+\.(exe|zip|dmg)$/.test(name)) throw new Error(`附件名称与版本不一致: ${name}`)
  const local = path.join(directory, name)
  const stat = await fsp.stat(local)
  if (stat.size !== entry.size) throw new Error(`本地附件长度与清单不一致: ${name}`)
  const current = existing.find(asset => asset.name === name)
  if (current) {
    if (current.size !== entry.size) {
      await request(`/releases/${releaseId}/attach_files/${current.id}`, 'DELETE', undefined, false, fetcher)
    } else {
      console.log(`Gitee 附件已存在且长度一致，跳过重复上传: ${name}`)
      return current
    }
  }
  const digest = await hashFile(local)
  if (digest.size !== entry.size || digest.sha512 !== entry.sha512) throw new Error(`本地附件 SHA-512 校验失败: ${name}`)
  console.log(`开始上传 Gitee 附件: ${name} (${(stat.size / 1048576).toFixed(1)} MiB)`)
  const form = new FormData()
  form.set('file', await fs.openAsBlob(local), name)
  const uploaded = await request(`/releases/${releaseId}/attach_files`, 'POST', form, false, fetcher)
  if (!uploaded || uploaded.name !== name || uploaded.size !== entry.size) throw new Error(`Gitee 上传回执不一致: ${name}`)
  const url = new URL(uploaded.browser_download_url, 'https://gitee.com')
  if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !url.pathname.endsWith(`/${name}`)) throw new Error(`Gitee 未返回带文件名的公开下载地址: ${name}`)
  console.log(`Gitee 附件上传完成: ${name}`)
  return uploaded
}

async function uploadPlatform(platform, fetcher = fetch) {
  const release = await ensurePreview(fetcher)
  if (!release.prerelease) { console.log('Gitee 版本已正式发布，跳过附件上传'); return }
  const existing = await attachments(release.id, fetcher)
  const { directory, files } = releaseFiles(platform)
  for (const entry of files) await uploadOne(release.id, directory, entry, existing, fetcher)
  console.log(`Gitee ${platform} 附件已就绪`)
}

async function githubMetadata(fetcher = fetch) {
  const repository = validateRepository(source.repository)
  const response = await fetcher(`https://api.github.com/repos/${repository}/releases/tags/v${version()}`, {
    headers: { Accept: 'application/vnd.github+json', ...(process.env.RELEASES_TOKEN ? { Authorization: `Bearer ${process.env.RELEASES_TOKEN}` } : {}) },
    signal: AbortSignal.timeout(60000)
  })
  if (!response.ok) throw new Error(`GitHub 备用 Release 未就绪: HTTP ${response.status}`)
  const release = await response.json()
  if (release.draft || release.prerelease || release.tag_name !== `v${version()}`) throw new Error('仅镜像已完成的正式 GitHub Release')
  const result = {}
  for (const [platform, name] of [['windows', 'latest.yml'], ['mac', 'latest-mac.yml']]) {
    const asset = release.assets.find(item => item.name === name)
    if (!asset) throw new Error(`GitHub 备用 Release 缺少 ${name}`)
    const text = await (await fetcher(asset.browser_download_url, { signal: AbortSignal.timeout(120000) })).text()
    const info = yaml.load(text)
    if (!info || info.version !== version() || !Array.isArray(info.files) || !info.files.length) throw new Error(`${name} 元数据不完整`)
    result[platform] = info
  }
  return { release, metadata: result }
}

async function downloadFromGithub(release, name, destination, fetcher = fetch) {
  const asset = release.assets.find(item => item.name === name)
  if (!asset) throw new Error(`GitHub 备用 Release 缺少附件 ${name}`)
  const response = await fetcher(asset.browser_download_url, { signal: AbortSignal.timeout(30 * 60 * 1000) })
  if (!response.ok || !response.body) throw new Error(`GitHub 附件下载失败 ${name}: HTTP ${response.status}`)
  const handle = await fsp.open(destination, 'wx')
  try { for await (const chunk of response.body) await handle.write(chunk) } finally { await handle.close() }
  const stat = await fsp.stat(destination)
  if (stat.size !== asset.size) throw new Error(`GitHub 附件长度不一致 ${name}`)
}

async function publish(fetcher = fetch) {
  const release = await ensurePreview(fetcher)
  if (!release.prerelease) {
    if (parseManifest(release.body || '')) { console.log('Gitee 版本已正式发布') ; return }
    throw new Error('Gitee 正式 Release 缺少完整更新清单，拒绝覆盖')
  }
  const { release: github, metadata } = await githubMetadata(fetcher)
  let existing = await attachments(release.id, fetcher)
  const temporary = await fsp.mkdtemp(path.join(require('node:os').tmpdir(), 'nexus-gitee-'))
  try {
    for (const [platform, info] of Object.entries(metadata)) {
      const directory = platform === 'windows' ? path.join(path.resolve(__dirname, '..'), 'release') : null
      for (const entry of info.files) {
        const name = path.posix.basename(new URL(entry.url, 'https://github.com/').pathname)
        if (existing.some(asset => asset.name === name && asset.size === entry.size)) continue
        let sourceDirectory = directory
        if (!sourceDirectory || !fs.existsSync(path.join(sourceDirectory, name))) {
          const file = path.join(temporary, name); await downloadFromGithub(github, name, file, fetcher); sourceDirectory = temporary
        }
        await uploadOne(release.id, sourceDirectory, entry, existing, fetcher)
        existing = await attachments(release.id, fetcher)
      }
    }
    const byName = new Map(existing.map(asset => [asset.name, asset]))
    for (const info of Object.values(metadata)) {
      for (const file of info.files) {
        const name = path.posix.basename(new URL(file.url, 'https://github.com/').pathname)
        const mirror = byName.get(name)
        if (!mirror || mirror.size !== file.size) throw new Error(`Gitee 附件不完整: ${name}`)
        const url = new URL(mirror.browser_download_url, 'https://gitee.com')
        if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !url.pathname.endsWith(`/${name}`)) throw new Error(`Gitee 附件地址不可用于更新: ${name}`)
        file.url = url.href
      }
      const preferred = info.files.find(file => /\.(exe|dmg)$/.test(file.url)) || info.files.find(file => /\.zip$/.test(file.url)) || info.files[0]
      info.path = preferred.url; info.sha512 = preferred.sha512
    }
    const manifest = { version: version(), windows: metadata.windows, mac: metadata.mac }
    const marker = `${MANIFEST_START}${Buffer.from(JSON.stringify(manifest)).toString('base64')} -->`
    const links = [metadata.windows.files[0], ...metadata.mac.files.filter(file => /\.dmg$/.test(file.url))]
    const notes = [`## Nexus North ${version()}`, '', ...links.map(file => `- [${path.posix.basename(new URL(file.url).pathname)}](${file.url})`), '', '主分发：Gitee。备用分发：GitHub。', '', marker].join('\n')
    if (!parseManifest(notes)) throw new Error('最终更新描述校验失败')
    await request(`/releases/${release.id}`, 'PATCH', { tag_name: `v${version()}`, name: `Nexus North ${version()}`, body: notes, prerelease: false }, false, fetcher)
    console.log(`Published https://gitee.com/${repository}/releases/tag/v${version()}`)
  } finally {
    if (path.dirname(temporary) !== require('node:os').tmpdir() || !path.basename(temporary).startsWith('nexus-gitee-')) throw new Error('拒绝清理意外的临时目录')
    await fsp.rm(temporary, { recursive: true, force: true })
  }
}

async function main() {
  const command = process.argv[2]
  if (command === 'prepare') await ensurePreview()
  else if (command === 'upload') await uploadPlatform(process.argv[3])
  else if (command === 'publish') await publish()
  else throw new Error('Expected prepare, upload <platform> or publish')
}
module.exports = { ensurePreview, uploadPlatform, publish, version }
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })