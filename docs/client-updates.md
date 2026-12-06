# 客户端更新：GitHub Release + ghfast.top 镜像下载

## 架构

```text
GitHub Actions
  ├─ Windows x64 构建
  └─ macOS arm64 构建
        ↓
GitHub Release（真实文件）
        ↓
https://ghfast.top/ 镜像前缀
        ↓
Windows / macOS 客户端更新
```

- 构建、版本、更新清单统一由 GitHub Actions 完成。
- Release 文件仍上传到 GitHub，但 `latest.yml`、`latest-mac.yml` 内的下载地址全部改写为 `https://ghfast.top/` 镜像地址。
- 客户端更新源也使用镜像地址，不再访问 GitHub 原始下载地址。
- Gitee 不再参与构建、版本或更新。

## 配置

[update-source.json](../config/update-source.json)：

```json
{
  "repository": "Chen-ET/nexus-north-releases",
  "downloadMirror": "https://ghfast.top/",
  "feedUrl": "https://ghfast.top/https://github.com/Chen-ET/nexus-north-releases/releases/latest/download/",
  "releasePage": "https://github.com/Chen-ET/nexus-north-releases/releases/latest"
}
```

`feedUrl` 是镜像前缀加 GitHub `latest/download/` 地址。electron-updater 会在其后追加 `latest.yml` 或 `latest-mac.yml`。

## 发布流程

1. 运行 GitHub Actions `Build desktop packages`。
2. `build_windows=true`、`build_macos=true`、`publish_update=true`。
3. Windows 与 macOS arm64 全部构建成功后，合并更新清单。
4. 清单内所有安装包 URL 改写为 `https://ghfast.top/https://github.com/...`。
5. 发布 GitHub Release；客户端读取镜像清单并下载镜像文件。

发布必须两个平台都成功，避免某个平台读到不完整版本。

## 更新中心与多源选择

点击标题栏设置或托盘中的“检查客户端更新”会打开独立更新中心窗口，而不是直接弹错误提示。窗口包含：

- 当前客户端版本与平台；
- 所有更新源的实时延迟、可用状态和清单版本；
- 打开窗口立即显示当前版本、平台和全部更新源，无需等待探测结束；
- 每个源探测完成后立即更新该行的延迟、版本或错误，而不是等最慢的超时源；
- “自动选择”模式：全部探测完成后自动使用延迟最低的可用源；
- 手动指定某个源；
- 源较多时每页显示 4 个，可翻页查看；
- 发现可升级版本时，在列表上方显示该版本的“更新内容”，正文来自发布随版本上传的 `release-notes.json`；
- 重新探测、检查并下载更新。

更新说明只按纯文本渲染，不执行远端 HTML；旧版本若没有 `release-notes.json`，会显示“该版本未提供更新说明”，不会留白或报错。说明文件与 `latest.yml` 位于同一 Release，客户端通过与更新源相同的镜像地址读取，最多尝试 3 个可用源。

源顺序在 `config/update-source.json` 的 `mirrors` 中配置，GitHub 官方直连固定排在最后并标注“官方”。自动/手动选择保存在用户偏好中，重装或重启后继续生效。

自动模式只选择探测成功的源；不可用的镜像不会进入下载流程。手动选择的源不可用时，下载按钮会禁用，避免下载到错误响应。

用户选择的源会同时作用于清单读取和安装包下载：客户端读取清单后，会把其中的 GitHub Release 文件地址重新加上当前镜像前缀；选择 GitHub 官方源时则恢复为原始 GitHub 地址。

当前镜像列表（均实测能返回最新清单并支持 Windows 安装包下载）：

1. `ghfast.top`
2. `gh.inkchills.cn`
3. `github.tbap.top`
4. `github.ikgy.top`
5. `gh.sixyin.com`
6. `gh.dpik.top`
7. GitHub 官方直连（备用，固定最后）

不同网络、不同时间下镜像可用性会变化，以窗口中的实时延迟探测结果为准；不可用源不会参与自动选择。

## 更新提醒

后台检查发现新版本后不会静默下载，而是弹出提示由用户决定：

- 弹窗显示新版本号，按钮为“忽略此版本 / 稍后 / 去更新”，默认选中“去更新”；
- 选择“去更新”打开更新中心，由用户在那里确认下载；
- 选择“忽略此版本”会把版本号写入用户偏好 `ignoredUpdateVersion`，同一版本以后不再主动提示；出现更高的新版本会重新提示；
- 选择“稍后”保留提示状态，本次运行内不再重复弹窗；
- 启动阶段发现的更新会等首页就绪后再提示，避免被启动页遮挡；
- 标题栏同时显示带橙色提示点的下载图标，点击直接打开更新中心；
- 更新下载完成但未安装时，图标提示改为“已下载，点击安装”。
- 如果旧更新包已下载但尚未安装，又发现了更高版本，点击下载会清除旧的就绪状态并重新下载新版本，不会卡在“当前已下载旧版本”。

## 客户端行为

启动后及每四小时检查一次，只提醒不自动下载；用户忽略的版本不会被自动提醒，但手动“检查客户端更新”仍可在更新中心查看。

- Windows：确认后下载 EXE，完成后询问“立即安装 / 稍后”。
- macOS：内测签名下载对应架构 DMG，校验长度和 SHA-512 后提示打开；正式签名使用原生更新路径。

选择“稍后”不会在退出时自动安装，可从设置菜单再次安装。

## 镜像风险与边界

`ghfast.top` 是第三方 GitHub 加速服务，不是 GitHub 官方镜像：

- 可用性、速度、证书和重定向行为由该服务决定；
- 如果镜像不可用，更新会失败；
- 清单和安装包都经过同一镜像，客户端仍会校验清单中的 SHA-512，但无法防御同时篡改清单与文件的镜像；
- 当前安装包未配置 Windows 代码签名，建议后续逐步启用代码签名。

如镜像停服，需要修改 `config/update-source.json` 的 `downloadMirror` 和 `feedUrl`，重新发布客户端才能切换。

## 当前状态

线上最新 Release 为 v0.2.62，Mac 包为未签名版本。包含 Web 刷新修复、业务页浅色固定和安装器修复的 v0.2.67 已在本地完整构建，运行 GitHub Actions 或按 `release/README-0.2.67.md` 发布后，其他电脑即可自动更新。
