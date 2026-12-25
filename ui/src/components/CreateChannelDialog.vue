<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import IconClose from '~icons/ri/close-line'
import IconSearch from '~icons/ri/search-line'
import IconTeam from '~icons/ri/team-line'
import { adminApi } from '../core/api'
import type { AdminChannel, UserSummary } from '../core/types'
import { useToast } from '../core/toast'
import ModalDialog from './ModalDialog.vue'
import UserAvatar from './UserAvatar.vue'

const props = withDefaults(defineProps<{ open: boolean; channel?: AdminChannel | null }>(), {
  channel: null,
})

const emit = defineEmits<{
  close: []
  saved: [channel: AdminChannel]
}>()

const toast = useToast()
const saving = ref(false)
const memberKeyword = ref('')
const memberSearching = ref(false)
const memberResults = ref<UserSummary[]>([])
const members = ref<UserSummary[]>([])
const form = ref({
  type: 'GROUP',
  displayName: '',
  description: '',
  visibility: 'AUTHENTICATED',
  postPolicy: 'AUTHENTICATED',
  composerMode: 'INHERIT',
})

const editing = computed(() => Boolean(props.channel))
const isProtected = computed(() => props.channel?.protectedChannel === true)
const needsMembers = computed(
  () => form.value.visibility === 'MEMBERS' || form.value.postPolicy === 'MEMBERS',
)

const policyRank: Record<string, number> = { EVERYONE: 0, AUTHENTICATED: 1, MEMBERS: 2 }

watch(
  () => props.open,
  (open) => {
    if (!open) return
    const channel = props.channel
    form.value = channel
      ? {
          type: channel.type,
          displayName: channel.displayName,
          description: channel.description || '',
          visibility: channel.visibility,
          postPolicy: channel.postPolicy,
          composerMode: channel.composerMode,
        }
      : {
          type: 'GROUP',
          displayName: '',
          description: '',
          visibility: 'AUTHENTICATED',
          postPolicy: 'AUTHENTICATED',
          composerMode: 'INHERIT',
        }
    members.value = (channel?.members || []).map((name) => ({ name }))
    memberKeyword.value = ''
    memberResults.value = []
  },
)

function onVisibilityChange() {
  if ((policyRank[form.value.postPolicy] ?? 1) < (policyRank[form.value.visibility] ?? 1)) {
    form.value.postPolicy = form.value.visibility
  }
}

async function searchMembers() {
  const keyword = memberKeyword.value.trim()
  if (!keyword) return
  memberSearching.value = true
  try {
    const response = await adminApi.users(keyword)
    memberResults.value = (response.items || []).filter(
      (user) => !members.value.some((member) => member.name === user.name),
    )
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '搜索用户失败')
  } finally {
    memberSearching.value = false
  }
}

function addMember(user: UserSummary) {
  members.value.push(user)
  memberResults.value = memberResults.value.filter((item) => item.name !== user.name)
}

function removeMember(name: string) {
  members.value = members.value.filter((member) => member.name !== name)
}

