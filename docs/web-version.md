# 配置 Web 版本提示（不影响现有 Web）

> 提示范围：只有在客户端内实际打开 Web 工作台时才会弹出“Web 已发布新版本”。停在中国公司首页、启动页或离线页时，检测只静默更新版本基线，不打断用户；进入工作台会加载最新页面并重置基线，避免重复提示刚加载的版本。首页手动“检查更新”仅显示版本信息，不提供刷新按钮。

客户端只读取一个同源静态 JSON 文件，不会注入脚本、修改页面 DOM、接管路由或调用业务接口。现有 Web 可以不改任何业务代码。

## 1. 部署版本文件

在现有 Web 站点根目录新增：

```text
/desktop-version.json
```

内容：

```json
{ "version": "2026-12-04-build-001" }
```

版本值可以是构建号、Git 提交或发布时间，只要求是非空字符串，长度不超过 200。每次 Web 发布时更新这个值，客户端才会提示刷新。

### 必须满足

- 与主站**完整同源**：协议、域名、端口都一致。
  当前主站是 `https://yibei.yibeishipinkeji.xyz:30443/`，版本地址也必须是这个主机和端口。
- 不需要登录即可访问。
- 不重定向到登录页或其他地址。
- 返回 `200`、`Content-Type: application/json`。
- 不要让 SPA fallback 把该路径返回成 `index.html`。
- 设置 `Cache-Control: no-store`，避免 CDN/浏览器长期缓存。
- 文件小于 16KB。

## 2. 静态服务器示例

### Nginx

如果文件已随前端构建产物发布到站点根目录：

```nginx
location = /desktop-version.json {
    default_type application/json;
    add_header Cache-Control "no-store, max-age=0" always;
    try_files $uri =404;
}
```

如果站点全局开启了登录校验，需要对该路径关闭认证，否则客户端会拿到登录页而不是 JSON：

```nginx
location = /desktop-version.json {
    auth_basic off;
    allow all;
    default_type application/json;
    add_header Cache-Control "no-store, max-age=0" always;
    try_files $uri =404;
}
```

### Apache

```apache
<Files "desktop-version.json">
    ForceType application/json
    Header set Cache-Control "no-store, max-age=0"
</Files>
```

## 3. 在 Web CI 中自动生成

不需要改业务代码，在构建完成后把文件写入发布目录即可。例如：

```bash
VERSION="$(date -u +%Y%m%d%H%M)-${GITHUB_SHA::8}"
printf '{"version":"%s"}\n' "$VERSION" > dist/desktop-version.json
```

如果部署目录不是 `dist`，改为实际发布目录。确保这一步发生在“上传静态资源”之前或同一批上传中。

建议顺序：

```text
构建前端
生成 desktop-version.json
上传带内容哈希的 JS/CSS
上传新入口 HTML 和版本文件
刷新 CDN
```

版本文件先于入口 HTML 切换，客户端才只会看到一次明确的版本变化。

### 当前 Web 仓库已内置

`nuanyou-ui` 的 `build:prod` 末尾会自动执行 `scripts/write-desktop-version.cjs`，把版本文件写进 `dist-prod/`：

```bash
# 全量（默认）
pnpm build:prod

# 局部：只改了这些页面
DESKTOP_UPDATE_SCOPE=pages \
DESKTOP_UPDATE_ROUTES=/order/customer-service,/product/media \
pnpm build:prod
```

- 版本号默认 `prod-<UTC 时间>-<git sha>`，可用 `DESKTOP_VERSION=` 覆盖；
- 输出目录可用 `DESKTOP_VERSION_OUT=` 指定；
- 部署时随 `dist-prod` 一起上传即可，nginx 现有配置已能正确返回（无需 SPA fallback、无需登录、`no-store`）。
## 4. 配置客户端

编辑用户配置文件：

```text
%APPDATA%\nexus-north\desktop.json
```

不存在就新建，只写需要覆盖的字段：

```json
{
  "webVersionUrl": "https://yibei.yibeishipinkeji.xyz:30443/desktop-version.json",
  "webVersionIntervalSeconds": 60
}
```

说明：

- 配置会与内置默认配置合并，不需要重复填写 `siteUrl`。
- 修改后重启客户端。
- `webVersionIntervalSeconds` 最小 60 秒。
- `webVersionUrl` 为空时功能关闭，现有 Web 照常启动和刷新。
- 自动检测默认关闭，配置好 `webVersionUrl` 后还需要在设置菜单（或托盘右键菜单）勾选“Web 自动检查更新”才会按间隔检测。

## 5. 客户端行为

