# 桌面端登录与退出

客户端使用独立的 `desktop-api` 完成登录，不再依赖内嵌 Web 的登录页；登录后把令牌写入内嵌 Web 的本地缓存，进入工作台时无需再输一次账号。

## 流程

```text
点击“综合工作台” / 托盘“进入工作台”
        ↓
读取本机登录会话（加密保存）
   ├─ 有效 → 直接进入工作台
   ├─ 临近过期 → 调 desktop-api 刷新后再进入
   └─ 无 / 刷新失败 → 打开登录窗口
                ↓ 账号 + 密码
        POST {站点}/desktop-api/system/auth/login
                ↓ 成功
        加密保存令牌（Windows DPAPI / macOS Keychain）
                ↓
        在同源登录页写入 Web 缓存（ACCESS_TOKEN / REFRESH_TOKEN / tenantId）
                ↓
        进入工作台，Web 直接认作已登录
```

客户端**启动时强制登录**，认证通过前**不创建主窗口**；启动动画结束即关闭启动页，避免置顶的加载窗口盖住登录窗口或拦截点击。

- 没有本机会话：直接显示登录表单；
- 有本机会话：先显示“正在自动登录…”进度视图（只有标题、进度和账号，不显示表单和钉钉入口），**至少停留 2 秒**；
  - 刷新或校验成功 → 关闭登录窗口、创建主窗口并进入公司首页；
  - 失败 → 原地切换为手动登录表单，并提示“登录状态已失效”；
- 登录窗口在启动登录阶段不提供关闭按钮，`Esc` 也不会关闭；取消等同于退出应用（此时还没有主窗口和托盘入口）。

## 钉钉扫码登录

登录窗口除账号密码外提供“钉钉扫码登录”：

1. 点击后在应用内打开钉钉授权页；
2. 扫码登录成功后，客户端在回调跳转前截获 `code`，不会加载站点回调页；
3. 调用 `desktop-api/system/auth/ding-login`：
   - 单个绑定账号直接保存会话进入；
   - 多个绑定账号在登录窗口列出候选账号，选择后再换取令牌。

授权参数默认与 Web 生产配置一致（`clientId`、`corpId`、回调地址 `https://yibeishipinkeji.xyz/social-login?type=ding&redirect=/index`、`scope=openid corpid`），可在 `desktop.json` 覆盖：

```json
{
  "dingTalk": {
    "clientId": "dingt9jxauvqgbtn2ezq",
    "corpId": "ding2e65d81b2ee32357",
    "redirectUri": "https://yibeishipinkeji.xyz/social-login?type=ding&redirect=/index",
    "scope": "openid corpid"
  }
}
```

回调地址必须与钉钉开发者后台登记的一致；客户端只比对 origin 与 path，`authorize` 之外的多余参数会被忽略。

桌面端内嵌 Web 的“退出系统”菜单项会被隐藏（Web 检测客户端注入的 `window.nexusDesktop`），避免客户端与工作台登录态分叉。退出请使用：

- 标题栏“设置”左边的 **账号信息** → 退出登录；
- 托盘菜单 → 退出登录。

客户端调用 `POST /desktop-api/system/auth/logout` 作废令牌，清空本机会话、Web 的令牌缓存与站点 Cookie，回到公司首页；再次进入工作台会重新要求登录。如果在 Web 页面里自己点了退出登录（跳回 `/login`），客户端也会检测到并清除本机会话，避免下次进入工作台仍带旧令牌。

标题栏右侧紧靠“设置”显示当前账号：头像缩略图 + 昵称（头像回退为应用图标）。点击打开账号信息，内容来自 `GET /desktop-api/system/auth/profile` 的实时资料：昵称、账号、手机号、部门、租户和令牌到期时间，并可从这里退出登录。该入口不参与窗口拖拽，因此可以直接点击。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/desktop-api/system/auth/login` | 账号密码登录，返回访问令牌、刷新令牌、过期时间和用户资料 |
| POST | `/desktop-api/system/auth/refresh-token` | 用刷新令牌换新令牌 |
| POST | `/desktop-api/system/auth/logout` | 退出并作废当前令牌 |
| GET | `/desktop-api/system/auth/profile` | 当前登录用户资料 |

请求会带上 `tenant-id` 头，默认 `1`，可在 `desktop.json` 里配置：

```json
{ "tenantId": "1" }
```

## 令牌存储

- 文件：用户数据目录 `desktop-session.bin`；
- 系统安全存储可用时（Windows DPAPI、macOS Keychain）加密保存，不可用时退回明文并记录日志；
- 只保存令牌与展示用的昵称/头像，不保存密码；登录窗口只预填账号。

## 进入工作台时的令牌注入

Web 使用 `web-storage-cache`，值格式为 `{c,e,v}`（创建时间、过期时间、再序列化一次的原值）。客户端先加载同源 `/login`，用 `executeJavaScript` 写入：

```js
localStorage.setItem('ACCESS_TOKEN', JSON.stringify({ c: Date.now(), e: 253402271999000, v: JSON.stringify(token) }))
localStorage.setItem('REFRESH_TOKEN', ...)
localStorage.setItem('tenantId', ...)
```

然后跳转站点首页，Web 路由守卫读取到令牌后自动拉取用户与菜单。退出时清理 `ACCESS_TOKEN`、`REFRESH_TOKEN`、`user`、`roleRouters`。

## 边界与注意事项

- **需要后端已发布 desktop-api**：网关需有 `/desktop-api/system/**` 路由，否则登录返回 404。
- **验证码**：后台开启登录验证码时，`/desktop-api/system/auth/login` 需要 `captchaVerification`，当前客户端登录窗口未接验证码；开启验证码前需要先补客户端验证码或关闭验证码。
- **租户**：`tenantId` 与站点租户不一致会返回“租户不存在”。
- **会话有效期**：访问令牌过期前 10 分钟自动刷新；刷新令牌失效会回到登录窗口。
- **Web 侧无需改动**：注入依赖现有 `web-storage-cache` 键名；Web 调整令牌键名时需同步修改客户端。

## 验证

客户端：

```bash
npm test
node scripts/run.cjs --smoke-test --smoke-home --smoke-desktop-login
```

冒烟覆盖：令牌注入脚本在真实页面可写可清、登录窗口两个输入框与桥接存在、取消后窗口关闭。

后端接口说明见仓库 `nuanyou-cloud/docs/desktop-api.md`。

未在真实账号下验证登录成功后的工作台加载，需要在已发布 desktop-api 的环境人工登录一次。

## 新建客服工单悬浮窗

地址：{站点}/desktop/ticket-compose?embed=create-ticket（静态路由，直接打开不会 404）。可用 desktop.json 的 	icketComposePath 覆盖。
- 工单窗默认 1480×960 并居中；最小化后变为悬浮球，可拖动并自动贴边，点击恢复，位置会记住。`n- 标题栏“持续新建”默认勾选；取消勾选后创建成功自动缩成悬浮球。

## 窗口图标

打包时通过 xtraResources 释放 esources/app.png、esources/app.ico，所有窗口统一用 windowIcon() 取真实文件路径，避免 asar 内路径导致任务栏回退成 Electron 图标。
