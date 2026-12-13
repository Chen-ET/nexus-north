# Nexus North

内置公司工作导航、按需加载线上 Web 的 Electron 工作台。本地首页采用蓝灰玻璃风两栏布局，提供果冻显示器图标的工作台入口、实用服务信息轮播与公告；Windows 标题栏、原生窗口按钮与首页使用统一色调，避免纯白标题栏割裂。点击工作台后才连接业务站点。业务代码、无限画布及接口继续由现有 Web 发布流程维护。本工程维护本地首页、桌面窗口、托盘、下载、故障恢复和外壳更新。

## 开始使用

要求 Node.js >= 22.12.0；当前已锁定 Electron 45.6.0、electron-builder 26.18.0、TypeScript 5.9.3。Windows x64 使用 NSIS 安装包；macOS 正式发布仅提供 Apple Silicon arm64，当前运行时最低要求 macOS 13。Intel x64 仍可本地手动构建，但不再进入 GitHub Actions 发布，也不接收自动更新。

```powershell
npm ci
npm start
```

[站点配置](config/desktop.json) 保存点击“进入工作台”后加载的实际地址 `https://yibei.yibeishipinkeji.xyz:30443/`。原地址 `https://yibeishipinkeji.xyz` 会重定向到该地址，已作为额外可信来源保留，因此工作台跳转在 App 内完成。若实际入口变化，修改 `siteUrl` 即可，无需修改业务前端代码。登录及具体业务仍需使用实际账号验收。

本地前端联调（仅未打包开发模式允许本机 HTTP）：

```powershell
$env:NEXUS_DESKTOP_URL = 'http://localhost:3000'
npm start
Remove-Item Env:NEXUS_DESKTOP_URL
```

## 项目结构

```text
src/
  main/
    index.ts     主进程入口：窗口、菜单、托盘、IPC 编排
    core/        配置、偏好、日志、品牌、连接、对话框、格式化
    auth/        桌面登录与钉钉授权
    features/    工单悬浮窗、工单检索、业务模块路由、媒体预览、右键菜单、通知闸门
    updates/     更新检查、下载、进度、DMG、镜像、Web 版本
    platform/    平台差异（macOS 安装位置）
    smoke/       冒烟用例
  preload/
    windows/     窗口级预加载：login、dialog、ticket-nav、bubble、update-*
    pages/       页面级预加载：app、ticket-compose
  renderer/      本地页面：home、startup、login、dialog、update、workspace-nav、ticket-nav、bubble、media、settings-menu
build/
  assets/        应用图标、托盘、DMG 与安装器素材
  installer/     NSIS、PowerShell 关闭逻辑、macOS entitlements
config/          品牌、更新源和默认运行配置
scripts/         开发启动、品牌生成、发布与预览脚本
tests/
  unit/          纯逻辑单元测试
  integration/   安装器、发布、工作流与桌面集成测试
docs/
  releases/      逐版本开发记录（按日期命名）与索引
  assets/        文档用截图
release-notes/   面向用户的版本说明（一个版本一个 md，CI 按版本号取用）
dist/            编译输出（git 忽略）
release/         安装包与更新元数据（git 忽略）
artifacts/       本地冒烟临时产物（git 忽略，可随时删除）
```

> 只把源码、测试和文档提交到仓库；`dist/`、`release/`、`artifacts/` 都是可再生成的产物。

| 路径 | 用途 |
| --- | --- |
| [主进程入口](src/main/index.ts) | 窗口、菜单、托盘、下载、权限、故障页、更新 |
| [本地导航首页](src/renderer/home/index.html) | 小功能方块、两栏布局、轮播与公告 |
| [北斗七星启动页](src/renderer/startup/startup.html) | 独立无边框启动窗口与随机进度 |
| [配置和地址策略](src/main/core/config.ts) | HTTPS 校验、可信来源、运行时配置合并 |
| [默认配置](config/desktop.json) | 打包时复制到应用资源目录 |
| [品牌配置](config/branding.json) | 显示名称、应用标识及图标路径 |
| [更新源](config/update-source.json) | GitHub Release、镜像和客户端更新地址 |
| [工程配置](electron-builder.cjs) | 安装器、快捷方式、签名与打包范围 |
| [安装器页面](build/installer/branding.nsh) | NSIS Modern UI 2 欢迎页与完成页 |
| [单元测试](tests/unit/config.test.cjs) | 域名伪装、协议、版本地址和来源验证 |

