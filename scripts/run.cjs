const { spawn } = require('node:child_process')
const path = require('node:path')
const environment = { ...process.env }
// Electron-based terminals may set this for their Node child processes.
// Clear it for this child only so the desktop launches in Electron GUI mode.
delete environment.ELECTRON_RUN_AS_NODE
const child = spawn(require('electron'), [path.resolve(__dirname, '..'), ...process.argv.slice(2)], {
  env: environment, stdio: 'inherit', windowsHide: false
})
child.on('error', error => { console.error(error); process.exitCode = 1 })
child.on('exit', code => { process.exitCode = code ?? 1 })
