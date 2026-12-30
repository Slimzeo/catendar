<script setup lang="ts">
import { computed } from 'vue'
import { format, parseISO } from 'date-fns'
import { dayPortrait } from './dayPortrait'
import PlanetPrint from './PlanetPrint.vue'
const props = defineProps<{ day: string, motion: boolean }>()
const date = computed(() => parseISO(props.day))
const portrait = computed(() => dayPortrait(props.day, []))
</script>

<template>
  <div v-if="day" :key="day" class="quiet-orbit" :class="{ moving: motion }">
    <div class="engraving" aria-hidden="true">
      <span class="ellipse"><i /></span>
      <span class="ellipse outer"><i /></span>
      <planet-print class="world" :portrait="portrait" :diameter="248" />
    </div>
    <div class="dateline">
      <span>{{ format(date, 'EEEE') }}</span>
      <strong>{{ format(date, 'MMMM d') }}</strong>
      <small>没有任务</small>
    </div>
  </div>
</template>

<style scoped>
.quiet-orbit {
  position: absolute; inset: 0; pointer-events: none; display: grid;
  justify-items: center; align-content: center; container-type: size;
}
.engraving {
  position: relative; display: grid; place-items: center;
  width: min(35cqh, 36cqw, 248px); aspect-ratio: 1; margin-block: 3cqh 6cqh;
}
.world { width: 100%; font-size: 8cqmin; }
.ellipse {
  position: absolute; width: 205%; height: 58%; border: 1px solid color-mix(in srgb, var(--orbit-ink) 32%, transparent);
  border-radius: 50%; transform: rotate(-23deg);
}
.ellipse.outer { width: 290%; height: 128%; opacity: .52; }
.ellipse i {
  position: absolute; top: 50%; left: 0; width: 5%; aspect-ratio: 1; transform: translate(-50%, -50%);
  border-radius: 50%; background: radial-gradient(circle at 33% 26%, #f0ddc0, #98806d 41%, #2a2538 70%);
  box-shadow: 0 0 12px #fab58836;
}
.outer i { left: 100%; width: 1.6%; }
.dateline { text-align: center; display: grid; gap: 6px; }
.dateline span { font: 550 clamp(9px, 1.6cqh, 13px) var(--font-body, sans-serif); text-transform: uppercase; letter-spacing: .34em; }
.dateline strong { font: 400 clamp(30px, 8cqh, 68px)/1.12 'Baskerville', Georgia, serif; letter-spacing: -.04em; }
.dateline small { color: var(--orbit-muted); font-size: 12px; letter-spacing: .14em; }
@media (prefers-reduced-motion: no-preference) {
  .quiet-orbit { animation: emerge .62s ease-out both; }
  .moving .ellipse { animation: precession 32s ease-in-out infinite alternate; }
  .moving .outer { animation-direction: alternate-reverse; }
}
@keyframes precession { to { transform: rotate(-10deg); } }
@keyframes emerge { from { opacity: 0; scale: .92; } }
</style>
