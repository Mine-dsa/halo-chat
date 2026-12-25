<script setup lang="ts">
import { computed } from 'vue'
import { colorOf, initialOf } from '../core/format'
import { isSafeImageUrl } from '../core/sanitize'

const props = withDefaults(
  defineProps<{
    name?: string | null
    displayName?: string | null
    src?: string | null
    size?: number
  }>(),
  { size: 38, name: '', displayName: '', src: null },
)

const letter = computed(() => initialOf(props.displayName || props.name))
const color = computed(() => colorOf(props.name || props.displayName))
const fontSize = computed(() => `${Math.max(12, Math.round(props.size * 0.4))}px`)
const safeSrc = computed(() => (props.src && isSafeImageUrl(props.src) ? props.src : null))
</script>

<template>
  <span
    class="hc-avatar"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      background: safeSrc ? 'transparent' : color,
      fontSize,
    }"
    :title="displayName || name || ''"
  >
    <img v-if="safeSrc" :src="safeSrc" alt="" loading="lazy" referrerpolicy="no-referrer" />
    <template v-else>{{ letter }}</template>
  </span>
</template>
