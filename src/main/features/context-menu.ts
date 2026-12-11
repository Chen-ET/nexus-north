/**
 * 页面右键菜单的菜单项策略。纯函数，便于测试；不依赖 Electron。
 * 覆盖图像、链接、文本选择、可编辑区域和空白页面，
 * 主工作台、内嵌页面与 window.open 打开的子窗口共用同一套菜单。
 */
export type ContextAction =
  | 'open-image' | 'save-image' | 'copy-image' | 'copy-image-link'
  | 'open-link' | 'copy-link'
  | 'copy' | 'cut' | 'paste' | 'select-all'
  | 'copy-page-url' | 'open-external'
  | 'reload'

export interface PageContext {
  isEditable: boolean
  selectionText: string
  linkURL: string
  mediaType: string
  srcURL: string
  /**
   * 顶层页面地址，用于“复制当前网页链接”和“在外部浏览器打开”。
   * 只有业务站点的 http(s) 页面才传值；desktop:// 本地页、图片预览和授权页传空串，
   * 这两项不会出现。
   */
  pageURL: string
}

export interface ContextMenuItem {
  action?: ContextAction
  label?: string
  separator?: boolean
}

function isWebAddress(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

export function buildPageContextMenu(context: PageContext): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  const hasImage = context.mediaType === 'image' && Boolean(context.srcURL)
  if (hasImage) {
    items.push(
      { action: 'open-image', label: '在浏览器中打开图像' },
      { action: 'save-image', label: '将图像另存为…' },
      { action: 'copy-image', label: '复制图像' },
      { action: 'copy-image-link', label: '复制图像链接' }
    )
  }
  if (context.linkURL) {
    if (items.length) items.push({ separator: true })
    items.push({ action: 'open-link', label: '在浏览器中打开链接' }, { action: 'copy-link', label: '复制链接地址' })
  }
  if (context.isEditable) {
    if (items.length) items.push({ separator: true })
    items.push(
      { action: 'cut', label: '剪切' },
      { action: 'copy', label: '复制' },
      { action: 'paste', label: '粘贴' },
      { action: 'select-all', label: '全选' }
    )
  } else if (context.selectionText.trim()) {
    if (items.length) items.push({ separator: true })
    items.push({ action: 'copy', label: '复制' })
  }
  // 页面级操作固定放在刷新之前：复制的是当前 SPA 路由地址，外部浏览器打开同一地址。
  if (isWebAddress(context.pageURL)) {
    if (items.length) items.push({ separator: true })
    items.push(
      { action: 'copy-page-url', label: '复制当前网页链接' },
      { action: 'open-external', label: '在外部浏览器打开' }
    )
  }
  if (items.length) items.push({ separator: true })
  items.push({ action: 'reload', label: '刷新页面' })
  return items
}