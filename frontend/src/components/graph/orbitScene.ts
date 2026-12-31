import { lanes, layoutKanbanOrbit, orbitRegions, projectPlanet, type PlanetOrbit, type StageEdge } from './kanbanOrbit'
import { advanceLight, pathData, routeCurve, setGradient, smoothstep, type LightPacket } from './orbitLight'
import { createPlanetSurface } from './orbitSurface'
import { focusCaptions, focusComposition, type FocusPoint, type FocusRect } from './orbitFocus'
import type { OrbitCamera } from './priorityOrbitLayout'

interface Pose extends FocusPoint {
  // Offset from a centered caption. Zero uses the CSS default without a style write.
  labelX: number
  labelY: number
}
const neutral = (): Pose => ({ x: 0, y: 0, scale: 1, labelX: 0, labelY: 0 })
const samePose = (a: Pose, b: Pose) => a.x === b.x && a.y === b.y && a.scale === b.scale &&
  a.labelX === b.labelX && a.labelY === b.labelY

interface Body {
  planet: PlanetOrbit
  button: HTMLButtonElement
  label: HTMLElement
  labelWidth: number
  labelHeight: number
  labelGap: number
  zIndex: number
  surface: HTMLCanvasElement
  render: ReturnType<typeof createPlanetSurface>
  overview: Pose
  displayed: Pose
  depth: number
  transfer?: { x: number, y: number, elapsed: number }
}
interface Link {
  edge: StageEdge
  path: SVGPathElement
  pulse: SVGPathElement
  gradient: SVGLinearGradientElement
  glow: SVGLinearGradientElement
  packet: LightPacket
  shape?: ReturnType<typeof routeCurve>
  last?: { start: FocusPoint; end: FocusPoint; stacked: boolean }
}
type Model = ReturnType<typeof layoutKanbanOrbit>
const px = (n: number) => n.toFixed(2) + 'px'

