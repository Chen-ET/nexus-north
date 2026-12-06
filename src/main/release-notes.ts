/**
 * 更新说明来自发布仓库的 release-notes.json（由发布流水线随版本上传）。
 * 只接受纯文本，渲染端用 textContent 显示，避免执行远端 HTML。
 */
export interface ReleaseNotes {
  version: string
  notes: string
}
const MAX_BYTES = 20000
const MAX_NOTES = 6000

export function parseReleaseNotes(text: string): ReleaseNotes | null {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_BYTES) return null
  try {
    const data = JSON.parse(text) as { version?: unknown; notes?: unknown }
    if (typeof data.version !== 'string' || !/^\d{1,6}(\.\d{1,6}){1,3}(-[0-9A-Za-z.-]{1,20})?$/.test(data.version)) return null
    if (typeof data.notes !== 'string') return null
    const notes = data.notes.replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTES)
    if (!notes) return null
    return { version: data.version, notes }
  } catch { return null }
}