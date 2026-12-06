const { test } = require('node:test')
const assert = require('node:assert/strict')
const { enforceMacInstallLocation } = require('../../dist/main/platform/mac-install-location.js')
function fixture(overrides = {}) {
  const calls = { ask: 0, move: 0, errors: [] }
  const hooks = { platform: 'darwin', packaged: true, inApplications: () => false,
    askMove: async () => { calls.ask++; return true },
    move: () => { calls.move++; return true },
    confirmConflict: () => false,
    showFailure: async message => { calls.errors.push(message) }, ...overrides }
  return { calls, hooks }
}
test('Windows、开发模式和已安装应用均正常启动，不调用移动接口', async () => {
  for (const override of [{ platform: 'win32' }, { packaged: false }, { inApplications: () => true }]) {
    const { calls, hooks } = fixture(override)
    assert.equal(await enforceMacInstallLocation(hooks), 'continue')
    assert.equal(calls.ask, 0); assert.equal(calls.move, 0)
  }
})
test('从 DMG 或下载目录打开时，取消只能退出，不能继续运行', async () => {
  const { calls, hooks } = fixture({ askMove: async () => false })
  assert.equal(await enforceMacInstallLocation(hooks), 'exit')
  assert.equal(calls.move, 0)
})
test('移动成功交给原生 API 重启，当前进程不进入业务启动', async () => {
  const { calls, hooks } = fixture()
  assert.equal(await enforceMacInstallLocation(hooks), 'moved')
  assert.equal(calls.ask, 1); assert.equal(calls.move, 1)
})
test('移动取消、冲突或异常时明确提示并退出', async () => {
  for (const move of [() => false, () => { throw new Error('copy denied') }]) {
    const { calls, hooks } = fixture({ move })
    assert.equal(await enforceMacInstallLocation(hooks), 'exit')
    assert.equal(calls.errors.length, 1)
  }
})
test('同名应用冲突交给明确确认，不默认覆盖', async () => {
  let conflict
  const { hooks } = fixture({ confirmConflict: type => { conflict = type; return false },
    move: options => options.conflictHandler('exists') })
  assert.equal(await enforceMacInstallLocation(hooks), 'exit')
  assert.equal(conflict, 'exists')
})

