import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
export function redact(message: string): string {
  return message.replace(/https?:\/\/[^\s<>"']+/g, value => {
    try { const url = new URL(value); return url.origin + url.pathname } catch { return '[URL]' }
  }).replace(/((?:access_token|refresh_token|token|code|password|authorization)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]').slice(0, 8192)
}
export class RotatingLogger {
  readonly file: string
  constructor(directory: string, private maxBytes = 1024 * 1024, private archives = 3) {
    mkdirSync(directory, { recursive: true })
    this.file = path.resolve(directory, 'desktop.log')
  }
  write(message: string): void {
    const line = `${new Date().toISOString()} ${redact(message)}\n`
    console.log(redact(message))
    try {
      if (existsSync(this.file) && statSync(this.file).size + Buffer.byteLength(line) > this.maxBytes) {
        // Only rotate this logger's fixed filenames inside its resolved directory.
        const oldest = `${this.file}.${this.archives}`
        if (existsSync(oldest)) unlinkSync(oldest)
        for (let index = this.archives - 1; index >= 1; index--) {
          const source = `${this.file}.${index}`
          if (existsSync(source)) renameSync(source, `${this.file}.${index + 1}`)
        }
        renameSync(this.file, `${this.file}.1`)
      }
      appendFileSync(this.file, line)
    } catch (error) { console.error('日志写入失败:', String(error)) }
  }
}
