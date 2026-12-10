/**
 * “Web 已发布新版本”提示的排队与去重策略：
 * - 同一时间只保留一个弹窗。检测间隔最短 60 秒，弹窗还开着时又检测到新版本，
 *   只记下最新版本、不排队再弹一次，避免攒出多个弹窗、要点 n 次；
 * - 自动检测对已经提示过的同一版本不再重复弹窗（选“稍后”后不会每个周期都弹）；
 * - 出现更新的版本时重新提示；手动“检查 Web 更新”始终能看到当前状态。
 */
export type WebNoticeDecision = 'prompt' | 'merge' | 'skip'

export class WebUpdateNotice {
  private open = false
  private shownVersion = ''
  private pendingVersion = ''

  get isOpen(): boolean {
    return this.open
  }

  /** 弹窗正在显示时一律合并；同一版本提示过之后自动检测不再弹窗。 */
  decide(version: string, manual: boolean): WebNoticeDecision {
    if (this.open) return 'merge'
    if (!manual && version && this.shownVersion === version) return 'skip'
    return 'prompt'
  }

  begin(version: string): void {
    this.open = true
    this.shownVersion = version
    this.pendingVersion = ''
  }

  /** 弹窗期间发布的新版本：只留最新的一个，等弹窗关闭后再按需提示。 */
  merge(version: string): void {
    if (version) this.pendingVersion = version
  }

  /**
   * 弹窗关闭：解除单例并返回期间到达的最新版本。
   * 本次弹窗只登记用户真正看过的版本，期间合并进来的新版本仍可在下一轮提示。
   */
  settle(promptedVersion: string): { version: string; merged: boolean } {
    const version = this.pendingVersion || promptedVersion
    const merged = version !== promptedVersion
    this.open = false
    this.pendingVersion = ''
    this.shownVersion = promptedVersion
    return { version, merged }
  }

  /** 刷新没有完成：清掉提示记录，下一次自动检测可以再次弹窗。 */
  reset(): void {
    this.open = false
    this.pendingVersion = ''
    this.shownVersion = ''
  }
}