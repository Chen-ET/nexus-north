export async function downloadAfterConfirmation(manual: boolean, confirm: () => Promise<boolean>, start: () => void | Promise<void>): Promise<boolean> {
  if (!manual || !await confirm()) return false
  await start()
  return true
}
// Controls native updater installation; unsigned Mac builds use a separate DMG download.
export function canDownloadUpdate(platform: string, installedMacSigned: boolean, releasedMacSigned: boolean): boolean {
  return platform === 'win32' || platform === 'darwin' && installedMacSigned && releasedMacSigned
}
export function downloadPage(feed: string): string {
  const url = new URL(feed)
  url.pathname = url.pathname.replace(/\/releases\/latest\/download\/?$/, '/releases/latest')
  url.search = ''; url.hash = ''
  return url.href
}
