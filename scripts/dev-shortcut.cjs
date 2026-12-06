const fs = require('node:fs')
const path = require('node:path')

/** Windows 会在开发版 electron.exe 启动后把它记进“开始菜单 → 最近添加”，这里负责清掉。 */
function devShortcutPath() {
  if (process.platform !== 'win32' || !process.env.APPDATA) return null
  return path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk')
}

function pointsToDevElectron(file) {
  try {
    const buffer = fs.readFileSync(file)
    const target = path.resolve(require('electron')).toLowerCase()
    return buffer.includes(Buffer.from(target, 'utf16le')) || buffer.toString('utf8').toLowerCase().includes(target)
  } catch {
    return false
  }
}

function cleanDevElectronShortcut() {
  const file = devShortcutPath()
  if (!file || !fs.existsSync(file)) return false
  // 只删除指向本项目 node_modules/electron 的快捷方式，避免误删正式安装。
  if (!pointsToDevElectron(file)) return false
  try {
    fs.rmSync(file, { force: true })
    return true
  } catch {
    return false
  }
}

module.exports = { cleanDevElectronShortcut }

if (require.main === module) {
  const removed = cleanDevElectronShortcut()
  console.log(removed ? '已清理开始菜单中的 Electron 开发项' : '没有需要清理的 Electron 开发项')
}