# Actions 构建后在客户端检查更新

## 下载方式

- Actions 的单文件安装器使用 `upload-artifact@v7` 的 `archive: false`：Windows 下载 EXE，Mac 下载 DMG，没有额外 ZIP 外壳。
- Artifacts 仍有仓库权限与有效期，因此客户端更新使用独立的公开下载仓库 Release。
- 下载仓库为 `Chen-ET/nexus-north-releases`，源码仓库继续为 `Chen-ET/nexus-north`。
- Release 内保留 Mac 更新 ZIP、blockmap 和更新描述供程序读取；用户下载入口只展示 EXE/DMG。

## 一次性 GitHub 设置

1. 创建 **Public** 仓库 `Chen-ET/nexus-north-releases`，勾选初始化 README。仓库只用于发布文件；公开安装包可被任何人下载。
2. 创建 fine-grained PAT，仅授权该下载仓库，Repository permissions 设为 **Contents: Read and write**。这是流水线跨仓库创建 Release 和上传文件所需的权限。
3. 在源码仓库 Settings → Secrets and variables → Actions 添加名为 **RELEASES_TOKEN** 的 Secret，保存上述凭据。不要写入源代码、客户端配置或聊天记录。
4. 通过 IDEA 提交并推送本次代码和工作流。
5. 在源码仓库 Actions 中运行 Build desktop packages：`build_windows=true`、`build_macos=true`、`publish_update=true`。首次没有 Apple 凭据时保持 `sign_macos=false`。

无需让源码仓库公开，也不需要给每台客户端配置 GitHub Token。默认 GITHUB_TOKEN 只对应源码仓库，不能代替跨仓库的 RELEASES_TOKEN。

## 每次构建与发布

`release_version` 留空会生成递增的稳定版本。先使用源码基础版本的 patch 加 workflow run number；如果已发布版本更高，则在最新发布版本上递增 patch。也可以输入明确的 `major.minor.patch`，必须高于已经发布的版本。

完整流程为：准备版本与草稿 → 三路构建和验证 → 安装器直接上传 Artifacts → 所有更新文件上传草稿 → 合并校验更新描述 → 公开完整 Release。

发布更新必须 Windows 和 Mac 两个平台都构建成功，避免某个平台的客户端读到不完整发布。只需部分平台的测试包时关闭 `publish_update`，仍可从 Artifacts 直接下载安装器。

构建或上传失败时，草稿不会成为客户端更新源。已公开版本不覆盖；若留下失败草稿，请新建一次 Run workflow 或使用更高版本，不要直接覆盖已用的版本号。

## 客户端行为

新安装包默认使用：

```text
https://github.com/Chen-ET/nexus-north-releases/releases/latest/download/
```

用户点击托盘“检查客户端更新”，Windows 会检查版本并自动下载新 EXE。下载过程中可再次点击查看进度；完成后用户确认重启安装，退出时不自动安装，避免中断未保存工作。启动后也会检查，此后每四小时检查。

发布脚本把更新文件地址固定到不可变的 `releases/download/v版本/文件名`，避免检查后又发布新版时下载地址漂移。上传时核对本地 SHA-512、远端大小和可用的远端 SHA-256。

Mac 默认 ad-hoc 内测签名包可以检查新版本并打开 DMG 下载页。只有已安装应用和待更新版本都正式签名时才自动下载、安装；正式发布需配置 Apple Developer ID 与公证凭据。Mac 两种架构的更新描述会合并，保留 arm64/x64 文件，由 updater 按设备选择。

## 已安装旧客户端如何首次启用

推荐先安装一次包含新更新配置的安装包，之后即可直接检查更新。

Windows 旧版也支持手动设置用户级配置：在 `%APPDATA%/nexus-north/desktop.json` 中新增或修改下面这个字段，保留其他已有配置，重启客户端：

```json
{
  "shellUpdateUrl": "https://github.com/Chen-ET/nexus-north-releases/releases/latest/download/"
}
```

必须先完成一次成功的公开 Release 发布。单独有 Actions Artifacts、未公开的草稿、或者同版本重复构建，都不会变成可安装的新版本。显式把 `shellUpdateUrl` 设置为空字符串仍表示关闭更新。

## 状态与边界

当前代码与本地回归验证不代表已在远程完成发布：下载仓库、Secret 和首次 Actions 运行需要在你的 GitHub 账号下配置。当前会话没有可用的 GitHub API 认证，没有创建远程仓库、设置 Secret 或发布远程版本。
