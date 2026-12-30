<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { format, parseISO } from 'date-fns'
import { NButton, NCard, NDatePicker, NInput, NModal, NSelect, NSwitch, useMessage } from 'naive-ui'
import type { EventEditField, CalendarEvent, EventInput, EventPhase } from '@/types'
import { eventPhases } from '@/constants/eventPhases'
import ColorPalettePicker from './ColorPalettePicker.vue'
import EventDescription from './EventDescription.vue'
import { useEventsStore } from '@/stores/events'

const props = withDefaults(defineProps<{
  show: boolean
  event?: CalendarEvent | null
  defaultDate?: string
  defaultTitle?: string
  defaultColor: string
  defaultPhase?: EventPhase
  initialFocus?: EventEditField
  variant?: 'board' | 'calendar'
  saving?: boolean
}>(), {
  event: null,
  defaultDate: '',
  defaultTitle: '',
  defaultPhase: 'todo',
  initialFocus: 'title',
  variant: 'calendar',
  saving: false
})

const emit = defineEmits<{
  (event: 'update:show', value: boolean): void
  (event: 'open-email', sourceURL: string): void
  (event: 'save', input: EventInput): void
  (event: 'request-delete', item: CalendarEvent): void
  (event: 'move-to-trash', item: CalendarEvent): void
}>()

const eventsStore = useEventsStore()
const message = useMessage()

const titleInputRef = ref<{ focus: () => void } | null>(null)
const descriptionInputRef = ref<{ focus: () => void } | null>(null)
const resultInputRef = ref<{ focus: () => void } | null>(null)
const formBodyRef = ref<HTMLElement | null>(null)
const formErrorRef = ref<HTMLElement | null>(null)
const descriptionEditing = ref(true)
const title = ref('')
const description = ref('')
const result = ref('')
const startDate = ref<number | null>(null)
const startTime = ref('09:00')
const endTime = ref('10:00')
const endDate = ref('')
const allDay = ref(true)
const selectedColor = ref(props.defaultColor)
const bold = ref(false)
const phase = ref<EventPhase>('todo')
const deadline = ref('')
const formError = ref('')
const titleError = ref('')
const dependencyError = ref('')
const newPrerequisiteId = ref<number | null>(null)
const showCalendarDetails = ref(false)
let initializing = false

const phaseOptions = eventPhases.map(value => ({ label: value, value }))

const isEditing = computed(() => Boolean(props.event?.id))
const isTask = computed(() => props.variant === 'board')
const prerequisites = computed(() => props.event ? eventsStore.prerequisitesFor(props.event.id) : [])
const dependents = computed(() => props.event ? eventsStore.dependentsFor(props.event.id) : [])
const prerequisiteOptions = computed(() => {
  if (!props.event) return []
  const existing = new Set(prerequisites.value.map(reference => reference.id))
  return eventsStore.events
    .filter(candidate => candidate.id !== props.event?.id && !existing.has(candidate.id))
    .map(candidate => ({ label: candidate.title, value: candidate.id }))
})
const canPreviewDescription = computed(() => isEditing.value && isRichDescription(description.value))
const modalTitle = computed(() => {
  if (isTask.value) return isEditing.value ? 'Edit task' : 'New task'
  return isEditing.value ? 'Edit event' : 'New event'
})
const titlePlaceholder = computed(() => (isTask.value ? 'Task title' : 'Event title'))
const submitLabel = computed(() => {
  if (isTask.value) return isEditing.value ? 'Save task' : 'Create task'
  return isEditing.value ? 'Save changes' : 'Create event'
})

watch(startDate, (value, previousValue) => {
  if (initializing || !value) return
  const previousDate = previousValue ? format(new Date(previousValue), 'yyyy-MM-dd') : ''
  if (!endDate.value || endDate.value === previousDate) {
    endDate.value = format(new Date(value), 'yyyy-MM-dd')
  }
}, { flush: 'sync' })

