<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { eachDayOfInterval, endOfMonth, endOfWeek, endOfYear, format, startOfWeek, startOfYear } from 'date-fns'
import { useCalendarStore } from '@/stores/calendar'
import { useEventsStore } from '@/stores/events'
import { eventApi } from '@/services/api'
import { dayPortrait } from '../graph/dayPortrait'
import PlanetPrint from '../graph/PlanetPrint.vue'
import SkyField from '../graph/SkyField.vue'
import type { CalendarEvent } from '@/types'

const calendar = useCalendarStore()
const events = useEventsStore()
const annual = defineModel<boolean>('annual', { required: true })
const emit = defineEmits<{ showDay: [date: string] }>()
const year = computed(() => calendar.currentDate.getFullYear())
const days = computed(() => annual.value
  ? eachDayOfInterval({ start: startOfYear(calendar.currentDate), end: endOfYear(calendar.currentDate) })
  : calendar.weeks.flat().filter(d => d.isCurrentMonth).map(d => d.date))
const yearsEvents = ref<Record<string, CalendarEvent[]>>({})
const loading = ref(false)
const failed = ref(false)

watch([year, annual, () => events.loading], async ([y, show, fetching], _, onCleanup) => {
  failed.value = false
  loading.value = show
  if (!show || fetching) return
  let valid = true
  onCleanup(() => { valid = false })
  try {
    // Trash and Ideas are resolved at the last visible day. Use the same
    // historical cut-off as each calendar page, including its trailing week.
    const dates: Record<string, CalendarEvent[]> = {}
    for (let month = 0; month < 12; month++) {
      const start = new Date(y, month, 1)
      const key = format(start, 'yyyy-MM')
      const rows = key === calendar.currentMonth ? events.events : await eventApi.getEvents(
        format(startOfWeek(start), 'yyyy-MM-dd'), format(endOfWeek(endOfMonth(start)), 'yyyy-MM-dd'))
      if (!valid) return
      for (const row of rows) {
        if (row.start.startsWith(key)) (dates[row.start.slice(0, 10)] ??= []).push(row)
      }
    }
    yearsEvents.value = dates
  } catch {
    if (valid) failed.value = true
  } finally {
    if (valid) loading.value = false
  }
}, { immediate: true })

const gallery = computed(() => {
  const byDate = annual.value ? yearsEvents.value : events.eventsByDate
  return days.value.map(d => {
    const key = format(d, 'yyyy-MM-dd')
    const tasks = byDate[key] ?? []
    return {
      key, column: annual.value ? d.getDate() + 1 : d.getDay() + 1,
      row: annual.value ? d.getMonth() + 1 : undefined,
      label: format(d, 'MMM d') + ' · ' + (tasks.length ? tasks.map(t => t.title).join(' · ') : 'No events'),
      portrait: dayPortrait(key, tasks), size: 72 + Math.min(tasks.length * 5, 28), date: d.getDate()
    }
  })
})
function visit(key: string) {
  if (annual.value) {
    calendar.goToDate(key)
    annual.value = false
  } else emit('showDay', key)
}
</script>

