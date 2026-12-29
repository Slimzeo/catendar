<script setup lang="ts">
import type { EventEditField } from '@/types'
import { computed, defineAsyncComponent, h, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { format } from 'date-fns'
import { NButton, NModal, useMessage } from 'naive-ui'
import MonthlyCalendar from './components/calendar/MonthlyCalendar.vue'
import AppToolbar from './components/common/AppToolbar.vue'
import DailyBoard from './components/board/DailyBoard.vue'
import TrashDock from './components/board/TrashDock.vue'
import WorkspaceDocks from './components/common/WorkspaceDocks.vue'
import GraphWorkspace from './components/graph/GraphWorkspace.vue'
import AiRunBox from './components/ai-sync/AiRunBox.vue'
import AiQuickActions, { type AiQuickAction } from './components/ai-sync/AiQuickActions.vue'
import DayEventsDrawer from './components/event/DayEventsDrawer.vue'
import DeleteEventDialog from './components/event/DeleteEventDialog.vue'
import { isPlainEscape, type ShortcutAction } from './shortcuts'
import { useWorkspaceMotion } from './composables/useWorkspaceMotion'
import { useDaylight } from './composables/useDaylight'
import { useShortcutKeys } from './composables/useShortcutKeys'
import { useCalendarStore, type CalendarView } from './stores/calendar'
import { useConversationSyncStore } from './stores/conversationSync'
import { useEventsStore } from './stores/events'
import { useSyncSourcesStore } from './stores/syncSources'
import { aiSyncApi, organizeApi } from './services/api'
import type { AISyncStatus, CalendarEvent, EmailMessage, EventInput, EventPhase, OrganizeStatus } from './types'

const loadEventModal = () => import('./components/event/EventModal.vue')
const loadSettingsModal = () => import('./components/settings/SettingsModal.vue')
const loadEmailSourceModal = () => import('./components/ai-sync/EmailSourceModal.vue')
const EventModal = defineAsyncComponent(loadEventModal)
const SettingsModal = defineAsyncComponent(loadSettingsModal)
const EmailSourceModal = defineAsyncComponent(loadEmailSourceModal)

const calendarStore = useCalendarStore()
const sources = useSyncSourcesStore()
const eventsStore = useEventsStore()
const conversationStore = useConversationSyncStore()
const message = useMessage()

const toolbarMenuOpen = ref(false)
const nativeMenu = ref(false)
const quickActions = ref<InstanceType<typeof AiQuickActions> | null>(null)
const showTrash = ref(false)
const showIdeas = ref(false)
const dockBusy = ref(false)
const taskDragging = ref(false)
type DockTarget = 'idea' | 'trash'
const dockHover = ref<DockTarget | null>(null)
const graphWorkspace = ref<InstanceType<typeof GraphWorkspace> | null>(null)

function openTrash() {
  showIdeas.value = false
  showTrash.value = true
  void eventsStore.fetchTrash()
}

function setTaskDrag(active: boolean) {
  taskDragging.value = active
  if (!active) dockHover.value = null
}

async function dockAction(change: () => Promise<void>) {
  if (dockBusy.value) return
  dockBusy.value = true
  try {
    await change()
  } catch (error) {
    message.error(errorMessage(error, 'Could not update the workspace'))
  } finally {
    dockBusy.value = false
  }
}

function trashFeedback(id: number, canUndo: boolean) {
  if (!canUndo) { message.success('Moved to Trash'); return }
  const notice = message.success(() => [
    'Moved to Trash · ',
    h(NButton, { text: true, onClick: () => dockAction(async () => {
      await eventsStore.restoreTaskFromTrash(id)
      notice.destroy()
    }) }, { default: () => 'Undo' })
  ], { duration: 4500 })
}

function dropTask(target: DockTarget, id: number, sourceDay?: string, sourcePhase?: string) {
  const day = calendarStore.focusedDate
  const task = eventsStore.boardEventsForDay(day).find(card => card.id === id)
  if (!task || (sourceDay && sourceDay !== day) || (sourcePhase && sourcePhase !== task.phase) || eventsStore.isMoving(id)) return
  return dockAction(async () => {
    if (target === 'trash') {
      await eventsStore.moveTaskToTrash(id, day)
      trashFeedback(id, day === format(new Date(), 'yyyy-MM-dd'))
    } else {
      await eventsStore.parkIdea(id, day)
      message.success('Moved to Idea')
    }
  })
}

function createIdea(text: string, saved: () => void) {
  return dockAction(async () => { await eventsStore.createIdea(text); saved() })
}

function restoreIdea(id: number) {
  return dockAction(async () => {
    await eventsStore.restoreIdea(id, calendarStore.focusedDate)
    message.success('Added to the board')
  })
}

function discardIdea(id: number) {
  return dockAction(async () => {
    await eventsStore.discardIdea(id)
    trashFeedback(id, true)
  })
}

const showEventModal = ref(false)
const editingEvent = ref<CalendarEvent | null>(null)
const defaultDate = ref('')
const defaultTitle = ref('')
const defaultPhase = ref<EventPhase>('todo')
const modalVariant = ref<'board' | 'calendar'>('calendar')
const modalBoardDay = ref('')
const savingEvent = ref(false)
const initialField = ref<EventEditField>('title')
const board = ref<InstanceType<typeof DailyBoard> | null>(null)
const boardQuickActive = ref(false)
const pendingDelete = ref<CalendarEvent | null>(null)

const showSettings = ref(false)
const settingsModal = ref<InstanceType<typeof SettingsModal> | null>(null)
type SettingsIntent = 'general' | 'ai-sync' | 'ai-config'
const settingsTab = ref<SettingsIntent>('general')
const showAISyncStatus = ref(false)
const aiSyncStatus = ref<AISyncStatus>({
  state: 'idle',
  emailCount: 0,
  readEmails: 0,
  unreadableEmails: 0,
  created: 0,
  skipped: 0,
  rejected: 0,
  conflicts: 0
})
let aiSyncPoller: ReturnType<typeof setInterval> | null = null
let modalPreloadTimer: ReturnType<typeof setTimeout> | null = null
const emailStarting = ref(false)
const emailRunOrigin = ref<CalendarView | null>(null)
let emailStatusRequest = 0
let emailPreviewRequest = 0
const isAISyncing = computed(() => aiSyncStatus.value.state === 'running')
const showEmailSource = ref(false)
const emailSourceLoading = ref(false)
const sourceEmail = ref<EmailMessage | null>(null)
const aiSyncCounts = computed(() => {
  const status = aiSyncStatus.value
  const parts = [`${status.created} created`, `${status.skipped} skipped`]
  if (status.rejected) parts.push(`${status.rejected} rejected`)
  if (status.conflicts) parts.push(`${status.conflicts} conflicts`)
  if (status.unreadableEmails) parts.push(`${status.unreadableEmails} unreadable`)
  return parts.join(' · ')
})

const showOrganize = ref(false)
const organizeInstruction = ref('')
const organizeStatus = ref<OrganizeStatus>({ state: 'idle', applied: 0 })
const organizeError = ref('')
const organizeNotice = ref('')
const organizeRunning = computed(() => organizeStatus.value.state === 'running')
const organizeStarting = ref(false)
const organizeBusy = computed(() => organizeRunning.value || organizeStarting.value)
const organizeRequestedDay = ref('')
type OrganizeOrigin = 'button' | 'overflow' | 'menu' | 'launcher'
const organizeOrigin = ref<OrganizeOrigin>('button')
const organizeRunDay = computed(() => {
  if (!organizeBusy.value) return ''
  if (organizeStarting.value) return organizeRequestedDay.value
  return organizeStatus.value.day || organizeRequestedDay.value
})
let organizePoller: ReturnType<typeof setInterval> | null = null
let organizeStatusRequest = 0
let organizeCancelRequested = false

const showDayDrawer = ref(false)
const selectedDayDate = ref('')
const drawerSide = ref<'left' | 'right'>('left')

const selectedDayEvents = computed(() => {
  if (!selectedDayDate.value) return []
  return eventsStore.eventsByDate[selectedDayDate.value] || []
})

function openDayDrawer(date: string) {
  selectedDayDate.value = date
  showDayDrawer.value = true
}

function openBoardFromDrawer(date: string) {
  showDayDrawer.value = false
  calendarStore.goToDate(date)
  calendarStore.setView('board')
}

function openSettings(tab: SettingsIntent) {
  settingsTab.value = tab
  showSettings.value = true
}

async function openAISync() {
  if (!sources.active.codex && !sources.active.email) return
  openSettings('ai-sync')
  // This manual action opens the sync settings. A click during a run only
  // reveals the current status; it never queues a second run.
  if (!sources.active.codex || conversationStore.running || conversationStore.starting) return
  await conversationStore.start()
}

function defaultCreateDate() {
  return calendarStore.viewMode === 'month'
    ? format(new Date(), 'yyyy-MM-dd')
    : calendarStore.focusedDate
}

function openCreateModal(date = defaultCreateDate(), phase: EventPhase = 'todo', title = '') {
  showDayDrawer.value = false
  editingEvent.value = null
  defaultDate.value = date
  defaultTitle.value = title
  defaultPhase.value = phase
  initialField.value = 'title'
  modalVariant.value = calendarStore.viewMode === 'month' ? 'calendar' : 'board'
  modalBoardDay.value = modalVariant.value === 'board' ? date : ''
  showEventModal.value = true
}

function openCreateDetails(phase: EventPhase, title: string) {
  openCreateModal(calendarStore.focusedDate, phase, title)
}

function openEditModal(event: CalendarEvent, focus: EventEditField = 'title') {
  showDayDrawer.value = false
  editingEvent.value = event
  defaultDate.value = ''
  defaultTitle.value = ''
  initialField.value = focus
  modalVariant.value = calendarStore.viewMode === 'month' ? 'calendar' : 'board'
  modalBoardDay.value = modalVariant.value === 'board' ? calendarStore.focusedDate : ''
  showEventModal.value = true
}

async function handleSave(input: EventInput) {
  if (savingEvent.value) return
  savingEvent.value = true
  const task = modalVariant.value === 'board'
  const saved: EventInput = task && modalBoardDay.value
    ? { ...input, boardDay: modalBoardDay.value }
    : input
  try {
    if (editingEvent.value?.id) {
      await eventsStore.updateEvent(editingEvent.value.id, saved)
      message.success(task ? 'Task saved' : 'Changes saved')
    } else {
      await eventsStore.createEvent(saved)
      message.success(task ? 'Task created' : 'Event created')
    }
    showEventModal.value = false
  } catch {
    message.error(eventsStore.error || (task ? 'Could not save the task' : 'Could not save the event'))
  } finally {
    savingEvent.value = false
  }
}

function requestDelete(item: CalendarEvent) {
  if (!savingEvent.value && !pendingDelete.value) pendingDelete.value = item
}

function cancelDelete() {
  if (!savingEvent.value) pendingDelete.value = null
}

async function confirmDelete() {
  if (savingEvent.value || !pendingDelete.value) return
  const id = pendingDelete.value.id
  savingEvent.value = true
  const task = calendarStore.viewMode !== 'month'
  try {
    await eventsStore.deleteEvent(id)
    message.success(task ? 'Task deleted' : 'Event deleted')
    pendingDelete.value = null
    showEventModal.value = false
  } catch {
    message.error(eventsStore.error || (task ? 'Could not delete the task' : 'Could not delete the event'))
  } finally {
    savingEvent.value = false
  }
}

async function startAISync() {
  if (!sources.active.email || emailStarting.value || isAISyncing.value) return
  emailStarting.value = true
  emailRunOrigin.value = calendarStore.viewMode
  emailStatusRequest++
  showAISyncStatus.value = true
  try {
    aiSyncStatus.value = await aiSyncApi.start()
    startAISyncPolling()
  } catch (error) {
    const detail = errorMessage(error, 'Could not start email sync')
    message.error(detail)
    showAISyncStatus.value = false
    if (sources.active.email && /not configured|not available|not installed/i.test(detail)) {
      openSettings('ai-config')
    }
  } finally {
    emailStarting.value = false
  }
}

async function cancelAISync() {
  try {
    await aiSyncApi.cancel()
  } catch (error) {
    message.error(errorMessage(error, 'Could not cancel email sync'))
  }
}

async function openSourceEmail(sourceURL: string) {
  if (!sources.active.email) return
  const request = ++emailPreviewRequest
  showEmailSource.value = true
  emailSourceLoading.value = true
  sourceEmail.value = null
  try {
    const email = await aiSyncApi.getSourceEmail(sourceURL)
    if (request === emailPreviewRequest) sourceEmail.value = email
  } catch (error) {
    if (request !== emailPreviewRequest) return
    showEmailSource.value = false
    message.error(errorMessage(error, 'Could not read source email'))
  } finally {
    if (request === emailPreviewRequest) emailSourceLoading.value = false
  }
}

function startAISyncPolling() {
  stopAISyncPolling()
  aiSyncPoller = setInterval(() => void pollAISyncStatus(), 650)
}

function stopAISyncPolling() {
  if (aiSyncPoller) clearInterval(aiSyncPoller)
  aiSyncPoller = null
}

async function pollAISyncStatus() {
  if (emailStarting.value) return
  const request = ++emailStatusRequest
  try {
    const previousState = aiSyncStatus.value.state
    const status = await aiSyncApi.status()
    if (request !== emailStatusRequest) return
    aiSyncStatus.value = status
    if (status.state === 'running') {
      showAISyncStatus.value = true
      if (!aiSyncPoller) startAISyncPolling()
      return
    }
    stopAISyncPolling()
    if (previousState !== 'running') return
    if (status.state === 'succeeded') {
      await eventsStore.fetchEvents()
      if (sources.active.email) message.success(`Email sync complete · ${aiSyncCounts.value}`)
    } else if (status.state === 'cancelled') {
      if (sources.active.email) message.info('Email sync cancelled')
    } else if (status.state === 'failed') {
      if (sources.active.email) message.error(status.message || 'Email sync failed')
    }
  } catch (error) {
    stopAISyncPolling()
    if (sources.active.email) message.error(errorMessage(error, 'Could not read email sync status'))
  }
}

function openOrganize(origin: OrganizeOrigin = 'button') {
  if (calendarStore.viewMode === 'month' && !organizeBusy.value) return
  if (!showOrganize.value) organizeOrigin.value = origin
  showOrganize.value = true
  if (organizeRunning.value) startOrganizePolling()
}

async function restoreOrganizeFocus() {
  await nextTick()
  if (organizeOrigin.value === 'launcher' && quickActions.value) {
    quickActions.value.focusTrigger()
    return
  }
  const preferred = organizeOrigin.value === 'overflow' ? '.overflow-button' : '.organize-button'
  for (const selector of [preferred, '.organize-button', '.overflow-button', '.view-picker [aria-pressed="true"]']) {
    const target = document.querySelector<HTMLButtonElement | HTMLSelectElement>(`header.toolbar ${selector}`)
    if (target && !target.disabled && target.getClientRects().length > 0) {
      target.focus({ preventScroll: true })
      return
    }
  }
}

async function closeOrganize() {
  if (!showOrganize.value) return
  showOrganize.value = false
  await restoreOrganizeFocus()
}

async function startOrganizeRun() {
  if (organizeBusy.value) return
  const instruction = organizeInstruction.value.trim()
  if (!instruction) return
  organizeError.value = ''
  organizeNotice.value = ''
  organizeCancelRequested = false
  organizeRequestedDay.value = calendarStore.focusedDate
  organizeStarting.value = true
  try {
    const status = await organizeApi.start(calendarStore.focusedDate, instruction)
    organizeStatus.value = status
    organizeStarting.value = false
    if (organizeCancelRequested && status.state === 'running') {
      organizeCancelRequested = false
      await organizeApi.cancel()
    }
    if (status.state === 'running') {
      startOrganizePolling()
    } else {
      await finishOrganize(status)
    }
  } catch (error) {
    organizeStarting.value = false
    organizeError.value = errorMessage(error, 'Could not start Organize')
    message.error(organizeError.value)
  }
}

async function cancelOrganizeRun() {
  if (!organizeBusy.value) return
  if (organizeStarting.value && !organizeRunning.value) organizeCancelRequested = true
  try {
    await organizeApi.cancel()
  } catch (error) {
    organizeError.value = errorMessage(error, 'Could not cancel Organize')
    message.error(organizeError.value)
  }
}

function startOrganizePolling() {
  stopOrganizePolling()
  organizePoller = setInterval(() => void pollOrganizeStatus(), 600)
}

function stopOrganizePolling() {
  if (organizePoller) clearInterval(organizePoller)
  organizePoller = null
}

async function pollOrganizeStatus() {
  const request = ++organizeStatusRequest
  try {
    const status = await organizeApi.status()
    if (request !== organizeStatusRequest) return
    organizeStatus.value = status
    if (status.state === 'running') {
      if (!organizePoller) startOrganizePolling()
      return
    }
    stopOrganizePolling()
    await finishOrganize(status)
  } catch (error) {
    stopOrganizePolling()
    organizeError.value = errorMessage(error, 'Could not read the Organize status')
    message.error(organizeError.value)
  }
}

async function finishOrganize(status: OrganizeStatus) {
  await eventsStore.fetchEvents()
  if (status.state === 'succeeded') {
    const wasOpen = showOrganize.value
    showOrganize.value = false
    organizeInstruction.value = ''
    organizeError.value = ''
    organizeNotice.value = ''
    message.success(status.applied ? 'Organized' : 'No changes needed')
    if (wasOpen) await restoreOrganizeFocus()
  } else if (status.state === 'cancelled') {
    organizeNotice.value = 'Cancelled'
    message.info('Cancelled')
  } else if (status.state === 'failed') {
    organizeError.value = status.message || 'Organize failed'
    message.error(organizeError.value)
  }
}

async function moveTaskToTrash(item: CalendarEvent) {
  if (savingEvent.value) return
  savingEvent.value = true
  try {
    await eventsStore.moveTaskToTrash(item.id, calendarStore.focusedDate)
    showEventModal.value = false
    message.success('Moved to Trash')
  } catch (error) {
    message.error(errorMessage(error, eventsStore.error || 'Could not move the task to Trash'))
  } finally {
    savingEvent.value = false
  }
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string' && error) return error
  return fallback
}

const editingOrDeleting = computed(() => showEventModal.value || !!pendingDelete.value)
const otherDialogOpen = computed(() => showSettings.value || showEmailSource.value || showDayDrawer.value || showTrash.value)
const workspaceCommandsBlocked = computed(() => editingOrDeleting.value || otherDialogOpen.value || showOrganize.value || boardQuickActive.value)
const area = ref<HTMLElement | null>(null)
const daylight = useDaylight()
const pinch = useWorkspaceMotion(area, () => workspaceCommandsBlocked.value || taskDragging.value || showIdeas.value)
watch(workspaceCommandsBlocked, blocked => { if (blocked) showIdeas.value = false })
watch(() => calendarStore.viewMode, () => { showIdeas.value = false; setTaskDrag(false) })
let restoreSettingsLauncher = false

let followingQuickSync = false
watch(() => conversationStore.status.state, state => {
  if (!followingQuickSync || state === 'running') return
  followingQuickSync = false
  if (showSettings.value) return
  if (state === 'failed') message.error(conversationStore.status.message || 'Conversation sync failed')
  if (state === 'succeeded') message.success('Conversations synced')
  if (state === 'cancelled') message.info('Conversation sync cancelled')
})

async function handleQuickAction(action: AiQuickAction) {
  if (action === 'organize') {
    openOrganize('launcher')
    return
  }
  if (action !== 'sync') {
    restoreSettingsLauncher = true
    openSettings(action === 'settings' ? 'ai-config' : 'ai-sync')
    return
  }
  if (!sources.active.codex) {
    await startAISync()
    return
  }
  if (conversationStore.running || conversationStore.starting) return
  await conversationStore.start()
  followingQuickSync = conversationStore.running
  if (conversationStore.error) message.error(conversationStore.error)
  else if (conversationStore.status.state === 'failed') message.error(conversationStore.status.message || 'Conversation sync failed')
  else if (conversationStore.running) message.info('Syncing conversations in the background')
  else if (conversationStore.status.state === 'succeeded') message.success('Conversations synced')
}
watch(showSettings, async visible => {
  if (visible || !restoreSettingsLauncher) return
  restoreSettingsLauncher = false
  await nextTick()
  quickActions.value?.focusTrigger()
}, { flush: 'post' })

const repeatable = new Set<ShortcutAction>(['taskUp', 'taskDown', 'columnLeft', 'columnRight', 'previousDate', 'nextDate'])

function wrapBoardTab(event: KeyboardEvent) {
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof HTMLElement)) return
  const inLauncher = !!event.target.closest('.ai-quick-actions')
  const controls = event.target.closest('.board')?.querySelectorAll('button:enabled, input:enabled, a[href]')
  if (!inLauncher && (!controls || controls[controls.length - 1] !== event.target)) return
  // Keep Tab chords inside the webview, including the final board control.
  const idea = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('[data-workspace-drop="idea"]')
  if (!inLauncher && idea) {
    event.preventDefault()
    idea.focus()
    return
  }
  const first = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.toolbar button:enabled, .toolbar select:enabled'))
    .find(element => element.tabIndex >= 0 && element.getClientRects().length > 0)
  if (first) {
    event.preventDefault()
    first.focus()
  }
}

