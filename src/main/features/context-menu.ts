/**
 * 页面右键菜单的菜单项策略。纯函数，便于测试；不依赖 Electron。
 * 覆盖图像、链接、文本选择、可编辑区域和空白页面，
 * 主工作台、内嵌页面与 window.open 打开的子窗口共用同一套菜单。
 */
export type ContextAction =
  | 'open-image' | 'save-image' | 'copy-image' | 'copy-image-link'
  | 'open-link' | 'copy-link'
  | 'copy' | 'cut' | 'paste' | 'select-all'
  | 'reload'

export interface PageContext {
  isEditable: boolean
  selectionText: string
  linkURL: string
  mediaType: string
  srcURL: string
}

export interface ContextMenuItem {
  action?: ContextAction
  label?: string
  separator?: boolean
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
  if (items.length) items.push({ separator: true })
  items.push({ action: 'reload', label: '刷新页面' })
  return items
}