// Vue owns task identity and interaction. The animation only updates these keyed drawing elements.
export function createOrbitScene(stage: HTMLElement) {
  let bodies = new Map<number, Body>(), links = new Map<string, Link>()
  let regions: ReturnType<typeof orbitRegions> = [], width = 0
  const axes = stage.querySelectorAll<HTMLElement>('.orbit-phase')
  const dividers = stage.querySelectorAll<SVGLineElement>('.orbit-divider')
  // Keep the tracks on their own layer. Light packets can then move along
  // dependencies without invalidating the static orbit paths underneath.
  const guide = stage.querySelector<SVGSVGElement>('.orbit-guide')!
  const drawing = stage.querySelector<SVGSVGElement>('.orbit-routes')!
  const sky = stage.querySelector<HTMLElement>('.sky-field')
  let order: Body[] = []
  let hasTransfers = false
  let tracks: SVGPathElement[] = []
  let lastCamera: OrbitCamera | undefined
  let labelsDirty = true
  let focusedId: number | null = null
  let flight: { elapsed: number; duration: number; shots: { body: Body; from: Pose; to: Pose }[] } | undefined
  let flightDeadline: ReturnType<typeof setTimeout> | undefined
  function stopFlight() {
    clearTimeout(flightDeadline)
    flight = undefined
  }
  let measuredSelection: number | null = null
  function bind(model: Model, drop?: { id: number, x: number, y: number }) {
    const next = new Map<number, Body>()
    const buttons = stage.querySelectorAll<HTMLButtonElement>('[data-orbit-task]')
    model.planets.forEach((planet, index) => {
      const id = planet.task.id
      const button = buttons[index]
      const surface = button.querySelector('canvas')!
      const label = button.querySelector<HTMLElement>('.orbit-label')!
      const old = bodies.get(id)
      const render = old && old.surface === surface && old.planet.color === planet.color && old.planet.size === planet.size
        ? old.render : createPlanetSurface(surface, planet.color, id % 997, planet.size)
      next.set(id, { planet, button, surface, zIndex: 0, render, label, labelWidth: 0,
        labelHeight: 0, labelGap: 0, overview: neutral(), displayed: old?.displayed ?? neutral(),
        transfer: drop?.id === id && old && old.planet.lane !== planet.lane
          ? { x: drop.x, y: drop.y, elapsed: 0 } : old?.transfer,
        depth: 0 })
    })
    bodies = next
    order = [...bodies.values()]
    hasTransfers = order.some(body => body.transfer)
    tracks = [...guide.querySelectorAll<SVGPathElement>('[data-track]')]
    const nextLinks = new Map<string, Link>()
    const groups = drawing.querySelectorAll<SVGGElement>('[data-route]')
    const gradients = drawing.querySelectorAll<SVGLinearGradientElement>('[data-ink]')
    const glows = drawing.querySelectorAll<SVGLinearGradientElement>('[data-glow]')
    model.routes.forEach((edge, index) => {
      const group = groups[index]
      nextLinks.set(edge.key, {
        edge, path: group.querySelector('.orbit-edge')!, pulse: group.querySelector('.orbit-travel')!,
        gradient: gradients[index], glow: glows[index],
        packet: links.get(edge.key)?.packet ?? { progress: 0, wait: 100 + index * 1450 % 7400 }
      })
    })
    links = nextLinks
    labelsDirty = true
  }

  function resize(model: Model, spacing: number, stageWidth: number, height: number) {
    labelsDirty = true
    lastCamera = undefined
    width = stageWidth
    if (!width || !height) { regions = []; return }
    regions = orbitRegions(width, height, model.radii, spacing)
    const viewBox = '0 0 ' + width + ' ' + height
    guide.setAttribute('viewBox', viewBox)
    drawing.setAttribute('viewBox', viewBox)
    axes.forEach((axis, i) => { axis.style.left = px(regions[i].cx); axis.style.top = px(regions[i].cy) })
    dividers.forEach((line, i) => {
      const r = regions[i + 1], stacked = width < 530
      line.setAttribute('x1', String(stacked ? 16 : r.left)); line.setAttribute('x2', String(stacked ? width - 16 : r.left))
      line.setAttribute('y1', String(stacked ? r.top : 11)); line.setAttribute('y2', String(stacked ? r.top : height - 17))
    })
    stage.style.setProperty('--label-max', px(Math.max(30, Math.min(180, regions[0].w - 14))))
  }

  function drawBody(body: Body, pose: Pose) {
    const { button, label } = body
    const { x, y, scale, labelX, labelY } = pose
    if (x !== body.displayed.x || y !== body.displayed.y) {
      button.style.transform = 'translate3d(' + px(x) + ',' + px(y) + ',0) translate(-50%,-50%)'
    }
    if (scale !== body.displayed.scale) {
      body.surface.parentElement!.style.transform = scale === 1 ? '' : 'scale(' + scale + ')'
    }
    if (labelX || labelY) {
      label.style.transform = 'translate(' + px(labelX - body.labelWidth / 2) + ',' + px(labelY) + ')'
    } else if (body.displayed.labelX || body.displayed.labelY) {
      label.style.transform = ''
    }
    const current = body.displayed
    current.x = x; current.y = y; current.scale = scale
    current.labelX = labelX; current.labelY = labelY
  }

  // A revolution changes positions along each curve, never the curve itself.
  function projectTracks(camera: OrbitCamera, segments: number) {
    if (camera === lastCamera) return
    lastCamera = camera
    sky?.style.setProperty('--sky-x', px(-camera.yaw * 14))
    sky?.style.setProperty('--sky-y', px((camera.pitch - .84) * 14))
    for (const track of tracks) {
      const p = bodies.get(Number(track.dataset.track))!.planet
      let path = ''
      for (let i = 0; i < segments; i++) {
        const point = projectPlanet(regions[p.lane], camera, p.radius, Math.PI * 2 * i / segments, p.tilt)
        path += (i ? 'L' : 'M') + point.x.toFixed(1) + ' ' + point.y.toFixed(1)
      }
      track.setAttribute('d', path + 'Z')
    }
  }

  function withinSubpixel(a: FocusPoint, b: FocusPoint) {
    return Math.abs(a.x - b.x) < .45 && Math.abs(a.y - b.y) < .45 && a.scale === b.scale
  }

  function drawLinks(exact = false) {
    for (const link of links.values()) {
      const { source, target } = link.edge
      const a = bodies.get(source.task.id)!.displayed, b = bodies.get(target.task.id)!.displayed
      const previous = link.last
      const stacked = width < 530
      if (!exact && previous?.stacked === stacked && withinSubpixel(a, previous.start) && withinSubpixel(b, previous.end)) continue
      link.last = { start: { x: a.x, y: a.y, scale: a.scale }, end: { x: b.x, y: b.y, scale: b.scale }, stacked }
      const shape = routeCurve(a, b, source.size * a.scale, target.size * b.scale,
        source.task.priority === 1 ? -1 : 1, stacked)
      link.shape = shape
      link.path.setAttribute('d', pathData(shape.a, shape.c, shape.b))
      setGradient(link.gradient, shape.a, shape.b)
    }
  }

  function project(camera: OrbitCamera, elapsed: number, periodScale: number, selectedId: number | null, saving: boolean) {
    if (!regions.length) return
    if (labelsDirty || measuredSelection !== selectedId) {
      for (const body of bodies.values()) {
        if (!labelsDirty && body.planet.task.id !== selectedId && body.planet.task.id !== measuredSelection) continue
        body.labelWidth = body.label.offsetWidth
        body.labelHeight = body.label.offsetHeight
        body.labelGap = body.label.offsetTop - body.button.offsetHeight / 2
      }
      labelsDirty = false
      measuredSelection = selectedId
    }
    projectTracks(camera, saving ? 64 : 112)
    const laneAngles = lanes.map(lane => (elapsed % (lane.period * periodScale * 1000)) / (lane.period * periodScale * 1000) * Math.PI * 2)
    const panoramic = focusedId === null && !flight
    for (const body of bodies.values()) {
      const { planet, overview } = body
      const region = regions[planet.lane], angle = planet.angle + laneAngles[planet.lane]
      const p = projectPlanet(region, camera, planet.radius, angle, planet.tilt)
      body.depth = p.depth
      overview.x = p.x; overview.y = p.y
      const roomLeft = p.x - region.left - 6, roomRight = region.left + region.w - p.x - 6
      const turn = smoothstep((50 - (region.top + region.h - p.y)) / 30) * Math.PI / 2
      const half = body.labelWidth / 2
      if (turn || roomLeft < half || roomRight < half) {
        const ideal = -half + Math.sin(turn) * (half + body.labelGap)
        overview.labelX = half + Math.max(-roomLeft, Math.min(ideal, roomRight - body.labelWidth))
        overview.labelY = (Math.cos(turn) - 1) * (body.labelHeight / 2 + body.labelGap)
      } else { overview.labelX = 0; overview.labelY = 0 }
      if (panoramic && !body.transfer) drawBody(body, overview)
    }
    // Depth order changes only at crossings. Reuse the sorted array in the
    // many intervening frames, avoiding a copy and sort for each projection.
    for (let i = 1; i < order.length; i++) {
      if (order[i - 1].depth >= order[i].depth) continue
      order.sort((a, b) => b.depth - a.depth)
      break
    }
    order.forEach((body, i) => {
      const z = 1 + i + (body.planet.task.id === selectedId ? order.length : 0)
      if (body.zIndex !== z) { body.zIndex = z; body.button.style.zIndex = String(z) }
    })
    if (panoramic) drawLinks()
  }

  function setFocus(id: number | null, chain: ReadonlySet<number> | undefined, rect: FocusRect, reduced: boolean) {
    if (!regions.length || (id === null && focusedId === null && !flight)) return
    if (id !== null && (!chain || rect.width < 1 || rect.height < 1)) return
    const aiming = id !== null && chain ? focusComposition([...bodies.values()].map(({ planet, overview }) =>
      ({ id: planet.task.id, size: planet.size, x: overview.x, y: overview.y })), chain, id, rect) : undefined
    const captions = aiming && chain && id !== null ? focusCaptions([...chain].flatMap(taskId => {
      const body = bodies.get(taskId), point = aiming.get(taskId)
      return body && point ? [{ id: taskId, point, radius: point.scale * body.planet.size / 2,
        width: body.labelWidth, height: body.labelHeight }] : []
    }), id, rect) : undefined
    focusedId = id
    const shots = [...bodies.values()].map(body => {
      const point = aiming?.get(body.planet.task.id)
      const label = captions?.get(body.planet.task.id)
      const to = point ? { ...point, labelX: label?.x ?? 0, labelY: label ? label.y - body.labelGap : 0 }
        : { ...body.overview }
      return { body, from: { ...body.displayed }, to }
    })
    const moving = shots.filter(shot => !samePose(shot.from, shot.to))
    if (!reduced && flight?.shots.length === moving.length &&
        flight.shots.every((old, i) => old.body === moving[i].body && samePose(old.to, moving[i].to))) return
    if (reduced || !moving.length) {
      stopFlight()
      for (const { body, to } of shots) drawBody(body, to)
      drawLinks(true)
    } else {
      const duration = id === null ? 460 : 540
      stopFlight()
      flight = { elapsed: 0, duration, shots: moving }
      // WKWebView can process a click while presentation frames are suspended.
      // Commit its destination even if it never delivers the last animation frame.
      flightDeadline = setTimeout(() => {
        advanceFocus(duration)
        flow(0)
      }, duration + 48)
    }
  }

  function advanceFocus(elapsed: number) {
    if (!flight) return
    flight.elapsed += elapsed
    const t = Math.min(1, flight.elapsed / flight.duration)
    // Ease both the pan and dolly from the same sampled pose, including interrupted trips.
    const k = t * t * (3 - 2 * t)
    for (const { body, from, to } of flight.shots) {
      if (t === 1) drawBody(body, to)
      else drawBody(body, {
        x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k,
        scale: from.scale + (to.scale - from.scale) * k,
        labelX: from.labelX + (to.labelX - from.labelX) * k,
        labelY: from.labelY + (to.labelY - from.labelY) * k
      })
    }
    drawLinks(t === 1)
    if (t === 1) stopFlight()
  }

  // Keep edges attached to the planet from the drop point to its new orbit.
  function advanceTransfers(elapsed: number, immediate: boolean) {
    if (!hasTransfers) return
    hasTransfers = false
    let changed = false
    for (const body of bodies.values()) {
      const move = body.transfer
      if (!move) continue
      if (focusedId !== null || flight) { body.transfer = undefined; continue }
      changed = true
      move.elapsed += elapsed
      const t = immediate ? 1 : smoothstep(move.elapsed / 490)
      const to = body.overview
      const arc = Math.min(60, Math.hypot(to.x - move.x, to.y - move.y) / 4)
      drawBody(body, {
        ...to, x: move.x + (to.x - move.x) * t, y: move.y + (to.y - move.y) * t - arc * Math.sin(t * Math.PI)
      })
      if (t === 1) body.transfer = undefined
      else hasTransfers = true
    }
    if (changed) drawLinks()
  }

  // Initial binding always paints every surface. During low-power playback
  // spread CPU texture updates over six frames, independent of depth sorting.
  const batches = 6
  let batch = 0
  function spin(elapsed: number, saving = false) {
    let i = 0
    for (const body of bodies.values()) {
      if (!saving || i % batches === batch) body.render?.(elapsed)
      i++
    }
    if (saving) batch = (batch + 1) % batches
  }
  function nextLight(active?: ReadonlySet<string>) {
    let delay = Infinity
    for (const [key, link] of links) if (link.shape && (!active || active.has(key))) {
      if (link.packet.wait <= 0) return 0
      delay = Math.min(delay, link.packet.wait)
    }
    return delay
  }
  function flow(elapsed: number, active?: ReadonlySet<string>) {
    for (const [key, link] of links) if (link.shape && (!active || active.has(key))) {
      advanceLight(link.packet, elapsed, link.shape, link.glow, link.pulse)
    }
  }
  return { bind, resize, project, spin, flow, nextLight, advanceTransfers, transferring: () => hasTransfers,
    setFocus, advanceFocus, transitioning: () => !!flight, dispose: stopFlight }
}
