<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { addDays, addMonths, format, isSameDay, isSameMonth } from 'date-fns'
import { useCalendarStore } from '@/stores/calendar'

const props = defineProps<{ disabled: boolean }>()
const calendar = useCalendarStore()
const monthly = computed(() => calendar.viewMode === 'month')
const spacing = ref(48)
const trigger = ref<HTMLElement>()
const ruler = ref<HTMLElement>()
const open = ref(false)
const position = ref({ '--anchor': '', top: '' })
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
let delay: ReturnType<typeof setTimeout>
let preview: ReturnType<typeof setTimeout>
let pinned = false

// Keep the graduation strip continuous through DST, month ends and year boundaries.
// Always measure from the original date, even after live previews update the store.
const gesture = shallowRef<{
  id: number
  surface: HTMLElement
  origin: Date
  startX: number
  x: number
  time: number
  velocity: number
  moved: boolean
}>()
const offset = ref(0)
const steps = computed(() => Math.round(offset.value))
const shift = (date: Date, amount: number) => (monthly.value ? addMonths : addDays)(date, amount)
const center = computed(() => gesture.value ? shift(gesture.value.origin, steps.value) : calendar.currentDate)
const label = computed(() => format(center.value, monthly.value ? 'MMMM yyyy' : 'EEE, MMM d'))
const ticks = computed(() => Array.from({ length: 19 }, (_, i) => {
  const index = i - 9
  const date = shift(center.value, index)
  const boundary = !monthly.value && date.getDate() === 1
  return {
    index, date, boundary,
    label: format(date, monthly.value ? 'MMMM yyyy' : 'EEEE, MMMM d, yyyy'),
    current: (monthly.value ? isSameMonth : isSameDay)(date, calendar.today),
    caption: format(date, monthly.value ? 'yyyy' : boundary ? 'MMM' : 'EEE'),
    value: format(date, monthly.value ? 'MMM' : 'd')
  }
}))

function select(date: Date) {
  if (!isSameDay(date, calendar.currentDate)) calendar.goToDate(format(date, 'yyyy-MM-dd'))
}

function show() {
  clearTimeout(delay)
  if (!trigger.value || props.disabled || open.value) return
  // Keep complete ticks at both edges, including the 360 px Mac window.
  const width = Math.min(624, window.innerWidth - 24)
  const pairs = Math.floor(width / (monthly.value ? 112 : 96))
  spacing.value = Math.round(width / (1 + 2 * pairs))
  const box = trigger.value.getBoundingClientRect()
  const bottom = trigger.value.closest('header')!.getBoundingClientRect().bottom
  position.value = { '--anchor': box.left + box.width / 2 + 'px', top: bottom + 4 + 'px' }
  open.value = true
}

function close() {
  clearTimeout(delay)
  clearTimeout(preview)
  const held = gesture.value
  gesture.value = undefined
  if (held) {
    if (held.surface.hasPointerCapture(held.id)) held.surface.releasePointerCapture(held.id)
    select(held.origin)
  }
  offset.value = 0
  pinned = false
  open.value = false
}

function enter(event: PointerEvent) {
  clearTimeout(delay)
  if (!open.value && event.pointerType === 'mouse' && !event.buttons) delay = setTimeout(show, 270)
}
function leave() {
  clearTimeout(delay)
  if (!pinned && !gesture.value) delay = setTimeout(close, 190)
}
function toggle() {
  if (pinned) return close()
  show()
  pinned = open.value
}

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || gesture.value || props.disabled) return
  show()
  const surface = event.currentTarget as HTMLElement
  surface.setPointerCapture(event.pointerId)
  gesture.value = {
    id: event.pointerId, surface, origin: calendar.currentDate, startX: event.clientX,
    x: event.clientX, time: event.timeStamp, velocity: 0, moved: false
  }
}

function move(event: PointerEvent) {
  const held = gesture.value
  if (!held || held.id !== event.pointerId) return
  const dx = held.startX - event.clientX
  if (!held.moved && Math.abs(dx) < 4) return
  held.moved = true
  const elapsed = Math.max(1, event.timeStamp - held.time)
  held.velocity = (elapsed > 90 ? 0 : held.velocity * .55) + .45 * (held.x - event.clientX) / elapsed
  held.x = event.clientX
  held.time = event.timeStamp
  const previous = steps.value
  offset.value = dx / spacing.value
  if (previous !== steps.value) {
    clearTimeout(preview)
    preview = setTimeout(() => select(center.value), 115)
  }
}

