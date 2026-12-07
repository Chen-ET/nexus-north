# 客户端发布说明

更新中心显示的“更新内容”、GitHub Release 正文，都来自这里。

## 约定

- 一个版本一个文件：`release-notes/<version>.md`，例如 `0.2.119.md`；
- 内容写给最终用户看：只保留**变更结果**，不写根因、冒烟输出、安装包哈希（这些放在 `docs/releases/`）；
- **只写本版本相对上一版的增量**：从 0.3.5 起不再复制旧版本日志；
- 支持 Markdown 列表，建议 3–8 条，首条说明本次最关键的修复；
- 版本发布时由 CI 按实际版本号读取对应文件；找不到时回退到 `default.md` 并追加通用下载说明。

## 正文顺序

GitHub Release 正文固定为：标题 → 安装包链接 → Mac/下载说明 → ### 更新内容（版本说明放最后）。

## 发布流程

1. 准备发版前，新建 `release-notes/<version>.md`；
2. `ci-release.cjs prepare` 根据版本号取用；
3. 发布后 GitHub Release 正文与 `release-notes.json` 使用同一份内容，客户端更新中心直接展示。

`docs/releases/<date>-<version>.md` 是开发记录，不面向用户，两者不要混用。