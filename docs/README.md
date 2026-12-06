# 文档索引

## 使用与运维

| 文档 | 内容 |
|---|---|
| [desktop-login.md](desktop-login.md) | 登录闸门、自动登录、钉钉扫码、账号信息与退出登录 |
| [ticket-compose.md](ticket-compose.md) | 客服工单连续录入悬浮窗、置顶、悬浮球与“持续新建” |
| [client-updates.md](client-updates.md) | 客户端更新检查、下载与安装策略 |
| [web-version.md](web-version.md) | 线上 Web 版本探测与刷新提示 |
| [desktop-notifications.md](desktop-notifications.md) | 按业务渠道显示桌面通知 |
| [macos-build.md](macos-build.md) | macOS 构建、签名与安装位置约束 |

## 面向用户的版本说明

更新中心与 GitHub Release 的正文来自仓库根目录的 [release-notes/](../release-notes/README.md)：一个版本一个 md，CI 按实际版本号取用，缺失时回退 default.md。

## 发布记录

- 索引：[releases/README.md](releases/README.md)
- 命名：`releases/YYYY-MM-DD-<version>.md`，同一天多个版本按版本号排列
- 每个版本记录：变更点、根因、验证输出、安装包哈希与回滚方式

## 截图

文档引用的截图放在 [assets/screenshots](assets/screenshots)，不再引用本地 `artifacts/` 临时目录。