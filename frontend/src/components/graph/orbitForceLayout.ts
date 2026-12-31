import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, forceZ } from 'd3-force-3d'
import { placeOrbitLabels, projectOrbit, projectOrbitArrows } from './orbitProjection'
import type { OrbitLayout, OrbitOptions, OrbitPoint } from './priorityOrbitLayout'

const VIEWPORTS = [{ width: 358, height: 413 }, { width: 1022, height: 500 }]
const MAX_INCLINATION = Math.PI / 6

type Sample = ReturnType<typeof projectOrbit>

function sum(counts: number[]) {
  return counts.reduce((total, count) => total + count, 0)
}

function overlapPairs({ planets }: Sample) {
  let pairs = 0
  for (let i = 0; i < planets.length; i++) {
    const a = planets[i]
    for (let j = i + 1; j < planets.length; j++) {
      const b = planets[j]
      const dx = a.point.x - b.point.x
      const dy = a.point.y - b.point.y
      if (dx * dx + dy * dy < (a.radius + b.radius) ** 2) pairs++
    }
  }
  return pairs
}

function radius(point: OrbitPoint) {
  return Math.hypot(point.x, point.y, point.z)
}

function constrainToOrbit(point: OrbitPoint, orbitRadius: number) {
  const angle = Math.atan2(point.z, point.x)
  const tilt = Math.atan2(point.y, Math.hypot(point.x, point.z))
  const inclination = Math.max(-MAX_INCLINATION, Math.min(MAX_INCLINATION, tilt))
  const planarRadius = orbitRadius * Math.cos(inclination)
  return {
    x: planarRadius * Math.cos(angle),
    y: orbitRadius * Math.sin(inclination),
    z: planarRadius * Math.sin(angle)
  }
}

export function relaxOrbitPositions(layout: OrbitLayout, placements: OrbitOptions['placements'], ticks = 90) {
  // D3 mutates its inputs. Clone the coordinates and prerequisite links for the simulation.
  const points = layout.tasks.map(({ task, position }) => ({
    ...position,
    id: task.id,
    start: position,
    radius: radius(position),
    vx: 0,
    vy: 0,
    vz: 0,
    ...(placements?.[task.id] ? { fx: position.x, fy: position.y, fz: position.z } : {})
  }))
  type Point = typeof points[number]
  const links = layout.edges.map(edge => ({ source: edge.prerequisiteId, target: edge.dependentId }))
  const simulation = forceSimulation(points, 3)
    .stop()
    .alphaDecay(0.045)
    .velocityDecay(0.48)
    .force('links', forceLink<Point>(links).id(point => point.id).distance(97).strength(0.055))
    .force('collision', forceCollide(24).strength(0.9).iterations(2))
    .force('repulsion', forceManyBody().strength(-44))
    .force('homeX', forceX((point: Point) => point.start.x).strength(0.055))
    .force('homeY', forceY((point: Point) => point.start.y).strength(0.055))
    .force('homeZ', forceZ((point: Point) => point.start.z).strength(0.055))

  for (let tick = 0; tick < ticks; tick++) {
    simulation.tick()
    for (const point of points) {
      if (point.fx !== undefined || point.radius === 0) continue
      Object.assign(point, constrainToOrbit(point, point.radius))
      // Keep velocity tangent to the priority sphere after restoring its radius.
      const radialVelocity = (point.x * point.vx + point.y * point.vy + point.z * point.vz) / point.radius ** 2
      point.vx -= radialVelocity * point.x
      point.vy -= radialVelocity * point.y
      point.vz -= radialVelocity * point.z
    }
  }

  return points
}

export function separateOrbitPlanets(layout: OrbitLayout, { camera, placements }: OrbitOptions, orbitArc: number) {
  if (layout.tasks.length < 2 || layout.tasks.every(({ task }) => placements?.[task.id])) return layout

  // Sample fixed views so the same board arranges identically in the app and its offline preview.
  // Live camera motion, resizing and selection only change the projection.
  const offsets = orbitArc === 0 ? [0] : [0, -orbitArc, orbitArc]
  function samples(candidate: OrbitLayout) {
    return VIEWPORTS.map(size => {
      const views = offsets.map(offset => projectOrbit(candidate, { ...camera, yaw: camera.yaw + offset }, size))
      const pairs = views.map(overlapPairs)
      return { views, totalPairs: sum(pairs), peakPairs: Math.max(...pairs) }
    })
  }

  function labelVisibility(views: Sample[]) {
    const counts = views.map(view => placeOrbitLabels(view, projectOrbitArrows(layout.edges, view)).size)
    return { home: counts[0], fewest: Math.min(...counts), total: sum(counts) }
  }

  const initial = samples(layout)
  let best = layout
  let bestTotal = sum(initial.map(viewport => viewport.totalPairs))
  if (bestTotal === 0) return layout

  const points = relaxOrbitPositions(layout, placements)
  let initialLabels: ReturnType<typeof labelVisibility>[] | undefined

  // Try the same simulation at different displacements to trade off spacing and label placement.
  for (const amount of [0.25, 0.5, 0.75, 1]) {
    const tasks = layout.tasks.map((entry, index) => {
      const point = points[index]
      if (point.fx !== undefined || point.radius === 0) return entry
      const { position: start } = entry
      const position = constrainToOrbit({
        x: start.x + (point.x - start.x) * amount,
        y: start.y + (point.y - start.y) * amount,
        z: start.z + (point.z - start.z) * amount
      }, point.radius)
      return { task: entry.task, position }
    })
    const candidate = { ...layout, tasks }
    const viewports = samples(candidate)
    const total = sum(viewports.map(viewport => viewport.totalPairs))
    if (total >= bestTotal || viewports.some((viewport, index) =>
      viewport.totalPairs > initial[index].totalPairs || viewport.peakPairs > initial[index].peakPairs
    )) continue

    // In each viewport, protect the opening view and label coverage over the orbit.
    const required = initialLabels ??= initial.map(viewport => labelVisibility(viewport.views))
    if (viewports.some(({ views }, index) => {
      const labels = labelVisibility(views)
      const baseline = required[index]
      return labels.home < baseline.home || labels.fewest < baseline.fewest || labels.total < baseline.total
    })) continue

    best = candidate
    bestTotal = total
  }

  return best
}
