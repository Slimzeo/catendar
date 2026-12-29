<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useMessage } from 'naive-ui'
import type { CalendarEvent, EventPhase } from '@/types'
import { useCalendarStore } from '@/stores/calendar'
import { useThemeStore } from '@/stores/theme'
import { useEventsStore } from '@/stores/events'
import type { WorkspaceDrop } from '@/utils/workspaceDrop'
import PriorityOrbitGraph from './PriorityOrbitGraph.vue'
import GraphView from './GraphView.vue'
import type { PriorityGraphEdge, PriorityGraphNode } from './priorityOrbitLayout'

defineProps<{ suspendOrbit?: boolean }>()

const emit = defineEmits<{
  (event: 'edit', task: CalendarEvent): void
  (event: 'task-drag', active: boolean): void
  (event: 'dock-hover', target: WorkspaceDrop | null): void
  (event: 'dock-drop', target: WorkspaceDrop, id: number): void
}>()

const theme = useThemeStore()
const calendarStore = useCalendarStore()
const eventsStore = useEventsStore()
const message = useMessage()
const layout = ref<'priority' | 'free'>('priority')
const orbitGraph = ref<InstanceType<typeof PriorityOrbitGraph> | null>(null)
const freeGraph = ref<InstanceType<typeof GraphView> | null>(null)
defineExpose({ fitAfterRestore: () => freeGraph.value?.onRestored() })
const returnToOrbit = ref<HTMLButtonElement | null>(null)
const inspectedId = ref<number | null>(null)
const orbitPreference = 'catendar-graph-auto-orbit'
const spinPreference = 'catendar-graph-self-spin'
const selfSpin = ref(localStorage.getItem(spinPreference) !== 'false')
watch(selfSpin, enabled => localStorage.setItem(spinPreference, String(enabled)))
const orbitOverride = ref<string | null>(localStorage.getItem(orbitPreference))
const view = computed(() => eventsStore.graph.day === calendarStore.focusedDate
  ? eventsStore.graph.orbitView?.view : undefined)
const autoOrbit = computed({
  get: () => orbitOverride.value === null ? view.value?.motion?.autoOrbit ?? true : orbitOverride.value === 'true',
  set: (enabled: boolean) => {
    orbitOverride.value = String(enabled)
    localStorage.setItem(orbitPreference, orbitOverride.value)
  }
})
watch(() => calendarStore.focusedDate, dismissTask)

const dayEvents = computed(() => eventsStore.boardEventsForDay(calendarStore.focusedDate))
const phaseById = computed(() => new Map(dayEvents.value.map(task => [task.id, task.phase])))

const priorityNodes = computed<PriorityGraphNode[]>(() => {
  const phaseRanks: Record<EventPhase, number> = { todo: 0, progressing: 0, done: 0 }
  return dayEvents.value.map(event => ({
    id: event.id,
    title: event.title,
    color: event.color,
    description: event.description,
    result: event.result,
    phase: event.phase,
    priority: ++phaseRanks[event.phase],
    blocked: eventsStore.blockersFor(event.id).length
  }))
})

const priorityEdges = computed<PriorityGraphEdge[]>(() => {
  const graph = eventsStore.graph
  if (graph.day !== calendarStore.focusedDate) return []

  return graph.dependencies.map(edge => ({
    prerequisiteId: edge.prerequisite.id,
    dependentId: edge.dependent.id
  }))
})

const selectedId = computed(() => {
  const id = inspectedId.value
  return dayEvents.value.some(event => event.id === id) ? id : null
})

async function switchLayout(view: 'priority' | 'free') {
  layout.value = view
  await nextTick()
  if (view === 'priority') orbitGraph.value?.focusOptions()
  else returnToOrbit.value?.focus({ preventScroll: true })
}

function activateTask(id: number) {
  if (!dayEvents.value.some(task => task.id === id)) return
  inspectedId.value = id
  eventsStore.selectedTaskId = id
}

function dismissTask() {
  inspectedId.value = null
}

function editTask(id: number) {
  const event = dayEvents.value.find(task => task.id === id)
  if (event) emit('edit', event)
}

function canMoveTask(id: number) {
  const phase = phaseById.value.get(id)
  return phase !== undefined && !eventsStore.isMoving(id) && !eventsStore.isReordering(calendarStore.focusedDate, phase)
}

async function moveTask(id: number, phase: EventPhase) {
  const day = calendarStore.focusedDate
  if (!canMoveTask(id) || eventsStore.isReordering(day, phase)) return
  try {
    await eventsStore.setEventPhase(id, phase, day)
  } catch (error) {
    if (calendarStore.focusedDate === day) message.error(error instanceof Error ? error.message : 'Could not move the task')
  }
}

async function reorderTask(id: number, phase: EventPhase, beforeId: number) {
  const day = calendarStore.focusedDate
  if (!canMoveTask(id) || phaseById.value.get(id) !== phase) return
  try {
    await eventsStore.reorderBoardEvent(day, phase, id, beforeId)
  } catch (error) {
    if (calendarStore.focusedDate === day) message.error(error instanceof Error ? error.message : 'Could not reorder the task')
  }
}
</script>

<template>
  <section class="graph-workspace" aria-label="Task graph">
    <div v-if="layout === 'priority'" class="priority-view">
      <div class="priority-scroll">
        <PriorityOrbitGraph
          ref="orbitGraph"
          v-model:auto-orbit="autoOrbit"
          v-model:self-spin="selfSpin"
          class="workspace-orbit"
          :nodes="priorityNodes"
          :loading="eventsStore.loading"
          :edges="priorityEdges"
          :day="calendarStore.focusedDate"
          :view="view"
          :light="!theme.isDark"
          :selected-id="selectedId"
          :suspend-orbit="suspendOrbit"
          :can-move-task="canMoveTask"
          editable
          @task-drag="emit('task-drag', $event)" @dock-hover="emit('dock-hover', $event)"
          @dock-drop="(target, id) => emit('dock-drop', target, id)"
          @activate="activateTask"
          @dismiss="dismissTask"
          @edit="editTask"
          @move-task="moveTask"
          @reorder-task="reorderTask"
        >
          <template #controls>
            <button type="button" @click="switchLayout('free')">自由布局</button>
          </template>
        </PriorityOrbitGraph>
      </div>
    </div>
    <template v-else>
      <GraphView ref="freeGraph" :suspended="suspendOrbit"
        @task-drag="emit('task-drag', $event)" @dock-hover="emit('dock-hover', $event)"
        @dock-drop="(target, id) => emit('dock-drop', target, id)"
        @edit="emit('edit', $event)" />
      <button
        ref="returnToOrbit"
        type="button"
        class="layout-return"
        aria-label="返回星图"
        title="返回星图"
        @click="switchLayout('priority')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <ellipse cx="10" cy="10" rx="7.5" ry="4" transform="rotate(-28 10 10)" />
          <circle cx="10" cy="10" r="1.6" />
        </svg>
      </button>
    </template>
  </section>
</template>

<style scoped>
.graph-workspace {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.layout-return svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25px;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.layout-return {
  position: absolute;
  inset: 12px 12px auto auto;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  min-height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: var(--bg-toolbar);
  color: var(--text-secondary);
  cursor: pointer;
}

.layout-return:hover, .layout-return:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.layout-return:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

@media (pointer: coarse) {
  .layout-return { min-height: 44px; }
}

.priority-view {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}
.priority-scroll {
  container-type: size;
  min-height: 0;
  overflow: auto;
  flex: 1;
}

.workspace-orbit {
  --workspace-orbit-height: max(260px, 100cqh);

  min-height: 100%;
}
</style>
