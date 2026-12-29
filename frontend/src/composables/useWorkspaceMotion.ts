import { nextTick, onScopeDispose, watch, type Ref } from 'vue'
import { useCalendarStore } from '@/stores/calendar'
import { capture, flight } from './workspaceFlight'

type DayView = 'board' | 'graph'

function scrollNodes(view: HTMLElement) {
  return [view, ...view.querySelectorAll<HTMLElement>('.card-list, .priority-scroll')]
}

function restoreScroll(view: HTMLElement, offsets?: number[]) {
  if (!offsets) return
  scrollNodes(view).forEach((node, i) => {
    if (offsets[i]) node.scrollTop = offsets[i]
  })
}

export function useWorkspaceMotion(area: Ref<HTMLElement | null>, disabled: () => boolean) {
  const calendar = useCalendarStore()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let active: ReturnType<typeof flight> | undefined
  let gesture: { start: DayView, progress: number } | undefined
  let positions: Partial<Record<DayView, number[]>> = {}
  let settle: ReturnType<typeof setTimeout>
  let deadline: ReturnType<typeof setTimeout>
  let generation = 0

  function dispose() {
    clearTimeout(deadline)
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
      else if (active && Number(active.players[0].currentTime) >= active.duration) clear()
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
    } else if (event instanceof WheelEvent && event.ctrlKey) adjust(event, event.deltaY / 95)
    else if (active) clear()
  }

  watch(() => calendar.viewMode, async (view, previous) => {
    const root = area.value
    const source = root?.querySelector<HTMLElement>('.workspace-view')
    if (!root || !source || view === 'month' || previous === 'month') {
      positions = {}
      clear()
      return
    }
    // A second click or a cancelled pinch retraces the currently visible pose.
    const outward = active?.outward ?? (view === 'graph')
    const backward = outward !== (view === 'graph')
    const time = active ? Number(active.players[0].currentTime) : 0
    if (active) {
      gesture = undefined
      clearTimeout(settle)
      dispose()
    }
    const ticket = ++generation
    positions[previous] = scrollNodes(source).map(el => el.scrollTop)
    const from = reduced.matches ? null : capture(source)
    if (from?.marks.size) root.setAttribute('data-workspace-motion', '')
    await nextTick()
    if (ticket !== generation) return
    const target = root.querySelector<HTMLElement>('.workspace-view')
    if (!target) { clear(); return }
    restoreScroll(target, positions[view])
    if (!from?.marks.size || (backward && time <= 0)) { clear(); return }
    const to = capture(target)
    if (![...from.marks.keys()].some(id => to.marks.has(id))) { clear(); return }
    active = flight(root, from, to, outward)
    restoreScroll(source, positions[previous])
    for (const a of active.players) {
      if (backward) a.playbackRate = -1
      if (gesture) {
        a.pause()
        a.currentTime = gesture.progress * active.duration
      } else if (time || backward) a.currentTime = time
    }
    active.players[0].onfinish = () => {
      if (ticket === generation && !gesture) clear()
    }
    if (!gesture) play()
  })
  watch(() => calendar.focusedDate, () => { positions = {}; clear() })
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