使用受控 [Preload](src/preload/app.cts) 暴露通知上下文、通知发送和站内跳转订阅三个接口。只在主业务来源的顶层页面暴露，主进程再次校验窗口、Frame、来源、账号范围及消息字段；钉钉授权页不能调用。页面无法使用 Node.js、文件系统或通用 IPC，继续遵循 CSP、CORS 与证书规则。

## 配置

配置合并顺序：内置默认配置 → 用户数据目录中的 `desktop.json` → 开发模式的 `NEXUS_DESKTOP_URL`。

可用 `NEXUS_DESKTOP_CONFIG` 指定完整配置覆盖文件路径。用户数据目录在 Windows 上通常为 `%APPDATA%/nexus-north`。覆盖文件只需填写变化的字段，修改后重新启动客户端。

| 字段 | 说明 |
| --- | --- |
| `siteUrl` | 完整 HTTPS 站点入口 |
| `allowedOrigins` | 额外允许在客户端中打开的完整来源。主站来源自动包含；只影响导航，不限制普通 API/静态资源请求 |
| `authOrigins` | 仅用于 App 内授权导航的 HTTPS 来源，默认包含 `https://login.dingtalk.com`，不会获得业务站点的通知或设备权限 |
| `closeToTray` | 首次关闭对话框的默认建议（true 为驻留托盘）；用户记住的选择优先，通过托盘可修改 |
| `webVersionUrl` | 可选，与主站同源的 HTTPS 版本信息地址，留空禁用 |
| `webVersionIntervalSeconds` | Web 版本检测间隔，默认 300 秒，当前配置 60 秒，最小 60 秒 |
| `shellUpdateUrl` | 可选，外壳安装包与更新元数据的 HTTPS 目录，留空禁用 |

可信来源按完整 origin 匹配，不使用域名后缀或字符串前缀。外部 HTTP/HTTPS 链接经原生确认后使用系统浏览器打开；其他协议默认拒绝。钉钉登录会在当前 App 窗口进入授权页，再返回工作台的 `/social-login` 完成现有 Web 登录流程，沿用同一个持久化会话。其他授权平台的 HTTPS 来源应加入 `authOrigins`，并验证平台的内嵌浏览器政策。

## Web 如何跟随更新

- 启动时加载线上地址，业务发布无需重打安装包。
- `Ctrl+R` 刷新；`Ctrl+Shift+R` 强制刷新。故障页使用同样快捷键重新访问入口。
- 正在运行的页面不会自动替换。可开启版本文件检测，在原生提示中选择稍后或刷新，避免强制中断编辑和生成任务。
- Web 自动检测默认关闭：在设置菜单（或托盘右键菜单）勾选“Web 自动检查更新”后才按间隔检测；标题栏“检查 Web 更新”和首页方块三点菜单随时可以手动检查。进入工作台时仍会静默记录一次版本基线，所以第一次手动检查就能判断是否有新版本。
- 检测使用首次成功读取的版本作为本次运行基线；后续版本变化才提示。它不会读取或判断页面内部实际构建版本，也不会绕过站点自身的 Service Worker 缓存。
- 同一时间只保留一个“Web 已发布新版本”弹窗：弹窗开着时又检测到新版本只记录最新版本，不排队重复弹；选择“稍后”后同一版本不再自动重复提示，出现更新的版本时再提示一次。
- 版本提示只对已实际打开的 Web 工作台生效。停在中国公司首页、启动页或离线页时，检测只静默更新基线，不弹窗；进入工作台会加载最新页面并重置基线，避免把刚打开的版本再提示一次。在首页手动触发“检查更新”只显示当前版本信息，不出现刷新按钮。

完整步骤见 [Web 版本提示配置](docs/web-version.md)。可由现有 CI 在每次 Web 发布时生成以下内容，部署到同域的 `/desktop-version.json`，并将对应完整地址写入 `webVersionUrl`：

```json
{ "version": "2026-12-03-build-001" }
```

