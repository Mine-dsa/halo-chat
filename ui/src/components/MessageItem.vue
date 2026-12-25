<script setup lang="ts">
import { computed } from 'vue'
import IconClock from '~icons/ri/time-line'
import IconDelete from '~icons/ri/delete-bin-line'
import IconFile from '~icons/ri/file-text-line'
import IconShield from '~icons/ri/shield-check-line'
import IconComment from '~icons/ri/question-answer-line'
import { formatClock, formatSize } from '../core/format'
import { canDeleteOwnMessage, isOwnMessage } from '../core/messages'
import { sanitizeHtml } from '../core/sanitize'
import type { Me, Message } from '../core/types'
import UserAvatar from './UserAvatar.vue'

const props = defineProps<{
  message: Message
  me: Me | null
}>()

const emit = defineEmits<{
  delete: [message: Message]
  preview: [url: string]
}>()

const own = computed(() => isOwnMessage(props.message, props.me))
const canDelete = computed(() => canDeleteOwnMessage(props.message, props.me))
const htmlContent = computed(() =>
  props.message.contentType === 'HTML' ? sanitizeHtml(props.message.content) : '',
)
const attachments = computed(() => props.message.attachments || [])
const senderLabel = computed(
  () => props.message.senderDisplayName || props.message.senderName || '匿名用户',
)
</script>

<template>
  <article class="hc-message" :class="{ 'is-own': own }" :aria-label="`${senderLabel} 的消息`">
    <UserAvatar
      :name="message.senderName"
      :display-name="message.senderDisplayName"
      :src="message.senderAvatar"
      :size="38"
    />
    <div class="hc-message__body">
      <header class="hc-message__head">
        <span class="hc-message__name">{{ senderLabel }}</span>
        <time class="hc-message__time" :datetime="message.createdAt">{{ formatClock(message.createdAt) }}</time>
        <span v-if="message.editedAt" class="hc-message__edited">已编辑</span>
      </header>

      <div
        v-if="message.content"
        class="hc-message__bubble"
        :class="{ 'is-html': message.contentType === 'HTML' }"
      >
        <div v-if="message.contentType === 'HTML'" class="hc-richtext" v-html="htmlContent" />
        <template v-else>{{ message.content }}</template>
      </div>

      <div v-if="attachments.length" class="hc-attachments">
        <template v-for="attachment in attachments" :key="attachment.fileRef">
          <img
            v-if="attachment.image && !attachment.expired"
            class="hc-attachment__image"
            :src="attachment.url"
            :alt="attachment.name"
            loading="lazy"
            @click="emit('preview', attachment.url)"
          />
          <a
            v-else-if="!attachment.expired"
            class="hc-attachment"
            :href="attachment.url"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span class="hc-attachment__icon"><IconFile /></span>
            <span class="hc-attachment__body">
              <span class="hc-attachment__name">{{ attachment.name }}</span>
              <span class="hc-attachment__meta">{{ formatSize(attachment.size) }} · 点击下载</span>
            </span>
          </a>
          <div v-else class="hc-attachment is-expired">
            <span class="hc-attachment__icon"><IconClock /></span>
            <span class="hc-attachment__body">
              <span class="hc-attachment__name">{{ attachment.name }}</span>
              <span class="hc-attachment__meta">文件已过期</span>
            </span>
          </div>
        </template>
      </div>

      <footer v-if="message.source === 'COMMENT' || message.onBehalf || canDelete" class="hc-message__foot">
        <span class="hc-message__badges">
          <span v-if="message.source === 'COMMENT'" class="hc-chip"><IconComment /> 评论同步</span>
          <span v-if="message.onBehalf" class="hc-chip hc-chip--accent"><IconShield /> 管理员代发</span>
        </span>
        <button
          v-if="canDelete"
          class="hc-message__delete"
          type="button"
          @click="emit('delete', message)"
        >
          <IconDelete />
          删除
        </button>
      </footer>
    </div>
  </article>
</template>
