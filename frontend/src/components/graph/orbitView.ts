import { DEFAULT_ORBIT_OPTIONS, type OrbitOptions, type OrbitPlacement, type PriorityGraphNode } from './priorityOrbitLayout'
import type { OrbitSector, OrbitSpacing, OrbitView } from '@/types'

const palettes = {
  slate: { background: '#111820', accent: '#aacedf' },
  copper: { background: '#1a1512', accent: '#dfbc96' },
  forest: { background: '#0e1311', accent: '#b8d9a0' },
  plum: { background: '#18141c', accent: '#cdb5de' },
  graphite: { background: '#141619', accent: '#d3c9b2' },
  ocean: { background: '#10191b', accent: '#a1cfca' }
} as const

type PaletteName = keyof typeof palettes

const paletteNames = Object.keys(palettes) as PaletteName[]
const hexColor = /^#[0-9a-f]{6}$/i
const rad = Math.PI / 180
const sectorAngle: Record<OrbitSector, number> = {
  right: 0, top: Math.PI / 2, left: Math.PI, bottom: -Math.PI / 2
}
const viewportPaddingScale: Record<OrbitSpacing, number> = { compact: 1.24, balanced: 1, roomy: 0.68 }

function dailyPalette(day: string): PaletteName {
  const timestamp = Date.parse(day + 'T00:00:00Z')
  if (!Number.isFinite(timestamp)) return 'slate'
  const ordinal = Math.floor(timestamp / 86_400_000)
  // Adjacent days use disjoint sets, while the date chooses within each set.
  const parity = ((ordinal % 2) + 2) % 2
  const candidates = paletteNames.filter((_, index) => index % 2 === parity)
  const hash = Math.imul(ordinal ^ (ordinal >>> 11), 2654435761) >>> 0
  return candidates[hash % candidates.length]
}

function channels(color: string) {
  return [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16))
}

function mix(from: string, to: string, amount: number) {
  const target = channels(to)
  return '#' + channels(from).map((value, index) =>
    Math.round(value + (target[index] - value) * amount).toString(16).padStart(2, '0')
  ).join('')
}

function luminance(color: string) {
  const [r, g, b] = channels(color).map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string) {
  const first = luminance(a) + 0.05
  const second = luminance(b) + 0.05
  return Math.max(first, second) / Math.min(first, second)
}

function readable(input: string, ink: string, surfaces: readonly string[], minimum = 4.5) {
  for (let step = 0; step < 10; step++) {
    const color = mix(input, ink, step / 10)
    if (surfaces.every(surface => contrast(color, surface) >= minimum)) return color
  }
  return ink
}

export function resolveOrbitAppearance(day: string, palette?: OrbitView['palette'], light = false) {
  let name: PaletteName | 'custom' = dailyPalette(day)
  let colors: { background: string; accent: string } = palettes[name]
  if (palette?.mode === 'fixed' && palette.name && Object.prototype.hasOwnProperty.call(palettes, palette.name)) {
    name = palette.name as PaletteName
    colors = palettes[name]
  }
  if (palette?.mode === 'custom' && hexColor.test(palette.background ?? '') && hexColor.test(palette.accent ?? '')) {
    name = 'custom'
    colors = { background: palette.background!, accent: palette.accent! }
  }
  // Let the automatic palette follow the workspace. Fixed palettes still
  // reproduce their specified backgrounds regardless of the system theme.
  const automatic = !palette || palette.mode === 'daily'
  const background = automatic
    ? light ? mix('#faf9fb', colors.accent, .083) : mix('#16161c', colors.background, .32)
    : colors.background
  const dark = contrast(background, '#ffffff') >= contrast(background, '#000000')
  const extreme = dark ? '#ffffff' : '#000000'
  const sameTone = dark ? '#000000' : '#ffffff'
  const surface = (amount: number) => {
    const tinted = mix(background, extreme, amount)
    return contrast(extreme, tinted) >= 4.5 ? tinted : mix(background, sameTone, amount)
  }
  const panel = surface(.046)
  const chrome = surface(.034)
  const surfaces = [background, panel, chrome]
  const ink = readable(dark ? '#e1e7df' : '#202724', extreme, surfaces)
  const muted = readable(mix(ink, background, .31), extreme, surfaces)
  const accent = readable(colors.accent, extreme, surfaces)

  return {
    name,
    style: {
      '--orbit-bg': background,
      '--orbit-chrome': chrome,
      '--orbit-panel': panel,
      '--orbit-hover': surface(.095),
      '--orbit-border': mix(background, ink, .18),
      '--orbit-ink': ink,
      '--orbit-muted': muted,
      '--orbit-accent': accent,
      '--orbit-warning': readable(dark ? '#c5a684' : '#825324', extreme, surfaces),
      '--orbit-line': mix(background, accent, .32),
      '--orbit-route': readable(mix(ink, accent, .45), extreme, [background], 3),
      '--route-in': readable(mix(accent, dark ? '#a5cbc3' : '#265c64', .68), extreme, surfaces),
      '--route-out': readable(mix(accent, dark ? '#ddd1a0' : '#6a5522', .66), extreme, surfaces),
      '--orbit-color-scheme': dark ? 'dark' : 'light'
    }
  }
}

export function resolveOrbitOptions(nodes: readonly PriorityGraphNode[], layout?: OrbitView['layout']): OrbitOptions {
  const visible = new Set(nodes.map(node => node.id))
  const sectors = new Map<OrbitSector, number[]>()
  for (const group of layout?.groups ?? []) {
    const members = sectors.get(group.sector) ?? []
    members.push(...group.taskIds.filter(id => visible.has(id)))
    sectors.set(group.sector, members)
  }

  const placements: Record<number, Partial<OrbitPlacement>> = {}
  for (const [sector, members] of sectors) {
    const span = Math.min(1.4, Math.max(0, members.length - 1) * 0.54)
    for (const [index, id] of members.entries()) {
      const offset = members.length > 1 ? (index / (members.length - 1) - 0.5) * span : 0
      placements[id] = { angle: sectorAngle[sector] + offset }
    }
  }
  for (const rule of layout?.placements ?? []) {
    if (!visible.has(rule.taskId)) continue
    placements[rule.taskId] = {
      angle: rule.angleDeg * rad,
      inclination: rule.inclinationDeg === undefined ? undefined : rule.inclinationDeg * rad
    }
  }

  return {
    ...DEFAULT_ORBIT_OPTIONS,
    viewportPaddingScale: viewportPaddingScale[layout?.spacing ?? 'balanced'],
    placements
  }
}
