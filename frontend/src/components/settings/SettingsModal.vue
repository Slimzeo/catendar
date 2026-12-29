<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NCard, NModal, useMessage } from 'naive-ui'
import ConversationSyncPanel from '@/components/ai-sync/ConversationSyncPanel.vue'
import { useCalendarStore, calendarViews, type CalendarView } from '@/stores/calendar'
import { useSyncSourcesStore } from '@/stores/syncSources'
import type { AISyncStatus } from '@/types'
import AiConfiguration from './AiConfiguration.vue'
import KeyboardShortcutsPanel from './KeyboardShortcutsPanel.vue'

type SettingsTab = 'general' | 'shortcuts' | 'ai-sync'
type AiTab = 'activity' | 'configuration'

const props = withDefaults(defineProps<{
  show: boolean
  initialTab?: SettingsTab | 'components' | 'ai-config'
  syncing?: boolean
  emailStatus?: AISyncStatus | null
}>(), { initialTab: 'general', syncing: false, emailStatus: null })
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void
  (event: 'saved'): void
  (event: 'open-email', sourceURL: string): void
  (event: 'email-sync'): void
  (event: 'cancel-email-sync'): void
}>()

const messages = useMessage()
const calendar = useCalendarStore()
const sources = useSyncSourcesStore()
const activeTab = ref<SettingsTab>('general')
const aiTab = ref<AiTab>('activity')
const visitedConfiguration = ref(false)
const shortcutRecording = ref(false)
const configuration = ref<InstanceType<typeof AiConfiguration> | null>(null)
const configTabButton = ref<HTMLButtonElement | null>(null)
const settingsTabs = [{ id: 'general', label: 'General' }, { id: 'shortcuts', label: 'Keyboard shortcuts' }, { id: 'ai-sync', label: 'AI Sync' }] as const
const activityVisible = computed(() => props.show && activeTab.value === 'ai-sync' && aiTab.value === 'activity')

watch([() => props.show, () => props.initialTab], ([shown, tab]) => {
  if (!shown) {
    visitedConfiguration.value = false
    shortcutRecording.value = false
    return
  }
  activeTab.value = tab === 'general' || tab === 'shortcuts' ? tab : 'ai-sync'
  aiTab.value = tab === 'ai-config' || tab === 'components' ? 'configuration' : 'activity'
  if (aiTab.value === 'configuration') visitedConfiguration.value = true
}, { immediate: true })

function changeHomepage(event: Event) {
  const control = event.currentTarget as HTMLSelectElement
  try {
    calendar.setHomeView(control.value as CalendarView)
  } catch {
    control.value = calendar.homeView
    messages.error('Could not save the homepage.')
  }
}

function chooseAiTab(tab: AiTab) {
  aiTab.value = tab
  if (tab === 'configuration') visitedConfiguration.value = true
}

async function configureSources() {
  chooseAiTab('configuration')
  await nextTick()
  configTabButton.value?.focus()
}

