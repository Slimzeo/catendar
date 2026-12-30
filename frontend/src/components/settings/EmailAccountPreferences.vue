<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { NButton } from 'naive-ui'
import { aiSyncApi } from '@/services/api'
import type { EmailAccount, EmailAccountInput } from '@/types'

const props = defineProps<{ syncing: boolean; desktop: boolean }>()
const emit = defineEmits<{ saved: [] }>()
const saved = ref<EmailAccount>()
const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const error = ref('')
const result = ref('')
const serverOpen = ref(false)
const reveal = ref(false)
const busy = computed(() => saving.value || testing.value)
const email = reactive<EmailAccountInput>({
  address: '', username: '', imapHost: '', imapPort: 993, folder: 'INBOX', useTLS: true, secret: ''
})

function accountInput(account: EmailAccount): EmailAccountInput {
  return {
    address: account.address, username: account.username, imapHost: account.imapHost, imapPort: account.imapPort || 993,
    folder: account.folder || 'INBOX', useTLS: account.useTLS, secret: ''
  }
}
const changed = computed(() => saved.value && JSON.stringify(accountInput(saved.value)) !== JSON.stringify(email))

async function load() {
  if (saved.value || loading.value) return
  loading.value = true
  error.value = ''
  try {
    const account = await aiSyncApi.getEmailAccount()
    saved.value = account
    Object.assign(email, accountInput(account))
    previousAddress = email.address
  } catch (cause) {
    error.value = errorText(cause, 'Could not load the email account.')
  } finally {
    loading.value = false
  }
}
function opened(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) void load()
}

const presets: Record<string, string> = {
  'qq.com': 'imap.qq.com', 'gmail.com': 'imap.gmail.com', 'outlook.com': 'outlook.office365.com',
  'hotmail.com': 'outlook.office365.com', 'live.com': 'outlook.office365.com', 'icloud.com': 'imap.mail.me.com'
}
let previousAddress = ''
function inferServer() {
  const address = email.address.trim()
  const domain = address.split('@')[1]?.toLowerCase()
  if (!domain) return
  const previousDomain = previousAddress.split('@')[1]?.toLowerCase()
  if (!email.username || email.username === previousAddress) email.username = address
  if (!email.imapHost || (previousDomain && email.imapHost === presets[previousDomain])) {
    email.imapHost = presets[domain] || ''
  }
  if (!email.imapHost) serverOpen.value = true
  previousAddress = address
}
function clearFeedback() {
  error.value = ''
  result.value = ''
}
async function submit(testOnly: boolean) {
  if (busy.value || !props.desktop || props.syncing || !saved.value) return
  clearFeedback()
  inferServer()
  if (!email.imapHost.trim() || !Number.isInteger(email.imapPort) || email.imapPort < 1 || email.imapPort > 65535) {
    serverOpen.value = true
    error.value = 'Enter the IMAP host and a port between 1 and 65535.'
    return
  }
  testing.value = testOnly
  saving.value = !testOnly
  try {
    if (testOnly) {
      await aiSyncApi.testEmail({ ...email })
      result.value = 'Connection succeeded'
    } else {
      const account = await aiSyncApi.saveEmail({ ...email })
      saved.value = account
      Object.assign(email, accountInput(account))
      previousAddress = email.address
      reveal.value = false
      result.value = 'Account saved'
      emit('saved')
    }
  } catch (cause) {
    error.value = errorText(cause, testOnly ? 'Connection failed.' : 'Could not save the account.')
  } finally {
    testing.value = false
    saving.value = false
  }
}
function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : typeof error === 'string' && error ? error : fallback
}
defineExpose({ saving })
</script>