<template>
  <section class="atlas" :class="{ annual }" aria-label="Calendar atlas">
    <SkyField :day="year + '-01-01'" />
    <div v-if="loading || failed" role="status">{{ failed ? 'Could not load this year' : 'Loading…' }}</div>
    <div v-else class="collection" :key="annual ? year : calendar.currentMonth"
      :style="{ '--weeks': calendar.weeks.length }">
      <div v-if="annual" class="months" aria-hidden="true">
        <span v-for="m in 12" :key="m">{{ format(new Date(year,m-1,1), 'MMM') }}</span>
      </div>
      <div v-else class="weekdays" aria-hidden="true">
        <span v-for="weekday in ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']" :key="weekday">{{ weekday }}</span>
      </div>
      <div class="gallery">
        <button v-for="day in gallery" :key="day.key" type="button" class="atlas-day" :data-calendar-date="day.key"
          :style="{ '--column': day.column, '--month': day.row, '--date': day.date, '--size': day.size + '%' }"
          :aria-current="day.key === calendar.focusedDate ? 'date' : undefined"
          :aria-label="day.label" :title="day.label" @click="visit(day.key)">
          <planet-print :portrait="day.portrait" :diameter="annual ? 25 : 68" />
          <span v-if="!annual" class="number">{{ day.date }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.atlas {
  position: absolute; inset: 0; color: #ecedfa; overflow: hidden;
  background: radial-gradient(ellipse at 52% 30%, #182339, #0a101c 70%);
  display: grid; place-items: center; container: sky / size; isolation: isolate;
}
.atlas :deep(.sky-field) { z-index: -1; opacity: .5; }
.collection {
  position: relative; width: min(100%, 1280px); height: 100%; align-self: start;
  padding: clamp(10px, 3cqh, 30px) 4cqw 68px; display: flex; flex-direction: column;
}
.weekdays, .gallery { display: grid; grid-template-columns: repeat(7, minmax(0,1fr)); }
.weekdays, .months {
  font: 600 clamp(9px, 1.3cqh, 12px)/1 var(--font-display); letter-spacing: .16em;
  text-transform: uppercase; text-align: center; color: #bdc9e0;
}
.weekdays { padding: 0 0 1.5cqh; margin-bottom: 1cqh; border-bottom: 1px solid #dee6ff21; }
.gallery { flex: 1; grid-template-rows: repeat(var(--weeks), minmax(0,1fr)); }
.atlas-day {
  position: relative; display: flex; flex-direction: column; gap: 6px; align-items: center; justify-content: center;
  border: none; background: transparent; color: inherit; cursor: pointer; padding: 0; min-width: 0;
  grid-column: var(--column); grid-row: var(--month,auto); container-type: size; border-radius: 8px;
}
.atlas-day:focus-visible { outline: 1px solid #b1c7ea; }
.atlas-day .print { width: min(52cqw, calc(100cqh - 34px), 74px); scale: var(--size); }
.atlas-day:hover .print, .atlas-day:focus-visible .print { scale: 1.13; }
.number {
  display: grid; place-items: center; height: 20px; min-width: 26px; border-radius: 12px;
  font: 500 clamp(10px, 10cqh, 13px) var(--font-display); font-variant-numeric: tabular-nums;
}
[aria-current] .number { background: #d7dffa; color: #131d37; font-weight: 750; }
.annual .collection { padding-inline: 2cqw; }
.annual .gallery { grid-template-columns: 40px repeat(31, minmax(0,1fr)); grid-template-rows: repeat(12,minmax(0,1fr)); }
.annual .print { width: min(65cqw, 74cqh, 32px); }
.annual [aria-current] .print { outline: 1px solid white; outline-offset: 3px; }
.months {
  position: absolute; top: clamp(10px, 3cqh, 30px); bottom: 68px;
  display: grid; grid-template-rows: repeat(12,1fr); align-items: center;
}
@container sky (max-width: 740px) {
  .annual .collection {
    padding: 0 2cqw; margin-top: 6px; height: calc(100% - 66px); overflow-y: auto;
    scrollbar-width: thin; overscroll-behavior: contain;
  }
  .annual .gallery { flex: 1 0 713px; grid-template-columns: repeat(12,minmax(0,1fr)); grid-template-rows: repeat(31,minmax(0,1fr)); }
  .annual .atlas-day { grid-row: var(--date); grid-column: var(--month); }
  .annual .months { position: sticky; z-index: 1; top: 0; bottom: auto; padding: 4px 0;
    background: #0c1423; grid-template: 18px / repeat(12,1fr); letter-spacing: 0; font-size: 9px; }
}
@container sky (max-height: 465px) {
  .atlas-day { gap: 0; }
  .number { height: 14px; min-width: 19px; }
  .atlas:not(.annual) .atlas-day .print { width: min(44cqw, calc(100cqh - 16px)); }
  .collection { padding-bottom: 55px; }
  .months { bottom: auto; }
}
@container sky (min-width: 741px) and (max-height: 465px) {
  .months { bottom: 55px; }
}
@media (prefers-reduced-motion: no-preference) {
  .collection { animation: develop .39s var(--ease-out); }
  .print { transition: scale .28s var(--ease-out); }
}
@keyframes develop { from { opacity: .2; transform: scale(.97); } }
</style>
