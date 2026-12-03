export type InstallLocationResult = 'continue' | 'moved' | 'exit'
export type ApplicationConflict = 'exists' | 'existsAndRunning'
export interface MacInstallHooks {
  platform: string
  packaged: boolean
  inApplications: () => boolean
  askMove: () => Promise<boolean>
  move: (options: { conflictHandler: (type: ApplicationConflict) => boolean }) => boolean
  confirmConflict: (type: ApplicationConflict) => boolean
  showFailure: (message: string) => Promise<void>
}
export async function enforceMacInstallLocation(hooks: MacInstallHooks): Promise<InstallLocationResult> {
  if (hooks.platform !== 'darwin' || !hooks.packaged || hooks.inApplications()) return 'continue'
  if (!await hooks.askMove()) return 'exit'
  try {
    const moved = hooks.move({ conflictHandler: hooks.confirmConflict })
    // Electron's native API quits and relaunches from Applications on success.
    if (moved) return 'moved'
    await hooks.showFailure('尚未完成移动，请先退出正在运行的旧版，或在 Finder 中将应用拖入“应用程序”目录后再打开。')
  } catch (error) {
    await hooks.showFailure(`移动失败：${error instanceof Error ? error.message : '未知错误'}。请在 Finder 中将应用拖入“应用程序”目录后再打开。`)
  }
  return 'exit'
}
