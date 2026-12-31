import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import { format } from 'date-fns'
import type { CalendarEvent, EventInput, EventPhase, TaskGraph, TaskPosition, TaskReference, TrashItem } from '@/types'
import { randomEventColor } from '@/constants/eventColors'
import { eventApi } from '@/services/api'
import { useCalendarStore } from '@/stores/calendar'

interface BoardReorder {
  day: string
  phase: EventPhase
  id: number
  beforeId: number
}

// Apply a relative move to the current rows so a simultaneous edit or refresh
// can still contribute new field values and new cards.
function movedBefore(rows: CalendarEvent[], move: BoardReorder): CalendarEvent[] {
  const card = rows.find(row => row.id === move.id && row.phase === move.phase)
  if (!card || move.id === move.beforeId) return rows
  const rest = rows.filter(row => row.id !== card.id)
  const at = move.beforeId === 0 ? rest.length : rest.findIndex(row => row.id === move.beforeId && row.phase === move.phase)
  if (at < 0) return rows
  rest.splice(at, 0, card)
  return rest
}

export const useEventsStore = defineStore('events', () => {
  const calendar = useCalendarStore()
  const events = ref<CalendarEvent[]>([])
  const nextCreateColor = ref(randomEventColor())
  const loading = ref(false)
  const error = ref<string | null>(null)
  const scope = computed(() => calendar.viewMode === 'month'
    ? `month/${calendar.currentMonth}` : `board/${calendar.focusedDate}`)
  const loadedScope = ref('')
  const moves = reactive(new Map<number, { scope: string; phase: EventPhase }>())
  const reorders = reactive(new Map<string, BoardReorder>())
  const graph = ref<TaskGraph>({ day: '', dependencies: [], positions: [] })
  const trash = ref<TrashItem[]>([])
  const ideas = ref<CalendarEvent[]>([])
  const selectedTaskId = ref<number | null>(null)
  const graphPersistenceSupported = eventApi.canPersistTaskGraph()
  let latestFetch = 0
  let latestGraph = 0
  let latestTrash = 0
  let latestIdeas = 0

  function boardEventsForDay(day: string): CalendarEvent[] {
    if (loadedScope.value !== `board/${day}`) return []
    let rows = events.value
    for (const move of reorders.values()) {
      if (move.day === day) rows = movedBefore(rows, move)
    }
    return rows
  }

  function graphForCurrentDay(): TaskGraph {
    return graph.value.day === calendar.focusedDate ? graph.value : { day: calendar.focusedDate, dependencies: [], positions: [] }
  }

  // The board and both graph layouts read this for every task while rendering.
  const blockersByTask = computed(() => {
    const result = new Map<number, TaskReference[]>()
    for (const { prerequisite, dependent } of graphForCurrentDay().dependencies) {
      if (prerequisite.phase === 'done' && !prerequisite.trashed) continue
      const existing = result.get(dependent.id)
      if (existing) existing.push(prerequisite)
      else result.set(dependent.id, [prerequisite])
    }
    return result
  })

  function blockersFor(id: number): TaskReference[] {
    return blockersByTask.value.get(id) ?? []
  }

  function prerequisitesFor(id: number): TaskGraph['dependencies'][number]['prerequisite'][] {
    return graphForCurrentDay().dependencies
      .filter(dependency => dependency.dependent.id === id)
      .map(dependency => dependency.prerequisite)
  }

  function dependentsFor(id: number): TaskGraph['dependencies'][number]['dependent'][] {
    return graphForCurrentDay().dependencies
      .filter(dependency => dependency.prerequisite.id === id)
      .map(dependency => dependency.dependent)
  }

  const nextReadyId = computed<number | null>(() => {
    if (calendar.viewMode === 'month') return null
    const rows = boardEventsForDay(calendar.focusedDate)
    const next = rows.find(event => event.phase === 'todo' && blockersFor(event.id).length === 0)
    return next?.id ?? null
  })

  async function fetchTaskGraph() {
    if (calendar.viewMode === 'month') {
      graph.value = { day: '', dependencies: [], positions: [] }
      return
    }
    const day = calendar.focusedDate
    const key = `board/${day}`
    const request = ++latestGraph
    try {
      const result = await eventApi.getTaskGraph(day)
      if (request === latestGraph && scope.value === key) graph.value = result
    } catch (cause) {
      if (request === latestGraph && scope.value === key) {
        graph.value = { day, dependencies: [], positions: [] }
        error.value = detail(cause, 'Could not load task dependencies')
      }
    }
  }

  async function fetchTrash() {
    const request = ++latestTrash
    try {
      const rows = await eventApi.getTrash()
      if (request === latestTrash) trash.value = rows
    } catch {
      if (request === latestTrash) trash.value = []
    }
  }

  async function fetchIdeas() {
    const request = ++latestIdeas
    try {
      const rows = await eventApi.getIdeas()
      if (request === latestIdeas) ideas.value = rows
    } catch (cause) {
      if (request === latestIdeas) error.value = detail(cause, 'Could not load ideas')
    }
  }

  async function createIdea(text: string) {
    await eventApi.createIdea(text)
    await fetchIdeas()
  }

  async function parkIdea(id: number, day: string) {
    await eventApi.parkIdea(id, day)
    if (selectedTaskId.value === id) selectedTaskId.value = null
    await Promise.all([fetchIdeas(), fetchEvents()])
  }

  async function restoreIdea(id: number, day: string) {
    await eventApi.restoreIdea(id, day)
    await Promise.all([fetchIdeas(), fetchEvents()])
  }

  async function discardIdea(id: number) {
    await eventApi.discardIdea(id)
    await Promise.all([fetchIdeas(), fetchTrash()])
  }

  const eventsByDate = computed(() => {
    const map: Record<string, CalendarEvent[]> = {}
    if (calendar.viewMode !== 'month' || loadedScope.value !== scope.value) return map
    for (const event of events.value) {
      const day = event.start.slice(0, 10)
      if (!map[day]) map[day] = []
      map[day].push(event)
    }
    return map
  })

  function detail(cause: unknown, fallback: string) {
    return cause instanceof Error ? cause.message : typeof cause === 'string' && cause ? cause : fallback
  }

  async function fetchEvents() {
    const key = scope.value
    const request = ++latestFetch
    const graphRequest = ++latestGraph
    if (loadedScope.value !== key) {
      loadedScope.value = key
      events.value = []
      graph.value = { day: '', dependencies: [], positions: [] }
    }
    loading.value = true
    error.value = null
    try {
      const { events: rows, graph: snapshot } = calendar.viewMode !== 'month'
        ? await eventApi.getBoardSnapshot(calendar.focusedDate)
        : {
            events: await eventApi.getEvents(format(calendar.visibleStart, 'yyyy-MM-dd'), format(calendar.visibleEnd, 'yyyy-MM-dd')),
            graph: undefined
          }
      if (request === latestFetch && key === scope.value) {
        events.value = rows.map(row => {
          const move = moves.get(row.id)
          return move?.scope === key ? { ...row, phase: move.phase } : row
        })
        // Publish both halves in one Vue update. A newer dependency edit
        // still wins if it finished while this snapshot was in transit.
        if (graphRequest === latestGraph && calendar.viewMode !== 'month') {
          if (snapshot) graph.value = snapshot
          else void fetchTaskGraph()
        }
        if (calendar.viewMode !== 'month') void fetchTrash()
      }
    } catch (cause) {
      if (request === latestFetch) error.value = detail(cause, 'Could not load the tasks')
    } finally {
      if (request === latestFetch) loading.value = false
    }
  }

  function replaceInView(event: CalendarEvent) {
    const index = events.value.findIndex(item => item.id === event.id)
    if (index >= 0) events.value[index] = event
  }

  async function createEvent(input: EventInput) {
    const key = scope.value
    try {
      const created = await eventApi.createEvent(input)
      nextCreateColor.value = randomEventColor(created.color)
      if (scope.value === key && loadedScope.value === key &&
          (!input.boardDay || (key === `board/${input.boardDay}` && input.start.slice(0, 10) === input.boardDay)) &&
          !events.value.some(item => item.id === created.id)) {
        events.value.push(created)
      }
      void fetchEvents()
      return created
    } catch (cause) {
      error.value = detail(cause, 'Could not create the task')
      throw cause
    }
  }

  async function updateEvent(id: number, input: EventInput) {
    const key = scope.value
    try {
      const updated = await eventApi.updateEvent(id, input)
      if (scope.value === key && loadedScope.value === key &&
          (!input.boardDay || key === `board/${input.boardDay}`)) replaceInView(updated)
      // A reschedule or a change made across midnight can alter membership.
      void fetchEvents()
      return updated
    } catch (cause) {
      error.value = detail(cause, 'Could not update the task')
      throw cause
    }
  }

  async function setEventPhase(id: number, phase: EventPhase, boardDay?: string) {
    const key = scope.value
    if (loadedScope.value !== key || (boardDay && key !== `board/${boardDay}`)) return
    const previous = events.value.find(item => item.id === id)
    if (!previous || previous.phase === phase || moves.has(id)) return previous
    moves.set(id, { scope: key, phase })
    replaceInView({ ...previous, phase })
    try {
      const saved = boardDay
        ? await eventApi.setBoardEventPhase(id, phase, boardDay)
        : await eventApi.setEventPhase(id, phase)
      if (scope.value === key && loadedScope.value === key) replaceInView(saved)
      void fetchEvents()
      return saved
    } catch (cause) {
      if (scope.value === key && loadedScope.value === key) {
        const row = events.value.find(item => item.id === id)
        if (row) replaceInView({ ...row, phase: previous.phase })
      }
      error.value = detail(cause, 'Could not move the task')
      throw cause
    } finally {
      moves.delete(id)
    }
  }

  function isReordering(day: string, phase: EventPhase): boolean {
    return reorders.has(`${day}/${phase}`)
  }

  async function reorderBoardEvent(day: string, phase: EventPhase, id: number, beforeId: number) {
    const board = `board/${day}`
    const key = `${day}/${phase}`
    if (scope.value !== board || loadedScope.value !== board || isReordering(day, phase) || id === beforeId) return
    const move = { day, phase, id, beforeId }
    reorders.set(key, move)
    try {
      await eventApi.reorderBoardEvent(day, phase, id, beforeId)
      if (scope.value === board && loadedScope.value === board) events.value = movedBefore(events.value, move)
    } finally {
      reorders.delete(key)
      if (scope.value === board) void fetchEvents()
    }
  }

  async function moveTaskToTrash(id: number, day: string) {
    try {
      const item = await eventApi.moveTaskToTrash(id, day)
      events.value = events.value.filter(event => event.id !== id)
      if (selectedTaskId.value === id) selectedTaskId.value = null
      trash.value = [item, ...trash.value.filter(candidate => candidate.id !== id)]
      void fetchEvents()
      return item
    } catch (cause) {
      error.value = detail(cause, 'Could not move the task to Trash')
      throw cause
    }
  }

  async function restoreTaskFromTrash(id: number) {
    try {
      const restored = await eventApi.restoreTaskFromTrash(id)
      trash.value = trash.value.filter(item => item.id !== id)
      await Promise.all([fetchEvents(), fetchIdeas()])
      return restored
    } catch (cause) {
      error.value = detail(cause, 'Could not restore the task')
      throw cause
    }
  }

  async function addTaskDependency(prerequisiteId: number, dependentId: number) {
    try {
      const dependency = await eventApi.addTaskDependency(prerequisiteId, dependentId)
      await fetchTaskGraph()
      return dependency
    } catch (cause) {
      error.value = detail(cause, 'Could not add the prerequisite')
      throw cause
    }
  }

  async function removeTaskDependency(prerequisiteId: number, dependentId: number) {
    try {
      await eventApi.removeTaskDependency(prerequisiteId, dependentId)
      await fetchTaskGraph()
    } catch (cause) {
      error.value = detail(cause, 'Could not remove the prerequisite')
      throw cause
    }
  }

  async function saveTaskPositions(day: string, positions: TaskPosition[]) {
    if (graph.value.day !== day) return
    const previous = graph.value
    const merged = new Map(previous.positions.map(position => [position.eventId, position]))
    for (const position of positions) merged.set(position.eventId, position)
    graph.value = { ...previous, positions: [...merged.values()] }
    try {
      await eventApi.saveTaskPositions(day, positions)
    } catch (cause) {
      graph.value = previous
      error.value = detail(cause, 'Could not save the graph layout')
      throw cause
    }
  }

  async function deleteEvent(id: number) {
    try {
      await eventApi.deleteEvent(id)
      events.value = events.value.filter(item => item.id !== id)
      void fetchEvents()
    } catch (cause) {
      error.value = detail(cause, 'Could not delete the task')
      throw cause
    }
  }

  return {
    scope, nextCreateColor, loading, error, events, eventsByDate, boardEventsForDay,
    graph, trash, ideas, selectedTaskId, graphPersistenceSupported, nextReadyId, blockersFor, prerequisitesFor, dependentsFor,
    fetchIdeas, createIdea, parkIdea, restoreIdea, discardIdea,
    fetchEvents, fetchTaskGraph, fetchTrash, createEvent, updateEvent, setEventPhase,
    reorderBoardEvent, isReordering, deleteEvent, moveTaskToTrash, restoreTaskFromTrash,
    addTaskDependency, removeTaskDependency, saveTaskPositions,
    isMoving: (id: number) => moves.has(id)
  }
})
