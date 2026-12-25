<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import IconArrowLeft from '~icons/ri/arrow-left-s-line'
import IconArrowRight from '~icons/ri/arrow-right-s-line'
import IconBarChart from '~icons/ri/bar-chart-box-line'
import IconChat from '~icons/ri/chat-smile-2-line'
import IconCheck from '~icons/ri/checkbox-circle-line'
import IconRefresh from '~icons/ri/refresh-line'
import IconClose from '~icons/ri/close-line'
import IconDatabase from '~icons/ri/database-2-line'
import IconDelete from '~icons/ri/delete-bin-line'
import IconEdit from '~icons/ri/edit-line'
import IconFile from '~icons/ri/file-list-3-line'
import IconFolder from '~icons/ri/folder-open-line'
import IconInfo from '~icons/ri/information-line'
import IconLoader from '~icons/ri/loader-4-line'
import IconMegaphone from '~icons/ri/megaphone-line'
import IconMessage from '~icons/ri/message-3-line'
import IconRestart from '~icons/ri/restart-line'
import IconSave from '~icons/ri/save-3-line'
import IconSearch from '~icons/ri/search-line'
import IconSettings from '~icons/ri/settings-3-line'
import IconShield from '~icons/ri/shield-check-line'
import IconSparkles from '~icons/ri/sparkling-line'
import IconTeam from '~icons/ri/team-line'
import IconTime from '~icons/ri/time-line'
import IconGlobal from '~icons/ri/global-line'
import IconPriceTag from '~icons/ri/price-tag-3-line'
import IconAdd from '~icons/ri/add-line'
import IconSend from '~icons/ri/send-plane-fill'
import { adminApi } from '../core/api'
import { cloneSettings, storageUsagePercent, validateSettings } from '../core/admin'
import { formatDateTime, formatLimit, formatSize, formatTime } from '../core/format'
import { useToast } from '../core/toast'
import type {
  AdminChannel,
  AdminSettings,
  AdminFile,
  AdminFilePage,
  AdminMessagePage,
  Message,
  Overview,
  SettingsInfo,
  UserSummary,
} from '../core/types'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import CreateChannelDialog from '../components/CreateChannelDialog.vue'
import ModalDialog from '../components/ModalDialog.vue'
import ToastHost from '../components/ToastHost.vue'
import UserAvatar from '../components/UserAvatar.vue'

type Tab = 'overview' | 'channels' | 'messages' | 'files' | 'settings'
type ConfirmKind = 'channel' | 'messages' | 'message' | 'file'

const tabs: Array<{ id: Tab; label: string; hint: string; icon: typeof IconBarChart }> = [
  { id: 'overview', label: '概览', hint: '运行状态与快捷操作', icon: IconBarChart },
  { id: 'channels', label: '频道', hint: '创建、权限与公告', icon: IconFolder },
  { id: 'messages', label: '聊天记录', hint: '检索、编辑、清理', icon: IconMessage },
  { id: 'files', label: '文件', hint: '容量、筛选、删除', icon: IconFile },
  { id: 'settings', label: '设置', hint: '同步、安全与配额', icon: IconSettings },
]

const toast = useToast()
const activeTab = ref<Tab>('overview')
const loadingCore = ref(true)
const headerBusy = ref(false)
const overview = ref<Overview | null>(null)
const channels = ref<AdminChannel[]>([])
const settingsInfo = ref<SettingsInfo | null>(null)
const channelQuery = ref('')
const channelType = ref('')

const channelDialogOpen = ref(false)
const editingChannel = ref<AdminChannel | null>(null)
const announcementDialog = ref({ open: false, channel: '', channelName: '', content: '', busy: false })

const messageChannel = ref('')
const messagePage = ref<AdminMessagePage | null>(null)
const messagePageNo = ref(1)
const messagePageSize = ref(20)
const messageKeyword = ref('')
const messageSource = ref('')
const messageLoading = ref(false)
let messageSearchTimer: number | null = null

const sendDialog = ref({
  open: false,
  channel: '',
  keyword: '',
  username: '',
  displayName: '',
  content: '',
  searching: false,
  sending: false,
  results: [] as UserSummary[],
})
const editDialog = ref({ open: false, name: '', content: '', busy: false })

const filePage = ref<AdminFilePage | null>(null)
const fileChannel = ref('')
const fileKeyword = ref('')
const filePageNo = ref(1)
const filePageSize = ref(20)
const fileLoading = ref(false)
let fileSearchTimer: number | null = null

const confirmation = ref<{
  kind: ConfirmKind
  id: string
  title: string
  message: string
  detail: string
  label: string
} | null>(null)
const confirmBusy = ref(false)

const settingsDraft = ref<AdminSettings | null>(null)
const settingsSavedJson = ref('')
const savingSettings = ref(false)

const currentSettings = computed(() => settingsInfo.value?.settings || overview.value?.settings || null)
const stats = computed(() => overview.value?.storage || null)
const filteredChannels = computed(() => {
  const query = channelQuery.value.trim().toLowerCase()
  return channels.value.filter((channel) => {
    if (channelType.value && channel.type !== channelType.value) return false
    if (!query) return true
    return (
      channel.displayName.toLowerCase().includes(query) ||
      channel.name.toLowerCase().includes(query) ||
      (channel.description || '').toLowerCase().includes(query)
    )
  })
})
const messageTotalPages = computed(() => {
  const page = messagePage.value
  if (!page || page.size <= 0) return 1
  return Math.max(1, Math.ceil(page.total / page.size))
})
const fileTotalPages = computed(() => {
  const page = filePage.value
  if (!page || page.size <= 0) return 1
  return Math.max(1, Math.ceil(page.total / page.size))
})
const storagePercent = computed(() => {
  const value = stats.value
  return value ? storageUsagePercent(value.usedBytes, value.maxTotalSize) : 0
})
const settingsDirty = computed(() => {
  if (!settingsDraft.value || !settingsSavedJson.value) return false
  return JSON.stringify(settingsDraft.value) !== settingsSavedJson.value
})
const settingsError = computed(() => validateSettings(settingsDraft.value))
const selectableMessageChannels = computed(() => channels.value)
const currentMessageChannel = computed(() =>
  channels.value.find((channel) => channel.name === messageChannel.value),
)

function hydrateSettings(settings: AdminSettings) {
  settingsDraft.value = cloneSettings(settings)
  settingsSavedJson.value = JSON.stringify(settingsDraft.value)
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后再试'
}

function policyLabel(policy: string) {
  if (policy === 'EVERYONE') return '所有人'
  if (policy === 'AUTHENTICATED') return '登录用户'
  if (policy === 'MEMBERS') return '指定成员'
  return policy
}

function composerLabel(mode: string) {
  if (mode === 'HALO_COMMENT') return '评论组件'
  if (mode === 'BUILTIN') return '自带输入框'
  return '跟随全局'
}

function channelTypeLabel(type: string) {
  if (type === 'PUBLIC') return '公共频道'
  if (type === 'TOPIC') return '话题'
  return '群组'
}

function sourceLabel(message: Message) {
  if (message.source === 'COMMENT') return '评论'
  if (message.source === 'ADMIN') return '代发'
  return '聊天'
}

function messagePreview(message: Message) {
  const raw =
    message.contentType === 'HTML'
      ? message.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
      : message.content
  return raw.length > 180 ? `${raw.slice(0, 180)}…` : raw
}

function messageSender(message: Message) {
  return message.senderDisplayName || message.senderName || '匿名用户'
}

