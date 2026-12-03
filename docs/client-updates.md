# GitHub 构建、Gitee 主分发与 GitHub 备用分发

## 分工与地址

- 源码与 Windows/macOS 构建仍在 GitHub Actions：`Chen-ET/nexus-north`。
- 主分发：[Gitee 下载仓库](https://gitee.com/topdust/nexus-north-releases/releases)。客户端通过 Gitee 公共 API 读取正式 Release，不依赖可能返回网页或验证码的仓库 raw 页面。
- 备用分发：[GitHub 下载仓库](https://github.com/Chen-ET/nexus-north-releases/releases)。保留原有 Release、安装文件和 `latest.yml` / `latest-mac.yml`，已安装旧客户端仍能使用。
- GitHub Artifacts 继续提供单文件 EXE/DMG 供人工下载；它们不是客户端更新源。

## 一次性配置

在 **GitHub 源码仓库**的 Settings → Secrets and variables → Actions 配置：

| Secret | 用途 |
| --- | --- |
| `RELEASES_TOKEN` | 原有 GitHub 公开下载仓库的 Contents 读写权限，继续保留 |
| `GITEE_TOKEN` | 对 `topdust/nexus-north-releases` 有 Release/附件写权限的 Gitee 私人令牌，按 Gitee 令牌页面授权仓库 API 权限 |
| Mac 签名凭据 | 与原工作流一致，仅正式签名构建需要 |

Gitee 仓库需公开且初始化了默认分支。当前已经通过公共 API 确认仓库为公开仓库、默认分支为 `master`。不要将令牌写入仓库、客户端配置或聊天；客户端公开访问 Release，不携带令牌。

推送代码后，运行 `Build desktop packages`：

- `build_windows=true`、`build_macos=true`、`publish_update=true`。
- `release_version` 可以留空自动递增；明确填写时必须高于已发布版本。
- 未配置 Apple Developer ID 时保持 `sign_macos=false`。
- 仅构建部分平台时关闭 `publish_update`，从 Artifacts 获取测试包。

## 发布顺序与失败处理

1. GitHub 生成版本，创建 Gitee 同版本预览 Release 和原有 GitHub 草稿。
2. Windows、Mac arm64、Mac x64 分别构建。每个平台在有本地产物的同一台 runner 上直接上传自己的附件到 Gitee，避免跨洋重复下载整套安装包。本平台上传失败不会阻断 GitHub 备用发布。
3. 所有平台成功后合并更新元数据，公开完整的 **GitHub 备用 Release**。
4. `mirror_gitee` 读取 GitHub 的小体积 `latest.yml` / `latest-mac.yml`，核对 Gitee 已有附件名称与长度。若某个平台此前上传失败，只补传缺失文件；全部齐全后改写为 Gitee 公开下载地址，写入完整清单并转成正式 Release。

完整清单保存在 Gitee Release 描述的 `nexus-update-v1` 机器标记中，列出 Windows、两种 Mac 架构的文件、版本、长度、SHA-512 和 Mac 签名状态。客户端跳过预览版本以及没有完整标记的 Release，按语义版本号选择最新的完整正式版本。

上传前会先计算本地 SHA-512，并与构建清单逐字节校验。Gitee 上传回执必须返回带原文件名的公开 `gitee.com` 下载地址，否则停止发布，避免把原生更新器无法识别的链接写成正式源。

Gitee 上传、附件额度、CDN 或校验失败时，完成作业失败，Gitee 留在预览状态；GitHub 备用已发布版本不受影响。修正额度/权限/网络问题后，可重跑失败作业；同版本预览中名称和长度一致的附件会复用，不覆盖正式版本。重新运行整个工作流会生成新版本。

**需要一次真实 Actions 运行验收 Gitee 账户的附件额度、上传耗时和匿名下载可用性。** 本地模拟测试不代表已经完成过真实大文件上传；当前仓库上一次尝试的 v0.2.16 预览 Release 因旧脚本在 15 分钟网络超时前未上传附件，未成为正式版本。

## 客户端主备行为

新版使用更新配置中的 `primary`（Gitee），原有 `feedUrl` 保留为 GitHub 备用。检查 Gitee 失败或找不到完整正式版本时切到 GitHub；Gitee 下载失败时，重新检查 GitHub，并且只在 **版本号、文件长度、SHA-512、Mac 签名状态完全相同** 时继续下载。备用不一致会停止并要求重新检查更新，不会静默更换版本或降级。

Gitee 有可读的完整旧版本时，客户端按主源返回的版本判断；镜像发布失败不会把 GitHub 上的新版伪装成 Gitee 已发布版本。需要关注 `mirror_gitee` 作业成功状态。

旧客户端仍只认识 GitHub 地址：先通过原 GitHub 更新安装一次包含 Gitee 提供器的新版本，之后才会默认优先访问 Gitee。不能仅修改旧客户端 URL 就让它解析 Gitee API。

自定义 `shellUpdateUrl` 继续作为独立通用更新源使用；显式空字符串仍表示关闭更新。只有使用内置默认地址时，才启用内置 Gitee/GitHub 主备策略。

## 下载完成后立即询问安装

启动后和每四小时的后台检查只提示新版本，不自动下载。手动确认“下载更新”后开始下载。

Windows 原生更新完成后直接弹出 **“更新下载完成，是否立即安装？”**，提供“稍后”和“立即安装”：

- 默认“稍后”，关闭对话框不会安装，也不会在退出时自动安装。
- 点击“立即安装”后退出客户端并启动安装器。
- 选择“稍后”后，仍可从标题栏设置或托盘“安装已下载的更新”再次打开确认。
- 防止重复完成事件或连续点击叠加安装确认窗口。

Mac ad-hoc 版本下载对应架构 DMG，校验后提示打开，由用户按 macOS 流程替换。正式签名版本继续使用原生更新安装，也需要安装确认。

## Windows 安装器误报客户端无法关闭

原 electron-builder 安装模板按 `$INSTDIR` 的路径前缀查找进程。如果安装器/提权助手位于该目录下，也可能被视为运行中的应用，出现“后台只剩安装程序仍要求关闭”的误报。

新版覆盖 `customCheckAppRunning`：

- 只匹配 `$INSTDIR\Nexus North.exe`，大小写不敏感，不匹配目录内的安装器、`resources\elevate.exe` 或其他安装目录。
- 没有实际客户端时直接继续。
- 手动覆盖安装会先提示保存工作和关闭客户端；用户确认后请求关闭，等待后只终止精确匹配的客户端进程。
- 无法读取进程路径或因权限无法关闭时停止并明确提示，不将“检测失败”解释成“已关闭”。

**已经下载的旧安装器不能靠反复点击重试修复其检测逻辑，需使用包含本次修改的新安装器。**

## 验证与当前状态

本地测试覆盖了目录前缀误报、无客户端检查、下载后立即询问、选择稍后不安装、主备文件一致性、Gitee 未完成版本过滤、附件上传与回读失败时不发布。Gitee 发布相关测试使用模拟 API，没有创建真实版本。

本次会话未设置远程 Secret、推送源码或触发 GitHub Actions，也未向 Gitee/GitHub 发布新版本。正式上线需配置 `GITEE_TOKEN`、推送代码并运行工作流，然后验收从旧版升级、后台驻留时安装及匿名下载。只有实际运行成功才视为分发生效。

API 参考：[Gitee 官方 API 文档](https://gitee.com/api/v5/swagger)。
