/**
 * 自动检查到客户端新版本时的提示策略：
 * - 用户忽略过的同一版本不再主动打扰；
 * - 同一次运行中同一版本只提示一次（选择“稍后”后不反复弹窗）；
 * - 出现更新的版本时重新提示。
 */
export type UpdateNoticeDecision = 'prompt' | 'ignore' | 'already-notified'
export function decideUpdateNotice(version: string, ignoredVersion: string | undefined, alreadyNotified: string): UpdateNoticeDecision {
  if (!version) return 'already-notified'
  if (ignoredVersion && ignoredVersion === version) return 'ignore'
  if (alreadyNotified === version) return 'already-notified'
  return 'prompt'
}