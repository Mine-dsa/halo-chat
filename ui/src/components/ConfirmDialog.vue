<script setup lang="ts">
import IconWarning from '~icons/ri/error-warning-line'
import ModalDialog from './ModalDialog.vue'

withDefaults(
  defineProps<{
    open: boolean
    title?: string
    message: string
    detail?: string
    confirmLabel?: string
    busy?: boolean
    danger?: boolean
  }>(),
  {
    title: '请确认操作',
    detail: '',
    confirmLabel: '确认',
    busy: false,
    danger: true,
  },
)

const emit = defineEmits<{ close: []; confirm: [] }>()
</script>

<template>
  <ModalDialog :open="open" :title="title" width="440px" @close="emit('close')">
    <div class="hc-confirm">
      <span class="hc-confirm__icon" :class="{ 'is-danger': danger }"><IconWarning /></span>
      <div>
        <p class="hc-confirm__message">{{ message }}</p>
        <p v-if="detail" class="hc-confirm__detail">{{ detail }}</p>
      </div>
    </div>
    <template #footer>
      <button class="hc-btn" type="button" :disabled="busy" @click="emit('close')">取消</button>
      <button
        class="hc-btn"
        :class="danger ? 'is-danger' : 'is-primary'"
        type="button"
        :disabled="busy"
        @click="emit('confirm')"
      >
        {{ busy ? '处理中…' : confirmLabel }}
      </button>
    </template>
  </ModalDialog>
</template>
