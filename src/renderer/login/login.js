const api = window.desktopLogin
const form = document.querySelector('#form')
const username = document.querySelector('#username')
const password = document.querySelector('#password')
const error = document.querySelector('#error')
const submit = document.querySelector('#submit')
const hint = document.querySelector('#hint')
const forced = new URLSearchParams(location.search).get('forced') === '1'
const autoState = document.querySelector('#auto-state')
const autoAccount = document.querySelector('#auto-account')

function showManualMode(message) {
  if (autoState) autoState.hidden = true
  form.hidden = false
  hint.hidden = false
  const subtitle = document.querySelector('#subtitle'); if (subtitle) subtitle.hidden = false
  const dingEntry = document.querySelector('#ding'); if (dingEntry) dingEntry.hidden = false
  submit.disabled = false
  submit.textContent = '登录'
  if (message) showError(message)
  password.focus()
}
if (forced) {
  const close = document.querySelector('#close')
  if (close) close.hidden = true
  hint.textContent = '登录后才能使用客户端。'
}

function showError(message) {
  error.textContent = message
  error.hidden = !message
}

async function loadContext() {
  try {
    const context = await api.context()
    if (!context) return
    document.querySelector('#host').textContent = context.host || ''
    document.querySelector('#version').textContent = context.version ? `v${context.version}` : ''
    if (context.username) username.value = context.username
    if (context.auto) {
      form.hidden = true
      hint.hidden = true
      document.querySelector('#subtitle').hidden = true
      const dingEntry = document.querySelector('#ding'); if (dingEntry) dingEntry.hidden = true
      autoState.hidden = false
      autoAccount.textContent = context.username ? `账号：${context.username}` : ''
      return
    }
    if (context.error) showError(context.error)
    ;(context.username ? password : username).focus()
  } catch {
    username.focus()
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled) return
  const account = username.value.trim()
  const secret = password.value
  if (!account) { showError('请输入账号'); username.focus(); return }
  if (!secret) { showError('请输入密码'); password.focus(); return }
  showError('')
  submit.disabled = true
  submit.textContent = '正在登录…'
  hint.textContent = '正在校验账号…'
  try {
    const result = await api.submit({ username: account, password: secret })
    if (!result?.ok) {
      showError(result?.error || '登录失败，请重试')
      hint.textContent = '登录信息仅用于本公司系统。'
      password.select()
      return
    }
    submit.textContent = '登录成功'
  } catch (failure) {
    showError(String(failure?.message || failure).slice(0, 160))
  } finally {
    if (document.visibilityState !== 'hidden') {
      submit.disabled = false
      if (submit.textContent === '正在登录…') submit.textContent = '登录'
    }
  }
})

document.querySelector('#close').addEventListener('click', () => api.cancel())
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !forced) api.cancel()
})

const dingButton = document.querySelector('#ding')
const dingAccounts = document.querySelector('#ding-accounts')
const dingList = document.querySelector('#ding-list')

function renderDingAccounts(ticket, accounts) {
  dingList.replaceChildren()
  for (const account of accounts || []) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'ding-account'
    const title = account.nickname || account.name || account.username || `用户 ${account.userId}`
    button.textContent = title
    const meta = [account.username, account.deptName, account.remark].filter(Boolean).join(' · ')
    if (meta) {
      const small = document.createElement('small')
      small.textContent = meta
      button.appendChild(small)
    }
    button.addEventListener('click', async () => {
      dingButton.disabled = true
      showError('')
      try {
        const result = await api.dingSelect(ticket, account.userId)
        if (!result?.ok) showError(result?.error || '登录失败，请重试')
      } catch (failure) {
        showError(String(failure?.message || failure).slice(0, 160))
      } finally {
        dingButton.disabled = false
      }
    })
    dingList.appendChild(button)
  }
  dingAccounts.hidden = false
}

dingButton.addEventListener('click', async () => {
  if (dingButton.disabled) return
  dingButton.disabled = true
  dingButton.textContent = '正在打开钉钉…'
  showError('')
  dingAccounts.hidden = true
  try {
    const result = await api.dingLogin()
    if (result?.needAccount) {
      renderDingAccounts(result.ticket, result.accounts)
      return
    }
    if (!result?.ok) showError(result?.error || '钉钉登录失败，请重试')
  } catch (failure) {
    showError(String(failure?.message || failure).slice(0, 160))
  } finally {
    dingButton.disabled = false
    dingButton.textContent = '钉钉扫码登录'
  }
})

api.onManual?.(payload => {
  // 自动登录失败时由主进程切回手动登录。
  showManualMode(payload?.error || '自动登录失败，请重新输入账号密码')
})

void loadContext()