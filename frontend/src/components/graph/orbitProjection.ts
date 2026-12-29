import { createOrbitProjector, type OrbitCamera, type OrbitLayout, type ScreenPoint } from './priorityOrbitLayout'

interface OrbitViewport { width: number; height: number }

export function projectOrbit(layout: OrbitLayout, camera: OrbitCamera, size: OrbitViewport, selectedId: number | null = null) {
  const project = createOrbitProjector(layout, camera, size.width, size.height)
  const center = project({ x: 0, y: 0, z: 0 })
  const planets = layout.tasks.map(({ task, position }) => {
    const point = project(position)
    const selected = task.id === selectedId
    const radius = Math.round((size.width < 450 ? 6 : 7) * point.scale * (selected ? 1.28 : 1))
    const fade = Math.min(1, Math.max(0, (point.scale - 0.82) / 0.36))
    return { task, position, point, radius, fade }
  }).sort((a, b) => b.point.depth - a.point.depth)
  return { size, project, center, planets }
}

type OrbitProjection = ReturnType<typeof projectOrbit>
type Planet = OrbitProjection['planets'][number]

type XY = Pick<ScreenPoint, 'x' | 'y'>

export function path(points: readonly XY[]) {
  return points.map(({ x, y }, index) =>
    (index === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1)
  ).join(' ')
}

export function distance(a: XY, b: XY) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function edgePoints(source: Planet, target: Planet, { size, project }: OrbitProjection) {
  const a = source.position
  const b = target.position
  const lift = Math.min(38, 12 + Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * 0.12)
  const control = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + lift, z: (a.z + b.z) / 2 }
  const points = Array.from({ length: 41 }, (_, index) => {
    const t = index / 40
    const s = 1 - t
    return project({
      x: s * s * a.x + 2 * s * t * control.x + t * t * b.x,
      y: s * s * a.y + 2 * s * t * control.y + t * t * b.y,
      z: s * s * a.z + 2 * s * t * control.z + t * t * b.z
    })
  })
  const first = points.findIndex(p => distance(p, source.point) >= source.radius + 4)
  let last = points.length - 1
  while (last >= 0 && distance(points[last], target.point) < target.radius + 6) last--
  if (first >= 0 && last - first >= 2) {
    const visible = points.slice(first, last + 1)
    const length = visible.slice(1).reduce((sum, point, index) => sum + distance(point, visible[index]), 0)
    const endpoint = visible[visible.length - 1]
    if (length > 23 &&
        distance(visible[0], source.point) < distance(visible[0], target.point) &&
        distance(endpoint, target.point) < distance(endpoint, source.point)) return visible
  }

  // The screen projection can put two planets close together.
  // Route beside their centre line so the arrow still lands at its target.
  const dx = target.point.x - source.point.x
  const dy = target.point.y - source.point.y
  const separation = Math.hypot(dx, dy)
  let nx = separation ? -dy / separation : 0
  let ny = separation ? dx / separation : -1
  const middle = { x: (source.point.x + target.point.x) / 2, y: (source.point.y + target.point.y) / 2 }
  const bulge = 44
  if (middle.x + nx * bulge < 6 || middle.x + nx * bulge > size.width - 6 ||
      middle.y + ny * bulge < 6 || middle.y + ny * bulge > size.height - 6) {
    nx = -nx
    ny = -ny
  }
  const start = { x: source.point.x + nx * (source.radius + 4), y: source.point.y + ny * (source.radius + 4) }
  const end = { x: target.point.x + nx * (target.radius + 6), y: target.point.y + ny * (target.radius + 6) }
  const bend = { x: middle.x + nx * bulge, y: middle.y + ny * bulge }
  return Array.from({ length: 17 }, (_, index) => {
    const t = index / 16
    const s = 1 - t
    return {
      x: s * s * start.x + 2 * s * t * bend.x + t * t * end.x,
      y: s * s * start.y + 2 * s * t * bend.y + t * t * end.y
    }
  })
}

export function projectOrbitArrows(edges: OrbitLayout['edges'], projection: OrbitProjection) {
  const byId = new Map(projection.planets.map(planet => [planet.task.id, planet]))
  return edges.flatMap(edge => {
    const a = byId.get(edge.prerequisiteId)
    const b = byId.get(edge.dependentId)
    if (!a || !b) return []
    const points = edgePoints(a, b, projection)
    return [{
      ...edge,
      key: edge.prerequisiteId + ':' + edge.dependentId,
      depth: (a.point.depth + b.point.depth) / 2,
      points
    }]
  }).sort((a, b) => b.depth - a.depth)
}

