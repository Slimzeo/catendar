import { nextTick, onScopeDispose, type Ref } from 'vue'
import { isLowPower } from '@/composables/usePowerMode'

interface Pickup {
  card: HTMLElement
  x: number
  y: number
}

interface Lift {
  id: string
  copy: HTMLElement
  stop: () => void
}

// Keep the native dataTransfer and drop targets. Only the moving image is ours,
// so the cursor can stay attached to exactly the part of the card that was held.
export function useCardLift(board: Ref<HTMLElement | null>) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let pickup: Pickup | undefined
  let lift: Lift | undefined
  let landing: Animation | undefined
  let landingId: string | undefined

  function hold(event: PointerEvent) {
    const card = event.currentTarget
    if (!(card instanceof HTMLElement)) return
    const rect = card.getBoundingClientRect()
    pickup = { card, x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function start(event: DragEvent) {
    landing?.cancel()
    const card = event.currentTarget
    const transfer = event.dataTransfer
    if (!(card instanceof HTMLElement) || !transfer) return
    const { width, height, left, top } = card.getBoundingClientRect()
    // WebKit may suppress the pointerdown immediately following another drag.
    // Its dragstart event still carries the original grab coordinates.
    const x = pickup?.card === card ? pickup.x : Math.min(width, Math.max(0, event.clientX - left))
    const y = pickup?.card === card ? pickup.y : Math.min(height, Math.max(0, event.clientY - top))
    pickup = undefined
    const column = card.closest('.column')
    // Native dragging follows the pointer independently of WebKit's frame clock.
    if (reduced.matches || isLowPower() || !column) {
      transfer.setDragImage(card, x, y)
      return
    }

    // WebKit cancels a drag if its drag image has no renderer on the page.
    const blank = document.createElement('span')
    blank.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 1px; height: 1px; pointer-events: none'
    column.appendChild(blank)
    transfer.setDragImage(blank, 0, 0)

    const copy = card.cloneNode(true) as HTMLElement
    copy.inert = true
    copy.setAttribute('aria-hidden', 'true')
    copy.removeAttribute('data-task-id')
    copy.removeAttribute('aria-current')
    copy.querySelector('.phase-picker')?.remove()
    copy.classList.add('lifted')
    copy.style.width = width + 'px'
    copy.style.transformOrigin = x + 'px ' + y + 'px'
    column.appendChild(copy)

    // The heavier side hangs lower. A quick pull adds torque in the opposite
    // direction, then the pendulum comes to rest even without more drag events.
    const armX = .5 - x / width
    const armY = .5 - y / height
    const rest = armX * 5
    const pitch = -armY * 6
    let px = left, py = top, angle = 0, speed = 0, frame = 0
    let last = performance.now(), moved = last
    function paint() {
      copy.style.transform = `translate3d(${px}px,${py}px,0) perspective(850px) rotate(${angle}deg) rotateX(${pitch}deg) scale(1.024)`
    }
    function render(now: number) {
      const dt = Math.min(0.032, Math.max(0, now - last) / 1000)
      last = now
      speed += ((rest - angle) * 310 - speed * 26) * dt
      angle = Math.max(-6, Math.min(6, angle + speed * dt))
      paint()
      frame = Math.abs(angle - rest) + Math.abs(speed) > .04 ? requestAnimationFrame(render) : 0
    }
    function follow(e: DragEvent) {
      const now = performance.now()
      const dx = e.clientX - x - px, dy = e.clientY - y - py
      if (dx === 0 && dy === 0) return
      const torque = (armY * dx - armX * dy) / Math.max(12, now - moved)
      speed = Math.max(-110, Math.min(110, speed + torque * 64))
      px += dx
      py += dy
      moved = now
      // Native drag sessions can throttle the animation clock in WebKit.
      paint()
      if (!frame) frame = requestAnimationFrame(render)
    }
    render(last)
    document.addEventListener('dragover', follow, true)
    lift = {
      id: card.dataset.taskId!, copy,
      stop() {
        document.removeEventListener('dragover', follow, true)
        cancelAnimationFrame(frame)
        blank.remove()
      }
    }
  }

  function cancel() {
    lift?.stop()
    lift?.copy.remove()
    lift = undefined
  }

  // Vue has placed the task in its new slot by the next tick. Fly the inert
  // copy across list clipping boundaries and fade to the new card's contents.
  async function land() {
    if (!lift) return
    const { id, copy } = lift
    lift.stop()
    lift = undefined
    landingId = id
    await nextTick()
    const card = board.value?.querySelector<HTMLElement>(`article[data-task-id="${id}"]`)
    if (!card || !copy.isConnected || reduced.matches) {
      copy.remove()
      landingId = undefined
      return
    }
    const { left, top } = card.getBoundingClientRect()
    const timing = { duration: 240, easing: 'cubic-bezier(.2,.78,.32,1)' }
    const glide = copy.animate([
      { transform: copy.style.transform, opacity: .94 },
      { transform: `translate3d(${left}px,${top}px,0)`, opacity: 0 }
    ], timing)
    card.animate([{ opacity: .08, scale: '1.025' }, { opacity: 1, scale: '1' }], timing)
    landing = glide
    glide.oncancel = glide.onfinish = () => {
      copy.remove()
      if (landing !== glide) return
      landingId = undefined
      landing = undefined
    }
  }

  onScopeDispose(() => {
    cancel()
    landing?.cancel()
  })
  return { hold, start, cancel, land, isLanding: (id: string) => landingId === id }
}
