<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import IconAdd from '~icons/ri/add-line'
import IconArrowDown from '~icons/ri/arrow-down-line'
import IconArrowLeft from '~icons/ri/arrow-left-line'
import IconAttachment from '~icons/ri/attachment-2'
import IconChat3 from '~icons/ri/chat-3-line'
import IconChatSmile from '~icons/ri/chat-smile-2-line'
import IconCheck from '~icons/ri/checkbox-circle-line'
import IconClose from '~icons/ri/close-line'
import IconEdit from '~icons/ri/edit-line'
import IconGlobal from '~icons/ri/global-line'
import IconLoader from '~icons/ri/loader-4-line'
import IconLock from '~icons/ri/lock-line'
import IconMegaphone from '~icons/ri/megaphone-line'
import IconPriceTag from '~icons/ri/price-tag-3-line'
import IconSearch from '~icons/ri/search-line'
import IconSettings from '~icons/ri/settings-3-line'
import IconShield from '~icons/ri/shield-check-line'
import IconTeam from '~icons/ri/team-line'
import IconTime from '~icons/ri/time-line'
import { ApiError, publicApi } from '../core/api'
import { formatLimit, formatTime } from '../core/format'
import {
  buildMessageList,
  isNearBottom,
  mergeMessages,
  nextCursorOf,
  prependOlder,
} from '../core/messages'
import { isSafeImageUrl } from '../core/sanitize'
import { subscribeEvents, type EventSubscription } from '../core/sse'
import { useToast } from '../core/toast'
import type { AdminChannel, Channel, ChatEvent, Me, Message } from '../core/types'
import ChatComposer from './ChatComposer.vue'
import CommentComposer from './CommentComposer.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import CreateChannelDialog from './CreateChannelDialog.vue'
import GuestNameDialog from './GuestNameDialog.vue'
import MessageItem from './MessageItem.vue'
import ToastHost from './ToastHost.vue'
import UserAvatar from './UserAvatar.vue'

const props = withDefaults(defineProps<{ mode?: 'console' | 'web' }>(), { mode: 'console' })

const toast = useToast()
const me = ref<Me | null>(null)
const channels = ref<Channel[]>([])
const activeName = ref('')
const messages = ref<Message[]>([])
const hasMore = ref(false)
const nextCursor = ref<string | null>(null)
const loadingChannels = ref(true)
const loadingMessages = ref(false)
const loadingOlder = ref(false)
const refreshingLatest = ref(false)
const sending = ref(false)
const uploading = ref(false)
const mobileChat = ref(false)
const showGuestDialog = ref(false)
const showCreateChannel = ref(false)
const editingChannel = ref<AdminChannel | null>(null)
const guestBusy = ref(false)
const previewUrl = ref<string | null>(null)
const allowAnonymousComments = ref(false)
const forceBuiltinComposer = ref(false)
const sseConnected = ref(false)
const channelQuery = ref('')
const pendingNewCount = ref(0)
const deletingMessage = ref<Message | null>(null)
const deleteBusy = ref(false)
const messagesElement = ref<HTMLElement | null>(null)
const messagesContent = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

let subscription: EventSubscription | null = null
let autoOlderTimer: number | null = null
let resizeObserver: ResizeObserver | null = null
let needsReconnectSync = false
let olderRetryAt = 0
let followLatest = true
let layoutAdjusting = false
let pendingText = ''
let pendingFile: File | null = null

const activeChannel = computed(() => channels.value.find((channel) => channel.name === activeName.value))
const isAnonymous = computed(() => me.value?.type === 'ANONYMOUS')
const isGuest = computed(() => me.value?.type === 'GUEST')
const canManage = computed(() => me.value?.canManage === true)
const messageList = computed(() => buildMessageList(messages.value))
const filteredChannels = computed(() => {
  const query = channelQuery.value.trim().toLowerCase()
  if (!query) return channels.value
  return channels.value.filter((channel) => {
    return (
      channel.displayName.toLowerCase().includes(query) ||
      (channel.description || '').toLowerCase().includes(query) ||
      (channel.type === 'PUBLIC' ? '公共频道' : channel.type === 'GROUP' ? '群组' : '话题').includes(query)
    )
  })
})
const effectiveComposerMode = computed(() => {
  if (!activeChannel.value || !me.value) return 'BUILTIN'
  if (activeChannel.value.composerMode === 'INHERIT') return me.value.composerMode
  return activeChannel.value.composerMode
})
const useCommentComposer = computed(() => {
  const channel = activeChannel.value
  const currentMe = me.value
  if (!channel || !currentMe || channel.canPost !== true) return false
  if (effectiveComposerMode.value !== 'HALO_COMMENT') return false
  if (!currentMe.commentWidgetAvailable || forceBuiltinComposer.value) return false
  if (currentMe.type === 'USER') return true
  return channel.type === 'PUBLIC' && allowAnonymousComments.value
})
const canPost = computed(() => activeChannel.value?.canPost === true)
const canUpload = computed(() => {
  if (!canPost.value || !me.value) return false
  if (me.value.type === 'USER') return true
  if (me.value.type === 'GUEST') return me.value.guestUploadEnabled
  return false
})
const canLoadOlder = computed(() => hasMore.value && Boolean(nextCursor.value))

