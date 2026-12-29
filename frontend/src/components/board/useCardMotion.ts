import { nextTick, onScopeDispose, watch, type Ref } from 'vue'
import type { CalendarEvent, EventPhase } from '@/types'

type Column = { phase: EventPhase; events: CalendarEvent[] }

// Store coordinates in each scrollable list's own space. Scrolling to a focused
// card must not be interpreted as a change to the board's ordering.
function cardPositions(board: HTMLElement) {
  const positions = new Map<string, { element: HTMLElement; top: number; left: number }>()
  for (const list of board.querySelectorAll<HTMLElement>('.card-list')) {
    const listBox = list.getBoundingClientRect()
    for (const element of list.querySelectorAll<HTMLElement>('article[data-task-id]')) {
      const box = element.getBoundingClientRect()
      if (box.bottom < listBox.top || box.top > listBox.bottom) continue
      positions.set(element.dataset.taskId!, {
        element, top: box.top - listBox.top + list.scrollTop, left: listBox.left
      })
    }
  }
  return positions
}

export function useCardMotion(board: Ref<HTMLElement | null>, day: Readonly<Ref<string>>, columns: Readonly<Ref<Column[]>>) {
  const running = new Set<Animation>()
  function settle() {
    for (const animation of running) animation.cancel()
    running.clear()
  }

  const order = () => columns.value.map(({ events }) => events.map(task => task.id).join(',')).join('|')
  watch([day, order], async ([date], [previousDate], onCleanup) => {
    const root = board.value
    if (!root || date !== previousDate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      settle()
      return
    }

    const previous = cardPositions(root)
    settle()
    if (!previous.size) return
    let current = true
    onCleanup(() => { current = false })
    await nextTick()
    if (!current || !root.isConnected) return
    const positions = cardPositions(root)
    const style = getComputedStyle(root)
    const duration = parseFloat(style.getPropertyValue('--motion-normal'))
    const easing = style.getPropertyValue('--ease-out').trim()
    for (const [id, { element, top, left }] of positions) {
      const from = previous.get(id)
      if (!from) continue
      // The two columns clip independently. Let a transferred card settle into
      // its destination; scrolling siblings in the same list keep their full travel.
      const transferred = element !== from.element
      const x = transferred ? Math.sign(from.left - left) * 12 : 0
      const y = transferred ? 4 : from.top - top
      if (Math.abs(x) < .5 && Math.abs(y) < .5) continue
      const animation = element.animate([
        { transform: `translate(${x}px, ${y}px)` },
        { transform: 'none' }
      ], { duration, easing })
      running.add(animation)
      animation.onfinish = () => running.delete(animation)
    }
  })
  onScopeDispose(settle)
  return settle
}
