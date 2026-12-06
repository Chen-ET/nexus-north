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
let state = { probeId: '', currentVersion: '', mode: 'auto', selectedId: '', recommendedId: '', probes: [], page: 0, probing: false, received: 0, total: 0, notes: null, notesReady: false }
let bufferedNotes = null
const notesCard = document.querySelector('#notes-card')
const notesTitle = document.querySelector('#notes-title')
const notesVersion = document.querySelector('#notes-version')
const notesBody = document.querySelector('#notes-body')

function compareVersion(left, right) {
  const a = String(left || '').split('.').map(value => Number.parseInt(value, 10) || 0)
  const b = String(right || '').split('.').map(value => Number.parseInt(value, 10) || 0)
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] || 0) - (b[index] || 0)
    if (difference) return difference
  }
  return 0
}
function isNewer(probe) {
  return Boolean(probe?.ok && probe.version && compareVersion(probe.version, state.currentVersion) > 0)
}
let bufferedProbes = []
let bufferedComplete = null

function latencyClass(ms, ok, pending) {
  if (pending) return 'pending'
  if (!ok) return 'bad'
  if (ms < 500) return ''
  if (ms < 1200) return 'medium'
  return 'slow'
}

function newestNewerVersion() {
  const versions = state.probes.filter(isNewer).map(probe => probe.version).sort(compareVersion)
  return versions.at(-1) || ''
}

/** 展示本次可升级版本的更新内容；说明只作为纯文本渲染，不执行远端 HTML。 */
function renderNotes() {
  const version = newestNewerVersion()
  if (!version) { notesCard.hidden = true; return }
  notesCard.hidden = false
  notesVersion.textContent = version
  const notes = state.notes && state.notes.version === version ? state.notes.notes : ''
  notesTitle.textContent = '更新内容'
  if (notes) { notesBody.textContent = notes; notesBody.classList.remove('muted'); return }
  notesBody.classList.add('muted')
  notesBody.textContent = state.notesReady ? '该版本未提供更新说明。' : '正在读取更新说明…'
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
  runButton.disabled = state.probing || !isNewer(selected)
  runButton.textContent = state.probing ? '正在检查更新' : (selected?.ok && !isNewer(selected) ? '当前已是最新版本' : '检查并下载更新')
  prevPage.disabled = state.page <= 0
  nextPage.disabled = state.page >= pageCount() - 1
  pageLabel.textContent = `${state.page + 1} / ${pageCount()}`
  pager.hidden = pageCount() <= 1
}

function resultText(probe) {
  if (probe.pending) return { latency: '探测中…', detail: '等待响应' }
  return {
    latency: probe.ok ? `${probe.latencyMs} ms` : '不可用',
    detail: probe.ok ? `版本 ${probe.version}` : (probe.error || '连接失败')
  }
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
    const text = resultText(probe)
    const latency = document.createElement('span')
    latency.className = `latency ${latencyClass(probe.latencyMs, probe.ok, probe.pending)}`
    latency.textContent = text.latency
    const detail = document.createElement('small')
    detail.className = 'version'
    detail.textContent = text.detail
    result.append(latency, detail)
    label.append(input, radio, main, result)
    row.appendChild(label)
    list.appendChild(row)
  }
  updateSelection()
}

function updateRow(id) {
  const probe = state.probes.find(item => item.id === id)
  const row = [...list.querySelectorAll('.source-row')].find(item => item.dataset.id === id)
  if (!probe || !row) return
  const text = resultText(probe)
  const latency = row.querySelector('.latency')
  const detail = row.querySelector('.version')
  if (latency) { latency.className = `latency ${latencyClass(probe.latencyMs, probe.ok, probe.pending)}`; latency.textContent = text.latency }
  if (detail) detail.textContent = text.detail
}

function choose(mode, id) {
  state.mode = mode
  if (id) state.selectedId = id
  const selectedId = mode === 'auto' ? state.recommendedId : state.selectedId
  if (mode === 'manual' && selectedId) state.page = pageOf(selectedId)
  renderPage()
  updateHint()
}

