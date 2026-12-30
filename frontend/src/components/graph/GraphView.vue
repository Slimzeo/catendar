<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  MarkerType,
  VueFlow,
  useVueFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeDragEvent,
  type NodeMouseEvent,
  type ViewportTransform
} from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { useMessage } from 'naive-ui'
import type { CalendarEvent, EventPhase, TaskPosition } from '@/types'
import { useCalendarStore } from '@/stores/calendar'
import { useEventsStore } from '@/stores/events'
import { useThemeStore } from '@/stores/theme'
import TaskNode, { type TaskNodeData } from './TaskNode.vue'
import GraphToolbar from './GraphToolbar.vue'
import { workspaceDropTarget, type WorkspaceDrop } from '@/utils/workspaceDrop'
import {
  graphPositionsFrom,
  layoutTaskGraph,
  type GraphPoint
} from '@/utils/dagreLayout'

const props = defineProps<{ suspended?: boolean }>()

const emit = defineEmits<{
  (event: 'edit', calendarEvent: CalendarEvent): void
  (event: 'task-drag', active: boolean): void
  (event: 'dock-hover', target: WorkspaceDrop | null): void
  (event: 'dock-drop', target: WorkspaceDrop, id: number): void
}>()

const calendarStore = useCalendarStore()
const eventsStore = useEventsStore()
const themeStore = useThemeStore()
const message = useMessage()
const markerColor = computed(() => themeStore.isDark ? '#8f8799' : '#928c9b')
const markerHighlight = computed(() => themeStore.isDark ? '#b3a2df' : '#7663b5')

const dayEvents = computed(() => eventsStore.boardEventsForDay(calendarStore.focusedDate))
const dependencies = computed(() => {
  const graph = eventsStore.graph
  return graph.day === calendarStore.focusedDate ? graph.dependencies : []
})
const selectedId = computed(() => eventsStore.selectedTaskId)

const nodes = ref<Node[]>([])
const edges = ref<Edge[]>([])
const zoom = ref(1)
const canvasReady = ref(false)
let fittedDay = ''
let layouting = false

const flow = useVueFlow('catendar-graph')

const eventById = computed(() => new Map(dayEvents.value.map(event => [event.id, event])))

function savedPositions(): TaskPosition[] {
  const graph = eventsStore.graph
  if (graph.day !== calendarStore.focusedDate) return []
  return graph.positions
}

function neighborIds(): Set<number> {
  const neighbors = new Set<number>()
  if (selectedId.value == null) return neighbors
  for (const dependency of dependencies.value) {
    if (dependency.prerequisite.id === selectedId.value) neighbors.add(dependency.dependent.id)
    if (dependency.dependent.id === selectedId.value) neighbors.add(dependency.prerequisite.id)
  }
  return neighbors
}

function edgeStyle(active: boolean, dimmed: boolean): Record<string, string> {
  return {
    stroke: active ? 'var(--primary-color)' : 'var(--border-strong)',
    strokeWidth: active ? '1.8px' : '1.25px',
    opacity: dimmed ? '0.4' : '1'
  }
}

function buildFlow(positions: Map<number, GraphPoint>) {
  const events = dayEvents.value
  const neighbors = neighborIds()
  const selected = selectedId.value
  const nextNodes: Node[] = events.map((event, rank) => {
    const point = positions.get(event.id) ?? { x: 0, y: rank * 76 }
    const blocked = eventsStore.blockersFor(event.id).length
    const data: TaskNodeData = {
      event,
      blocked,
      ready: blocked === 0 && event.phase !== 'done',
      selected: selected === event.id,
      dimmed: selected != null && selected !== event.id && !neighbors.has(event.id),
      rank,
      count: events.length
    }
    return {
      id: String(event.id),
      type: 'task',
      position: { x: point.x, y: point.y },
      data,
      draggable: true,
      selectable: true
    }
  })

  const ids = new Set(events.map(event => event.id))
  const nextEdges: Edge[] = dependencies.value
    .filter(dependency => ids.has(dependency.prerequisite.id) && ids.has(dependency.dependent.id))
    .map(dependency => {
      const active = selected != null &&
        (dependency.prerequisite.id === selected || dependency.dependent.id === selected)
      const dimmed = selected != null && !active
      return {
        id: `edge-${dependency.prerequisite.id}-${dependency.dependent.id}`,
        source: String(dependency.prerequisite.id),
        target: String(dependency.dependent.id),
        type: 'default',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color: active ? markerHighlight.value : markerColor.value
        },
        style: edgeStyle(active, dimmed),
        selectable: false,
        updatable: false
      }
    })

  nodes.value = nextNodes
  edges.value = nextEdges
}