function tabFromLocation(): Tab {
  const value = new URLSearchParams(window.location.search).get('tab')
  return tabs.some((tab) => tab.id === value) ? (value as Tab) : 'overview'
}

async function loadOverview() {
  try {
    overview.value = await adminApi.overview()
  } catch (error) {
    toast.error(errorText(error))
  }
}

async function loadChannels() {
  try {
    const response = await adminApi.channels()
    channels.value = response.items || []
    if (!messageChannel.value || !channels.value.some((channel) => channel.name === messageChannel.value)) {
      const fromQuery = new URLSearchParams(window.location.search).get('channel')
      messageChannel.value =
        channels.value.find((channel) => channel.name === fromQuery)?.name ||
        channels.value.find((channel) => channel.type === 'PUBLIC')?.name ||
        channels.value[0]?.name ||
        ''
    }
  } catch (error) {
    toast.error(errorText(error))
  }
}

async function loadSettings(silent = false) {
  try {
    const response = await adminApi.settings()
    settingsInfo.value = response
    if (!settingsDraft.value || !settingsDirty.value) {
      hydrateSettings(response.settings)
    }
  } catch (error) {
    if (!silent) toast.error(errorText(error))
  }
}

async function loadMessages(page = messagePageNo.value) {
  if (!messageChannel.value) {
    messagePage.value = null
    return
  }
  messageLoading.value = true
  try {
    const target = Math.max(1, page)
    const response = await adminApi.channelMessages(messageChannel.value, {
      page: target,
      size: messagePageSize.value,
      keyword: messageKeyword.value,
      source: messageSource.value,
    })
    messagePage.value = response
    messagePageNo.value = response.page
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    messageLoading.value = false
  }
}

async function loadFiles(page = filePageNo.value) {
  fileLoading.value = true
  try {
    const target = Math.max(1, page)
    const response = await adminApi.files({
      channel: fileChannel.value || undefined,
      page: target,
      size: filePageSize.value,
      keyword: fileKeyword.value,
    })
    filePage.value = response
    filePageNo.value = response.page
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    fileLoading.value = false
  }
}

async function loadCore() {
  loadingCore.value = true
  await Promise.all([loadOverview(), loadChannels()])
  loadingCore.value = false
}

function updateLocation(tab: Tab) {
  const url = new URL(window.location.href)
  url.searchParams.set('tab', tab)
  if (messageChannel.value) url.searchParams.set('channel', messageChannel.value)
  window.history.replaceState(window.history.state, '', url)
}

async function selectTab(tab: Tab) {
  activeTab.value = tab
  updateLocation(tab)
  if (tab === 'messages') await loadMessages(messagePageNo.value)
  else if (tab === 'files') await loadFiles(filePageNo.value)
  else if (tab === 'settings') await loadSettings()
}

async function refreshCurrent() {
  if (headerBusy.value) return
  headerBusy.value = true
  try {
    const jobs: Array<Promise<unknown>> = [loadOverview(), loadChannels()]
    if (activeTab.value === 'messages') jobs.push(loadMessages(messagePageNo.value))
    if (activeTab.value === 'files') jobs.push(loadFiles(filePageNo.value))
    if (activeTab.value === 'settings') jobs.push(loadSettings())
    await Promise.all(jobs)
    toast.info('已刷新当前数据')
  } finally {
    headerBusy.value = false
  }
}

function openCreateChannel() {
  editingChannel.value = null
  channelDialogOpen.value = true
}

function openEditChannel(channel: AdminChannel) {
  editingChannel.value = channel
  channelDialogOpen.value = true
}

async function handleChannelSaved() {
  channelDialogOpen.value = false
  editingChannel.value = null
  await Promise.all([loadChannels(), loadOverview()])
  if (activeTab.value === 'messages') await loadMessages(1)
  if (activeTab.value === 'files') await loadFiles(1)
}

async function openMessagesFor(channel: AdminChannel) {
  messageChannel.value = channel.name
  messagePageNo.value = 1
  messageKeyword.value = ''
  messageSource.value = ''
  updateLocation('messages')
  activeTab.value = 'messages'
  await loadMessages(1)
}

function openSendDialog() {
  if (!messageChannel.value) {
    toast.error('请先选择频道')
    return
  }
  sendDialog.value = {
    open: true,
    channel: messageChannel.value,
    keyword: '',
    username: '',
    displayName: '',
    content: '',
    searching: false,
    sending: false,
    results: [],
  }
  void searchSendUsers()
}

async function searchSendUsers() {
  if (sendDialog.value.searching) return
  sendDialog.value.searching = true
  try {
    const response = await adminApi.users(sendDialog.value.keyword)
    sendDialog.value.results = response.items || []
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    sendDialog.value.searching = false
  }
}

function chooseSendUser(user: UserSummary) {
  sendDialog.value.username = user.name
  sendDialog.value.displayName = user.displayName || user.name
}

async function submitSendAsUser() {
  if (!sendDialog.value.username) {
    toast.error('请选择要模拟的用户')
    return
  }
  if (!sendDialog.value.content.trim()) {
    toast.error('请输入消息内容')
    return
  }
  if (sendDialog.value.sending) return
  sendDialog.value.sending = true
  try {
    await adminApi.sendAsUser(sendDialog.value.channel, sendDialog.value.username, sendDialog.value.content)
    sendDialog.value.open = false
    toast.success('消息已发送')
    messagePageNo.value = 1
    await Promise.all([loadMessages(1), loadOverview(), loadChannels()])
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    sendDialog.value.sending = false
  }
}

function openEditMessage(message: Message) {
  editDialog.value = { open: true, name: message.name, content: message.content, busy: false }
}

async function submitEditMessage() {
  if (!editDialog.value.content.trim()) {
    toast.error('消息内容不能为空')
    return
  }
  if (editDialog.value.busy) return
  editDialog.value.busy = true
  try {
    await adminApi.editMessage(editDialog.value.name, editDialog.value.content)
    editDialog.value.open = false
    toast.success('消息已修改')
    await loadMessages(messagePageNo.value)
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    editDialog.value.busy = false
  }
}

function openAnnouncement(channel: AdminChannel) {
  announcementDialog.value = {
    open: true,
    channel: channel.name,
    channelName: channel.displayName,
    content: channel.announcement?.content || '',
    busy: false,
  }
}

async function submitAnnouncement() {
  if (announcementDialog.value.busy) return
  announcementDialog.value.busy = true
  try {
    if (!announcementDialog.value.content.trim()) {
      await adminApi.deleteAnnouncement(announcementDialog.value.channel)
      toast.success('公告已清除')
    } else {
      await adminApi.updateAnnouncement(announcementDialog.value.channel, announcementDialog.value.content)
      toast.success('公告已更新')
    }
    announcementDialog.value.open = false
    await loadChannels()
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    announcementDialog.value.busy = false
  }
}

function askDeleteChannel(channel: AdminChannel) {
  confirmation.value = {
    kind: 'channel',
    id: channel.name,
    title: '解散这个频道？',
    message: `确认解散「${channel.displayName}」？`,
    detail: '该频道的全部消息与文件都会被永久删除，且无法恢复。',
    label: '解散频道',
  }
}

function askClearMessages() {
  if (!messageChannel.value) return
  confirmation.value = {
    kind: 'messages',
    id: messageChannel.value,
    title: '清空聊天记录？',
    message: `确认清空「${currentMessageChannel.value?.displayName || messageChannel.value}」的全部聊天记录？`,
    detail: '消息中的附件会一并删除，此操作不可恢复。频道本身与公告会保留。',
    label: '清空记录',
  }
}

