import { Menu, type BrowserWindow, type WebContentsView } from 'electron'
import assert from 'node:assert/strict'

export async function smokeSettings(win: BrowserWindow): Promise<void> {
  if (process.platform !== 'win32') return
  win.show()
  const view = win.contentView.children.find(child => 'webContents' in child && (child as WebContentsView).webContents.getURL().startsWith('desktop://workspace-nav/')) as WebContentsView | undefined
  assert.ok(view, '标题栏存在')
  if (view.webContents.isLoading()) await new Promise<void>(resolve => view.webContents.once('did-stop-loading', resolve))
  const sourceUrl = view.webContents.getURL()
  const original = Menu.prototype.popup
  let timeout: NodeJS.Timeout | undefined
  const opened = new Promise<Menu>((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('设置菜单未打开')), 5000)
    Menu.prototype.popup = function (options) {
      this.once('menu-will-show', () => {
        if (timeout) clearTimeout(timeout)
        resolve(this)
        setTimeout(() => this.closePopup(win), 80)
      })
      return original.call(this, options)
    }
  })
  try {
    const state = await view.webContents.executeJavaScript(`(() => {
      const button = document.querySelector('.settings-button')
      const r = button.getBoundingClientRect()
      return { href: button.href, width: r.width, right: r.right, viewport: innerWidth, region: getComputedStyle(button).getPropertyValue('-webkit-app-region') }
    })()`)
    assert.equal(state.href, 'desktop://action/settings')
    assert.equal(state.region, 'no-drag')
    assert.ok(state.width > 45)
    assert.ok(state.right <= state.viewport - 140, '设置不占用原生窗口控制区域')
    await view.webContents.executeJavaScript(`document.querySelector('.settings-button').click(); true`)
    const menu = await opened
    const labels = menu.items.map(item => item.label)
    for (const expected of ['安装已下载的更新', '打开日志目录', '桌面业务通知', '关闭窗口时', '刷新页面', '退出']) assert.ok(labels.includes(expected), expected)
    assert.equal(labels.includes('检查 Web 更新'), false, 'Web 更新入口应跟随工作台，而不是全局设置')
    assert.ok(labels.some(label => label.startsWith('检查客户端更新')))
    const webUpdate = await view.webContents.executeJavaScript(`(() => { const link = document.querySelector('.web-update'); return { href: link?.getAttribute('href'), text: link?.textContent.trim() } })()`)
    assert.deepEqual(webUpdate, { href: 'desktop://action/web-update', text: '检查 Web 更新' })
    assert.equal(menu.items.find(item => item.label === '桌面业务通知')?.type, 'checkbox')
    assert.equal(menu.items.find(item => item.label === '关闭窗口时')?.submenu?.items.length, 3)
    menu.closePopup(win)
    assert.equal(view.webContents.getURL(), sourceUrl, '打开设置不改变标题栏地址')
  } finally {
    Menu.prototype.popup = original
    if (timeout) clearTimeout(timeout)
  }
  console.log('SETTINGS_SMOKE_OK nativePopup=true sharedActions=true noDrag=true windowControlsClear=true')
}
