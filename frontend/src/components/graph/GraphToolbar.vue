<script setup lang="ts">
defineProps<{
  zoom: number
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'layout'): void
  (event: 'fit'): void
}>()
</script>

<template>
  <div class="graph-toolbar" role="toolbar" aria-label="Graph tools">
    <button type="button" class="graph-tool" tabindex="0" aria-label="Auto layout" title="Auto layout" :disabled="disabled" @click="emit('layout')">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 6h14M3 10h9M3 14h5M15 10v7M12 14l3 3 3-3" />
      </svg>
      <span class="graph-tool-label">Auto layout</span>
    </button>
    <button type="button" class="graph-tool" tabindex="0" aria-label="Fit view" title="Fit view" :disabled="disabled" @click="emit('fit')">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />
      </svg>
      <span class="graph-tool-label">Fit view</span>
    </button>
    <span class="graph-zoom" aria-live="polite">{{ Math.round(zoom * 100) }}%</span>
  </div>
</template>

<style scoped>
.graph-toolbar {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-toolbar);
  box-shadow: var(--shadow-sm);
}

.graph-tool {
  display: inline-flex;
  height: 26px;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}

.graph-tool:hover:not(:disabled),
.graph-tool:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.graph-tool:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.graph-tool:disabled {
  cursor: default;
  opacity: 0.45;
}

.graph-tool svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.6;
}

.graph-zoom {
  min-width: 40px;
  padding: 0 6px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

@media (max-width: 720px) {
  .graph-tool-label {
    display: none;
  }

  .graph-tool {
    padding: 0 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .graph-tool {
    transition: none;
  }
}
</style>
