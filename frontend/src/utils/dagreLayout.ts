import dagre from '@dagrejs/dagre'
import type { CalendarEvent, TaskDependency, TaskPosition } from '@/types'

export const GRAPH_NODE_WIDTH = 200
export const GRAPH_NODE_HEIGHT = 56

export interface GraphPoint {
  x: number
  y: number
}

const POSITION_GAP = 20

function overlaps(
  left: GraphPoint,
  right: GraphPoint
): boolean {
  return left.x < right.x + GRAPH_NODE_WIDTH + POSITION_GAP &&
    left.x + GRAPH_NODE_WIDTH + POSITION_GAP > right.x &&
    left.y < right.y + GRAPH_NODE_HEIGHT + POSITION_GAP &&
    left.y + GRAPH_NODE_HEIGHT + POSITION_GAP > right.y
}

function placeMissingNode(base: GraphPoint, occupied: GraphPoint[]): GraphPoint {
  const columnStep = GRAPH_NODE_WIDTH + POSITION_GAP
  const rowStep = GRAPH_NODE_HEIGHT + POSITION_GAP
  for (let attempt = 0; attempt < 2000; attempt++) {
    const column = attempt % 20
    const row = Math.floor(attempt / 20)
    const candidate = {
      x: Math.round(base.x + column * columnStep),
      y: Math.round(base.y + row * rowStep)
    }
    if (!occupied.some(existing => overlaps(candidate, existing))) {
      return candidate
    }
  }
  return { x: Math.round(base.x), y: Math.round(base.y + 101 * rowStep) }
}

/**
 * Explicit left-to-right dependency layout. Edges point from prerequisite to
 * dependent, so Dagre ranks prerequisites earlier. This only computes node
 * geometry; priority order remains a Board concern.
 */
export function layoutTaskGraph(
  events: CalendarEvent[],
  dependencies: TaskDependency[]
): Map<number, GraphPoint> {
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({
    rankdir: 'LR',
    ranksep: 64,
    nodesep: 20,
    marginx: 32,
    marginy: 32
  })

  const ids = new Set(events.map(event => event.id))
  for (const event of events) {
    graph.setNode(String(event.id), {
      width: GRAPH_NODE_WIDTH,
      height: GRAPH_NODE_HEIGHT
    })
  }
  for (const dependency of dependencies) {
    if (!ids.has(dependency.prerequisite.id) || !ids.has(dependency.dependent.id)) continue
    graph.setEdge(String(dependency.prerequisite.id), String(dependency.dependent.id))
  }

  dagre.layout(graph)

  const positions = new Map<number, GraphPoint>()
  for (const event of events) {
    const node = graph.node(String(event.id))
    if (!node) continue
    positions.set(event.id, {
      x: Math.round(node.x - GRAPH_NODE_WIDTH / 2),
      y: Math.round(node.y - GRAPH_NODE_HEIGHT / 2)
    })
  }
  return positions
}

export function graphPositionsFrom(
  events: CalendarEvent[],
  dependencies: TaskDependency[],
  saved: TaskPosition[]
): { positions: Map<number, GraphPoint>; missing: boolean } {
  const visible = new Set(events.map(event => event.id))
  const positions = new Map<number, GraphPoint>()
  for (const position of saved) {
    if (!visible.has(position.eventId)) continue
    positions.set(position.eventId, { x: position.x, y: position.y })
  }
  const missingEvents = events.filter(event => !positions.has(event.id))
  if (!missingEvents.length) {
    return { positions, missing: false }
  }

  // Graph membership can change after a create or restore. Keep every saved
  // manual coordinate and place only the new nodes near their Dagre candidates,
  // offsetting until they clear the existing cards.
  const candidates = layoutTaskGraph(events, dependencies)
  const occupied = [...positions.values()]
  for (const event of missingEvents) {
    const candidate = candidates.get(event.id) ?? { x: 32, y: 32 }
    const placed = placeMissingNode(candidate, occupied)
    positions.set(event.id, placed)
    occupied.push(placed)
  }
  return { positions, missing: true }
}
