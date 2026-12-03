# macOS 构建与分发

## 架构

- `arm64`：Apple Silicon（M 系列芯片），正式发布架构。
- `x64`：Intel Mac，仅保留本地手动构建，不进入 CI 发布，也不接收自动更新。
- 两者使用同一套 Web、通知桥接、托盘偏好和审批跳转逻辑。
- 当前 Electron 45.6.0 的两种官方运行时均要求 macOS 13.0 或以上。

应用名称、Bundle ID 和图标由 [品牌配置](../config/branding.json) 统一管理。Mac 使用 ICNS 图标和支持深浅模式的菜单栏 Template 图标；窗口内没有工具栏，系统菜单提供退出、编辑和窗口操作。

## 安装位置要求

Mac 安装版在创建业务窗口和获取用户目录单实例锁之前，使用 Electron 原生 API 检查是否位于“应用程序”目录。若从 DMG、Downloads 或桌面直接启动，只显示“移到应用程序并重新打开 / 退出”，不能继续进入业务页面。

用户确认后调用 `app.moveToApplicationsFolder()`，成功时由原生 API 退出旧进程并从应用程序目录重新启动。取消、授权取消、复制失败或同名冲突未确认时退出当前启动。目录已有同名应用时再次确认替换；已有版本正在运行时要求用户先保存并退出旧版，不自动结束旧进程。应用程序目录的识别和选择遵循 macOS/Electron 原生规则。

Windows、源码开发模式和开发烟雾检查不执行迁移。此限制只对重新构建并安装的新 Mac 包生效；Windows 上的测试验证了启动控制流，但复制、权限授权和重新启动仍需 Mac 真机验收。此检查不会绕过 Gatekeeper 或修改应用签名。

## 在 Mac 上生成 DMG 与 ZIP

要求受当前 Electron 版本支持的 macOS、Node >= 22.12.0。源码中已提供图标，无需在 Mac 上运行依赖 Windows 字体的图标生成脚本。

```bash
npm ci
npm test
npm run smoke:notifications
npm run dist:mac:arm64 -- --publish never
```

正式发布只生成 `release/macos-arm64`，包含拖入 Applications 的品牌化 DMG 和供更新系统使用的 ZIP。Intel 如需本地测试可单独执行 `npm run dist:mac:x64 -- --publish never`，但不会上传到 Release。

默认在 Mac 上使用 ad-hoc 本地签名，不进行 Apple 公证，适合内部验证。正式分发使用 Developer ID 证书和公证：

```bash
export NEXUS_MAC_SIGN=1
# 通过安全环境变量配置 CSC_LINK、CSC_KEY_PASSWORD、APPLE_ID、
# APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID；不要把实际值写入仓库。
npm run dist:mac:arm64 -- --publish never
```

正式模式启用 Hardened Runtime 和 notarization。未配置 Apple 凭据时不要启用正式签名模式。内测版本可检查更新并由用户确认下载 DMG，再按系统提示手动替换；只有已安装应用与新版本都正式签名时才采用原生更新安装路径，仍需用户确认下载与安装。

## CI 同时构建 Windows 与 macOS

[构建流程](../.github/workflows/build-desktop.yml) 通过 `workflow_dispatch` 手动执行：

- Windows runner：生成 NSIS 安装器。
- macOS runner：只生成 arm64 的 DMG 与 ZIP，并验证应用签名；Intel 构建已移除以节省 Actions 额度。
- Windows 与 macOS 都缓存 `electron` 和 `electron-builder` 下载目录，缓存键跟随 `package-lock.json`；npm 依赖由 `setup-node` 的 npm cache 复用，安装使用 `--prefer-offline`。
- Artifacts 直接提供 Windows EXE 与 Mac DMG；Mac 更新 ZIP 只用于 Release 后台更新链路。
- `publish_update` 默认开启，完整构建后会按工作流发布到独立公开下载仓库；需先配置 `RELEASES_TOKEN`，详见 [客户端更新说明](client-updates.md)。部分平台测试构建应关闭该选项。
- `release_version` 留空时自动递增；`sign_macos` 默认关闭。开启签名时需在 GitHub Secrets 配置 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。

本地文件已准备好，当前会话尚未推送远端 Actions 配置或执行真实公开发布。请审核配置后通过 IDEA 推送并在 GitHub 手动运行。

## 当前 Windows 环境的预览 ZIP

本项目使用的 electron-builder 26.18.0 明确拒绝在 Windows 上构建 macOS，即使目标是 ZIP。正式 DMG、Apple 签名、公证均应在 Mac 构建机完成。

为便于转交 Mac 验证，[预览打包脚本](../scripts/build-macos-preview.py) 可以将已构建的通用 app.asar 与官方 Electron Darwin 运行时组合成明确标注 unsigned 的应用 ZIP：

```bash
python scripts/build-macos-preview.py --arch arm64
python scripts/build-macos-preview.py --arch x64
```

需要先构建 Windows 的 `release/win-unpacked/resources/app.asar`，并在 `.tools/electron-mac` 放入锁定 Electron 版本的官方 Darwin ZIP。脚本严格校验 `node_modules/electron/checksums.json` 中的 SHA-256，直接读写 ZIP，避免 Windows 解压导致 UNIX 执行位或框架符号链接丢失。

预览包包含：

- 对应架构的 `Nexus North.app`。
- 与当前版本一致的 app.asar、站点配置和品牌图标。
- `prepare-macos.command` 本地 ad-hoc 签名与验证脚本。
- `README-macos.txt`，明确提示未签名、未公证、未做 Mac 真机运行验证。

在测试 Mac 上使用系统归档实用工具解压，再运行附带的本地签名步骤。它不会安装证书或关闭 Gatekeeper；macOS 安全策略仍可能阻止未公证包启动。正式分发应使用上面的 Mac 原生构建流程。

预览脚本会核验主程序 Mach-O 架构、执行位、Bundle ID、版本、ASAR 内容哈希和框架符号链接。结构检查不等价于 Mac 上的启动、登录、通知、审批跳转验收。

