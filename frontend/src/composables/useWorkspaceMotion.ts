import { nextTick, onScopeDispose, watch, type Ref } from 'vue'
import { useEventsStore } from '@/stores/events'
import { useCalendarStore, type CalendarView } from '@/stores/calendar'
import { connectMonth } from './monthFlight'
import { isLowPower } from './usePowerMode'
import { capture, connectDayViews, createFlight, type Flight } from './workspaceFlight'

type DayView = 'board' | 'graph'

function scrollNodes(view: HTMLElement) {
  return [view, ...view.querySelectorAll<HTMLElement>('.card-list, .priority-scroll, .calendar-scroll')]
}

function restoreScroll(view: HTMLElement, offsets?: [number, number][]) {
  if (!offsets) return
  scrollNodes(view).forEach((node, i) => {
    const offset = offsets[i]
    if (offset && (offset[0] || offset[1])) node.scrollTo(...offset)
  })
}

export function useWorkspaceMotion(area: Ref<HTMLElement | null>, disabled: () => boolean) {
  const calendar = useCalendarStore()
  const events = useEventsStore()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let active: Flight | undefined
  let pair: CalendarView | 'day'
  let stopWaiting: (() => void) | undefined
  let gesture: { start: DayView, progress: number } | undefined
  let positions: Partial<Record<CalendarView, [number, number][]>> = {}
  let settle: ReturnType<typeof setTimeout>
  let deadline: ReturnType<typeof setTimeout>
  let generation = 0

  function dispose() {
    clearTimeout(deadline)
    stopWaiting?.()
    stopWaiting = undefined
    active?.dispose()
    active = undefined
  }
  function clear() {
    generation++
    dispose()
    gesture = undefined
    clearTimeout(settle)
    area.value?.removeAttribute('data-workspace-motion')
  }
  function play() {
    if (!active) return
    for (const a of active.players) a.play()
    // Presentation can stop in a background WKWebView.
    deadline = setTimeout(clear, active.duration + 160)
  }

  // Chromium sends trackpad pinch as ctrl+wheel, WebKit uses gesture events.
  function adjust(event: Event, delta: number) {
    const view = calendar.viewMode
    if (disabled() || view === 'month' || !(event.target instanceof Element) ||
        !event.target.closest('.board, .priority-view') ||
        event.target.closest('input,textarea,.orbit-detail,.orbit-controls')) return
    if (!gesture) {
      if (active || (view === 'board' ? delta <= 0 : delta >= 0)) return
      gesture = { start: view, progress: 0 }
    }
    event.preventDefault()
    const { start } = gesture
    const destination = start === 'board' ? 'graph' : 'board'
    gesture.progress = Math.min(1, Math.max(0, gesture.progress + (start === 'board' ? delta : -delta)))
    if (view === start && gesture.progress >= .12 && !reduced.matches) calendar.setView(destination)
    if (active) for (const a of active.players) a.currentTime = gesture.progress * active.duration
    clearTimeout(settle)
    settle = setTimeout(() => {
      const target = (gesture?.progress ?? 0) >= .32 ? destination : start
      gesture = undefined
      if (calendar.viewMode !== target) calendar.setView(target)
      else if (active && Number(active.players[0]?.currentTime) >= active.duration) clear()
      else play()
    }, 140)
  }
  let lastScale = 1
  function pinch(event: Event) {
    if (event.type === 'gesturestart') {
      lastScale = 1
    } else if (event.type === 'gesturechange') {
      const scale = (event as Event & { scale: number }).scale
      adjust(event, (lastScale - scale) * 2.2)
      lastScale = scale
    } else if (event instanceof WheelEvent && event.ctrlKey && calendar.viewMode !== 'month') {
      adjust(event, event.deltaY / 95)
    } else if (active) clear()
  }

  // A month boundary changes data scope. Wait for Vue's post-render graph
  // positioning as well as the records, with a fixed limit on a slow read.
  function waitForData(view: CalendarView, date: string) {
    const pending = () => events.loading || (view === 'graph' && events.graph.day !== date && !events.error)
    if (!pending()) return
    return new Promise<void>(resolve => {
      const finish = () => {
        stop()
        clearTimeout(timeout)
        stopWaiting = undefined
        resolve()
      }
      const stop = watch(pending, busy => { if (!busy) finish() }, { flush: 'post' })
      const timeout = setTimeout(finish, 135)
      stopWaiting = finish
    })
  }

  watch([() => calendar.viewMode, () => calendar.focusedDate], async ([view, date], [previous, before]) => {
    if (date !== before) { positions = {}; clear() }
    if (view === previous) return
    const root = area.value
    const source = root?.querySelector<HTMLElement>('.workspace-view')
    if (!root || !source) { clear(); return }

    const ticket = ++generation
    const route = view === 'month' ? previous : previous === 'month' ? view : 'day'
    const month = route !== 'day'
    const forward = month ? view === 'month' : view === 'graph'
    const continuing = route === pair ? active : undefined
    const outward = continuing?.outward ?? forward
    const backward = outward !== forward
    const time = Number(continuing?.players[0]?.currentTime ?? 0)
    if (active || month) {
      gesture = undefined
      clearTimeout(settle)
    }
    if (!stopWaiting) positions[previous] = scrollNodes(source).map(el => [el.scrollLeft, el.scrollTop])

    // A second click can arrive before a single task has loaded. Keep the
    // last painted workspace until we have something to replace it with.
    if (active && (!active.players.length || (month && continuing))) {
      const trip = active
      stopWaiting?.()
      clearTimeout(deadline)
      await nextTick()
      if (ticket !== generation) return
      const target = root.querySelector<HTMLElement>('.workspace-view')
      if (!target) { clear(); return }
      const atEndpoint = backward ? time <= 0 : time >= trip.duration
      if (trip.players.length) {
        trip.holdDestination(source)
        restoreScroll(source, positions[previous])
        for (const a of trip.players) {
          if (atEndpoint) a.pause()
          a.playbackRate = backward ? -1 : 1
          a.currentTime = time
        }
        if (!atEndpoint) play()
      }
      await waitForData(view, date)
      if (ticket !== generation) return
      restoreScroll(target, positions[view])
      const clock = trip.players[0]
      if (!clock || atEndpoint || clock.playState === 'finished') clear()
      else clock.onfinish = () => { if (ticket === generation) clear() }
      return
    }

    dispose()
    const from = reduced.matches ? null : capture(source)
    if (from && (month || from.marks.size)) root.setAttribute('data-workspace-motion', '')
    await nextTick()
    if (ticket !== generation) return
    const target = root.querySelector<HTMLElement>('.workspace-view')
    if (!target) { clear(); return }
    if (!from || (!month && !from.marks.size) || (backward && time <= 0)) {
      restoreScroll(target, positions[view])
      clear()
      return
    }

    pair = route
    const duration = route === 'graph' ? (outward ? 670 : 610)
      : route === 'board' ? (outward ? 600 : 540) : (outward ? 610 : 510)
    // Reversals must retrace the same path even if the power source changes.
    const trip = createFlight(root, source, outward, duration, continuing?.saving ?? isLowPower())
    active = trip
    restoreScroll(source, positions[previous])
    if (month) await waitForData(view, date)
    if (ticket !== generation) return
    restoreScroll(target, positions[view])
    const to = capture(target)
    if (month) connectMonth(trip, from, to, date)
    else if ([...from.marks.keys()].some(id => to.marks.has(id))) connectDayViews(trip, from, to)
    else { clear(); return }

    for (const a of trip.players) {
      if (backward) a.playbackRate = -1
      if (gesture) {
        a.pause()
        a.currentTime = gesture.progress * trip.duration
      } else if (time || backward) a.currentTime = time
    }
    trip.players[0].onfinish = () => {
      if (ticket === generation && !gesture) clear()
    }
    if (!gesture) play()
  })
  reduced.addEventListener('change', clear)
  window.addEventListener('resize', clear)
  function interrupt(event: Event) {
    if (active && event.target instanceof Node && area.value?.contains(event.target)) clear()
  }
  document.addEventListener('pointerdown', interrupt, true)
  document.addEventListener('keydown', interrupt, true)
  onScopeDispose(() => {
    clear()
    reduced.removeEventListener('change', clear)
    window.removeEventListener('resize', clear)
    document.removeEventListener('pointerdown', interrupt, true)
    document.removeEventListener('keydown', interrupt, true)
  })
  return pinch
}