function channelTypeLabel(channel: Channel) {
  if (channel.type === 'PUBLIC') return '公共'
  if (channel.type === 'GROUP') return '群组'
  return '话题'
}

function channelDescription(channel: Channel) {
  if (channel.description?.trim()) return channel.description.trim()
  if (channel.type === 'PUBLIC') return '所有人都可以参与的公共空间'
  if (channel.memberCount > 0) return `${channel.memberCount} 位成员`
  return channel.type === 'GROUP' ? '群组频道' : '话题讨论'
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后再试'
}

async function loadMe() {
  try {
    me.value = await publicApi.me()
  } catch (error) {
    console.warn('Failed to resolve current chat identity', error)
  }
}

async function loadAllowAnonymousComments() {
  try {
    const info = await publicApi.globalInfo()
    allowAnonymousComments.value = info.allowAnonymousComments === true
  } catch {
    allowAnonymousComments.value = false
  }
}

async function loadChannels(preserveActive = false) {
  loadingChannels.value = true
  try {
    const response = await publicApi.channels()
    const items = response.items || []
    channels.value = items
    const queryChannel = new URLSearchParams(window.location.search).get('channel')
    const stored = sessionStorage.getItem('halo-chat-active-channel')
    const preferred = [queryChannel, preserveActive ? activeName.value : null, stored, items[0]?.name].find(
      (name): name is string => Boolean(name) && items.some((item) => item.name === name),
    )
    if (preferred && preferred !== activeName.value) {
      // On mobile the initial landing is the channel list. Only an explicit
      // channel query, a user click or an already active conversation opens
      // the chat pane directly.
      await selectChannel(preferred, preserveActive || Boolean(queryChannel))
    } else if (!items.length) {
      activeName.value = ''
      disconnectEvents()
      messages.value = []
      hasMore.value = false
      nextCursor.value = null
    }
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    loadingChannels.value = false
  }
}

async function selectChannel(name: string, reveal = true) {
  if (name === activeName.value && messages.value.length) {
    if (reveal) mobileChat.value = true
    return
  }
  activeName.value = name
  if (reveal) mobileChat.value = true
  sessionStorage.setItem('halo-chat-active-channel', name)
  forceBuiltinComposer.value = false
  pendingNewCount.value = 0
  olderRetryAt = 0
  followLatest = true
  disconnectEvents()
  subscribe(name)
  await loadLatest(true)
}

function disconnectEvents() {
  subscription?.close()
  subscription = null
  sseConnected.value = false
  needsReconnectSync = false
}

function subscribe(channel: string) {
  subscription?.close()
  subscription = subscribeEvents(publicApi.eventsUrl(channel), onEvent, onSseStatus)
}

function onSseStatus(connected: boolean) {
  sseConnected.value = connected
  if (!connected) {
    needsReconnectSync = true
    return
  }
  if (needsReconnectSync && activeName.value && messages.value.length && !loadingMessages.value) {
    needsReconnectSync = false
    void loadLatest(false)
  }
}

function onEvent(event: ChatEvent) {
  if (event.type === 'message.created' || event.type === 'message.updated') {
    const message = event.payload
    if (message && message.channel === activeName.value) {
      upsertMessage(message, false)
    }
    return
  }
  if (event.type === 'message.deleted') {
    const message = event.payload
    if (message) removeLocalMessage(message.name)
    return
  }
  if (event.type.startsWith('channel.') || event.type === 'announcement.updated') {
    void loadChannels(true)
  }
}

