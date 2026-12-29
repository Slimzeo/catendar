import type { CalendarEvent } from '@/types'

const minerals = ['#e2b079', '#6795d4', '#8f7dc1', '#d18465', '#80b5ab', '#afc3dd', '#ad818f', '#4c98a9']
type Pigment = Pick<CalendarEvent, 'id' | 'phase' | 'color'>

// Stable across views, refreshes and input order. Never use titles or notes as seeds.
export function dayPortrait(day: string, events: readonly Pigment[]) {
  let seed = 2166136261
  function absorb(text: string) {
    for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619) >>> 0
  }
  absorb(day)
  const pigment = [0, 0, 0]
  const ordered = [...events].sort((a,b) => a.id - b.id)
  let count = 0
  for (const { id, phase, color } of ordered) {
    absorb('|' + id + phase + color)
    if (!/^#[a-f\d]{6}$/i.test(color)) continue
    const weight = phase === 'done' ? 2 : 1
    count += weight
    pigment.forEach((_, i) => { pigment[i] += parseInt(color.slice(1 + i*2, 3 + i*2), 16) * weight })
  }
  const base = minerals[(seed >>> 8) % minerals.length]
  const color = count ? '#' + pigment.map((total,i) => {
    const tint = parseInt(base.slice(1 + i*2, 3 + i*2), 16)
    return Math.round(total / count * .62 + tint * .38).toString(16).padStart(2, '0')
  }).join('') : base
  return { color, seed: seed % 65521, ring: seed % 5 === 0, tilt: (seed >>> 9) % 54 - 27 }
}
