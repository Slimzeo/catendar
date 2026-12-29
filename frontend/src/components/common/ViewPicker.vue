<script setup lang="ts">
import { computed } from 'vue'
import { calendarViews, type CalendarView } from '@/stores/calendar'

const views = Object.keys(calendarViews) as CalendarView[]
const view = defineModel<CalendarView>({ required: true })
const props = defineProps<{ disabled?: boolean }>()
const selectedIndex = computed(() => views.indexOf(view.value))

function navigate(event: KeyboardEvent) {
  if (props.disabled || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  let next: number
  switch (event.key) {
    case 'ArrowLeft': next = (selectedIndex.value + views.length - 1) % views.length; break
    case 'ArrowRight': next = (selectedIndex.value + 1) % views.length; break
    case 'Home': next = 0; break
    case 'End': next = views.length - 1; break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  const group = event.currentTarget as HTMLElement
  group.querySelectorAll('button')[next].focus({ preventScroll: true })
  view.value = views[next]
}
</script>

<template>
  <div class="view-picker" role="group" aria-label="View"
    :style="{ '--thumb-offset': selectedIndex * 100 + '%' }" @keydown="navigate">
    <button v-for="mode in views" :key="mode" type="button"
      :aria-pressed="view === mode" :tabindex="view === mode ? 0 : -1"
      :disabled="disabled" @click="view = mode">{{ calendarViews[mode] }}</button>
  </div>
</template>

<style scoped>
.view-picker {
  --thumb-color: var(--bg-elevated);
  --segment-width: 46px;
  position: relative;
  isolation: isolate;
  display: inline-grid;
  grid-template-columns: repeat(3, var(--segment-width));
  flex: none;
  padding: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-secondary) 10%, var(--bg-toolbar));
  box-shadow: inset 0 0 0 1px var(--border-soft);
  -webkit-app-region: no-drag;
  --wails-draggable: no-drag;
}

[data-theme='dark'] .view-picker {
  --thumb-color: color-mix(in srgb, var(--bg-elevated) 82%, var(--text-secondary));
}

.view-picker::before {
  position: absolute;
  inset: 2px auto 2px 2px;
  width: var(--segment-width);
  border-radius: inherit;
  background: var(--thumb-color);
  box-shadow: var(--shadow-sm);
  content: '';
  pointer-events: none;
  transform: translateX(var(--thumb-offset));
  transition: transform 295ms cubic-bezier(.24, .05, .12, 1);
}

.view-picker button {
  position: relative;
  height: 23px;
  padding: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: var(--text-secondary);
  font: 500 12px/1 var(--font-body);
  cursor: pointer;
  transition: color var(--motion-fast) ease;
}

.view-picker button[aria-pressed='true'] { color: var(--text-primary); font-weight: 650; }
.view-picker button:hover:enabled { color: var(--text-primary); }
.view-picker button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
.view-picker button:disabled { opacity: .55; cursor: default; }

@media (max-width: 480px) {
  .view-picker { --segment-width: 38px; }
  .view-picker button { font-size: 11px; }
}

@media (prefers-reduced-motion: reduce) {
  .view-picker::before, .view-picker button { transition: none; }
}
</style>
