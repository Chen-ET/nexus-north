const fs = require('node:fs')
const path = require('node:path')

/**
 * 生成 Web 版本文件 desktop-version.json。
 *
 * 用法：
 *   node scripts/write-web-version.cjs --out=dist-prod/desktop-version.json
 *   node scripts/write-web-version.cjs --scope=pages --routes=/order/customer-service,/product/media --out=...
 *
 * scope=shell（默认）：入口/公共代码变化，客户端在所有工作台页面提示刷新；
 * scope=pages：只有声明路由下的页面变化，客户端仅当当前页面命中 routes 时才提示，
 *              未打开过这些页面则静默更新基线，下次打开自然加载新版本。
 */
function arg(name, fallback = '') {
  const prefix = `--${name}=`
  const hit = process.argv.slice(2).find(value => value.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : fallback
}

const out = arg('out', path.join('dist-prod', 'desktop-version.json'))
const scope = arg('scope', 'shell')
if (!['shell', 'pages'].includes(scope)) {
  console.error('scope 只能是 shell 或 pages')
  process.exit(1)
}
const routes = arg('routes', '')
  .split(',')
  .map(value => value.trim())
  .filter(value => value.startsWith('/'))
const version = arg('version', new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14))

const payload = { version, scope, ...(scope === 'pages' && routes.length ? { routes } : {}) }
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n', 'utf8')
console.log(`已写入 ${out}`)
console.log(JSON.stringify(payload))