async function submit() {
  if (!form.value.displayName.trim()) {
    toast.error('请输入频道名称')
    return
  }
  if (form.value.visibility === 'MEMBERS' && members.value.length === 0) {
    toast.error('仅指定成员可见时，请至少添加一位成员')
    return
  }
  if (saving.value) return
  saving.value = true
  try {
    const body = {
      type: form.value.type,
      displayName: form.value.displayName.trim(),
      description: form.value.description,
      visibility: form.value.visibility,
      postPolicy: form.value.postPolicy,
      composerMode: form.value.composerMode,
      members: members.value.map((member) => member.name),
    }
    const wasEditing = Boolean(props.channel)
    const channel = props.channel
      ? await adminApi.updateChannel(props.channel.name, body)
      : await adminApi.createChannel(body)
    toast.success(wasEditing ? `「${channel.displayName}」已更新` : `「${channel.displayName}」已创建`)
    emit('saved', channel)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存频道失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ModalDialog
    :open="open"
    :title="editing ? '编辑频道' : '新建群组 / 话题'"
    :subtitle="editing ? '调整名称、权限与输入方式，保存后立即生效。' : '创建一个有明确主题和访问边界的交流空间。'"
    width="640px"
    @close="emit('close')"
  >
    <div class="hc-form-grid">
      <label class="hc-field hc-field--wide">
        <span>频道名称 <em>*</em></span>
        <input v-model="form.displayName" maxlength="60" placeholder="例如：前端交流、周末活动" />
      </label>
      <label class="hc-field">
        <span>类型</span>
        <select v-model="form.type" :disabled="isProtected">
          <option v-if="isProtected" value="PUBLIC">公共频道（固定）</option>
          <template v-else>
            <option value="GROUP">群组</option>
            <option value="TOPIC">话题</option>
          </template>
        </select>
      </label>
      <label class="hc-field">
        <span>消息输入方式</span>
        <select v-model="form.composerMode">
          <option value="INHERIT">跟随插件设置</option>
          <option value="BUILTIN">插件自带输入框</option>
          <option value="HALO_COMMENT">Halo 评论组件</option>
        </select>
      </label>
      <label class="hc-field">
        <span>谁可以查看</span>
        <select v-model="form.visibility" @change="onVisibilityChange">
          <option value="EVERYONE">所有人（含游客）</option>
          <option value="AUTHENTICATED">仅登录用户</option>
          <option value="MEMBERS">仅指定成员</option>
        </select>
      </label>
      <label class="hc-field">
        <span>谁可以发言</span>
        <select v-model="form.postPolicy">
          <option value="EVERYONE">所有人（含游客）</option>
          <option value="AUTHENTICATED">仅登录用户</option>
          <option value="MEMBERS">仅指定成员</option>
        </select>
      </label>
      <label class="hc-field hc-field--wide">
        <span>频道简介</span>
        <textarea
          v-model="form.description"
          rows="3"
          maxlength="500"
          placeholder="一句话说明这个频道讨论什么"
        />
      </label>
    </div>
    <p v-if="isProtected" class="hc-form-note">公共频道的类型固定且不可解散；可见范围、发言权限、指定成员、名称、简介与输入方式都可以调整。</p>
    <p v-else class="hc-form-note">发言权限只对可见用户生效；仅指定成员可见或发言时，需要添加成员。</p>

    <div v-if="needsMembers" class="hc-member-picker">
      <div class="hc-field__label">指定成员</div>
      <div class="hc-member-chips">
        <span v-for="member in members" :key="member.name" class="hc-member-chip">
          <UserAvatar :name="member.name" :display-name="member.displayName" :src="member.avatar" :size="20" />
          {{ member.displayName || member.name }}
          <button type="button" aria-label="移除成员" @click="removeMember(member.name)"><IconClose /></button>
        </span>
        <span v-if="!members.length" class="hc-muted">尚未添加成员</span>
      </div>
      <div class="hc-inline-search">
        <div class="hc-input-with-icon">
          <IconSearch />
          <input
            v-model="memberKeyword"
            placeholder="搜索用户名或昵称"
            @keydown.enter.prevent="searchMembers"
          />
        </div>
        <button type="button" class="hc-btn" :disabled="memberSearching" @click="searchMembers">
          {{ memberSearching ? '搜索中…' : '搜索' }}
        </button>
      </div>
      <div v-if="memberResults.length" class="hc-user-results">
        <button
          v-for="user in memberResults"
          :key="user.name"
          type="button"
          class="hc-user-result"
          @click="addMember(user)"
        >
          <UserAvatar :name="user.name" :display-name="user.displayName" :src="user.avatar" :size="28" />
          <span class="hc-user-result__name">{{ user.displayName || user.name }}</span>
          <span class="hc-user-result__meta">@{{ user.name }}</span>
          <IconTeam />
        </button>
      </div>
    </div>

    <template #footer>
      <button class="hc-btn" type="button" :disabled="saving" @click="emit('close')">取消</button>
      <button class="hc-btn is-primary" type="button" :disabled="saving" @click="submit">
        {{ saving ? '保存中…' : editing ? '保存修改' : '创建频道' }}
      </button>
    </template>
  </ModalDialog>
</template>
