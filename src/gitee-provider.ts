import { Provider, type ProviderRuntimeOptions, resolveFiles } from 'electron-updater/out/providers/Provider'
import type { AppUpdater, UpdateInfo } from 'electron-updater'
import type { CustomPublishOptions } from 'builder-util-runtime'

export const MANIFEST_START = '<!-- nexus-update-v1:'
export interface MirrorManifest { version: string; windows: UpdateInfo; mac: UpdateInfo & { macSigned?: boolean } }
export function parseManifest(body: string): MirrorManifest | undefined {
  const encoded = body.match(/<!-- nexus-update-v1:([A-Za-z0-9+/=]+) -->/)?.[1]
  if (!encoded) return undefined
  const value = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as MirrorManifest
  if (!/^\d+\.\d+\.\d+$/.test(value.version)) throw new Error('Gitee 版本信息格式错误')
  for (const info of [value.windows, value.mac]) {
    if (!info || info.version !== value.version || !info.files?.length) throw new Error('Gitee 版本附件尚未齐全')
    for (const file of info.files) {
      const url = new URL(file.url)
      if (url.protocol !== 'https:' || url.hostname !== 'gitee.com' || url.username || url.password || !/\.(exe|zip|dmg)$/.test(url.pathname)) throw new Error('Gitee 附件地址无效')
      if (!Number.isSafeInteger(file.size) || file.size! <= 0 || Buffer.from(file.sha512 || '', 'base64').length !== 64) throw new Error('Gitee 附件缺少完整性信息')
    }
  }
  return value
}
export function compareStable(a: string, b: string): number {
  const first = a.split('.').map(Number); const second = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (first[i] !== second[i]) return Math.sign(first[i] - second[i])
  return 0
}
export class GiteeProvider extends Provider<UpdateInfo> {
  private readonly repository: string
  private readonly platform: string
  constructor(options: CustomPublishOptions & { repository?: string }, _updater: AppUpdater, runtime: ProviderRuntimeOptions) {
    super({ ...runtime, isUseMultipleRangeRequest: false })
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repository || '')) throw new Error('无效的 Gitee 更新仓库')
    this.repository = options.repository!
    this.platform = runtime.platform
  }
  async getLatestVersion(): Promise<UpdateInfo> {
    const raw = await this.httpRequest(new URL(`https://gitee.com/api/v5/repos/${this.repository}/releases?per_page=100&direction=desc`), { Accept: 'application/json' })
    const releases = JSON.parse(raw || 'null') as Array<{ tag_name: string; body: string; prerelease: boolean }>
    if (!Array.isArray(releases)) throw new Error('Gitee 更新列表格式错误')
    const ready = releases.filter(release => !release.prerelease).map(release => {
      const manifest = parseManifest(release.body || '')
      if (manifest && release.tag_name !== `v${manifest.version}`) throw new Error('Gitee 标签与更新版本不一致')
      return manifest
    }).filter((value): value is MirrorManifest => Boolean(value)).sort((a, b) => compareStable(b.version, a.version))
    if (!ready.length) throw new Error('Gitee 暂无已验证完整版本')
    return this.platform === 'darwin' ? ready[0].mac : ready[0].windows
  }
  resolveFiles(info: UpdateInfo) { return resolveFiles(info, new URL('https://gitee.com/')) }
}