版本值可以是 Git 提交、构建号等非空字符串。发布流程应保证入口 HTML 与版本文件不被长期缓存，JS/CSS 使用内容哈希，先上传静态资源再切换入口，并保留一定时间的旧资源。若站点有 Service Worker，还需同步管理其更新策略。不开启检测，也可以正常启动和手动刷新。

## 桌面端登录与退出

客户端使用后端新增的 `desktop-api` 完成登录，支持账号密码与钉钉扫码（多账号时可选择）：首次进入工作台时弹出登录窗口，登录成功后令牌加密保存在本机（Windows DPAPI / macOS Keychain），并在进入工作台前写入内嵌 Web 的本地缓存，因此 Web 不再重复要求登录。令牌过期前 10 分钟自动刷新；刷新失败或点击托盘/设置菜单中的“退出登录”会调用 `desktop-api` 退出接口、清空本机会话与 Web 缓存，回到公司首页。

启动时强制登录：认证通过前不创建主窗口；有会话时先显示“自动登录中”至少 2 秒，失败才切到登录表单，登录成功后才进入公司首页。标题栏“设置”左侧紧靠显示当前账号的头像与昵称，点击可查看账号信息并退出登录；退出时会清除本机会话、Web 令牌缓存和站点 Cookie，即使是在 Web 页面内退出登录，客户端也会同步清理。

登录接口为 `{站点}/desktop-api/system/auth/login`，请求带 `tenant-id` 头（默认 `1`，可在 `desktop.json` 配置 `tenantId`）。后台开启登录验证码时该接口需要验证码，当前客户端登录窗口尚未接入，开启验证码前需先补验证码或关闭验证码。详见 [桌面端登录与退出](docs/desktop-login.md)。

## 综合工作台与客服快捷功能

公司首页左侧“工作应用”面板整体用于综合工作台：顶部是工作台身份与业务可用性，下面依次是 **业务模块** 和 **快捷功能**。

- **业务模块**：客服工单、全部订单、退款管理、理赔记录，点击后带着对应路由进入线上工作台（`/order/serviceReg/customer-service/tickets`、`/order/allorders`、`/order/refund`、`/order/claims`）。客户端只放行这四个白名单路由，其他地址回落到工作台首页。
- **快捷功能 · 客服相关**：
  - **新建客服工单**：打开置顶小窗，默认加载 `{站点}/desktop/ticket-compose?embed=create-ticket`（可用 `ticketComposePath` 覆盖）。Web 在该模式下只显示新建弹窗：提交成功后回到第一步并清空表单，窗口保持打开，适合连续登记；取消或关闭弹窗则收起悬浮窗。工单创建成功后客户端会发一条桌面通知，提示可以继续录入。
  - **工单检索**：输入订单号或运单号，直接显示已经提过的工单问题、问题描述与处理方案面板、自动化/协同标签、工单时间与状态；每条结果可展开“处理时间线”，按需加载详情事件，方便客服先确认是否重复登记、处理链路走到哪一步。打开检索时会保留工作台顶部，结果区独立滚动，关闭后恢复业务模块与快捷功能。详见 [工单检索](docs/ticket-search.md)。

工单小窗的位置与尺寸保存在 `preferences.json` 的 `ticketComposeWindow`；与主工作台共用登录会话，未登录时显示登录页。页面通过 `window.nexusTicket` 桥接发送 `ready/created/closed`，普通浏览器没有该对象时退回 `postMessage` 或 `window.close()`，Web 原有行为不变。

连续录入需要 **Web 与客户端成对发布**；只更新一侧时，普通工单页不受影响，悬浮窗可能停留在普通页面。详见 [客服工单连续录入悬浮窗](docs/ticket-compose.md)。

工单检索由客户端主进程用桌面登录令牌直接调用线上接口，不依赖本地页面持有 Web 令牌。接口前缀生产默认 `/prod-api`，本机 HTTP 联调默认 `/admin-api`，也可在 `desktop.json` 用 `webApiPath` 显式覆盖。账号需要具备 `customer-service:ticket:query` 权限；未登录、无权限或接口不可用时，检索面板会给出对应提示，不影响新建工单。

## 已有桌面行为

