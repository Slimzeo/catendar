<script lang="ts">
export type AiQuickAction = 'review' | 'activity' | 'sync' | 'organize' | 'settings'
</script>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

const props = defineProps<{
  organizeEnabled: boolean
  organizeBusy: boolean
  organizeDay: string
  codexEnabled: boolean
  emailEnabled: boolean
  pending: number
  syncing: boolean
}>()
const emit = defineEmits<{ action: [id: AiQuickAction] }>()

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const open = ref(false)
interface QuickItem {
  id: AiQuickAction
  label: string
  status?: string
  enabled: boolean
}
const items = computed<QuickItem[]>(() => [
  ...(props.codexEnabled && props.pending > 0 ? [{
    id: 'review' as const, label: 'Review Changes…', status: String(props.pending), enabled: true
  }] : []),
  {
    id: props.syncing ? 'activity' : 'sync',
    label: props.syncing ? 'View Sync Activity…' : props.codexEnabled ? 'Sync Conversations' : 'Sync Email',
    enabled: props.codexEnabled || props.emailEnabled
  },
  {
    id: 'organize',
    label: 'Organize with AI…',
    status: props.organizeBusy ? ['Running', props.organizeDay].filter(Boolean).join(' · ') : '',
    enabled: props.organizeEnabled
  },
  { id: 'settings', label: 'AI Settings…', enabled: true }
])

function focusTrigger() {
  trigger.value?.focus({ preventScroll: true })
}

function enabledButtons() {
  return Array.from(menu.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
}

async function showMenu(last = false) {
  open.value = true
  await nextTick()
  const buttons = enabledButtons()
  const target = buttons[last ? buttons.length - 1 : 0] ?? menu.value
  target?.focus({ preventScroll: true })
}

function dismiss() {
  open.value = false
}

function closeFromKeyboard() {
  dismiss()
  focusTrigger()
}

function select(id: AiQuickAction) {
  closeFromKeyboard()
  emit('action', id)
}

function navigate(event: KeyboardEvent) {
  const buttons = enabledButtons()
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const last = buttons.length - 1
  let index: number
  switch (event.key) {
    case 'ArrowDown': index = current === last ? 0 : current + 1; break
    case 'ArrowUp': index = current <= 0 ? last : current - 1; break
    case 'Home': index = 0; break
    case 'End': index = last; break
    default: return
  }
  event.preventDefault()
  buttons[index]?.focus()
}

function outside(event: Event) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) dismiss()
}

watch(open, (value, _, onCleanup) => {
  if (!value) return
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
  window.addEventListener('blur', dismiss)
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside)
    window.removeEventListener('blur', dismiss)
  })
})

defineExpose({ focusTrigger })
</script>

<template>
  <div ref="root" class="ai-quick-actions" @keydown.esc.stop.prevent="closeFromKeyboard">
    <button
      ref="trigger" class="ai-actions-trigger" type="button"
      aria-label="AI actions" title="AI actions" aria-haspopup="menu"
      :aria-expanded="open" :aria-controls="open ? 'ai-quick-menu' : undefined"
      @click="open ? dismiss() : showMenu()"
      @keydown.down.prevent="showMenu()" @keydown.up.prevent="showMenu(true)"
    ><span aria-hidden="true" class="ai-cat-mark" /></button>

    <div
      id="ai-quick-menu" ref="menu" class="ai-actions-menu" :class="{ open }"
      :inert="!open" :aria-hidden="!open"
      role="menu" aria-label="AI actions" tabindex="-1" @keydown="navigate"
      @keydown.tab="closeFromKeyboard"
    >
      <div v-for="item in items" :key="item.id" class="action-row" :class="{ preferences: item.id === 'settings' }" role="none">
        <button type="button" role="menuitem"
          tabindex="-1" :disabled="!item.enabled" @click="select(item.id)"
        >
          <span>{{ item.label }}</span>
          <small v-if="item.status">{{ item.status }}</small>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-quick-actions {
  position: absolute;
  inset: auto 66px 14px auto;
  z-index: 5;
}
.ai-actions-trigger {
  display: grid;
  width: 38px;
  height: 38px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-sm);
  color: var(--primary-color);
  cursor: pointer;
}
.ai-cat-mark {
  width: 23px;
  height: 23px;
  background: currentColor;
  -webkit-mask: url('/catendar.png') center / contain no-repeat;
  mask: url('/catendar.png') center / contain no-repeat;
}
.ai-actions-trigger:hover,
.ai-actions-trigger[aria-expanded='true'] { background: var(--bg-hover); }
.ai-actions-menu {
  position: absolute;
  inset: auto 0 calc(100% + 7px) auto;
  width: max-content;
  max-width: min(300px, calc(100vw - 32px));
  padding: 4px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-md);
}
.ai-actions-menu { visibility: hidden; opacity: 0; pointer-events: none; transform-origin: bottom right; }
.ai-actions-menu.open { visibility: visible; opacity: 1; pointer-events: auto; }
.action-row.preferences { margin-top: 3px; border-top: 1px solid var(--border-soft); padding-top: 3px; }
.ai-actions-menu button {
  display: flex;
  width: 100%;
  min-height: 30px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 5px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.ai-actions-menu small { color: var(--text-secondary); font-size: 11px; }
.ai-actions-menu button:enabled:is(:hover, :focus) { background: var(--bg-hover); }
.ai-actions-menu button:disabled { color: var(--text-tertiary); cursor: default; }
.ai-quick-actions button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
@media (max-width: 600px) {
  .ai-quick-actions { right: 59px; bottom: 10px; }
}

@media (prefers-reduced-motion: no-preference) {
  .ai-actions-menu {
    transform: translateY(4px) scale(.98);
    transition: opacity var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out),
      visibility 0s linear var(--motion-fast);
  }
  .ai-actions-menu.open { transform: none; transition-delay: 0s; }
  .ai-actions-trigger { transition: background-color var(--motion-fast), transform var(--motion-fast) var(--ease-out); }
  .ai-actions-trigger:active { transform: scale(.95); }
  .ai-actions-menu button { transition: background-color var(--motion-fast); }
}

</style>
