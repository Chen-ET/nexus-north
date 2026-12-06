/**
 * 判断链接是否应当用应用内图片预览打开。
 * 附件图片常来自 OSS 等其他域名，不能因为不同源就要求用户去浏览器。
 * SVG 也走 <img> 预览，不当作可执行页面加载。
 */
const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i
const MAX_URL_LENGTH = 4096
const MAX_DATA_URL_LENGTH = 2_000_000

export function isPreviewableMediaUrl(value: string): boolean {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_URL_LENGTH) return false
  let url: URL
  try { url = new URL(value.trim()) } catch { return false }
  if (url.username || url.password) return false
  if (url.protocol === 'data:') return /^data:image\//i.test(url.href) && url.href.length <= MAX_DATA_URL_LENGTH
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  return IMAGE_EXTENSIONS.test(url.pathname)
}