function positionArray(positions: Map<number, GraphPoint>) {
  return [...positions.entries()].map(([eventId, point]) => ({ eventId, x: point.x, y: point.y }))
}

async function persistLayout(positions: Map<number, GraphPoint>, quiet: boolean) {
  if (!eventsStore.graphPersistenceSupported) return
  const day = calendarStore.focusedDate
  try {
    await eventsStore.saveTaskPositions(day, positionArray(positions))
  } catch (error) {
    if (!quiet) {
      message.error(error instanceof Error ? error.message : 'Could not save the graph layout')
    }
  }
}

function syncFlow(saveMissing = true) {
  if (layouting) return
  layouting = true
  try {
    const events = dayEvents.value
    if (!events.length) {
      nodes.value = []
      edges.value = []
      return
    }
    const saved = savedPositions()
    const result = graphPositionsFrom(events, dependencies.value, saved)
    buildFlow(result.positions)
    if (saveMissing && result.missing) void persistLayout(result.positions, true)
  } finally {
    layouting = false
  }
}

async function fitView() {
  await nextTick()
  if (!canvasReady.value || !nodes.value.length) return
  await flow.fitView({ padding: 0.2 })
}

async function fitOnce() {
  const day = calendarStore.focusedDate
  if (fittedDay === day || !nodes.value.length) return
  fittedDay = day
  await fitView()
}

async function autoLayout() {
  const events = dayEvents.value
  if (!events.length) return
  const positions = layoutTaskGraph(events, dependencies.value)
  buildFlow(positions)
  await persistLayout(positions, false)
  message.success('Layout updated')
  await fitView()
}

function onViewportChange(viewport: ViewportTransform) {
  zoom.value = viewport.zoom
}

function openEvent(calendarEvent: CalendarEvent) {
  eventsStore.selectedTaskId = calendarEvent.id
  emit('edit', calendarEvent)
}

function onNodeClick({ node }: NodeMouseEvent) {
  const calendarEvent = eventById.value.get(Number(node.id))
  if (calendarEvent) openEvent(calendarEvent)
}

function onPaneClick() {
  eventsStore.selectedTaskId = null
}

const canvas = ref<HTMLElement | null>(null)
let nodeDrag: { id: number; day: string; phase: EventPhase; viewport: ViewportTransform; cancelled: boolean } | null = null
const hoverDock = ref<WorkspaceDrop | null>(null)

function dropHit(event: NodeDragEvent['event']) {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  return point && document.elementFromPoint(point.clientX, point.clientY)
}

function setHoverDock(target: WorkspaceDrop | null) {
  if (hoverDock.value === target) return
  hoverDock.value = target
  emit('dock-hover', target)
}

function onNodeDragStart({ node }: NodeDragEvent) {
  const task = eventById.value.get(Number(node?.id))
  if (!task || props.suspended) return
  nodeDrag = { id: task.id, phase: task.phase, day: calendarStore.focusedDate, viewport: flow.getViewport(), cancelled: false }
  emit('task-drag', true)
}

function onNodeDrag({ event }: NodeDragEvent) {
  if (nodeDrag && !nodeDrag.cancelled) setHoverDock(workspaceDropTarget(dropHit(event) ?? null))
}

function cancelNodeDrag() {
  if (!nodeDrag || nodeDrag.cancelled) return
  nodeDrag.cancelled = true
  setHoverDock(null)
  emit('task-drag', false)
}

function onDragKey(event: KeyboardEvent) {
  if (nodeDrag && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelNodeDrag()
  }
}

async function onNodeDragStop({ node, event }: NodeDragEvent) {
  const drag = nodeDrag
  if (!drag) return
  nodeDrag = null
  const hit = dropHit(event) ?? null
  const dock = workspaceDropTarget(hit)
  setHoverDock(null)
  if (!drag.cancelled) emit('task-drag', false)
  const { id: eventId, day, phase } = drag
  const valid = !drag.cancelled && !props.suspended && !event.type.endsWith('cancel') &&
    day === calendarStore.focusedDate && Number(node?.id) === eventId && eventById.value.get(eventId)?.phase === phase
  if (!valid || dock || !canvas.value?.contains(hit)) {
    // A dock drop only changes collection membership. Restore the saved geometry even if the move fails.
    syncFlow(false)
    if (day === calendarStore.focusedDate) void flow.setViewport(drag.viewport)
    if (valid && dock) emit('dock-drop', dock, eventId)
    return
  }
  try {
    await eventsStore.saveTaskPositions(day, [{
      eventId,
      x: node.position.x,
      y: node.position.y
    }])
  } catch (error) {
    message.error(error instanceof Error ? error.message : 'Could not save the node position')
  }
}

