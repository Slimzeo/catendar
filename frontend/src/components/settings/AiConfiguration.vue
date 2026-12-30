<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { NButton } from 'naive-ui'
import type { AIProvider, AISettings, AISyncSetup } from '@/types'
import { aiSyncApi, conversationApi } from '@/services/api'
import { useConversationSyncStore } from '@/stores/conversationSync'
import SyncSourcesPanel from './SyncSourcesPanel.vue'
import EmailAccountPreferences from './EmailAccountPreferences.vue'

const props = defineProps<{ syncing: boolean }>()
const emit = defineEmits<{ saved: [] }>()
const conversation = useConversationSyncStore()
const desktop = conversation.supported
const emailPanel = ref<InstanceType<typeof EmailAccountPreferences> | null>(null)

const providers = { codex: 'Codex', claude: 'Claude Code', dsh: 'dsh' }
const paths = { codex: 'codexPath', claude: 'claudePath', dsh: 'dshPath' } as const
const agent = reactive<AISettings>({ provider: 'codex', codexPath: '', claudePath: '', dshPath: '' })
const original = ref<AISettings>()
const availability = ref<AISyncSetup['agent']['agents']>([])
const loading = ref(false)
const agentSaving = ref(false)
const agentError = ref('')
const agentFeedback = ref('')
let detectionRequest = 0
const pathKey = computed(() => paths[agent.provider])
const detected = computed(() => original.value?.[pathKey.value] === agent[pathKey.value] ?
  availability.value.find(item => item.provider === agent.provider) : undefined)
const agentChanged = computed(() => original.value && (
  original.value.provider !== agent.provider ||
  Object.values(paths).some(key => original.value![key] !== agent[key].trim())
))
const agentPath = computed({
  get: () => agent[pathKey.value],
  set: (value: string) => { agent[pathKey.value] = value }
})

async function loadAgent() {
  loading.value = true
  agentError.value = ''
  try {
    const result = await aiSyncApi.getAgentConfiguration()
    const settings = { ...agent, ...result.settings }
    original.value = settings
    Object.assign(agent, settings)
    availability.value = result.agents || []
  } catch (error) {
    agentError.value = errorText(error, 'Could not load the planning agent.')
  } finally {
    loading.value = false
  }
}
onMounted(loadAgent)

async function saveAgent() {
  if (!agentChanged.value || props.syncing || agentSaving.value || !desktop) return
  const settings = {
    provider: agent.provider, codexPath: agent.codexPath.trim(),
    claudePath: agent.claudePath.trim(), dshPath: agent.dshPath.trim()
  }
  const changedPaths = (Object.keys(providers) as AIProvider[]).filter(id => original.value?.[paths[id]] !== settings[paths[id]])
  agentSaving.value = true
  agentError.value = ''
  agentFeedback.value = ''
  try {
    await aiSyncApi.saveSettings(settings)
    original.value = settings
    Object.assign(agent, settings)
    agentFeedback.value = 'Agent saved'
    if (changedPaths.length) {
      availability.value = availability.value.filter(item => !changedPaths.includes(item.provider))
      const request = ++detectionRequest
      void aiSyncApi.getAgentConfiguration().then(result => {
        if (request === detectionRequest) availability.value = result.agents || []
      }).catch(() => { /* Saving succeeded even if discovery is unavailable. */ })
    }
  } catch (error) {
    agentError.value = errorText(error, 'Could not save the planning agent.')
  } finally {
    agentSaving.value = false
  }
}

const conversationPath = ref('')
const originalConversationPath = ref<string>()
const conversationLoading = ref(false)
const conversationError = ref('')
const conversationFeedback = ref('')
async function loadConversation() {
  if (conversationLoading.value || originalConversationPath.value !== undefined) return
  conversationLoading.value = true
  conversationError.value = ''
  try {
    const current = await conversationApi.status()
    originalConversationPath.value = current.codexPath
    conversationPath.value = current.codexPath
  } catch (error) {
    conversationError.value = errorText(error, 'Could not load the conversation path.')
  } finally {
    conversationLoading.value = false
  }
}
function openConversation(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) void loadConversation()
}
async function saveConversation() {
  if (!desktop || conversation.busy || originalConversationPath.value === undefined) return
  const path = conversationPath.value.trim()
  conversationError.value = ''
  conversationFeedback.value = ''
  try {
    await conversation.saveSettings(path)
    originalConversationPath.value = path
    conversationPath.value = path
    conversationFeedback.value = 'Path saved'
  } catch (error) {
    conversationError.value = errorText(error, 'Could not save the conversation path.')
  }
}
function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : typeof error === 'string' && error ? error : fallback
}

defineExpose({ saving: computed(() => agentSaving.value || conversation.saving || !!emailPanel.value?.saving) })
</script>

