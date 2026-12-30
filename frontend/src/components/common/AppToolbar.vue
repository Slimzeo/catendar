<script setup lang="ts">
import { useSyncSourcesStore } from '@/stores/syncSources'
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { format, parseISO } from 'date-fns'
import { NButton, NDropdown, NTooltip } from 'naive-ui'
import type { AISyncState } from '@/types'
import type { CalendarView } from '@/stores/calendar'
import { useCalendarStore } from '@/stores/calendar'
import { useThemeStore } from '@/stores/theme'
import { useDesktopMenu, type DesktopCommand } from '@/composables/useDesktopMenu'
import { detectNativeMac, setAlwaysOnTop } from '@/wails'
import DateRuler from './DateRuler.vue'
import ViewPicker from './ViewPicker.vue'

const props = withDefaults(defineProps<{
  conversationState?: AISyncState
  conversationPending?: number
  organizeBusy?: boolean
  commandsBlocked?: boolean
  organizeDay?: string
}>(), {
  conversationState: 'idle',
  conversationPending: 0,
  organizeBusy: false,
  organizeDay: ''
})

const sources = useSyncSourcesStore()

const emit = defineEmits<{
  (event: 'create'): void
  (event: 'organize', origin: 'button' | 'overflow' | 'menu'): void
  (event: 'trash'): void
  (event: 'ai-sync'): void
  (event: 'settings'): void
  (event: 'menu-open', open: boolean): void
}>()

const calendarStore = useCalendarStore()
const themeStore = useThemeStore()
const isPinned = ref(false)
const isNativeMac = ref(false)

const compactQuery = window.matchMedia('(max-width: 720px)')
const narrow = ref(compactQuery.matches)
const compactMac = computed(() => isNativeMac.value && narrow.value)
const menuOpen = ref(false)
const showThemeHint = ref(false)
const themeAction = computed(() => themeStore.isDark ? 'Use light theme' : 'Use dark theme')

function updateWidth() {
  narrow.value = compactQuery.matches
  if (!narrow.value) menuOpen.value = false
}

onMounted(async () => {
  compactQuery.addEventListener('change', updateWidth)
  isNativeMac.value = await detectNativeMac()
})
onBeforeUnmount(() => compactQuery.removeEventListener('change', updateWidth))
watch(menuOpen, open => emit('menu-open', open), { flush: 'sync' })

const navigationLabel = computed(() => (
  calendarStore.viewMode === 'month' ? 'Month navigation' : 'Day navigation'
))
const previousLabel = computed(() => (
  calendarStore.viewMode === 'month' ? 'Previous month' : 'Previous day'
))
const nextLabel = computed(() => (
  calendarStore.viewMode === 'month' ? 'Next month' : 'Next day'
))
const isAtToday = computed(() => (
  calendarStore.viewMode === 'month' ? calendarStore.isCurrentMonth : calendarStore.isToday
))
const organizeDisabled = computed(() => calendarStore.viewMode === 'month' && !props.organizeBusy)
const organizeDayLabel = computed(() => {
  if (!props.organizeDay) return ''
  const date = parseISO(props.organizeDay)
  return Number.isNaN(date.getTime()) ? props.organizeDay : format(date, 'MMM d')
})
const organizeStateLabel = computed(() => {
  if (!props.organizeBusy) return 'Organize with AI'
  return organizeDayLabel.value
    ? `AI organizing… for ${organizeDayLabel.value}`
    : 'AI organizing…'
})
const pendingReviews = computed(() => sources.active.codex ? props.conversationPending : 0)
const aiSyncBusy = computed(() => sources.active.codex && props.conversationState === 'running')
const aiSyncLabel = computed(() => {
  if (!sources.active.codex) return 'AI Sync — open email sync'
  const pending = pendingReviews.value
  if (pending) return `AI Sync — ${pending} conversation ${pending === 1 ? 'change needs' : 'changes need'} review`
  if (aiSyncBusy.value) return 'AI Sync — syncing'
  return 'AI Sync — sync Codex conversations'
})
const overflowOptions = computed(() => [
  { key: 'today', label: 'Today', disabled: isAtToday.value, run: () => calendarStore.goToToday() },
  ...(calendarStore.viewMode === 'month' ? [
    { key: 'create', label: 'New event', run: () => emit('create') }
  ] : []),
  ...(sources.active.codex || sources.active.email ? [
    { key: 'ai-sync', label: pendingReviews.value || aiSyncBusy.value ? aiSyncLabel.value : 'AI Sync', run: () => emit('ai-sync') }
  ] : []),
  { key: 'show-time', label: themeStore.showTime ? 'Hide event times' : 'Show event times', run: () => themeStore.toggleShowTime() },
  { key: 'pin', label: isPinned.value ? 'Stop keeping on top' : 'Keep window on top', run: togglePin },
  { key: 'theme', label: themeAction.value, run: toggleTheme },
  { key: 'settings', label: 'Settings', run: () => emit('settings') },
  {
    key: 'organize',
    label: organizeStateLabel.value,
    disabled: organizeDisabled.value,
    run: () => emit('organize', 'overflow')
  }
])

