import { readFileSync } from 'node:fs'
import path from 'node:path'
export const BRAND: Readonly<{ name: string; appId: string; packageName: string; tagline: string; icon: string; windowsIcon: string; trayIcon: string; macIcon: string; macTrayIcon: string }> = Object.freeze(JSON.parse(readFileSync(path.join(__dirname, '..', '..', '..', 'config', 'branding.json'), 'utf8')))
