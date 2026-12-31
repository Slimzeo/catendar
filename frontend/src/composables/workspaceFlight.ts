const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => n * n * (3 - 2 * n)

// Integral of a single asymmetric velocity pulse. Acceleration peaks early,
// then most of the remaining time is spent gently approaching the endpoint.
export function glide(t: number, lead: number, saving: boolean) {
  // With fewer presentation frames, start travelling immediately and widen
  // the velocity peak. Keep zero velocity at both ends and a longer landing.
  if (saving) return smooth(t) + 1.25 * t * t * (1 - t) ** 2
  t = clamp((t - lead) / (1 - lead))
  return 1 - (1 - t) ** 5 * (1 + 5 * t + 15 * t * t)
}

export interface Point { x: number; y: number; size: number }
export interface Mark extends Point { node: HTMLElement; lane: number; rank: number }

// Take all measurements together, before writing styles or starting animations.
export function capture(view: HTMLElement) {
  const marks = new Map<string, Mark>()
  const bounds = view.getBoundingClientRect()
  if (view.matches('.board')) {
    const lists = view.querySelectorAll<HTMLElement>('.card-list')
    lists.forEach((list, lane) => {
      const clip = list.getBoundingClientRect()
      const top = Math.max(clip.top, bounds.top), bottom = Math.min(clip.bottom, bounds.bottom)
      let rank = 0
      for (const node of list.querySelectorAll<HTMLElement>('article[data-task-id]')) {
        const box = node.getBoundingClientRect()
        if (box.top > bottom) break
        // Centre of .card::before, including the card's 1px border.
        const y = box.top + 22
        if (y < top || y > bottom) continue
        marks.set(node.dataset.taskId!, { node, x: box.left + 17, y, size: 8, lane, rank: rank++ })
      }
    })
  } else if (view.matches('.graph-workspace')) {
    for (const node of view.querySelectorAll<HTMLElement>('[data-orbit-task]')) {
      if (node.dataset.related === 'false') continue
      const box = node.querySelector('.orbit-planet')!.getBoundingClientRect()
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      if (!box.width || x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) continue
      marks.set(node.dataset.orbitTask!, { node, x, y, size: box.width, lane: 0, rank: 0 })
    }
  }
  return { view, marks, bounds }
}

export type Scene = ReturnType<typeof capture>

function path(card: Mark, planet: Point, origin: DOMRect, flight: Flight, delay: number) {
  const { outward, saving } = flight
  const start = outward ? card : planet, end = outward ? planet : card
  const dx = end.x - start.x, dy = end.y - start.y
  const reach = Math.hypot(dx, dy)
  const bend = Math.min(46, reach * .135)
  // Adjacent rows fan out to opposite sides of their common path.
  const direction = (outward ? 1 : -1) * (card.rank % 2 ? -1 : 1)
  const frames: Keyframe[] = []
  // Sample once per trip. CSS interpolates the transforms on the compositor.
  const steps = saving ? 18 : 28
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const p = glide(t, .075, saving)
    const arc = 4 * p * (1 - p)
    const lift = saving ? 0 : Math.sin(Math.PI * clamp(t / .265)) ** 2
    const x = start.x + dx * p + direction * bend * arc * dy / (reach || 1)
    const y = start.y + dy * p - direction * bend * arc * dx / (reach || 1) - lift * 3
    const scale = outward ? glide(t, .14, saving) : smooth(clamp(p * .96 + .04 * t))
    const size = start.size + (end.size - start.size) * scale + lift * (outward ? 2 : 1.5)
    frames.push({
      offset: delay + t * (saving ? .90 : .84),
      opacity: outward ? 1 - smooth(clamp((t - .89) / .11)) : 1,
      transform: 'translate3d(' + (x - origin.left) + 'px,' + (y - origin.top) + 'px,0) translate(-50%,-50%) scale(' +
        size / Math.max(start.size, end.size) + ')'
    })
  }
  // Fill both ends explicitly, including the stagger before departure.
  return [{ ...frames[0], offset: 0 }, ...frames, { ...frames[frames.length - 1], offset: 1 }]
}

export function fade(start: number, end: number, show: boolean): Keyframe[] {
  const opacity = show ? 1 : 0
  return [
    { opacity: 1 - opacity, offset: 0 },
    { opacity: 1 - opacity, offset: start, easing: 'cubic-bezier(.28,0,.28,1)' },
    { opacity, offset: end },
    { opacity, offset: 1 }
  ]
}

