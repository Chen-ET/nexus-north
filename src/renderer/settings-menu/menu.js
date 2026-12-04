(() => {
  const params = new URLSearchParams(location.search)
  const notify = document.querySelector('#notify')
  const closeBehavior = params.get('close') || 'ask'
  const version = params.get('version') || ''
  const ready = params.get('ready') === '1'
  const checkUpdate = document.querySelector('#check-update')
  const installUpdate = document.querySelector('#install-update')

  notify?.classList.toggle('checked', params.get('notifications') !== '0')
  document.querySelectorAll('[data-close]').forEach(node => {
    node.classList.toggle('checked', node.dataset.close === closeBehavior)
  })
  if (checkUpdate && version) checkUpdate.textContent = `检查客户端更新（${version}）`
  if (installUpdate) {
    installUpdate.classList.toggle('ready', ready)
    installUpdate.classList.toggle('disabled', !ready)
    installUpdate.setAttribute('aria-disabled', String(!ready))
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      location.href = 'desktop://action/menu/close'
    }
  })
})()