const desktopCommands = computed<Record<string, DesktopCommand>>(() => {
  const available = !props.commandsBlocked
  const view = (id: CalendarView, label: string): DesktopCommand => ({
    label, enabled: available, checked: calendarStore.viewMode === id, run: () => switchView(id)
  })
  return {
    settings: { label: 'Settings…', enabled: available, run: () => emit('settings') },
    create: {
      label: calendarStore.viewMode === 'month' ? 'New Event…' : 'New Task…',
      enabled: available, run: () => emit('create')
    },
    organize: {
      label: props.organizeBusy ? organizeStateLabel.value : 'Organize with AI…',
      enabled: available && !organizeDisabled.value, run: () => emit('organize', 'menu')
    },
    'ai-sync': {
      label: pendingReviews.value ? `AI Sync… (${pendingReviews.value} to review)` : aiSyncBusy.value ? 'AI Sync… (Syncing)' : 'AI Sync…',
      enabled: available && (sources.active.codex || sources.active.email), run: () => emit('ai-sync')
    },
    trash: { label: 'Show Trash…', enabled: available, run: () => emit('trash') },
    board: view('board', 'Board'),
    graph: view('graph', 'Graph'),
    month: view('month', 'Month'),
    today: { label: 'Go to Today', enabled: available && !isAtToday.value, run: () => calendarStore.goToToday() },
    'show-time': { label: 'Show Event Times', checked: themeStore.showTime, run: () => themeStore.toggleShowTime() },
    theme: { label: 'Dark Appearance', checked: themeStore.isDark, run: toggleTheme },
    pin: { label: 'Keep Window on Top', checked: isPinned.value, run: togglePin }
  }
})
const systemMenu = useDesktopMenu(isNativeMac, desktopCommands)
watch(systemMenu, ready => {
  if (ready) menuOpen.value = false
}, { flush: 'sync' })

function switchView(view: CalendarView) {
  calendarStore.setView(view)
}

function togglePin() {
  const nextState = !isPinned.value
  if (setAlwaysOnTop(nextState)) {
    isPinned.value = nextState
  }
}

function toggleTheme() {
  showThemeHint.value = false
  themeStore.toggleTheme()
}

function handleOverflowSelect(key: string) {
  const option = overflowOptions.value.find(candidate => candidate.key === key)
  if (option && !option.disabled) option.run()
}

</script>

