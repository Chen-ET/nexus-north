if (navigator.userAgent.includes('Windows')) document.body.classList.add('windows-shell')

const carousel = document.querySelector('.carousel')
const slides = [...document.querySelectorAll('.slide')]
const dots = [...document.querySelectorAll('[data-slide]')]
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let current = 0
let timer
let toastTimer
let hovered = false
let focused = false

function showSlide(index) {
  current = (index + slides.length) % slides.length
  slides.forEach((slide, position) => {
    const active = position === current
    slide.classList.toggle('active', active)
    slide.setAttribute('aria-hidden', String(!active))
    slide.inert = !active
  })
  dots.forEach((dot, position) => {
    const active = position === current
    dot.classList.toggle('active', active)
    dot.setAttribute('aria-pressed', String(active))
  })
  document.querySelector('#slide-count').textContent = `${String(current + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`
}

function updateAutoPlay() {
  clearInterval(timer)
  timer = undefined
  // 窗口失焦时 effects.js 会挂上 is-effects-paused，轮播也一起停下来。
  const idle = document.documentElement.classList.contains('is-effects-paused')
  if (!document.hidden && !idle && !hovered && !focused && !reduceMotion.matches) timer = setInterval(() => showSlide(current + 1), 6500)
}

for (const dot of dots) {
  dot.addEventListener('click', () => { showSlide(Number(dot.dataset.slide)); updateAutoPlay() })
}
carousel.addEventListener('mouseenter', () => { hovered = true; updateAutoPlay() })
carousel.addEventListener('mouseleave', () => { hovered = false; updateAutoPlay() })
carousel.addEventListener('focusin', () => { focused = true; updateAutoPlay() })
carousel.addEventListener('focusout', event => { focused = carousel.contains(event.relatedTarget); updateAutoPlay() })
document.addEventListener('visibilitychange', updateAutoPlay)
document.addEventListener('nexus:effects', updateAutoPlay)
reduceMotion.addEventListener('change', updateAutoPlay)

for (const button of document.querySelectorAll('[data-notice]')) {
  button.addEventListener('click', () => {
    const notice = document.getElementById(button.dataset.notice)
    notice.open = true
    notice.querySelector('summary').focus({ preventScroll: true })
    notice.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'instant' : 'smooth' })
  })
}
for (const item of document.querySelectorAll('.notice')) {
  item.addEventListener('toggle', () => {
    if (item.open) for (const other of document.querySelectorAll('.notice')) if (other !== item) other.open = false
  })
}
document.querySelector('[data-shortcut]').addEventListener('click', () => {
  const toast = document.querySelector('#toast')
  toast.textContent = 'Alt + Home 返回工作导航 · Ctrl + R 刷新页面 · F11 切换全屏'
  toast.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4500)
})
document.querySelector('#copyright-year').textContent = String(new Date().getFullYear())
showSlide(0)
updateAutoPlay()

// 快捷功能点击后给出“正在打开”反馈，避免用户以为没反应而重复点击。
for (const item of document.querySelectorAll('a.quick-item[href]')) {
  item.addEventListener('click', () => {
    if (item.classList.contains('is-loading')) return
    item.classList.add('is-loading')
    item.setAttribute('aria-busy', 'true')
    const hint = item.querySelector('.quick-copy small')
    if (hint) { hint.dataset.label = hint.textContent; hint.textContent = '正在打开…' }
    window.setTimeout(() => {
      item.classList.remove('is-loading')
      item.removeAttribute('aria-busy')
      if (hint?.dataset.label) hint.textContent = hint.dataset.label
    }, 1500)
  })
}

/* 工单检索：输入订单号或运单号，显示已经提过的工单问题与时间。 */
const searchToggle = document.querySelector('#ticket-search-toggle')
const searchPanel = document.querySelector('#ticket-search')
const searchClose = document.querySelector('#ticket-search-close')
const searchForm = document.querySelector('#ticket-search-form')
const searchInput = document.querySelector('#ticket-search-input')
const searchSubmit = document.querySelector('#ticket-search-submit')
const searchStatus = document.querySelector('#ticket-search-status')
const searchResults = document.querySelector('#ticket-search-results')
const homeBridge = window.nexusHome
let searchPending = false

function setSearchStatus(text, tone = '') {
  searchStatus.textContent = text
  searchStatus.className = `ticket-search-status${tone ? ` is-${tone}` : ''}`
}

