import type { UpdateInfo } from 'electron-updater'
export function sameUpdatePayload(expected: UpdateInfo, actual: UpdateInfo): boolean {
  const hashes = (info: UpdateInfo) => (info.files || []).map(file => `${file.sha512}:${file.size}`).sort().join('|')
  return expected.version === actual.version && Boolean(expected.files?.length) && hashes(expected) === hashes(actual)
    && (expected as UpdateInfo & { macSigned?: boolean }).macSigned === (actual as UpdateInfo & { macSigned?: boolean }).macSigned
}
export async function downloadWithFallback<T extends UpdateInfo>(options: {
  expected: T
  primary: () => Promise<unknown>
  backup?: () => Promise<{ info: T; download: () => Promise<unknown> }>
  onFallback: (error: unknown) => void
}): Promise<void> {
  try { await options.primary() } catch (error) {
    if (!options.backup) throw error
    options.onFallback(error)
    const backup = await options.backup()
    if (!sameUpdatePayload(options.expected, backup.info)) throw new Error('备用源版本或文件校验与已确认更新不一致，请重新检查更新')
    await backup.download()
  }
}
