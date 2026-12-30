<script setup lang="ts">
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import type { CalendarEvent } from '@/types'

export interface TaskNodeData {
  event: CalendarEvent
  blocked: number
  ready: boolean
  selected: boolean
  dimmed: boolean
  rank: number
  count: number
}

const props = defineProps<{
  data: TaskNodeData
}>()

const emit = defineEmits<{
  (event: 'open', calendarEvent: CalendarEvent): void
}>()

const stripe = computed(() => {
  const position = props.data.count <= 1 ? 1 : 1 - props.data.rank / (props.data.count - 1)
  const strength = 38 + 62 * position
  return `color-mix(in srgb, var(--primary-color) ${strength}%, var(--border-strong))`
})

const statusLabel = computed(() => {
  if (props.data.event.phase === 'done') return 'Done'
  if (props.data.blocked) return `Blocked by ${props.data.blocked}`
  if (props.data.ready) return 'Ready'
  return props.data.event.phase
})

function open() {
  emit('open', props.data.event)
}
</script>

<template>
  <div
    class="task-node"
    :class="{
      blocked: data.blocked > 0,
      ready: data.ready,
      selected: data.selected,
      dimmed: data.dimmed,
      done: data.event.phase === 'done'
    }"
    :style="{ '--stripe': stripe }"
    :data-phase="data.event.phase"
    role="button"
    tabindex="0"
    :aria-label="`${data.event.title}. ${statusLabel}`"
    :title="data.event.title"
    @keydown.enter.prevent.stop="open"
    @keydown.space.prevent.stop="open"
  >
    <Handle type="target" :position="Position.Left" />
    <span class="stripe" aria-hidden="true" />
    <span class="node-copy">
      <span class="node-title">{{ data.event.title }}</span>
      <span class="node-status">
        <span class="status-dot" aria-hidden="true" />
        {{ statusLabel }}
      </span>
    </span>
    <Handle type="source" :position="Position.Right" />
  </div>
</template>

<style scoped>
.task-node {
  position: relative;
  display: flex;
  width: 200px;
  height: 56px;
  align-items: center;
  gap: 10px;
  padding: 0 14px 0 16px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-sm);
  color: var(--text-primary);
  cursor: pointer;
  outline: 0;
  transition: border-color 160ms ease, box-shadow 160ms ease, opacity 180ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.task-node:hover {
  border-color: var(--border-strong);
}

.task-node:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.task-node.selected {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 1px var(--primary-color), var(--shadow-sm);
}

.task-node.ready {
  border-color: var(--primary-color);
}

.task-node.blocked {
  opacity: 0.72;
}

.task-node.dimmed {
  opacity: 0.4;
}

.stripe {
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 0;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--stripe);
}

.node-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.node-title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-status {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 11px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-node.ready .node-status {
  color: var(--primary-color);
}

.status-dot {
  position: relative;
  width: 9px;
  height: 9px;
  flex: 0 0 auto;
  border: 1.5px solid var(--text-tertiary);
  border-radius: 50%;
}

.task-node :deep(.vue-flow__handle) {
  width: 8px;
  height: 8px;
  border: 1.5px solid var(--border-strong);
  background: var(--bg-elevated);
  opacity: 0;
  transition: opacity 150ms ease;
}

.task-node:hover :deep(.vue-flow__handle),
.task-node:focus-within :deep(.vue-flow__handle),
.task-node.selected :deep(.vue-flow__handle) {
  opacity: 1;
}

.task-node.done .status-dot {
  border-color: var(--text-tertiary);
  background: var(--text-tertiary);
}


.task-node[data-phase='progressing'] .status-dot {
  background: linear-gradient(90deg, var(--text-tertiary) 50%, transparent 50%);
}

@media (prefers-reduced-motion: reduce) {
  .task-node {
    transition: none;
  }
}
</style>
