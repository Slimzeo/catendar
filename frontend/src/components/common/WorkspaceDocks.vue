<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

type DropTarget = 'idea' | 'trash'
interface Idea {
  id: number
  title: string
  description: string
}
const props = defineProps<{
  viewMode: 'board' | 'graph' | 'month'
  dragging: boolean
  hoverTarget: DropTarget | null
  ideas: readonly Idea[]
  busy?: boolean
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  'drop-task': [target: DropTarget, id: number, sourceDay?: string, sourcePhase?: string]
  'show-trash': []
  'create-idea': [text: string, saved: () => void]
  'restore-idea': [id: number]
  'discard-idea': [id: number]
}>()

const draftKey = 'catendar-idea-blank-draft'
const draft = ref(localStorage.getItem(draftKey) ?? '')
watch(draft, text => {
  if (text) localStorage.setItem(draftKey, text)
  else localStorage.removeItem(draftKey)
}, { flush: 'sync' })

const ideaCorner = ref<HTMLElement | null>(null)
const ideaButton = ref<HTMLButtonElement | null>(null)
const note = ref<HTMLTextAreaElement | null>(null)
const expanded = ref<number | null>(null)
const nativeHover = ref<DropTarget | null>(null)
const draggedIdea = ref<number | null>(null)
const dragActive = computed(() => props.dragging || draggedIdea.value !== null)
const narrowQuery = matchMedia('(max-width: 580px), (max-height: 380px)')
const narrow = ref(narrowQuery.matches)
const pageIndex = ref(0)
const pageSize = computed(() => narrow.value ? 1 : 3)
const pageCount = computed(() => Math.ceil(props.ideas.length / pageSize.value))
const stars = computed(() => props.ideas.slice(pageIndex.value * pageSize.value, (pageIndex.value + 1) * pageSize.value))
watch(pageCount, count => { pageIndex.value = Math.max(0, Math.min(pageIndex.value, count - 1)) })
watch(() => props.ideas[0]?.id, () => { pageIndex.value = 0 })
function nextIdeas() { pageIndex.value = (pageIndex.value + 1) % pageCount.value }

async function showIdeas(id?: number) {
  expanded.value = id ?? null
  open.value = true
  await nextTick()
  if (id === undefined) note.value?.focus({ preventScroll: true })
  else ideaCorner.value?.querySelector<HTMLButtonElement>(`[data-idea-row="${id}"]`)?.focus()
}

async function closeIdeas() {
  open.value = false
  await nextTick()
  ideaButton.value?.focus({ preventScroll: true })
}

function outside(event: Event) {
  if (draggedIdea.value === null && event.target instanceof Node && !ideaCorner.value?.contains(event.target)) open.value = false
}
watch(open, (visible, _, onCleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside)
  })
})

function save() {
  if (props.busy || !draft.value.trim()) return
  const text = draft.value
  emit('create-idea', text, () => {
    if (draft.value === text) draft.value = ''
    if (open.value) note.value?.focus({ preventScroll: true })
  })
}

function startIdeaDrag(event: DragEvent, id: number) {
  if (props.busy || !event.dataTransfer) { event.preventDefault(); return }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-catendar-idea', String(id))
  draggedIdea.value = id
}
function endIdeaDrag() {
  draggedIdea.value = null
  nativeHover.value = null
}
function accepts(event: DragEvent, target: DropTarget) {
  if (props.busy) return false
  const types = Array.from(event.dataTransfer?.types ?? [])
  if (draggedIdea.value !== null) return target === 'trash' && types.includes('application/x-catendar-idea')
  return props.dragging && types.includes('application/x-catendar-task')
}
function dragOver(event: DragEvent, target: DropTarget) {
  if (!accepts(event, target)) return
  event.preventDefault()
  event.stopPropagation()
  nativeHover.value = target
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}
function dragLeave(event: DragEvent) {
  if (event.currentTarget instanceof Node && event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)) return
  nativeHover.value = null
}
function drop(event: DragEvent, target: DropTarget) {
  nativeHover.value = null
  if (!accepts(event, target) || !event.dataTransfer) return
  event.preventDefault()
  event.stopPropagation()
  if (draggedIdea.value !== null) {
    const id = Number(event.dataTransfer.getData('application/x-catendar-idea'))
    if (id === draggedIdea.value && props.ideas.some(idea => idea.id === id)) emit('discard-idea', id)
    endIdeaDrag()
    return
  }
  const id = Number(event.dataTransfer.getData('application/x-catendar-task'))
  if (!Number.isSafeInteger(id) || id < 1) return
  emit('drop-task', target, id, event.dataTransfer.getData('application/x-catendar-task-day'),
    event.dataTransfer.getData('application/x-catendar-task-phase'))
}

