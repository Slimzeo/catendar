import type { StagePoint as Point } from './kanbanOrbit'

export const flowStops = [[0, 0], [.17, .035], [.36, .14], [.55, .40], [.70, .77],
  [.80, 1], [.86, .88], [.93, .39], [.97, .10], [1, 0]] as const

export function smoothstep(value: number) {
  const t = Math.min(1, Math.max(0, value))
  return t * t * (3 - 2 * t)
}

export function setGradient(gradient: SVGLinearGradientElement, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y
  gradient.setAttribute('gradientTransform', `matrix(${dx} ${dy} ${-dy} ${dx} ${a.x} ${a.y})`)
}

const svgPoint = (p: Point) => p.x.toFixed(3) + ' ' + p.y.toFixed(3)
export const pathData = (a: Point, c: Point, b: Point) => 'M' + svgPoint(a) + ' Q' + svgPoint(c) + ' ' + svgPoint(b)

export function routeCurve(from: Point, to: Point, fromSize: number, toSize: number, bend: number, stacked: boolean) {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1
  const start = Math.min(fromSize / 2 + 4, length * .28)
  const end = Math.min(toSize / 2 + 5, length * .28)
  const a = { x: from.x + dx / length * start, y: from.y + dy / length * start }
  const b = { x: to.x - dx / length * end, y: to.y - dy / length * end }
  const lift = bend * Math.min(24, 5 + length * .087)
  const c = { x: (a.x + b.x) / 2 + (stacked ? 2 * lift : 0), y: (a.y + b.y) / 2 + (stacked ? 0 : 2 * lift) }
  const arcLength = (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y)) / 2
  return { a, b, c, length: arcLength }
}

type Curve = ReturnType<typeof routeCurve>
function sample({ a, b, c }: Curve, t: number) {
  const u = 1 - t
  return { x: u*u*a.x + 2*u*t*c.x + t*t*b.x, y: u*u*a.y + 2*u*t*c.y + t*t*b.y }
}
function tangent({ a, b, c }: Curve, t: number) {
  return { x: 2 * ((1-t)*(c.x-a.x) + t*(b.x-c.x)), y: 2 * ((1-t)*(c.y-a.y) + t*(b.y-c.y)) }
}

export interface LightPacket { progress: number; wait: number }
export function advanceLight(state: LightPacket, elapsed: number, shape: Curve, gradient: SVGLinearGradientElement, stroke: SVGPathElement) {
  if (state.wait > 0) {
    state.wait -= elapsed
    if (state.wait > 0) return
    elapsed = -state.wait
    state.wait = 0
  }
  const v = tangent(shape, state.progress)
  const pixelsPerT = Math.max(1, Math.hypot(v.x, v.y))
  const t = state.progress + elapsed * Math.min(98, shape.length / 2.1) / (1000 * pixelsPerT)
  if (t >= 1) {
    state.progress = 0
    state.wait = 4900
    stroke.setAttribute('stroke-opacity', '0')
    return
  }
  state.progress = t
  const span = Math.min(shape.length * .55, Math.max(14, Math.min(54, shape.length * .23))) / pixelsPerT
  const t0 = Math.max(0, t - .80 * span), t1 = Math.min(1, t + .20 * span)
  const start = sample(shape, t0), end = sample(shape, t1), slope = tangent(shape, t0)
  // A subsegment of the same quadratic keeps the tapered light on its dependency line.
  const control = { x: start.x + (t1-t0)*slope.x/2, y: start.y + (t1-t0)*slope.y/2 }
  setGradient(gradient, start, end)
  stroke.setAttribute('d', pathData(start, control, end))
  stroke.setAttribute('stroke-opacity', (smoothstep(t / .20) * smoothstep((1 - t) / .26)).toFixed(4))
}
