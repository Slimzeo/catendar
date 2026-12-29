<script setup lang="ts">
import './orbitArt.css'
import { ref, watchPostEffect } from 'vue'
import { paintPlanet } from './orbitSurface'
import type { dayPortrait } from './dayPortrait'
const props = defineProps<{ portrait: ReturnType<typeof dayPortrait>, diameter: number }>()
const surface = ref<HTMLCanvasElement>()
watchPostEffect(() => {
  if (surface.value) paintPlanet(surface.value, props.portrait.color, props.portrait.seed, props.diameter)
})
</script>
<template>
  <span class="print" :style="{ '--task-color': portrait.color, '--tilt': portrait.tilt + 'deg' }" aria-hidden="true">
    <canvas ref="surface"/>
    <span v-if="portrait.ring" class="planet-ring" />
  </span>
</template>
<style scoped>
.print {
  display: block; position: relative; isolation: isolate; aspect-ratio: 1;
  border-radius: 50%; background: var(--task-color);
  box-shadow: 0 0 2px color-mix(in srgb, var(--task-color) 60%, white),
    0 0 1.4em color-mix(in srgb, var(--task-color) 28%, transparent);
}
canvas { width: 100%; height: 100%; display: block; border-radius: inherit; }
</style>