- 启动先仅创建与主显示器工作区相同宽高比的独立无边框窗口；前 4 秒以随机速度和随机持续时间推进星图。100% 停留 500ms，300ms 淡出后才创建主窗口，文档与字体加载完成后显示，整体展示约 5 秒。恢复最大化状态也延后到首页就绪后，避免启动期间显示空白大窗口。
- 启动显示本地公司服务导航，断网也可浏览；只有点击线上功能入口才加载业务系统。可从托盘“公司首页”或 `Alt+Home` 返回，返回后线上页面及其通知轮询会停止。
- Windows 与 macOS 都使用应用内全宽标题栏：Windows 高 32px，保留原生最小化/最大化/关闭按钮；macOS 使用 `hiddenInset` 保留红黄绿按钮并预留 78px，标题栏高 38px。公司名、Web 更新、退出工作台、客户端更新徽标和设置都在这一行，业务页面整体下移，不再被悬浮层遮挡。
- 不显示传统顶部菜单栏，业务及授权弹窗也不显示。Windows 标题栏右侧提供“设置”入口，在首页和工作台均可展开原生菜单，包含刷新、检查 Web/客户端更新、安装更新、日志、通知开关、关闭偏好及退出；与托盘共用同一菜单构建逻辑，状态保持同步。
- 保留 `Ctrl+R` / `F5` 刷新、`Ctrl+Shift+R` 强制刷新、`F11` 全屏、`Ctrl+Q` 退出。
- 单实例，重复启动恢复主窗口；只有最小化窗口才执行还原，保持已有最大化状态。若旧实例已无窗口和启动页，新实例会促使其退出并重试接管；正常退出清理窗口、托盘和定时器，并有 1.8 秒退出兜底。
- 保存普通窗口大小、位置和最大化状态，重启恢复。显示器断开后将窗口移回可见工作区，小屏幕会适当缩小。
- 首次关闭询问“驻留托盘 / 退出应用 / 取消”，默认勾选记住；不记住则下次继续询问。可在托盘“关闭窗口时”切换或恢复每次询问。托盘不可用时直接退出，避免隐藏后无法找回。
- 用户偏好保存在用户数据目录的 `preferences.json`，与站点配置独立。偏好损坏时使用默认值，不影响登录会话。
- 使用独立持久化 Chromium 会话，登录 Cookie、localStorage 等可随应用重启保留。不会读取系统浏览器的登录态。
- 下载弹出保存对话框，显示任务栏进度；下载完成通知可打开文件所在位置。当前进度条反映最近更新的下载，不是多任务下载中心。
- 业务页面提供统一右键菜单，主工作台、内嵌 iframe 和 `window.open` 打开的子窗口一致：图片可“在浏览器中打开图像 / 将图像另存为… / 复制图像 / 复制图像链接”，链接可打开或复制地址，选中文本可复制，输入框支持剪切、复制、粘贴、全选，空白处可刷新页面。业务站点页面还会固定提供“复制当前网页链接 / 在外部浏览器打开”，取的是顶层页面当前地址（含 SPA 路由，不含 iframe 地址）；本地首页、图片预览等 `desktop://` 页面和授权页不出现这两项。图片另存走系统保存对话框。
- 附件图片（`.png/.jpg/.jpeg/.gif/.webp/.bmp/.avif/.svg` 及 `data:image/*`）无论来自哪个域名，点击后都在应用内预览窗口打开，不再询问是否用系统浏览器；预览页支持点击切换适应/原始尺寸、`Esc` 关闭，右键可另存为。其他类型的链接仍按外部链接确认处理。
- 可信来源的弹窗和 `about:blank` 打印窗口可创建，沿用沙箱与会话。未接入静默打印或打印机管理。
- 通知、摄像头和麦克风先核对请求来源，再通过原生提示授权；其余未显式支持的权限默认拒绝。系统权限仍可能限制使用。
- 启动及顶层页面导航期间显示本地加载层，页面加载后移除；普通 SPA 内部路由切换不遮盖页面。连接超过 30 秒显示超时提示，不会自动循环重试。
- 顶层加载失败区分断网、DNS、超时、连接拒绝、证书、HTTP 4xx/5xx 和页面进程退出。错误页可点击“重新连接”或“查看日志”，重试返回入口，避免重复提交之前的表单。证书错误不会被忽略。接口请求失败和 Web 内部业务维护页继续由线上页面处理。
- 日志入口：托盘菜单或错误页“查看日志”。单文件上限 1 MiB，轮转保留三份历史文件；单条日志限制长度，并移除 URL 查询参数、凭据与常见令牌字段。没有集中上报。

