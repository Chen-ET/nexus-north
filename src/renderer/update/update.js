const api = window.updateCenter
const list = document.querySelector('#source-list')
const autoRadio = document.querySelector('#auto-source')
const autoCard = document.querySelector('#auto-card')
const runButton = document.querySelector('#run')
const refreshButton = document.querySelector('#refresh')
const hint = document.querySelector('#hint')
const pager = document.querySelector('#pager')
const pageLabel = document.querySelector('#page-label')
const prevPage = document.querySelector('#prev-page')
const nextPage = document.querySelector('#next-page')
const PAGE_SIZE = 4
let state = { mode: 'auto', selectedId: '', recommendedId: '', probes: [], page: 0 }

function latencyClass(ms, ok) {
  if (!ok) return 'bad'
  if (ms < 500) return ''
  if (ms < 1200) return 'medium'
  return 'slow'
}

function pageOf(id) {
  const index = state.probes.findIndex(probe => probe.id === id)
  return index >= 0 ? Math.floor(index / PAGE_SIZE) : 0
}

function pageCount() {
  return Math.max(1, Math.ceil(state.probes.length / PAGE_SIZE))
}

function updateSelection() {
  autoRadio.checked = state.mode === 'auto'
  for (const row of list.querySelectorAll('.source-row')) {
    const selected = state.mode === 'manual' && row.dataset.id === state.selectedId
    row.classList.toggle('selected', selected)
    const radio = row.querySelector('input')
    if (radio) radio.checked = selected
  }
  const selectedSource = state.mode === 'auto' ? state.recommendedId : state.selectedId
  const selected = state.probes.find(probe => probe.id === selectedSource)
  runButton.disabled = !selected?.ok
  prevPage.disabled = state.page <= 0
  nextPage.disabled = state.page >= pageCount() - 1
  pageLabel.textContent = `${state.page + 1} / ${pageCount()}`
  pager.hidden = pageCount() <= 1
}

function renderPage() {
  list.replaceChildren()
  const start = state.page * PAGE_SIZE
  for (const probe of state.probes.slice(start, start + PAGE_SIZE)) {
    const row = document.createElement('div')
    row.className = 'source-row'
    row.dataset.id = probe.id
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'source'
    input.value = probe.id
    input.addEventListener('change', () => choose('manual', probe.id))
    const radio = document.createElement('span')
    radio.className = 'radio'
    const main = document.createElement('span')
    main.className = 'source-main'
    const name = document.createElement('span')
    name.className = 'source-name'
    const strong = document.createElement('strong')
    strong.textContent = probe.label
    name.appendChild(strong)
    if (probe.official) {
      const official = document.createElement('span')
      official.className = 'official'
      official.textContent = '官方'
      name.appendChild(official)
    }
    const meta = document.createElement('span')
    meta.className = 'source-meta'
    meta.textContent = probe.feed
    main.append(name, meta)
    const result = document.createElement('span')
    result.className = 'source-result'
    const latency = document.createElement('span')
    latency.className = `latency ${latencyClass(probe.latencyMs, probe.ok)}`
    latency.textContent = probe.ok ? `${probe.latencyMs} ms` : '不可用'
    const detail = document.createElement('small')
    detail.className = 'version'
    detail.textContent = probe.ok ? `版本 ${probe.version}` : (probe.error || '连接失败')
    result.append(latency, detail)
    label.append(input, radio, main, result)
    row.appendChild(label)
    list.appendChild(row)
  }
  updateSelection()
}

function choose(mode, id) {
  state.mode = mode
  if (id) state.selectedId = id
  const selectedId = mode === 'auto' ? state.recommendedId : state.selectedId
  if (mode === 'manual' && selectedId) state.page = pageOf(selectedId)
  renderPage()
}

function render(data) {
  state = {
    mode: data.mode === 'manual' ? 'manual' : 'auto',
    selectedId: data.selectedId || data.recommendedId || '',
    recommendedId: data.recommendedId || '',
    probes: data.probes || [],
    page: 0
  }
  document.querySelector('#current-version').textContent = data.currentVersion || '—'
  document.querySelector('#platform').textContent = data.platform === 'darwin' ? 'macOS' : 'WINDOWS X64'
  const selectedId = state.mode === 'auto' ? state.recommendedId : state.selectedId
  state.page = pageOf(selectedId)
  renderPage()
  if (!state.recommendedId) {
    hint.textContent = '所有更新源均不可用，请检查网络后重新探测。'
    hint.classList.add('error')
  } else {
    const recommended = state.probes.find(probe => probe.id === state.recommendedId)
    hint.textContent = state.mode === 'auto'
      ? `已自动选择延迟最低的 ${recommended.label}。`
      : '已锁定手动选择的更新源。'
    hint.classList.remove('error')
  }
}

async function probe() {
  refreshButton.disabled = true
  runButton.disabled = true
  hint.textContent = '正在探测更新源，请稍候…'
  hint.classList.remove('error')
  try {
    const data = await api.probe()
    if (data) render(data)
    else hint.textContent = '无法读取更新源状态。'
  } catch (error) {
    hint.textContent = `探测失败：${String(error).slice(0, 120)}`
    hint.classList.add('error')
  } finally {
    refreshButton.disabled = false
    updateSelection()
  }
}

autoCard.addEventListener('click', () => choose('auto', state.recommendedId))
prevPage.addEventListener('click', () => { if (state.page > 0) { state.page--; renderPage() } })
nextPage.addEventListener('click', () => { if (state.page < pageCount() - 1) { state.page++; renderPage() } })
runButton.addEventListener('click', async () => {
  const sourceId = state.mode === 'auto' ? state.recommendedId : state.selectedId
  if (!sourceId) return
  runButton.disabled = true
  const ok = await api.run({ mode: state.mode, sourceId })
  if (!ok) {
    runButton.disabled = false
    hint.textContent = '无法启动更新检查，请重新探测。'
    hint.classList.add('error')
  }
})
refreshButton.addEventListener('click', probe)
document.querySelector('#close').addEventListener('click', () => { void api.close() })
probe()