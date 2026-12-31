<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { isLowPower } from '@/composables/usePowerMode'
import type { OrbitView } from '@/types'
import { workspaceDropTarget, type WorkspaceDrop } from '@/utils/workspaceDrop'
import { dependencyChain, homeCamera, lanes, layoutKanbanOrbit, phaseLabel } from './kanbanOrbit'
import { createOrbitScene } from './orbitScene'
import { flowStops } from './orbitLight'
import { resolveOrbitAppearance, resolveOrbitOptions } from './orbitView'
import type { OrbitOptions, PriorityGraphEdge, PriorityGraphNode, PriorityPhase } from './priorityOrbitLayout'
import EmptyOrbit from './EmptyOrbit.vue'
import SkyField from './SkyField.vue'
import OrbitTaskInspector from './OrbitTaskInspector.vue'

const props = withDefaults(defineProps<{
  nodes: readonly PriorityGraphNode[]
  edges: readonly PriorityGraphEdge[]
  selectedId: number | null
  options?: Partial<OrbitOptions>
  day?: string
  light?: boolean
  loading?: boolean
  view?: OrbitView
  suspendOrbit?: boolean
  editable?: boolean
  canMoveTask?: (id: number) => boolean
}>(), { day: '' })
const autoOrbit = defineModel<boolean>('autoOrbit', { default: true })
const selfSpin = defineModel<boolean>('selfSpin', { default: true })
const emit = defineEmits<{
  activate: [id: number]
  dismiss: []
  edit: [id: number]
  'task-drag': [active: boolean]
  'dock-hover': [target: WorkspaceDrop | null]
  'dock-drop': [target: WorkspaceDrop, id: number]
  'move-task': [id: number, phase: PriorityPhase]
  'reorder-task': [id: number, phase: PriorityPhase, beforeId: number]
}>()

const stage = ref<HTMLElement | null>(null)
const focusFrame = ref<HTMLElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const optionsOpen = ref(false)
function focusOptions() { trigger.value?.focus({ preventScroll: true }) }
defineExpose({ focusOptions })
const uid = 'kanban-orbit-' + Math.random().toString(36).slice(2)
const appearance = computed(() => resolveOrbitAppearance(props.day, props.view?.palette, props.light))
const options = computed(() => ({ ...resolveOrbitOptions(props.nodes, props.view?.layout),
  innerRadius: 85, rankSpacing: 44, startAngle: .12, camera: homeCamera, ...props.options }))
