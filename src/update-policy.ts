export function canDownloadUpdate(platform: string, installedMacSigned: boolean, releasedMacSigned: boolean): boolean {
  return platform === 'win32' || platform === 'darwin' && installedMacSigned && releasedMacSigned
}
export function downloadPage(feed: string): string {
  const url = new URL(feed)
  url.pathname = url.pathname.replace(/\/releases\/latest\/download\/?$/, '/releases/latest')
  url.search = ''; url.hash = ''
  return url.href
}
