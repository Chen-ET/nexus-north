if (navigator.userAgent.includes('Windows')) document.body.classList.add('windows-shell')
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('page-ready')))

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
const tile = document.querySelector('.function-tile')
const tileMore = tile.querySelector('.tile-more')
const tileMenu = tile.querySelector('.tile-menu')
function closeTileMenu(restoreFocus = false) {
  if (tileMenu.hidden) return
  tileMenu.hidden = true
  tileMore.setAttribute('aria-expanded', 'false')
  if (restoreFocus) tileMore.focus({ preventScroll: true })
}
tileMore.addEventListener('click', event => {
  event.stopPropagation()
  const open = tileMenu.hidden
  tileMenu.hidden = !open
  tileMore.setAttribute('aria-expanded', String(open))
  if (open) tileMenu.querySelector('a').focus({ preventScroll: true })
})
tileMenu.addEventListener('click', () => closeTileMenu())
document.addEventListener('click', event => { if (!tile.contains(event.target)) closeTileMenu() })
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !tileMenu.hidden) { event.preventDefault(); closeTileMenu(true) }
})
document.querySelector('#copyright-year').textContent = String(new Date().getFullYear())
showSlide(0)
updateAutoPlay()

// 快捷功能点击后给出“正在打开”反馈，避免用户以为没反应而重复点击。
for (const item of document.querySelectorAll('.quick-item')) {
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