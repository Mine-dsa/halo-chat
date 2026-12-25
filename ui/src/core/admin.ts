import type { AdminSettings } from './types'

export function cloneSettings(settings: AdminSettings): AdminSettings {
  return JSON.parse(JSON.stringify(settings)) as AdminSettings
}

export function storageUsagePercent(usedBytes: number, maxTotalSize: number): number {
  if (!Number.isFinite(usedBytes) || !Number.isFinite(maxTotalSize) || maxTotalSize <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((usedBytes / maxTotalSize) * 100)))
}

export function validateSettings(value: AdminSettings | null): string {
  if (!value) return ''
  const integer = (input: number) => Number.isFinite(input) && Number.isInteger(input)
  const general = value.general
  const files = value.files
  if (!integer(general.initialMessageWindow) || general.initialMessageWindow < 5 || general.initialMessageWindow > 50) {
    return '首次同步最新消息条数必须是 5–50 的整数'
  }
  if (!integer(general.historyBatchSize) || general.historyBatchSize < 5 || general.historyBatchSize > 50) {
    return '每次补充的历史消息条数必须是 5–50 的整数'
  }
  if (!integer(general.messageMaxLength) || general.messageMaxLength < 1 || general.messageMaxLength > 20000) {
    return '单条消息最大长度必须是 1–20000 的整数'
  }
  if (!integer(general.guestNameMaxLength) || general.guestNameMaxLength < 1 || general.guestNameMaxLength > 60) {
    return '游客昵称最大长度必须是 1–60 的整数'
  }
  if (!integer(general.guestRateLimit) || general.guestRateLimit < 0 || general.guestRateLimit > 1000000) {
    return '游客限流必须是 0–1000000 的整数'
  }
  if (!integer(general.userRateLimit) || general.userRateLimit < 0 || general.userRateLimit > 1000000) {
    return '登录用户限流必须是 0–1000000 的整数'
  }
  if (!integer(files.maxFileSizeMb) || files.maxFileSizeMb < 0 || files.maxFileSizeMb > 1048576) {
    return '单文件上限必须是 0–1048576 MB 的整数'
  }
  if (!integer(files.maxTotalSizeMb) || files.maxTotalSizeMb < 0 || files.maxTotalSizeMb > 1048576) {
    return '总存储上限必须是 0–1048576 MB 的整数'
  }
  if (!integer(files.expireDays) || files.expireDays < 0 || files.expireDays > 36500) {
    return '文件过期天数必须是 0–36500 的整数'
  }
  if (general.guestUploadEnabled && !general.guestEnabled) {
    return '关闭游客聊天时，不能同时允许游客上传文件'
  }
  const messageLimit = value.messageRateLimit
  if (!messageLimit || !['ALL', 'IP'].includes(messageLimit.mode)) {
    return '消息限流方式必须为全部消息或按 IP'
  }
  if (!integer(messageLimit.maxMessages) || messageLimit.maxMessages < 1 || messageLimit.maxMessages > 1000000) {
    return '每分钟消息限额必须是 1–1000000 的整数'
  }
  return ''
}