- 默认不自动检测：勾选“Web 自动检查更新”后，启动时立即读取一次建立基线，之后按 `webVersionIntervalSeconds` 间隔检测；取消勾选立即停止定时检测。
- 未开启自动检测时，工作台标题栏“检查 Web 更新”和首页方块三点菜单仍可手动检查；进入工作台会静默读取一次版本作为基线（不弹窗），因此第一次手动检查就能判断是否有新版本。
- 第一次成功读取只建立基线，不提示。
- 后续版本值变化时弹窗，选项为“稍后 / 刷新页面”。
- 同一时间只会有一个“Web 已发布新版本”弹窗：弹窗还开着时又检测到新版本，只记下最新版本，不排队再弹，避免进入时要连点多次。
- 选择“稍后”不会中断当前编辑或生成任务；同一版本不再自动重复弹窗（检测间隔 60 秒也不会每分钟弹一次），出现更新的版本时再提示一次。
- 弹窗打开期间发布的新版本，在弹窗关闭后的下一轮检测里单独提示一次；手动“检查 Web 更新”始终会给出当前版本状态。
- 首页方块三点菜单、工作台标题行都可以手动检查。
- 客户端只比较版本字符串，不读取页面内部构建信息，也不绕过 Service Worker。

## 6. 验证

浏览器或 PowerShell 验证：

```powershell
$url = 'https://yibei.yibeishipinkeji.xyz:30443/desktop-version.json'
$response = Invoke-WebRequest $url -UseBasicParsing
$response.StatusCode
$response.Headers['Content-Type']
$response.Content
```

应直接返回 JSON，不能是登录页或 `index.html`。

客户端验证：

1. 启动客户端，手动检查一次，确认没有“尚未配置”提示。
2. 修改 `desktop-version.json` 的版本值。
3. 再次检查，应提示“Web 已发布新版本”。
4. 选择“稍后”，当前页面不应刷新。

## 7. 回滚

- 临时关闭：删除客户端配置中的 `webVersionUrl`，重启客户端。
- 服务端删除 `desktop-version.json` 只会让检测失败，不影响 Web 正常访问。
- 该文件不是业务接口，不会被现有前端引用，因此部署或删除不会改变页面行为。
## 8. 控制更新范围（0.3.5 起）

版本文件除 `version` 外可声明更新范围，避免“只改了无关页面也弹刷新”：

```json
{
  "version": "202612071130",
  "scope": "pages",
  "routes": ["/order/customer-service", "/product/media"]
}
```

| 字段 | 说明 |
|---|---|
| `scope: "shell"`（默认） | 入口、登录、布局、公共组件等变化，所有工作台页面都提示刷新 |
| `scope: "pages"` | 只有部分页面变化；仅当当前页面命中 `routes` 前缀时才提示 |
| `routes` | 受影响页面的路径前缀，最多 40 条；为空等同于全量 |

客户端行为：

- 当前页面不在 `routes` 内：只更新版本基线，**不弹窗**；用户继续使用当前页面不受影响；
- 打开未打开过的页面：SPA 懒加载遇到旧 chunk 404 时，`chunkLoadRecovery` 会自动整页刷新并恢复到目标路由，因此**不需要保留旧资源**；
- 当前页面命中 `routes`：照常提示“稍后 / 刷新页面”；
- 手动检查时若与当前页面无关，会显示更新范围说明，不提供刷新按钮。

### 自动判断更新范围（推荐）

`build:prod` 末尾的脚本会读取 Vite 构建清单 `.vite/manifest.json`，与线上 `desktop-build-manifest.json` 对比每个源文件的产物哈希：

| 变化位置 | 自动结果 |
|---|---|
| `src/layout`、登录、`src/router`、`src/components`、全局样式等公共壳 | `scope=shell`，全量提示 |
| 只有 `src/views/**` 页面变化，且能映射到路由 | `scope=pages` + 自动推导的 `routes` |
| 只有页面变化但映射不到路由 | 保守回退 `scope=shell` |
| 与线上完全一致 | 沿用线上版本号，不提示 |

首次启用自动模式时线上还没有清单，会按 `shell` 处理一次；之后每次构建都会带上 `desktop-build-manifest.json` 供下次对比。

手动覆盖仍然可用：`DESKTOP_UPDATE_SCOPE`、`DESKTOP_UPDATE_ROUTES`；关闭自动判断用 `DESKTOP_AUTO_SCOPE=0`。
### 生成版本文件

```bash
# 全量更新
node scripts/write-web-version.cjs --out=<发布目录>/desktop-version.json

# 局部更新：只有这些页面变化
node scripts/write-web-version.cjs --scope=pages \
  --routes=/order/customer-service,/product/media \
  --out=<发布目录>/desktop-version.json
```

脚本会写入 `{ version, scope, routes }`，`version` 默认取当前 UTC 时间，可用 `--version=` 覆盖。

### 判定建议

- 改了 `src/layout`、登录、公共组件、全局样式、路由表：用 `shell`；
- 只改了若干业务页面：用 `pages` 并列出这些页面的路由前缀；
- 不确定时用 `shell`，多一次提示比漏提示安全。