const wide = ref(false)
// Changing power mode while reading a graph must not rearrange its planets.
const layout = computed(() => layoutKanbanOrbit(props.nodes, props.edges, options.value, isLowPower() ? 24 : undefined))
const model = computed(() => {
  const system = layout.value
  if (!wide.value) return system
  // Resizing a planet must not run the force simulation again.
  const counts = lanes.map(() => 0)
  for (const p of system.planets) counts[p.lane]++
  const planets = system.planets.map(p => ({ ...p, size: p.size * (1 + Math.max(0, 1 - counts[p.lane] / 9)) }))
  const byId = new Map(planets.map(p => [p.task.id, p]))
  const routes = system.routes.map(r => ({ ...r, source: byId.get(r.prerequisiteId)!, target: byId.get(r.dependentId)! }))
  return { ...system, planets, byId, routes }
})
const selected = computed(() => props.selectedId === null ? undefined : model.value.byId.get(props.selectedId)?.task)
const chain = computed(() => selected.value ? dependencyChain(selected.value.id, model.value.routes) : undefined)
const before = computed(() => model.value.routes.filter(e => e.dependentId === selected.value?.id).map(e => e.source.task))
const after = computed(() => model.value.routes.filter(e => e.prerequisiteId === selected.value?.id).map(e => e.target.task))
const reduced = ref(false), orbitOptIn = ref(false), spinOptIn = ref(false)
const legacyPaused = computed(() => props.view?.motion?.revolutionSec == null && props.view?.motion?.arcDeg === 0)
const orbitOn = computed(() => autoOrbit.value && (orbitOptIn.value || (!reduced.value && !legacyPaused.value)))
const spinOn = computed(() => selfSpin.value && (!reduced.value || spinOptIn.value))
const periodScale = computed(() => (props.view?.motion?.revolutionSec ?? (props.view?.motion?.periodSec ?? 36) * 5) / 180)
let camera = { ...options.value.camera }
let overviewCamera: typeof camera | undefined
let focusBounds = { x: 0, y: 0, width: 0, height: 0 }
let scene: ReturnType<typeof createOrbitScene> | undefined
let cameraDirty = false, switching = false
let orbitElapsed = 0, spinElapsed = 0, frame = 0, last: number | undefined, visible = false
let drag: { id: number; x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null

type Planet = ReturnType<typeof layoutKanbanOrbit>['planets'][number]
interface PlanetHold {
  pointer: number
  planet: Planet
  day: string
  order: number[]
  x: number
  y: number
  button: HTMLButtonElement
}
let held: PlanetHold | null = null
let suppressClick: number | null = null
const draggingPlanet = ref<Planet>()
const dropPhase = ref<PriorityPhase>()
const rankTarget = ref<PriorityGraphNode>()
const dragPreview = ref<HTMLElement | null>(null)
const dropZones = ref<HTMLElement | null>(null)
let hoveredDock: WorkspaceDrop | null = null
let scrollFrame = 0
let lastPointer = { x: 0, y: 0 }

function paint() {
  cameraDirty = false
  scene?.project(camera, orbitElapsed, periodScale.value, props.selectedId, isLowPower())
  if (selected.value || scene?.transitioning()) updateFocus()
}
function measureFrame() {
  if (!stage.value || !focusFrame.value) return
  const field = stage.value.getBoundingClientRect()
  const frame = focusFrame.value.getBoundingClientRect()
  focusBounds = { x: frame.left - field.left, y: frame.top - field.top, width: frame.width, height: frame.height }
}
function updateFocus() {
  scene?.setFocus(selected.value?.id ?? null, chain.value?.tasks, focusBounds, reduced.value)
}
let width = 0, height = 0
function measureStage() {
  width = stage.value!.clientWidth
  height = stage.value!.clientHeight
  const next = width >= 980 && height >= 500
  if (next === wide.value) return false
  // Vue flushes the new sizes and bindScene before nextTick. Do not bake a
  // fleet of small textures first or the transition will capture stale bounds.
  wide.value = next
  return true
}
function resize() {
  if (!scene || !stage.value) return
  const oldWidth = width, oldHeight = height
  if (measureStage()) return
  if (width !== oldWidth || height !== oldHeight) {
    scene.resize(model.value, options.value.viewportPaddingScale, width, height)
    if (selected.value) measureFrame()
    paint()
    syncMotion()
  } else if (selected.value) {
    measureFrame()
    updateFocus()
    syncMotion()
  }
}
function drawFrame(now: number) {
  const elapsed = last === undefined ? 0 : Math.max(0, now - last)
  last = now
  const presentingChain = !!selected.value || scene?.transitioning()
  const saving = isLowPower()
  const deferSpin = saving && (held || drag || cameraDirty || scene?.transferring())
  const orbiting = !switching && !presentingChain && !held && orbitOn.value
  if (orbiting) orbitElapsed += elapsed
  if (orbiting || cameraDirty) paint()
  if (scene?.transitioning()) scene.advanceFocus(elapsed)
  if (scene?.transferring()) scene.advanceTransfers(elapsed, reduced.value)
  if (!switching && !presentingChain && spinOn.value && !deferSpin) {
    spinElapsed += elapsed
    scene?.spin(spinElapsed, saving)
  }
  if (!switching && !reduced.value) scene?.flow(elapsed, chain.value?.routes)
  frame = 0
  syncMotion()
}
let flowTimer = 0
function syncMotion() {
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = 0 }
  if (scene && visible && !document.hidden && !props.suspendOrbit && model.value.planets.length) {
    const moving = !switching && !selected.value && (orbitOn.value || spinOn.value)
    const active = cameraDirty || scene.transitioning() || scene.transferring() || moving
    const wait = active || switching || reduced.value ? Infinity : scene.nextLight(chain.value?.routes)
    if (active || wait < 34) {
      if (!frame) frame = requestAnimationFrame(drawFrame)
      return
    }
    // On a static view the dependency packets can be dormant for seconds.
    // Wake at the next packet, or sooner if an interaction calls syncMotion.
    if (Number.isFinite(wait)) {
      flowTimer = window.setTimeout(() => {
        flowTimer = 0
        scene?.flow(wait, chain.value?.routes)
        syncMotion()
      }, wait)
    }
  }
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  last = undefined
}
let dropOrigin: { id: number, x: number, y: number } | undefined
function bindScene() {
  if (!scene || !stage.value || measureStage()) return
  if (held && model.value.byId.get(held.planet.task.id)?.task.phase !== held.planet.task.phase) cancelTaskDrag()
  scene.bind(model.value, reduced.value ? undefined : dropOrigin)
  dropOrigin = undefined
  scene.spin(spinElapsed)
  scene.resize(model.value, options.value.viewportPaddingScale, width, height)
  if (selected.value) measureFrame()
  paint()
  scene.advanceTransfers(0, reduced.value)
  syncMotion()
}
watch(model, bindScene, { flush: 'post' })
watch([selected, orbitOn, spinOn, periodScale, reduced, () => props.suspendOrbit], ([task], [previous]) => {
  if (task && !previous) overviewCamera = { ...camera }
  if (!task && previous && overviewCamera) {
    camera = overviewCamera
    overviewCamera = undefined
  }
  if (task) measureFrame()
  paint()
  if (!task) updateFocus()
  syncMotion()
}, { flush: 'post' })
watch(() => props.day, () => { overviewCamera = undefined; orbitElapsed = 0; spinElapsed = 0; camera = { ...options.value.camera }; paint() })
watch(() => props.options?.camera, () => { camera = { ...options.value.camera }; paint() })
function toggleOrbit() { const enabled = !orbitOn.value; orbitOptIn.value = enabled; autoOrbit.value = enabled }
function toggleSpin() { const enabled = !spinOn.value; spinOptIn.value = enabled; selfSpin.value = enabled }
function closeOptions() { optionsOpen.value = false; focusOptions() }
function resetCamera() { camera = { ...options.value.camera }; paint() }
function outside(event: PointerEvent | FocusEvent) {
  const target = event instanceof FocusEvent ? event.relatedTarget : event.target
  if (target instanceof Node && !menu.value?.contains(target)) optionsOpen.value = false
}
function dismiss() {
  if (!selected.value || props.suspendOrbit) return
  emit('dismiss')
  stage.value?.focus({ preventScroll: true })
}
function leaveInspector(element: Element, done: () => void) {
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
  if (reduced.value) { done(); return }
  element.classList.add('inspector-leaving')
  // Detach on time even when WebKit pauses animation frames in an inactive window.
  const timer = setTimeout(done, 230)
  element.addEventListener('animationend', event => {
    if (event.target === element) { clearTimeout(timer); done() }
  }, { once: true })
}
function escape(event: KeyboardEvent) {
  if (!optionsOpen.value && (!selected.value || props.suspendOrbit)) return
  event.stopPropagation(); event.preventDefault()
  if (optionsOpen.value) closeOptions()
  else dismiss()
}
function cameraKeys(event: KeyboardEvent) {
  if (menu.value?.contains(event.target as Node)) return
  const dx = event.key === 'ArrowLeft' ? -.12 : event.key === 'ArrowRight' ? .12 : 0
  const dy = event.key === 'ArrowUp' ? -.1 : event.key === 'ArrowDown' ? .1 : 0
  if (!dx && !dy && event.key !== 'Home') return
  event.preventDefault()
  if (event.key === 'Home') resetCamera()
  else setCamera(camera.yaw + dx, camera.pitch + dy)
}
function setCamera(yaw: number, pitch: number) {
  camera = { yaw: Math.max(-.62, Math.min(.62, yaw)), pitch: Math.max(.35, Math.min(1.07, pitch)) }
  // A trackpad can report several positions before WebKit presents the next frame.
  cameraDirty = true
  syncMotion()
}
function down(event: PointerEvent) {
  if (held || drag || !event.isPrimary || event.button !== 0 || (event.target as Element).closest('button,.orbit-controls')) return
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, ...camera, moved: false }
  stage.value?.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  drag.moved = true
  setCamera(drag.yaw + dx * .009, drag.pitch + dy * .007)
}
function up(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const click = !drag.moved && event.type === 'pointerup'
  drag = null
  if (click) dismiss()
}
function canDrag(id: number) {
  return !props.suspendOrbit && !!props.canMoveTask?.(id)
}
function holdPlanet(event: PointerEvent, planet: Planet) {
  if (drag || held || event.button !== 0 || !event.isPrimary) return
  suppressClick = null
  if (!canDrag(planet.task.id)) return
  const button = event.currentTarget as HTMLButtonElement
  const order = phaseOrder(planet.task.phase)
  held = { pointer: event.pointerId, planet, order, day: props.day, x: event.clientX, y: event.clientY, button }
  // Keeping capture on the button preserves native click, keyboard focus and touch activation.
  button.focus({ preventScroll: true })
  button.setPointerCapture(event.pointerId)
}
function phaseOrder(phase: PriorityPhase) {
  return props.nodes.filter(task => task.phase === phase).sort((a, b) => a.priority - b.priority).map(task => task.id)
}
function dragTarget(x: number, y: number) {
  const hit = document.elementFromPoint(x, y)
  const dock = workspaceDropTarget(hit)
  if (dock) return { dock }
  if (!hit || !stage.value?.contains(hit) || hit.closest('.orbit-controls')) return
  // These zones share the three stage divisions and stack with them at narrow widths.
  for (const zone of dropZones.value?.children ?? []) {
    const rect = zone.getBoundingClientRect()
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      const phase = (zone as HTMLElement).dataset.phase as PriorityPhase
      const button = hit.closest<HTMLElement>('[data-orbit-task]')
      const task = button && model.value.byId.get(Number(button.dataset.orbitTask))?.task
      const source = held?.planet.task
      const sameLane = task && source && task.phase === phase && source.phase === phase && source.id !== task.id
      return { phase, task: sameLane ? task : undefined }
    }
  }
}
function updatePreview(x: number, y: number) {
  lastPointer = { x, y }
  const rect = stage.value!.getBoundingClientRect()
  if (dragPreview.value) dragPreview.value.style.transform = `translate3d(${x - rect.left}px,${y - rect.top}px,0)`
  const target = dragTarget(x, y)
  setDockHover(target?.dock ?? null)
  dropPhase.value = target?.phase
  rankTarget.value = target?.task
}
function setDockHover(target: WorkspaceDrop | null) {
  if (target === hoveredDock) return
  hoveredDock = target
  emit('dock-hover', target)
}
// A vertically stacked graph can be taller than the window.
function scrollWhileDragging() {
  scrollFrame = 0
  const viewport = stage.value?.closest<HTMLElement>('.priority-scroll')
  if (hoveredDock || !draggingPlanet.value || !viewport || viewport.scrollHeight <= viewport.clientHeight) return
  const { x, y } = lastPointer
  const rect = viewport.getBoundingClientRect()
  if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return
  const edge = 40
  const delta = Math.max(0, y - rect.bottom + edge) - Math.max(0, rect.top + edge - y)
  const before = viewport.scrollTop
  viewport.scrollTop += Math.sign(delta) * Math.ceil(Math.abs(delta) / 4)
  if (before !== viewport.scrollTop) {
    updatePreview(x, y)
    scrollFrame = requestAnimationFrame(scrollWhileDragging)
  }
}
function movePlanet(event: PointerEvent) {
  if (!held || event.pointerId !== held.pointer) return
  if (!draggingPlanet.value) {
    if (Math.hypot(event.clientX - held.x, event.clientY - held.y) < 6) return
    if (!canDrag(held.planet.task.id)) { cancelTaskDrag(); return }
    draggingPlanet.value = held.planet
    emit('task-drag', true)
    suppressClick = held.planet.task.id
    if (selected.value) dismiss()
  }
  updatePreview(event.clientX, event.clientY)
  if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollWhileDragging)
}
function clearTaskDrag() {
  const current = held
  held = null
  if (draggingPlanet.value) emit('task-drag', false)
  setDockHover(null)
  draggingPlanet.value = undefined
  dropPhase.value = undefined
  rankTarget.value = undefined
  cancelAnimationFrame(scrollFrame)
  scrollFrame = 0
  if (current?.button.hasPointerCapture(current.pointer)) current.button.releasePointerCapture(current.pointer)
}
function cancelDragOnEscape(event: KeyboardEvent) {
  if (!held || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  cancelTaskDrag()
}
function cancelTaskDrag() {
  if (held) suppressClick = held.planet.task.id
  clearTaskDrag()
}
function releasePlanet(event: PointerEvent) {
  if (!held || event.pointerId !== held.pointer) return
  if (event.type !== 'pointerup') { cancelTaskDrag(); return }
  const { planet, day, order } = held
  const target = draggingPlanet.value && dragTarget(event.clientX, event.clientY)
  clearTaskDrag()
  const { id, phase } = planet.task
  if (!target || props.day !== day || !canDrag(id) || model.value.byId.get(id)?.task.phase !== phase) return
  if (target.dock) {
    emit('dock-drop', target.dock, id)
    return
  }
  if (target.phase !== phase) {
    const rect = stage.value!.getBoundingClientRect()
    dropOrigin = { id, x: event.clientX - rect.x, y: event.clientY - rect.y }
    emit('move-task', id, target.phase)
    return
  }
  if (!target.task) return
  const current = phaseOrder(phase)
  if (current.length !== order.length || current.some((value, index) => value !== order[index])) return
  const from = order.indexOf(id), to = order.indexOf(target.task.id)
  if (from < 0 || to < 0 || from === to) return
  // Moving down takes the target's place after it; moving up inserts before it.
  emit('reorder-task', id, phase, from < to ? order[to + 1] ?? 0 : order[to])
}
function clickPlanet(event: MouseEvent, id: number) {
  if (event.detail && suppressClick === id) { suppressClick = null; return }
  if (props.selectedId === id) dismiss()
  else emit('activate', id)
}
watch([() => props.day, () => props.suspendOrbit], cancelTaskDrag)
function label(task: PriorityGraphNode) {
  return phaseLabel(task.phase) + '，优先级 ' + task.priority + '：' + task.title + (task.blocked ? '，阻塞 ' + task.blocked : '')
}
let cleanup: (() => void) | undefined
onMounted(() => {
  scene = createOrbitScene(stage.value!)
  const workspace = stage.value!.closest('.calendar-area')
  // During a view change the overlay flies to the measured planet centers.
  // Resume from the same pose, excluding all time spent waiting for handoff.
  const motion = new MutationObserver(() => {
    switching = !!workspace?.hasAttribute('data-workspace-motion')
    syncMotion()
  })
  if (workspace) {
    switching = workspace.hasAttribute('data-workspace-motion')
    motion.observe(workspace, { attributes: true, attributeFilter: ['data-workspace-motion'] })
  }
  const dimensions = new ResizeObserver(resize)
  const intersection = new IntersectionObserver(([e]) => { visible = e.isIntersecting; syncMotion() })
  const preference = matchMedia('(prefers-reduced-motion: reduce)')
  const onPreference = () => { reduced.value = preference.matches; orbitOptIn.value = false; spinOptIn.value = false; syncMotion() }
  const onScroll = (event: Event) => {
    if (!selected.value || !(event.target instanceof Node) || !event.target.contains(stage.value)) return
    measureFrame()
    updateFocus()
    syncMotion()
  }
  dimensions.observe(stage.value!); dimensions.observe(focusFrame.value!); intersection.observe(stage.value!)
  document.addEventListener('scroll', onScroll, true)
  preference.addEventListener('change', onPreference)
  document.addEventListener('visibilitychange', syncMotion)
  document.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', cancelDragOnEscape, true)
  window.addEventListener('blur', cancelTaskDrag)
  onPreference(); bindScene()
  cleanup = () => {
    cancelTaskDrag()
    window.removeEventListener('keydown', cancelDragOnEscape, true)
    window.removeEventListener('blur', cancelTaskDrag)
    motion.disconnect()
    dimensions.disconnect(); intersection.disconnect()
    document.removeEventListener('scroll', onScroll, true)
    preference.removeEventListener('change', onPreference)
    document.removeEventListener('visibilitychange', syncMotion)
    document.removeEventListener('pointerdown', outside, true)
    clearTimeout(flowTimer)
    cancelAnimationFrame(frame)
    scene?.dispose()
    scene = undefined
  }
})
onUnmounted(() => cleanup?.())
</script>

<template>
  <section class="priority-orbit" :class="{ 'pale-sky': appearance.style['--orbit-color-scheme'] === 'light' }" aria-label="三维任务星图" :style="appearance.style"
    :data-orbit-palette="appearance.name" :data-orbit-spacing="view?.layout?.spacing ?? 'balanced'" @keydown.esc.exact="escape">
    <p :id="uid + '-help'" hidden>星球绕各自的看板阶段公转。越大、越靠近轴心的任务越优先。流光由前置任务流向后续任务。点选星球聚焦整条依赖链，点击空白或按 Esc 返回全景。<template v-if="canMoveTask">拖到另一个阶段可移动任务，拖到同阶段的另一颗星球可调整优先级。</template></p>
    <div class="orbit-body" :class="{ 'has-detail': selected }">
      <div class="orbit-field-shell">
        <div ref="stage" class="orbit-stage" tabindex="0" role="group" aria-label="三个阶段的三维轨道"
          :aria-describedby="uid + '-help'" :class="{ 'is-empty': !nodes.length }"
          @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up" @keydown="cameraKeys">
          <div ref="menu" class="orbit-controls" @focusout="outside" @pointerdown.stop @keydown.esc.exact="escape">
            <button ref="trigger" type="button" class="orbit-options-trigger" aria-label="星图选项" title="星图选项"
              :aria-expanded="optionsOpen" :aria-controls="optionsOpen ? uid + '-options' : undefined" @click="optionsOpen = !optionsOpen">
              <svg viewBox="0 0 20 20" aria-hidden="true"><ellipse cx="10" cy="10" rx="8" ry="4" transform="rotate(-35 10 10)" fill="none" stroke="currentColor"/><circle cx="10" cy="10" r="2"/></svg>
            </button>
            <div v-if="optionsOpen" :id="uid + '-options'" class="orbit-options" role="group" aria-label="星图选项">
              <button type="button" :aria-pressed="orbitOn" @click="toggleOrbit">行星公转</button>
              <button type="button" :aria-pressed="spinOn" @click="toggleSpin">行星自转</button>
              <button type="button" @click="resetCamera(); closeOptions()">复位视角</button>
              <slot name="controls" />
            </div>
          </div>
          <SkyField :day="day" />
          <svg class="orbit-lines orbit-guide" aria-hidden="true">
            <g class="orbit-tracks">
              <path v-for="p in model.planets.filter(p => p.task.priority <= 6)" :key="p.task.id"
                :data-track="p.task.id" />
            </g>
            <line v-for="lane in lanes.slice(1)" :key="lane.id" class="orbit-divider"/>
          </svg>
          <svg class="orbit-lines orbit-routes" aria-hidden="true">
            <defs>
              <template v-for="(edge, i) in model.routes" :key="edge.key">
                <linearGradient x1="0" y1="0" x2="1" y2="0" :id="uid + '-ink-' + i" :data-ink="edge.key" gradientUnits="userSpaceOnUse">
                  <stop class="orbit-gradient-stop" offset="0" :style="{ '--endpoint-color': edge.source.color }"/>
                  <stop class="orbit-gradient-stop" offset="1" :style="{ '--endpoint-color': edge.target.color }"/>
                </linearGradient>
                <linearGradient x1="0" y1="0" x2="1" y2="0" :id="uid + '-glow-' + i" :data-glow="edge.key" gradientUnits="userSpaceOnUse">
                  <stop v-for="[at, alpha] in flowStops" :key="at" class="orbit-flow-stop" :offset="at" :stop-opacity="alpha"/>
                </linearGradient>
              </template>
            </defs>
            <g v-for="(edge, i) in model.routes" :key="edge.key" class="orbit-route" :data-route="edge.key" :data-related="chain?.routes.has(edge.key)">
              <path class="orbit-edge" :stroke="'url(#' + uid + '-ink-' + i + ')'"/>
              <path class="orbit-travel" stroke-opacity="0" :stroke="'url(#' + uid + '-glow-' + i + ')'"/>
            </g>
          </svg>
          <div class="orbit-axes" aria-hidden="true">
            <span v-for="lane in lanes" :key="lane.id" class="orbit-phase">{{ lane.axis }}</span>
          </div>
          <div ref="dropZones" class="orbit-drop-zones" aria-hidden="true">
            <div v-for="lane in lanes" :key="lane.id" :data-phase="lane.id"
              :class="{ 'is-target': dropPhase === lane.id && draggingPlanet?.task.phase !== lane.id }" />
          </div>
          <div class="orbit-objects">
            <button v-for="p in model.planets" :key="p.task.id" type="button" class="orbit-object"
              :data-orbit-task="p.task.id" :data-phase="p.task.phase" :data-blocked="p.task.blocked > 0"
              :data-related="chain?.tasks.has(p.task.id)" :inert="chain && !chain.tasks.has(p.task.id)"
              :style="{ '--planet-size': p.size + 'px', '--task-color': p.color }"
              :aria-label="label(p.task)" :aria-pressed="selectedId === p.task.id" :aria-expanded="selectedId === p.task.id"
              :aria-controls="selectedId === p.task.id ? uid + '-detail' : undefined"
              :class="{ 'can-drag': canDrag(p.task.id), 'is-dragging': draggingPlanet?.task.id === p.task.id, 'rank-target': rankTarget?.id === p.task.id }"
              @pointerdown="holdPlanet($event, p)" @pointermove="movePlanet" @pointerup="releasePlanet"
              @pointercancel="releasePlanet" @lostpointercapture="releasePlanet" @click="clickPlanet($event, p.task.id)">
              <span class="orbit-planet" aria-hidden="true"><canvas class="orbit-surface"/>
                <span v-if="p.task.priority <= 3 && p.task.id % 4 === 0" class="planet-ring" />
              </span>
              <span class="orbit-label">{{ p.task.title }}</span>
            </button>
          </div>
          <div ref="dragPreview" v-show="draggingPlanet" class="orbit-drag-preview" aria-hidden="true">
            <template v-if="draggingPlanet">
              <span class="orbit-planet" :style="{ '--planet-size': draggingPlanet.size + 'px', '--task-color': draggingPlanet.color }" />
              <span v-if="rankTarget" class="orbit-drop-name">优先级 {{ rankTarget.priority }}</span>
              <span v-else-if="dropPhase && dropPhase !== draggingPlanet.task.phase" class="orbit-drop-name">{{ phaseLabel(dropPhase) }}</span>
            </template>
          </div>
          <EmptyOrbit v-if="!loading && !nodes.length" :day="day" :motion="orbitOn && !suspendOrbit" />
        </div>
      </div>
      <div class="orbit-overlay">
        <div ref="focusFrame" class="orbit-focus-frame" aria-hidden="true" />
        <Transition :css="false" @leave="leaveInspector">
          <OrbitTaskInspector v-if="selected" class="orbit-inspector" :id="uid + '-detail'" :task="selected" :phase-label="phaseLabel(selected.phase)"
            :prerequisites="before" :dependents="after" :editable="editable"
            @close="dismiss" @navigate="emit('activate', $event)" @edit="emit('edit', $event)" />
        </Transition>
      </div>
    </div>
  </section>
</template>

<style scoped>
.priority-orbit {
  --orbit-stage-height: var(--workspace-orbit-height, clamp(360px, 53vw, 500px));

  container-type: inline-size;
  overflow: clip;
  width: 100%;
  min-width: 0;
  background: var(--orbit-bg);
  color: var(--orbit-ink);
  color-scheme: var(--orbit-color-scheme);
}
.orbit-controls {
  position: absolute;
  inset: 10px 12px auto auto;
  z-index: 5;
}
.orbit-options-trigger, .orbit-options :deep(button) {
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--orbit-muted);
  font: inherit;
  cursor: pointer;
}
.orbit-options-trigger {
  display: grid;
  width: 30px;
  height: 30px;
  padding: 0;
  place-items: center;
}
.orbit-options-trigger svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
.orbit-options-trigger:hover,
.orbit-options-trigger[aria-expanded='true'],
.orbit-options :deep(button:hover),
.orbit-controls :deep(button:focus-visible) {
  background: var(--orbit-hover);
  color: var(--orbit-ink);
}
.orbit-options {
  position: absolute;
  inset: calc(100% + 4px) 0 auto auto;
  width: 132px;
  padding: 4px;
  border: 1px solid var(--orbit-border);
  border-radius: 7px;
  background: var(--orbit-panel);
  cursor: default;
}
.orbit-options :deep(button) {
  display: flex;
  width: 100%;
  min-height: 32px;
  align-items: center;
  justify-content: space-between;
  padding: 5px 9px;
  font-size: 12px;
  text-align: start;
}
.orbit-options button[aria-pressed='true']::after {
  width: 8px;
  height: 4px;
  border: solid var(--orbit-accent);
  border-width: 0 0 1.5px 1.5px;
  content: '';
  transform: translateY(-1px) rotate(-45deg);
}
.orbit-body {
  --detail-width: clamp(216px, 26cqi, 284px);
  --sheet-height: min(37%, 220px);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}
