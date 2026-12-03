import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'
export async function confirmUpdateInstall(options: {
  appName: string
  ask: (message: MessageBoxOptions) => Promise<Pick<MessageBoxReturnValue, 'response'>>
  install: () => void
  isQuitting: () => boolean
}): Promise<boolean> {
  const answer = await options.ask({
    type: 'info', title: options.appName, message: '更新下载完成，是否立即安装？',
    detail: '请先保存工作。立即安装会退出客户端并启动安装程序；选择稍后可继续工作，并从设置菜单再次安装。',
    buttons: ['稍后', '立即安装'], defaultId: 0, cancelId: 0
  })
  if (answer.response !== 1 || options.isQuitting()) return false
  options.install()
  return true
}
