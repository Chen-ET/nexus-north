export interface MirrorDefinition { id: string; label: string; prefix: string }
export interface UpdateSourceDefinition { id: string; label: string; prefix: string; feed: string; official: boolean }
export interface UpdateSourceProbe {
  id: string; label: string; official: boolean; feed: string
  ok: boolean; latencyMs?: number; version?: string; error?: string
}
export function buildUpdateSources(repository: string, mirrors: MirrorDefinition[]): UpdateSourceDefinition[] {
  const latest = `https://github.com/${repository}/releases/latest/download/`
  const seen = new Set<string>()
  const list: UpdateSourceDefinition[] = []
  for (const mirror of mirrors) {
    if (!/^[a-z0-9-]+$/.test(mirror.id) || typeof mirror.label !== 'string' || !mirror.label || seen.has(mirror.id)) continue
    const prefix = typeof mirror.prefix === 'string' ? mirror.prefix : ''
    let feed: string
    try {
      const parsed = new URL(prefix + latest)
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) continue
      feed = parsed.href
    } catch { continue }
    seen.add(mirror.id)
    list.push({ id: mirror.id, label: mirror.label, prefix, feed, official: false })
  }
  list.push({ id: 'github', label: 'GitHub 官方直连', prefix: '', feed: latest, official: true })
  return list
}
export function parseUpdateVersion(text: string): string | undefined {
  const match = /(?:^|\n)version:\s*['"]?(\d+\.\d+\.\d+)['"]?/.exec(text)
  return match?.[1]
}
export function fastestSource(probes: UpdateSourceProbe[]): UpdateSourceProbe | undefined {
  return probes.filter(probe => probe.ok && typeof probe.latencyMs === 'number')
    .sort((a, b) => (a.latencyMs! - b.latencyMs!) || (a.official ? 1 : 0) - (b.official ? 1 : 0))[0]
}