watch(() => props.dragging, dragging => {
  nativeHover.value = null
  if (dragging) open.value = false
})
function resize() { narrow.value = narrowQuery.matches }
onMounted(() => narrowQuery.addEventListener('change', resize))
onUnmounted(() => narrowQuery.removeEventListener('change', resize))
</script>

<template>
  <div class="workspace-docks" :class="{ 'is-dragging': dragActive, 'dragging-idea': draggedIdea !== null }">
    <div ref="ideaCorner" class="idea-corner" @keydown.esc.stop.prevent="closeIdeas">
      <button
        ref="ideaButton" type="button" class="dock-button idea-button" data-workspace-drop="idea"
        :class="{ 'drop-hover': (hoverTarget ?? nativeHover) === 'idea' }" aria-label="Idea Blank"
        title="Idea Blank" :aria-expanded="open" aria-haspopup="dialog" :aria-controls="open ? 'idea-blank' : undefined"
        @click="open ? closeIdeas() : showIdeas()" @dragover="dragOver($event, 'idea')"
        @dragleave="dragLeave" @drop="drop($event, 'idea')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.4 16.2c0-1.7-2.8-2.9-2.8-6.3a6.4 6.4 0 0 1 12.8 0c0 3.4-2.8 4.6-2.8 6.3m-7.2 0h7.2m-6.4 3h5.6m-4 2.2h2.4" /></svg>
        <span v-if="dragging" aria-hidden="true">Idea</span>
      </button>

      <div v-if="viewMode === 'graph' && stars.length && !open && !dragging"
        class="idea-constellation" role="group" aria-label="Ideas on the graph">
        <svg aria-hidden="true" class="star-trails" width="85" height="76" viewBox="0 0 85 76">
          <path d="M0 64 Q7 65 14 63" />
          <path v-if="stars.length >= 2" d="M0 64 Q19 64 37 39" />
          <path v-if="stars.length >= 3" d="M0 64 Q23 69 62 15" />
        </svg>
        <button v-for="(idea, i) in stars" :key="idea.id" type="button" class="idea-star"
          :class="'star-' + (i + 1)" :data-idea-node="idea.id" :title="idea.title"
          :draggable="!busy" @dragstart="startIdeaDrag($event, idea.id)" @dragend="endIdeaDrag" @click="showIdeas(idea.id)">
          <span aria-hidden="true" class="star-core" /><span class="star-name">{{ idea.title }}</span>
        </button>
        <button v-if="pageCount > 1" type="button" class="more-stars" title="Next ideas"
          :aria-label="`Next ideas, page ${pageIndex + 1} of ${pageCount}`" @click="nextIdeas">
          <span aria-hidden="true">{{ pageIndex + 1 }}/{{ pageCount }}</span>
          <svg viewBox="0 0 8 12" aria-hidden="true"><path d="m2 3 3 3-3 3" /></svg>
        </button>
      </div>

      <Transition name="idea-sheet">
        <section v-if="open" id="idea-blank" data-idea-panel class="idea-sheet" role="dialog" aria-label="Idea Blank">
          <header>
            <h2>Idea Blank</h2>
            <button type="button" class="close" aria-label="Close Idea Blank" @click="closeIdeas">×</button>
          </header>
          <form @submit.prevent="save">
            <textarea ref="note" v-model="draft" rows="3" aria-label="Idea text" placeholder="Write an idea…"
              @keydown.meta.enter.prevent="save" @keydown.ctrl.enter.prevent="save" />
            <button type="submit" class="save" :disabled="busy || !draft.trim()">Save idea</button>
          </form>
          <ul v-if="ideas.length" class="idea-list">
            <li v-for="idea in ideas" :key="idea.id">
              <button type="button" class="idea-title" :data-idea-row="idea.id" :aria-expanded="expanded === idea.id"
                :draggable="!busy" @dragstart="startIdeaDrag($event, idea.id)" @dragend="endIdeaDrag"
                @click="expanded = expanded === idea.id ? null : idea.id">{{ idea.title }}</button>
              <div v-if="expanded === idea.id" class="idea-details">
                <p v-if="idea.description && idea.description !== idea.title">{{ idea.description }}</p>
                <button type="button" :disabled="busy" @click="emit('restore-idea', idea.id)">Add to board</button>
                <button type="button" class="discard" :disabled="busy" @click="emit('discard-idea', idea.id)">Move to Trash</button>
              </div>
            </li>
          </ul>
        </section>
      </Transition>
    </div>

    <button type="button" class="dock-button trash-button" data-workspace-drop="trash" title="Trash" aria-label="Trash"
      :class="{ 'drop-hover': (hoverTarget ?? nativeHover) === 'trash' }"
      @click="emit('show-trash')" @dragover="dragOver($event, 'trash')" @dragleave="dragLeave" @drop="drop($event, 'trash')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16m-11.5 0V4.5h7V7m-10 0 1 13h11l1-13m-8.5 4v6m4-6v6" /></svg>
      <span v-if="dragActive" aria-hidden="true">Trash</span>
    </button>
  </div>