interface Box { x: number; y: number; width: number; height: number }
export interface LabelBox extends Box { slot: number }

function overlap(a: Box, b: Box) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
}

export function placeOrbitLabels(
  { size, center, planets }: OrbitProjection,
  arrows: ReturnType<typeof projectOrbitArrows>,
  { activeId = null, selectedId = null, previous }: {
    activeId?: number | null
    selectedId?: number | null
    previous?: ReadonlyMap<number, LabelBox>
  } = {}
) {
  const { width, height } = size
  const occupied = planets.map(p => ({
    x: p.point.x - p.radius - 3,
    y: p.point.y - p.radius - 3,
    width: (p.radius + 3) * 2,
    height: (p.radius + 3) * 2
  }))
  occupied.push(
    { x: center.x - 15, y: center.y - 15, width: 30, height: 30 },
    { x: center.x - 29, y: center.y + (width < 450 ? -33 : 15), width: 58, height: 18 }
  )
  const edgePoints = arrows.flatMap(edge => edge.points.filter((_, index) => index % 5 === 2))
  const endpoints = new Set(arrows.flatMap(edge => [edge.prerequisiteId, edge.dependentId]))
  const placement = new Map<number, LabelBox>()
  const rank = (planet: Planet) => planet.task.id === activeId ? -1 : endpoints.has(planet.task.id) ? 0 : 1

  for (const planet of [...planets].sort((a, b) => rank(a) - rank(b) || a.task.priority - b.task.priority)) {
    const { task, point, radius } = planet
    const selected = task.id === selectedId
    const labelHeight = selected ? 25 : 17
    const maxLabelWidth = selected ? 200 : width < 450 ? 136 : 184
    const textWidth = [...task.title].reduce((total, char) =>
      total + (char.charCodeAt(0) > 255 ? 11 : 6.7) * (selected ? 14 / 11 : 1), 0)
    const labelWidth = Math.min(width - 10, maxLabelWidth, Math.max(36, textWidth + (selected ? 31 : 23)))
    const gap = radius + 9
    const candidates: Box[] = []
    for (const offset of [0, -17, 17, -31, 31, -45, 45, -62, 62, -78, 78]) {
      candidates.push(
        { x: point.x + gap, y: point.y - labelHeight / 2 + offset, width: labelWidth, height: labelHeight },
        { x: point.x - gap - labelWidth, y: point.y - labelHeight / 2 + offset, width: labelWidth, height: labelHeight },
        { x: point.x - labelWidth / 2 + offset, y: point.y + gap, width: labelWidth, height: labelHeight },
        { x: point.x - labelWidth / 2 + offset, y: point.y - gap - labelHeight, width: labelWidth, height: labelHeight }
      )
    }

    // Keep the same side of the planet when a small camera move changes a tie.
    const previousSlot = previous?.get(task.id)?.slot
    let best: LabelBox | undefined
    let bestScore = Infinity
    let bestPenalty = Infinity
    for (const [slot, candidate] of candidates.entries()) {
      const x = Math.min(Math.max(candidate.x, 5), width - candidate.width - 5)
      const y = Math.min(Math.max(candidate.y, 5), height - candidate.height - 5)
      const box = { ...candidate, x, y, slot }
      const shift = Math.abs(x - candidate.x) + Math.abs(y - candidate.y)
      const blocked = occupied.reduce((total, other) => total + overlap(box, other), 0)
      let crossings = 0
      for (const point of edgePoints) {
        if (point.x > x - 2 && point.x < x + box.width + 2 &&
            point.y > y - 2 && point.y < y + box.height + 2) crossings++
      }
      const penalty = shift * 3 + blocked * 3 + crossings * 68
      const score = penalty + (previousSlot === undefined || slot === previousSlot ? 0 : 36)
      if (score < bestScore) {
        bestScore = score
        bestPenalty = penalty
        best = box
      }
      if (score === 0) break
    }

    if (best && (bestPenalty < 250 || task.id === activeId)) {
      occupied.push(best)
      placement.set(task.id, best)
    }
  }

  return placement
}
