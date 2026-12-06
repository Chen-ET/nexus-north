const { spawn } = require('node:child_process')
const path = require('node:path')
const { cleanDevElectronShortcut } = require('./dev-shortcut.cjs')

// Windows 会把开发版 electron.exe 记进开始菜单“最近添加”，启动前/退出后各清理一次。
cleanDevElectronShortcut()

const environment = { ...process.env }
// Electron-based terminals may set this for their Node child processes.
// Clear it for this child only so the desktop launches in Electron GUI mode.
delete environment.ELECTRON_RUN_AS_NODE
const child = spawn(require('electron'), [path.resolve(__dirname, '..'), ...process.argv.slice(2)], {
  env: environment, stdio: 'inherit', windowsHide: false
})
child.on('error', error => { console.error(error); process.exitCode = 1 })
child.on('exit', code => {
  cleanDevElectronShortcut()
  process.exitCode = code ?? 1
})