<template>
  <header class="toolbar" :class="{ 'native-mac': isNativeMac, 'system-menu': systemMenu }">
    <slot v-if="systemMenu" name="brand" />
    <button v-else class="brand" type="button" title="Go to today" aria-label="Go to today" @click="calendarStore.goToToday">
      <span class="brand-mark" aria-hidden="true"></span>
      <span class="brand-name"><strong>cat</strong>endar</span>
    </button>

    <nav class="calendar-nav" :aria-label="navigationLabel">
      <ViewPicker
        :model-value="calendarStore.viewMode"
        :disabled="commandsBlocked"
        @update:model-value="switchView"
      />
      <n-button quaternary circle size="small" :aria-label="previousLabel" @click="calendarStore.prevPeriod">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4.5-5 5.5 5 5.5" /></svg>
      </n-button>
      <DateRuler :disabled="commandsBlocked || menuOpen" />
      <n-button quaternary circle size="small" :aria-label="nextLabel" @click="calendarStore.nextPeriod">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5 5.5-5 5.5" /></svg>
      </n-button>
      <n-button
        quaternary
        size="small"
        class="today-button"
        :disabled="isAtToday"
        @click="calendarStore.goToToday"
      >
        Today
      </n-button>
    </nav>

    <div v-if="systemMenu || !compactMac" class="toolbar-actions" :class="{ organizing: organizeBusy }">
      <n-button
        v-if="!systemMenu"
        secondary
        size="small"
        class="organize-button"
        :class="{ busy: organizeBusy }"
        :aria-label="organizeStateLabel"
        :title="organizeDisabled ? 'Open Board or Graph to organize a day' : organizeStateLabel"
        aria-haspopup="dialog"
        :disabled="organizeDisabled"
        @click="emit('organize', 'button')"
      >
        <template #icon>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4 16 13.5 6.5M11.5 4.5l4 4M5 9l.9 2.1L8 12l-2.1.9L5 15l-.9-2.1L2 12l2.1-.9L5 9Z" />
          </svg>
        </template>
        <span class="organize-label">{{ organizeBusy ? 'AI organizing…' : 'Organize' }}</span>
        <span v-if="organizeBusy && organizeDayLabel" class="organize-run-day">{{ organizeDayLabel }}</span>
        <span v-if="organizeBusy" class="organize-dot" aria-hidden="true" />
      </n-button>

      <n-button
        v-if="!systemMenu && (sources.active.codex || sources.active.email)"
        secondary
        type="primary"
        size="small"
        class="ai-sync-button"
        :class="{ busy: aiSyncBusy, review: pendingReviews > 0 }"
        :aria-label="aiSyncLabel"
        :title="aiSyncLabel"
        aria-haspopup="dialog"
        @click="emit('ai-sync')"
      >
        <template #icon>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="m10 2 1.1 4.2L15 8l-3.9 1.8L10 14l-1.1-4.2L5 8l3.9-1.8L10 2ZM15.5 13l.6 2.1L18 16l-1.9.9-.6 2.1-.6-2.1L13 16l1.9-.9.6-2.1Z" />
          </svg>
        </template>
        <span class="ai-sync-label">
          {{ aiSyncBusy ? 'Syncing' : 'AI Sync' }}
        </span>
        <span
          v-if="pendingReviews"
          class="ai-sync-badge"
          aria-hidden="true"
        >{{ pendingReviews > 9 ? '9+' : pendingReviews }}</span>
        <span v-else-if="aiSyncBusy" class="ai-sync-dot" aria-hidden="true" />
      </n-button>

      <n-button
        v-if="calendarStore.viewMode === 'month'"
        type="primary"
        size="small"
        class="new-event-button"
        aria-label="New event"
        @click="emit('create')"
      >
        <template #icon>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
        </template>
        <span class="new-event-label">New event</span>
      </n-button>

      <n-tooltip trigger="hover" :keep-alive-on-hover="false" style="pointer-events: none">
        <template #trigger>
          <n-button
            quaternary
            circle
            size="small"
            :class="{ active: !themeStore.showTime }"
            :aria-label="themeStore.showTime ? 'Hide event times' : 'Show event times'"
            :aria-pressed="!themeStore.showTime"
            @click="themeStore.toggleShowTime"
          >
            <svg v-if="themeStore.showTime" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z" />
              <circle cx="10" cy="10" r="2.25" />
            </svg>
            <svg v-else viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 5.7A7.2 7.2 0 0 1 10 5c4.7 0 7.5 5 7.5 5a11.6 11.6 0 0 1-2.1 2.7M12.2 14.7A7.4 7.4 0 0 1 10 15c-4.7 0-7.5-5-7.5-5a11.9 11.9 0 0 1 2-2.6M3 3l14 14" />
            </svg>
          </n-button>
        </template>
        {{ themeStore.showTime ? 'Hide event times' : 'Show event times' }}
      </n-tooltip>

      <n-tooltip v-if="!systemMenu" trigger="hover" :keep-alive-on-hover="false" style="pointer-events: none">
        <template #trigger>
          <n-button
            quaternary
            circle
            size="small"
            :class="{ active: isPinned }"
            aria-label="Keep window on top"
            :aria-pressed="isPinned"
            @click="togglePin"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 3.5h6l-.8 4 2.3 2.4v1.4h-9V9.9l2.3-2.4-.8-4ZM10 11.3v5.2" />
            </svg>
          </n-button>
        </template>
        {{ isPinned ? 'Stop keeping on top' : 'Keep window on top' }}
      </n-tooltip>

      <!-- Finishing a view transition can replay mouseenter under a stationary pointer. -->
      <n-tooltip :show="showThemeHint" trigger="manual" style="pointer-events: none">
        <template #trigger>
          <button
            type="button"
            class="theme-switch"
            :aria-label="themeAction"
            @pointermove="showThemeHint = true"
            @pointerleave="showThemeHint = false"
            @click="toggleTheme"
          >
            <svg v-if="themeStore.isDark" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="3.5" />
              <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4" />
            </svg>
            <svg v-else viewBox="0 0 20 20" aria-hidden="true">
              <path d="M16.8 12.2A7 7 0 0 1 7.8 3.2 7 7 0 1 0 16.8 12.2Z" />
            </svg>
          </button>
        </template>
        {{ themeAction }}
      </n-tooltip>

      <n-tooltip trigger="hover" :keep-alive-on-hover="false" style="pointer-events: none">
        <template #trigger>
          <n-button
            quaternary
            circle
            size="small"
            aria-label="Settings"
            aria-haspopup="dialog"
            @click="emit('settings')"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="2.4" />
              <path d="M16.4 11.2v-2.4l-2-.5a5 5 0 0 0-.5-1.1l1.1-1.8-1.7-1.7-1.8 1.1a5 5 0 0 0-1.1-.5L9.9 2H7.5L7 4.1a5 5 0 0 0-1.1.5L4.1 3.5 2.4 5.2 3.5 7a5 5 0 0 0-.5 1.1l-2 .5V11l2 .5a5 5 0 0 0 .5 1.1l-1.1 1.8 1.7 1.7L6 15a5 5 0 0 0 1.1.5l.5 2.1H10l.5-2.1a5 5 0 0 0 1.1-.5l1.8 1.1 1.7-1.7-1.1-1.8a5 5 0 0 0 .5-1.1l1.9-.3Z" />
            </svg>
          </n-button>
        </template>
        Settings
      </n-tooltip>
    </div>
    <div v-else class="toolbar-actions">
      <n-dropdown
        v-model:show="menuOpen"
        trigger="click"
        placement="bottom-end"
        :options="overflowOptions"
        :menu-props="() => ({ role: 'menu', 'aria-label': 'Toolbar actions' })"
        :node-props="option => ({ role: 'menuitem', 'aria-disabled': option.disabled ? 'true' : 'false' })"
        @select="handleOverflowSelect"
      >
        <n-button
          quaternary
          circle
          size="small"
          class="overflow-button"
          :class="{ organizing: organizeBusy }"
          :aria-label="organizeBusy ? `More toolbar actions, ${organizeStateLabel}` : 'More toolbar actions'"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          :title="organizeBusy ? organizeStateLabel : 'More actions'"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="4" cy="10" r="1.2" />
            <circle cx="10" cy="10" r="1.2" />
            <circle cx="16" cy="10" r="1.2" />
          </svg>
          <span v-if="organizeBusy" class="compact-organize-dot" aria-hidden="true" />
        </n-button>
      </n-dropdown>
    </div>
  </header>