function askDeleteMessage(message: Message) {
  confirmation.value = {
    kind: 'message',
    id: message.name,
    title: '删除这条消息？',
    message: `确认删除 ${messageSender(message)} 的这条消息？`,
    detail: '消息中的附件也会被移除，此操作不可恢复。',
    label: '删除消息',
  }
}

function askDeleteFile(file: AdminFile) {
  confirmation.value = {
    kind: 'file',
    id: file.name,
    title: '删除这个文件？',
    message: `确认删除「${file.filename}」？`,
    detail: '物理文件与消息中的附件都会被移除，此操作不可恢复。',
    label: '删除文件',
  }
}

async function confirmAction() {
  const item = confirmation.value
  if (!item || confirmBusy.value) return
  confirmBusy.value = true
  try {
    if (item.kind === 'channel') {
      await adminApi.deleteChannel(item.id)
      toast.success('频道已解散')
      confirmation.value = null
      await Promise.all([loadChannels(), loadOverview()])
    } else if (item.kind === 'messages') {
      await adminApi.clearMessages(item.id)
      toast.success('聊天记录已清空')
      confirmation.value = null
      await Promise.all([loadMessages(1), loadOverview(), loadChannels()])
    } else if (item.kind === 'message') {
      await adminApi.deleteMessage(item.id)
      toast.success('消息已删除')
      confirmation.value = null
      await Promise.all([loadMessages(messagePageNo.value), loadOverview()])
    } else if (item.kind === 'file') {
      await adminApi.deleteFile(item.id)
      toast.success('文件已删除')
      confirmation.value = null
      await Promise.all([loadFiles(filePageNo.value), loadOverview()])
    }
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    confirmBusy.value = false
  }
}

async function runCleanup() {
  try {
    const result = await adminApi.maintenanceCleanup()
    toast.success(
      `清理完成：过期文件 ${result.expiredFiles} 个，临时文件 ${result.tempFiles} 个，游客会话 ${result.inactiveGuests} 个`,
    )
    const jobs: Array<Promise<unknown>> = [loadOverview(), loadChannels()]
    if (filePage.value) jobs.push(loadFiles(filePageNo.value))
    if (messagePage.value) jobs.push(loadMessages(messagePageNo.value))
    await Promise.all(jobs)
  } catch (error) {
    toast.error(errorText(error))
  }
}

function discardSettings() {
  if (currentSettings.value) hydrateSettings(currentSettings.value)
}

async function saveSettings() {
  const draft = settingsDraft.value
  if (!draft) return
  const error = validateSettings(draft)
  if (error) {
    toast.error(error)
    return
  }
  if (savingSettings.value) return
  savingSettings.value = true
  try {
    const normalized = await adminApi.updateSettings(cloneSettings(draft))
    if (settingsInfo.value) settingsInfo.value = { ...settingsInfo.value, settings: normalized }
    if (overview.value) overview.value = { ...overview.value, settings: normalized }
    hydrateSettings(normalized)
    toast.success('设置已保存并生效')
  } catch (error) {
    toast.error(errorText(error))
  } finally {
    savingSettings.value = false
  }
}

function openPluginSettings() {
  window.location.assign('/console/plugins/halo-chat')
}

function openChat() {
  window.location.assign('/console/chat')
}

function goMessagePage(page: number) {
  if (messageLoading.value) return
  void loadMessages(Math.max(1, Math.min(page, messageTotalPages.value)))
}

function goFilePage(page: number) {
  if (fileLoading.value) return
  void loadFiles(Math.max(1, Math.min(page, fileTotalPages.value)))
}

watch(messageKeyword, () => {
  if (messageSearchTimer != null) window.clearTimeout(messageSearchTimer)
  messageSearchTimer = window.setTimeout(() => {
    if (activeTab.value === 'messages') void loadMessages(1)
  }, 350)
})

watch(messageSource, () => {
  if (activeTab.value === 'messages') void loadMessages(1)
})

watch(fileKeyword, () => {
  if (fileSearchTimer != null) window.clearTimeout(fileSearchTimer)
  fileSearchTimer = window.setTimeout(() => {
    if (activeTab.value === 'files') void loadFiles(1)
  }, 350)
})

watch(
  () => messageChannel.value,
  () => {
    if (activeTab.value === 'messages') updateLocation('messages')
  },
)

watch(
  () => settingsDraft.value?.general.guestEnabled,
  (enabled) => {
    if (enabled === false && settingsDraft.value?.general.guestUploadEnabled) {
      settingsDraft.value.general.guestUploadEnabled = false
    }
  },
)

onMounted(async () => {
  activeTab.value = tabFromLocation()
  await loadCore()
  if (activeTab.value === 'messages') await loadMessages(1)
  else if (activeTab.value === 'files') await loadFiles(1)
  else if (activeTab.value === 'settings') await loadSettings()
  updateLocation(activeTab.value)
})

onBeforeUnmount(() => {
  if (messageSearchTimer != null) window.clearTimeout(messageSearchTimer)
  if (fileSearchTimer != null) window.clearTimeout(fileSearchTimer)
})
</script>