watch(
  () => props.show,
  show => {
    if (!show) return
    initializeForm()
    nextTick(() => {
      if (formBodyRef.value) formBodyRef.value.scrollTop = 0
      if (props.initialFocus === 'description') {
        descriptionInputRef.value?.focus()
        revealEditorElement(formBodyRef.value?.querySelector<HTMLElement>('.description-field') ?? null)
      } else if (props.initialFocus === 'result' && phase.value === 'progressing') {
        resultInputRef.value?.focus()
      } else {
        titleInputRef.value?.focus()
      }
    })
  },
  { immediate: true }
)

function revealEditorElement(element: HTMLElement | null) {
  const body = formBodyRef.value
  if (!element || !body) return
  const bodyRect = body.getBoundingClientRect()
  const elementRect = element.getBoundingClientRect()
  const padding = 8
  if (elementRect.height >= bodyRect.height - padding * 2) {
    body.scrollTop += elementRect.top - bodyRect.top - padding
    return
  }
  if (elementRect.top < bodyRect.top + padding) {
    body.scrollTop -= bodyRect.top + padding - elementRect.top
  } else if (elementRect.bottom > bodyRect.bottom - padding) {
    body.scrollTop += elementRect.bottom - (bodyRect.bottom - padding)
  }
}

function isRichDescription(value: string): boolean {
  return value.length > 120 || /https?:\/\/|www\.|catendar:\/\//i.test(value) || value.includes('\n')
}

function startDescriptionEdit() {
  descriptionEditing.value = true
  nextTick(() => {
    descriptionInputRef.value?.focus()
    revealEditorElement(formBodyRef.value?.querySelector<HTMLElement>('.description-field') ?? null)
  })
}

function showDescriptionPreview() {
  descriptionEditing.value = false
  nextTick(() => revealEditorElement(formBodyRef.value?.querySelector<HTMLElement>('.description-read') ?? null))
}

function revealFormError() {
  nextTick(() => revealEditorElement(formErrorRef.value))
}

function initializeForm() {
  formError.value = ''
  titleError.value = ''
  dependencyError.value = ''
  newPrerequisiteId.value = null
  showCalendarDetails.value = false
  descriptionEditing.value = props.initialFocus === 'description' || !isEditing.value ||
    !isRichDescription(props.event?.description || '')
  initializing = true

  try {
    if (props.event) {
      const start = parseISO(props.event.start)
      const end = props.event.end ? parseISO(props.event.end) : null
      title.value = props.event.title
      description.value = props.event.description || ''
      result.value = props.event.result || ''
      startDate.value = start.getTime()
      startTime.value = format(start, 'HH:mm')
      endTime.value = end ? format(end, 'HH:mm') : ''
      endDate.value = end ? format(end, 'yyyy-MM-dd') : format(start, 'yyyy-MM-dd')
      allDay.value = props.event.allDay
      selectedColor.value = props.event.color
      bold.value = props.event.bold
      phase.value = props.event.phase || props.defaultPhase
      deadline.value = props.event.deadline || ''
      return
    }

    const date = props.defaultDate ? parseISO(props.defaultDate) : new Date()
    title.value = props.defaultTitle
    description.value = ''
    result.value = ''
    startDate.value = date.getTime()
    startTime.value = '09:00'
    endTime.value = '10:00'
    endDate.value = format(date, 'yyyy-MM-dd')
    allDay.value = true
    selectedColor.value = props.defaultColor
    bold.value = false
    phase.value = props.defaultPhase
    deadline.value = ''
  } finally {
    initializing = false
  }
}

async function addPrerequisite() {
  if (!props.event || newPrerequisiteId.value == null || props.saving) return
  try {
    await eventsStore.addTaskDependency(newPrerequisiteId.value, props.event.id)
    dependencyError.value = ''
    newPrerequisiteId.value = null
    message.success('Prerequisite added')
  } catch (error) {
    dependencyError.value = error instanceof Error ? error.message : 'Could not add the prerequisite'
    message.error(dependencyError.value)
  }
}

