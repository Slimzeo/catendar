export type PriorityPhase = 'todo' | 'progressing' | 'done'

export interface PriorityGraphNode {
  id: number
  title: string
  color?: string
  description?: string
  result?: string
  phase: PriorityPhase
  priority: number
  blocked: number
}

export interface PriorityGraphEdge {
  prerequisiteId: number
  dependentId: number
}

export interface OrbitPoint {
  x: number
  y: number
  z: number
}

export interface OrbitPlacement {
  angle: number
  inclination: number
}

export interface OrbitCamera {
  yaw: number
  pitch: number
}

export interface OrbitOptions {
  innerRadius: number
  rankSpacing: number
  startAngle: number
  camera: OrbitCamera
  viewportPaddingScale: number
  placements?: Readonly<Record<number, Partial<OrbitPlacement>>>
}

export const DEFAULT_ORBIT_OPTIONS: OrbitOptions = {
  innerRadius: 100,
  rankSpacing: 36,
  startAngle: Math.PI * 0.64,
  camera: { yaw: 0, pitch: 0.68 },
  viewportPaddingScale: 1
}

export interface OrbitTask {
  task: PriorityGraphNode
  position: OrbitPoint
}

export interface OrbitLayout {
  tasks: OrbitTask[]
  edges: PriorityGraphEdge[]
  innerRadius: number
  outerRadius: number
  viewportPaddingScale: number
}

const TURN = Math.PI * 2

function orbitPoint(radius: number, angle: number, inclination = 0): OrbitPoint {
  const planeRadius = radius * Math.cos(inclination)
  return {
    x: planeRadius * Math.cos(angle),
    y: radius * Math.sin(inclination),
    z: planeRadius * Math.sin(angle)
  }
}

export function usableEdges(edges: readonly PriorityGraphEdge[], tasks: ReadonlyMap<number, PriorityGraphNode>) {
  const seen = new Set<string>()
  return edges.filter(edge => {
    const { prerequisiteId, dependentId } = edge
    const key = prerequisiteId + ':' + dependentId
    if (prerequisiteId === dependentId || !tasks.has(prerequisiteId) || !tasks.has(dependentId) || seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

// Related tasks share nearby angles. Priority alone determines their distance.
function connectedOrder(tasks: ReadonlyMap<number, PriorityGraphNode>, edges: readonly PriorityGraphEdge[]) {
  const neighbors = new Map<number, number[]>([...tasks.keys()].map(id => [id, []]))
  for (const { prerequisiteId, dependentId } of edges) {
    neighbors.get(prerequisiteId)?.push(dependentId)
    neighbors.get(dependentId)?.push(prerequisiteId)
  }

  const order: number[] = []
  const seen = new Set<number>()
  for (const id of tasks.keys()) {
    if (seen.has(id)) continue
    const group = [id]
    seen.add(id)
    for (let cursor = 0; cursor < group.length; cursor++) {
      for (const next of neighbors.get(group[cursor]) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        group.push(next)
      }
    }
    order.push(...group)
  }
  return order
}

export function layoutPriorityOrbit(
  nodes: readonly PriorityGraphNode[],
  dependencies: readonly PriorityGraphEdge[],
  options: OrbitOptions = DEFAULT_ORBIT_OPTIONS
): OrbitLayout {
  const byId = new Map(nodes.map(task => [task.id, task]))
  const edges = usableEdges(dependencies, byId)
  const order = connectedOrder(byId, edges)
  let outerRadius = options.innerRadius
  const tasks: OrbitTask[] = []

  for (const [index, id] of order.entries()) {
    const task = byId.get(id)
    if (!task) continue

    const rank = Number.isFinite(task.priority) ? Math.max(task.priority, 1) : 1
    const radius = options.innerRadius + (rank - 1) * options.rankSpacing
    const hint = options.placements?.[id]
    const angle = hint?.angle ?? options.startAngle + index * TURN / order.length
    const inclination = hint?.inclination ?? [-0.15, 0.12, 0.21, -0.09][index % 4]
    tasks.push({ task, position: orbitPoint(radius, angle, inclination) })
    outerRadius = Math.max(outerRadius, radius)
  }

  return { tasks, edges, innerRadius: options.innerRadius, outerRadius, viewportPaddingScale: options.viewportPaddingScale }
}

export interface ScreenPoint {
  x: number
  y: number
  scale: number
  depth: number
}

export function orbitRing(radius: number) {
  return Array.from({ length: 73 }, (_, index) => orbitPoint(radius, index * TURN / 72))
}

export function createOrbitProjector(
  layout: OrbitLayout,
  camera: OrbitCamera,
  width: number,
  height: number
): (point: OrbitPoint) => ScreenPoint {
  const radius = Math.max(layout.outerRadius, 1)
  const distance = radius * 3.6
  const cy = Math.cos(camera.yaw)
  const sy = Math.sin(camera.yaw)
  const cp = Math.cos(camera.pitch)
  const sp = Math.sin(camera.pitch)
  const portrait = width < 450

  function rotate(point: OrbitPoint) {
    const x = point.x * cy - point.z * sy
    const z = point.x * sy + point.z * cy
    const y = point.y * cp + z * sp
    const depth = z * cp - point.y * sp
    const scale = distance / (distance + depth)
    // In a narrow pane, turn the long axis of the orbital plane up the screen.
    return { x: (portrait ? -y : x) * scale, y: (portrait ? -x : -y) * scale, scale, depth }
  }

  let extentX = portrait ? radius * 0.55 : radius
  let extentY = portrait ? radius : radius * 0.55
  for (const point of [...orbitRing(radius), ...layout.tasks.map(item => item.position)]) {
    const projected = rotate(point)
    extentX = Math.max(extentX, Math.abs(projected.x))
    extentY = Math.max(extentY, Math.abs(projected.y))
  }
  const paddingX = (portrait ? 52 : 110) * layout.viewportPaddingScale
  const paddingY = (portrait ? 50 : 84) * layout.viewportPaddingScale
  const zoom = Math.min(
    Math.max(width - paddingX, 20) / (extentX * 2),
    Math.max(height - paddingY, 20) / (extentY * 2)
  )

  return point => {
    const p = rotate(point)
    return { x: width / 2 + p.x * zoom, y: height / 2 + p.y * zoom, scale: p.scale, depth: p.depth }
  }
}