function setSearchExpanded(expanded) {
  searchPanel.hidden = !expanded
  searchToggle.setAttribute('aria-expanded', String(expanded))
  const body = document.querySelector('.workbench-body')
  if (body) {
    body.classList.toggle('is-searching', expanded)
    body.scrollTop = 0
  }
  if (!expanded) return
  searchInput.focus({ preventScroll: true })
  requestAnimationFrame(() => searchInput.focus({ preventScroll: true }))
}

function createTicketDetailItem(label, value) {
  const item = document.createElement('span')
  item.className = 'ticket-detail-item'
  const labelNode = document.createElement('em')
  labelNode.textContent = label
  const valueNode = document.createElement('span')
  valueNode.textContent = value || '—'
  if (value) valueNode.title = value
  else valueNode.classList.add('is-empty')
  item.append(labelNode, valueNode)
  return item
}

function createTicketTagGroup(kind, label, value, badge) {
  const group = document.createElement('span')
  group.className = `ticket-tag-group is-${kind}${value ? '' : ' is-empty'}`
  group.title = [label, value, badge].filter(Boolean).join(' · ')
  const labelNode = document.createElement('span')
  labelNode.className = 'ticket-tag-label'
  labelNode.textContent = label
  const valueNode = document.createElement('span')
  valueNode.className = 'ticket-tag-value'
  valueNode.textContent = value || '—'
  group.append(labelNode, valueNode)
  if (badge) {
    const badgeNode = document.createElement('span')
    badgeNode.className = 'ticket-tag-badge'
    badgeNode.textContent = badge
    group.append(badgeNode)
  }
  return group
}

function renderTicketTags(item) {
  const tags = document.createElement('div')
  tags.className = 'ticket-result-tags'
  tags.append(
    createTicketTagGroup('automation', '自动化', item.automationStatusText, item.automationNeedsAttention ? '需关注' : ''),
    createTicketTagGroup('collaboration', '协同', item.collaborationStatusText, '')
  )
  return tags
}

function renderTicketFooter(item) {
  const footer = document.createElement('div')
  footer.className = 'ticket-footer'
  const row = document.createElement('div')
  row.className = 'ticket-footer-row'
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'ticket-timeline-toggle'
  toggle.setAttribute('aria-expanded', 'false')
  const label = document.createElement('span')
  label.textContent = '处理时间线'
  const arrow = document.createElement('span')
  arrow.className = 'ticket-timeline-arrow'
  arrow.textContent = '▾'
  toggle.append(label, arrow)
  row.append(toggle, renderTicketTags(item))
  const list = document.createElement('ol')
  list.className = 'ticket-timeline-list'
  list.hidden = true
  let loaded = false
  let loading = false
  let expanded = false

  function setExpanded(open) {
    expanded = open
    list.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) requestAnimationFrame(() => footer.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'instant' : 'smooth' }))
  }

  function showMessage(message) {
    list.replaceChildren()
    const empty = document.createElement('li')
    empty.className = 'ticket-timeline-empty'
    empty.textContent = message
    list.append(empty)
  }

  function renderItems(items) {
    list.replaceChildren()
    if (!items.length) {
      showMessage('暂无处理记录')
      return
    }
    for (const entry of items) {
      const row = document.createElement('li')
      row.className = 'ticket-timeline-item'
      if (entry.time) {
        const time = document.createElement('time')
        time.className = 'ticket-timeline-time'
        time.dateTime = entry.time
        time.textContent = entry.time
        row.append(time)
        const sep = document.createElement('span')
        sep.className = 'ticket-timeline-sep'
        sep.textContent = '-'
        row.append(sep)
      }
      const text = document.createElement('span')
      text.className = 'ticket-timeline-text'
      text.textContent = entry.content || entry.title || '记录'
      text.title = [entry.title, entry.content].filter(Boolean).join(' · ')
      row.append(text)
      list.append(row)
    }
  }

  async function load() {
    if (!item.id) { showMessage('缺少工单编号'); return false }
    const bridge = window.nexusHome
    if (!bridge || typeof bridge.ticketTimeline !== 'function') { showMessage('当前环境不支持处理时间线'); return false }
    loading = true
    label.textContent = '处理时间线（加载中…）'
    toggle.setAttribute('aria-busy', 'true')
    try {
      const result = await bridge.ticketTimeline(item.id)
      if (!result || result.ok !== true) {
        showMessage(result?.message || '时间线加载失败，请稍后重试')
        label.textContent = '处理时间线'
        return false
      }
      const items = Array.isArray(result.items) ? result.items : []
      loaded = true
      label.textContent = '处理时间线'
      renderItems(items)
      return true
    } catch {
      showMessage('时间线加载失败，请检查网络后重试')
      label.textContent = '处理时间线'
      return false
    } finally {
      loading = false
      toggle.removeAttribute('aria-busy')
    }
  }

  toggle.addEventListener('click', async () => {
    if (loading) return
    if (!loaded) {
      const ok = await load()
      setExpanded(true)
      if (!ok) return
    } else {
      setExpanded(!expanded)
    }
  })
  if (Array.isArray(item.timeline) && item.timeline.length) {
    loaded = true
    renderItems(item.timeline)
  }
  footer.append(row, list)
  return footer
}