</template>

<style scoped>
.toolbar {
  position: relative;
  z-index: 5;
  display: grid;
  grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
  min-height: 58px;
  align-items: center;
  gap: 16px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border-soft);
  background: var(--bg-toolbar);
  box-shadow: 0 1px 0 color-mix(in srgb, var(--bg-elevated) 65%, transparent);
  -webkit-app-region: drag;
}

.brand,
.calendar-nav,
.toolbar-actions {
  -webkit-app-region: no-drag;
}

.brand {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  gap: 9px;
  padding: 3px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
}

.brand:hover {
  color: var(--primary-color);
}

.brand:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.brand-mark {
  display: block;
  flex: none;
  width: 30px;
  height: 30px;
  background-color: var(--primary-color);
  -webkit-mask: url('/catendar.png') center / contain no-repeat;
  mask: url('/catendar.png') center / contain no-repeat;
}

.brand-name {
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 500;
  letter-spacing: -0.015em;
}

.brand-name strong {
  color: var(--primary-color);
  font-weight: 750;
}

.calendar-nav {
  display: flex;
  align-items: center;
  gap: 4px;
}

.calendar-nav > .view-picker { margin-right: 6px; }

.calendar-label {
  min-width: 156px;
  margin: 0 3px;
  color: var(--text-primary);
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 500;
  letter-spacing: -0.025em;
  line-height: 1.2;
  text-align: center;
  white-space: nowrap;
}

