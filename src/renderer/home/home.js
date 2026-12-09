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
  if (!document.hidden && !hovered && !focused && !reduceMotion.matches) timer = setInterval(() => showSlide(current + 1), 6500)
}

for (const dot of dots) {
  dot.addEventListener('click', () => { showSlide(Number(dot.dataset.slide)); updateAutoPlay() })
}
carousel.addEventListener('mouseenter', () => { hovered = true; updateAutoPlay() })
carousel.addEventListener('mouseleave', () => { hovered = false; updateAutoPlay() })
carousel.addEventListener('focusin', () => { focused = true; updateAutoPlay() })
carousel.addEventListener('focusout', event => { focused = carousel.contains(event.relatedTarget); updateAutoPlay() })
document.addEventListener('visibilitychange', updateAutoPlay)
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
  if (!expanded) return
  searchInput.focus({ preventScroll: true })
  requestAnimationFrame(() => {
    searchPanel.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'instant' : 'smooth' })
    searchInput.focus({ preventScroll: true })
  })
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
      line.append(time)
    }
    const title = document.createElement('strong')
    title.textContent = item.title || '未填写工单问题'
    row.append(line, title)
    if (item.description) {
      const description = document.createElement('p')
      description.textContent = item.description
      row.append(description)
    }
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