function removeLocalMessage(name: string) {
  messages.value = messages.value.filter((item) => item.name !== name)
  pendingNewCount.value = Math.min(pendingNewCount.value, messages.value.length)
}

function upsertMessage(message: Message, forceScroll: boolean) {
  const element = messagesElement.value
  const existed = messages.value.some((item) => item.name === message.name)
  const shouldFollow = forceScroll || followLatest || !element || isNearBottom(element, 72)
  messages.value = mergeMessages(messages.value, [message])
  if (shouldFollow) {
    followLatest = true
    void scrollToBottom(false)
  } else if (!existed) {
    pendingNewCount.value += 1
  }
}

async function loadLatest(reset: boolean) {
  const channel = activeName.value
  if (!channel) return
  if (!reset && refreshingLatest.value) return
  if (reset) {
    loadingMessages.value = true
    messages.value = []
    hasMore.value = false
    nextCursor.value = null
    pendingNewCount.value = 0
    followLatest = true
  } else {
    refreshingLatest.value = true
  }
  let resetCompleted = false
  try {
    const limit = me.value?.initialMessageWindow || 16
    const page = await publicApi.messages(channel, { limit })
    if (activeName.value !== channel) return
    const items = page.items || []
    if (reset) {
      // Keep realtime messages that arrived while the first page was in flight.
      messages.value = mergeMessages(messages.value, items)
      hasMore.value = page.hasMore
      nextCursor.value = nextCursorOf(page)
      resetCompleted = true
      followLatest = true
      await scrollToBottom(true)
    } else {
      const element = messagesElement.value
      const known = new Set(messages.value.map((item) => item.name))
      const fresh = items.filter((item) => !known.has(item.name))
      const shouldFollow = followLatest || !element || isNearBottom(element, 72)
      messages.value = mergeMessages(messages.value, items)
      if (shouldFollow) {
        followLatest = true
        await scrollToBottom(false)
      } else if (fresh.length) {
        pendingNewCount.value += fresh.length
      }
    }
  } catch (error) {
    if (reset) toast.error(errorMessage(error))
  } finally {
    if (activeName.value === channel) {
      if (reset) loadingMessages.value = false
      else refreshingLatest.value = false
    }
  }
  if (resetCompleted) void ensureViewportFilled()
}

async function loadOlder(reason: 'scroll' | 'auto') {
  const channel = activeName.value
  const cursor = nextCursor.value
  if (
    !channel ||
    !canLoadOlder.value ||
    !cursor ||
    loadingOlder.value ||
    loadingMessages.value ||
    Date.now() < olderRetryAt
  ) {
    return
  }
  if (reason === 'auto' && (document.visibilityState !== 'visible' || !messages.value.length)) return
  loadingOlder.value = true
  const element = messagesElement.value
  const previousHeight = element?.scrollHeight || 0
  const previousTop = element?.scrollTop || 0
  const wasFollowing = followLatest || !element || isNearBottom(element, 48)
  let completed = false
  try {
    const limit = me.value?.historyBatchSize || 20
    const page = await publicApi.messages(channel, { cursor, limit })
    if (activeName.value !== channel) return
    const older = page.items || []
    layoutAdjusting = true
    messages.value = prependOlder(messages.value, older)
    hasMore.value = page.hasMore
    nextCursor.value = nextCursorOf(page)
    olderRetryAt = 0
    await nextTick()
    if (element && messagesElement.value === element) {
      if (wasFollowing) {
        element.scrollTop = element.scrollHeight
      } else {
        element.scrollTop = previousTop + Math.max(0, element.scrollHeight - previousHeight)
      }
    }
    await nextAnimationFrame()
    completed = true
  } catch (error) {
    olderRetryAt = Date.now() + 30000
    if (reason === 'scroll') toast.error(errorMessage(error))
  } finally {
    layoutAdjusting = false
    loadingOlder.value = false
  }
  if (completed) void ensureViewportFilled()
}

function nextAnimationFrame() {
  return new Promise<void>((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve())
    } else {
      window.setTimeout(resolve, 0)
    }
  })
}

async function scrollToBottom(force = true) {
  if (force) followLatest = true
  await nextTick()
  const element = messagesElement.value
  if (element && (force || followLatest)) {
    element.scrollTop = element.scrollHeight
  }
  await nextAnimationFrame()
  if (element && messagesElement.value === element && (force || followLatest)) {
    element.scrollTop = element.scrollHeight
    pendingNewCount.value = 0
  }
}

