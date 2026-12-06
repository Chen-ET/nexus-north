import type { DingTalkConfig } from '../core/config'

/** 钉钉扫码登录的授权页地址；与 Web 端参数保持一致。 */
export function buildDingAuthorizeUrl(config: DingTalkConfig): string {
  const query = new URLSearchParams({
    redirect_uri: config.redirectUri,
    response_type: 'code',
    client_id: config.clientId,
    corpId: config.corpId,
    scope: config.scope,
    prompt: 'consent'
  })
  return `https://login.dingtalk.com/oauth2/auth?${query.toString()}`
}

/**
 * 从回调地址里取出授权码。
 * 桌面端在页面真正加载前截获跳转，因此只比对 origin + path，忽略多余的查询参数。
 */
export function extractDingAuthCode(currentUrl: string, redirectUri: string): string | null {
  try {
    const target = new URL(currentUrl)
    const callback = new URL(redirectUri)
    if (target.origin !== callback.origin || target.pathname !== callback.pathname) return null
    const code = target.searchParams.get('code') || target.searchParams.get('authCode')
    return code && code.length <= 2048 ? code : null
  } catch {
    return null
  }
}