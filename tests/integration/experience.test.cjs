const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { restoreBounds, readPreferences, writePreferences, closeAction } = require('../../dist/main/core/preferences.js')
const { RotatingLogger, redact } = require('../../dist/main/core/logger.js')
const { connectionProblem, statusPage } = require('../../dist/main/core/connection.js')
const primary = { x: 0, y: 0, width: 1920, height: 1040 }
function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-north-test-'))
  t.after(() => { assert.equal(path.dirname(directory), os.tmpdir()); fs.rmSync(directory, { recursive: true, force: true }) })
  return directory
}
test('恢复正常窗口和负坐标显示器，断开的显示器回退到主屏', () => {
  const secondary = { x: -1920, y: 0, width: 1920, height: 1080 }
  const saved = { x: -1800, y: 100, width: 1200, height: 800 }
  assert.deepEqual(restoreBounds(saved, [primary, secondary], primary), saved)
  const recovered = restoreBounds(saved, [primary], primary)
  assert.ok(recovered.x >= 0 && recovered.x + recovered.width <= primary.width)
  assert.ok(recovered.y >= 0 && recovered.y + recovered.height <= primary.height)
  const small = { x: 0, y: 0, width: 800, height: 600 }
  assert.deepEqual(restoreBounds(saved, [small], small), { x: 0, y: 0, width: 800, height: 600 })
})
test('保存并重新读取最大化状态和关闭选择，损坏偏好可以恢复', t => {
  const file = path.join(temporary(t), 'preferences.json')
  const preferences = { window: { bounds: { x: 10, y: 20, width: 1200, height: 800 }, maximized: true }, closeBehavior: 'tray' }
  writePreferences(file, preferences)
  assert.deepEqual(readPreferences(file), preferences)
  writePreferences(file, { ...preferences, closeBehavior: 'exit' })
  assert.equal(readPreferences(file).closeBehavior, 'exit')
  fs.writeFileSync(file, 'invalid json')
  assert.deepEqual(readPreferences(file), {})
  fs.writeFileSync(file, '{"window":{"bounds":{"x":null,"y":0,"width":-1,"height":2}}}')
  assert.deepEqual(readPreferences(file), {})
})
test('首次关闭询问，记住选择后直接执行，没有托盘时退出', () => {
  assert.equal(closeAction(undefined, true), 'ask')
  assert.equal(closeAction('tray', true), 'tray')
  assert.equal(closeAction('exit', true), 'exit')
  assert.equal(closeAction('tray', false), 'exit')
})
test('日志轮转只保留指定历史份数并脱敏', t => {
  const directory = temporary(t)
  const logger = new RotatingLogger(directory, 150, 3)
  for (let index = 0; index < 10; index++) logger.write(`entry-${index} https://user:pass@example.com/social-login?code=secret&token=secret ${'x'.repeat(50)}`)
  const files = fs.readdirSync(directory).sort()
  assert.deepEqual(files, ['desktop.log', 'desktop.log.1', 'desktop.log.2', 'desktop.log.3'])
  assert.match(fs.readFileSync(logger.file, 'utf8'), /entry-9/)
  for (const file of files) assert.doesNotMatch(fs.readFileSync(path.join(directory, file), 'utf8'), /secret|user:pass/)
  assert.doesNotMatch(redact('token=private password=hidden'), /private|hidden/)
})
test('错误分类区分 DNS、断网、超时、证书与服务异常', () => {
  assert.equal(connectionProblem(-105).title, '无法解析工作台地址')
  assert.equal(connectionProblem(-106).title, '网络已断开')
  assert.equal(connectionProblem('TIMEOUT').title, '连接超时')
  assert.equal(connectionProblem(-202).title, '安全连接验证失败')
  assert.equal(connectionProblem(503).title, '工作台服务暂时异常')
  const html = statusPage(false, { title: '<script>', message: '"bad"', code: '<img>' }, 'https://example.com')
  assert.doesNotMatch(html, /<script>|<img>/)
  assert.match(html, /desktop:\/\/action\/retry/)
})

