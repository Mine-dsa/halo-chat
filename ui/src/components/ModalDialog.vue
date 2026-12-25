<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import IconClose from '~icons/ri/close-line'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    width?: string
  }>(),
  { title: '', subtitle: '', width: '480px' },
)

const emit = defineEmits<{ close: [] }>()

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) {
    emit('close')
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <Transition name="hc-dialog">
      <div v-if="open" class="hc-modal-overlay" @click.self="emit('close')">
        <section
          class="hc-modal"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          :style="{ width }"
        >
          <header class="hc-modal__head">
            <div>
              <h2 class="hc-modal__title">{{ title }}</h2>
              <p v-if="subtitle" class="hc-modal__subtitle">{{ subtitle }}</p>
            </div>
            <button class="hc-modal__close" type="button" aria-label="关闭" @click="emit('close')">
              <IconClose />
            </button>
          </header>
          <div class="hc-modal__body">
            <slot />
          </div>
          <div v-if="$slots.footer" class="hc-modal__footer">
            <slot name="footer" />
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
