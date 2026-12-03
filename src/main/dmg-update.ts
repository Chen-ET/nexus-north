import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
export interface DmgAsset { url: string; filename: string; sha512: string; size: number; version: string }
export interface DmgUpdateInfo { version: string; files?: ReadonlyArray<{ url: string; sha512: string; size?: number }> }
export function selectDmg(info: DmgUpdateInfo, arch: 'arm64' | 'x64', feed: string): DmgAsset {
  const candidates = (info.files || []).filter(file => {
    try { return new URL(file.url, feed).pathname.toLowerCase().endsWith('.dmg') } catch { return false }
  })
  const selected = candidates.find(file => file.url.includes(`-${arch}.dmg`)) || candidates.find(file => file.url.includes('-universal.dmg'))
  if (!selected) throw new Error(`更新中没有 ${arch} 的 DMG 安装包`)
  const url = new URL(selected.url, feed)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('DMG 更新地址必须使用 HTTPS')
  const filename = decodeURIComponent(path.posix.basename(url.pathname))
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.dmg$/.test(filename)) throw new Error('无效的 DMG 文件名')
  if (!Number.isSafeInteger(selected.size) || selected.size! <= 0) throw new Error('DMG 更新描述缺少有效长度')
  const digest = Buffer.from(selected.sha512 || '', 'base64')
  if (digest.length !== 64 || digest.toString('base64') !== selected.sha512) throw new Error('DMG 更新描述缺少有效 SHA-512')
  return { url: url.href, filename, sha512: selected.sha512, size: selected.size!, version: info.version }
}
export async function verifyDmg(file: string, asset: DmgAsset): Promise<boolean> {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.isSymbolicLink() || info.size !== asset.size) return false
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    return timingSafeEqual(hash.digest(), Buffer.from(asset.sha512, 'base64'))
  } catch { return false }
}
export interface DmgDownloadProgress { transferred: number; total: number; bytesPerSecond: number }
export async function downloadDmg(asset: DmgAsset, directory: string, options: {
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>
  onProgress?: (percent: number, stats?: DmgDownloadProgress) => void
  signal?: AbortSignal
} = {}): Promise<string> {
  const cache = path.resolve(directory)
  if (path.basename(asset.filename) !== asset.filename || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.dmg$/.test(asset.filename)) throw new Error('无效的 DMG 缓存路径')
  await mkdir(cache, { recursive: true })
  const destination = path.join(cache, asset.filename)
  if (await verifyDmg(destination, asset)) { options.onProgress?.(100, { transferred: asset.size, total: asset.size, bytesPerSecond: 0 }); return destination }
  const temporary = `${destination}.part-${randomUUID()}`
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10 * 60 * 1000)]) : AbortSignal.timeout(10 * 60 * 1000)
  let handle: Awaited<ReturnType<typeof open>> | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await (options.fetcher || fetch)(asset.url, { signal, credentials: 'omit', cache: 'no-store' })
    if (!response.ok || !response.body) throw new Error(`DMG 下载失败（HTTP ${response.status}）`)
    if (response.url && new URL(response.url).protocol !== 'https:') throw new Error('DMG 下载不能降级到非 HTTPS')
    handle = await open(temporary, 'wx', 0o600)
    reader = response.body.getReader()
    const hash = createHash('sha512')
    const started = Date.now()
    let received = 0
    options.onProgress?.(0, { transferred: 0, total: asset.size, bytesPerSecond: 0 })
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      received += value.length
      if (received > asset.size) throw new Error('DMG 文件长度超出更新描述')
      hash.update(value)
      let offset = 0
      while (offset < value.length) {
        const result = await handle.write(value, offset, value.length - offset)
        if (!result.bytesWritten) throw new Error('DMG 缓存写入失败')
        offset += result.bytesWritten
      }
      const seconds = Math.max(0.001, (Date.now() - started) / 1000)
      options.onProgress?.(Math.min(99, received / asset.size * 100), { transferred: received, total: asset.size, bytesPerSecond: received / seconds })
    }
    if (received !== asset.size) throw new Error('DMG 文件长度与更新描述不一致')
    if (!timingSafeEqual(hash.digest(), Buffer.from(asset.sha512, 'base64'))) throw new Error('DMG 文件完整性校验失败')
    await handle.close(); handle = undefined
    await rename(temporary, destination)
    options.onProgress?.(100, { transferred: asset.size, total: asset.size, bytesPerSecond: 0 })
    return destination
  } finally {
    await reader?.cancel().catch(() => {})
    await handle?.close().catch(() => {})
    // Only this invocation's exclusive, UUID-named temporary file can be removed.
    await unlink(temporary).catch(() => {})
  }
}
