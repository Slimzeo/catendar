<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ day: string }>()
const sky = ref<HTMLCanvasElement>()
// A few pinpoints at print scale. No per-pixel sky generation on entry.
function draw() {
  const canvas = sky.value
  if (!canvas) return
  const w = canvas.clientWidth, h = canvas.clientHeight
  if (!w || !h) return
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d')!
  let seed = Math.floor(Date.parse(props.day + 'T00:00:00Z') / 86400000) || 11
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  c.fillStyle = '#b0b4c6'
  for (let i = 0; i < w * h / 2350; i++) {
    const x = random() * w, y = random() * h
    const energy = random() ** 4
    c.globalAlpha = .16 + energy * .47
    c.beginPath()
    c.arc(x, y, .43 + .46 * energy, 0, Math.PI * 2)
    c.fill()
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