/** Large viewports may fit the whole initial window without a scrollbar.
 * Keep pulling older batches until the viewport has content to scroll or all
 * history has been synchronized. */
async function ensureViewportFilled() {
  if (document.visibilityState !== 'visible') return
  await nextTick()
  const element = messagesElement.value
  if (
    !element ||
    !activeName.value ||
    loadingMessages.value ||
    loadingOlder.value ||
    !canLoadOlder.value ||
    element.clientHeight <= 0
  ) {
    return
  }
  if (element.scrollHeight <= element.clientHeight + 8) {
    await loadOlder('auto')
  }
}

function onMessagesScroll() {
  const element = messagesElement.value
  if (!element) return
  if (isNearBottom(element, 48)) {
    followLatest = true
    pendingNewCount.value = 0
  } else if (element.scrollHeight - element.clientHeight > 48) {
    followLatest = false
  }
  if (element.scrollTop <= 48) void loadOlder('scroll')
}

async function syncTick() {
  if (document.visibilityState !== 'visible' || !activeName.value) return
  // Latest-page polling is a fallback for missed SSE frames and also covers
  // viewports where every synchronized row fits without scrolling.
  if (!loadingMessages.value) await loadLatest(false)
  if (document.visibilityState === 'visible') await loadOlder('auto')
  await ensureViewportFilled()
}

function scheduleAutoOlder() {
  if (autoOlderTimer != null) window.clearInterval(autoOlderTimer)
  autoOlderTimer = window.setInterval(() => {
    void syncTick()
  }, 15000)
}

async function sendText(content: string) {
  if (!activeName.value) return
  if (!me.value || me.value.type === 'ANONYMOUS') {
    pendingText = content
    pendingFile = null
    showGuestDialog.value = true
    return
  }
  sending.value = true
  try {
    const message = await publicApi.send(activeName.value, content)
    upsertMessage(message, true)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      pendingText = content
      pendingFile = null
      showGuestDialog.value = true
    } else {
      toast.error(errorMessage(error))
    }
  } finally {
    sending.value = false
  }
}

async function uploadFile(file: File) {
  if (!activeName.value) return
  const limit = me.value?.maxFileSize || 0
  if (limit > 0 && file.size > limit) {
    toast.error(`文件超过单文件上限 ${formatLimit(limit)}`)
    return
  }
  if (!me.value || me.value.type === 'ANONYMOUS') {
    pendingFile = file
    pendingText = ''
    showGuestDialog.value = true
    return
  }
  uploading.value = true
  try {
    const message = await publicApi.upload(activeName.value, file)
    upsertMessage(message, true)
    toast.success('文件已发送')
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    uploading.value = false
  }
}

async function submitGuestName(nickname: string) {
  guestBusy.value = true
  try {
    await publicApi.createGuestSession(nickname)
    await loadMe()
    await loadChannels(true)
    showGuestDialog.value = false
    toast.success(`欢迎，${nickname}`)
    if (pendingText) {
      const content = pendingText
      pendingText = ''
      await sendText(content)
    } else if (pendingFile) {
      const file = pendingFile
      pendingFile = null
      await uploadFile(file)
    }
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    guestBusy.value = false
  }
}

function openGuestDialog() {
  showGuestDialog.value = true
}

function openChannelDialog() {
  editingChannel.value = null
  showCreateChannel.value = true
}

async function handleChannelSaved(channel: AdminChannel) {
  showCreateChannel.value = false
  editingChannel.value = null
  await loadChannels(true)
  if (channel?.name && channel.name !== activeName.value) {
    await selectChannel(channel.name)
  }
}

function openAdmin() {
  window.location.assign('/console/chat/admin')
}

function openPublicPage() {
  window.location.assign('/plugins/halo-chat/')
}

function openConsole() {
  window.location.assign('/console/')
}

function askDeleteMessage(message: Message) {
  deletingMessage.value = message
}

async function confirmDeleteMessage() {
  const message = deletingMessage.value
  if (!message || deleteBusy.value) return
  deleteBusy.value = true
  try {
    await publicApi.deleteMessage(message.name)
    removeLocalMessage(message.name)
    deletingMessage.value = null
    toast.success('消息已删除')
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    deleteBusy.value = false
  }
}

function pickFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (file) void uploadFile(file)
  target.value = ''
}

onMounted(async () => {
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (layoutAdjusting || !followLatest) return
      const element = messagesElement.value
      if (element) {
        element.scrollTop = element.scrollHeight
        pendingNewCount.value = 0
      }
    })
  }
  await Promise.all([loadMe(), loadAllowAnonymousComments()])
  await loadChannels()
  scheduleAutoOlder()
})

onBeforeUnmount(() => {
  disconnectEvents()
  if (autoOlderTimer != null) window.clearInterval(autoOlderTimer)
  resizeObserver?.disconnect()
  resizeObserver = null
})

watch(messagesContent, (current, previous) => {
  if (previous) resizeObserver?.unobserve(previous)
  if (current) resizeObserver?.observe(current)
})
</script>

<template>
  <div class="hc-root" :class="{ 'hc-mode-web': props.mode === 'web', 'is-mobile-chat': mobileChat }">
    <div class="hc-backdrop" aria-hidden="true">
      <span class="hc-backdrop__orb hc-backdrop__orb--one" />
      <span class="hc-backdrop__orb hc-backdrop__orb--two" />
    </div>

    <aside class="hc-rail" aria-label="聊天导航">
      <header class="hc-rail__head">
        <div class="hc-brand">
          <span class="hc-brand__mark"><IconChatSmile /></span>
          <span class="hc-brand__text">
            <strong>聊天频道</strong>
            <small>Quiet conversations</small>
          </span>
        </div>
        <div class="hc-rail__links">
          <button v-if="props.mode === 'console' && canManage" type="button" @click="openAdmin">
            <IconSettings />管理
          </button>
          <button v-if="props.mode === 'console'" type="button" @click="openPublicPage">
            <IconGlobal />公开页
          </button>
          <button v-else type="button" @click="openConsole">
            <IconShield />登录
          </button>
        </div>
      </header>

      <div class="hc-profile">
        <UserAvatar :name="me?.name" :display-name="me?.displayName" :src="me?.avatar" :size="42" />
        <div class="hc-profile__body">
          <strong>{{ me ? me.displayName : '正在识别身份…' }}</strong>
          <span v-if="me?.type === 'USER'">已登录 Halo</span>
          <span v-else-if="me?.type === 'GUEST'">游客会话</span>
          <span v-else>未登录 · 可用昵称参与</span>
        </div>
        <button
          v-if="me && me.type !== 'USER'"
          class="hc-icon-btn hc-icon-btn--soft"
          type="button"
          :aria-label="me.type === 'GUEST' ? '修改昵称' : '设置昵称'"
          :title="me.type === 'GUEST' ? '修改昵称' : '设置昵称'"
          @click="openGuestDialog"
        >
          <IconEdit />
        </button>
      </div>

      <div class="hc-rail__tools">
        <label class="hc-search">
          <IconSearch />
          <input v-model="channelQuery" type="search" placeholder="搜索频道" aria-label="搜索频道" />
          <button v-if="channelQuery" type="button" aria-label="清空搜索" @click="channelQuery = ''">
            <IconClose />
          </button>
        </label>
        <button
          v-if="canManage"
          class="hc-new-channel"
          type="button"
          title="新建群组或话题"
          aria-label="新建群组或话题"
          @click="openChannelDialog"
        >
          <IconAdd />
        </button>
      </div>

      <div class="hc-channel-scroll">
        <div class="hc-section-label">
          <span>频道</span>
          <span>{{ filteredChannels.length }}</span>
        </div>
        <div v-if="loadingChannels" class="hc-rail-state">
          <IconLoader class="hc-spin" />
          <span>正在加载频道…</span>
        </div>
        <nav v-else-if="filteredChannels.length" class="hc-channel-list" aria-label="频道列表">
          <button
            v-for="channel in filteredChannels"
            :key="channel.name"
            class="hc-channel-card"
            :class="{ 'is-active': channel.name === activeName }"
            type="button"
            @click="selectChannel(channel.name)"
          >
            <span class="hc-channel-card__avatar" :class="`is-${channel.type.toLowerCase()}`">
              <img
                v-if="channel.avatar && isSafeImageUrl(channel.avatar)"
                :src="channel.avatar"
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
              />
              <IconGlobal v-else-if="channel.type === 'PUBLIC'" />
              <IconTeam v-else-if="channel.type === 'GROUP'" />
              <IconPriceTag v-else />
            </span>
            <span class="hc-channel-card__body">
              <span class="hc-channel-card__top">
                <span class="hc-channel-card__name">{{ channel.displayName }}</span>
                <span v-if="channel.type === 'PUBLIC'" class="hc-mini-badge">公共</span>
              </span>
              <span class="hc-channel-card__desc">{{ channelDescription(channel) }}</span>
            </span>
            <time v-if="channel.lastMessageAt" class="hc-channel-card__time">
              {{ formatTime(channel.lastMessageAt) }}
            </time>
          </button>
        </nav>
        <div v-else class="hc-rail-state hc-rail-state--empty">
          <IconSearch />
          <span>{{ channelQuery ? '没有匹配的频道' : '暂无可访问的频道' }}</span>
          <button v-if="channelQuery" class="hc-text-btn" type="button" @click="channelQuery = ''">清空搜索</button>
        </div>
      </div>

      <footer class="hc-rail__footer">
        <div class="hc-sync-state" :class="{ 'is-online': sseConnected }">
          <span class="hc-sync-state__dot" />
          <span>{{ sseConnected ? '实时同步已连接' : '正在连接实时同步' }}</span>
        </div>
        <p v-if="props.mode === 'web'">游客昵称与消息仅用于本站聊天</p>
        <p v-else>新消息实时到达，历史消息按需静默补充</p>
      </footer>
    </aside>

    <main class="hc-panel">
      <template v-if="activeChannel">
        <header class="hc-chat-header">
          <button class="hc-back-btn" type="button" aria-label="返回频道列表" @click="mobileChat = false">
            <IconArrowLeft />
          </button>
          <span class="hc-chat-header__avatar" :class="`is-${activeChannel.type.toLowerCase()}`">
            <img
              v-if="activeChannel.avatar && isSafeImageUrl(activeChannel.avatar)"
              :src="activeChannel.avatar"
              alt=""
              referrerpolicy="no-referrer"
            />
            <IconGlobal v-else-if="activeChannel.type === 'PUBLIC'" />
            <IconTeam v-else-if="activeChannel.type === 'GROUP'" />
            <IconPriceTag v-else />
          </span>
          <div class="hc-chat-header__body">
            <div class="hc-chat-header__title">
              <h1>{{ activeChannel.displayName }}</h1>
              <span class="hc-mini-badge hc-mini-badge--soft">{{ channelTypeLabel(activeChannel) }}</span>
            </div>
            <p class="hc-chat-header__meta">
              <span>{{ activeChannel.description || '这个频道暂时没有简介' }}</span>
              <span v-if="activeChannel.memberCount">· {{ activeChannel.memberCount }} 位成员</span>
            </p>
          </div>
          <div class="hc-chat-header__actions">
            <span class="hc-live-pill" :class="{ 'is-online': sseConnected }">
              <span class="hc-live-pill__dot" />{{ sseConnected ? '实时' : '重连中' }}
            </span>
            <button
              v-if="props.mode === 'console' && canManage"
              class="hc-btn hc-btn--soft hc-manage-btn"
              type="button"
              @click="openAdmin"
            >
              <IconSettings />管理
            </button>
          </div>
        </header>

        <div v-if="activeChannel.announcement?.content" class="hc-announcement">
          <span class="hc-announcement__icon"><IconMegaphone /></span>
          <div>
            <strong>频道公告</strong>
            <p>{{ activeChannel.announcement.content }}</p>
          </div>
        </div>

        <div class="hc-conversation">
          <div ref="messagesElement" class="hc-messages" @scroll.passive="onMessagesScroll">
            <div ref="messagesContent" class="hc-messages__content">
            <div class="hc-history">
              <button
                v-if="canLoadOlder"
                class="hc-history__button"
                type="button"
                :disabled="loadingOlder"
                @click="loadOlder('scroll')"
              >
                <IconLoader v-if="loadingOlder" class="hc-spin" />
                <IconTime v-else />
                {{ loadingOlder ? '正在同步更早的消息…' : '向上滚动，或停留片刻自动补充更早消息' }}
              </button>
              <span v-else-if="messages.length && !loadingMessages" class="hc-history__end">
                <IconCheck />已同步全部消息
              </span>
            </div>

            <div v-if="loadingMessages && !messages.length" class="hc-state">
              <IconLoader class="hc-spin hc-state__icon" />
              <p>正在同步最新消息…</p>
            </div>
            <template v-else>
              <template v-for="item in messageList" :key="item.key">
                <div v-if="item.kind === 'date'" class="hc-date-sep"><span>{{ item.label }}</span></div>
                <MessageItem
                  v-else
                  :message="item.message"
                  :me="me"
                  @delete="askDeleteMessage"
                  @preview="previewUrl = $event"
                />
              </template>
              <div v-if="!messages.length" class="hc-state hc-state--empty">
                <span class="hc-state__icon"><IconChatSmile /></span>
                <h2>这里很安静</h2>
                <p>发送第一条消息，开启这段对话。</p>
              </div>
            </template>
            </div>
          </div>

          <button
            v-if="pendingNewCount > 0"
            class="hc-new-messages"
            type="button"
            @click="scrollToBottom()"
          >
            <IconArrowDown />
            {{ pendingNewCount }} 条新消息
          </button>
        </div>

        <template v-if="useCommentComposer">
          <CommentComposer
            :channel="activeChannel.name"
            @submitted="loadLatest(false)"
            @fallback="forceBuiltinComposer = true"
          />
          <div class="hc-file-strip">
            <button
              class="hc-icon-btn hc-icon-btn--soft"
              type="button"
              title="发送文件"
              aria-label="发送文件"
              :disabled="!canUpload || uploading"
              @click="fileInput?.click()"
            >
              <IconAttachment />
            </button>
            <input ref="fileInput" type="file" hidden @change="pickFile" />
            <span>评论组件输入区 · 文件单独发送，上限 {{ formatLimit(me?.maxFileSize) }}</span>
            <span v-if="uploading" class="hc-file-strip__busy">上传中…</span>
          </div>
        </template>
        <ChatComposer
          v-else-if="canPost"
          :disabled="sending"
          :uploading="uploading"
          :can-upload="canUpload"
          :max-length="me?.messageMaxLength || 2000"
          @send="sendText"
          @upload="uploadFile"
        />
        <div v-else class="hc-locked">
          <span class="hc-locked__icon"><IconLock /></span>
          <div>
            <strong>{{ isAnonymous ? '输入昵称即可参与聊天' : '当前身份不能在频道发言' }}</strong>
            <p v-if="isAnonymous">游客只能参与公共频道或允许游客发言的频道。</p>
            <p v-else>你仍可以阅读已同步的消息。</p>
          </div>
          <button v-if="isAnonymous" class="hc-btn is-primary" type="button" @click="openGuestDialog">
            设置昵称
          </button>
        </div>
      </template>

      <div v-else class="hc-state hc-state--empty hc-panel__empty">
        <span class="hc-state__icon"><IconChat3 /></span>
        <h2>{{ loadingChannels ? '正在寻找频道…' : '还没有可以访问的频道' }}</h2>
        <p>{{ loadingChannels ? '请稍候，正在同步你的频道列表。' : '请联系管理员开放频道权限。' }}</p>
      </div>
    </main>

    <GuestNameDialog
      :open="showGuestDialog"
      :initial="isGuest ? me?.displayName || '' : ''"
      :max-length="me?.guestNameMaxLength || 20"
      :busy="guestBusy"
      :title="isGuest ? '修改游客昵称' : '输入昵称参与聊天'"
      @close="showGuestDialog = false"
      @submit="submitGuestName"
    />

    <CreateChannelDialog
      :open="showCreateChannel"
      :channel="editingChannel"
      @close="showCreateChannel = false"
      @saved="handleChannelSaved"
    />

    <ConfirmDialog
      :open="Boolean(deletingMessage)"
      title="删除这条消息？"
      message="删除后将无法恢复，消息中的附件也会一并移除。"
      confirm-label="删除消息"
      :busy="deleteBusy"
      @close="deletingMessage = null"
      @confirm="confirmDeleteMessage"
    />

    <Teleport to="body">
      <Transition name="hc-dialog">
        <div v-if="previewUrl" class="hc-image-preview" role="dialog" aria-modal="true" @click="previewUrl = null">
          <button type="button" class="hc-image-preview__close" aria-label="关闭预览">
            <IconClose />
          </button>
          <img :src="previewUrl" alt="附件预览" />
        </div>
      </Transition>
    </Teleport>
    <ToastHost />
  </div>
</template>