.toolbar-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.theme-switch,
.toolbar :deep(.n-button) {
  min-width: 34px;
}

.theme-switch {
  display: inline-grid;
  place-items: center;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
}

.theme-switch:hover { color: var(--primary-color); }
.theme-switch:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }

.toolbar :deep(.n-button.active) {
  background: var(--primary-muted);
  color: var(--primary-color);
}

.toolbar svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.65;
}

.new-event-button {
  margin-right: 3px;
}

.organize-button {
  margin-right: 2px;
}

.organize-button :deep(.n-button__content) {
  gap: 5px;
}

.organize-button.busy {
  color: var(--primary-color);
}

.organize-run-day {
  color: var(--text-tertiary);
  font-size: 10px;
  font-weight: 500;
  white-space: nowrap;
}

.organize-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 3px var(--primary-muted);
}

.ai-sync-button {
  margin-right: 2px;
}

.ai-sync-button :deep(.n-button__content) {
  gap: 5px;
}

.ai-sync-badge {
  display: inline-grid;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  place-items: center;
  border-radius: 8px;
  background: var(--danger-color);
  color: #fff;
  font-size: 9px;
  font-weight: 750;
  line-height: 1;
}

.ai-sync-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: currentColor;
  animation: ai-sync-pulse 1.4s ease-in-out infinite;
}

@keyframes ai-sync-pulse {
  50% { opacity: 0.35; }
}

@media (prefers-reduced-motion: reduce) {
  .ai-sync-dot {
    animation: none;
  }
}

@media (max-width: 1000px) {
  .toolbar {
    grid-template-columns: auto 1fr auto;
    gap: 8px;
    padding-inline: 10px;
  }

  .brand-name,
  .new-event-label,
  .ai-sync-label,
  .organize-label,
  .organize-run-day {
    display: none;
  }

  .calendar-nav {
    justify-self: center;
  }

  .calendar-label {
    min-width: 132px;
    font-size: 15px;
  }
}

