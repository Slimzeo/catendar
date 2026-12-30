<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { format, parseISO } from 'date-fns'
import { useMessage } from 'naive-ui'
import type { TrashItem } from '@/types'
import { useEventsStore } from '@/stores/events'

const props = withDefaults(defineProps<{
  items: TrashItem[]
  variant?: 'board' | 'graph' | 'dialog'
}>(), {
  variant: 'board'
})

const emit = defineEmits<{
  (event: 'drop-task', id: number): void
  (event: 'restored', id: number): void
}>()

const eventsStore = useEventsStore()
const message = useMessage()
const open = ref(false)
const over = ref(false)
const busyId = ref<number | null>(null)
const announcement = ref('')

const count = computed(() => props.items.length)

function dateLabel(item: TrashItem): string {
  const date = parseISO(item.discardedDay)
  return Number.isNaN(date.getTime()) ? item.discardedDay : format(date, 'MMM d')
}

function hasTaskDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('application/x-catendar-task')
}

function onDragOver(event: DragEvent) {
  if (!hasTaskDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  over.value = true
}

function onDragLeave(event: DragEvent) {
  const dock = event.currentTarget
  const related = event.relatedTarget
  if (dock instanceof Node && related instanceof Node && dock.contains(related)) return
  over.value = false
}

function onDrop(event: DragEvent) {
  if (!hasTaskDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  over.value = false
  const id = Number(event.dataTransfer?.getData('application/x-catendar-task'))
  if (id > 0) emit('drop-task', id)
}

async function restore(item: TrashItem) {
  if (busyId.value != null) return
  busyId.value = item.id
  try {
    await eventsStore.restoreTaskFromTrash(item.id)
    announcement.value = `${item.title} restored`
    message.success('Restored')
    emit('restored', item.id)
    if (props.variant === 'dialog') return
    await nextTick()
    const card = document.querySelector<HTMLButtonElement>(
      `article[data-task-id="${item.id}"] .edit-title`
    )
    card?.focus({ preventScroll: true })
  } catch (error) {
    message.error(error instanceof Error ? error.message : eventsStore.error || 'Could not restore the task')
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <section
    class="trash-dock"
    :class="{ open, over, floating: variant === 'graph', dialog: variant === 'dialog' }"
    :aria-label="`Trash, ${count} ${count === 1 ? 'item' : 'items'}`"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <p class="sr-only" role="status" aria-live="polite">{{ announcement }}</p>
    <button
      v-if="variant !== 'dialog'"
      type="button"
      class="trash-toggle"
      tabindex="0"
      :aria-expanded="open"
      aria-controls="trash-items"
      @click="open = !open"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6M12 8v6" />
      </svg>
      <span>Trash · {{ count }}</span>
      <svg class="chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4" /></svg>
    </button>

    <ul v-if="open || variant === 'dialog'" :id="variant === 'dialog' ? undefined : 'trash-items'" class="trash-items hide-scrollbar">
      <li v-if="!count" class="trash-empty">Trash is empty</li>
      <li v-for="item in items" :key="item.id" class="trash-item">
        <span class="trash-title" :title="item.title">{{ item.title }}</span>
        <small class="trash-meta">{{ item.fromIdea ? 'Idea' : item.phase }} · {{ dateLabel(item) }}</small>
        <button
          type="button"
          class="trash-restore"
          tabindex="0"
          :disabled="busyId != null"
          :aria-label="`Restore ${item.title}`"
          @click="restore(item)"
        >
          {{ busyId === item.id ? 'Restoring…' : 'Restore' }}
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.trash-dock {
  position: relative;
  flex: 0 0 auto;
  margin: 0 8px 8px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-elevated);
  transition: background 150ms ease, border-color 150ms ease;
}

.trash-dock.dialog {
  margin: 0;
  border: 0;
  background: transparent;
}

.dialog .trash-items { max-height: min(55vh, 400px); }
.dialog .trash-restore { opacity: 1; }

.trash-dock.over {
  border: 1px dashed var(--border-strong);
  background: var(--primary-muted);
}

.trash-dock.floating {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 3;
  width: min(240px, calc(100% - 24px));
  margin: 0;
  box-shadow: var(--shadow-md);
}

.trash-toggle {
  display: flex;
  width: 100%;
  height: 34px;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.trash-toggle:hover,
.trash-toggle:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.trash-toggle:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.trash-toggle svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.6;
}

.chevron {
  margin-left: auto;
  transition: transform 180ms ease;
}

.trash-dock.open .chevron {
  transform: rotate(180deg);
}

.trash-items {
  max-height: min(40vh, 180px);
  margin: 0;
  padding: 0 5px 5px;
  overflow-y: auto;
  list-style: none;
}

.trash-item {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
  padding: 4px 5px;
  border-radius: 5px;
  font-size: 12px;
}

.trash-item:hover,
.trash-item:focus-within {
  background: var(--bg-hover);
}

.trash-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trash-meta {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}

.trash-restore {
  flex: 0 0 auto;
  padding: 2px 6px;
  border: 1px solid var(--border-soft);
  border-radius: 5px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 150ms ease, color 150ms ease, border-color 150ms ease;
}

.trash-item:hover .trash-restore,
.trash-item:focus-within .trash-restore,
.trash-restore:focus-visible {
  opacity: 1;
}

.trash-restore:hover:not(:disabled),
.trash-restore:focus-visible {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

.trash-restore:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.trash-restore:disabled {
  cursor: default;
  opacity: 0.55;
}

.trash-empty {
  padding: 6px 5px;
  color: var(--text-tertiary);
  font-size: 11px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (hover: none) {
  .trash-restore {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .trash-dock,
  .chevron,
  .trash-restore {
    transition: none;
  }
}
</style>
