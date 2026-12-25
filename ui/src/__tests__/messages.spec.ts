import { describe, expect, it } from 'vitest'
import {
  buildMessageList,
  canDeleteOwnMessage,
  isNearBottom,
  isOwnMessage,
  mergeMessages,
  nextCursorOf,
  prependOlder,
} from '../core/messages'
import type { Me, Message } from '../core/types'

const userMe: Me = {
  type: 'USER',
  name: 'alice',
  displayName: 'Alice',
  avatar: null,
  canManage: false,
  guestEnabled: true,
  guestUploadEnabled: false,
  messageMaxLength: 2000,
  guestNameMaxLength: 20,
  composerMode: 'BUILTIN',
  maxFileSize: 0,
  maxTotalSize: 0,
  expireDays: 0,
  initialMessageWindow: 16,
  historyBatchSize: 20,
  commentWidgetAvailable: false,
}

function message(name: string, createdAt: string, overrides: Partial<Message> = {}): Message {
  return {
    name,
    channel: 'public',
    senderType: 'USER',
    senderName: 'alice',
    senderDisplayName: 'Alice',
    senderAvatar: null,
    contentType: 'TEXT',
    content: name,
    attachments: [],
    source: 'BUILTIN',
    onBehalf: false,
    createdAt,
    ...overrides,
  }
}

describe('message window merging', () => {
  it('deduplicates realtime events, keeps edits and sorts deterministically', () => {
    const t1 = '2026-12-20T10:00:00.000Z'
    const t2 = '2026-12-20T10:05:00.000Z'
    const t3 = '2026-12-20T09:55:00.000Z'
    const existing = [message('b', t2), message('a', t1, { content: 'old' })]
    const merged = mergeMessages(existing, [
      message('a', t1, { content: 'edited', editedAt: t2 }),
      message('b', t2),
      message('c', t3),
    ])
    expect(merged.map((item) => item.name)).toEqual(['c', 'a', 'b'])
    expect(merged.find((item) => item.name === 'a')?.content).toBe('edited')
    expect(merged).toHaveLength(3)
  })

  it('prepends older pages idempotently at the boundary', () => {
    const newer = [message('m3', '2026-12-20T10:03:00.000Z'), message('m4', '2026-12-20T10:04:00.000Z')]
    const older = [message('m1', '2026-12-20T10:01:00.000Z'), message('m2', '2026-12-20T10:02:00.000Z'), message('m3', '2026-12-20T10:03:00.000Z')]
    const merged = prependOlder(newer, older)
    expect(merged.map((item) => item.name)).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(prependOlder(merged, older)).toHaveLength(4)
  })

  it('builds date separators once per local day', () => {
    const day1a = new Date(2024, 0, 2, 10, 0).toISOString()
    const day1b = new Date(2024, 0, 2, 12, 0).toISOString()
    const day2 = new Date(2024, 0, 3, 8, 0).toISOString()
    const list = buildMessageList([
      message('a', day1a),
      message('b', day1b),
      message('c', day2),
    ])
    expect(list.filter((item) => item.kind === 'date')).toHaveLength(2)
    expect(list[0]).toMatchObject({ kind: 'date', label: '2024 年 1 月 2 日' })
    expect(list.map((item) => item.kind)).toEqual(['date', 'message', 'message', 'date', 'message'])
  })

  it('uses a cursor only when more history is advertised', () => {
    expect(nextCursorOf({ items: [], hasMore: true, nextCursor: 'abc' })).toBe('abc')
    expect(nextCursorOf({ items: [], hasMore: false, nextCursor: 'abc' })).toBeNull()
    expect(nextCursorOf({ items: [], hasMore: true, nextCursor: null })).toBeNull()
  })
})

describe('message ownership affordances', () => {
  const t = '2026-12-20T10:00:00.000Z'

  it('allows deleting only own plain user messages', () => {
    expect(canDeleteOwnMessage(message('mine', t), userMe)).toBe(true)
    expect(canDeleteOwnMessage(message('mirrored', t, { source: 'COMMENT' }), userMe)).toBe(false)
    expect(canDeleteOwnMessage(message('as-user', t, { source: 'ADMIN' }), userMe)).toBe(false)
    expect(canDeleteOwnMessage(message('guest', t, { senderType: 'GUEST', senderName: 'chat-guest-1' }), userMe)).toBe(false)
  })

  it('aligns guest own messages without granting delete rights', () => {
    const guestMe: Me = { ...userMe, type: 'GUEST', name: 'chat-guest-1', displayName: '访客' }
    const guestMessage = message('guest', t, { senderType: 'GUEST', senderName: 'chat-guest-1' })
    expect(isOwnMessage(guestMessage, guestMe)).toBe(true)
    expect(canDeleteOwnMessage(guestMessage, guestMe)).toBe(false)
  })

  it('recognizes bottom proximity for auto-scroll decisions', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 700, clientHeight: 300 } as HTMLElement)).toBe(true)
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 300 } as HTMLElement)).toBe(false)
  })
})
