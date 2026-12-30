import { createApp, defineComponent, h, ref } from 'vue'
import PriorityOrbitGraph from './components/graph/PriorityOrbitGraph.vue'
import type { PriorityGraphEdge, PriorityGraphNode } from './components/graph/priorityOrbitLayout'
import type { OrbitView } from './types'
import './styles/orbit-preview.css'

interface OrbitPreviewData {
  day: string
  nodes: PriorityGraphNode[]
  edges: PriorityGraphEdge[]
  view: OrbitView
}

const root = document.getElementById('catendar-orbit-preview')
const encoded = document.getElementById('orbit-preview-data')?.textContent

if (root && encoded) {
  const data: OrbitPreviewData = JSON.parse(encoded)
  const Preview = defineComponent({
    setup() {
      const autoOrbit = ref(data.view.motion?.autoOrbit ?? true)
      const selectedId = ref<number | null>(null)
      return () => h(PriorityOrbitGraph, {
        ...data,
        autoOrbit: autoOrbit.value,
        selectedId: selectedId.value,
        'onUpdate:autoOrbit': enabled => { autoOrbit.value = enabled },
        onActivate: id => { selectedId.value = id },
        onDismiss: () => { selectedId.value = null }
      })
    }
  })
  createApp(Preview).mount(root)
}