function handleShortcut(action: ShortcutAction, event: KeyboardEvent, tabOrigin: EventTarget | null): boolean {
  if (showIdeas.value) return false
  if (showOrganize.value) {
    if (action === 'dismiss' && isPlainEscape(event, !!tabOrigin)) {
      closeOrganize()
      return true
    }
    return false
  }
  if (toolbarMenuOpen.value) return false
  if (otherDialogOpen.value) {
    if (action !== 'dismiss' || isPlainEscape(event, !!tabOrigin)) return false
    if (showSettings.value) return settingsModal.value?.dismiss() ?? false
    if (showEmailSource.value) showEmailSource.value = false
    else if (showTrash.value) showTrash.value = false
    else showDayDrawer.value = false
    return true
  }
  if (pendingDelete.value) {
    if (action === 'dismiss') cancelDelete()
    else if (action === 'confirmDelete') {
      if (!event.repeat) void confirmDelete()
    } else return false
    return true
  }
  if (showEventModal.value) {
    // Let the editor's focus trap handle native Escape, including open pickers.
    if (action !== 'dismiss' || isPlainEscape(event, !!tabOrigin)) return false
    if (!savingEvent.value) showEventModal.value = false
    return true
  }
  const target = tabOrigin ?? event.target
  if (target instanceof Element && target.closest('.ai-quick-actions, .view-picker, .workspace-docks')) return false
  if (boardQuickActive.value && target instanceof Element && target.closest('.quick-add')) {
    if (action !== 'dismiss') return false
    board.value?.cancelQuickAdd()
    return true
  }

  // The column palette owns its arrow, Tab and Escape keys while it is open.
  if (target instanceof Element && target.closest('.column-color-picker[data-open="true"]')) return false
  if (event.target instanceof Element && event.target.closest('.column-color-picker[data-open="true"]')) return false

  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], .event-description a')) {
    return false
  }
  if (event.repeat && !repeatable.has(action)) return true
  switch (action) {
    case 'previousDate':
      calendarStore.prevPeriod()
      break
    case 'nextDate':
      calendarStore.nextPeriod()
      break
    case 'today':
      calendarStore.goToToday()
      break
    case 'newEvent':
      openCreateModal()
      break
    case 'confirmDelete':
      return !!board.value
    default:
      if (!tabOrigin && target instanceof Element && target.closest('article[data-task-id]')) {
        board.value?.syncSelectionFromFocus(target)
      }
      return board.value?.runShortcut(action) ?? false
  }
  return true
}

