<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ day: string }>()
const sky = ref<HTMLCanvasElement>()
// Sample a thin, warped cloud belt on a small grid. The stars are drawn
// separately at display resolution. Neither layer needs a frame loop.
function draw() {
  const canvas = sky.value
  if (!canvas || !canvas.clientWidth || !canvas.clientHeight) return
  const w = canvas.clientWidth, h = canvas.clientHeight
  const ratio = Math.min(devicePixelRatio, 2)
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  const c = canvas.getContext('2d')!
  c.scale(ratio, ratio)
  let seed = Math.floor(Date.parse(props.day + 'T00:00:00Z') / 86400000) || 11
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const table = Float32Array.from({ length: 4096 }, random)
  function noise(x: number, y: number) {
    const a = Math.floor(x), b = Math.floor(y), base = a + b * 47
    const u = x - a, v = y - b
    return (1 - v) * ((1 - u) * table[base & 4095] + u * table[(base + 1) & 4095]) +
      v * ((1 - u) * table[(base + 47) & 4095] + u * table[(base + 48) & 4095])
  }
  const dust = document.createElement('canvas')
  dust.width = Math.min(640, Math.round(w / 2))
  dust.height = Math.min(480, Math.round(h / 2))
  const dc = dust.getContext('2d')!
  const cloud = dc.createImageData(dust.width, dust.height)
  const shift = random() * .23 - .1
  for (let y = 0; y < dust.height; y++) {
    for (let x = 0; x < dust.width; x++) {
      const u = x / dust.width, v = y / dust.height
      const warp = noise(5*u, 3*v)
      const t = v - .74 + .48*u + shift + (warp - .5) * .39
      let grain = 0
      for (let f = 1; f <= 64; f *= 2) grain += (noise(f * u * 9, f * t * 4) - .5) / Math.sqrt(f)
      const haze = Math.exp(-13*t*t) * Math.max(0, .48 + grain)
      const filament = Math.exp(-89*t*t) * Math.max(0, .29 - grain)
      const i = (y * dust.width + x) * 4
      cloud.data[i] = 79 + 143 * filament
      cloud.data[i + 1] = 131 + 34 * filament
      cloud.data[i + 2] = 218 - 43 * filament
      cloud.data[i + 3] = 42 * haze + 26 * filament
    }
  }
  dc.putImageData(cloud, 0, 0)
  c.drawImage(dust, 0, 0, w, h)
  for (let i = 0; i < w * h / 290; i++) {
    const x = random() * w, y = random() * h
    const energy = random() ** 5
    const r = .24 + .68 * energy
    c.globalAlpha = .25 + energy * .67
    c.fillStyle = random() < .18 ? '#ffe4b3' : '#d5e7ff'
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fill()
    if (energy > .975) {
      const flare = c.createRadialGradient(x, y, 0, x, y, 7)
      flare.addColorStop(0, '#f4faffb0')
      flare.addColorStop(.28, '#9bc8ff24')
      flare.addColorStop(1, '#6e96fd00')
      c.fillStyle = flare
      c.fillRect(x - 9, y - 9, 18, 18)
    }
  }
}
const observer = new ResizeObserver(draw)
onMounted(() => observer.observe(sky.value!))
watch(() => props.day, draw, { flush: 'post' })
onUnmounted(() => observer.disconnect())
</script>

<template><canvas ref="sky" class="sky-field" aria-hidden="true" /></template>

<style scoped>
.sky-field {
  position: absolute; inset: -3%; width: 106%; height: 106%; pointer-events: none;
  transform: translate(var(--sky-x, 0), var(--sky-y, 0));
}
@media (prefers-reduced-motion: no-preference) {
  .sky-field { transition: transform .25s ease-out, opacity .45s; }
}
</style>
