const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const yaml = require('js-yaml')
const source = require('../update-source.json')
const { validateRepository, compareVersions } = require('./release-metadata.cjs')
const { parseManifest, MANIFEST_START } = require('../dist/gitee-provider')

async function publishGitee({ fetcher = fetch } = {}) {
  const repository = validateRepository(source.primary.repository)
  const version = process.env.DESKTOP_RELEASE_VERSION
  compareVersions(version, version)
  const token = process.env.GITEE_TOKEN
  if (!token) throw new Error('请配置 GitHub Secret GITEE_TOKEN 后再发布到 Gitee')
  const base = `https://gitee.com/api/v5/repos/${repository}`
  async function api(endpoint, method = 'GET', values, optional = false) {
    const url = new URL(base + endpoint)
    let body
    if (method === 'GET') url.searchParams.set('access_token', token)
    else {
      body = values instanceof FormData ? values : new URLSearchParams(Object.entries(values || {}).map(([key, value]) => [key, String(value)]))
      body.set('access_token', token)
    }
    const response = await fetcher(url, { method, body, redirect: 'error', signal: AbortSignal.timeout(method === 'POST' && values instanceof FormData ? 900000 : 60000) })
    if (optional && response.status === 404) return null
    if (!response.ok) throw new Error(`Gitee ${method} ${endpoint}: HTTP ${response.status}`)
    return response.status === 204 ? null : response.json()
  }
  const repo = await api('')
  if (repo.private || !repo.default_branch) throw new Error('Gitee 分发仓库必须公开且已经初始化')
  const ghRepo = validateRepository(source.repository)
  const releaseResponse = await fetcher(`https://api.github.com/repos/${ghRepo}/releases/tags/v${version}`, {
    headers: { Accept: 'application/vnd.github+json', ...(process.env.RELEASES_TOKEN ? { Authorization: `Bearer ${process.env.RELEASES_TOKEN}` } : {}) }, signal: AbortSignal.timeout(60000)
  })
  if (!releaseResponse.ok) throw new Error(`GitHub 备用 Release 未就绪: HTTP ${releaseResponse.status}`)
  const github = await releaseResponse.json()
  if (github.draft || github.prerelease || github.tag_name !== `v${version}`) throw new Error('仅镜像已完成的正式 GitHub Release')
  async function publicFile(url) {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('附件必须使用无凭据的 HTTPS 下载地址')
    const response = await fetcher(url, { signal: AbortSignal.timeout(900000), credentials: 'omit' })
    if (!response.ok || !response.body) throw new Error(`公开附件下载失败: HTTP ${response.status}`)
    return response
  }
  const metadata = {}
  for (const [platform, name] of [['windows', 'latest.yml'], ['mac', 'latest-mac.yml']]) {
    const asset = github.assets.find(item => item.name === name)
    if (!asset) throw new Error(`缺少 ${name}`)
    const text = await (await publicFile(asset.browser_download_url)).text()
    const info = yaml.load(text)
    if (!info || info.version !== version || !info.files?.length) throw new Error('GitHub 更新元数据不完整')
    metadata[platform] = info
  }
  const existing = await api(`/releases/tags/v${version}`, 'GET', undefined, true)
  if (existing && !existing.prerelease) {
    const complete = parseManifest(existing.body || '')
    if (complete?.version === version) { console.log(`Gitee ${version} 已完成，未覆盖现有版本`); return }
    throw new Error('Gitee 同版本正式 Release 已存在，拒绝覆盖')
  }
  const release = existing || await api('/releases', 'POST', {
    tag_name: `v${version}`, name: `Nexus North ${version}`, body: '附件同步与校验中，请勿安装此预览版本。', target_commitish: repo.default_branch, prerelease: true
  })
  if (!Number.isSafeInteger(release.id) || release.id <= 0) throw new Error('Gitee Release ID 无效')
  const attachments = await api(`/releases/${release.id}/attach_files?per_page=100`)
  const temporary = await fsp.mkdtemp(path.join(os.tmpdir(), 'nexus-gitee-'))
  const mapped = new Map()
  try {
    const payloads = [...metadata.windows.files, ...metadata.mac.files]
    for (const file of payloads) {
      const oldUrl = new URL(file.url)
      const name = path.posix.basename(oldUrl.pathname)
      if (mapped.has(name)) continue
      if (!name.startsWith(`nexus-north-${version}-`) || !/^[A-Za-z0-9._-]+\.(exe|zip|dmg)$/.test(name)) throw new Error('附件名称与版本不一致')
      const original = github.assets.find(asset => asset.name === name)
      if (!original || original.size !== file.size) throw new Error(`GitHub 缺少完整附件 ${name}`)
      let mirror = attachments.find(asset => asset.name === name)
      if (!mirror) {
        const target = path.join(temporary, name)
        await pipeline(Readable.fromWeb((await publicFile(original.browser_download_url)).body), fs.createWriteStream(target, { flags: 'wx' }))
        const localHash = crypto.createHash('sha512')
        for await (const chunk of fs.createReadStream(target)) localHash.update(chunk)
        if ((await fsp.stat(target)).size !== file.size || localHash.digest('base64') !== file.sha512) throw new Error(`源附件校验失败 ${name}`)
        const form = new FormData()
        form.set('file', await fs.openAsBlob(target), name)
        mirror = await api(`/releases/${release.id}/attach_files`, 'POST', form)
      }
      const url = new URL(mirror.browser_download_url, 'https://gitee.com')
      if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || !url.pathname.endsWith(`/${name}`)) throw new Error('Gitee 未返回带文件名的公开下载地址，不能发布到自动更新源')
      const hash = crypto.createHash('sha512'); let length = 0
      for await (const chunk of (await publicFile(url.href)).body) { hash.update(chunk); length += chunk.length }
      if (length !== file.size || hash.digest('base64') !== file.sha512) throw new Error(`Gitee 回读校验失败 ${name}`)
      mapped.set(name, url.href)
      console.log(`Gitee 附件校验通过: ${name}`)
    }
    for (const info of [metadata.windows, metadata.mac]) {
      for (const file of info.files) file.url = mapped.get(path.posix.basename(new URL(file.url).pathname))
      const preferred = info.files.find(file => file.url.endsWith('.exe')) || info.files.find(file => file.url.includes('-x64.zip')) || info.files[0]
      info.path = preferred.url; info.sha512 = preferred.sha512
    }
    const manifest = { version, ...metadata }
    const marker = `${MANIFEST_START}${Buffer.from(JSON.stringify(manifest)).toString('base64')} -->`
    const notes = [`## Nexus North ${version}`, '', ...[...mapped].filter(([name]) => /\.(exe|dmg)$/.test(name)).map(([name, url]) => `- [${name}](${url})`), '', '主分发：Gitee；备用分发：GitHub。', '', marker].join('\n')
    if (!parseManifest(notes)) throw new Error('最终更新描述校验失败')
    await api(`/releases/${release.id}`, 'PATCH', { tag_name: `v${version}`, name: `Nexus North ${version}`, body: notes, prerelease: false })
    console.log(`Published https://gitee.com/${repository}/releases/tag/v${version}`)
  } finally {
    if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith('nexus-gitee-')) throw new Error('拒绝清理意外的临时目录')
    await fsp.rm(temporary, { recursive: true, force: true })
  }
}
module.exports = { publishGitee }
if (require.main === module) publishGitee().catch(error => { console.error(error.message); process.exitCode = 1 })