<template>
  <div class="ai-configuration">
    <section class="pref-section" aria-labelledby="agent-heading">
      <div class="pref-heading">
        <div><h3 id="agent-heading">Planning agent</h3><p>Runs Organize and email sync.</p></div>
        <select v-if="original" v-model="agent.provider" aria-label="Planning agent" :disabled="agentSaving || !desktop"
          @change="agentFeedback = ''; agentError = ''">
          <option v-for="(name, value) in providers" :key="value" :value="value">{{ name }}</option>
        </select>
      </div>
      <p v-if="loading" role="status" class="note">Loading agent…</p>
      <p v-if="agentError" class="error" role="alert">{{ agentError }}
        <n-button v-if="!original" size="tiny" text @click="loadAgent">Retry</n-button>
      </p>
      <form v-if="original" @submit.prevent="saveAgent">
        <details class="motion-disclosure disclosure path-disclosure">
          <summary>Executable path</summary>
          <div class="disclosure-body">
            <input v-model="agentPath" aria-label="Agent executable path" :disabled="agentSaving || !desktop"
              placeholder="Auto detect" spellcheck="false" @input="agentFeedback = ''; agentError = ''" />
            <p v-if="detected?.installed && detected.path" class="note discovered-path">{{ detected.path }}</p>
          </div>
        </details>
        <div class="save-row">
          <span role="status" class="note" :title="detected?.error || detected?.path">
            {{ !desktop ? 'Available in the desktop app' : syncing ? 'Email sync is running' : agentFeedback ||
              (agentChanged ? 'Unsaved changes' : detected?.installed ? 'Executable detected' : detected ? 'Executable not found' : '') }}
          </span>
          <n-button attr-type="submit" size="small" :type="agentChanged ? 'primary' : 'default'"
            :loading="agentSaving" :disabled="!desktop || !agentChanged || syncing">Save agent</n-button>
        </div>
      </form>
    </section>

    <section class="pref-section" aria-label="Sync sources"><sync-sources-panel /></section>

    <details class="motion-disclosure disclosure connection" @toggle="openConversation">
      <summary>Conversation CLI</summary>
      <div class="disclosure-body">
        <p class="note">Codex executable for syncing local conversations.</p>
        <p v-if="conversationLoading" class="note" role="status">Loading path…</p>
        <p v-if="conversationError" class="error" role="alert">{{ conversationError }}
          <n-button v-if="originalConversationPath === undefined" text size="tiny" @click="loadConversation">Retry</n-button>
        </p>
        <form v-if="originalConversationPath !== undefined" @submit.prevent="saveConversation">
          <label class="field">Codex conversation path
            <input v-model="conversationPath" placeholder="Auto detect" spellcheck="false" :disabled="conversation.saving || !desktop"
              @input="conversationFeedback = ''; conversationError = ''" />
          </label>
          <div class="save-row">
            <span role="status" class="note">{{ conversationFeedback || (conversationPath.trim() !== originalConversationPath ? 'Unsaved changes' : '') }}</span>
            <n-button attr-type="submit" size="small" :loading="conversation.saving"
              :disabled="!desktop || conversation.busy || conversationPath.trim() === originalConversationPath">Save path</n-button>
          </div>
        </form>
      </div>
    </details>
    <email-account-preferences ref="emailPanel" :syncing="syncing" :desktop="desktop" @saved="emit('saved')" />
  </div>
</template>

<style scoped>
.ai-configuration { font-size: 13px; line-height: 1.45; }
.pref-section { padding: 0 0 16px; margin: 0 0 16px; border-bottom: 1px solid var(--border-soft); }
.pref-heading, .save-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.pref-heading h3, :deep(.source-options caption) { margin: 0; color: var(--text-primary); font-size: 14px; font-weight: 650; letter-spacing: -.015em; }
.pref-heading p, .note { color: var(--text-secondary); font-size: 12px; margin: 2px 0; overflow-wrap: anywhere; }
.save-row { margin-top: 10px; }
.save-row .note { min-width: 0; }
.save-row :deep(.n-button) { flex: none; }
.error { color: var(--danger-color); font-size: 12px; overflow-wrap: anywhere; }
.field { display: grid; gap: 5px; font-size: 12px; font-weight: 550; }
.ai-configuration :deep(input:not([type="checkbox"])), select {
  box-sizing: border-box; min-width: 0; max-width: 100%; padding: 6px 8px; border-radius: 6px;
  border: 1px solid var(--border-strong); background: var(--bg-primary); color: var(--text-primary);
  font: 400 13px/1.4 var(--font-body);
}
.ai-configuration :deep(input:not([type="checkbox"])) { width: 100%; }
select { padding-inline: 8px 4px; }
.ai-configuration :deep(:is(select, input, summary):focus-visible) { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
.ai-configuration :deep(.disclosure > summary) { cursor: pointer; color: var(--text-secondary); font-weight: 550; }
.path-disclosure { margin-top: 12px; font-size: 12px; }
.path-disclosure input { margin-top: 7px; }
.discovered-path { padding-top: 3px; }
.ai-configuration :deep(.connection) { border-bottom: 1px solid var(--border-soft); }
.ai-configuration :deep(.connection > summary) { padding: 12px 0; font-size: 13px; color: var(--text-primary); }
.ai-configuration :deep(.connection > .disclosure-body > :last-child) { margin-bottom: 14px; }
.connection .note + form { margin-top: 9px; }
.pref-section:has(+ .connection) { margin-bottom: 0; }
</style>
