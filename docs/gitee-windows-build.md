# Windows 在 Gitee 构建与发布

## 结论与前提

Windows 安装包改为在 **Gitee Go 的 Windows 主机构建**，只发布到 `topdust/nexus-north-releases`。macOS 不再由 Gitee 构建，也不再从 GitHub 向 Gitee 转发安装包。

Gitee Go 的托管云端构建镜像只有 CentOS/Ubuntu Linux，不能直接打 Windows NSIS 安装包。因此需要企业版「主机管理」接入一台 Windows 主机：

- Windows 10/11 或 Windows Server x64；
- Node.js 22.12 或以上、npm、Git；
- 能访问 GitHub 下载 Electron 依赖（或提前配置镜像）；
- 已安装项目依赖所需构建工具。

在 Gitee 企业版「管理 → 功能设置 → 主机管理」创建主机组，例如 `nexus-windows`，通过命令把 Windows 主机加入主机组，并关联 `nexus-north` 仓库。官方说明：[主机组管理](https://help.gitee.com/enterprise/pipeline/enterprise-setup/host/introduce)。

## Gitee 源码仓库

Gitee Go 流水线只能运行在 Gitee 仓库上。需要把源码仓库导入或推送到 Gitee，例如 `topdust/nexus-north`，并在该仓库开通流水线。发布仓库 `topdust/nexus-north-releases` 只接收 Release 和附件，不需要作为流水线代码源。

`GITEE_TOKEN` 必须对发布仓库 `topdust/nexus-north-releases` 有读写权限。若源码仓库与发布仓库不同，令牌所属账号必须同时能访问两者。

## Gitee 流水线变量

在 Gitee 仓库的流水线「全局参数」中添加：

| 变量 | 说明 |
| --- | --- |
| `GITEE_TOKEN` | 对 `topdust/nexus-north-releases` 有 Release/附件写权限的私人令牌，建议设为保密变量 |
| `REQUESTED_VERSION` | 可选。留空自动取 Gitee 已发布 Windows 版本的下一个 patch |

令牌不要提交到仓库，也不要发到聊天。

## 流水线配置

在 Gitee Go 新建流水线，使用以下代码视图内容（主机组标识按实际名称替换）：

```yaml
version: '1.0'
name: windows-gitee
displayName: Windows Gitee 构建发布
stages:
  - stage:
      name: windows
      displayName: Windows 构建发布
      strategy: fast
      trigger: auto
    steps:
      - step: shell@agent
        name: windows_release
        displayName: 构建并发布 Windows
        hostGroupID: nexus-windows
        script: |
          node --version
          npm --version
          npm run release:gitee:windows
```

流水线依次执行：

```text
读取 Gitee 最新正式 Windows 版本
  ↓ 自动递增 patch
npm version --no-git-tag-version
npm ci
npm test
npm run dist:win
  ↓
创建/复用 Gitee 预览 Release
  ↓
校验本地 SHA-512 并上传 Windows EXE
  ↓
回写 Gitee 下载地址与完整 Windows 清单
  ↓
转为正式 Release
```

## 生成的文件

`release/` 中：

- `nexus-north-<版本>-x64-setup.exe`
- `latest.yml`

上传到 Gitee 的安装包与 `latest.yml` 必须版本一致。发布描述包含机器可读的 Windows 更新清单，客户端只接受正式版本，不接受上传中的预览版本。

## 失败处理

- 构建或测试失败：不创建正式版本。
- 上传中断：Gitee 留下预览 Release，可在修复网络后重新运行；同版本已上传且长度一致的附件会复用。
- 已经存在的正式版本不会被覆盖；再次运行会生成更高 patch。
- Gitee 上传仍耗时较长时，先检查 Windows 主机到 Gitee 的上行带宽；Windows 构建与上传在同一台国内主机上完成，不再经过 GitHub 跨境链路。

## 与 GitHub 的边界

- GitHub Actions 仅构建和发布 macOS，客户端 macOS 更新只读 GitHub。
- Gitee 只构建和发布 Windows，客户端 Windows 更新只读 Gitee。
- 两边版本号独立，不需要等另一平台构建完成，也不做跨平台镜像。