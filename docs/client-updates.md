# 客户端更新：GitHub Release + ghfast.top 镜像下载

## 架构

```text
GitHub Actions
  ├─ Windows x64 构建
  └─ macOS arm64/x64 构建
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

[update-source.json](../update-source.json)：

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
3. 三路构建全部成功后，合并更新清单。
4. 清单内所有安装包 URL 改写为 `https://ghfast.top/https://github.com/...`。
5. 发布 GitHub Release；客户端读取镜像清单并下载镜像文件。

发布必须两个平台都成功，避免某个平台读到不完整版本。

## 客户端行为

启动后及每四小时检查一次，只提醒不自动下载。

- Windows：确认后下载 EXE，完成后询问“立即安装 / 稍后”。
- macOS：内测签名下载对应架构 DMG，校验长度和 SHA-512 后提示打开；正式签名使用原生更新路径。

选择“稍后”不会在退出时自动安装，可从设置菜单再次安装。

## 镜像风险与边界

`ghfast.top` 是第三方 GitHub 加速服务，不是 GitHub 官方镜像：

- 可用性、速度、证书和重定向行为由该服务决定；
- 如果镜像不可用，更新会失败；
- 清单和安装包都经过同一镜像，客户端仍会校验清单中的 SHA-512，但无法防御同时篡改清单与文件的镜像；
- 当前安装包未配置 Windows 代码签名，建议后续逐步启用代码签名。

如镜像停服，需要修改 `update-source.json` 的 `downloadMirror` 和 `feedUrl`，重新发布客户端才能切换。

## 当前状态

本地代码和测试已完成。尚未触发 GitHub Actions，也没有生成新的线上 Release；只有工作流成功并确认镜像地址可访问后，镜像分发才视为生效。