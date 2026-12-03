import type { BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { readPreferences } from './preferences'

export async function runExperienceSmoke(win: BrowserWindow, hooks: {
  setSite: (url: string) => void
  loadSite: () => void
  hasLoading: () => boolean
  saveWindow: () => void
  preferencesFile: string
}): Promise<void> {
  const server = createServer((request, response) => {
    setTimeout(() => {
      response.writeHead(request.url === '/fail' ? 503 : 200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end('<title>FixtureReady</title><p>Local connection fixture</p>')
    }, 150)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Fixture failed')
  const root = `http://127.0.0.1:${address.port}`
  try {
    hooks.setSite(root + '/')
    const started = once(win.webContents, 'did-start-navigation')
    const loaded = once(win.webContents, 'did-finish-load')
    hooks.loadSite()
    await started
    assert.equal(hooks.hasLoading(), true, '连接期间显示加载层')
    await loaded
    assert.equal(hooks.hasLoading(), false, '加载成功后移除加载层')
    assert.equal(await win.webContents.executeJavaScript('document.title'), 'FixtureReady')
    hooks.setSite(root + '/fail')
    const failure = new Promise<void>(resolve => {
      const listener = () => {
        if (win.webContents.getURL() === 'desktop://offline/') { win.webContents.removeListener('did-finish-load', listener); resolve() }
      }
      win.webContents.on('did-finish-load', listener)
    })
    hooks.loadSite()
    await failure
    assert.equal(await win.webContents.executeJavaScript('document.title'), '工作台服务暂时异常')
    hooks.setSite(root + '/')
    const recovered = once(win.webContents, 'did-finish-load')
    await win.webContents.executeJavaScript("document.querySelector('a[href=\"desktop://action/retry\"]').click(); true")
    await recovered
    assert.equal(await win.webContents.executeJavaScript('document.title'), 'FixtureReady', '点击重试成功恢复')
    hooks.saveWindow()
    const persisted = readPreferences(hooks.preferencesFile)
    assert.ok(persisted.window?.bounds.width)
    const maximized = once(win, 'maximize')
    win.maximize()
    await maximized
    hooks.saveWindow()
    assert.equal(readPreferences(hooks.preferencesFile).window?.maximized, true)
    console.log('EXPERIENCE_SMOKE_OK loading=true http503=true retry=true windowPersistence=true')
  } finally { server.closeAllConnections(); server.close() }
}
