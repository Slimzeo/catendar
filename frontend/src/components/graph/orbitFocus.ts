import type { StagePoint } from './kanbanOrbit'

export interface FocusRect { x: number; y: number; width: number; height: number }
export interface FocusNode extends StagePoint { id: number; size: number }
export interface FocusPoint extends StagePoint { scale: number }

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))

// Fit the entire dependency family in the visible part of the stage. Framing tracks
// the original projection; only coincident bodies need to part slightly in close-up.
export function focusComposition(nodes: FocusNode[], chain: ReadonlySet<number>, selected: number, rect: FocusRect) {
  const members = nodes.filter(node => chain.has(node.id))
  const anchor = members.find(node => node.id === selected)
  const result = new Map<number, FocusPoint>()
  if (!anchor || rect.width < 1 || rect.height < 1) return result

  const zoom = clamp(Math.sqrt(rect.width * rect.height / members.length) / 52, 1.2, 1.95)
  const largest = members.reduce((n, node) => Math.max(n, node.size), 0) * zoom * .63
  const padX = Math.min(rect.width * .23, largest + 20)
  const captionRoom = Math.min(20, rect.height * .12)
  const padY = Math.min((rect.height - captionRoom) * .46, largest + 25)
  const left = rect.x + padX, right = rect.x + rect.width - padX
  const top = rect.y + padY, bottom = rect.y + rect.height - padY - captionRoom
  let minX = anchor.x, maxX = anchor.x, minY = anchor.y, maxY = anchor.y
  for (const node of members) {
    minX = Math.min(minX, node.x); maxX = Math.max(maxX, node.x)
    minY = Math.min(minY, node.y); maxY = Math.max(maxY, node.y)
  }
  const scale = Math.min(2.9, (right - left) / Math.max(1, maxX - minX), (bottom - top) / Math.max(1, maxY - minY))
  const centerX = (minX + maxX) * .34 + anchor.x * .32
  const centerY = (minY + maxY) * .34 + anchor.y * .32
  const tx = clamp((left + right) / 2 - centerX * scale, left - minX * scale, right - maxX * scale)
  const ty = clamp((top + bottom) / 2 - centerY * scale, top - minY * scale, bottom - maxY * scale)
  for (const node of members) {
    result.set(node.id, { x: node.x * scale + tx, y: node.y * scale + ty,
      scale: zoom * (node.id === selected ? 1.2 : 1) })
  }

  const bodies = members.map(node => ({ point: result.get(node.id)!, radius: result.get(node.id)!.scale * node.size / 2 }))
  // A sweep keeps collision checks local even when a dependency family is large.
  for (let pass = 0; pass < 8; pass++) {
    bodies.sort((a, b) => a.point.x - b.point.x)
    let displaced = false
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j], dx = b.point.x - a.point.x, dy = b.point.y - a.point.y
        if (dx >= a.radius + largest + 12) break
        const distance = Math.hypot(dx, dy)
        const push = (a.radius + b.radius + 12 - distance) / 2
        if (push < .25) continue
        const x = distance ? dx / distance : .6, y = distance ? dy / distance : .8
        a.point.x = clamp(a.point.x - x * push, left, right); a.point.y = clamp(a.point.y - y * push, top, bottom)
        b.point.x = clamp(b.point.x + x * push, left, right); b.point.y = clamp(b.point.y + y * push, top, bottom)
        displaced = true
      }
    }
    if (!displaced) break
  }
  return result
}

// Captions may move above or alongside their body in a close-up. They never
// participate in sphere layout, so long titles can't push planets apart.
export function focusCaptions(nodes: { id: number; point: FocusPoint; radius: number; width: number; height: number }[],
  selected: number, rect: FocusRect) {
  const placed: FocusRect[] = []
  const forbidden = nodes.map(({ point, radius }) => ({
    x: point.x - radius - 2, y: point.y - radius - 2, width: 2 * radius + 4, height: 2 * radius + 4
  }))
  const labels = new Map<number, StagePoint>()
  const overlap = (a: FocusRect, b: FocusRect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const ordered = [...nodes].sort((a, b) => Number(b.id === selected) - Number(a.id === selected))
  for (const { id, point, radius, width, height } of ordered) {
    const centered = point.x - width / 2, gap = radius + 7
    const candidates = [
      [centered, point.y + gap], [centered, point.y - gap - height],
      [point.x + gap, point.y - height / 2], [point.x - gap - width, point.y - height / 2]
    ]
    let best: FocusRect | undefined, bestScore = Infinity
    for (const [x, y] of candidates) {
      const candidate = {
        x: clamp(x, rect.x + 4, rect.x + rect.width - width - 4),
        y: clamp(y, rect.y + 4, rect.y + rect.height - height - 4), width, height
      }
      let score = 0
      for (const body of forbidden) score += overlap(candidate, body) * 2
      for (const prior of placed) score += overlap(candidate, prior)
      if (score < bestScore) { bestScore = score; best = candidate }
      if (!score) break
    }
    placed.push(best!)
    labels.set(id, { x: best!.x - centered, y: best!.y - point.y })
  }
  return labels
}
