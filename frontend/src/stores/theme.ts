import { defineStore } from 'pinia'
import { nextTick, ref } from 'vue'
import { eventColors } from '@/constants/eventColors'
import { eventPhases } from '@/constants/eventPhases'
import { isLowPower } from '@/composables/usePowerMode'
import type { EventPhase } from '@/types'

const THEME_KEY = 'catendar-theme'
const SHOW_TIME_KEY = 'catendar-show-time'
const BOARD_COLORS_KEY = 'catendar-board-column-colors'
const paletteValues = new Set(eventColors.map(color => color.value))
const defaultBoardColors: Record<EventPhase, string> = {
  todo: '#7663b5',
  progressing: '#3f83b8',
  done: '#3d8a70'
}

function loadBoardColors(): Record<EventPhase, string> {
  const colors = { ...defaultBoardColors }
  try {
    const stored = localStorage.getItem(BOARD_COLORS_KEY)
    if (!stored) return colors
    const saved: unknown = JSON.parse(stored)
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return colors
    for (const phase of eventPhases) {
      const value = (saved as Record<string, unknown>)[phase]
      if (typeof value === 'string' && paletteValues.has(value.toLowerCase())) {
        colors[phase] = value.toLowerCase()
      }
    }
  } catch {
    // Ignore damaged or unavailable preferences and keep the defaults.
  }
  return colors
}

function persistBoardColors(colors: Record<EventPhase, string>): boolean {
  try {
    localStorage.setItem(BOARD_COLORS_KEY, JSON.stringify(colors))
    return true
  } catch {
    return false
  }
}

function prefersDarkTheme(): boolean {
  const savedTheme = localStorage.getItem(THEME_KEY)
  if (savedTheme) return savedTheme === 'dark'
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

// Sample once per change so the waves can travel without frame-to-frame jitter.
function seedRipples(style: CSSStyleDeclaration) {
  const keys: string[] = []
  const between = (low: number, high: number) => low + Math.random() * (high - low)
  const side = Math.random() < .5 ? -1 : 1
  for (const id of ['a', 'b']) {
    const start = id === 'a' ? between(.21, .34) : between(.48, .62)
    const offset = between(.06, .18) * (id === 'a' ? side : -side)
    // Place the drop just ahead of the wash, on alternating sides of the diagonal.
    const values = {
      x: (start + .10 + offset) * 100 + '%',
      y: (start + .10 - offset) * 100 + '%',
      start: String(start),
      radius: between(24, 33) + 'vmin',
      // The second drop lands later, as the whole window is fading out.
      strength: String(id === 'a' ? between(.20, .30) : between(.26, .38))
    }
    for (const [name, value] of Object.entries(values)) {
      const key = `--ripple-${id}-${name}`
      style.setProperty(key, value)
      keys.push(key)
    }
  }
  return () => keys.forEach(key => style.removeProperty(key))
}

export const useThemeStore = defineStore('theme', () => {
  const isDark = ref(prefersDarkTheme())
  const showTime = ref(localStorage.getItem(SHOW_TIME_KEY) !== 'false')
  const boardColors = ref<Record<EventPhase, string>>(loadBoardColors())

  function columnColor(phase: EventPhase): string {
    return boardColors.value[phase]
  }

  function setColumnColor(phase: EventPhase, color: string): boolean {
    const normalized = color.toLowerCase()
    if (!paletteValues.has(normalized)) return false
    boardColors.value = { ...boardColors.value, [phase]: normalized }
    return persistBoardColors(boardColors.value)
  }

  function applyTheme() {
    document.documentElement.dataset.theme = isDark.value ? 'dark' : 'light'
  }

  // A second command can arrive before WebKit takes the first snapshot.
  let requestedDark = isDark.value
  let activeTransition: ViewTransition | undefined
  let clearRipples: (() => void) | undefined

  function finishTransition() {
    activeTransition = undefined
    clearRipples?.()
    clearRipples = undefined
    delete document.documentElement.dataset.themeTransition
  }

  function toggleTheme() {
    requestedDark = !requestedDark
    const root = document.documentElement
    activeTransition?.skipTransition()
    finishTransition()
    if (requestedDark === isDark.value) return

    function updateTheme() {
      isDark.value = requestedDark
      applyTheme()
      try {
        localStorage.setItem(THEME_KEY, isDark.value ? 'dark' : 'light')
      } catch {
        // Keep the chosen appearance for this session if storage is full.
      }
    }

    const saving = isLowPower()
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        (!saving && !CSS.supports('mask-position', 'calc(1px * mod(round(down, 2.5, 1), 2)) 0'))) {
      updateTheme()
      return
    }

    const transition = document.startViewTransition(async () => {
      if (activeTransition !== transition) return
      clearRipples = seedRipples(root.style)
      root.dataset.themeTransition = saving ? 'low-power' : ''
      updateTheme()
      await nextTick()
    })
    activeTransition = transition
    // A skipped transition rejects ready but still runs its update callback.
    void transition.ready.catch(() => {})
    void transition.finished.then(() => {
      if (activeTransition === transition) finishTransition()
    })
  }

  function toggleShowTime() {
    showTime.value = !showTime.value
    localStorage.setItem(SHOW_TIME_KEY, String(showTime.value))
  }

  applyTheme()

  return {
    isDark,
    showTime,
    boardColors,
    columnColor,
    setColumnColor,
    toggleTheme,
    toggleShowTime
  }
})
