<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { phaseLabel } from './kanbanOrbit'
import type { PriorityGraphNode } from './priorityOrbitLayout'

const props = defineProps<{
  task: PriorityGraphNode
  phaseLabel: string
  prerequisites: readonly PriorityGraphNode[]
  dependents: readonly PriorityGraphNode[]
  editable?: boolean
}>()

const emit = defineEmits<{
  close: []
  navigate: [id: number]
  edit: [id: number]
}>()

const heading = ref<HTMLElement | null>(null)
const hasSwitchedTask = ref(false)
watch(() => props.task.id, () => { hasSwitchedTask.value = true })
const connections = computed(() => [
  { key: 'in', label: '前置任务', tasks: props.prerequisites },
  { key: 'out', label: '后续任务', tasks: props.dependents }
].filter(group => group.tasks.length))

async function navigate(id: number) {
  emit('navigate', id)
  await nextTick()
  if (props.task.id === id) heading.value?.focus({ preventScroll: true })
}
</script>

<template>
  <aside class="orbit-detail" aria-label="任务详情">
    <header class="orbit-detail-header">
      <div class="orbit-detail-meta">
        <span>{{ props.phaseLabel }}</span><span>优先级 {{ task.priority }}</span>
        <span v-if="task.blocked" class="orbit-detail-blocked">阻塞 {{ task.blocked }}</span>
      </div>
      <button type="button" class="orbit-detail-close" aria-label="关闭任务详情" @click="emit('close')">×</button>
    </header>

    <div :key="task.id" class="orbit-detail-content" :class="{ 'task-changed': hasSwitchedTask }">
      <h2 ref="heading" tabindex="-1" aria-live="polite">{{ task.title }}</h2>

      <section class="orbit-detail-group">
        <h3>描述</h3>
        <p class="orbit-detail-text" :class="{ 'is-empty': !task.description?.trim() }">{{ task.description?.trim() || '暂无描述' }}</p>
      </section>
      <section v-if="task.result?.trim()" class="orbit-detail-group">
        <h3>结果</h3>
        <p class="orbit-detail-text">{{ task.result.trim() }}</p>
      </section>

      <section v-for="group in connections" :key="group.key" class="orbit-detail-group">
        <h3>{{ group.label }}</h3>
        <ul class="orbit-detail-links" :class="'is-' + group.key">
          <li v-for="related in group.tasks" :key="related.id">
            <button type="button" @click="navigate(related.id)">
              <span>{{ related.title }}</span>
              <span class="link-phase" aria-hidden="true">{{ phaseLabel(related.phase) }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>

    <footer v-if="editable" class="orbit-detail-actions">
      <button type="button" @click="emit('edit', task.id)">编辑任务</button>
    </footer>
  </aside>
</template>

<style scoped>
.orbit-detail {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border-block-start: 1px solid var(--orbit-border);
  background: var(--orbit-panel);
  color: var(--orbit-ink);
}
.orbit-detail-header {
  display: flex;
  flex: none;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  min-height: 42px;
  padding: 4px 15px;
  color: var(--orbit-muted);
  font-size: 11px;
}
.orbit-detail button {
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.orbit-detail button:focus-visible, .orbit-detail h2:focus-visible {
  outline: 1px solid var(--orbit-accent);
  outline-offset: 2px;
}
.orbit-detail .orbit-detail-close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  font-size: 18px;
  line-height: 1;
}
.orbit-detail-close:hover {
  border-color: var(--orbit-border);
  background: var(--orbit-hover);
  color: var(--orbit-ink);
}
.orbit-detail-content {
  flex: 1 1 auto;
  min-height: 0;
  padding: 0 16px 18px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.orbit-detail h2 {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.25;
}
.orbit-detail-meta {
  display: flex;
  gap: 5px 12px;
  flex-wrap: wrap;
  color: var(--orbit-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.orbit-detail-blocked { color: var(--orbit-warning); }
.orbit-detail-group + .orbit-detail-group { margin-block-start: 13px; }
.orbit-detail-group h3 {
  margin: 0 0 7px;
  color: var(--orbit-muted);
  font-size: 11px;
  font-weight: 500;
}
.orbit-detail-text {
  margin: 0;
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 1.65;
}
.orbit-detail-text.is-empty { color: var(--orbit-muted); }
.orbit-detail-links {
  margin: 0;
  padding: 0;
  list-style: none;
}
.orbit-detail-links button {
  display: flex;
  align-items: baseline;
  width: 100%;
  gap: 8px;
  min-height: 32px;
  justify-content: space-between;
  padding: 4px 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  text-align: start;
  font-size: 12px;
}
.orbit-detail-links li + li { margin-top: 4px; }
.orbit-detail-links button:hover { background: var(--orbit-hover); }
.link-phase { flex-shrink: 0; color: var(--orbit-muted); font-size: 12px; }
.orbit-detail-actions {
  flex: none;
  margin-top: auto;
  padding: 10px 17px;
  border-top: 1px solid var(--orbit-border);
}
.orbit-detail-actions button {
  width: 100%;
  min-height: 33px;
  border: 1px solid var(--orbit-border);
  border-radius: 3px;
  background: var(--orbit-hover);
  font-size: 12px;
}
.orbit-detail-actions button:hover { border-color: var(--orbit-accent); }
@container (min-width: 720px) {
  .orbit-detail {
    border-block-start: 0;
    border-inline-start: 1px solid var(--orbit-border);
    max-height: var(--orbit-stage-height);
  }
}
@media (pointer: coarse) {
  .orbit-detail .orbit-detail-close { width: 44px; height: 44px; }
  .orbit-detail-links button, .orbit-detail-actions button { min-height: 44px; }
}
@media (prefers-reduced-motion: no-preference) {
  .orbit-detail-content.task-changed { animation: show-related-task 180ms cubic-bezier(.2, .75, .25, 1); }
  @keyframes show-related-task {
    from { opacity: .94; transform: translateY(4px); }
  }
}
</style>