## 按发送渠道显示桌面通知

发送渠道已拆分为站内信、钉钉、急钉、桌面通知四个复选框，勾选几个就触发几个。桌面提醒依据后端发送时生成的快照，旧消息默认不提醒；未勾选站内信的记录只作发送审计或桌面投递使用，不进入用户的站内信列表与未读统计。

新版 Web 登录后每 30 秒读取当前账号的桌面增量流，首次连接仅建立基线，避免历史消息刷屏。同一页面断网重连可沿游标继续获取；退出客户端或整页重新加载后会重新建立基线，不提供离线消息补弹保证。消息数量较大时分批处理。

明确开启桌面渠道的新消息在客户端前台、隐藏或最小化时均可提醒，同一消息只提醒一次。托盘“桌面业务通知”可以关闭本机业务提醒，不能让未选桌面渠道的消息变成通知。通知点击后恢复窗口、按当前账号跳到站内路由；成功导航后标记消息已读。没有处理链接的消息打开首页。

主窗口关闭后台定时器节流以便驻留轮询，但退出应用、电脑休眠或断网期间不能即时提醒；Windows 专注助手、通知权限也可能抑制弹窗。需要同时发布对应后端和 Web 前端，并安装 0.1.5 或以上客户端，普通浏览器不会查询桌面流或发送原生通知。详见 [部署与验收说明](docs/desktop-notifications.md)。

## 客户端检查更新

业务页面继续随 Web 发布更新。Windows 与 macOS 安装包统一由 GitHub Actions 构建并发布到 GitHub，下载地址统一使用 `ghfast.top` 镜像前缀。

- **统一构建**：GitHub Actions 构建 Windows x64 与 macOS arm64，全部成功后才发布同一个 GitHub Release。macOS Intel 构建已移除以节省额度。
- **更新提醒**：后台检查发现新版本时，标题栏显示带提示点的下载图标，点击直达更新中心；同时发送桌面通知，点击通知也会打开更新中心。同一版本每次运行只通知一次。
- **直接下载与实时进度**：更新中心点击“检查并下载更新”后立即开始下载，独立进度窗口显示进度条、百分比、速度、预计剩余和已下载大小；完成后原位切换为“稍后 / 立即更新”。
- **统一应用内弹窗**：关闭确认、外部链接、权限、下载、Web 版本、客户端更新、Mac 更新和安装确认均使用深色玻璃弹窗，自绘标题栏、应用图标、类型图标、按钮和“记住选择”，长内容自动增高并在上限内滚动。
- **业务可用性**：首页“综合工作台”方块每 30 秒用工作台网络会话探测真实业务地址，显示在线延迟、较慢、需登录、服务异常或无法连接；进入工作台后停止轮询。
- **多源更新中心**：点击“检查客户端更新”打开独立窗口，立即显示版本、平台和源列表，各源探测完成后逐行刷新延迟与版本，全部完成后确定自动推荐；发现可升级版本时同时展示该版本的更新内容（读取 Release 中的 `release-notes.json`，纯文本渲染，旧版本无说明时给出提示）。支持 `ghfast.top`、`gh.inkchills.cn`、`github.tbap.top`、`github.ikgy.top`、`gh.sixyin.com`、`gh.dpik.top` 和 GitHub 官方直连（固定最后），每页 4 个；自动/手动选择持久化，并同时作用于清单与安装包下载。
- Gitee 不参与构建、版本或自动更新；客户端不包含任何发布令牌。
- 构建缓存：`setup-node` 复用 npm 下载缓存，`actions/cache` 按 `package-lock.json` 缓存 Electron 与 electron-builder 二进制，`npm ci` 使用 `--prefer-offline`。
- Artifacts 使用 `upload-artifact@v7` 单文件上传，直接下载 EXE/DMG，不再额外套 ZIP。
- 所有平台只在用户点击“下载更新”后传输安装包；检查时默认选中“稍后”，关闭提示不下载。
- Windows 确认后下载 EXE，完成后直接弹出“更新下载完成，是否立即安装？”，提供稍后/立即安装；无需另点设置菜单。Mac 内测版本确认后下载对应架构 DMG，校验通过后提示打开，由用户按系统提示替换应用。
- Windows 安装器只精确检测安装目录下的客户端 EXE，避免同目录安装器或提权助手引起“仅剩安装进程仍要求关闭”的误报。
- 正式签名 Mac 保留原生更新安装路径，同样需要用户确认下载与安装。
- 启动后及每四小时后台检查只提醒，不下载安装包。发现新版本会弹出“忽略此版本 / 稍后 / 去更新”提示，选择“去更新”进入更新中心，选择“忽略此版本”后该版本不再自动提醒（更高版本仍会提示）。显式设置空的 `shellUpdateUrl` 可以关闭更新。

