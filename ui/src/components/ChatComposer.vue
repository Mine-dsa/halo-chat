<script setup lang="ts">
import { nextTick, ref } from 'vue'
import IconAttachment from '~icons/ri/attachment-2'
import IconSend from '~icons/ri/send-plane-fill'

const props = withDefaults(
  defineProps<{
    disabled?: boolean
    uploading?: boolean
    canUpload?: boolean
    maxLength?: number
    placeholder?: string
  }>(),
  {
    disabled: false,
    uploading: false,
    canUpload: true,
    maxLength: 2000,
    placeholder: '写下想说的话…',
  },
)

const emit = defineEmits<{
  send: [content: string]
  upload: [file: File]
}>()

const content = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const composing = ref(false)

function send() {
  if (props.disabled || props.uploading || composing.value) return
  const value = content.value.trim()
  if (!value) return
  emit('send', value)
  content.value = ''
  nextTick(() => autoResize())
}

function autoResize() {
  const element = textarea.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${Math.min(element.scrollHeight, 152)}px`
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}

function pickFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (file) emit('upload', file)
  target.value = ''
}
</script>

<template>
  <div class="hc-composer">
    <div class="hc-composer__surface">
      <textarea
        ref="textarea"
        v-model="content"
        :maxlength="maxLength"
        :disabled="disabled || uploading"
        :placeholder="placeholder"
        rows="1"
        aria-label="消息内容"
        @input="autoResize"
        @keydown="onKeydown"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      />
      <div class="hc-composer__actions">
        <button
          class="hc-icon-btn"
          type="button"
          :title="canUpload ? '发送文件' : '当前身份不能上传文件'"
          :aria-label="canUpload ? '发送文件' : '当前身份不能上传文件'"
          :disabled="disabled || uploading || !canUpload"
          @click="fileInput?.click()"
        >
          <IconAttachment />
        </button>
        <input ref="fileInput" type="file" hidden @change="pickFile" />
        <button
          class="hc-send-btn"
          type="button"
          :disabled="disabled || uploading || !content.trim()"
          aria-label="发送消息"
          @click="send"
        >
          <span>{{ uploading ? '上传中' : '发送' }}</span>
          <IconSend />
        </button>
      </div>
    </div>
    <div class="hc-composer__meta">
      <span>Enter 发送 · Shift + Enter 换行</span>
      <span :class="{ 'is-limit': content.length >= maxLength }">{{ content.length }} / {{ maxLength }}</span>
    </div>
  </div>
</template>
