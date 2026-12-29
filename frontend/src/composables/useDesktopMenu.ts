import { ref, watch, type Ref } from 'vue'
import { Update } from '../../wailsjs/go/main/DesktopMenu'
import { EventsOn } from '../../wailsjs/runtime/runtime'

export interface DesktopCommand {
  label: string
  enabled?: boolean
  checked?: boolean
  run: () => void
}

export function useDesktopMenu(mac: Ref<boolean>, commands: Readonly<Ref<Record<string, DesktopCommand>>>) {
  const available = ref(false)

  watch(mac, (native, _, onCleanup) => {
    const host = window as Window & { runtime?: { EventsOnMultiple?: unknown } }
    if (!native || typeof host.runtime?.EventsOnMultiple !== 'function') return

    const unsubscribe = EventsOn('catendar:menu-command', (id: string) => {
      const command = Object.prototype.hasOwnProperty.call(commands.value, id) ? commands.value[id] : undefined
      if (available.value && command && command.enabled !== false) command.run()
    })

    let connected = true
    let pending: Promise<void> = Promise.resolve()
    // Serialize native updates so a slow response cannot reinstate an old checkmark or command.
    const stop = watch(() => JSON.stringify(Object.fromEntries(
      Object.entries(commands.value).map(([id, command]) => [id, {
        label: command.label, enabled: command.enabled !== false, checked: !!command.checked
      }])
    )), (state, _, onInvalidate) => {
      let current = true
      onInvalidate(() => { current = false })
      pending = pending.then(async () => {
        if (!connected || !current) return
        try {
          const installed = await Update(state)
          if (connected) available.value = installed
        } catch {
          if (connected) available.value = false
        }
      })
    }, { immediate: true })

    onCleanup(() => {
      connected = false
      stop()
      unsubscribe()
      available.value = false
    })
  }, { immediate: true })

  return available
}
