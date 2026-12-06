/** 服务端 LocalDateTime 可能序列化为字符串或数组，统一格式化为本地时间。 */
export function formatExpiryTime(value: unknown): string {
  let time = Number.NaN
  if (typeof value === 'number') time = value
  else if (typeof value === 'string' && value.trim()) time = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'))
  else if (Array.isArray(value)) {
    const [year, month, day, hour, minute, second] = value as number[]
    const date = new Date(year, (month || 1) - 1, day || 1, hour || 0, minute || 0, second || 0)
    time = date.getTime()
  }
  return Number.isFinite(time) ? new Date(time).toLocaleString('zh-CN', { hour12: false }) : '未知'
}