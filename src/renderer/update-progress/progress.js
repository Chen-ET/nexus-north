const api = window.updateProgress
const title = document.querySelector('#title')
const subtitle = document.querySelector('#subtitle')
const percent = document.querySelector('#percent')
const fill = document.querySelector('#progress-fill')
const track = document.querySelector('#progress')
const speed = document.querySelector('#speed')
const eta = document.querySelector('#eta')
const size = document.querySelector('#size')
const message = document.querySelector('#message')
const hint = document.querySelector('#hint')
const actions = document.querySelector('#actions')
let lastPhase = ''
let actionLabel = '立即更新'

function bytes(value) {
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(value / 1024))} KB`
}
function rate(value) {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return `${(value / 1024 ** 2).toFixed(value >= 10 * 1024 ** 2 ? 1 : 2)} MB/s`
}
function remaining(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  return minutes ? `${minutes} 分 ${total % 60} 秒` : `${total} 秒`
}

function renderActions(phase) {
  actions.replaceChildren()
  if (phase === 'ready') {
    const later = document.createElement('button')
    later.type = 'button'; later.className = 'secondary'; later.textContent = '稍后'
    later.addEventListener('click', () => { void api.action('later') })
    const install = document.createElement('button')
    install.type = 'button'; install.className = 'primary'; install.textContent = actionLabel
    install.addEventListener('click', () => { void api.action('install') })
    actions.append(later, install)
    requestAnimationFrame(() => install.focus())
  } else if (phase === 'error') {
    const close = document.createElement('button')
    close.type = 'button'; close.className = 'secondary'; close.textContent = '关闭'
    close.addEventListener('click', () => { void api.action('later') })
    actions.append(close)
    requestAnimationFrame(() => close.focus())
  }
}

function render(state) {
  if (!state) return
  document.body.dataset.phase = state.phase
  actionLabel = state.actionLabel || '立即更新'
  const value = Math.max(0, Math.min(100, Number(state.percent) || 0))
  percent.textContent = state.phase === 'error' ? '!' : `${Math.round(value)}%`
  fill.style.width = `${value}%`
  track.setAttribute('aria-valuenow', String(Math.round(value)))
  speed.textContent = rate(state.bytesPerSecond)
  eta.textContent = remaining(state.etaSeconds)
  size.textContent = state.total > 0 ? `${bytes(state.transferred)} / ${bytes(state.total)}` : '—'
  message.classList.toggle('error', state.phase === 'error')
  message.classList.toggle('ready', state.phase === 'ready')
  if (state.phase === 'ready') {
    title.textContent = '更新已下载'
    subtitle.textContent = `版本 ${state.version || ''} 已准备就绪`
    message.textContent = '点击“立即更新”将关闭并重新打开客户端完成安装。'
    hint.textContent = '安装会关闭当前窗口'
  } else if (state.phase === 'error') {
    title.textContent = '更新下载失败'
    subtitle.textContent = '安装包未完成下载'
    message.textContent = state.message || '请检查网络后重新检查更新。'
    hint.textContent = ''
  } else {
    title.textContent = state.phase === 'preparing' ? '正在准备更新' : '正在下载更新'
    subtitle.textContent = state.version ? `版本 ${state.version}` : '正在准备安装包…'
    message.textContent = state.message || '更新将在后台继续下载，完成后可在这里直接安装。'
    hint.textContent = '下载完成后可直接安装'
  }
  if (state.phase !== lastPhase) {
    lastPhase = state.phase
    renderActions(state.phase)
  } else if (state.phase === 'ready') {
    const install = actions.querySelector('.primary')
    if (install) install.textContent = actionLabel
  }
}

document.querySelector('#close').addEventListener('click', () => { void api.action('later') })
api.onState(render)
void api.get().then(render)