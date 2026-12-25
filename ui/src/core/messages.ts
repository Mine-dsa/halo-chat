import type { Me, Message, MessagePage } from './types'
import { formatDateLabel, localDateKey } from './format'

export type MessageListItem =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'message'; key: string; message: Message }

export function compareMessages(left: Message, right: Message): number {
  const byTime = Date.parse(left.createdAt) - Date.parse(right.createdAt)
  if (byTime !== 0 && Number.isFinite(byTime)) return byTime
  return left.name.localeCompare(right.name)
}

/** Merges realtime updates and refreshed snapshots without duplicating rows. */
export function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const byName = new Map<string, Message>()
  for (const message of existing) byName.set(message.name, message)
  for (const message of incoming) {
    if (message && message.name) byName.set(message.name, message)
  }
  return [...byName.values()].sort(compareMessages)
}

/** Older pages and the newest page share one idempotent merge path. */
export function prependOlder(existing: Message[], older: Message[]): Message[] {
  return mergeMessages(existing, older)
}

export function nextCursorOf(page: MessagePage): string | null {
  return page.hasMore && page.nextCursor ? page.nextCursor : null
}

export function buildMessageList(messages: Message[]): MessageListItem[] {
  const result: MessageListItem[] = []
  let lastDate = ''
  for (const message of messages) {
    const date = localDateKey(message.createdAt)
    if (date !== lastDate) {
      lastDate = date
      result.push({
        kind: 'date',
        key: `date:${date}`,
        label: formatDateLabel(message.createdAt),
      })
    }
    result.push({ kind: 'message', key: message.name, message })
  }
  return result
}

export function isOwnMessage(message: Message, me: Me | null): boolean {
  if (!me || me.type === 'ANONYMOUS' || !me.name) return false
  if (message.senderType === 'SYSTEM') return false
  if (me.type === 'USER' && message.senderType !== 'USER') return false
  if (me.type === 'GUEST' && message.senderType !== 'GUEST') return false
  return me.name === message.senderName
}

export function canDeleteOwnMessage(message: Message, me: Me | null): boolean {
  return (
    isOwnMessage(message, me) &&
    me?.type === 'USER' &&
    message.senderType === 'USER' &&
    message.source === 'BUILTIN'
  )
}

export function isNearBottom(element: HTMLElement, threshold = 96): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold
}