function renderTicketResults(items, truncated) {
  searchResults.replaceChildren()
  const fragment = document.createDocumentFragment()
  for (const item of items) {
    const row = document.createElement('li')
    row.className = 'ticket-result'
    const line = document.createElement('div')
    line.className = 'ticket-result-line'
    const number = document.createElement('span')
    number.className = 'ticket-result-no'
    number.textContent = item.ticketNo || `工单 #${item.id || '—'}`
    const status = document.createElement('span')
    status.className = `ticket-status is-${item.statusTone || 'unknown'}`
    status.textContent = item.statusLabel || '状态未知'
    line.append(number, status)
    if (item.createTime) {
      const time = document.createElement('time')
      time.className = 'ticket-result-time'
      time.dateTime = item.createTime
      time.textContent = item.createTime
      time.title = `工单创建 ${item.createTime}`
      line.append(time)
    }
    const title = document.createElement('strong')
    title.textContent = item.title || '未填写工单问题'
    row.append(line, title)
    const panel = document.createElement('div')
    panel.className = 'ticket-detail-panel'
    panel.append(
      createTicketDetailItem('问题描述', item.description),
      createTicketDetailItem('处理方案', item.solution)
    )
    row.append(panel, renderTicketFooter(item))
    fragment.append(row)
  }
  searchResults.append(fragment)
  if (truncated) {
    const more = document.createElement('li')
    more.className = 'ticket-result-more'
    more.textContent = '结果较多，仅显示最近 8 条；可补充完整单号后再检索。'
    searchResults.append(more)
  }
}
async function runTicketSearch() {
  if (searchPending) return
  const keyword = searchInput.value.trim()
  if (!keyword) {
    setSearchStatus('请输入订单号或运单号后再检索', 'error')
    searchInput.focus({ preventScroll: true })
    return
  }
  if (!homeBridge || typeof homeBridge.searchTickets !== 'function') {
    setSearchStatus('当前环境不支持工单检索，请进入工作台后使用。', 'error')
    return
  }
  searchPending = true
  searchSubmit.disabled = true
  searchSubmit.textContent = '检索中…'
  searchResults.replaceChildren()
  setSearchStatus(`正在检索「${keyword}」…`)
  try {
    const result = await homeBridge.searchTickets(keyword)
    if (!result || result.ok !== true) {
      setSearchStatus(result?.message || '检索失败，请稍后重试', 'error')
      return
    }
    const items = Array.isArray(result.items) ? result.items : []
    const truncated = Boolean(result.truncated)
    if (!items.length) {
      setSearchStatus(`没有找到与「${keyword}」相关的工单，可直接新建客服工单登记。`, 'empty')
      return
    }
    const latest = items.find(item => item.createTime)?.createTime
    const extra = `${result.partial ? ' · 部分结果' : ''}${truncated ? ' · 仅显示最近记录' : ''}`
    setSearchStatus(`找到 ${items.length} 个相关工单${latest ? `，最近一次 ${latest}` : ''}${extra}`)
    renderTicketResults(items, truncated)
  } catch {
    setSearchStatus('检索失败，请检查网络后重试', 'error')
  } finally {
    searchPending = false
    searchSubmit.disabled = false
    searchSubmit.textContent = '检索'
  }
}

searchToggle.addEventListener('click', () => setSearchExpanded(searchPanel.hidden))
searchClose.addEventListener('click', () => {
  setSearchExpanded(false)
  searchToggle.focus({ preventScroll: true })
})
searchForm.addEventListener('submit', event => {
  event.preventDefault()
  void runTicketSearch()
})
searchInput.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  event.preventDefault()
  setSearchExpanded(false)
  searchToggle.focus({ preventScroll: true })
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !searchPanel.hidden && event.target !== searchInput) {
    setSearchExpanded(false)
    searchToggle.focus({ preventScroll: true })
  }
})