.orbit-field-shell, .orbit-overlay { grid-area: 1 / 1; }
.orbit-overlay {
  position: sticky; top: 0; align-self: start; z-index: 3;
  height: min(100%, var(--orbit-stage-height), 100dvh); pointer-events: none;
}
.orbit-focus-frame { position: absolute; inset: 0 0 var(--sheet-height); }
.orbit-inspector {
  position: absolute; inset: auto 0 0; height: var(--sheet-height);
  pointer-events: auto; box-shadow: 0 -8px 24px rgb(0 0 0 / 9%);
}
@container (min-width: 720px) {
  .orbit-focus-frame { inset: 0 var(--detail-width) 0 0; }
  .orbit-inspector {
    inset: 0 0 0 auto; width: var(--detail-width); height: auto;
    box-shadow: -8px 0 24px rgb(0 0 0 / 9%);
  }
  .has-detail .orbit-controls { transform: translateX(calc(-1 * var(--detail-width))); }
}
.orbit-stage {
  isolation: isolate;
  position: relative;
  height: var(--orbit-stage-height);
  min-width: 0;
  overflow: hidden;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
  cursor: grab;
  background: var(--orbit-bg);
}
.orbit-stage.is-empty { height: var(--workspace-orbit-height, 176px); cursor: default; }
.orbit-stage:active { cursor: grabbing; }
.orbit-stage:focus-visible, .orbit-controls :deep(button:focus-visible) {
  outline: 1px solid var(--orbit-accent);
  outline-offset: -2px;
}
.orbit-field-shell { min-width: 0; container: orbit-field / inline-size; }
@container orbit-field (max-width: 529.99px) {
  .orbit-stage:not(.is-empty) { height: max(822px, var(--orbit-stage-height)); }
}
.orbit-lines, .orbit-axes, .orbit-objects { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.orbit-axes { z-index: 2; }
.orbit-objects { z-index: 1; }
.orbit-phase {
  position: absolute; transform: translate(-50%, -50%);
  font: 600 10px/1.25 var(--font-display, sans-serif);
  letter-spacing: .16em; text-transform: uppercase;
  color: var(--orbit-muted); white-space: nowrap;
}
.orbit-stage.is-empty .orbit-axes, .orbit-stage.is-empty .orbit-lines { visibility: hidden; }
.pale-sky .sky-field { opacity: .75; }
.orbit-tracks { fill: none; stroke-width: .85; }
.orbit-tracks path { stroke: var(--orbit-ink); opacity: .125; }
.has-detail .orbit-tracks { opacity: 0; }
.has-detail .sky-field { opacity: .45; }
.orbit-divider { stroke: var(--orbit-muted); opacity: .025; }
.orbit-lines { transform: translateZ(0); }
.has-detail :is(.orbit-axes, .orbit-divider) { opacity: 0; }
.orbit-gradient-stop { stop-color: color-mix(in oklab, var(--endpoint-color) 69%, var(--orbit-ink)); }
.orbit-flow-stop { stop-color: var(--orbit-ink); }
.orbit-edge, .orbit-travel { fill: none; stroke-linecap: round; }
.orbit-edge { stroke-width: 1; opacity: .38; }
.orbit-travel { stroke-width: 2; opacity: .32; }
.orbit-route[data-related="true"] .orbit-edge { stroke-width: 1.4; opacity: .59; }
.orbit-route[data-related="false"] .orbit-edge { opacity: 0; }
.orbit-route[data-related="true"] .orbit-travel { opacity: .46; }
.orbit-route[data-related="false"] .orbit-travel { display: none; }
.orbit-object {
  --label-gap: max(15px, calc(var(--planet-size) / 2 + 5px));
  position: absolute; top: 0; left: 0; display: grid; place-items: center;
  width: max(24px, var(--planet-size)); height: max(24px, var(--planet-size));
  margin: 0; padding: 0; border: 0; background: transparent; color: var(--orbit-ink);
  font: inherit; pointer-events: auto; cursor: pointer;
}
.orbit-object.can-drag { cursor: grab; touch-action: none; }
.orbit-object.is-dragging { opacity: .32; cursor: grabbing; pointer-events: none; }
.orbit-object.rank-target .orbit-planet { outline: 1px solid var(--orbit-accent); outline-offset: 4px; }
.orbit-drop-zones {
  position: absolute; inset: 0; display: grid; grid-template-columns: repeat(3, 1fr); pointer-events: none;
}
@container orbit-field (max-width: 529.99px) {
  .orbit-drop-zones { grid-template: repeat(3, 1fr) / 1fr; }
}
.orbit-drop-zones .is-target {
  background: color-mix(in srgb, var(--orbit-accent) 7%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--orbit-accent) 22%, transparent);
}
.orbit-drag-preview {
  position: absolute; top: 0; left: 0; pointer-events: none; z-index: 4; width: 0; height: 0;
}
.orbit-drag-preview .orbit-planet { transform: translate(-50%, -50%); }
.orbit-drop-name {
  position: absolute; top: 19px; left: 0; transform: translateX(-50%); white-space: nowrap;
  border-radius: 4px; padding: 2px 6px; background: var(--orbit-panel); color: var(--orbit-ink);
  font: 500 12px/1.4 var(--font-body, sans-serif);
}
.orbit-object:focus-visible { outline: 1px solid var(--orbit-accent); outline-offset: 5px; border-radius: 50%; }
.orbit-planet {
  position: relative; display: block; width: var(--planet-size); height: var(--planet-size); border-radius: 50%;
  background: radial-gradient(circle at 32% 26%, color-mix(in oklab, var(--task-color) 32%, white), var(--task-color) 45%, color-mix(in oklab, var(--task-color) 35%, var(--orbit-bg)));
  box-shadow: 0 2px 4px rgb(0 0 0 / 9%);
}
.orbit-surface { display: block; width: 100%; height: 100%; border-radius: 50%; pointer-events: none; }
.orbit-object[data-blocked="true"] .orbit-planet::before {
  content: ''; position: absolute; inset: -4px; border-radius: 50%; opacity: .7;
  border: 1px dotted color-mix(in oklab, var(--task-color) 80%, var(--orbit-ink));
}
.orbit-object[data-related="true"] .orbit-planet { box-shadow: 0 4px 12px rgb(0 0 0 / 12%); }
.orbit-object[data-related="false"] { pointer-events: none; opacity: .045; }
.orbit-object[data-related="false"] .orbit-label { opacity: 0; }
.orbit-object[data-related="true"] .orbit-label { opacity: .87; }
.orbit-planet::after {
  content: ''; position: absolute; inset: -1.5px; border-radius: 50%; opacity: 0;
  border: 1px solid color-mix(in srgb, var(--task-color) 70%, transparent);
}
.orbit-object[aria-pressed="true"] .orbit-planet::after,
.orbit-object:hover .orbit-planet::after { opacity: .8; inset: -5px; }
.orbit-object[aria-pressed="true"] .orbit-planet::before { opacity: 0; }
.orbit-label {
  position: absolute; left: 50%; top: calc(50% + var(--label-gap)); width: max-content; max-width: var(--label-max);
  transform: translateX(-50%);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none;
  font: 500 12px/1.4 var(--font-body, sans-serif); opacity: .92;
  text-shadow: 0 0 3px var(--orbit-bg);
}
.orbit-object[data-related="false"] { color: var(--orbit-muted); }
.orbit-object[aria-pressed="true"] .orbit-label { opacity: 1; font-size: 14px; font-weight: 500; }
@media (pointer: coarse) {
  .orbit-object { width: 44px; height: 44px; --label-gap: 24px; }
  .orbit-options-trigger { width: 44px; height: 44px; }
  .orbit-options :deep(button) { min-height: 44px; }
}
@media (prefers-reduced-motion: no-preference) {
  .orbit-tracks, .orbit-object, .orbit-axes, .orbit-divider { transition: opacity 290ms ease; }
  .orbit-planet::before, .orbit-planet::after { transition: opacity 240ms ease; }
  .orbit-controls { transition: transform 380ms cubic-bezier(.22,.78,.22,1); }
  .orbit-inspector { --sheet-shift: 0, 24px; }
  .orbit-inspector { animation: orbit-inspector-in 360ms cubic-bezier(.2,.78,.2,1) both; }
  .orbit-inspector.inspector-leaving { animation: orbit-inspector-out 230ms ease-in both; pointer-events: none; }
  @keyframes orbit-inspector-in { from { opacity: .2; transform: translate(var(--sheet-shift)); } }
  @keyframes orbit-inspector-out { to { opacity: 0; transform: translate(var(--sheet-shift)); } }
  @container (min-width: 720px) { .orbit-inspector { --sheet-shift: 28px, 0; } }
  .orbit-options { animation: orbit-options-in var(--motion-fast, 120ms) var(--ease-out, ease-out); }
  .orbit-planet, .orbit-edge, .orbit-label { transition: opacity var(--motion-fast, 120ms) ease-out; }
  .orbit-options-trigger, .orbit-options :deep(button) { transition: background-color var(--motion-fast, 120ms) ease-out; }
  @keyframes orbit-options-in { from { opacity: .75; transform: translateY(-3px); } }
}
@media (prefers-reduced-motion: reduce) {
  /* Even a .01ms transition can keep the previous hit box until WebKit's
     next frame. A second drag needs the reordered positions immediately. */
  .orbit-object, .orbit-planet, .orbit-label { transition-property: none; }
  .orbit-travel { display: none; }
}
</style>