// Keep the outgoing view inert while the live view renders and reads its
// data. All transitions own the same two temporary layers and cleanup path.
export function createFlight(root: HTMLElement, source: HTMLElement, outward: boolean, duration: number, saving: boolean) {
  const layer = document.createElement('div')
  const echo = document.createElement('div')
  const players: Animation[] = []
  const cleanup: (() => void)[] = []
  let backing: HTMLElement | undefined
  echo.className = 'workspace-echo'
  layer.className = 'task-flight'
  echo.inert = layer.inert = true
  echo.setAttribute('aria-hidden', 'true')
  layer.setAttribute('aria-hidden', 'true')
  source.classList.remove('workspace-view')
  echo.append(source)
  root.append(echo, layer)
  return {
    players, duration, outward, saving, layer, echo, cleanup,
    // Keep both original surfaces for a reversal that needs a fresh read.
    // The newly mounted workspace stays interactive beneath these inert layers.
    holdDestination(view: HTMLElement) {
      if (backing) return
      backing = echo.cloneNode(false) as HTMLElement
      view.classList.remove('workspace-view')
      backing.append(view)
      echo.before(backing)
    },
    animate(element: Element, keyframes: Keyframe[]) {
      players.push(element.animate(keyframes, { duration, fill: 'both' }))
    },
    dispose() {
      backing?.remove()
      echo.remove()
      layer.remove()
      for (const a of players) a.cancel()
      for (const restore of cleanup) restore()
    }
  }
}

export type Flight = ReturnType<typeof createFlight>

export function connectDayViews(flight: Flight, from: Scene, to: Scene) {
  const { outward, layer, echo, animate, saving } = flight
  const board = from.view.matches('.board') ? from : to
  const graph = board === to ? from : to
  const cardOpen = 'translateY(0) scale(1)'
  const folded = 'translateY(-3px) scale(.88)'
  // A reversal remounts the old destination as the top layer.
  const reverse = (from === graph) === outward
  animate(echo, fade(outward ? .08 : .09, outward ? .49 : .53, reverse))
  for (const element of graph.view.querySelectorAll('.orbit-lines, .orbit-axes')) {
    animate(element, outward ? fade(.36, .94, true) : fade(0, .32, false))
  }

  // On a busy board fade the three lists rather than promote every card.
  // Each moving dot still travels independently to its own planet.
  const groupCards = saving && board.marks.size > 6
  if (groupCards) {
    board.view.querySelectorAll('.card-list').forEach((list, lane) => {
      const beat = lane * .02
      animate(list, outward ? fade(.06 + beat, .4 + beat, false) : fade(.5 + beat, .91 + beat, true))
    })
  }
  for (const [id, card] of board.marks) {
    const planet = graph.marks.get(id)
    if (!planet) continue
    card.node.setAttribute('data-flying', '')
    const surface = planet.node.querySelector('canvas')!
    const image = surface.cloneNode(false) as HTMLCanvasElement
    image.getContext('2d')?.drawImage(surface, 0, 0)
    image.style.backgroundColor = card.node.style.getPropertyValue('--event-color')
    image.style.width = image.style.height = Math.max(planet.size, card.size) + 'px'
    layer.append(image)

    // A short, bounded stagger follows visual position, never task ID or
    // backlog size. The middle lane leads on the way out, the first on return.
    const beat = outward ? [.036, 0, .062][card.lane] : card.lane * .029
    const delay = (beat + .086 * (1 - Math.exp(-card.rank * .52))) * (saving ? .6 : 1)
    animate(image, path(card, planet, board.bounds, flight, delay))
    animate(planet.node, outward
      ? fade(delay + (saving ? .74 : .63), delay + (saving ? .90 : .82), true)
      : fade(delay, delay + .17, false))
    if (groupCards) continue
    animate(card.node, outward ? [
      { opacity: 1, transform: cardOpen, offset: 0 },
      { opacity: 1, transform: cardOpen, offset: delay, easing: 'cubic-bezier(.42,0,.57,1)' },
      { opacity: 0, transform: folded, offset: delay + .30 },
      { opacity: 0, transform: folded, offset: 1 }
    ] : [
      { opacity: 0, transform: 'translateY(7px) scale(.95)', offset: 0 },
      { opacity: 0, transform: 'translateY(7px) scale(.95)', offset: delay + .52, easing: 'cubic-bezier(.18,.8,.22,1)' },
      { opacity: 1, transform: cardOpen, offset: delay + .84 },
      { opacity: 1, transform: cardOpen, offset: 1 }
    ])
  }
  flight.cleanup.push(() => {
    for (const card of board.marks.values()) card.node.removeAttribute('data-flying')
  })
}
