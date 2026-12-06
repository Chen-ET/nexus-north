import { nativeTheme, type BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { readPreferences } from '../core/preferences'

export async function runExperienceSmoke(win: BrowserWindow, hooks: {
  contents: Electron.WebContents
  setSite: (url: string) => void
  loadHome: () => void
  loadSite: () => void
  hasLoading: () => boolean
  saveWindow: () => void
  preferencesFile: string
}): Promise<void> {
  const server = createServer((request, response) => {
    setTimeout(() => {
      response.writeHead(request.url === '/fail' ? 503 : 200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end('<title>FixtureReady</title><div id="fixed-header" style="position:fixed;top:0;left:0;width:100%;height:40px">Fixed header</div><p>Local connection fixture</p>')
    }, 150)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Fixture failed')
  const root = `http://127.0.0.1:${address.port}`
  try {
    hooks.setSite(root + '/')
    nativeTheme.themeSource = 'dark'
    const started = once(hooks.contents, 'did-start-navigation')
    const loaded = once(hooks.contents, 'did-finish-load')
    hooks.loadSite()
    await started
    assert.equal(hooks.hasLoading(), true, '连接期间显示加载层')
    await loaded
    assert.equal(hooks.hasLoading(), false, '加载成功后移除加载层')
    assert.equal(await hooks.contents.executeJavaScript('document.title'), 'FixtureReady')
    let darkScheme = true
    for (let attempt = 0; attempt < 30 && darkScheme; attempt++) {
      darkScheme = await hooks.contents.executeJavaScript("matchMedia('(prefers-color-scheme: dark)').matches")
      if (darkScheme) await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.equal(darkScheme, false, '系统深色时业务页仍应固定浅色')
    if (process.platform === 'win32') {
      const fixedTop = await hooks.contents.executeJavaScript(`document.querySelector('#fixed-header').getBoundingClientRect().top`)
      assert.equal(fixedTop, 0, '业务页固定页头保留原始坐标')
      const businessView = win.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents === hooks.contents)
      assert.ok(businessView)
      assert.equal(businessView.getBounds().y, 32, '完整业务视图在标题栏下方独立布局')
    }
    hooks.setSite(root + '/fail')
    const failure = new Promise<void>(resolve => {
      const listener = () => {
        if (hooks.contents.getURL() === 'desktop://offline/') { hooks.contents.removeListener('did-finish-load', listener); resolve() }
      }
      hooks.contents.on('did-finish-load', listener)
    })
    hooks.loadSite()
    await failure
    assert.equal(await hooks.contents.executeJavaScript('document.title'), '工作台服务暂时异常')
    hooks.setSite(root + '/')
    const recovered = once(hooks.contents, 'did-finish-load')
    await hooks.contents.executeJavaScript("document.querySelector('a[href=\"desktop://action/retry\"]').click(); true")
    await recovered
    assert.equal(await hooks.contents.executeJavaScript('document.title'), 'FixtureReady', '点击重试成功恢复')
    const homeLoaded = once(hooks.contents, 'did-finish-load')
    hooks.loadHome()
    await homeLoaded
    const workspaceLoaded = once(hooks.contents, 'did-finish-load')
    await hooks.contents.executeJavaScript(`location.hash = 'top'; document.querySelector('.function-tile .tile-open').click(); true`)
    await workspaceLoaded
    assert.equal(await hooks.contents.executeJavaScript('document.title'), 'FixtureReady', '带锚点的首页入口仍能进入工作台')
    const nav = win.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().startsWith('desktop://workspace-nav/')) as Electron.WebContentsView | undefined
    assert.ok(nav, '工作台显示客户端退出入口')
    if (nav.webContents.isLoading()) await once(nav.webContents, 'did-finish-load')
    assert.equal(await nav.webContents.executeJavaScript("document.body.classList.contains('workspace')"), true, '工作台标题栏进入工作台模式')
    const { smokeSettings } = await import('./smoke-settings')
    await smokeSettings(win)
    const returned = once(hooks.contents, 'did-finish-load')
    await nav.webContents.executeJavaScript(`document.querySelector('.exit-workspace').click(); true`)
    await returned
    assert.equal(hooks.contents.getURL(), 'desktop://home/', '标题栏退出返回本地首页')
    hooks.saveWindow()
    const persisted = readPreferences(hooks.preferencesFile)
    assert.ok(persisted.window?.bounds.width)
    const maximized = once(win, 'maximize')
    win.maximize()
    await maximized
    hooks.saveWindow()
    assert.equal(readPreferences(hooks.preferencesFile).window?.maximized, true)
    console.log('EXPERIENCE_SMOKE_OK loading=true http503=true retry=true windowPersistence=true')
  } finally { server.closeAllConnections(); server.close(); nativeTheme.themeSource = 'system' }
}