function changeTabWithKeys(event: KeyboardEvent) {
  const current = event.currentTarget
  if (!(current instanceof HTMLElement)) return
  const tabs = Array.from(current.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
  const index = tabs.indexOf(current as HTMLButtonElement)
  const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
    : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
    : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
  if (next < 0) return
  event.preventDefault()
  tabs[next].focus()
  tabs[next].click()
}

const emailSummary = computed(() => {
  const status = props.emailStatus
  if (!status || status.state === 'idle') return 'Recent messages from your IMAP inbox'
  if (status.state === 'running') return status.readEmails ? `Reading messages · ${status.readEmails} read` : 'Email sync in progress'
  if (status.state === 'succeeded') return `${status.created} created · ${status.skipped} skipped`
  return status.message || `Email sync ${status.state}`
})

function dismiss(): boolean {
  if (shortcutRecording.value || configuration.value?.saving) return false
  emit('update:show', false)
  return true
}
defineExpose({ dismiss })
</script>

<template>
  <n-modal v-if="show"
    :show="show" :mask-closable="!configuration?.saving"
    :close-on-esc="!shortcutRecording && !configuration?.saving"
    @update:show="value => { if (!value) dismiss() }"
  >
    <n-card class="settings-card" role="dialog" aria-modal="true" aria-labelledby="settings-title"
      :bordered="false" closable :closable-disabled="configuration?.saving" @close="dismiss">
      <template #header><h2 id="settings-title">Settings</h2></template>
      <template #header-extra>
        <div class="settings-tabs" role="tablist" aria-label="Settings">
          <button v-for="tab in settingsTabs" :key="tab.id" type="button" role="tab"
            :id="`settings-tab-${tab.id}`" :aria-controls="`settings-panel-${tab.id}`"
            :aria-selected="activeTab === tab.id" :tabindex="activeTab === tab.id ? 0 : -1"
            @click="activeTab = tab.id" @keydown="changeTabWithKeys">{{ tab.label }}</button>
        </div>
      </template>

      <section v-show="activeTab === 'general'" id="settings-panel-general" class="settings-scroll"
        role="tabpanel" aria-labelledby="settings-tab-general">
        <div class="home-setting">
          <div>
            <label for="homepage-view">Homepage</label>
            <p id="homepage-hint">Opens when you launch Catendar.</p>
          </div>
          <select id="homepage-view" :value="calendar.homeView" aria-describedby="homepage-hint" @change="changeHomepage">
            <option v-for="(name, id) in calendarViews" :key="id" :value="id">{{ name }}</option>
          </select>
        </div>
      </section>

      <section v-show="activeTab === 'shortcuts'" id="settings-panel-shortcuts" class="settings-scroll shortcut-pane"
        role="tabpanel" aria-labelledby="settings-tab-shortcuts" tabindex="0">
        <keyboard-shortcuts-panel @recording="shortcutRecording = $event" />
      </section>

      <section v-show="activeTab === 'ai-sync'" id="settings-panel-ai-sync" class="ai-workspace"
        role="tabpanel" aria-labelledby="settings-tab-ai-sync">
        <div class="ai-tabs" role="tablist" aria-label="AI Sync">
          <button type="button" role="tab" id="ai-activity-tab" aria-controls="ai-activity-panel"
            :aria-selected="aiTab === 'activity'" :tabindex="aiTab === 'activity' ? 0 : -1"
            @click="chooseAiTab('activity')" @keydown="changeTabWithKeys">Activity</button>
          <button ref="configTabButton" type="button" role="tab" id="ai-config-tab" aria-controls="ai-config-panel"
            :aria-selected="aiTab === 'configuration'" :tabindex="aiTab === 'configuration' ? 0 : -1"
            @click="chooseAiTab('configuration')" @keydown="changeTabWithKeys">Configuration</button>
        </div>

        <section v-show="aiTab === 'activity'" id="ai-activity-panel" class="settings-scroll activity-pane"
          role="tabpanel" aria-labelledby="ai-activity-tab" tabindex="0">
          <conversation-sync-panel v-if="sources.active.codex" :active="activityVisible" @open-email="url => emit('open-email', url)" />
          <section v-if="sources.active.email" class="email-activity" aria-label="Email activity">
            <div><h3>Email</h3><p role="status">{{ emailSummary }}</p></div>
            <n-button v-if="syncing" size="small" @click="emit('cancel-email-sync')">Cancel sync</n-button>
            <n-button v-else size="small" @click="emit('email-sync')">Sync email</n-button>
          </section>
          <div v-if="!sources.active.email && !sources.active.codex" class="sources-empty">
            <h3>No sync sources enabled for this page.</h3>
            <n-button size="small" @click="configureSources">Manage sources</n-button>
          </div>
        </section>
        <section v-show="aiTab === 'configuration'" id="ai-config-panel" class="settings-scroll config-pane"
          role="tabpanel" aria-labelledby="ai-config-tab" tabindex="0">
          <ai-configuration v-if="show && visitedConfiguration" ref="configuration" :syncing="syncing" @saved="emit('saved')" />
        </section>
      </section>
    </n-card>
  </n-modal>
</template>

<style scoped>
.settings-card {
  width: min(664px, calc(100vw - 24px));
  height: min(574px, calc(100dvh - 24px));
  overflow: hidden;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  color: var(--text-primary);
}
.settings-card :deep(.n-card-header) { flex: none; gap: 12px; padding: 17px 20px; border-bottom: 1px solid var(--border-soft); }
.settings-card :deep(.n-card-content) { display: flex; min-height: 0; padding: 0; overflow: hidden; }
#settings-title { margin: 0; font: 650 19px/1.3 var(--font-display); letter-spacing: -.035em; }
.settings-tabs, .ai-tabs { display: flex; align-items: center; }
.settings-tabs { padding: 2px; gap: 2px; border-radius: 7px; background: var(--bg-secondary); }
.settings-tabs button, .ai-tabs button {
  color: var(--text-secondary); background: transparent; border: 0; font: 550 12px/1.4 var(--font-body); cursor: pointer;
}
.settings-tabs button { padding: 5px 9px; border-radius: 5px; }
.settings-tabs button[aria-selected="true"] { background: var(--bg-elevated); color: var(--text-primary); box-shadow: var(--shadow-sm); }
.ai-workspace { display: flex; width: 100%; min-width: 0; flex-direction: column; }
.ai-tabs { flex: none; gap: 18px; margin-inline: 24px; border-bottom: 1px solid var(--border-soft); }
.ai-tabs button { padding: 11px 0 9px; border-bottom: 2px solid transparent; }
.ai-tabs button[aria-selected="true"] { border-color: var(--primary-color); color: var(--text-primary); }
.settings-scroll { flex: 1; min-height: 0; min-width: 0; padding: 18px 24px 24px; overflow: auto; overscroll-behavior: contain; }
.settings-card :is(button, [tabindex="0"]):focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
.home-setting { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.home-setting label { font-size: 14px; font-weight: 600; }
.home-setting p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.home-setting select {
  border: 1px solid var(--border-soft); border-radius: 6px; padding: 5px 8px;
  background: var(--bg-elevated); color: var(--text-primary); font: inherit; font-size: 13px;
}
.home-setting select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.email-activity { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.conversation-panel + .email-activity { border-top: 1px solid var(--border-soft); margin-top: 18px; padding-top: 15px; }
.email-activity h3, .sources-empty h3 { font-size: 14px; margin: 0; }
.email-activity p { color: var(--text-secondary); margin: 3px 0 0; font-size: 12px; overflow-wrap: anywhere; }
.sources-empty { display: grid; justify-items: start; gap: 12px; }
@media (max-width: 450px) {
  .settings-card { width: calc(100vw - 12px); height: calc(100dvh - 12px); border-radius: 10px; }
  .settings-card :deep(.n-card-header) { gap: 6px; padding: 12px; }
  .settings-tabs button { padding-inline: 6px; font-size: 11px; }
  .settings-scroll { padding: 14px; }
  .ai-tabs { margin-inline: 14px; }
}

@media (prefers-reduced-motion: no-preference) {
  .settings-card { animation: settings-arrive var(--motion-normal) var(--ease-out); }
  .settings-scroll { animation: pane-arrive var(--motion-fast) var(--ease-out); }
  .settings-tabs button, .ai-tabs button {
    transition: background-color var(--motion-fast), color var(--motion-fast), border-color var(--motion-fast);
  }

  /* The native summary keeps its keyboard and disclosure semantics. */
  @supports selector(details::details-content) {
    .settings-card :deep(.motion-disclosure::details-content) {
      display: grid;
      content-visibility: visible;
      grid-template-rows: 0fr;
      transition: grid-template-rows var(--motion-normal) var(--ease-out);
    }
    .settings-card :deep(.motion-disclosure[open]::details-content) { grid-template-rows: 1fr; }
    .settings-card :deep(.disclosure-body) { min-height: 0; overflow: clip; }
    .settings-card :deep(.motion-disclosure:not([open]) > .disclosure-body) {
      pointer-events: none; visibility: hidden; transition: visibility 0s linear var(--motion-normal);
    }
  }
}
/* Keep the dialog readable from the first paint, including an occluded WebView. */
@keyframes settings-arrive { from { transform: translateY(5px) scale(.992); } }
@keyframes pane-arrive { from { opacity: .86; transform: translateY(2px); } }

</style>
