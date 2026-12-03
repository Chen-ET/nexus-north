const api = window.appDialog
const message = document.querySelector('#message')
const detail = document.querySelector('#detail')
const icon = document.querySelector('#dialog-icon')
const actions = document.querySelector('#actions')
const remember = document.querySelector('#remember')
const checkbox = document.querySelector('#checkbox')
const checkboxLabel = document.querySelector('#checkbox-label')
const closeButton = document.querySelector('#close')
let options
let submitted = false

function iconMarkup(type) {
  if (type === 'warning' || type === 'error') return '<svg viewBox="0 0 24 24"><path d="M12 3 2.8 19h18.4Z"/><path d="M12 9v4.5"/><path d="M12 17h.01"/></svg>'
  if (type === 'question') return '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.7 9a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.3 1-1.3 1.9"/><path d="M12 17h.01"/></svg>'
  return '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 10v6"/><path d="M12 7h.01"/></svg>'
}

async function submit(response) {
  if (submitted) return
  submitted = true
  const accepted = await api.submit(response, checkbox.checked)
  if (!accepted) submitted = false
}

async function render() {
  options = await api.get()
  if (!options) return
  const type = options.type || 'info'
  document.title = options.title || 'Nexus North'
  document.querySelector('#window-title').textContent = options.title || '提示'
  message.textContent = options.message
  detail.textContent = options.detail || ''
  detail.hidden = !options.detail
  icon.classList.add(type)
  icon.innerHTML = iconMarkup(type)
  remember.classList.toggle('show', Boolean(options.checkboxLabel))
  checkboxLabel.textContent = options.checkboxLabel || ''
  checkbox.checked = options.checkboxChecked !== false
  options.buttons.forEach((label, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.dataset.index = String(index)
    button.className = index === options.defaultId ? 'primary' : /退出|删除|替换|移除|清空/.test(label) ? 'danger' : 'secondary'
    button.addEventListener('click', () => { void submit(index) })
    actions.appendChild(button)
  })
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const copyHeight = document.querySelector('.copy').scrollHeight
    const contentHeight = Math.max(54, copyHeight)
    void api.resize(42 + 23 + 18 + 58 + contentHeight + 2)
    const preferred = actions.querySelector(`[data-index="${options.defaultId}"]`) || actions.querySelector('button')
    preferred?.focus()
  }))
}

closeButton.addEventListener('click', () => { if (!submitted) { submitted = true; void api.close() } })
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); void submit(options?.cancelId ?? 0) }
  else if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void submit(options?.defaultId ?? 0) }
})
void render()