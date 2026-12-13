import { BrowserWindow, type WebContentsView } from 'electron'
import assert from 'node:assert/strict'

export async function smokeSettings(win: BrowserWindow): Promise<void> {
  if (process.platform !== 'win32') return
  win.show()
  const view = win.contentView.children.find(child => 'webContents' in child && (child as WebContentsView).webContents.getURL().startsWith('desktop://workspace-nav/')) as WebContentsView | undefined
  assert.ok(view, '标题栏存在')
  if (view.webContents.isLoading()) await new Promise<void>(resolve => view.webContents.once('did-stop-loading', resolve))
  const sourceUrl = view.webContents.getURL()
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
  let menuWindow: BrowserWindow | undefined
  for (let attempt = 0; attempt < 40 && !menuWindow; attempt++) {
    menuWindow = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().startsWith('desktop://settings-menu/'))
    if (!menuWindow) await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.ok(menuWindow, '自绘设置菜单未打开')
  if (menuWindow.webContents.isLoading()) await new Promise<void>(resolve => menuWindow!.webContents.once('did-stop-loading', resolve))
  const menu = await menuWindow.webContents.executeJavaScript(`(() => ({
    labels: [...document.querySelectorAll('.menu > a, .submenu summary, .submenu-panel a')].map(node => node.textContent.trim()),
    notifyChecked: document.querySelector('#notify').classList.contains('checked'),
    webAutoChecked: document.querySelector('#web-auto').classList.contains('checked'),
    closeChecked: document.querySelector('.submenu-panel a.checked')?.dataset.close,
    installDisabled: document.querySelector('#install-update').classList.contains('disabled')
  }))()`) as { labels: string[]; notifyChecked: boolean; webAutoChecked: boolean; closeChecked?: string; installDisabled: boolean }
  for (const expected of ['安装已下载的更新', '打开日志目录', '桌面业务通知', '关闭窗口时', '刷新页面', '退出']) {
    assert.ok(menu.labels.some(label => label.startsWith(expected)), expected)
  }
  assert.equal(menu.labels.includes('检查 Web 更新'), false, 'Web 更新入口应跟随工作台，而不是全局设置')
  assert.ok(menu.labels.some(label => label.startsWith('检查客户端更新')))
  assert.equal(menu.notifyChecked, true)
  // Web 自动检查默认关闭，配置了版本文件时开关可见。
  assert.equal(menu.webAutoChecked, false, 'Web 自动检查默认关闭')
  assert.ok(menu.labels.some(label => label.startsWith('Web 自动检查更新')))
  assert.ok(['ask', 'tray', 'exit'].includes(menu.closeChecked || ''))
  assert.equal(menu.installDisabled, true)
  await menuWindow.webContents.executeJavaScript(`document.querySelector('#notify').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(menuWindow.isDestroyed(), false, '切换桌面通知后菜单保持打开')
  assert.equal(await menuWindow.webContents.executeJavaScript(`document.querySelector('#notify').classList.contains('checked')`), false)
  await menuWindow.webContents.executeJavaScript(`document.querySelector('#notify').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(await menuWindow.webContents.executeJavaScript(`document.querySelector('#notify').classList.contains('checked')`), true)
  // Web 自动检查默认关闭，点一下应开启并保持菜单打开，再点一下关闭。
  await menuWindow.webContents.executeJavaScript(`document.querySelector('#web-auto').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(menuWindow.isDestroyed(), false, '切换 Web 自动检查后菜单保持打开')
  assert.equal(await menuWindow.webContents.executeJavaScript(`document.querySelector('#web-auto').classList.contains('checked')`), true)
  await menuWindow.webContents.executeJavaScript(`document.querySelector('#web-auto').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(await menuWindow.webContents.executeJavaScript(`document.querySelector('#web-auto').classList.contains('checked')`), false)
  if (process.env.NEXUS_MENU_SCREENSHOT) {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    mkdirSync(process.env.NEXUS_MENU_SCREENSHOT, { recursive: true })
    writeFileSync(join(process.env.NEXUS_MENU_SCREENSHOT, 'settings-menu.png'), (await menuWindow.webContents.capturePage()).toPNG())
  }
  const webUpdate = await view.webContents.executeJavaScript(`(() => { const link = document.querySelector('.web-update'); return { href: link?.getAttribute('href'), text: link?.textContent.trim() } })()`)
  assert.deepEqual(webUpdate, { href: 'desktop://action/web-update', text: '检查 Web 更新' })
  menuWindow.close()
  assert.equal(view.webContents.getURL(), sourceUrl, '打开设置不改变标题栏地址')
  console.log('SETTINGS_SMOKE_OK customPopup=true sharedActions=true noDrag=true windowControlsClear=true')
}
