<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { format, parseISO } from 'date-fns'
import { NButton, NInput } from 'naive-ui'

const props = withDefaults(defineProps<{
  show: boolean
  instruction: string
  running: boolean
  error?: string
  notice?: string
  day?: string
}>(), {
  error: '',
  notice: '',
  day: ''
})

const emit = defineEmits<{
  (event: 'update:instruction', value: string): void
  (event: 'send'): void
  (event: 'cancel'): void
  (event: 'close'): void
}>()

const input = ref<{ focus: () => void } | null>(null)
const canSend = computed(() => props.instruction.trim().length > 0 && !props.running)
const dayLabel = computed(() => {
  if (!props.day) return ''
  const date = parseISO(props.day)
  return Number.isNaN(date.getTime()) ? props.day : format(date, 'EEE, MMM d')
})

watch(() => props.show, async show => {
  if (!show || props.running) return
  await nextTick()
  input.value?.focus()
})

function send() {
  if (canSend.value) emit('send')
}
</script>

<template>
  <div
    v-if="show"
    class="organize-popover"
    role="dialog"
    aria-label="Organize with AI"
    aria-modal="false"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <header class="organize-header">
      <div class="organize-heading">
        <h2>Organize</h2>
        <span v-if="dayLabel" class="organize-day">{{ dayLabel }}</span>
      </div>
      <button type="button" class="organize-close" tabindex="0" aria-label="Close organize" @click="emit('close')">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8" /></svg>
      </button>
    </header>

    <div v-if="running" class="organize-running" role="status" aria-live="assertive">
      <span class="running-text">AI organizing…</span>
      <n-button size="small" attr-type="button" @click="emit('cancel')">Cancel</n-button>
    </div>

    <template v-else>
      <n-input
        ref="input"
        :value="instruction"
        type="textarea"
        placeholder="One instruction, e.g. order today's tasks by dependency"
        :autosize="{ minRows: 3, maxRows: 6 }"
        :disabled="running"
        :input-props="{ 'aria-label': 'Organize instruction' }"
        @update:value="value => emit('update:instruction', value)"
        @keydown.ctrl.enter.prevent="send"
        @keydown.meta.enter.prevent="send"
      />

      <p v-if="error" class="organize-error" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="organize-notice" role="status">{{ notice }}</p>

      <footer class="organize-actions">
        <span class="organize-hint">One request · no history</span>
        <n-button
          size="small"
          type="primary"
          attr-type="button"
          :disabled="!canSend"
          :loading="running"
          @click="send"
        >
          {{ error ? 'Retry' : 'Send' }}
        </n-button>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.organize-popover {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 8;
  width: min(360px, calc(100vw - 32px));
  padding: 12px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  max-height: calc(100vh - 20px);
  max-height: calc(100dvh - 20px);
  overflow-y: auto;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-md);
  color: var(--text-primary);
}

.organize-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 9px;
}

.organize-heading {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}

.organize-header h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.organize-day {
  color: var(--text-tertiary);
  font-size: 10.5px;
  white-space: nowrap;
}

.organize-close {
  display: grid;
  width: 24px;
  height: 24px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
}

.organize-close:hover,
.organize-close:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.organize-close:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.organize-close svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.7;
}

.organize-running {
  display: flex;
  min-height: 52px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px;
}

.running-text {
  color: var(--text-secondary);
  font-size: 13px;
}

.organize-error {
  margin: 8px 0 0;
  color: var(--danger-color);
  font-size: 11.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.organize-notice {
  margin: 8px 0 0;
  color: var(--text-secondary);
  font-size: 11.5px;
}

.organize-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 9px;
}

.organize-hint {
  color: var(--text-tertiary);
  font-size: 10.5px;
}

@media (max-width: 520px) {
  .organize-popover {
    right: 8px;
    left: 8px;
    width: auto;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .organize-popover { animation: organize-arrive var(--motion-normal) var(--ease-out); transform-origin: top right; }
  .organize-running, .organize-error, .organize-notice { animation: organize-feedback var(--motion-fast) var(--ease-out); }
  .organize-close { transition: color var(--motion-fast), background-color var(--motion-fast); }
}
@keyframes organize-arrive { from { opacity: .91; transform: translateY(-4px) scale(.99); } }
@keyframes organize-feedback { from { opacity: .75; } }

</style>