GitHub 源码仓库保留 `RELEASES_TOKEN` 用于发布完整 Release。镜像和更新源在 [更新源配置](config/update-source.json) 中统一配置。线上最新 Release 为 v0.2.91，Mac 包为未签名版本。包含综合工作台改版、业务模块、客服工单检索（问题描述/处理方案面板、自动化/协同标签、可展开处理时间线，检索时保留工作台头部）、工单连续录入悬浮窗、桌面端登录、网页右键复制链接/外部浏览器打开、Web 更新弹窗合并去重的 **v0.3.17** 已在本地构建出 Windows 安装包（`release/nexus-north-0.3.17-x64-setup.exe`）；发布到 GitHub Release 后即可自动更新，Mac 包需在 macOS 或 Actions 上构建。

## 验证与打包

> 开发版 `electron.exe` 会被 Windows 记进“开始菜单 → 最近添加（Electron）”。`npm start` / `scripts/run.cjs` 会在启动和退出时自动清理，也可手动执行 `npm run clean:dev-shortcut`。

```powershell
npm test
npm run typecheck
npm run smoke
npm run pack
npm run dist:win -- --publish never
```

启动脚本只对子进程清除可能由 Electron 终端继承的 `ELECTRON_RUN_AS_NODE`，无需修改系统环境变量。

`smoke` 只在开发模式运行，使用临时用户数据目录，启动真实 Electron，加载本地公司首页并检查渲染层没有 `require` 或 `process`，成功输出 `SMOKE_OK` 后退出，不访问正式站点。

`npm run smoke:site` 使用同样的临时会话实际加载配置的线上站点，检查最终地址属于可信来源，并验证渲染隔离；不登录、不提交业务数据。若顶层跳转到未受信任来源或加载超过 45 秒，检查失败退出。

`npm run smoke:dingtalk` 从线上登录页点击钉钉入口，验证当前 App 窗口能完成导航并加载 `login.dingtalk.com`，同时确认没有顶部菜单栏。该检查不会扫码或代表用户同意授权，账号绑定及登录回调仍需本人完成。

`npm run smoke:experience` 使用本机临时 HTTP 服务验证加载层、HTTP 503 错误提示、点击重试恢复、真实窗口状态持久化；使用独立临时会话，不访问业务站点。`npm test` 还验证多屏位置恢复、损坏偏好、关闭选择、错误分类和日志轮转。

`npm run smoke:notifications` 运行本机临时页面，验证实际 Preload 与 IPC 的渠道过滤、账号隔离、去重和跳转事件；不发真实 Windows 通知、不访问业务数据。

`pack` 生成未安装的 Windows 应用目录；`dist:win` 生成 x64 NSIS 安装器，输出位于 `release`。采用安装器向导，可选安装目录并创建桌面和开始菜单快捷方式。打包仅包含构建结果、必要资产和生产依赖，不包含源项目的历史前端产物。

## macOS 版本

已增加 Mac ICNS 图标、菜单栏深浅模式 Template 图标，以及系统菜单、Dock 恢复和平台 API 适配。通知和审批跳转继续使用同一份 Web 与桥接代码。

