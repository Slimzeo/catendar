import { relaxOrbitPositions } from './orbitForceLayout'
import { layoutPriorityOrbit, usableEdges, type OrbitCamera, type OrbitLayout, type OrbitOptions, type OrbitPoint,
  type PriorityGraphEdge, type PriorityGraphNode, type PriorityPhase } from './priorityOrbitLayout'

const turn = 2 * Math.PI
export const homeCamera: OrbitCamera = { yaw: .08, pitch: .84 }
export const lanes = [
  { id: 'todo', axis: 'Todo', label: '待办', period: 210, angle: .12, color: '#7663b5', tilts: [.17, -.03, .07, .22] },
  { id: 'progressing', axis: 'Progress', label: '进行中', period: 180, angle: 2.73, color: '#3f83b8', tilts: [-.18, -.10] },
  { id: 'done', axis: 'Done', label: '已完成', period: 240, angle: 3.09, color: '#3d8a70', tilts: [.19, -.16] }
] as const

export interface PlanetOrbit {
  task: PriorityGraphNode
  lane: number
  angle: number
  tilt: number
  radius: number
  size: number
  color: string
}

export interface OrbitPosition { x: number; y: number; depth: number }
export interface StagePoint { x: number; y: number }
export interface StageEdge extends PriorityGraphEdge { key: string; source: PlanetOrbit; target: PlanetOrbit }

export function orbitRegions(width: number, height: number, radii: readonly number[], spacing: number) {
  const stacked = width < 530
  const w = stacked ? width : width / 3
  const h = stacked ? height / 3 : height
  return lanes.map((_, i) => {
    const left = stacked ? 0 : i * w, top = stacked ? i * h : 0
    const cx = stacked ? w / 2 : width * (.168 + .344 * i)
    const cy = top + h * (stacked ? .5 : i === 1 ? .36 : .56)
    const roomX = Math.max(1, Math.min(cx - left, left + w - cx) - 14)
    const roomY = Math.max(1, Math.min(cy - top, top + h - cy) - 14)
    // Large backlogs can have an outer orbit larger than the reference camera distance.
    const outer = Math.max(1, radii[i]), distance = Math.max(580, outer * 2.6)
    const focal = distance * (365 / 580)
    const bound = focal * outer / Math.sqrt(distance ** 2 - outer ** 2)
    return { left, top, w, h, cx, cy, roomX, roomY, distance, focal, spread: 2.6 / spacing,
      zoom: Math.min(1, roomX / bound, roomY / bound) }
  })
}

export function projectPlanet(region: ReturnType<typeof orbitRegions>[number], camera: OrbitCamera,
  radius: number, angle: number, tilt: number): OrbitPosition {
  const ox = radius * Math.cos(angle), oz = radius * Math.sin(angle)
  const elevation = oz * Math.sin(tilt), flatZ = oz * Math.cos(tilt)
  const x = ox * Math.cos(camera.yaw) - flatZ * Math.sin(camera.yaw)
  const z = ox * Math.sin(camera.yaw) + flatZ * Math.cos(camera.yaw)
  const y = elevation * Math.cos(camera.pitch) + z * Math.sin(camera.pitch)
  const depth = z * Math.cos(camera.pitch) - elevation * Math.sin(camera.pitch)
  const scale = region.zoom * region.focal / (region.distance + depth)
  const dx = x * scale, dy = y * scale
  const spread = region.spread / (1 + (region.spread - 1) * Math.hypot(dx / region.roomX, dy / region.roomY))
  return { x: region.cx + dx * spread, y: region.cy - dy * spread, depth }
}

function orbitAngles(position: OrbitPoint) {
  return { angle: Math.atan2(position.z, position.x), tilt: Math.atan2(position.y, Math.hypot(position.x, position.z)) }
}

// A return from Board can remount the same lane, first without links and
// then with them. Keep the two most recent solutions per lane, never tasks.
const solutions = lanes.map(() => new Map<string, ReturnType<typeof orbitAngles>[]>())
function relaxedAngles(lane: number, seed: OrbitLayout, placements: OrbitOptions['placements'], ticks: number) {
  const key = JSON.stringify([
    ticks,
    seed.tasks.map(({ task, position: p }) => [task.id, p.x, p.y, p.z, !!placements?.[task.id]]),
    seed.edges.map(e => [e.prerequisiteId, e.dependentId])
  ])
  const cache = solutions[lane]
  const previous = cache.get(key)
  if (previous) return previous
  const angles = relaxOrbitPositions(seed, placements, ticks).map(orbitAngles)
  if (cache.size >= 2) cache.delete(cache.keys().next().value!)
  cache.set(key, angles)
  return angles
}

