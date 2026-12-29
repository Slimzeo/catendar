<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { format } from 'date-fns'
import { NButton, useMessage } from 'naive-ui'
import type { ChatActivity } from '@/types'
import { useConversationSyncStore } from '@/stores/conversationSync'
import EventDescription from '@/components/event/EventDescription.vue'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const emit = defineEmits<{ (event: 'open-email', sourceURL: string): void }>()
const conversationStore = useConversationSyncStore()
const message = useMessage()
const panel = ref<HTMLElement | null>(null)
const expanded = ref<number | null>(null)
// Keep the outgoing comparison mounted long enough to collapse without rendering the whole queue.
const previousExpanded = ref<number | null>(null)
watch(expanded, (_, previous) => { previousExpanded.value = previous })
const historyLimit = ref(8)

const stateLabels = { running: 'Syncing', succeeded: 'Synced', failed: 'Failed', cancelled: 'Cancelled', idle: 'Idle' }
const stateLabel = computed(() => stateLabels[conversationStore.status.state])
const summary = computed(() => {
  const { sources, created, updated, skipped } = conversationStore.status
  const parts: string[] = []
  if (sources) parts.push(`${sources} messages`)
  if (created) parts.push(`${created} created`)
  if (updated) parts.push(`${updated} updated`)
  if (skipped) parts.push(`${skipped} skipped`)
  return parts.join(' · ')
})
const runMessage = computed(() => conversationStore.status.message || summary.value)
const visibleHistory = computed(() => conversationStore.recentActivities.slice(0, historyLimit.value))

watch(() => props.active, active => { if (active) void load() }, { immediate: true })
watch(() => conversationStore.pendingActivities.map(item => item.id), (ids, previous) => {
  if (!ids.length) expanded.value = null
  else if (!previous?.length) expanded.value = ids[0]
  else if (expanded.value !== null && !ids.includes(expanded.value)) {
    const previousIndex = previous.indexOf(expanded.value)
    expanded.value = ids[Math.min(Math.max(previousIndex, 0), ids.length - 1)]
  }
}, { immediate: true })

async function load() {
  await conversationStore.refresh()
  await conversationStore.loadActivities()
}

function timestamp(value: Date, fallback = ''): string {
  return Number.isNaN(value.getTime()) ? fallback : format(value, 'MMM d, HH:mm')
}

function sourceLabel(activity: ChatActivity) {
  const { at, threadTitle } = activity.change.source
  return [threadTitle || 'Codex conversation', at && timestamp(new Date(at * 1000))].filter(Boolean).join(' · ')
}

async function resolve(activity: ChatActivity, accept: boolean) {
  const origin = document.activeElement
  try {
    const updated = await conversationStore.resolveActivity(activity.id, accept)
    if (updated.state === 'applied') message.success(updated.reason || 'Change applied')
    else if (updated.state === 'dismissed') message.info(updated.reason || 'Current task kept')
    else message.warning(updated.reason || 'This change could not be applied')
    await nextTick()
    // Restore keyboard navigation when resolving a proposal removes its focused action.
    if (props.active && origin && !origin.isConnected && document.activeElement === document.body) {
      panel.value?.querySelector<HTMLElement>('.review-toggle[aria-expanded="true"], .history > summary')?.focus({ preventScroll: true })
    }
  } catch {
    message.error(conversationStore.error || 'Could not resolve the conversation change')
  }
}
</script>