useShortcutKeys(handleShortcut, target => {
  if (!editingOrDeleting.value && !otherDialogOpen.value && !target?.closest('.quick-add')) {
    board.value?.syncSelectionFromFocus(target)
  }
})

watch(editingOrDeleting, async open => {
  if (open) return
  await nextTick()
  if (!otherDialogOpen.value && !boardQuickActive.value) board.value?.focusSelection()
}, { flush: 'post' })

watch([() => eventsStore.scope, () => calendarStore.today.getTime()], () => void eventsStore.fetchEvents())

// Page changes may refresh local status. A sync only starts from an explicit action.
watch(() => sources.active.codex, enabled => {
  if (enabled) void conversationStore.refresh({ silent: true })
}, { immediate: true })

watch(() => sources.active.email, enabled => {
  if (enabled) void pollAISyncStatus()
  else {
    emailPreviewRequest++
    emailSourceLoading.value = false
    showEmailSource.value = false
    sourceEmail.value = null
  }
}, { immediate: true })

watch([isAISyncing, () => sources.allowsRun('email', emailRunOrigin.value)], ([active, allowed]) => {
  if (active && !allowed) void cancelAISync()
})

onMounted(() => {
  eventsStore.fetchEvents()
  void eventsStore.fetchIdeas()
  requestAnimationFrame(() => {
    void loadEventModal()
  })
  modalPreloadTimer = setTimeout(() => {
    void loadSettingsModal()
    void loadEmailSourceModal()
  }, 300)
})

