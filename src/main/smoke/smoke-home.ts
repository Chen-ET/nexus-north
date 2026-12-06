import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export async function smokeHome(win: BrowserWindow, contents: WebContents, screenshotDirectory?: string): Promise<void> {
  win.show()
  const inspect = () => contents.executeJavaScript(`(() => {
    const tile = document.querySelector('.function-tile')
    return {
      entries: document.querySelectorAll('.function-tile').length,
      href: tile.querySelector('.tile-open').getAttribute('href'),
      webUpdateHref: tile.querySelector('.tile-menu a').getAttribute('href'),
      moreExpanded: tile.querySelector('.tile-more').getAttribute('aria-expanded'),
      iconWidth: document.querySelector('.jelly-icon').getBoundingClientRect().width,
      headerHidden: getComputedStyle(document.querySelector('.top')).display === 'none',
      overflow: document.documentElement.scrollHeight > innerHeight + 1,
      inlineHandlers: document.querySelectorAll('[onclick]').length,
      noticeOpen: document.querySelector('#login-notice').open,
      slide: document.querySelector('#slide-count').textContent,
      quickHref: document.querySelector('.quick-item')?.getAttribute('href') || '',
      quickLabel: document.querySelector('.quick-item strong')?.textContent || '',
      quickCount: document.querySelectorAll('.quick-item').length,
      preview: document.body.textContent.includes('设计预览')
    }
  })()`)
  for (const size of [[1000, 680], [1440, 960]]) {
    win.setContentSize(size[0], size[1])
    await new Promise(resolve => setTimeout(resolve, 150))
    const state = await inspect()
    assert.equal(state.entries, 1)
    assert.equal(state.href, 'desktop://action/workspace')
    assert.equal(state.webUpdateHref, 'desktop://action/web-update')
    assert.equal(state.moreExpanded, 'false')
    assert.ok(state.iconWidth >= 86, `图标尺寸 ${state.iconWidth}，容器 ${size.join('×')}`)
    assert.equal(state.overflow, false, `首页应适配 ${size.join('×')} 容器`)
    assert.equal(state.inlineHandlers, 0)
    assert.equal(state.preview, false)
    assert.equal(state.quickCount, 1, '工作应用面板应包含一个快捷功能')
    assert.equal(state.quickHref, 'desktop://action/ticket-compose')
    assert.equal(state.quickLabel, '新建客服工单')
    if (process.platform === 'win32') assert.equal(state.headerHidden, true)
  }
  let health
  for (let attempt = 0; attempt < 45; attempt++) {
    health = await contents.executeJavaScript(`(() => { const node = document.querySelector('[data-business-health]'); return { className: node.className, text: node.textContent.trim() } })()`)
    if (!health.className.includes('is-pending')) break
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  assert.ok(!health!.className.includes('is-pending'), '业务可用性应在超时内给出结果')
  assert.ok(health!.text.length > 0)
  await contents.executeJavaScript(`document.querySelector('.tile-more').click(); true`)
  assert.equal((await inspect()).moreExpanded, 'true')
  await contents.executeJavaScript(`document.querySelector('.tile-more').click(); true`)
  assert.equal((await inspect()).moreExpanded, 'false')
  await contents.executeJavaScript(`document.querySelector('[data-slide="1"]').click(); true`)
  assert.equal((await inspect()).slide, '02 / 03')
  await contents.executeJavaScript(`document.querySelector('[data-slide="0"]').click(); document.querySelector('[data-notice="login-notice"]').click(); true`)
  assert.equal((await inspect()).noticeOpen, true)
  await contents.executeJavaScript(`document.querySelector('#login-notice').open = false; true`)
  if (screenshotDirectory) {
    mkdirSync(screenshotDirectory, { recursive: true })
    await new Promise(resolve => setTimeout(resolve, 700))
    writeFileSync(path.join(screenshotDirectory, 'home.png'), (await contents.capturePage()).toPNG())
    const titlebar = win.contentView.children.find(view => 'webContents' in view && (view as WebContentsView).webContents.getURL() === 'desktop://workspace-nav/') as WebContentsView | undefined
    if (titlebar) writeFileSync(path.join(screenshotDirectory, 'titlebar.png'), (await titlebar.webContents.capturePage()).toPNG())
  }
  const { smokeSettings } = await import('./smoke-settings')
  await smokeSettings(win)
  console.log('HOME_SMOKE_OK responsive=true oneRealEntry=true carousel=true notices=true noInlineHandlers=true')
}
