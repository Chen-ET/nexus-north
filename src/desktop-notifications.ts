export interface DesktopMessage { scope: string; id: string; desktopNotification: true; title: string; body: string; route: string }
export function safeRoute(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return null
  try {
    const decoded = decodeURIComponent(value)
    if (decoded.startsWith('//') || /[\\\u0000-\u001f]/.test(decoded)) return null
    const base = 'https://desktop.invalid'
    return new URL(value, base).origin === base ? value : null
  } catch { return null }
}
export class NotificationGate {
  private scope: string | null = null
  private seen = new Set<string>()
  setContext(scope: string | null): void {
    if (scope !== this.scope) { this.scope = scope; this.seen.clear() }
  }
  getContext(): string | null { return this.scope }
  accept(raw: unknown): DesktopMessage | null {
    if (!raw || typeof raw !== 'object') return null
    const data = raw as Record<string, unknown>
    if (!this.scope || data.scope !== this.scope || data.desktopNotification !== true || typeof data.id !== 'string' || !/^\d{1,24}$/.test(data.id)) return null
    if (typeof data.title !== 'string' || typeof data.body !== 'string' || data.title.length > 150 || data.body.length > 1000) return null
    const route = safeRoute(data.route)
    if (!route || this.seen.has(data.id)) return null
    this.seen.add(data.id)
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value!)
    return { scope: this.scope, id: data.id, desktopNotification: true, title: data.title, body: data.body, route }
  }
}