onUnmounted(() => {
  stopAISyncPolling()
  stopOrganizePolling()
  conversationStore.stopPolling()
  if (modalPreloadTimer) clearTimeout(modalPreloadTimer)
})
</script>

<template>
  <div class="app-container" :style="daylight" @keydown.tab="wrapBoardTab">
    <app-toolbar
      :conversation-state="conversationStore.status.state"
      :conversation-pending="conversationStore.pendingCount"
      :organize-busy="organizeBusy"
      :organize-day="organizeRunDay"
      :commands-blocked="workspaceCommandsBlocked"
      @native-menu="nativeMenu = $event"
      @trash="openTrash"
      @create="openCreateModal()"
      @organize="openOrganize"
      @ai-sync="openAISync"
      @settings="openSettings('general')"
      @menu-open="toolbarMenuOpen = $event"
    />

    <transition name="sync-status">
      <div
        v-if="sources.active.email && showAISyncStatus && aiSyncStatus.state !== 'idle' && !showSettings"
        class="ai-sync-status"
        :class="aiSyncStatus.state"
        role="status"
      >
        <span class="sync-indicator" aria-hidden="true" />
        <div class="sync-copy">
          <strong>{{ aiSyncStatus.message || 'Email sync' }}</strong>
          <span v-if="aiSyncStatus.state === 'running' && aiSyncStatus.emailCount">
            {{ aiSyncStatus.emailCount }} recent emails
            <span v-if="aiSyncStatus.readEmails"> · {{ aiSyncStatus.readEmails }} bodies read</span>
            <span v-if="aiSyncStatus.unreadableEmails"> · {{ aiSyncStatus.unreadableEmails }} unreadable</span>
          </span>
          <span v-else-if="aiSyncStatus.state === 'succeeded'">{{ aiSyncCounts }}</span>
        </div>
        <n-button v-if="isAISyncing" text size="small" @click="cancelAISync">Cancel</n-button>
        <n-button v-else-if="aiSyncStatus.state === 'failed'" text size="small" @click="openSettings('ai-config')">
          Settings
        </n-button>
        <n-button v-if="!isAISyncing" text size="small" aria-label="Dismiss" @click="showAISyncStatus = false">×</n-button>
      </div>
    </transition>

    <div ref="area" class="calendar-area" @wheel="pinch" @gesturestart="pinch" @gesturechange="pinch" :class="{ 'task-dragging': taskDragging }">
      <div
        v-if="eventsStore.loading"
        class="loading-line"
        role="progressbar"
        aria-label="Loading events"
      />

      <transition name="status">
        <div v-if="eventsStore.error" class="error-banner" role="alert">
          <span>{{ eventsStore.error }}</span>
          <n-button text size="small" @click="eventsStore.fetchEvents">Retry</n-button>
        </div>
      </transition>

      <daily-board
        v-if="calendarStore.viewMode === 'board'"
        ref="board"
        class="workspace-view"
        @task-drag="setTaskDrag"
        @edit="openEditModal"
        @request-delete="requestDelete"
        @create-details="openCreateDetails"
        @open-email="openSourceEmail"
        @quick-state="boardQuickActive = $event"
      />
      <graph-workspace
        v-else-if="calendarStore.viewMode === 'graph'"
        ref="graphWorkspace"
        class="workspace-view"
        @task-drag="setTaskDrag"
        @dock-hover="dockHover = $event"
        @dock-drop="dropTask"
        :suspend-orbit="editingOrDeleting || otherDialogOpen || showOrganize"
        @edit="openEditModal"
      />
      <monthly-calendar
        v-else
        class="workspace-view"
        @show-day="openDayDrawer"
        @create="openCreateModal"
        @edit="openEditModal"
      />

      <workspace-docks
        v-if="!workspaceCommandsBlocked"
        v-model:open="showIdeas"
        :view-mode="calendarStore.viewMode"
        :dragging="taskDragging"
        :hover-target="dockHover"
        :ideas="eventsStore.ideas"
        :busy="dockBusy"
        @drop-task="dropTask"
        @show-trash="openTrash"
        @create-idea="createIdea"
        @restore-idea="restoreIdea"
        @discard-idea="discardIdea"
      />
      <ai-quick-actions
        v-if="nativeMenu && !workspaceCommandsBlocked && !showIdeas"
        :key="calendarStore.viewMode"
        ref="quickActions"
        :class="{ month: calendarStore.viewMode === 'month' }"
        :organize-enabled="calendarStore.viewMode !== 'month' || organizeBusy"
        :organize-busy="organizeBusy"
        :organize-day="organizeRunDay"
        :codex-enabled="sources.active.codex"
        :email-enabled="sources.active.email"
        :pending="conversationStore.pendingCount"
        :syncing="sources.active.codex ? conversationStore.running || conversationStore.starting : emailStarting || isAISyncing"
        @action="handleQuickAction"
      />

      <ai-run-box
        :show="showOrganize"
        :instruction="organizeInstruction"
        :running="organizeBusy"
        :error="organizeError"
        :notice="organizeNotice"
        :day="organizeRunDay"
        @update:instruction="organizeInstruction = $event"
        @send="startOrganizeRun"
        @cancel="cancelOrganizeRun"
        @close="closeOrganize"
      />
    </div>

    <n-modal
      v-model:show="showTrash"
      preset="card"
      title="Trash"
      role="dialog"
      aria-label="Trash"
      :style="{ width: 'min(420px, calc(100vw - 32px))' }"
    >
      <trash-dock :items="eventsStore.trash" variant="dialog" @restored="graphWorkspace?.fitAfterRestore()" />
    </n-modal>

    <day-events-drawer
      v-model:show="showDayDrawer"
      :date="selectedDayDate"
      :events="selectedDayEvents"
      :drawer-side="drawerSide"
      @create="openCreateModal"
      @edit="openEditModal"
      @toggle-side="drawerSide = drawerSide === 'left' ? 'right' : 'left'"
      @open-email="openSourceEmail"
      @open-board="openBoardFromDrawer"
    />

    <event-modal
      v-if="showEventModal"
      v-model:show="showEventModal"
      :event="editingEvent"
      :default-date="defaultDate"
      :default-title="defaultTitle"
      :default-color="eventsStore.nextCreateColor"
      :default-phase="defaultPhase"
      :initial-focus="initialField"
      :variant="modalVariant"
      :saving="savingEvent"
      @open-email="openSourceEmail"
      @save="handleSave"
      @request-delete="requestDelete"
      @move-to-trash="moveTaskToTrash"
    />

    <delete-event-dialog
      v-if="pendingDelete"
      :title="pendingDelete.title"
      :kind="calendarStore.viewMode === 'month' ? 'event' : 'task'"
      :busy="savingEvent"
      @cancel="cancelDelete"
      @confirm="confirmDelete"
    />

    <SettingsModal
      ref="settingsModal"
      v-model:show="showSettings"
      :initial-tab="settingsTab"
      :syncing="isAISyncing"
      :email-status="aiSyncStatus"
      @saved="showAISyncStatus = false"
      @open-email="openSourceEmail"
      @email-sync="startAISync"
      @cancel-email-sync="cancelAISync"
    />

    <EmailSourceModal
      v-model:show="showEmailSource"
      :loading="emailSourceLoading"
      :message="sourceEmail"
    />
  </div>