function updateHint() {
  if (state.probing) {
    hint.textContent = `正在探测更新源，已完成 ${state.received} / ${state.total}…`
    hint.classList.remove('error')
    return
  }
  if (!state.recommendedId) {
    hint.textContent = '所有更新源均不可用，请检查网络后重新探测。'
    hint.classList.add('error')
    return
  }
  if (!state.probes.some(isNewer)) {
    hint.textContent = `当前客户端已是最新版本（${state.currentVersion || '未知'}）。`
    hint.classList.remove('error')
    return
  }
  const recommended = state.probes.find(probe => probe.id === state.recommendedId)
  if (state.mode === 'manual') {
    const selected = state.probes.find(probe => probe.id === state.selectedId)
    if (!isNewer(selected)) {
      hint.textContent = `该源版本为 ${selected?.version || '未知'}，已是最新；请选择其他更新源。`
      hint.classList.remove('error')
      return
    }
    hint.textContent = '已锁定手动选择的更新源。'
  } else {
    hint.textContent = `已自动选择延迟最低的 ${recommended.label}。`
  }
  hint.classList.remove('error')
}

function applyProbe(probe) {
  const index = state.probes.findIndex(item => item.id === probe.id)
  if (index < 0) return
  state.probes[index] = { ...probe, pending: false }
  state.received = state.probes.filter(item => !item.pending).length
  updateRow(probe.id)
  updateHint()
  renderNotes()
}

function finishProbe(result) {
  state.probing = false
  const newer = state.probes.filter(isNewer).sort((left, right) => (left.latencyMs || 0) - (right.latencyMs || 0))
  state.recommendedId = newer[0]?.id || result.recommendedId || ''
  if (state.mode === 'auto' && state.recommendedId) state.selectedId = state.recommendedId
  refreshButton.disabled = false
  state.notesReady = Boolean(state.notes)
  renderPage()
  updateHint()
  renderNotes()
  // 更新说明读取失败或超时也不能一直停在“正在读取”。
  const probeId = state.probeId
  setTimeout(() => {
    if (state.probeId !== probeId || state.notesReady) return
    state.notesReady = true
    renderNotes()
  }, 8000)
}

function startProbe(data) {
  state = {
    probeId: data.probeId, currentVersion: data.currentVersion || '', mode: data.mode === 'manual' ? 'manual' : 'auto',
    selectedId: data.selectedId || '', recommendedId: '',
    probes: (data.sources || []).map(source => ({ ...source, pending: true, ok: false })),
    page: 0, probing: true, received: 0, total: (data.sources || []).length, notes: null, notesReady: false
  }
  notesCard.hidden = true
  document.querySelector('#current-version').textContent = data.currentVersion || '—'
  document.querySelector('#platform').textContent = data.platform === 'darwin' ? 'macOS' : 'WINDOWS X64'
  renderPage()
  updateHint()
  const pending = bufferedProbes.filter(item => item.probeId === state.probeId)
  bufferedProbes = []
  for (const item of pending) applyProbe(item.probe)
  if (bufferedNotes?.probeId === state.probeId) {
    state.notes = bufferedNotes.notes || null
    state.notesReady = true
    bufferedNotes = null
    renderNotes()
  }
  if (bufferedComplete?.probeId === state.probeId) {
    const completed = bufferedComplete
    bufferedComplete = null
    finishProbe(completed)
  }
}

async function probe() {
  refreshButton.disabled = true
  runButton.disabled = true
  state.probing = true
  state.received = 0
  hint.textContent = '正在读取更新源…'
  hint.classList.remove('error')
  try {
    const data = await api.probe()
    if (data) startProbe(data)
    else { hint.textContent = '无法读取更新源状态。'; refreshButton.disabled = false }
  } catch (error) {
    state.probing = false
    refreshButton.disabled = false
    hint.textContent = `探测失败：${String(error).slice(0, 120)}`
    hint.classList.add('error')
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
api.onProbe(payload => {
  if (!state.probeId || payload.probeId !== state.probeId) bufferedProbes.push(payload)
  else applyProbe(payload.probe)
})
api.onNotes?.(payload => {
  if (!state.probeId || payload.probeId !== state.probeId) { bufferedNotes = payload; return }
  state.notes = payload.notes || null
  state.notesReady = true
  renderNotes()
})
api.onProbeComplete(payload => {
  if (!state.probeId || payload.probeId !== state.probeId) bufferedComplete = payload
  else finishProbe(payload)
})
probe()