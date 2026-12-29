import { nextTick, onScopeDispose, watch, type Ref } from 'vue'
import { useCalendarStore } from '@/stores/calendar'

function capture(area: HTMLElement, board: boolean) {
  const bounds = area.getBoundingClientRect()
  const pieces = new Map<string, { box: DOMRect, node: HTMLElement, color: string, ink: string, title: string }>()
  for (const item of area.querySelectorAll<HTMLElement>(board ? 'article[data-task-id]' : '[data-orbit-task]')) {
    const node = board ? item : item.querySelector<HTMLElement>('.orbit-planet')!
    const box = node.getBoundingClientRect()
    if (box.bottom < bounds.top || box.top > bounds.bottom || !box.width || !box.height) continue
    if (board) {
      const list = item.closest('.card-list')!.getBoundingClientRect()
      if (box.bottom < list.top || box.top > list.bottom) continue
    }
    const style = getComputedStyle(item)
    pieces.set((item.dataset.taskId ?? item.dataset.orbitTask)!, {
      box, node, color: board ? style.backgroundColor : style.getPropertyValue('--task-color'),
      ink: style.color, title: item.querySelector('.edit-title')?.textContent?.trim() ?? ''
    })
  }
  return pieces
}

// Match by persistent task ID. Use a short-lived presentation layer, so lifetimes
// of the real Board, graph input handlers and focus controls never depend on rAF.
export function useWorkspaceMotion(area: Ref<HTMLElement | null>, disabled: () => boolean) {
  const calendar = useCalendarStore()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let stop: (() => void) | undefined
  let scrub: number | null = null
  let startView: 'board' | 'graph' | undefined
  let reverting = false
  let players: Animation[] = []
  let settle: ReturnType<typeof setTimeout>
  let deadline: ReturnType<typeof setTimeout>
  function clear() {
    stop?.()
    stop = undefined
    players = []
    scrub = null
    startView = undefined
    clearTimeout(settle)
    clearTimeout(deadline)
  }

  // Chromium sends trackpad pinch as ctrl+wheel, WebKit also uses gesture
  // events. Keep a dead zone for light touches and let the user back out.
  function adjust(event: Event, delta: number) {
    const view = calendar.viewMode
    if (disabled() || view === 'month' || !(event.target instanceof Element) ||
        !event.target.closest('.board, .priority-view') ||
        event.target.closest('input,textarea,.orbit-detail,.orbit-controls')) return
    if (scrub === null) {
      if (players.length || (view === 'board' ? delta <= 0 : delta >= 0)) return
      startView = view
      scrub = 0
    }
    event.preventDefault()
    const origin = startView!
    const destination = origin === 'board' ? 'graph' : 'board'
    scrub = Math.min(1, Math.max(0, scrub + (origin === 'board' ? delta : -delta)))
    if (view === origin && scrub >= .12 && !reduced.matches) calendar.setView(destination)
    for (const animation of players) animation.currentTime = scrub * 680
    clearTimeout(deadline)
    clearTimeout(settle)
    settle = setTimeout(() => {
      const commit = (scrub ?? 0) >= .32
      scrub = null
      startView = undefined
      if (!commit && calendar.viewMode !== origin) {
        reverting = true
        calendar.setView(origin)
      } else if (commit && calendar.viewMode === origin) {
        calendar.setView(destination)
      }
      for (const animation of players) animation.play()
      deadline = setTimeout(clear, 800)
    }, 160)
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
  }

  watch(() => calendar.viewMode, async (view, previous, cleanup) => {
    if (reverting) { reverting = false; return }
    const root = area.value
    if (!root || reduced.matches || view === 'month' || previous === 'month') return
    const toGraph = view === 'graph'
    const from = capture(root, toGraph)
    if (!from.size) return
    let current = true
    cleanup(() => {
      current = false
      if (stop) clear()
    })
    await nextTick()
    if (!current) return
    const to = capture(root, !toGraph)
    const layer = document.createElement('div')
    layer.className = 'task-flight'
    layer.setAttribute('aria-hidden', 'true')
    const animations: Animation[] = []
    const play = (element: HTMLElement, keys: Keyframe[], reverse = !toGraph) => {
      const a = element.animate(keys, { duration: 680, fill: 'both', direction: reverse ? 'reverse' : 'normal' })
      if (scrub !== null) { a.pause(); a.currentTime = scrub * 680 }
      animations.push(a)
    }
    for (const [id, first] of from) {
      const last = to.get(id)
      if (!last) continue
      const [card, globe] = toGraph ? [first, last] : [last, first]
      const a = card.box, b = globe.box
      const item = document.createElement('div')
      const name = document.createElement('span')
      const surface = globe.node.querySelector('canvas')!
      const image = surface.cloneNode() as HTMLCanvasElement
      image.getContext('2d')?.drawImage(surface, 0, 0)
      name.textContent = card.title
      name.style.color = card.ink
      item.append(image, name)
      layer.append(item)
      const x = a.x + a.width/2, y = a.y + a.height/2
      const dx = b.x + b.width/2 - x, dy = b.y + b.height/2 - y
      const size = Math.max(32, b.width)
      const bend = (Number(id) % 2 ? -1 : 1) * Math.min(45, Math.abs(dy) * .2)
      const frame = (offset: number, distance: number, w: number, h: number, radius: number, color: string) => ({
        offset, width: w + 'px', height: h + 'px', borderRadius: radius + 'px', backgroundColor: color,
        transform: 'translate(' + (x + dx * distance + bend * Math.sin(distance * Math.PI)) + 'px,' +
          (y + dy * distance - Math.sin(distance * Math.PI) * 30) + 'px) translate(-50%, -50%)'
      })
      play(item, [
        frame(0, 0, a.width, a.height, 9, card.color),
        frame(.11, 0, a.width, a.height, 9, card.color),
        frame(.32, .09, a.width * .51, Math.min(a.height, 56), 25, card.color),
        frame(.5, .39, size, size, size, globe.color),
        frame(.79, .94, b.width, b.height, size, globe.color),
        frame(.93, 1, b.width, b.height, size, globe.color),
        frame(1, 1, b.width, b.height, size, globe.color)
      ])
      play(image, [{ opacity: 0 }, { opacity: 0, offset: .39 }, { opacity: 1, offset: .56 }])
      play(name, [{ opacity: 1 }, { opacity: 0, offset: .27 }, { opacity: 0 }])
      const target = toGraph ? last.node.parentElement! : last.node
      play(target, [{ opacity: 0 }, { opacity: 0, offset: .81 }, { opacity: 1 }], false)
    }
    if (!layer.childElementCount) return
    const shade = document.createElement('div')
    shade.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:#0d1422'
    if (!toGraph) {
      root.prepend(shade)
      play(shade, [{ opacity: 1 }, { opacity: 0 }], false)
    }
    root.append(layer)
    const workspace = root.querySelector<HTMLElement>('.workspace-view')!
    play(workspace, [{ opacity: 0 }, { opacity: 0, offset: .09 }, { opacity: 1, offset: .84 }], false)
    play(layer, [{ opacity: 1 }, { opacity: 1, offset: .85 }, { opacity: 0 }], false)
    players = animations
    const finish = () => {
      shade.remove()
      layer.remove()
      for (const animation of animations) animation.cancel()
    }
    stop = finish
    // WebKit can suspend presentation on background windows.
    if (scrub === null) deadline = setTimeout(clear, 800)
    const last = animations[animations.length - 1]
    last.onfinish = () => { if (stop === finish) clear() }
  })
  watch(() => calendar.focusedDate, clear)
  onScopeDispose(clear)
  return pinch
}
