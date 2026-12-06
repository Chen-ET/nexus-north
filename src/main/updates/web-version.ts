/**
 * Web 版本提示只对真正打开的工作台页面生效。
 * 公司首页（desktop://home/）、启动页和离线页没有可刷新的 Web 页面，
 * 这些场景只更新版本基线，不弹窗打断用户。
 */
export function isWorkspacePage(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}
export function shouldPromptWebVersion(inWorkspace: boolean, changed: boolean): boolean {
  return inWorkspace && changed
}