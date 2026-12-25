<script setup lang="ts">
import IconCheck from '~icons/ri/checkbox-circle-line'
import IconError from '~icons/ri/error-warning-line'
import IconInfo from '~icons/ri/information-line'
import { useToast } from '../core/toast'

const toast = useToast()
</script>

<template>
  <Teleport to="body">
    <div class="hc-toasts" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="hc-toast">
        <div
          v-for="item in toast.items"
          :key="item.id"
          class="hc-toast"
          :class="`is-${item.type}`"
          role="status"
        >
          <IconCheck v-if="item.type === 'success'" />
          <IconError v-else-if="item.type === 'error'" />
          <IconInfo v-else />
          <span>{{ item.message }}</span>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
