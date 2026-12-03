import { Provider, parseUpdateInfo, resolveFiles, type ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider'
import type { AppUpdater, UpdateInfo } from 'electron-updater'
import type { CustomPublishOptions } from 'builder-util-runtime'

interface MirrorOptions extends CustomPublishOptions {
  feedUrl?: string
  prefix?: string
}

function githubOriginal(value: string): string {
  const index = value.indexOf('https://github.com/')
  return index >= 0 ? value.slice(index) : value
}
export class MirrorProvider extends Provider<UpdateInfo> {
  private readonly feed: URL
  private readonly prefix: string
  private readonly channelFile: string
  constructor(options: MirrorOptions, _updater: AppUpdater, runtime: ProviderRuntimeOptions) {
    super({ ...runtime, isUseMultipleRangeRequest: false })
    try { this.feed = new URL(options.feedUrl || '') } catch { throw new Error('更新源地址无效') }
    if (this.feed.protocol !== 'https:' || this.feed.username || this.feed.password) throw new Error('更新源必须使用 HTTPS')
    this.prefix = options.prefix || ''
    if (this.prefix && !/^https:\/\/[^/]+\/$/.test(this.prefix)) throw new Error('镜像前缀无效')
    this.channelFile = runtime.platform === 'darwin' ? 'latest-mac.yml' : 'latest.yml'
  }
  async getLatestVersion(): Promise<UpdateInfo> {
    const channelUrl = new URL(this.channelFile, this.feed)
    const raw = await this.httpRequest(channelUrl)
    const info = parseUpdateInfo(raw, this.channelFile, channelUrl)
    for (const file of info.files || []) {
      const original = githubOriginal(file.url)
      file.url = this.prefix ? this.prefix + original : original
    }
    return info
  }
  resolveFiles(info: UpdateInfo) { return resolveFiles(info, this.feed) }
}