import { describe, expect, it } from 'vitest'
import { cloneSettings, storageUsagePercent, validateSettings } from '../core/admin'
import type { AdminSettings } from '../core/types'

function settings(): AdminSettings {
  return {
    general: {
      guestEnabled: true,
      guestUploadEnabled: false,
      guestNameMaxLength: 20,
      messageMaxLength: 2000,
      guestRateLimit: 20,
      userRateLimit: 120,
      initialMessageWindow: 16,
      historyBatchSize: 20,
    },
    files: { maxFileSizeMb: 100, maxTotalSizeMb: 1024, expireDays: 0 },
    composer: { mode: 'BUILTIN' },
    messageRateLimit: { enabled: false, mode: 'ALL', maxMessages: 60 },
  }
}

describe('admin settings validation', () => {
  it('accepts the documented defaults', () => {
    expect(validateSettings(settings())).toBe('')
  })

  it('enforces the adjustable sync window and batch bounds', () => {
    const low = settings()
    low.general.initialMessageWindow = 4
    expect(validateSettings(low)).toContain('5–50')
    const high = settings()
    high.general.historyBatchSize = 51
    expect(validateSettings(high)).toContain('5–50')
    const fractional = settings()
    fractional.general.initialMessageWindow = 16.5
    expect(validateSettings(fractional)).toContain('整数')
  })

  it('rejects impossible guest and storage combinations', () => {
    const contradictory = settings()
    contradictory.general.guestEnabled = false
    contradictory.general.guestUploadEnabled = true
    expect(validateSettings(contradictory)).toContain('不能同时允许游客上传')
    const negative = settings()
    negative.files.maxTotalSizeMb = -1
    expect(validateSettings(negative)).toContain('总存储上限')
  })

  it('clones drafts and clamps storage utilization for display', () => {
    const original = settings()
    const draft = cloneSettings(original)
    draft.general.initialMessageWindow = 42
    expect(original.general.initialMessageWindow).toBe(16)
    expect(storageUsagePercent(50, 100)).toBe(50)
    expect(storageUsagePercent(200, 100)).toBe(100)
    expect(storageUsagePercent(50, 0)).toBe(0)
  })

  it('validates message rate-limit mode and count while allowing it to be disabled', () => {
    const off = settings()
    off.messageRateLimit.enabled = false
    off.messageRateLimit.maxMessages = 1
    expect(validateSettings(off)).toBe('')
    const ip = settings()
    ip.messageRateLimit = { enabled: true, mode: 'IP', maxMessages: 30 }
    expect(validateSettings(ip)).toBe('')
    const zero = settings()
    zero.messageRateLimit.maxMessages = 0
    expect(validateSettings(zero)).toContain('1–1000000')
    const fractional = settings()
    fractional.messageRateLimit.maxMessages = 4.5
    expect(validateSettings(fractional)).toContain('整数')
  })
})