</template>

<style scoped>
.workspace-docks {
  --dock-margin: 16px;
  --dock-size: 38px;
  position: absolute; inset: 0; pointer-events: none; z-index: 5;
}
.workspace-docks button { font-family: inherit; cursor: pointer; }
.workspace-docks button:focus-visible, .idea-sheet textarea:focus-visible {
  outline: 2px solid var(--primary-color); outline-offset: 2px;
}
.idea-corner, .trash-button { position: absolute; bottom: var(--dock-margin); }
.idea-corner { left: var(--dock-margin); }
.trash-button { right: var(--dock-margin); }
.dock-button {
  display: flex; position: relative; align-items: center; justify-content: center; gap: 6px;
  min-width: var(--dock-size); height: var(--dock-size); padding: 0 8px;
  border: 1px solid var(--border-strong); border-radius: calc(var(--dock-size) / 2);
  color: var(--text-secondary); background: var(--bg-elevated); box-shadow: var(--shadow-sm);
  pointer-events: auto; font-size: 13px; font-weight: 600;
}
.trash-button { position: absolute; }
.dock-button svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linecap: round; stroke-linejoin: round; }
.dock-button:is(:hover, [aria-expanded='true']) { color: var(--text-primary); background: var(--bg-hover); }
.is-dragging .trash-button, .is-dragging:not(.dragging-idea) .idea-button {
  height: 49px; min-width: 90px; border-radius: 16px;
}
.dock-button.drop-hover {
  color: var(--primary-color); border-color: currentColor; background: var(--bg-elevated);
  box-shadow: 0 0 0 4px var(--primary-muted);
}
.dock-button.trash-button.drop-hover {
  color: var(--danger-color); box-shadow: 0 0 0 4px color-mix(in srgb, currentColor 14%, transparent);
}