</template>

<style scoped>
.app-container {
  display: flex;
  width: 100%;
  height: 100vh;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
}

.calendar-area {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}

.calendar-area:has(.orbit-detail) > .workspace-docks:not(.is-dragging) { visibility: hidden; }
.calendar-area.task-dragging > .ai-quick-actions, .calendar-area:has(.orbit-detail, .workspace-docks.is-dragging) > .ai-quick-actions {
  display: none;
}

.calendar-area :deep(.column:is([data-phase="todo"], [data-phase="done"]) .card-list:has(article)) {
  padding-bottom: 54px;
}

.ai-sync-status {
  display: grid;
  z-index: 4;
  grid-template-columns: 9px minmax(0, 1fr) auto auto;
  min-height: 40px;
  align-items: center;
  gap: 10px;
  padding: 6px 13px;
  border-bottom: 1px solid var(--border-soft);
  background: color-mix(in srgb, var(--primary-muted) 66%, var(--bg-toolbar));
  color: var(--text-secondary);
}

.sync-indicator {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--primary-color);
  box-shadow: 0 0 0 4px var(--primary-muted);
}

.ai-sync-status.running .sync-indicator {
  animation: sync-pulse 1.2s ease-in-out infinite;
}

.ai-sync-status.succeeded .sync-indicator {
  background: #4a9a6b;
}

