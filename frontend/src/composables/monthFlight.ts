import { fade, glide, type Flight, type Mark, type Point, type Scene } from './workspaceFlight'

interface Stop extends Point {
  chip?: HTMLElement
  color: string
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const center = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })

// Match the actual occurrences on this date, never the first occurrence in the
// month. A narrow cell can clip the last chip even if it exists in the DOM.
function destinations(cell: HTMLElement, bounds: DOMRect) {
  const stops = new Map<string, Stop>()
  const clip = cell.querySelector('.events-container')?.getBoundingClientRect()
  if (!clip) return stops
  const top = Math.max(clip.top, bounds.top), bottom = Math.min(clip.bottom, bounds.bottom)
  if (bottom <= top || clip.right < bounds.left || clip.left > bounds.right) return stops

  for (const chip of cell.querySelectorAll<HTMLElement>('.event-chip')) {
    const dot = chip.querySelector('.event-dot')!.getBoundingClientRect()
    const { x, y } = center(dot)
    if (y < top || y > bottom || x < bounds.left || x > bounds.right) continue
    stops.set(chip.dataset.eventId!, { x, y, size: dot.width, chip, color: chip.style.getPropertyValue('--event-color') })
  }
  const overflow = cell.querySelector<HTMLElement>('.more-events')
  if (overflow) {
    const box = overflow.getBoundingClientRect()
    const y = Math.min(center(box).y, bottom - 3)
    const ids = overflow.dataset.overflowIds!.split(',')
    for (const [i, id] of ids.entries()) {
      stops.set(id, { x: box.left + 10 + i % 6 * 5, y, size: 3, color: '' })
    }
  }
  return stops
}

// One short acceleration, then a longer arrival. The calendar is still
// settling when the leading tasks arrive. No layout reads during playback.
function travel(day: Mark, stop: Stop, origin: DOMRect, flight: Flight, delay: number, board: boolean) {
  const { outward, saving } = flight
  const from = outward ? day : stop, to = outward ? stop : day
  const dx = to.x - from.x, dy = to.y - from.y
  const reach = Math.hypot(dx, dy)
  const bend = Math.min(board ? 35 : 78, reach * (board ? .09 : .18))
  const direction = (outward ? 1 : -1) * (day.x > stop.x ? 1 : -1)
  const frames: Keyframe[] = []
  const steps = saving ? 18 : 26
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const p = glide(t, .055, saving)
    const arc = 4 * p * (1 - p) * bend * direction / (reach || 1)
    const x = from.x + dx * p + dy * arc - origin.left
    const y = from.y + dy * p - dx * arc - origin.top
    const q = board ? p : glide(t, .065, saving)
    const size = from.size + (to.size - from.size) * q
    const opacity = stop.chip ? 1 : clamp(((outward ? 1 - t : t) - .1) / .32)
    frames.push({
      offset: delay + t * (saving ? .90 : .82), opacity,
      transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + size / day.size + ')'
    })
  }
  return [{ ...frames[0], offset: 0 }, ...frames, { ...frames[frames.length - 1], offset: 1 }]
}

function carry(flight: Flight, id: string, day: Mark, stop: Stop, origin: DOMRect, board: boolean, delay: number) {
  const { outward, animate, saving } = flight
  const marker = document.createElement('div')
  marker.dataset.flightId = id
  marker.style.setProperty('--size', day.size + 'px')
  marker.style.backgroundColor = stop.color || day.node.style.getPropertyValue(board ? '--event-color' : '--task-color')
  flight.layer.append(marker)
  animate(marker, travel(day, stop, origin, flight, delay, board))

  if (board) {
    day.node.setAttribute('data-flying', '')
    flight.cleanup.push(() => day.node.removeAttribute('data-flying'))
    const rest = 'scale(1)'
    const folded = 'scale(.91)'
    animate(day.node, outward ? [
      { opacity: 1, transform: rest, offset: delay, easing: 'cubic-bezier(.4,0,.45,1)' },
      { opacity: 0, transform: folded, offset: delay + .28 },
      { opacity: 0, transform: folded, offset: 1 }
    ] : [
      { opacity: 0, transform: folded, offset: 0 },
      { opacity: 0, transform: folded, offset: delay + .4, easing: 'cubic-bezier(.16,.8,.26,1)' },
      { opacity: 1, transform: rest, offset: delay + .84 }
    ])
    if (stop.chip && origin.width > 640) {
      // Only the three readable titles travel. Long titles stay clipped to
      // the same one-line footprint as a calendar event.
      const label = document.createElement('span')
      label.textContent = stop.chip.title
      label.classList.toggle('bold', !!day.node.querySelector('h3.bold'))
      marker.append(label)
      const leave = outward ? delay + .025 : delay + .11
      const land = delay + (saving ? .75 : outward ? .665 : .64)
      animate(label, [
        { opacity: 0, offset: 0 },
        { opacity: 0, offset: leave },
        { opacity: 1, offset: leave + .08 },
        { opacity: 1, offset: land },
        { opacity: 0, offset: land + .13 },
        { opacity: 0, offset: 1 }
      ])
      animate(day.node.querySelector('.edit-title')!, outward
        ? fade(leave, leave + .08, false) : fade(land, land + .13, true))
    }
  } else {
    const surface = day.node.querySelector('canvas')!
    const texture = surface.cloneNode(false) as HTMLCanvasElement
    texture.getContext('2d')?.drawImage(surface, 0, 0)
    marker.append(texture)
    animate(texture, outward ? fade(delay + .28, delay + .59, false) : fade(delay + .12, delay + .43, true))
    animate(day.node, outward ? fade(delay, delay + .14, false)
      : fade(delay + (saving ? .72 : .55), delay + (saving ? .9 : .82), true))
  }
  if (stop.chip) {
    const dot = stop.chip.querySelector('.event-dot')!
    animate(dot, [{ opacity: 0 }, { opacity: 0 }])
    // Let the moving title reach the chip before handing it to live text.
    animate(stop.chip, outward
      ? fade(delay + (saving ? .75 : board ? .65 : .57), delay + (saving ? .9 : .82), true)
      : fade(delay, delay + .2, false))
  }
}

