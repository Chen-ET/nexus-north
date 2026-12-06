export interface ConnectionProblem { title: string; message: string; code: string }
export function connectionProblem(code: number | string): ConnectionProblem {
  let title = '连接暂时不可用'
  let message = '连接未能完成，请检查网络后重试。'
  const numeric = Number(code)
  if (numeric === -106) { title = '网络已断开'; message = '请连接 Wi-Fi、有线网络或所需 VPN，然后重试。' }
  else if (numeric === -105 || numeric === -137) { title = '无法解析工作台地址'; message = '请检查网络、DNS 或 VPN 配置，确认可以访问工作台。' }
  else if (code === 'TIMEOUT' || numeric === -118 || numeric === -7) { title = '连接超时'; message = '工作台响应较慢或网络不稳定，请稍后重试。' }
  else if (numeric <= -200 && numeric >= -299) { title = '安全连接验证失败'; message = '站点证书无法验证。请检查系统时间，或联系管理员检查证书；客户端不会跳过证书验证。' }
  else if ([-102, -101, -100, -109, -130].includes(numeric)) { title = '无法连接到工作台'; message = '服务可能暂时不可达，请检查网络、代理或 VPN，并稍后重试。' }
  else if (numeric >= 500) { title = '工作台服务暂时异常'; message = '服务器暂时无法处理请求，请稍后重试或联系管理员。' }
  else if (numeric === 401 || numeric === 403) { title = '访问被拒绝'; message = '当前入口未允许访问，请返回首页重试或联系管理员。' }
  else if (numeric === 404) { title = '页面不存在'; message = '当前页面可能已调整，请返回工作台首页。' }
  else if (code === 'RENDERER') { title = '页面进程已退出'; message = '请重新连接工作台。未保存的页面内容可能需要重新填写。' }
  return { title, message, code: String(code) }
}
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!))
export function statusPage(loading: boolean, problem: ConnectionProblem, siteUrl: string, appName = 'Nexus North'): string {
  const title = loading ? '正在连接工作台' : problem.title
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src desktop:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(title)}</title><style>body{font:16px/1.8 system-ui,sans-serif;background:#f5f7fb;color:#172033;margin:0;display:grid;min-height:100vh;place-items:center}main{max-width:560px;padding:40px}h1{font-size:28px}p{color:#53627a}.status{color:#2676e5;font-weight:600}a{display:inline-block;padding:9px 20px;border-radius:8px;background:#2563eb;color:white;text-decoration:none;margin:12px 12px 0 0}a.secondary{background:#e5ebf5;color:#334155}small{display:block;color:#64748b;overflow-wrap:anywhere}</style></head><body><main><div style="display:flex;align-items:center;gap:12px;margin-bottom:28px"><img src="desktop://assets/app.png" width="44" height="44" alt=""><strong>${escapeHtml(appName)}</strong></div><div class="status">${loading ? '正在加载…' : '连接未完成'}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(loading ? '正在建立连接，请稍候。超过 30 秒仍未完成时会显示重试入口。' : problem.message)}</p><small>${escapeHtml(new URL(siteUrl).origin)}</small>${loading ? '' : `<small>错误代码：${escapeHtml(problem.code)}</small><a href="desktop://action/retry">重新连接</a><a class="secondary" href="desktop://action/home">返回公司首页</a><a class="secondary" href="desktop://action/logs">查看日志</a><p>也可按 Ctrl+R 重试。重试将返回工作台入口，不会重复提交之前的表单。</p>`}</main></body></html>`
}
