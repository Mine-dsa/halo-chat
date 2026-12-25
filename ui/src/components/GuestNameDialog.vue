<script setup lang="ts">
import { ref, watch } from 'vue'
import IconUserSmile from '~icons/ri/user-smile-line'
import IconShield from '~icons/ri/shield-check-line'
import ModalDialog from './ModalDialog.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    initial?: string
    maxLength?: number
    busy?: boolean
    title?: string
  }>(),
  { initial: '', maxLength: 20, busy: false, title: '输入昵称' },
)

const emit = defineEmits<{
  close: []
  submit: [nickname: string]
}>()

const nickname = ref(props.initial)

watch(
  () => props.open,
  (open) => {
    if (open) {
      nickname.value = props.initial || localStorage.getItem('halo-chat-nickname') || ''
    }
  },
)

function submit() {
  const value = nickname.value.trim()
  if (!value || props.busy || value.length > props.maxLength) return
  localStorage.setItem('halo-chat-nickname', value)
  emit('submit', value)
}
</script>

<template>
  <ModalDialog :open="open" :title="title" width="440px" @close="emit('close')">
    <div class="hc-guest-intro">
      <span class="hc-guest-intro__icon"><IconUserSmile /></span>
      <p>无需注册即可参与公共频道聊天。登录 Halo 后会自动使用账号昵称与头像。</p>
    </div>
    <label class="hc-field">
      <span>你的昵称</span>
      <div class="hc-input-with-icon">
        <input
          v-model="nickname"
          :maxlength="maxLength"
          type="text"
          placeholder="例如：小明"
          autocomplete="off"
          @keydown.enter.prevent="submit"
        />
      </div>
      <small class="hc-field__help">最多 {{ maxLength }} 个字符，不能冒用已注册用户名或系统身份。</small>
    </label>
    <div class="hc-privacy-note">
      <IconShield />
      <span>游客昵称与消息仅用于本站聊天，不会用于其他用途。</span>
    </div>
    <template #footer>
      <button class="hc-btn" type="button" :disabled="busy" @click="emit('close')">取消</button>
      <button class="hc-btn is-primary" type="button" :disabled="busy || !nickname.trim()" @click="submit">
        {{ busy ? '处理中…' : '开始聊天' }}
      </button>
    </template>
  </ModalDialog>
</template>