<template>
  <section ref="panel" class="conversation-panel" aria-labelledby="conversation-title">
    <header class="sync-header">
      <div class="sync-heading">
        <h3 id="conversation-title">Codex conversations</h3>
        <div class="sync-meta">
          <span class="state-pill" :class="conversationStore.status.state" role="status">{{ stateLabel }}</span>
          <span v-if="conversationStore.status.lastSyncedAt">
            Last sync {{ timestamp(new Date(conversationStore.status.lastSyncedAt), conversationStore.status.lastSyncedAt) }}
          </span>
          <span v-else>Past 72 hours</span>
        </div>
      </div>
      <n-button v-if="conversationStore.running" attr-type="button" size="small"
        :loading="conversationStore.cancelling" @click="conversationStore.cancel">Cancel</n-button>
      <n-button v-else type="primary" attr-type="button" size="small" :loading="conversationStore.starting"
        :disabled="!conversationStore.supported" @click="conversationStore.start">Sync conversations</n-button>
    </header>
    <p v-if="!conversationStore.supported" class="run-message">Conversation sync is available in the desktop app.</p>
    <p v-else-if="runMessage || conversationStore.running" class="run-message"
      :class="{ error: conversationStore.status.state === 'failed', running: conversationStore.running }"
      :title="conversationStore.running ? [runMessage, summary].filter(Boolean).join(' · ') : undefined">
      {{ runMessage || 'Reading conversations…' }}
      <span v-if="!conversationStore.running && summary && runMessage !== summary" class="run-totals">{{ summary }}</span>
    </p>
    <p v-if="conversationStore.error" class="error" role="alert">{{ conversationStore.error }}</p>

    <section class="review-section" aria-labelledby="conversation-pending-title">
      <h4 id="conversation-pending-title">Needs review <span class="count">{{ conversationStore.pendingCount }}</span></h4>
      <p v-if="!conversationStore.pendingActivities.length" class="empty-line">
        <template v-if="conversationStore.activityLoading || conversationStore.loading">Checking changes…</template>
        <template v-else-if="conversationStore.error || conversationStore.pendingCount">
          <button type="button" class="text-button" @click="load">Reload changes</button>
        </template>
        <template v-else>No changes need review.</template>
      </p>
      <article v-for="activity in conversationStore.pendingActivities" :key="activity.id"
        class="proposal" :data-activity-id="activity.id" :data-activity-state="activity.state">
        <button class="review-toggle" type="button"
          :aria-label="`Review ${activity.change.title}`" :aria-expanded="expanded === activity.id"
          :aria-controls="'review-' + activity.id"
          @click="expanded = expanded === activity.id ? null : activity.id">
          <strong>{{ activity.change.title }}</strong>
          <span class="activity-target">{{ activity.change.phase }}</span>
        </button>
        <div :id="'review-' + activity.id" class="proposal-collapse" :class="{ expanded: expanded === activity.id }"
          :inert="expanded !== activity.id" :aria-hidden="expanded !== activity.id">
          <div class="proposal-clip">
            <div v-if="expanded === activity.id || previousExpanded === activity.id" class="proposal-body">
              <p v-if="activity.beforePhase || activity.reason" class="context">
                <span v-if="activity.beforePhase">Before {{ activity.beforePhase }}<template v-if="activity.reason"> · </template></span>{{ activity.reason }}
              </p>

              <div v-if="activity.current || activity.change.description || activity.change.result" class="comparison">
                <section v-if="activity.current" class="current-card">
                  <h5>Current <span>{{ activity.current.phase }}</span></h5>
                  <p v-if="activity.current.title !== activity.change.title" class="field-value">{{ activity.current.title }}</p>
                  <template v-if="activity.change.description && activity.change.description !== activity.current.description">
                    <span class="field-name">Description</span>
                    <event-description v-if="activity.current.description" :text="activity.current.description" full
                      @open-email="url => emit('open-email', url)" />
                    <p v-else class="field-value">Empty</p>
                  </template>
                  <template v-if="activity.change.result && activity.change.result !== activity.current.result">
                    <span class="field-name">Result</span>
                    <p class="field-value">{{ activity.current.result || 'Empty' }}</p>
                  </template>
                </section>
                <section class="proposed-card">
                  <h5>Proposed <span>{{ activity.change.phase }}</span></h5>
                  <p v-if="activity.current && activity.current.title !== activity.change.title" class="field-value">{{ activity.change.title }}</p>
                  <template v-if="activity.change.description">
                    <span class="field-name">Description</span>
                    <div class="change-description">
                      <event-description :text="activity.change.description" full @open-email="url => emit('open-email', url)" />
                    </div>
                  </template>
                  <template v-if="activity.change.result">
                    <span class="field-name">Result</span>
                    <p class="change-result field-value">{{ activity.change.result }}</p>
                  </template>
                </section>
              </div>

              <figure class="source">
                <blockquote v-if="activity.change.source.quote" class="activity-quote">{{ activity.change.source.quote }}</blockquote>
                <figcaption>{{ sourceLabel(activity) }}</figcaption>
              </figure>
              <div class="review-actions">
                <n-button attr-type="button" size="small" type="primary" :disabled="conversationStore.resolving.length > 0"
                  :aria-label="`Apply ${activity.change.title}`" @click="resolve(activity, true)">Apply</n-button>
                <n-button attr-type="button" size="small" quaternary :disabled="conversationStore.resolving.length > 0"
                  :aria-label="`Keep current ${activity.change.title}`" @click="resolve(activity, false)">Keep current</n-button>
              </div>
            </div>
          </div>
        </div>
      </article>
    </section>
    <details v-if="conversationStore.recentActivities.length" class="history motion-disclosure">
      <summary>Recent activity <span class="count">{{ conversationStore.recentActivities.length }}</span></summary>
      <div class="disclosure-body">
        <article v-for="activity in visibleHistory" :key="activity.id" class="history-row"
          :data-activity-id="activity.id" :data-activity-state="activity.state">
          <details class="motion-disclosure">
            <summary>
              <strong>{{ activity.change.title }}</strong>
              <span>{{ activity.state === 'applied' ? 'Applied' : 'Kept current' }}</span>
            </summary>
            <div class="disclosure-body">
              <div class="history-detail">
                <p class="context">{{ activity.reason }}</p>
                <p class="context"><template v-if="activity.beforePhase">{{ activity.beforePhase }} → </template>{{ activity.change.phase }}</p>
                <figure class="source">
                  <blockquote v-if="activity.change.source.quote" class="activity-quote">{{ activity.change.source.quote }}</blockquote>
                  <figcaption>{{ sourceLabel(activity) }}</figcaption>
                </figure>
              </div>
            </div>
          </details>
        </article>
        <button v-if="historyLimit < conversationStore.recentActivities.length" type="button"
          class="text-button more" @click="historyLimit += 8">Show more</button>
      </div>
    </details>
  </section>
