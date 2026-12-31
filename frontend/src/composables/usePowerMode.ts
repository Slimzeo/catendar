import { onScopeDispose } from 'vue'
import { LowPowerMode } from '../../wailsjs/go/main/DesktopMenu'
import { EventsOn } from '../../wailsjs/runtime/runtime'

// Sample this when starting work, without invalidating a live layout or
// restarting an animation in response to a power notification.
let saving = false
export function isLowPower() { return saving }

// Connect once at the application root. Browser previews have no native host.
export function usePowerMode() {
  const host = window as Window & {
    runtime?: { EventsOnMultiple?: unknown }
    go?: { main?: { DesktopMenu?: { LowPowerMode?: unknown } } }
  }
  if (typeof host.runtime?.EventsOnMultiple !== 'function' ||
      typeof host.go?.main?.DesktopMenu?.LowPowerMode !== 'function') return

  let awaitingInitial = true
  const unsubscribe = EventsOn('catendar:power-mode', (enabled: boolean) => {
    awaitingInitial = false
    saving = enabled
  })
  // A notification during startup takes precedence over the initial read.
  void LowPowerMode().then(enabled => {
    if (awaitingInitial) saving = enabled
  }).catch(() => {})

  onScopeDispose(() => {
    awaitingInitial = false
    unsubscribe()
    saving = false
  })
}
