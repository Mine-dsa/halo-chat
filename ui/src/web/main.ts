import { createApp, h } from 'vue'
import ChatShell from '../components/ChatShell.vue'
import '../styles/chat.css'

const colorScheme = window.matchMedia('(prefers-color-scheme: dark)')
function applyColorScheme(event: MediaQueryList | MediaQueryListEvent) {
  document.documentElement.classList.toggle('dark', event.matches)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', event.matches ? '#1f2030' : '#f1f0fa')
}
applyColorScheme(colorScheme)
colorScheme.addEventListener('change', applyColorScheme)

createApp({
  render: () => h(ChatShell, { mode: 'web' }),
}).mount('#app')