<template>
  <div class="hc-root admin-root">
    <div class="hc-backdrop" aria-hidden="true">
      <span class="hc-backdrop__orb hc-backdrop__orb--one" />
      <span class="hc-backdrop__orb hc-backdrop__orb--two" />
    </div>

    <div class="admin-frame">
      <header class="admin-topbar">
        <div class="admin-brand">
          <span class="admin-brand__mark"><IconShield /></span>
          <div>
            <h1>聊天管理</h1>
            <p>频道、记录、文件与同步策略的控制台</p>
          </div>
        </div>
        <div class="admin-topbar__actions">
          <button class="hc-btn" type="button" :disabled="headerBusy" @click="refreshCurrent">
            <IconRefresh :class="{ 'hc-spin': headerBusy }" />刷新
          </button>
          <button class="hc-btn" type="button" @click="openChat"><IconChat />返回聊天</button>
          <button class="hc-btn hc-btn--soft" type="button" @click="openPluginSettings">
            <IconSettings />完整设置
          </button>
        </div>
      </header>

      <nav class="admin-tabs" aria-label="聊天管理分区">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          :class="{ 'is-active': activeTab === tab.id }"
          :aria-current="activeTab === tab.id ? 'page' : undefined"
          @click="selectTab(tab.id)"
        >
          <span class="admin-tabs__icon"><component :is="tab.icon" /></span>
          <span class="admin-tabs__text">
            <strong>{{ tab.label }}</strong>
            <small>{{ tab.hint }}</small>
          </span>
        </button>
      </nav>

      <main class="admin-content">
        <div v-if="loadingCore" class="admin-loading">
          <IconLoader class="hc-spin" />
          <span>正在同步管理数据…</span>
        </div>

        <!-- Overview -->
        <section v-else-if="activeTab === 'overview'" class="admin-section">
          <div class="admin-stat-grid">
            <article class="admin-stat-card">
              <span class="admin-stat-card__icon"><IconFolder /></span>
              <div class="admin-stat-card__label">频道总数</div>
              <div class="admin-stat-card__value">{{ overview?.channelCount ?? 0 }}</div>
              <div class="admin-stat-card__hint">群组 {{ overview?.groupCount ?? 0 }} · 话题 {{ overview?.topicCount ?? 0 }}</div>
            </article>
            <article class="admin-stat-card is-blue">
              <span class="admin-stat-card__icon"><IconMessage /></span>
              <div class="admin-stat-card__label">消息总数</div>
              <div class="admin-stat-card__value">{{ overview?.messageCount ?? 0 }}</div>
              <div class="admin-stat-card__hint">包含评论组件同步与管理员代发</div>
            </article>
            <article class="admin-stat-card is-violet">
              <span class="admin-stat-card__icon"><IconFile /></span>
              <div class="admin-stat-card__label">文件数量</div>
              <div class="admin-stat-card__value">{{ overview?.fileCount ?? 0 }}</div>
              <div class="admin-stat-card__hint">单文件上限 {{ formatLimit(stats?.maxFileSize) }}</div>
            </article>
            <article class="admin-stat-card is-teal">
              <span class="admin-stat-card__icon"><IconDatabase /></span>
              <div class="admin-stat-card__label">已用存储</div>
              <div class="admin-stat-card__value">{{ formatSize(stats?.usedBytes) }}</div>
              <div class="admin-stat-card__hint">总容量 {{ formatLimit(stats?.maxTotalSize) }}</div>
            </article>
          </div>

          <div class="admin-overview-grid">
            <article class="admin-panel admin-panel--storage">
              <header class="admin-panel__head">
                <div>
                  <h2>存储与同步</h2>
                  <p>容量使用情况和消息渐进同步策略</p>
                </div>
                <span class="hc-chip hc-chip--accent"><IconSparkles />轻量同步</span>
              </header>
              <div class="admin-storage">
                <div class="admin-storage__row">
                  <span>已用 {{ formatSize(stats?.usedBytes) }}</span>
                  <span v-if="stats?.maxTotalSize">共 {{ formatLimit(stats.maxTotalSize) }} · {{ storagePercent }}%</span>
                  <span v-else>总容量不设限制</span>
                </div>
                <div class="admin-progress" :class="{ 'is-unlimited': !stats?.maxTotalSize }">
                  <span :style="{ width: stats?.maxTotalSize ? `${storagePercent}%` : '18%' }" />
                </div>
              </div>
              <dl class="admin-kv-grid">
                <div>
                  <dt>首次同步窗口</dt>
                  <dd>{{ currentSettings?.general.initialMessageWindow ?? 16 }} 条</dd>
                </div>
                <div>
                  <dt>每批历史消息</dt>
                  <dd>{{ currentSettings?.general.historyBatchSize ?? 20 }} 条</dd>
                </div>
                <div>
                  <dt>自动补充间隔</dt>
                  <dd>15 秒 / 批（仅可见页面）</dd>
                </div>
                <div>
                  <dt>文件保留</dt>
                  <dd>{{ stats?.expireDays ? `${stats.expireDays} 天` : '永不过期' }}</dd>
                </div>
              </dl>
              <div class="admin-inline-actions">
                <button class="hc-btn hc-btn--soft" type="button" @click="selectTab('settings')">
                  <IconSettings />调整同步设置
                </button>
                <button class="hc-btn" type="button" @click="runCleanup">
                  <IconRestart />立即清理过期数据
                </button>
              </div>
            </article>

            <article class="admin-panel">
              <header class="admin-panel__head">
                <div>
                  <h2>运行状态</h2>
                  <p>当前输入组件、游客策略与官方扩展检测</p>
                </div>
              </header>
              <ul class="admin-status-list">
                <li>
                  <span class="admin-status-list__icon"><IconMessage /></span>
                  <div><strong>消息输入方式</strong><span>{{ currentSettings?.composer.mode === 'HALO_COMMENT' ? 'Halo 评论组件' : '插件自带输入框' }}</span></div>
                  <span class="hc-chip hc-chip--accent">{{ currentSettings?.composer.mode === 'HALO_COMMENT' ? '评论组件' : '内置输入' }}</span>
                </li>
                <li>
                  <span class="admin-status-list__icon"><IconChat /></span>
                  <div><strong>官方评论组件</strong><span>评论输入模式依赖该插件</span></div>
                  <span v-if="overview?.commentWidgetAvailable" class="hc-chip hc-chip--success"><IconCheck />已安装</span>
                  <span v-else class="hc-chip hc-chip--warn">未安装 · 自动回退</span>
                </li>
                <li>
                  <span class="admin-status-list__icon"><IconTeam /></span>
                  <div><strong>游客聊天</strong><span>游客上传{{ currentSettings?.general.guestUploadEnabled ? '已允许' : '已禁止' }}</span></div>
                  <span class="hc-chip" :class="currentSettings?.general.guestEnabled ? 'hc-chip--success' : 'hc-chip--warn'">
                    {{ currentSettings?.general.guestEnabled ? '允许' : '关闭' }}
                  </span>
                </li>
                <li>
                  <span class="admin-status-list__icon"><IconShield /></span>
                  <div><strong>身份发送频率</strong><span>游客 / 登录用户各自每分钟，0 表示不限</span></div>
                  <span class="hc-chip">{{ currentSettings?.general.guestRateLimit || '不限' }} / {{ currentSettings?.general.userRateLimit || '不限' }}</span>
                </li>
                <li>
                  <span class="admin-status-list__icon"><IconShield /></span>
                  <div><strong>全站消息限流</strong><span>独立于身份频率，可按全部消息或 IP 共享额度</span></div>
                  <span class="hc-chip" :class="currentSettings?.messageRateLimit.enabled ? 'hc-chip--success' : ''">
                    {{ currentSettings?.messageRateLimit.enabled ? `${currentSettings.messageRateLimit.mode === 'IP' ? '按 IP' : '全部消息'} · ${currentSettings.messageRateLimit.maxMessages}/分钟` : '关闭' }}
                  </span>
                </li>
              </ul>
            </article>
          </div>

          <article class="admin-panel">
            <header class="admin-panel__head">
              <div>
                <h2>快捷操作</h2>
                <p>常用管理动作一步直达，不必在页面间来回切换</p>
              </div>
            </header>
            <div class="admin-quick-grid">
              <button class="admin-quick" type="button" @click="openCreateChannel">
                <span class="admin-quick__icon"><IconAdd /></span>
                <span><strong>新建群组 / 话题</strong><small>设置访问范围、发言权限与成员</small></span>
                <IconArrowRight />
              </button>
              <button class="admin-quick" type="button" @click="selectTab('messages')">
                <span class="admin-quick__icon"><IconMessage /></span>
                <span><strong>检索聊天记录</strong><small>按频道、来源与关键词快速定位</small></span>
                <IconArrowRight />
              </button>
              <button class="admin-quick" type="button" @click="selectTab('files')">
                <span class="admin-quick__icon"><IconFile /></span>
                <span><strong>管理聊天文件</strong><small>筛选频道、上传者与文件名</small></span>
                <IconArrowRight />
              </button>
              <button class="admin-quick" type="button" @click="selectTab('settings')">
                <span class="admin-quick__icon"><IconSettings /></span>
                <span><strong>调整同步与安全策略</strong><small>窗口条数、游客权限、限流与配额</small></span>
                <IconArrowRight />
              </button>
            </div>
          </article>
        </section>

        <!-- Channels -->
        <section v-else-if="activeTab === 'channels'" class="admin-section">
          <div class="admin-toolbar admin-toolbar--card">
            <div class="admin-toolbar__search">
              <IconSearch />
              <input v-model="channelQuery" placeholder="搜索频道名称、标识或简介" aria-label="搜索频道" />
              <button v-if="channelQuery" type="button" aria-label="清空搜索" @click="channelQuery = ''"><IconClose /></button>
            </div>
            <select v-model="channelType" class="admin-select" aria-label="频道类型">
              <option value="">全部类型</option>
              <option value="PUBLIC">公共频道</option>
              <option value="GROUP">群组</option>
              <option value="TOPIC">话题</option>
            </select>
            <span class="admin-toolbar__hint">共 {{ filteredChannels.length }} / {{ channels.length }} 个频道</span>
            <button class="hc-btn is-primary admin-toolbar__grow" type="button" @click="openCreateChannel">
              <IconAdd />新建群组 / 话题
            </button>
          </div>

          <div v-if="filteredChannels.length" class="admin-channel-grid">
            <article v-for="channel in filteredChannels" :key="channel.name" class="admin-channel-card">
              <header class="admin-channel-card__head">
                <span class="hc-channel-card__avatar" :class="`is-${channel.type.toLowerCase()}`">
                  <img v-if="channel.avatar" :src="channel.avatar" alt="" referrerpolicy="no-referrer" />
                  <IconGlobal v-else-if="channel.type === 'PUBLIC'" />
                  <IconTeam v-else-if="channel.type === 'GROUP'" />
                  <IconPriceTag v-else />
                </span>
                <div class="admin-channel-card__title">
                  <div>
                    <h3>{{ channel.displayName }}</h3>
                    <span v-if="channel.protectedChannel" class="hc-mini-badge">公共 · 固定置顶</span>
                    <span v-else class="hc-mini-badge hc-mini-badge--soft">{{ channelTypeLabel(channel.type) }}</span>
                  </div>
                  <code>{{ channel.name }}</code>
                </div>
                <span class="admin-channel-card__count"><strong>{{ channel.messageCount }}</strong><small>条消息</small></span>
              </header>
              <p class="admin-channel-card__desc">{{ channel.description || '这个频道还没有简介。' }}</p>
              <div v-if="channel.announcement?.content" class="admin-channel-card__announcement">
                <IconMegaphone />
                <span>{{ channel.announcement.content }}</span>
              </div>
              <dl class="admin-channel-meta">
                <div><dt>可见</dt><dd>{{ policyLabel(channel.visibility) }}</dd></div>
                <div><dt>发言</dt><dd>{{ policyLabel(channel.postPolicy) }}</dd></div>
                <div><dt>输入</dt><dd>{{ composerLabel(channel.composerMode) }}</dd></div>
                <div><dt>消息</dt><dd>{{ formatTime(channel.lastMessageAt) || '暂无' }}</dd></div>
              </dl>
              <footer class="admin-channel-card__actions">
                <button class="hc-btn hc-btn--soft" type="button" @click="openMessagesFor(channel)"><IconMessage />记录</button>
                <button class="hc-btn" type="button" @click="openEditChannel(channel)"><IconEdit />编辑</button>
                <button class="hc-btn" type="button" @click="openAnnouncement(channel)"><IconMegaphone />公告</button>
                <button
                  v-if="!channel.protectedChannel"
                  class="hc-btn admin-btn-danger-ghost"
                  type="button"
                  @click="askDeleteChannel(channel)"
                ><IconDelete />解散</button>
              </footer>
            </article>
          </div>
          <div v-else class="admin-empty-state">
            <span><IconSearch /></span>
            <h3>没有匹配的频道</h3>
            <p>调整关键词或类型筛选，或者创建一个新的群组 / 话题。</p>
            <button class="hc-btn hc-btn--soft" type="button" @click="channelQuery = ''; channelType = ''">清除筛选</button>
          </div>
        </section>

        <!-- Messages -->
        <section v-else-if="activeTab === 'messages'" class="admin-section">
          <div class="admin-toolbar admin-toolbar--card">
            <label class="admin-select-wrap">
              <span>频道</span>
              <select v-model="messageChannel" class="admin-select" @change="loadMessages(1)">
                <option value="" disabled>选择频道</option>
                <option v-for="channel in selectableMessageChannels" :key="channel.name" :value="channel.name">
                  {{ channel.displayName }} · {{ channel.messageCount }}
                </option>
              </select>
            </label>
            <div class="admin-toolbar__search">
              <IconSearch />
              <input v-model="messageKeyword" placeholder="搜索内容、发送者或来源名称" aria-label="搜索消息" />
              <button v-if="messageKeyword" type="button" aria-label="清空搜索" @click="messageKeyword = ''"><IconClose /></button>
            </div>
            <select v-model="messageSource" class="admin-select" aria-label="消息来源">
              <option value="">全部来源</option>
              <option value="BUILTIN">聊天</option>
              <option value="COMMENT">评论同步</option>
              <option value="ADMIN">管理员代发</option>
            </select>
            <select v-model.number="messagePageSize" class="admin-select admin-select--short" aria-label="每页条数" @change="loadMessages(1)">
              <option :value="20">20 条 / 页</option>
              <option :value="50">50 条 / 页</option>
              <option :value="100">100 条 / 页</option>
            </select>
            <button class="hc-btn is-primary" type="button" :disabled="!messageChannel" @click="openSendDialog">
              <IconSend />以用户身份发送
            </button>
            <button class="hc-btn admin-btn-danger-ghost" type="button" :disabled="!messageChannel || !messagePage?.total" @click="askClearMessages">
              <IconDelete />清空记录
            </button>
          </div>

          <div class="admin-list-head">
            <div>
              <strong>{{ currentMessageChannel?.displayName || '未选择频道' }}</strong>
              <span>共 {{ messagePage?.total ?? 0 }} 条{{ messageKeyword || messageSource ? '匹配记录' : '消息' }}</span>
            </div>
            <div class="admin-list-head__meta">
              <IconLoader v-if="messageLoading" class="hc-spin" />
              <span v-if="messageLoading">正在检索…</span>
              <span v-else-if="messageKeyword">关键词：{{ messageKeyword }}</span>
              <span v-else>按时间倒序 · 第 {{ messagePageNo }} / {{ messageTotalPages }} 页</span>
            </div>
          </div>

          <div class="admin-record-list" :class="{ 'is-loading': messageLoading }">
            <article v-for="message in messagePage?.items || []" :key="message.name" class="admin-record-card">
              <UserAvatar :name="message.senderName" :display-name="message.senderDisplayName" :src="message.senderAvatar" :size="38" />
              <div class="admin-record-card__body">
                <header>
                  <strong>{{ messageSender(message) }}</strong>
                  <span class="admin-record-card__handle">@{{ message.senderName || message.senderType.toLowerCase() }}</span>
                  <span class="hc-chip" :class="message.onBehalf ? 'hc-chip--accent' : ''">{{ message.onBehalf ? '代发' : sourceLabel(message) }}</span>
                  <span v-if="message.editedAt" class="hc-chip">已编辑</span>
                  <time :datetime="message.createdAt"><IconTime />{{ formatDateTime(message.createdAt) }}</time>
                </header>
                <p class="admin-record-card__content">{{ messagePreview(message) || '（仅附件）' }}</p>
                <footer>
                  <span v-if="message.attachments?.length" class="hc-chip"><IconFile />附件 {{ message.attachments.length }}</span>
                  <span v-if="message.contentType === 'HTML'" class="hc-chip">富文本 · 已安全过滤展示</span>
                  <code>{{ message.name }}</code>
                </footer>
              </div>
              <div class="admin-record-card__actions">
                <button class="admin-icon-action" type="button" title="修改消息" aria-label="修改消息" @click="openEditMessage(message)">
                  <IconEdit />
                </button>
                <button class="admin-icon-action is-danger" type="button" title="删除消息" aria-label="删除消息" @click="askDeleteMessage(message)">
                  <IconDelete />
                </button>
              </div>
            </article>
            <div v-if="!messageLoading && !(messagePage?.items?.length)" class="admin-empty-state admin-empty-state--compact">
              <span><IconMessage /></span>
              <h3>没有找到消息</h3>
              <p>换个关键词或来源筛选，或者先到聊天页发起一段对话。</p>
            </div>
          </div>

          <footer class="admin-pagination">
            <span>第 {{ messagePageNo }} / {{ messageTotalPages }} 页 · 共 {{ messagePage?.total ?? 0 }} 条</span>
            <div>
              <button class="hc-btn" type="button" :disabled="messageLoading || messagePageNo <= 1" @click="goMessagePage(messagePageNo - 1)">
                <IconArrowLeft />上一页
              </button>
              <button class="hc-btn" type="button" :disabled="messageLoading || messagePageNo >= messageTotalPages" @click="goMessagePage(messagePageNo + 1)">
                下一页<IconArrowRight />
              </button>
            </div>
          </footer>
        </section>

        <!-- Files -->
        <section v-else-if="activeTab === 'files'" class="admin-section">
          <div class="admin-toolbar admin-toolbar--card">
            <label class="admin-select-wrap">
              <span>频道</span>
              <select v-model="fileChannel" class="admin-select" @change="loadFiles(1)">
                <option value="">全部频道</option>
                <option v-for="channel in channels" :key="channel.name" :value="channel.name">{{ channel.displayName }}</option>
              </select>
            </label>
            <div class="admin-toolbar__search">
              <IconSearch />
              <input v-model="fileKeyword" placeholder="搜索文件名或上传者" aria-label="搜索文件" />
              <button v-if="fileKeyword" type="button" aria-label="清空搜索" @click="fileKeyword = ''"><IconClose /></button>
            </div>
            <select v-model.number="filePageSize" class="admin-select admin-select--short" aria-label="每页文件数" @change="loadFiles(1)">
              <option :value="20">20 个 / 页</option>
              <option :value="50">50 个 / 页</option>
              <option :value="100">100 个 / 页</option>
            </select>
            <span class="admin-toolbar__hint">共 {{ filePage?.total ?? 0 }} 个文件</span>
            <button class="hc-btn hc-btn--soft" type="button" @click="loadFiles(filePageNo)"><IconRefresh :class="{ 'hc-spin': fileLoading }" />刷新</button>
          </div>

          <div class="admin-record-list" :class="{ 'is-loading': fileLoading }">
            <article v-for="file in filePage?.items || []" :key="file.name" class="admin-file-card">
              <span class="admin-file-card__icon">
                <img v-if="file.mediaType?.startsWith('image/')" :src="`/apis/api.chat.halo.run/v1alpha1/files/${file.name}`" alt="" loading="lazy" />
                <IconFile v-else />
              </span>
              <div class="admin-file-card__main">
                <a :href="`/apis/api.chat.halo.run/v1alpha1/files/${file.name}`" target="_blank" rel="noopener noreferrer">
                  {{ file.filename }}
                </a>
                <div class="admin-file-card__meta">
                  <span><IconFolder />{{ channels.find((channel) => channel.name === file.channel)?.displayName || file.channel }}</span>
                  <span><IconTeam />{{ file.uploaderDisplayName || file.uploaderName || file.uploaderType }}</span>
                  <span>{{ formatSize(file.size) }}</span>
                </div>
              </div>
              <div class="admin-file-card__dates">
                <span>上传 {{ formatDateTime(file.createdAt) }}</span>
                <span :class="{ 'is-expired': file.expiresAt && new Date(file.expiresAt).getTime() < Date.now() }">
                  {{ file.expiresAt ? `到期 ${formatDateTime(file.expiresAt)}` : '永不过期' }}
                </span>
              </div>
              <div class="admin-record-card__actions">
                <a class="admin-icon-action" :href="`/apis/api.chat.halo.run/v1alpha1/files/${file.name}`" target="_blank" rel="noopener noreferrer" title="下载文件" aria-label="下载文件">
                  <IconArrowRight />
                </a>
                <button class="admin-icon-action is-danger" type="button" title="删除文件" aria-label="删除文件" @click="askDeleteFile(file)">
                  <IconDelete />
                </button>
              </div>
            </article>
            <div v-if="!fileLoading && !(filePage?.items?.length)" class="admin-empty-state admin-empty-state--compact">
              <span><IconFile /></span>
              <h3>没有找到文件</h3>
              <p>调整频道或关键词筛选；上传的聊天文件会出现在这里。</p>
            </div>
          </div>

          <footer class="admin-pagination">
            <span>第 {{ filePageNo }} / {{ fileTotalPages }} 页 · 共 {{ filePage?.total ?? 0 }} 个文件</span>
            <div>
              <button class="hc-btn" type="button" :disabled="fileLoading || filePageNo <= 1" @click="goFilePage(filePageNo - 1)">
                <IconArrowLeft />上一页
              </button>
              <button class="hc-btn" type="button" :disabled="fileLoading || filePageNo >= fileTotalPages" @click="goFilePage(filePageNo + 1)">
                下一页<IconArrowRight />
              </button>
            </div>
          </footer>
        </section>

        <!-- Settings -->
        <section v-else class="admin-section admin-settings">
          <div class="admin-settings__heading">
            <div>
              <h2>运行策略</h2>
              <p>这里的修改直接写入插件配置并立即生效。所有数值都会在服务端再次校验。</p>
            </div>
            <button class="hc-btn" type="button" @click="openPluginSettings"><IconSettings />打开 Halo 插件设置页</button>
          </div>

          <div v-if="!settingsDraft" class="admin-loading">
            <IconLoader class="hc-spin" /><span>正在读取设置…</span>
          </div>
          <template v-else>
            <div class="admin-savebar" :class="{ 'is-dirty': settingsDirty }">
              <span class="admin-savebar__state">
                <IconInfo v-if="settingsDirty" />
                <IconCheck v-else />
                <span>{{ settingsDirty ? '有尚未保存的修改' : '当前设置已保存并生效' }}</span>
              </span>
              <span v-if="settingsError" class="admin-savebar__error">{{ settingsError }}</span>
              <div>
                <button class="hc-btn" type="button" :disabled="!settingsDirty || savingSettings" @click="discardSettings">放弃更改</button>
                <button class="hc-btn is-primary" type="button" :disabled="!settingsDirty || savingSettings || Boolean(settingsError)" @click="saveSettings">
                  <IconLoader v-if="savingSettings" class="hc-spin" /><IconSave v-else />{{ savingSettings ? '保存中…' : '保存并应用' }}
                </button>
              </div>
            </div>

            <div class="admin-settings-grid">
              <article class="admin-panel admin-setting-card admin-setting-card--wide">
                <header class="admin-setting-card__head">
                  <span class="admin-setting-card__icon"><IconSparkles /></span>
                  <div>
                    <h3>消息同步与体验</h3>
                    <p>控制首次加载、历史补充和单条消息长度，直接决定打开聊天页时的网络开销。</p>
                  </div>
                </header>
                <div class="admin-setting-fields">
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label">
                      <label for="admin-initial-window">首次同步最新消息条数</label>
                      <span>5 – 50 条，默认 16</span>
                    </div>
                    <div class="admin-range-row">
                      <input id="admin-initial-window" v-model.number="settingsDraft.general.initialMessageWindow" type="range" min="5" max="50" step="1" />
                      <div class="admin-number-unit"><input v-model.number="settingsDraft.general.initialMessageWindow" type="number" min="5" max="50" step="1" aria-label="首次同步最新消息条数" /><span>条</span></div>
                    </div>
                    <p>打开频道时只请求最新这些消息，越少越省流量。当前：{{ settingsDraft.general.initialMessageWindow }} 条。</p>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label">
                      <label for="admin-history-batch">每次补充的历史消息条数</label>
                      <span>5 – 50 条，默认 20</span>
                    </div>
                    <div class="admin-range-row">
                      <input id="admin-history-batch" v-model.number="settingsDraft.general.historyBatchSize" type="range" min="5" max="50" step="1" />
                      <div class="admin-number-unit"><input v-model.number="settingsDraft.general.historyBatchSize" type="number" min="5" max="50" step="1" aria-label="每次补充的历史消息条数" /><span>条</span></div>
                    </div>
                    <p>滚动到顶部或停留 15 秒时缓慢补充一批，不一次性拉取全部历史。</p>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label">
                      <label for="admin-message-max">单条消息最大长度</label>
                      <span>1 – 20000 字符</span>
                    </div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-message-max" v-model.number="settingsDraft.general.messageMaxLength" type="number" min="1" max="20000" step="1" /><span>字符</span></div>
                    <p>按 Unicode 字符计数，输入框与发送接口使用同一上限。</p>
                  </div>
                </div>
              </article>

              <article class="admin-panel admin-setting-card">
                <header class="admin-setting-card__head">
                  <span class="admin-setting-card__icon"><IconTeam /></span>
                  <div>
                    <h3>游客与发言安全</h3>
                    <p>控制匿名参与、上传能力和频率限制。</p>
                  </div>
                </header>
                <div class="admin-switch-list">
                  <div class="admin-switch-row">
                    <div><strong>允许游客聊天</strong><span>关闭后游客仍可浏览公开频道，但不能发言或改昵称</span></div>
                    <button class="admin-switch" type="button" role="switch" :aria-checked="settingsDraft.general.guestEnabled" :class="{ 'is-on': settingsDraft.general.guestEnabled }" @click="settingsDraft.general.guestEnabled = !settingsDraft.general.guestEnabled"><span /></button>
                  </div>
                  <div class="admin-switch-row">
                    <div><strong>允许游客上传文件</strong><span>关闭游客聊天时自动关闭；开启后仍受文件类型与配额限制</span></div>
                    <button class="admin-switch" type="button" role="switch" :aria-checked="settingsDraft.general.guestUploadEnabled" :disabled="!settingsDraft.general.guestEnabled" :class="{ 'is-on': settingsDraft.general.guestUploadEnabled }" @click="settingsDraft.general.guestUploadEnabled = !settingsDraft.general.guestUploadEnabled"><span /></button>
                  </div>
                </div>
                <div class="admin-setting-fields admin-setting-fields--compact">
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-guest-name-max">游客昵称最大长度</label><span>1 – 60</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-guest-name-max" v-model.number="settingsDraft.general.guestNameMaxLength" type="number" min="1" max="60" step="1" /><span>字符</span></div>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-guest-rate">游客每分钟消息数</label><span>0 = 不限</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-guest-rate" v-model.number="settingsDraft.general.guestRateLimit" type="number" min="0" max="1000000" step="1" /><span>条 / 分钟</span></div>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-user-rate">登录用户每分钟消息数</label><span>0 = 不限</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-user-rate" v-model.number="settingsDraft.general.userRateLimit" type="number" min="0" max="1000000" step="1" /><span>条 / 分钟</span></div>
                  </div>
                </div>
              </article>

              <article class="admin-panel admin-setting-card admin-setting-card--wide" id="admin-message-rate-limit">
                <header class="admin-setting-card__head">
                  <span class="admin-setting-card__icon"><IconShield /></span>
                  <div>
                    <h3>消息限流</h3>
                    <p>独立于游客 / 登录用户频率的全站防洪开关，可随时关闭。文本消息与文件消息都计入额度，超限返回 429。</p>
                  </div>
                </header>
                <div class="admin-switch-list">
                  <div class="admin-switch-row">
                    <div>
                      <strong>启用消息限流</strong>
                      <span>{{ settingsDraft.messageRateLimit.enabled ? '已启用：一分钟滚动窗口内超过额度会被拒绝' : '已关闭：不限制全站或 IP 的消息总量（身份频率仍独立生效）' }}</span>
                    </div>
                    <button
                      id="admin-message-rate-enabled"
                      class="admin-switch"
                      type="button"
                      role="switch"
                      aria-label="启用消息限流"
                      :aria-checked="settingsDraft.messageRateLimit.enabled"
                      :class="{ 'is-on': settingsDraft.messageRateLimit.enabled }"
                      @click="settingsDraft.messageRateLimit.enabled = !settingsDraft.messageRateLimit.enabled"
                    ><span /></button>
                  </div>
                </div>
                <div class="admin-choice-list">
                  <button
                    id="admin-message-rate-mode-all"
                    class="admin-choice"
                    :class="{ 'is-active': settingsDraft.messageRateLimit.mode === 'ALL' }"
                    type="button"
                    role="radio"
                    :aria-checked="settingsDraft.messageRateLimit.mode === 'ALL'"
                    @click="settingsDraft.messageRateLimit.mode = 'ALL'"
                  >
                    <span class="admin-choice__icon"><IconMessage /></span>
                    <span><strong>按全部消息限流</strong><small>全站所有游客与登录用户共享同一份额度，适合控制整体消息洪峰</small></span>
                    <span class="admin-choice__radio" />
                  </button>
                  <button
                    id="admin-message-rate-mode-ip"
                    class="admin-choice"
                    :class="{ 'is-active': settingsDraft.messageRateLimit.mode === 'IP' }"
                    type="button"
                    role="radio"
                    :aria-checked="settingsDraft.messageRateLimit.mode === 'IP'"
                    @click="settingsDraft.messageRateLimit.mode = 'IP'"
                  >
                    <span class="admin-choice__icon"><IconGlobal /></span>
                    <span><strong>按 IP 限流</strong><small>同一真实客户端 IP 下的游客与登录用户共享额度，不同 IP 互不影响</small></span>
                    <span class="admin-choice__radio" />
                  </button>
                </div>
                <div class="admin-setting-fields admin-setting-fields--compact">
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label">
                      <label for="admin-message-rate-max">每分钟最多消息数</label>
                      <span>1 – 1000000，按一分钟滚动窗口计算</span>
                    </div>
                    <div class="admin-number-unit admin-number-unit--wide">
                      <input id="admin-message-rate-max" v-model.number="settingsDraft.messageRateLimit.maxMessages" type="number" min="1" max="1000000" step="1" :disabled="!settingsDraft.messageRateLimit.enabled" />
                      <span>条 / 分钟</span>
                    </div>
                    <p>{{ settingsDraft.messageRateLimit.enabled ? `当前：${settingsDraft.messageRateLimit.mode === 'IP' ? '每个 IP' : '全站所有发送者'}每分钟合计最多 ${settingsDraft.messageRateLimit.maxMessages} 条` : '当前未启用；下方模式和数字会保存，开启后立即生效。' }}</p>
                  </div>
                </div>
              </article>

              <article class="admin-panel admin-setting-card">
                <header class="admin-setting-card__head">
                  <span class="admin-setting-card__icon"><IconChat /></span>
                  <div>
                    <h3>消息输入方式</h3>
                    <p>频道可以单独覆盖此全局策略。</p>
                  </div>
                </header>
                <div class="admin-choice-list">
                  <button class="admin-choice" :class="{ 'is-active': settingsDraft.composer.mode === 'BUILTIN' }" type="button" @click="settingsDraft.composer.mode = 'BUILTIN'">
                    <span class="admin-choice__icon"><IconMessage /></span>
                    <span><strong>插件自带输入框</strong><small>无额外依赖，文本消息实时通过聊天接口发送</small></span>
                    <span class="admin-choice__radio" />
                  </button>
                  <button class="admin-choice" :class="{ 'is-active': settingsDraft.composer.mode === 'HALO_COMMENT' }" type="button" @click="settingsDraft.composer.mode = 'HALO_COMMENT'">
                    <span class="admin-choice__icon"><IconEdit /></span>
                    <span><strong>Halo 官方评论组件</strong><small>嵌入官方编辑器，评论会镜像为聊天消息</small></span>
                    <span class="admin-choice__radio" />
                  </button>
                </div>
                <p v-if="!settingsInfo?.commentWidgetAvailable" class="admin-warning">
                  <IconInfo />未检测到已启用的官方评论组件。选择该项后前端会自动回退到自带输入框。
                </p>
              </article>

              <article class="admin-panel admin-setting-card admin-setting-card--wide">
                <header class="admin-setting-card__head">
                  <span class="admin-setting-card__icon"><IconDatabase /></span>
                  <div>
                    <h3>文件与存储配额</h3>
                    <p>上传时按块实时计数并预留额度，超过限制立即中止，不会先写满磁盘再判断。</p>
                  </div>
                </header>
                <div class="admin-setting-fields admin-setting-fields--three">
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-file-max">单文件大小上限</label><span>0 = 不限</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-file-max" v-model.number="settingsDraft.files.maxFileSizeMb" type="number" min="0" max="1048576" step="1" /><span>MB</span></div>
                    <p>当前：{{ settingsDraft.files.maxFileSizeMb ? `${settingsDraft.files.maxFileSizeMb} MB` : '不限制' }}</p>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-total-max">插件总存储上限</label><span>0 = 不限</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-total-max" v-model.number="settingsDraft.files.maxTotalSizeMb" type="number" min="0" max="1048576" step="1" /><span>MB</span></div>
                    <p>当前已用 {{ formatSize(stats?.usedBytes) }} / {{ settingsDraft.files.maxTotalSizeMb ? `${settingsDraft.files.maxTotalSizeMb} MB` : '不限制' }}</p>
                  </div>
                  <div class="admin-setting-field">
                    <div class="admin-setting-field__label"><label for="admin-expire-days">文件过期天数</label><span>0 = 永不过期</span></div>
                    <div class="admin-number-unit admin-number-unit--wide"><input id="admin-expire-days" v-model.number="settingsDraft.files.expireDays" type="number" min="0" max="36500" step="1" /><span>天</span></div>
                    <p>过期后由定时任务清理文件并标记附件失效。</p>
                  </div>
                </div>
              </article>
            </div>
          </template>
        </section>
      </main>
    </div>

    <CreateChannelDialog
      :open="channelDialogOpen"
      :channel="editingChannel"
      @close="channelDialogOpen = false"
      @saved="handleChannelSaved"
    />

    <ModalDialog
      :open="announcementDialog.open"
      :title="`频道公告 · ${announcementDialog.channelName}`"
      subtitle="留空保存即可清除公告。公告会显示在频道消息区顶部。"
      width="540px"
      @close="announcementDialog.open = false"
    >
      <label class="hc-field">
        <span>公告内容</span>
        <textarea v-model="announcementDialog.content" rows="5" maxlength="1000" placeholder="例如：本周话题安排、活动时间或社区约定" />
        <small class="hc-field__help">{{ announcementDialog.content.length }} / 1000 字符</small>
      </label>
      <template #footer>
        <button class="hc-btn" type="button" :disabled="announcementDialog.busy" @click="announcementDialog.open = false">取消</button>
        <button class="hc-btn is-primary" type="button" :disabled="announcementDialog.busy" @click="submitAnnouncement">
          {{ announcementDialog.busy ? '保存中…' : '保存公告' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog
      :open="sendDialog.open"
      title="以用户身份发送消息"
      subtitle="消息会显示管理员代发标记，目标用户本人不能将其当作自己的普通消息修改。"
      width="580px"
      @close="sendDialog.open = false"
    >
      <div class="hc-field">
        <span>选择用户</span>
        <div class="hc-inline-search">
          <div class="hc-input-with-icon">
            <IconSearch />
            <input v-model="sendDialog.keyword" placeholder="搜索用户名或昵称" @keydown.enter.prevent="searchSendUsers" />
          </div>
          <button class="hc-btn" type="button" :disabled="sendDialog.searching" @click="searchSendUsers">
            {{ sendDialog.searching ? '搜索中…' : '搜索' }}
          </button>
        </div>
        <div v-if="sendDialog.results.length" class="hc-user-results">
          <button
            v-for="user in sendDialog.results"
            :key="user.name"
            type="button"
            class="hc-user-result"
            :class="{ 'is-selected': sendDialog.username === user.name }"
            @click="chooseSendUser(user)"
          >
            <UserAvatar :name="user.name" :display-name="user.displayName" :src="user.avatar" :size="28" />
            <span class="hc-user-result__name">{{ user.displayName || user.name }}</span>
            <span class="hc-user-result__meta">@{{ user.name }}</span>
          </button>
        </div>
        <small v-if="sendDialog.username" class="hc-field__help">当前选择：{{ sendDialog.displayName }}（@{{ sendDialog.username }}）</small>
        <small v-else class="hc-field__help">尚未选择用户，仅在搜索无结果时可调整关键词后重试。</small>
      </div>
      <label class="hc-field admin-modal-field">
        <span>消息内容</span>
        <textarea v-model="sendDialog.content" rows="4" :maxlength="currentSettings?.general.messageMaxLength || 2000" placeholder="输入要发送的消息" />
        <small class="hc-field__help">{{ sendDialog.content.length }} / {{ currentSettings?.general.messageMaxLength || 2000 }}</small>
      </label>
      <template #footer>
        <button class="hc-btn" type="button" :disabled="sendDialog.sending" @click="sendDialog.open = false">取消</button>
        <button class="hc-btn is-primary" type="button" :disabled="sendDialog.sending" @click="submitSendAsUser">
          <IconLoader v-if="sendDialog.sending" class="hc-spin" /><IconSend v-else />{{ sendDialog.sending ? '发送中…' : '发送消息' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog
      :open="editDialog.open"
      title="修改消息内容"
      subtitle="保存后内容会转为纯文本并立即推送到在线客户端。"
      width="560px"
      @close="editDialog.open = false"
    >
      <label class="hc-field">
        <span>消息内容</span>
        <textarea v-model="editDialog.content" rows="5" :maxlength="currentSettings?.general.messageMaxLength || 2000" />
        <small class="hc-field__help">{{ editDialog.content.length }} / {{ currentSettings?.general.messageMaxLength || 2000 }}</small>
      </label>
      <template #footer>
        <button class="hc-btn" type="button" :disabled="editDialog.busy" @click="editDialog.open = false">取消</button>
        <button class="hc-btn is-primary" type="button" :disabled="editDialog.busy" @click="submitEditMessage">
          {{ editDialog.busy ? '保存中…' : '保存修改' }}
        </button>
      </template>
    </ModalDialog>

    <ConfirmDialog
      :open="Boolean(confirmation)"
      :title="confirmation?.title"
      :message="confirmation?.message || ''"
      :detail="confirmation?.detail"
      :confirm-label="confirmation?.label"
      :busy="confirmBusy"
      @close="confirmation = null"
      @confirm="confirmAction"
    />
    <ToastHost />
  </div>
</template>