Mac 安装版必须先移入“应用程序”目录才能进入业务页面。从 DMG、下载目录等位置打开会提示“移到应用程序并重新打开 / 退出”；取消或移动失败则退出，同名替换需再次确认，旧版运行中则要求先退出。Windows 和开发模式不受影响。

在 Mac 上执行 `npm run dist:mac:arm64 -- --publish never` 生成正式发布的 Apple Silicon DMG 与 ZIP。Intel 如需本地测试可执行 `npm run dist:mac:x64 -- --publish never`，但 CI 不再构建或发布该架构。默认使用本地 ad-hoc 签名，正式 Developer ID 签名与公证需配置 Apple 凭据。macOS 桌面通知要求有效代码签名，未签名或仅 ad-hoc 的包不会显示通知，需开启 `sign_macos` 后重新构建。

当前 Windows 主机不能通过 electron-builder 直接构建 Mac 包。额外提供的 `release/macos-preview/*-unsigned.zip` 是校验官方运行时后组装的未签名预览，保留 UNIX 执行位和框架链接，需转交测试 Mac 完成本地签名和真机验证。不能将结构校验当作启动或公证验收。

[Mac 构建说明](docs/macos-build.md) 与 [Windows/Mac CI](.github/workflows/build-desktop.yml) 已准备好；尚未推送或触发远程构建。

## 统一品牌与安装界面

当前桌面品牌统一为 **Nexus North**，名称与应用标识来自 [品牌配置](config/branding.json)。窗口标题固定为品牌名，线上页面标题仍保持原样；任务栏、托盘、应用图标、快捷方式、Windows 已安装应用、安装器和卸载器统一使用该品牌。下载通知以品牌名为标题、事件和文件名为正文，Windows 通知来源使用同一 AppUserModelID；实际通知显示仍受系统通知设置影响。开发模式下 Windows 可能保留 Electron 的通知注册，正式身份以安装器创建的快捷方式为准。

沿用原 App ID、包名和用户数据目录，升级后继续使用原登录会话及窗口偏好。原运行配置中的 `appName` 不再控制品牌，避免局部改名导致安装器与应用不一致。改品牌显示名称后需重新构建外壳；更换 App ID 属于独立应用身份迁移，不应随意修改。

[图标生成脚本](scripts/generate-brand.py) 生成同源的应用 PNG、多尺寸 ICO、托盘图标，以及安装向导侧边图和页头图。可使用 Python + Pillow 重新生成；通常直接使用已提交的图像即可，日常构建无需 Python。

安装器采用开源 [NSIS Modern UI 2](https://nsis.sourceforge.io/Docs/Modern%20UI%202/Readme.html)（zlib/libpng 许可），在原生向导中加入深蓝/青绿色品牌视觉、中文欢迎和完成页、统一安装/卸载图标，并保留目录选择及现有升级链路。它是品牌化原生向导，不是无边框网页安装器。作为替代方案，[Qt Installer Framework](https://doc.qt.io/qtinstallerframework/ifw-overview.html) 支持更丰富的自定义页面，但接入需要替换安装与更新工具链，本工程未采用。

## 上线前业务验收

需要用实际账号验证：登录与 Token 刷新、钉钉授权、动态菜单与深链、无限画布身份同步、图片/视频上传下载、AI 流式请求、WebSocket、打印预览和业务独立窗口。当前自动检查不代表这些线上流程已验收。默认不支持系统协议唤起、浏览器授权回传、全离线业务或本地设备接口。

## 开源工具选择

- [Electron](https://www.electronjs.org/)：MIT，跨平台桌面运行时。
- [electron-builder](https://www.electron.build/v26/)：MIT，打包安装器与签名，配套 [electron-updater](https://www.electron.build/auto-update.html)。
- [Electron Forge](https://www.electronforge.io/)：MIT，另一套完整工程及分发工具链，可替代 builder，不必同时使用。
- [electron-vite](https://electron-vite.org/)：MIT，更适合本地维护 Vue/React 渲染层的桌面项目；本工程直接加载线上站点，因此使用 TypeScript 编译即可。

本工程使用 Electron + electron-builder，便于保持外壳小而独立。安全配置参考 [Electron 官方建议](https://www.electronjs.org/docs/latest/tutorial/security)。