async function onConnect(connection: Connection) {
  const prerequisiteId = Number(connection.source)
  const dependentId = Number(connection.target)
  if (!prerequisiteId || !dependentId || prerequisiteId === dependentId) return
  try {
    await eventsStore.addTaskDependency(prerequisiteId, dependentId)
    message.success('Prerequisite added')
  } catch (error) {
    message.error(error instanceof Error ? error.message : 'Could not add the prerequisite')
  }
}

function onCanvasInit() {
  canvasReady.value = true
  void nextTick().then(fitOnce)
}

function onRestored() {
  void fitView()
}
defineExpose({ onRestored })

watch(
  [dayEvents, dependencies, selectedId, () => eventsStore.graph.positions, () => themeStore.isDark],
  () => {
    syncFlow()
    void nextTick().then(fitOnce)
  },
  { immediate: true }
)

watch(() => calendarStore.focusedDate, () => {
  cancelNodeDrag()
  fittedDay = ''
  zoom.value = 1
})
watch(() => props.suspended, suspended => { if (suspended) cancelNodeDrag() })
onMounted(() => {
  window.addEventListener('keydown', onDragKey, true)
  window.addEventListener('blur', cancelNodeDrag)
})
onBeforeUnmount(() => {
  cancelNodeDrag()
  window.removeEventListener('keydown', onDragKey, true)
  window.removeEventListener('blur', cancelNodeDrag)
})
</script>

<template>
  <section ref="canvas" class="graph-view" aria-label="Task dependency graph">
    <VueFlow
      id="catendar-graph"
      v-model:nodes="nodes"
      v-model:edges="edges"
      class="graph-canvas"
      :min-zoom="0.4"
      :max-zoom="1.6"
      :fit-view-on-init="false"
      :nodes-draggable="eventsStore.graphPersistenceSupported"
      :nodes-connectable="true"
      :elements-selectable="true"
      :edges-updatable="false"
      :zoom-on-double-click="false"
      :pan-on-scroll="false"
      @init="onCanvasInit"
      @viewport-change="onViewportChange"
      @node-click="onNodeClick"
      @node-drag-start="onNodeDragStart"
      @node-drag="onNodeDrag"
      @node-drag-stop="onNodeDragStop"
      @pane-click="onPaneClick"
      @connect="onConnect"
    >
      <template #node-task="nodeProps">
        <TaskNode :data="nodeProps.data" @open="openEvent" />
      </template>
      <Background pattern-color="var(--border-soft)" :gap="18" :size="1" />
    </VueFlow>

    <GraphToolbar
      :zoom="zoom"
      :disabled="!dayEvents.length"
      @layout="autoLayout"
      @fit="fitView"
    />

    <p v-if="!dayEvents.length" class="graph-empty">No tasks for this day</p>

  </section>
</template>

<style scoped>
.graph-view {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  background: var(--bg-primary);
}

.graph-canvas {
  width: 100%;
  height: 100%;
}

.graph-canvas :deep(.vue-flow__node) {
  padding: 0;
  border: 0;
  background: transparent;
  font-family: var(--font-body);
}

.graph-canvas :deep(.vue-flow__node:focus-visible) {
  outline: none;
}

.graph-canvas :deep(.vue-flow__edge-path) {
  transition: stroke 180ms ease, opacity 180ms ease;
}

.graph-canvas :deep(.vue-flow__arrowhead) {
  transition: fill 180ms ease, stroke 180ms ease;
}

.graph-canvas :deep(.vue-flow__attribution) {
  display: none;
}

.graph-empty {
  position: absolute;
  top: 50%;
  left: 50%;
  width: min(300px, calc(100% - 32px));
  margin: 0;
  padding: 20px;
  border: 1px dashed var(--border-soft);
  border-radius: 10px;
  background: var(--bg-elevated);
  color: var(--text-tertiary);
  font-size: 12.5px;
  text-align: center;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .graph-canvas :deep(.vue-flow__edge-path),
  .graph-canvas :deep(.vue-flow__arrowhead) {
    transition: none;
  }
}
</style>