function release(event: PointerEvent) {
  const held = gesture.value
  if (!held || held.id !== event.pointerId) return
  clearTimeout(preview)
  gesture.value = undefined
  if (!held.moved && held.surface === trigger.value) return toggle()
  if (held.moved) {
    const speed = reduce.matches || event.timeStamp - held.time > 70 ? 0 : held.velocity
    const aligned = Math.abs(offset.value - steps.value) < .15
    const coast = aligned || Math.abs(speed) < .45 ? 0 : Math.max(-1, Math.min(1, speed * 44 / spacing.value))
    select(shift(held.origin, Math.round(offset.value + coast)))
    offset.value = 0
  } else {
    const box = held.surface.getBoundingClientRect()
    select(shift(held.origin, Math.round((event.clientX - box.left - box.width / 2) / spacing.value)))
  }
  pinned = false
  delay = setTimeout(close, 480)
}

const pointer = { pointerenter: enter, pointerleave: leave, pointerdown: start, pointermove: move,
  pointerup: release, lostpointercapture: () => { if (gesture.value) close() } }

function outside(event: Event) {
  if (event.target instanceof Node && !trigger.value?.contains(event.target) && !ruler.value?.contains(event.target)) close()
}

// Handle the active ruler before the app's capture-phase board shortcuts.
function keydown(event: KeyboardEvent) {
  if (props.disabled || event.isComposing) return
  if (open.value && event.key === 'Escape') {
    close()
  } else if (event.target === trigger.value && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey &&
    (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    show()
    pinned = true
    if (!gesture.value) select(shift(calendar.currentDate, event.key === 'ArrowLeft' ? -1 : 1))
  } else {
    if (open.value && event.key !== 'Enter' && event.key !== ' ') close()
    return
  }
  event.preventDefault()
  event.stopImmediatePropagation()
}

watch([() => calendar.viewMode, () => props.disabled], close)
watch(open, (visible, _, cleanup) => {
  if (!visible) return
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('focusin', outside)
  window.addEventListener('blur', close)
  window.addEventListener('resize', close)
  cleanup(() => {
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('focusin', outside)
    window.removeEventListener('blur', close)
    window.removeEventListener('resize', close)
  })
})
onMounted(() => window.addEventListener('keydown', keydown, true))
onBeforeUnmount(() => {
  close()
  window.removeEventListener('keydown', keydown, true)
})
</script>

<template>
  <h1 class="calendar-label" :aria-live="gesture ? 'off' : 'polite'">
    <span ref="trigger" class="date-handle" role="button" :tabindex="disabled ? -1 : 0"
      :aria-disabled="disabled" :aria-expanded="open" :aria-controls="open ? 'date-ruler' : undefined"
      aria-description="Drag horizontally or use the arrow keys to change the date."
      :class="{ held: gesture }" v-on="pointer"
      @keydown.enter.prevent="toggle" @keydown.space.prevent="toggle"
      @click="!$event.detail && toggle()">{{ label }}</span>
    <Teleport to="body">
      <Transition name="ruler">
        <div v-if="open" id="date-ruler" ref="ruler" role="group" :aria-label="monthly ? 'Months' : 'Dates'"
          :style="{ ...position, '--step': spacing + 'px' }" class="date-ruler" :class="{ held: gesture }"
          v-on="pointer" @pointerdown.prevent>
          <div class="graduations">
            <button v-for="tick in ticks" :key="tick.label" type="button" tabindex="-1"
              :style="{ transform: 'translateX(' + (tick.index + steps - offset) * spacing + 'px)' }"
              :aria-label="tick.label"
              :aria-current="tick.current ? 'date' : undefined" :aria-pressed="tick.index === 0"
              :class="{ boundary: tick.boundary }" @click="!$event.detail && select(tick.date)">
              <small>{{ tick.caption }}</small>{{ tick.value }}
            </button>
          </div>
          <div class="needle" aria-hidden="true" />
        </div>
      </Transition>
    </Teleport>
  </h1>
</template>

<style scoped>
.date-handle, .date-ruler {
  --wails-draggable: no-drag;
  -webkit-app-region: no-drag;
  -webkit-user-select: none;
  user-select: none;
  touch-action: none;
  cursor: grab;
  font-variant-numeric: tabular-nums;
}
.date-handle {
  position: relative;
  display: block;
  padding: 5px 0;
  border-radius: 6px;
  transition: color var(--motion-fast);
}
.date-handle::after {
  position: absolute;
  content: '';
  width: 23px;
  height: 3px;
  bottom: -1px;
  left: calc(50% - 11px);
  background: repeating-linear-gradient(to right, currentColor 0 1px, transparent 1px 5px);
  opacity: .34;
}
.date-handle[aria-disabled="true"] { cursor: default; }
.date-handle:focus-visible { outline: 2px solid var(--focus-ring); }
.date-handle[aria-expanded="true"], .date-handle[aria-disabled="false"]:hover { color: var(--primary-color); }
.held { cursor: grabbing; }

.date-ruler {
  --width: min(624px, 100vw - 24px);
  position: fixed;
  z-index: 100;
  left: clamp(calc(var(--width) / 2 + 12px), var(--anchor), calc(100vw - var(--width) / 2 - 12px));
  width: var(--width);
  height: 78px;
  margin-left: calc(var(--width) / -2);
  border: 1px solid var(--border-strong);
  border-radius: 15px;
  background: linear-gradient(var(--bg-elevated), var(--bg-toolbar) 72%, var(--bg-secondary));
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 10%), 0 10px 32px rgb(20 13 48 / 14%), 0 2px 4px rgb(20 13 48 / 7%);
}
.graduations {
  position: absolute;
  inset: 0;
  overflow: hidden;
  --edge: linear-gradient(to right, transparent, #000 9% 91%, transparent);
  -webkit-mask-image: var(--edge);
  mask-image: var(--edge);
}
.graduations button {
  position: absolute;
  left: 50%;
  top: 0;
  width: var(--step);
  height: 100%;
  margin-left: calc(var(--step) / -2);
  padding: 0 0 13px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  cursor: inherit;
  font: 550 16px/1.2 var(--font-display);
  font-variant-numeric: tabular-nums;
}
.graduations button::before, .graduations button::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 9px;
  background:
    linear-gradient(var(--border-strong), var(--border-strong)) left bottom / 1px 9px no-repeat,
    repeating-linear-gradient(to right, var(--border-strong) 0 1px, transparent 1px calc(var(--step) / 8)) left bottom / 100% 5px no-repeat;
}
.graduations button::after {
  left: 50%;
  width: 1px;
  height: 13px;
  background: var(--text-tertiary);
}
.graduations small {
  display: block;
  margin-bottom: 3px;
  color: var(--text-secondary);
  font: 600 10px/1.1 var(--font-body);
  text-transform: uppercase;
  letter-spacing: .055em;
}
.graduations button.boundary small { color: var(--primary-color); }
.graduations button[aria-current]::after { background: var(--primary-color); width: 3px; margin-left: -1px; }
.graduations button[aria-pressed="true"] { font-weight: 650; }
.graduations button[aria-pressed="true"], .graduations button[aria-pressed="true"] small,
.date-ruler:not(.held) button:hover { color: var(--primary-color); }
.needle {
  position: absolute;
  inset: 0 auto 0 50%;
  margin-left: calc(var(--step) / -2);
  width: var(--step);
  pointer-events: none;
  border-inline: 1px solid var(--primary-muted);
  background: linear-gradient(var(--primary-muted), transparent 150%);
}
.needle::after {
  position: absolute;
  content: '';
  bottom: 0;
  left: calc(50% - 5px);
  width: 10px;
  height: 18px;
  background: var(--primary-color);
  clip-path: polygon(50% 0, 59% 72%, 100% 100%, 0 100%, 41% 72%);
}
.ruler-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .date-ruler:not(.held) .graduations button { transition: transform .28s cubic-bezier(.2,.84,.25,1.08), color .14s; }
  .ruler-enter-active, .ruler-leave-active { transition: opacity .14s, transform .19s var(--ease-out); transform-origin: center top; }
  .ruler-enter-from, .ruler-leave-to { opacity: 0; transform: translateY(-5px) scale(.97); }
}
</style>