<template>
  <details class="motion-disclosure disclosure connection email-account" @toggle="opened">
    <summary>Email account</summary>
    <div class="disclosure-body">
      <p v-if="loading" role="status">Loading account…</p>
      <div v-if="error && !saved" class="email-error" role="alert">{{ error }}
        <n-button size="tiny" text @click="load">Retry</n-button>
      </div>
      <form v-if="saved" @submit.prevent="submit(false)" @input="clearFeedback" @change="clearFeedback">
        <fieldset :disabled="busy || !desktop || syncing">
          <div class="fields">
            <label>Email address
              <input v-model="email.address" type="email" required autocomplete="email" placeholder="you@example.com" @blur="inferServer" />
            </label>
            <div class="password-field">
              <label for="ai-email-password">Password / app authorization code</label>
              <div class="password-control">
                <input id="ai-email-password" v-model="email.secret" :type="reveal && email.secret ? 'text' : 'password'" autocomplete="new-password"
                  :placeholder="saved.hasCredential ? 'Leave blank to keep saved credential' : 'App password'" />
                <button v-if="email.secret" type="button" :aria-label="reveal ? 'Hide password' : 'Show password'" @click="reveal = !reveal">{{ reveal ? 'Hide' : 'Show' }}</button>
              </div>
            </div>
          </div>
          <details :open="serverOpen" class="motion-disclosure server disclosure" @toggle="serverOpen = ($event.currentTarget as HTMLDetailsElement).open">
            <summary>Server settings</summary>
            <div class="disclosure-body">
              <div class="fields">
                <label>IMAP host<input v-model="email.imapHost" spellcheck="false" placeholder="imap.example.com" /></label>
                <label>Port<input v-model.number="email.imapPort" type="number" min="1" max="65535" /></label>
                <label>Username<input v-model="email.username" placeholder="Defaults to email address" autocomplete="off" /></label>
                <label>Folder<input v-model="email.folder" placeholder="INBOX" /></label>
              </div>
              <label class="tls"><input v-model="email.useTLS" type="checkbox" /> Use TLS</label>
            </div>
          </details>
        </fieldset>
        <p class="privacy">Passwords are stored in Keychain. Email text used for planning is sent to the selected agent’s model service.</p>
        <div v-if="error" class="email-error" role="alert">{{ error }}</div>
        <div class="actions">
          <span role="status">{{ syncing ? 'Email sync is running' : result || (changed ? 'Unsaved changes' : '') }}</span>
          <n-button attr-type="button" size="small" :loading="testing" :disabled="busy || syncing || !desktop || !email.address.trim()"
            @click="submit(true)">Test connection</n-button>
          <n-button attr-type="submit" size="small" :type="changed ? 'primary' : 'default'" :loading="saving"
            :disabled="busy || syncing || !desktop || !changed || !email.address.trim()">Save account</n-button>
        </div>
      </form>
    </div>
  </details>
</template>

<style scoped>
fieldset { padding: 0; border: 0; margin: 0; min-width: 0; }
.fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
.fields label { display: grid; min-width: 0; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.password-field { display: grid; min-width: 0; gap: 4px; }
.password-control { position: relative; }
.password-control:has(button) input { padding-right: 46px; }
.password-control button { position: absolute; inset: 1px 3px 1px auto; padding-inline: 5px; border: 0; background: transparent; color: var(--primary-color); cursor: pointer; font: 550 11px var(--font-body); }
.server { margin-top: 12px; }
.server summary { font-size: 12px; }
.server .fields { padding-top: 10px; }
.tls { display: flex; align-items: center; gap: 7px; margin-top: 10px; font-size: 12px; }
.tls input { accent-color: var(--primary-color); }
.privacy, .email-account > .disclosure-body > p, .actions span { color: var(--text-secondary); font-size: 12px; }
.privacy { margin: 12px 0; }
.email-error { color: var(--danger-color); font-size: 12px; overflow-wrap: anywhere; margin: 8px 0; }
.actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: 8px; }
.actions span { flex: 1; min-width: 0; }
@media (max-width: 450px) { .fields { grid-template-columns: 1fr; } }
</style>
