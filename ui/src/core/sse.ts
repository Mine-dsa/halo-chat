import type { ChatEvent } from './types'

export interface EventSubscription {
  close: () => void
}

/**
 * Subscribes to the channel SSE stream with bounded exponential backoff.
 * EventSource handles reconnects itself, but owning the timer lets us reset on
 * real open events and stop cleanly when switching channels.
 */
export function subscribeEvents(
  url: string,
  onEvent: (event: ChatEvent) => void,
  onStatus?: (connected: boolean) => void,
): EventSubscription {
  let closed = false
  let source: EventSource | null = null
  let retryTimer: number | null = null
  let retryDelay = 2500

  const scheduleReconnect = () => {
    if (closed || retryTimer != null) return
    retryTimer = window.setTimeout(() => {
      retryTimer = null
      connect()
    }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 30000)
  }

  const connect = () => {
    if (closed) return
    source = new EventSource(url, { withCredentials: true })
    source.onopen = () => {
      retryDelay = 2500
      onStatus?.(true)
    }
    source.onmessage = (message) => {
      try {
        const data = JSON.parse(message.data) as ChatEvent
        if (data && data.type) onEvent(data)
      } catch {
        // Ignore malformed frames and heartbeat comments.
      }
    }
    source.onerror = () => {
      onStatus?.(false)
      if (source) {
        source.close()
        source = null
      }
      scheduleReconnect()
    }
  }

  connect()

  return {
    close() {
      closed = true
      if (retryTimer != null) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      source?.close()
      source = null
    },
  }
}