</template>

<style scoped>
.conversation-panel {
  container-type: inline-size;
  min-width: 0;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.sync-header, .sync-meta, .review-actions, .review-toggle, .history-row summary {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sync-header { justify-content: space-between; gap: 12px; }
.sync-heading { min-width: 0; }
h3, h4, h5, p, figure, blockquote { margin: 0; }
h3 { font-size: 15px; font-weight: 650; }
.sync-meta { flex-wrap: wrap; gap: 4px 9px; margin-top: 3px; color: var(--text-secondary); font-size: 12px; }
.state-pill { display: inline-flex; align-items: center; gap: 5px; }
.state-pill::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--text-tertiary); }
.state-pill.running::before { background: var(--primary-color); }
.state-pill.failed::before { background: var(--danger-color); }
.run-message, .error { margin-top: 8px; font-size: 12px; }
.run-message { color: var(--text-secondary); }
.run-message.running { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.run-totals { display: block; font-size: 11px; color: var(--text-tertiary); }
.error { color: var(--danger-color); }
.review-section, .history { margin-top: 16px; border-top: 1px solid var(--border-soft); padding-top: 12px; }
h4, .history > summary { color: var(--text-secondary); font-size: 13px; font-weight: 650; }
.count { margin-left: 4px; color: var(--text-tertiary); font-weight: 500; font-variant-numeric: tabular-nums; }
.empty-line { margin-top: 4px; color: var(--text-secondary); }
.proposal { margin-top: 7px; border: 1px solid var(--border-soft); border-radius: 9px; background: var(--bg-elevated); }
.review-toggle {
  width: 100%; padding: 9px 11px; color: inherit; font: inherit; background: transparent;
  border: 0; border-radius: 8px; cursor: pointer; text-align: left;
}
.review-toggle strong, .history-row summary strong { flex: 1; min-width: 0; font-weight: 600; }
.review-toggle:hover, .history-row summary:hover { background: var(--bg-hover); }
.activity-target, .history-row summary span { color: var(--text-secondary); font-size: 12px; }
.review-toggle::after {
  content: ''; flex: none; width: 6px; height: 6px; margin: 0 2px;
  border-right: 1.5px solid var(--text-tertiary); border-bottom: 1.5px solid var(--text-tertiary);
  transform: rotate(-45deg); transition: transform 140ms ease;
}
.review-toggle[aria-expanded="true"]::after { transform: rotate(45deg); }
.proposal-collapse { display: grid; grid-template-rows: 0fr; visibility: hidden; opacity: 0; }
.proposal-collapse.expanded { grid-template-rows: 1fr; visibility: visible; opacity: 1; }
.proposal-clip { min-height: 0; overflow: clip; }
.proposal-body { padding: 0 11px 11px; }
.context, .source { color: var(--text-secondary); font-size: 12px; }
.comparison {
  display: grid; gap: 7px; margin-top: 10px;
  --description-color: var(--text-primary); --description-font-size: 12px;
}
.comparison section { min-width: 0; padding: 9px; border-radius: 6px; background: var(--bg-secondary); }
.comparison .proposed-card { background: color-mix(in srgb, var(--primary-muted) 55%, var(--bg-secondary)); }
h5 { display: flex; justify-content: space-between; gap: 5px; font-size: 12px; }
h5 span { color: var(--text-secondary); font-weight: 400; }
.field-name { display: block; margin-top: 6px; color: var(--text-secondary); font-size: 11px; }
.field-value, .change-description, .activity-quote { font-size: 12px; white-space: pre-wrap; }
.field-value { margin: 2px 0 0; }
.source { margin-top: 9px; }
.activity-quote { padding-inline-start: 8px; border-inline-start: 2px solid var(--border-strong); }
.source figcaption { margin-top: 3px; font-size: 11px; }
.review-actions { margin-top: 11px; }
summary, .text-button { cursor: pointer; }
.history > summary { width: fit-content; }
.history-row { border-bottom: 1px solid var(--border-soft); }
.history-row summary { padding: 8px 2px; list-style: none; }
.history-row summary::-webkit-details-marker { display: none; }
.history-row summary::after { content: '›'; color: var(--text-tertiary); }
.history-row details[open] > summary::after { transform: rotate(90deg); }
.history-detail { padding: 0 4px 9px; }
.text-button { padding: 2px; border: 0; color: var(--primary-color); background: transparent; font: inherit; }
.more { margin-top: 6px; }
button:focus-visible, summary:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
@container (min-width: 420px) {
  .comparison:has(.current-card) { grid-template-columns: 1fr 1fr; align-items: stretch; }
}
@media (prefers-reduced-motion: reduce) { .review-toggle::after { transition: none; } }

@media (prefers-reduced-motion: no-preference) {
  .proposal-collapse {
    transition: grid-template-rows var(--motion-normal) var(--ease-out), opacity var(--motion-fast),
      visibility 0s linear var(--motion-normal);
  }
  .proposal-collapse.expanded { transition-delay: 0s; }
  .review-toggle, .history-row summary { transition: background-color var(--motion-fast); }
  .history-row summary::after { transition: transform var(--motion-fast) var(--ease-out); }
}

</style>
