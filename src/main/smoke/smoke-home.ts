import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export async function smokeHome(win: BrowserWindow, contents: WebContents, screenshotDirectory?: string): Promise<void> {
  win.show()
  await new Promise(resolve => setTimeout(resolve, 500))
  const inspect = () => contents.executeJavaScript(`(() => {
    const hero = document.querySelector('.workbench-hero')
    const searchPanel = document.querySelector('#ticket-search')
    return {
      hero: Boolean(hero),
      href: document.querySelector('.workbench-enter')?.getAttribute('href') || '',
      webUpdateHref: document.querySelector('.workbench-update')?.getAttribute('href') || '',
      iconWidth: document.querySelector('.jelly-icon').getBoundingClientRect().width,
      headerHidden: getComputedStyle(document.querySelector('.top')).display === 'none',
      overflow: document.documentElement.scrollHeight > innerHeight + 1,
      inlineHandlers: document.querySelectorAll('[onclick]').length,
      noticeOpen: document.querySelector('#login-notice').open,
      slide: document.querySelector('#slide-count').textContent,
      moduleCount: document.querySelectorAll('.module-card').length,
      moduleHrefs: [...document.querySelectorAll('.module-card')].map(node => node.getAttribute('href')),
      quickHref: document.querySelector('a.quick-item')?.getAttribute('href') || '',
      quickLabel: document.querySelector('a.quick-item strong')?.textContent || '',
      quickCount: document.querySelectorAll('.quick-item').length,
      searchHidden: searchPanel.hidden,
      searchExpanded: document.querySelector('#ticket-search-toggle').getAttribute('aria-expanded'),
      searchFocused: document.activeElement?.id || '',
      homeBridge: typeof window.nexusHome?.searchTickets,
      preview: document.body.textContent.includes('设计预览')
    }
  })()`)
  for (const size of [[1000, 680], [1440, 960]]) {
    win.setContentSize(size[0], size[1])
    await new Promise(resolve => setTimeout(resolve, 150))
    const state = await inspect()
    assert.equal(state.hero, true)
    assert.equal(state.href, 'desktop://action/workspace')
    assert.equal(state.webUpdateHref, 'desktop://action/web-update')
    assert.ok(state.iconWidth >= 76, `图标尺寸 ${state.iconWidth}，容器 ${size.join('×')}`)
    assert.equal(state.overflow, false, `首页应适配 ${size.join('×')} 容器`)
    assert.equal(state.inlineHandlers, 0)
    assert.equal(state.preview, false)
    assert.equal(state.moduleCount, 4, '工作台应包含 4 个业务模块')
    assert.deepEqual(state.moduleHrefs, [
      'desktop://action/workspace?to=%2Forder%2FserviceReg%2Fcustomer-service%2Ftickets',
      'desktop://action/workspace?to=%2Forder%2Fallorders',
      'desktop://action/workspace?to=%2Forder%2Frefund',
      'desktop://action/workspace?to=%2Forder%2Fclaims'
    ])
    assert.equal(state.quickCount, 2, '客服相关下应包含新建工单与工单检索')
    assert.equal(state.quickHref, 'desktop://action/ticket-compose')
    assert.equal(state.quickLabel, '新建客服工单')
    assert.equal(state.searchHidden, true)
    assert.equal(state.searchExpanded, 'false')
    assert.equal(state.homeBridge, 'function', '首页应暴露工单检索桥接')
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
  win.focus()
  contents.focus()
  await contents.executeJavaScript(`document.querySelector('#ticket-search-toggle').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 120))
  const opened = await inspect()
  assert.equal(opened.searchHidden, false)
  assert.equal(opened.searchExpanded, 'true')
  assert.equal(opened.searchFocused, 'ticket-search-input')
  await contents.executeJavaScript(`document.querySelector('#ticket-search-close').click(); true`)
  await new Promise(resolve => setTimeout(resolve, 60))
  const closed = await inspect()
  assert.equal(closed.searchHidden, true)
  assert.equal(closed.searchExpanded, 'false')
  await contents.executeJavaScript(`document.querySelector('[data-slide="1"]').click(); true`)
  assert.equal((await inspect()).slide, '02 / 03')
  await contents.executeJavaScript(`document.querySelector('[data-slide="0"]').click(); document.querySelector('[data-notice="login-notice"]').click(); true`)
  assert.equal((await inspect()).noticeOpen, true)
  await contents.executeJavaScript(`document.querySelector('#login-notice').open = false; true`)
  const capture = async (target: WebContents, file: string): Promise<void> => {
    const attached = target.debugger.isAttached()
    if (!attached) target.debugger.attach('1.3')
    try {
      const image = await target.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })
      writeFileSync(file, Buffer.from(String(image.data), 'base64'))
    } finally {
      if (!attached) target.debugger.detach()
    }
  }
  if (screenshotDirectory) {
    mkdirSync(screenshotDirectory, { recursive: true })
    await new Promise(resolve => setTimeout(resolve, 500))
    await capture(contents, path.join(screenshotDirectory, 'home.png'))
    await contents.executeJavaScript(`document.querySelector('#ticket-search-toggle').click(); true`)
    await new Promise(resolve => setTimeout(resolve, 400))
    await contents.executeJavaScript(`(() => {
      renderTicketResults([
        {
          id: 1, ticketNo: 'CS-041D7A6CCEFC429A9581', title: '商品问题/包装类 - 773456241557737', description: '少配件', solution: '补发',
          status: 'PENDING_CONFIRMATION', statusLabel: '待确认', statusTone: 'waiting', createTime: '2026-12-11 15:05',
          automationStatus: 'CREATED', automationStatusText: '已创建', automationOrderNo: 'JY2026121118648', automationNeedsAttention: true,
          automationAckedAt: '2026-12-11 15:17', automationTone: 'success',
          collaborationState: 'PROCESSING', collaborationStatusText: '仓库协同处理中',
          collaborationSummary: '处理方案：补发；等待仓库协同任务', collaborationSource: '仓库协同',
          collaborationTime: '2026-12-11 15:02', collaborationTone: 'active',
          timeline: [
            { id: '1', time: '2026-12-11 15:17', title: '自动化已回执', content: '补发单号 JY2026121118648' },
            { id: '2', time: '2026-12-11 15:02', title: '协同处理中', content: '等待仓库协同任务' }
          ]
        },
        {
          id: 2, ticketNo: 'CS-20261208-014', title: '快递显示签收但客户未收到', description: '', solution: '',
          status: 'WAITING_EXTERNAL', statusLabel: '等待外部', statusTone: 'waiting', createTime: '2026-12-08 16:42',
          automationStatus: '', automationStatusText: '', automationOrderNo: '', automationNeedsAttention: false,
          automationAckedAt: '', automationTone: 'neutral',
          collaborationState: 'PENDING', collaborationStatusText: '末端已签收，请协同处理',
          collaborationSummary: '快递已显示签收，客户反馈未收到', collaborationSource: '运单管理',
          collaborationTime: '2026-12-08 16:40', collaborationTone: 'warning',
          timeline: []
        }
      ], false)
      document.querySelector('#ticket-search-input').value = '773456241557737'
      document.querySelector('#ticket-search-status').textContent = '找到 2 个相关工单，最近一次 2026-12-11 15:05'
      return true
    })(); true`)
    await new Promise(resolve => setTimeout(resolve, 250))
    await capture(contents, path.join(screenshotDirectory, 'home-search-results.png'))
    await contents.executeJavaScript(`document.querySelector('.ticket-timeline-toggle').click(); true`)
    await new Promise(resolve => setTimeout(resolve, 250))
    await capture(contents, path.join(screenshotDirectory, 'home-search-timeline.png'))
    const timelineOpen = await contents.executeJavaScript(`document.querySelector('.ticket-timeline-list')?.hidden === false`)
    console.log(`TIMELINE_OPEN ${timelineOpen}`)
    await contents.executeJavaScript(`document.querySelector('#ticket-search-close').click(); true`)
    const titlebar = win.contentView.children.find(view => 'webContents' in view && (view as WebContentsView).webContents.getURL() === 'desktop://workspace-nav/') as WebContentsView | undefined
    if (titlebar) await capture(titlebar.webContents, path.join(screenshotDirectory, 'titlebar.png'))
  }
  const { smokeSettings } = await import('./smoke-settings')
  await smokeSettings(win)
  console.log('HOME_SMOKE_OK responsive=true workbench=true modules=true search=true carousel=true notices=true noInlineHandlers=true')
}