.ai-sync-status.failed .sync-indicator,
.ai-sync-status.cancelled .sync-indicator {
  background: var(--danger-color);
}

.sync-copy {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 9px;
}

.sync-copy strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-copy span {
  color: var(--text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}

.sync-status-enter-active,
.sync-status-leave-active {
  transition: opacity 160ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sync-status-enter-from,
.sync-status-leave-to {
  opacity: 0;
  transform: translateY(-7px);
}

@media (prefers-reduced-motion: no-preference) {
  .workspace-view:not(.board, .graph-workspace) { animation: workspace-arrive var(--motion-normal) var(--ease-out); }
}
@keyframes workspace-arrive {
  from { opacity: .92; transform: translateY(3px); }
  to { opacity: 1; transform: none; }
}

.loading-line {
  position: absolute;
  inset: 0 0 auto;
  z-index: 6;
  height: 2px;
  overflow: hidden;
  background: var(--primary-muted);
  /* Local reads usually finish before a loading indicator is useful. */
  animation: reveal-loading 0s 140ms backwards;
}

.loading-line::after {
  position: absolute;
  width: 32%;
  height: 100%;
  background: var(--primary-color);
  content: '';
  animation: loading 1s ease-in-out infinite;
}

.error-banner {
  position: absolute;
  top: 10px;
  left: 50%;
  z-index: 6;
  display: flex;
  max-width: min(520px, calc(100% - 24px));
  align-items: center;
  gap: 14px;
  padding: 8px 10px 8px 13px;
  border: 1px solid color-mix(in srgb, var(--danger-color) 32%, var(--border-soft));
  border-radius: 9px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-md);
  color: var(--danger-color);
  font-size: 12px;
  transform: translateX(-50%);
}

.error-banner span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-enter-active,
.status-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.status-enter-from,
.status-leave-to {
  opacity: 0;
  transform: translate(-50%, -6px);
}

@keyframes loading {
  from { transform: translateX(-110%); }
  to { transform: translateX(330%); }
}
@keyframes reveal-loading {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes sync-pulse {
  50% {
    box-shadow: 0 0 0 7px color-mix(in srgb, var(--primary-color) 3%, transparent);
    opacity: 0.72;
  }
}

@media (max-width: 560px) {
  .sync-copy span {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .loading-line::after {
    animation: none;
    transform: none;
  }
}
</style>