async function removePrerequisite(id: number) {
  if (!props.event || props.saving) return
  try {
    await eventsStore.removeTaskDependency(id, props.event.id)
    dependencyError.value = ''
    message.success('Prerequisite removed')
  } catch (error) {
    dependencyError.value = error instanceof Error ? error.message : 'Could not remove the prerequisite'
    message.error(dependencyError.value)
  }
}

function moveToTrash() {
  if (props.event && !props.saving) emit('move-to-trash', props.event)
}

function handleSave() {
  if (props.saving) return
  const trimmedTitle = title.value.trim()
  formError.value = ''
  titleError.value = ''
  if (!trimmedTitle) {
    titleError.value = isTask.value
      ? 'Add a task title before saving.'
      : 'Add a title before saving.'
    titleInputRef.value?.focus()
    return
  }
  if (!startDate.value) {
    formError.value = 'Choose a date before saving.'
    showCalendarDetails.value = true
    revealFormError()
    return
  }
  if (!allDay.value && !startTime.value) {
    formError.value = 'Choose a start time.'
    showCalendarDetails.value = true
    revealFormError()
    return
  }

  const trimmedDeadline = deadline.value.trim()
  if (trimmedDeadline && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDeadline)) {
    formError.value = 'Use YYYY-MM-DD for the deadline.'
    revealFormError()
    return
  }

  const date = format(new Date(startDate.value), 'yyyy-MM-dd')
  const start = allDay.value ? `${date}T00:00:00` : `${date}T${startTime.value}:00`
  let end = start

  if (allDay.value) {
    const endDateValue = endDate.value && endDate.value >= date ? endDate.value : date
    end = `${endDateValue}T00:00:00`
  } else {
    const endDateValue = endDate.value && endDate.value > date ? endDate.value : date
    const endTimeValue = endTime.value || startTime.value
    end = `${endDateValue}T${endTimeValue}:00`
    if (end < start) {
      formError.value = 'End must not be earlier than start.'
      showCalendarDetails.value = true
      revealFormError()
      return
    }
  }

  const resultValue = result.value.trim()
  const input: EventInput = {
    title: trimmedTitle,
    description: description.value,
    start,
    end,
    allDay: allDay.value,
    color: selectedColor.value,
    bold: bold.value
  }
  if (phase.value !== props.event?.phase) input.phase = phase.value
  if (trimmedDeadline !== (props.event?.deadline || '')) input.deadline = trimmedDeadline
  if (resultValue !== (props.event?.result || '').trim()) input.result = resultValue
  emit('save', input)
}

function handleEditorKeydown(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
  if (event.key.toLowerCase() !== 's') return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat || props.saving) return
  handleSave()
}

</script>

