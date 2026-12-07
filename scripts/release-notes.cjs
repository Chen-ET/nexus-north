const fs = require('node:fs')
const path = require('node:path')

const notesDir = path.join(__dirname, '..', 'release-notes')

function readNoteFile(name) {
  try {
    const text = fs.readFileSync(path.join(notesDir, name), 'utf8').replace(/\r\n/g, '\n').trim()
    return text || null
  } catch {
    return null
  }
}

/** 读取面向用户的版本说明；缺失时回退到 default.md。 */
function readReleaseNotes(version) {
  if (typeof version !== 'string' || !/^\d{1,6}(\.\d{1,6}){1,3}$/.test(version)) return null
  return readNoteFile(`${version}.md`) || readNoteFile('default.md')
}

/** 拼装 GitHub Release 正文（客户端 release-notes.json 也使用它）。 */
function buildReleaseBody({ version, links = [], macSigned = false, downloadMirror = '' }) {
  const notes = readReleaseNotes(version) || readNoteFile('default.md') || ''
  const macLine = macSigned
    ? 'Mac: Developer ID 签名并公证。'
    : 'Mac: 本地 ad-hoc 签名的内测包，未进行 Apple 公证；自动安装和桌面通知都需要正式签名版本。'
  const mirrorLine = downloadMirror ? `下载地址通过 ${downloadMirror} 镜像。` : ''
  return [
    `## Nexus North ${version}`,
    '',
    '### 更新内容',
    '',
    notes,
    '',
    ...links.map(link => `- ${link}`),
    '',
    `${macLine} macOS 仅发布 Apple Silicon，Intel 构建已停止。`,
    `${mirrorLine}客户端可点击“检查客户端更新”，更新不会强制重启未保存的工作。`.trim()
  ].join('\n').replace(/\n{3,}/g, '\n\n')
}

module.exports = { readReleaseNotes, buildReleaseBody }