/* Short spokes group unscheduled ideas around their dock, apart from directed task edges. */
.idea-constellation {
  position: absolute; bottom: 4px; left: calc(var(--dock-size) - 1px);
  width: min(220px, calc(100vw - 190px)); height: 76px;
}
.star-trails { position: absolute; inset: 0 auto auto 0; fill: none; stroke: var(--primary-color); opacity: .36; }
.idea-star, .more-stars {
  position: absolute; display: flex; align-items: center; gap: 6px; pointer-events: auto;
  max-width: calc(100% - var(--indent)); min-height: 22px; padding: 1px 4px;
  border: 0; border-radius: 6px; background: transparent; color: var(--text-secondary); font-size: 11px;
}
.idea-star { left: var(--indent); }
.star-1 { --indent: 8px; top: 52px; }
.star-2 { --indent: 31px; top: 28px; }
.star-3 { --indent: 56px; top: 4px; }
.star-name {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 1px 4px; border-radius: 4px;
  background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
}
.star-core {
  width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
  border: 1px solid var(--primary-color); background: var(--bg-elevated);
  box-shadow: 0 0 5px color-mix(in srgb, var(--primary-color) 35%, transparent);
}
.idea-star:hover .star-name, .idea-star:focus-visible .star-name { color: var(--text-primary); background: var(--bg-elevated); }
.more-stars {
  --indent: 0px; left: calc(1px - var(--dock-size)); bottom: calc(var(--dock-size) - 2px);
  width: var(--dock-size); justify-content: center; gap: 2px; padding: 0;
  font-size: 10px; font-variant-numeric: tabular-nums;
  color: var(--text-secondary); background: color-mix(in srgb, var(--bg-elevated) 94%, transparent);
}
.more-stars svg { width: 7px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.3; }
.more-stars:hover { color: var(--text-primary); }

.idea-sheet {
  position: absolute; bottom: calc(100% + 8px); left: 0; width: min(320px, calc(100vw - 32px));
  max-height: calc(100dvh - 132px); overflow-y: auto; overscroll-behavior: contain; pointer-events: auto;
  background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border-strong);
  border-radius: 14px; box-shadow: var(--shadow-md); padding: 14px;
}
.idea-sheet header, .idea-sheet form { display: flex; }
.idea-sheet header { justify-content: space-between; align-items: center; margin-bottom: 9px; }
.idea-sheet h2 { margin: 0; font-size: 15px; }
.idea-sheet .close { border: 0; background: transparent; color: var(--text-secondary); font-size: 19px; width: 26px; height: 26px; }
.idea-sheet form { flex-direction: column; align-items: flex-end; gap: 7px; }
.idea-sheet textarea {
  width: 100%; padding: 9px 10px; border: 1px solid var(--border-soft); border-radius: 8px;
  resize: vertical; min-height: 60px; max-height: 34vh;
  color: var(--text-primary); background: var(--bg-primary); font: inherit; line-height: 1.45;
}
.idea-sheet .save, .idea-details button {
  border: 0; border-radius: 7px; padding: 4px 9px; background: var(--primary-muted); color: var(--text-primary);
}
.idea-sheet button:disabled { opacity: .45; cursor: default; }
.idea-list { list-style: none; padding: 7px 0 0; margin: 10px 0 0; border-top: 1px solid var(--border-soft); }
.idea-title {
  width: 100%; border: 0; border-radius: 5px; padding: 6px 3px; background: transparent;
  color: var(--text-primary); text-align: start; font-size: 13px; overflow-wrap: anywhere;
}
.idea-details .discard { margin-left: 6px; color: var(--text-secondary); background: transparent; }
.idea-details .discard:hover { color: var(--danger-color); }
.workspace-docks button[draggable='true'] { -webkit-user-drag: element; user-select: none; cursor: grab; }
.idea-title:hover, .idea-sheet .close:hover { background: var(--bg-hover); }
.idea-details { padding: 3px 3px 7px; }
.idea-details p { margin: 0 0 8px; color: var(--text-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 600px), (max-height: 380px) {
  .workspace-docks { --dock-margin: 10px; }
  .idea-sheet { max-height: calc(100dvh - 108px); }
}
@media (prefers-reduced-motion: no-preference) {
  .dock-button { transition: color .12s, background-color .12s, box-shadow .12s; }
  .idea-sheet-enter-active, .idea-sheet-leave-active { transition: opacity .14s, transform .14s var(--ease-out); }
  .idea-sheet-enter-from, .idea-sheet-leave-to { opacity: 0; transform: translateY(4px); }
}
</style>