<template>
  <n-modal
    :show="show"
    :mask-closable="!saving"
    :close-on-esc="!saving"
    @update:show="value => emit('update:show', value)"
  >
    <n-card
      class="event-card"
      :class="{ 'task-panel': isTask }"
      :bordered="false"
      closable
      :closable-disabled="saving"
      content-class="event-content"
      @close="emit('update:show', false)"
    >
      <template #header>
        <div class="task-heading">
          <span>{{ modalTitle }}</span>
          <span v-if="isTask && event" class="task-heading-name" :title="title">{{ title }}</span>
        </div>
      </template>
      <form id="event-form" class="event-form" @submit.prevent="handleSave" @keydown="handleEditorKeydown">
        <div
          ref="formBodyRef" class="form-body" :class="{ 'hide-scrollbar': isTask }"
          :tabindex="isTask ? 0 : undefined" :role="isTask ? 'region' : undefined"
          :aria-label="isTask ? 'Task details' : undefined"
        >
          <div class="form-group">
            <div class="label-row">
              <label for="event-title">Title</label>
              <button
                type="button"
                class="bold-button"
                :class="{ active: bold }"
                :aria-pressed="bold"
                title="Emphasize title"
                @click="bold = !bold"
              >
                B
              </button>
            </div>
            <n-input
              ref="titleInputRef"
              v-model:value="title"
              :input-props="{
                id: 'event-title',
                'aria-invalid': titleError ? 'true' : undefined,
                'aria-describedby': titleError ? 'event-title-error' : undefined
              }"
              :placeholder="titlePlaceholder"
              size="large"
              :disabled="saving"
              @input="titleError = ''; formError = ''"
            />
            <p v-if="titleError" id="event-title-error" class="field-error" role="alert">
              {{ titleError }}
            </p>
          </div>

          <div class="form-row phase-row">
            <div class="form-group deadline-field">
              <label for="event-deadline">Deadline <span class="optional">Optional</span></label>
              <div class="deadline-control">
                <input
                  id="event-deadline"
                  v-model="deadline"
                  type="date"
                  class="time-input date-input"
                  aria-label="Deadline"
                  :disabled="saving"
                />
                <button
                  v-if="deadline"
                  type="button"
                  class="clear-deadline"
                  :disabled="saving"
                  aria-label="Clear deadline"
                  @click="deadline = ''"
                >
                  Clear
                </button>
              </div>
            </div>
            <div class="form-group phase-field">
              <label>Phase</label>
              <n-select
                v-model:value="phase"
                :options="phaseOptions"
                :disabled="saving"
                aria-label="Phase"
              />
            </div>
          </div>

          <div v-if="isTask" class="form-group color-field task-color-field">
            <label>Color</label>
            <color-palette-picker v-model="selectedColor" />
          </div>

          <div class="form-group description-field">
            <div class="description-heading">
              <label id="event-description-label" :for="descriptionEditing ? 'event-description' : undefined">
                Description
                <span class="optional">Optional</span>
              </label>
              <button
                v-if="!descriptionEditing"
                type="button"
                class="description-action"
                :disabled="saving"
                @click="startDescriptionEdit"
              >
                Edit description
              </button>
              <button
                v-else-if="canPreviewDescription"
                type="button"
                class="description-action"
                :disabled="saving"
                @click="showDescriptionPreview"
              >
                Preview
              </button>
            </div>
            <n-input
              v-if="descriptionEditing"
              ref="descriptionInputRef"
              v-model:value="description"
              type="textarea"
              :input-props="{ id: 'event-description' }"
              placeholder="Notes, links, deadlines, or anything else"
              :autosize="{ minRows: 3, maxRows: 12 }"
              :disabled="saving"
            />
            <div v-else class="description-read" role="group" aria-labelledby="event-description-label">
              <event-description :text="description" full @open-email="source => emit('open-email', source)" />
            </div>
          </div>

          <div v-if="phase === 'progressing'" class="form-group result-field">
            <label for="event-result">
              Result
              <span class="optional">Optional</span>
            </label>
            <n-input
              ref="resultInputRef"
              v-model:value="result"
              type="textarea"
              :input-props="{ id: 'event-result' }"
              placeholder="Outcome, progress, or next step"
              :rows="3"
              :disabled="saving"
              @input="formError = ''"
            />
          </div>

          <div v-else-if="phase === 'done' && result.trim()" class="form-group result-field">
            <label>Result</label>
            <div class="result-readonly">{{ result }}</div>
          </div>

          <section v-if="isTask && event" class="dependency-section" aria-labelledby="event-dependencies">
            <h3 id="event-dependencies">Dependencies</h3>
            <div class="dependency-group">
              <span class="dependency-label">Prerequisites</span>
              <p v-if="!prerequisites.length" class="dependency-empty">None</p>
              <ul v-else class="dependency-list">
                <li v-for="reference in prerequisites" :key="reference.id">
                  <span class="dependency-title" :class="{ trashed: reference.trashed }">
                    {{ reference.trashed ? 'Task in Trash' : reference.title }}
                  </span>
                  <span v-if="!reference.trashed && reference.phase === 'done'" class="dependency-state">Done</span>
                  <button
                    type="button"
                    class="dependency-remove"
                    tabindex="0"
                    :disabled="saving"
                    :aria-label="reference.trashed ? 'Remove prerequisite in Trash' : `Remove prerequisite ${reference.title}`"
                    @click="removePrerequisite(reference.id)"
                  >Remove</button>
                </li>
              </ul>
              <div class="dependency-add">
                <n-select
                  v-model:value="newPrerequisiteId"
                  size="small"
                  :options="prerequisiteOptions"
                  placeholder="Add a prerequisite"
                  :disabled="saving"
                  aria-label="Add a prerequisite"
                />
                <n-button
                  size="small"
                  attr-type="button"
                  :disabled="saving || newPrerequisiteId == null"
                  @click="addPrerequisite"
                >Add</n-button>
              </div>
            </div>
            <div class="dependency-group">
              <span class="dependency-label">Unblocks</span>
              <p v-if="!dependents.length" class="dependency-empty">None</p>
              <ul v-else class="dependency-list">
                <li v-for="reference in dependents" :key="reference.id">
                  <span class="dependency-title" :class="{ trashed: reference.trashed }">
                    {{ reference.trashed ? 'Task in Trash' : reference.title }}
                  </span>
                  <span v-if="!reference.trashed && reference.phase === 'done'" class="dependency-state">Done</span>
                </li>
              </ul>
            </div>
            <p v-if="dependencyError" class="field-error" role="alert">{{ dependencyError }}</p>
          </section>

          <div class="calendar-details">
            <button
              v-if="isTask"
              type="button"
              class="details-toggle"
              :aria-expanded="showCalendarDetails"
              aria-controls="event-calendar-details"
              @click="showCalendarDetails = !showCalendarDetails"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5 5.5-5 5.5" /></svg>
              Calendar details
            </button>

            <div
              v-show="!isTask || showCalendarDetails"
              id="event-calendar-details"
              class="calendar-details-body"
            >
              <div class="form-row date-row">
                <div class="form-group date-field">
                  <label>Date</label>
                  <n-date-picker
                    v-model:value="startDate"
                    type="date"
                    :disabled="saving"
                    style="width: 100%"
                  />
                </div>
                <label class="all-day-control">
                  <span>
                    <strong>All day</strong>
                    <small>Hide start and end times</small>
                  </span>
                  <n-switch v-model:value="allDay" :disabled="saving" />
                </label>
              </div>

              <div v-if="!allDay" class="form-row time-row">
                <div class="form-group">
                  <label for="event-start-time">Start time</label>
                  <input id="event-start-time" v-model="startTime" type="time" class="time-input" :disabled="saving" />
                </div>
                <div class="form-group">
                  <label for="event-end-time">End time <span class="optional">Optional</span></label>
                  <input id="event-end-time" v-model="endTime" type="time" class="time-input" :disabled="saving" />
                </div>
                <div class="form-group">
                  <label for="event-end-date">End date</label>
                  <input id="event-end-date" v-model="endDate" type="date" class="time-input date-input" :disabled="saving" />
                </div>
              </div>

              <div v-if="!isTask" class="form-group color-field">
                <label>Color</label>
                <color-palette-picker v-model="selectedColor" />
              </div>
            </div>
          </div>

          <p v-if="formError" ref="formErrorRef" class="form-error" role="alert">{{ formError }}</p>
        </div>

        <footer class="form-actions">
          <div class="secondary-actions">
            <n-button v-if="event" type="error" ghost :disabled="saving" @click="emit('request-delete', event)">Delete</n-button>
            <n-button v-if="event && isTask" attr-type="button" quaternary :disabled="saving" @click="moveToTrash">
              Move to Trash
            </n-button>
            <span v-if="!event" />
          </div>

          <div class="primary-actions">
            <n-button :disabled="saving" @click="emit('update:show', false)">Cancel</n-button>
            <n-button type="primary" attr-type="submit" form="event-form" :loading="saving">
              {{ submitLabel }}
            </n-button>
          </div>
        </footer>
      </form>
    </n-card>
  </n-modal>