@media (max-width: 720px) {
  .toolbar {
    grid-template-columns: auto 1fr;
    min-height: auto;
    row-gap: 5px;
    padding: 6px;
  }

  .brand-mark {
    width: 27px;
    height: 27px;
  }

  .toolbar-actions {
    justify-self: end;
  }

  .calendar-nav {
    grid-row: 2;
    grid-column: 1 / -1;
    width: 100%;
    justify-content: center;
    justify-self: stretch;
  }
}

@media (max-width: 420px) {
  .toolbar {
    gap: 3px;
  }

  .toolbar-actions {
    gap: 0;
  }

  .theme-switch,
  .toolbar :deep(.n-button) {
    min-width: 28px;
  }

  .calendar-nav > .view-picker { margin-right: 2px; }

  .calendar-label {
    min-width: 72px;
    margin: 0 2px;
    font-size: 13px;
  }

  .today-button {
    font-size: 12px;
  }
}

@media (min-width: 1001px) and (max-width: 1100px) {
  .toolbar-actions.organizing .ai-sync-label,
  .toolbar-actions.organizing .organize-run-day,
  .toolbar-actions.organizing .organize-dot {
    display: none;
  }
}

.system-menu .toolbar-actions { justify-self: end; }

@media (max-width: 1000px) {
  .system-menu .new-event-button { width: 34px; padding: 0; }
  .system-menu .new-event-button :deep(.n-button__icon) { margin: 0; }
}

@media (min-width: 721px) {
  .toolbar.system-menu {
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
  }
}

@media (min-width: 721px) and (max-width: 780px), (max-width: 480px) {
  .system-menu .calendar-nav { gap: 2px; }
  .system-menu .today-button { padding-inline: 6px; }
}

@media (min-width: 721px) and (max-width: 780px) {
  .system-menu .calendar-label { min-width: 112px; }
}

@media (max-width: 480px) {
  .system-menu .calendar-label { min-width: 0; }
}

/* AppKit's inset window buttons sit in the first 80 pt, centered 26 pt from the top. */
.toolbar.native-mac { --wails-draggable: drag; }
.native-mac :deep(button) { --wails-draggable: no-drag; }

.toolbar.native-mac:not(.system-menu) {
  min-height: 52px;
  padding: 6px 12px 6px 94px;
  gap: 10px;
}

.native-mac:not(.system-menu) .brand-name { display: none; }
.overflow-button circle { fill: currentColor; stroke: none; }

.overflow-button.organizing {
  position: relative;
  color: var(--primary-color);
}

.compact-organize-dot {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--primary-color);
}

@media (min-width: 721px) and (max-width: 860px) {
  .native-mac:not(.system-menu) .calendar-label { min-width: 112px; }
  .native-mac:not(.system-menu) .today-button { display: none; }
}

@media (max-width: 720px) {
  .toolbar.native-mac:not(.system-menu) {
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 6px;
    padding-right: 8px;
  }
  .native-mac:not(.system-menu) .calendar-nav {
    grid-area: auto;
    width: auto;
    justify-self: center;
    gap: 2px;
  }
  .native-mac:not(.system-menu) .calendar-label { min-width: 0; }
  .native-mac:not(.system-menu) .today-button { display: none; }
}

@media (max-width: 480px) {
  .toolbar.native-mac:not(.system-menu) {
    grid-template-columns: minmax(0, 1fr) auto;
    padding-inline: 80px 6px;
    gap: 2px;
  }
  .native-mac:not(.system-menu) .brand { display: none; }
  .native-mac:not(.system-menu) .calendar-nav { gap: 0; }
  .native-mac:not(.system-menu) .view-picker { margin-right: 1px; }
  .native-mac:not(.system-menu) .calendar-label { margin-inline: 0; font-size: 11px; }
  .native-mac:not(.system-menu) :deep(.n-button) { min-width: 24px; }
}
</style>