export function connectMonth(flight: Flight, from: Scene, to: Scene, date: string) {
  const { outward, animate, saving } = flight
  const month = from.view.matches('.calendar') ? from : to
  const day = month === from ? to : from
  const board = day.view.matches('.board')
  const panel = month.view.querySelector<HTMLElement>('.calendar-scroll, .atlas')!
  const cell = panel.querySelector<HTMLElement>('[data-calendar-date="' + date + '"]')
  const frame = panel.getBoundingClientRect()
  if (cell && month === to) {
    const box = cell.getBoundingClientRect()
    panel.scrollTop += Math.min(0, box.top - frame.top) + Math.max(0, box.bottom - frame.bottom)
  }
  const focus = center(cell?.getBoundingClientRect() ?? frame)
  const stops = cell ? destinations(cell, month.bounds) : new Map<string, Stop>()
  // Distance to the selected day sets the order, independent of month length.
  // In low power the panel carries the surrounding days as a single layer.
  const neighbours = saving ? [] : [...panel.querySelectorAll<HTMLElement>('.calendar-cell')].flatMap(other => {
    const list = other.querySelector('.events-container')
    if (other === cell || !list?.childElementCount) return []
    const c = center(other.getBoundingClientRect())
    const distance = Math.hypot((c.x - focus.x) / frame.width, (c.y - focus.y) / frame.height)
    return [{ list, distance: clamp(distance) }]
  })
  const x = focus.x - frame.left, y = focus.y - frame.top
  animate(flight.echo, fade(.12, .59, false))
  panel.style.transformOrigin = x + 'px ' + y + 'px'
  flight.cleanup.push(() => panel.style.removeProperty('transform-origin'))
  const zoom = saving ? 'scale(1.09)' : board ? 'scale(1.15)' : 'scale(1.24)'
  animate(panel, outward ? [
    { transform: zoom, offset: 0 },
    { transform: zoom, offset: .12, easing: 'cubic-bezier(.24,.62,.15,1)' },
    { transform: 'scale(1)', offset: .92 },
    { transform: 'scale(1)', offset: 1 }
  ] : [
    { transform: 'scale(1)', offset: 0, easing: 'cubic-bezier(.5,0,.68,.48)' },
    { transform: zoom, offset: .55 },
    { transform: zoom, offset: 1 }
  ])
  for (const { list, distance } of neighbours) {
    const beat = outward ? .4 + distance * .21 : .13 * (1 - distance)
    animate(list, fade(beat, beat + (outward ? .34 : .26), outward))
  }
  for (const element of month.view.querySelectorAll('.zoom-controls, .calendar-header')) {
    animate(element, outward ? fade(.56, .91, true) : fade(0, .21, false))
  }
  const more = cell?.querySelector('.more-events')
  if (more) animate(more, outward ? fade(.63, .88, true) : fade(0, .24, false))
  for (const element of day.view.querySelectorAll('.orbit-lines, .orbit-axes, .column-header')) {
    animate(element, outward ? fade(.01, .3, false) : fade(.36, .9, true))
  }

  let count = 0
  for (const [id, mark] of day.marks) {
    const stop = stops.get(id)
    if (!stop || (!stop.chip && count >= 12)) continue
    const delay = .012 + (stop.chip ? 0 : .038) + .081 * (1 - Math.exp(-count * .35))
    carry(flight, id, mark, stop, day.bounds, board, saving ? delay * .6 : delay)
    count++
  }
}
