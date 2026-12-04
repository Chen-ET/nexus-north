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

## 5. 客户端行为

- 启动时读取一次，之后按配置间隔检测。
- 第一次成功读取只建立基线，不提示。
- 后续版本值变化时弹窗，选项为“稍后 / 刷新页面”。
- 选择“稍后”不会中断当前编辑或生成任务。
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