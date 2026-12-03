# 客户端更新：Windows 走 Gitee，macOS 走 GitHub

## 平台分工

| 平台 | 构建 | 发布/更新源 |
| --- | --- | --- |
| Windows x64 | Gitee Go（Windows 主机构建） | `topdust/nexus-north-releases` |
| macOS arm64/x64 | GitHub Actions | `Chen-ET/nexus-north-releases` |

两条发布链完全独立：

- 不做跨平台镜像；
- 不从 GitHub 向 Gitee 上传大附件；
- 不做 Gitee/GitHub 自动回退；
- Windows 与 macOS 的版本号各自递增。

Windows 构建配置见 [Gitee Windows 构建与发布](gitee-windows-build.md)。

## Windows

1. Gitee 流水线读取最新正式 Windows 版本并递增 patch。
2. Windows 主机执行 `npm test` 和 `npm run dist:win`。
3. `scripts/gitee-release.cjs pipeline` 创建/复用预览 Release，校验 EXE 的 SHA-512 后上传。
4. 附件齐全后把版本改为正式 Release，描述中写入 Windows 更新清单。
5. 客户端 Windows 只读取 Gitee 正式版本的 Windows 清单。

Gitee 构建需要 `GITEE_TOKEN` 和一台已加入主机组的 Windows 主机。Gitee 托管云端 Linux 构建机不能直接生成 Windows NSIS 安装包。

## macOS

GitHub Actions 只构建 Windows 之外的另一分支：

1. 只运行 macOS arm64/x64 矩阵。
2. 上传 DMG/ZIP 到 GitHub 草稿 Release。
3. 合并 `latest-mac.yml` 并公开 GitHub Release。
4. 客户端 macOS 只读取 GitHub 的 `latest-mac.yml`。

GitHub 源码仓库需要 `RELEASES_TOKEN`。正式签名构建还需要 Apple 凭据。

## 客户端更新行为

启动后及每四小时检查一次。检查只提醒，不自动下载。

用户确认下载后：

- Windows 原生更新；下载完成直接询问“立即安装 / 稍后”。
- Mac 内测签名版本下载对应架构 DMG，校验长度和 SHA-512 后提示打开；正式签名版本使用原生更新路径。

安装确认默认“稍后”，关闭对话框不会安装，退出应用也不会自动安装。选择稍后仍可从标题栏设置或托盘再次安装。

## 旧版本迁移

旧版 Windows 客户端可能仍指向 GitHub 更新源。需要先安装一次包含平台分流配置的新 Windows 安装包，之后才会读取 Gitee。macOS 客户端继续使用 GitHub。

旧版不能仅通过修改远端 URL 自动切换；必须安装新客户端。

## 当前状态

代码和本地测试已完成，但尚未推送代码、配置远端 Gitee 流水线变量或触发实际 Windows Gitee 构建。只有真实 Windows 主机完成一次构建、上传和 Gitee 正式发布，才能视为线上分发完成。