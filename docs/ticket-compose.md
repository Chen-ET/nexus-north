# 客服工单连续录入悬浮窗

在客户端里连续登记客服工单时，不必每次重新打开“新建工单”：悬浮窗提交成功后自动回到第一步并清空表单，窗口保持置顶。

## 打开方式

- 公司首页“工作应用”面板中综合工作台卡片下方的 **快捷功能 → 客服相关 → 新建客服工单**；
- 窗口置顶、可移动缩放，位置与尺寸保存在用户偏好 `ticketComposeWindow` 中；
- 与主工作台共用同一个持久化会话，登录态一致；未登录时会显示登录页，登录后回到工单页。

## 工作方式

客户端加载：

```text
{站点}/desktop/ticket-compose?embed=create-ticket
```

`/desktop/ticket-compose` 是 Web 的静态路由，直接打开不会 404；也可用 `desktop.json` 的 `ticketComposePath` 指向工单列表路由。

Web 侧按 `embed=create-ticket` 进入“连续录入模式”：

- 隐藏侧边栏、顶栏、标签栏、工单列表、筛选与指标，只保留新建弹窗；
- 打开页面即自动打开“新建客服工单”，并通知客户端 `ready`；
- 提交成功后通知客户端 `created`（含工单号），随后弹窗关闭并在下一步重新打开，回到第一步且表单清空；
- 点“取消”或关闭弹窗时通知客户端 `closed`，悬浮窗随之关闭。

## 通信协议

页面通过 `window.nexusTicket` 与客户端通信，该对象只在配置站点的顶层页面暴露：

```js
window.nexusTicket.send({ type: 'nuanyou:ticket-compose', event: 'ready' })
window.nexusTicket.send({ type: 'nuanyou:ticket-compose', event: 'created', ticketNo: 'CS-20261206-001' })
window.nexusTicket.close()
```

客户端只接受来自该悬浮窗、且事件名合法的情况；普通浏览器没有该对象时，页面退回 `postMessage` 或 `window.close()`，Web 功能不受影响。

工单创建成功后客户端额外弹一条桌面通知，提示可以继续录入下一条。

## 兼容与限制

- 需要同时发布 Web（`embed` 模式）与客户端；仅更新其中一侧时，普通工单页行为不变，悬浮窗会停留在普通页面或无法重置。
- 连续录入模式隐藏了列表，因此不会在悬浮窗里浏览已有工单；需要查看列表时仍从工作台进入。
- 提交失败时保留当前弹窗和已填内容，便于修正后重试。
- 工单页后续若调整弹窗结构或关闭逻辑，需要回归一次悬浮窗流程。

## 验证

- Web：`src/views/customer-service/ticket/compose.spec.ts` 覆盖参数识别、事件构造与桥接优先级；工单页既有 100 项测试保持通过。
- 客户端：`tests/unit/ticket-compose.test.cjs` 覆盖地址构造与事件白名单；`--smoke-ticket-compose` 冒烟验证窗口创建、置顶、桥接注入。

未登录的冒烟会话只会验证到登录页，提交后重置到第一步的完整流程需要在已登录环境人工验收一次。