// Evaluate sphere silhouettes only. Captions follow their planets freely.
function overlaps(planets: PlanetOrbit[], region: ReturnType<typeof orbitRegions>[number]) {
  let count = 0
  for (let step = 0; step < 8; step++) {
    const points = planets.map(p => projectPlanet(region, homeCamera, p.radius, p.angle + step * turn / 8, p.tilt))
    for (let i = 0; i < planets.length; i++) {
      for (let j = i + 1; j < planets.length; j++) {
        if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < (planets[i].size + planets[j].size) / 2 + 2) count++
      }
    }
  }
  return count
}

export function layoutKanbanOrbit(nodes: readonly PriorityGraphNode[], dependencies: readonly PriorityGraphEdge[], options: OrbitOptions, ticks = 90) {
  const edges = usableEdges(dependencies, new Map(nodes.map(n => [n.id, n])))
  const planets: PlanetOrbit[] = [], radii: number[] = []
  for (const [i, lane] of lanes.entries()) {
    const members = nodes.filter(n => n.phase === lane.id)
    const placements = { ...options.placements }
    // Each lane starts at the composition's opening phase. Explicit CLI angles are opening angles.
    const start = lane.angle + (183 % lane.period) * turn / lane.period + (options.startAngle - .12)
    members.forEach((node, index) => {
      const hint = options.placements?.[node.id]
      const step = members.length === 2 ? 2.47 : turn / members.length
      placements[node.id] = { angle: hint?.angle ?? start + index * step,
        inclination: hint?.inclination ?? lane.tilts[index % lane.tilts.length] }
    })
    const seed = layoutPriorityOrbit(members, edges, { ...options, placements })
    radii.push(seed.outerRadius)
    const base = seed.tasks.map(({ task, position }): PlanetOrbit => ({
      task, lane: i, ...orbitAngles(position), radius: Math.hypot(position.x, position.y, position.z),
      size: Math.max(12, 30 - (Math.max(1, task.priority) - 1) * 6),
      color: /^#[\da-f]{6}$/i.test(task.color ?? '') ? task.color! : lane.color
    }))
    let chosen = base
    if (base.length > 1 && base.some(p => !options.placements?.[p.task.id])) {
      const region = orbitRegions(752, 384, lanes.map(() => seed.outerRadius), options.viewportPaddingScale)[i]
      const before = overlaps(base, region)
      if (before) {
        const solved = relaxedAngles(i, seed, options.placements, ticks)
        const candidate = base.map((p, index) => options.placements?.[p.task.id] ? p : { ...p, ...solved[index] })
        if (overlaps(candidate, region) < before) chosen = candidate
      }
    }
    planets.push(...chosen)
  }
  const byId = new Map(planets.map(planet => [planet.task.id, planet]))
  const routes: StageEdge[] = edges.map(e => ({ ...e, key: e.prerequisiteId + ':' + e.dependentId,
    source: byId.get(e.prerequisiteId)!, target: byId.get(e.dependentId)! }))
  return { planets, byId, routes, radii }
}

export function dependencyChain(id: number, edges: readonly StageEdge[]) {
  const tasks = new Set([id]), routes = new Set<string>()
  for (const direction of ['prerequisiteId', 'dependentId'] as const) {
    const adjacency = new Map<number, StageEdge[]>()
    for (const edge of edges) {
      const list = adjacency.get(edge[direction])
      if (list) list.push(edge)
      else adjacency.set(edge[direction], [edge])
    }
    const visited = new Set([id]), queue = [id]
    for (const current of queue) for (const edge of adjacency.get(current) ?? []) {
      routes.add(edge.key)
      const next = edge[direction === 'prerequisiteId' ? 'dependentId' : 'prerequisiteId']
      tasks.add(next)
      if (!visited.has(next)) { visited.add(next); queue.push(next) }
    }
  }
  return { tasks, routes }
}

export function phaseLabel(phase: PriorityPhase) {
  return lanes.find(lane => lane.id === phase)!.label
}
