import { computed, onMounted, onUnmounted, ref } from 'vue'

// An art-directed local clock. No location permission or network request.
export function daylightAt(hour: number) {
  const stops = [
    [0, 84, 104, 189, .11, -3], [5, 102, 140, 218, .16, 4],
    [8, 131, 193, 246, .2, 3], [12, 218, 233, 255, .09, 0],
    [16, 255, 186, 108, .18, -3], [18, 255, 146, 75, .25, -5],
    [20, 162, 122, 224, .17, -4], [24, 84, 104, 189, .11, -3]
  ]
  const next = stops.findIndex(stop => stop[0] > hour)
  const a = stops[next - 1], b = stops[next]
  const t = (hour - a[0]) / (b[0] - a[0])
  const mix = (i: number) => a[i] + (b[i] - a[i]) * t
  return {
    '--daylight-tint': 'rgba(' + [1, 2, 3].map(i => Math.round(mix(i))).join(',') + ',' + mix(4).toFixed(3) + ')',
    '--daylight-x': mix(5).toFixed(2) + 'px',
    '--daylight-angle': (180 - mix(5) * 12).toFixed(2) + 'deg'
  }
}

export function useDaylight() {
  const time = ref(new Date())
  const update = () => { time.value = new Date() }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    timer = setInterval(update, 60000)
    window.addEventListener('focus', update)
  })
  onUnmounted(() => {
    clearInterval(timer)
    window.removeEventListener('focus', update)
  })
  return computed(() => daylightAt(time.value.getHours() + time.value.getMinutes() / 60))
}