</template>

<style scoped>
.event-card {
  display: flex;
  width: min(520px, calc(100vw - 28px));
  max-height: calc(100vh - 24px);
  max-height: calc(100dvh - 24px);
  flex-direction: column;
  overflow: hidden;
}

.event-card.task-panel {
  position: fixed;
  top: 58px;
  right: 8px;
  bottom: 8px;
  left: auto;
  display: flex;
  width: min(440px, calc(100vw - 16px));
  height: calc(100vh - 66px);
  height: calc(100dvh - 66px);
  max-height: none;
  margin: 0;
  flex-direction: column;
  overflow: hidden;
}

@media (prefers-reduced-motion: no-preference) {
  .event-card.task-panel {
    animation: task-panel-in var(--motion-normal) var(--ease-out);
  }
  @keyframes task-panel-in {
    from { translate: 14px 0; }
  }
}

.event-card :deep(.n-card-header) {
  flex: 0 0 auto;
  padding: 14px 18px 10px;
}

.event-card :deep(.event-content) {
  display: flex;
  min-height: 0;
  padding: 0;
  flex: 1 1 auto;
  flex-direction: column;
  overflow: hidden;
}

.event-form {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

.form-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 0 18px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.form-body:focus-visible {
  outline: 1px solid var(--focus-ring);
  outline-offset: -1px;
}

.form-group {
  min-width: 0;
  margin-bottom: 17px;
}

.form-group > label,
.label-row label {
  display: block;
  margin-bottom: 7px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 650;
}

.optional {
  margin-left: 4px;
  color: var(--text-tertiary);
  font-size: 10px;
  font-weight: 500;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.label-row label {
  margin-bottom: 0;
}

.bold-button {
  display: grid;
  width: 28px;
  height: 28px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.bold-button:hover,
.bold-button.active {
  border-color: var(--primary-color);
  background: var(--primary-muted);
  color: var(--primary-color);
}

.bold-button:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.form-row {
  display: flex;
  gap: 14px;
}

.form-row .form-group {
  flex: 1;
}

.phase-row {
  align-items: flex-end;
}

.phase-field {
  flex: 0 0 150px !important;
}

.deadline-control {
  display: flex;
  align-items: center;
  gap: 7px;
}

.deadline-control .date-input {
  min-width: 0;
  flex: 1;
}

.clear-deadline {
  flex: 0 0 auto;
  padding: 5px 8px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.clear-deadline:hover,
.clear-deadline:focus-visible {
  border-color: var(--primary-color);
  background: var(--primary-muted);
  color: var(--primary-color);
}

.clear-deadline:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.date-row {
  align-items: center;
}

.date-field {
  flex: 1.2 !important;
}

.all-day-control {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 4px 0 17px;
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 9px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  cursor: pointer;
}

.all-day-control span {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.all-day-control strong {
  font-size: 12px;
  font-weight: 650;
}

.all-day-control small {
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.time-input {
  width: 100%;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  outline: none;
  background: var(--bg-elevated);
  color: var(--text-primary);
  color-scheme: light;
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

[data-theme='dark'] .time-input {
  color-scheme: dark;
}

.time-input:hover {
  border-color: var(--primary-color);
}

.time-input:focus-visible {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

.description-field {
  margin-bottom: 17px;
}

.description-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 7px;
}

.description-heading label {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 650;
}

.description-action {
  flex: 0 0 auto;
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--primary-color);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.description-action:hover,
.description-action:focus-visible {
  color: var(--text-primary);
}

.description-action:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.description-read {
  --description-font-size: 13px;
  --description-color: var(--text-primary);
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-secondary);
}

.task-heading {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.task-heading > :first-child { flex: none; }
.event-card :deep(.n-card-header__main) { min-width: 0; }
.task-heading-name {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.result-readonly {
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.field-error {
  margin: 6px 0 0;
  color: var(--danger-color);
  font-size: 12px;
  line-height: 1.45;
}

.dependency-section {
  margin-bottom: 17px;
  padding-top: 13px;
  border-top: 1px solid var(--border-soft);
}

.dependency-section h3 {
  margin: 0 0 10px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 650;
}

.dependency-group + .dependency-group {
  margin-top: 11px;
}

.dependency-label {
  display: block;
  margin-bottom: 4px;
  color: var(--text-tertiary);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.dependency-empty {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 11.5px;
}

.dependency-list {
  display: flex;
  margin: 0;
  padding: 0;
  flex-direction: column;
  gap: 3px;
  list-style: none;
}

.dependency-list li {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
  padding: 3px 5px;
  border-radius: 5px;
  background: var(--bg-secondary);
  font-size: 11.5px;
}

.dependency-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dependency-title.trashed {
  color: var(--text-tertiary);
  text-decoration: line-through;
}

.dependency-state {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: 9.5px;
}

.dependency-remove {
  flex: 0 0 auto;
  padding: 1px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-tertiary);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.dependency-remove:hover,
.dependency-remove:focus-visible {
  background: var(--bg-hover);
  color: var(--danger-color);
}

.dependency-remove:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.dependency-add {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.dependency-add :deep(.n-select) {
  min-width: 0;
  flex: 1;
}

.secondary-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.calendar-details {
  margin-bottom: 14px;
  padding-top: 13px;
  border-top: 1px solid var(--border-soft);
}

.details-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  text-align: left;
  cursor: pointer;
}

.details-toggle:hover,
.details-toggle:focus-visible {
  color: var(--text-primary);
}

.details-toggle:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.details-toggle svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
  transition: transform 140ms ease;
}

.details-toggle[aria-expanded='true'] svg {
  transform: rotate(90deg);
}

.calendar-details-body {
  padding-top: 12px;
}

.color-field {
  margin-bottom: 0;
}

.color-field.task-color-field {
  margin-bottom: 17px;
}

.form-error {
  margin: 0 0 10px;
  color: var(--danger-color);
  font-size: 12px;
  line-height: 1.45;
}

.form-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 0;
  padding: 14px 18px 18px;
  border-top: 1px solid var(--border-soft);
  background: var(--bg-elevated);
}

.primary-actions {
  display: flex;
  gap: 8px;
}

@media (max-width: 640px) {
  .event-card.task-panel {
    inset: 0;
    width: 100%;
    max-width: none;
    height: 100vh;
    height: 100dvh;
    max-height: none;
    margin: 0;
    border-radius: 0;
    box-shadow: none;
  }

  @media (prefers-reduced-motion: no-preference) {
  .event-card.task-panel {
    animation: task-panel-in var(--motion-normal) var(--ease-out);
  }
  @keyframes task-panel-in {
    from { translate: 14px 0; }
  }
}

.event-card :deep(.n-card-header) {
    padding: 12px 16px 8px;
  }

  .event-card :deep(.event-content) {
    padding: 0;
  }

  .form-body {
    padding: 0 16px;
  }

  .form-actions {
    padding: 12px 16px 16px;
  }
}

@media (max-width: 520px) {
  .form-row {
    flex-direction: column;
    gap: 0;
  }

  .phase-field {
    flex: 1 !important;
  }

  .all-day-control {
    margin-top: 0;
  }

  .form-actions,
  .secondary-actions,
  .primary-actions {
    flex-wrap: wrap;
  }

  .form-actions { gap: 8px; }
}

@media (max-height: 320px) {
  .form-actions {
    gap: 8px;
    padding: 8px 14px 10px;
  }

  .form-body {
    padding: 0 14px;
  }
}

@media (max-height: 240px) {
  .event-card.task-panel {
    height: 100vh;
    height: 100dvh;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(440px, 100vw);
    max-height: none;
  }

  @media (prefers-reduced-motion: no-preference) {
  .event-card.task-panel {
    animation: task-panel-in var(--motion-normal) var(--ease-out);
  }
  @keyframes task-panel-in {
    from { translate: 14px 0; }
  }
}

.event-card :deep(.n-card-header) {
    padding: 8px 14px 5px;
  }
}
</style>
