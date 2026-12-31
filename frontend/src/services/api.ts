import type {
  AISettings,
  AISyncSetup,
  AISyncState,
  AISyncStatus,
  CalendarEvent,
  ChatActivity,
  ConversationStatus,
  EmailAccount,
  EmailAccountInput,
  EmailMessage,
  EventInput,
  EventPhase,
  OrganizeStatus,
  TaskDependency,
  TaskGraph,
  TaskPosition,
  TaskReference,
  TrashItem
} from '@/types'
import { isEventPhase } from '@/constants/eventPhases'

// Wails generates individual functions in frontend/wailsjs/go/main/CalendarApp
import {
  GetEvents,
  GetBoardEvents,
  GetBoardSnapshot,
  ReorderBoardEvent,
  CreateEvent,
  UpdateEvent,
  DeleteEvent,
  SetEventPhase,
  SetBoardEventPhase,
  AddTaskDependency,
  GetTaskGraph,
  GetIdeas,
  CreateIdea,
  MoveTaskToIdeas,
  MoveIdeaToTrash,
  RestoreIdeaToBoard,
  GetTrash,
  MoveTaskToTrash,
  RemoveTaskDependency,
  RestoreTaskFromTrash,
  SaveGraphPositions
} from '../../wailsjs/go/main/CalendarApp'
import {
  CancelAISync,
  GetAISyncSetup,
  GetAIPreferences,
  GetEmailAccount,
  GetAISyncStatus,
  GetSourceEmail,
  SaveAISettings,
  SaveEmailAccount,
  StartAISync,
  TestEmailAccount,
  GetConversationSync,
  StartConversationSync,
  CancelConversationSync,
  SaveConversationSyncSettings,
  GetConversationActivity,
  ResolveConversationChange,
  CancelOrganize,
  GetOrganizeStatus,
  StartOrganize
} from '../../wailsjs/go/main/AISyncApp'

type RawEvent = Awaited<ReturnType<typeof CreateEvent>>

function normalizeEvent(raw: RawEvent): CalendarEvent {
  return {
    ...raw,
    phase: isEventPhase(raw.phase) ? raw.phase : 'todo',
    deadline: typeof raw.deadline === 'string' && raw.deadline ? raw.deadline : undefined
  }
}

function normalizeReference(raw: TaskReference): TaskReference {
  return {
    id: Number(raw?.id) || 0,
    title: raw?.title ?? '',
    phase: isEventPhase(raw?.phase) ? raw.phase : 'todo',
    trashed: Boolean(raw?.trashed),
    onBoard: Boolean(raw?.onBoard)
  }
}

function emptyTaskGraph(day = ''): TaskGraph {
  return { day, dependencies: [], positions: [] }
}

function normalizeTaskGraph(raw: TaskGraph | null | undefined, day: string): TaskGraph {
  return {
    day: raw?.day || day,
    dependencies: (raw?.dependencies ?? []).map(dependency => ({
      prerequisite: normalizeReference(dependency.prerequisite),
      dependent: normalizeReference(dependency.dependent)
    })),
    orbitView: raw?.orbitView,
    positions: (raw?.positions ?? [])
      .map(position => ({ eventId: Number(position.eventId), x: Number(position.x), y: Number(position.y) }))
      .filter(position => position.eventId > 0 && Number.isFinite(position.x) && Number.isFinite(position.y))
  }
}

function normalizeTrashItem(raw: TrashItem): TrashItem {
  return {
    ...raw,
    id: Number(raw.id),
    phase: isEventPhase(raw.phase) ? raw.phase : 'todo',
    color: raw.color || '#7663b5',
    start: raw.start || '',
    discardedAt: raw.discardedAt || '',
    discardedDay: raw.discardedDay || '',
    originalDay: raw.originalDay || ''
  }
}

function bridgeMethod(group: 'CalendarApp' | 'AISyncApp', name: string): unknown {
  if (typeof window === 'undefined' || !('go' in window)) return undefined
  const app = (window as unknown as { go?: { main?: Record<string, Record<string, unknown>> } }).go?.main?.[group]
  return app?.[name]
}

function desktopRequired(action: string): Error {
  return new Error(`Desktop runtime required to ${action}`)
}

export const eventApi = {
  getEvents: async (start: string, end: string): Promise<CalendarEvent[]> => {
    if (!('go' in window)) return []
    const events = await GetEvents(start, end)
    return events.map(normalizeEvent)
  },

  getBoardSnapshot: async (day: string): Promise<{ events: CalendarEvent[]; graph?: TaskGraph }> => {
    if (!('go' in window)) return { events: [] }
    if (bridgeMethod('CalendarApp', 'GetBoardSnapshot')) {
      try {
        const { events, graph } = await GetBoardSnapshot(day)
        return { events: events.map(normalizeEvent), graph: normalizeTaskGraph(graph as TaskGraph, day) }
      } catch {
        // Keep cards usable if the graph read fails. Separate reads below
        // preserve the existing error for whichever part failed.
      }
    }
    return { events: (await GetBoardEvents(day)).map(normalizeEvent) }
  },

  createEvent: async (input: EventInput): Promise<CalendarEvent> => {
    const created = await CreateEvent(input)
    return normalizeEvent(created)
  },

  updateEvent: async (id: number, input: EventInput): Promise<CalendarEvent> => {
    const updated = await UpdateEvent(id, input)
    return normalizeEvent(updated)
  },

  setEventPhase: async (id: number, phase: EventPhase): Promise<CalendarEvent> => {
    const updated = await SetEventPhase(id, phase)
    return normalizeEvent(updated)
  },

  setBoardEventPhase: async (id: number, phase: EventPhase, day: string): Promise<CalendarEvent> => {
    const updated = await SetBoardEventPhase(id, phase, day)
    return normalizeEvent(updated)
  },

  reorderBoardEvent: (day: string, phase: EventPhase, id: number, beforeId: number): Promise<void> =>
    ReorderBoardEvent(day, phase, id, beforeId),

  deleteEvent: async (id: number): Promise<void> => {
    await DeleteEvent(id)
  },

  canPersistTaskGraph: (): boolean => Boolean(bridgeMethod('CalendarApp', 'SaveGraphPositions')),

  getTaskGraph: async (day: string): Promise<TaskGraph> => {
    if (!bridgeMethod('CalendarApp', 'GetTaskGraph')) return emptyTaskGraph(day)
    return normalizeTaskGraph(await GetTaskGraph(day) as TaskGraph, day)
  },

  saveTaskPositions: async (day: string, positions: TaskPosition[]): Promise<void> => {
    if (!bridgeMethod('CalendarApp', 'SaveGraphPositions')) throw desktopRequired('save graph positions')
    await SaveGraphPositions(day, positions)
  },

  addTaskDependency: async (prerequisiteId: number, dependentId: number): Promise<TaskDependency> => {
    if (!bridgeMethod('CalendarApp', 'AddTaskDependency')) throw desktopRequired('link tasks')
    const raw = await AddTaskDependency(prerequisiteId, dependentId) as TaskDependency
    return {
      prerequisite: normalizeReference(raw.prerequisite),
      dependent: normalizeReference(raw.dependent)
    }
  },

  removeTaskDependency: async (prerequisiteId: number, dependentId: number): Promise<void> => {
    if (!bridgeMethod('CalendarApp', 'RemoveTaskDependency')) throw desktopRequired('unlink tasks')
    await RemoveTaskDependency(prerequisiteId, dependentId)
  },

  getTrash: async (): Promise<TrashItem[]> => {
    if (!bridgeMethod('CalendarApp', 'GetTrash')) return []
    return (await GetTrash() as TrashItem[]).map(normalizeTrashItem)
  },

  getIdeas: async (): Promise<CalendarEvent[]> => {
    if (!bridgeMethod('CalendarApp', 'GetIdeas')) return []
    return ((await GetIdeas()) ?? []).map(normalizeEvent)
  },

  createIdea: async (text: string) => normalizeEvent(await CreateIdea(text)),
  parkIdea: async (id: number, day: string) => normalizeEvent(await MoveTaskToIdeas(id, day)),
  restoreIdea: async (id: number, day: string) => normalizeEvent(await RestoreIdeaToBoard(id, day)),
  discardIdea: async (id: number) => normalizeTrashItem(await MoveIdeaToTrash(id) as TrashItem),

  moveTaskToTrash: async (id: number, day: string): Promise<TrashItem> => {
    if (!bridgeMethod('CalendarApp', 'MoveTaskToTrash')) throw desktopRequired('move tasks to Trash')
    return normalizeTrashItem(await MoveTaskToTrash(id, day) as TrashItem)
  },

  restoreTaskFromTrash: async (id: number): Promise<CalendarEvent> => {
    if (!bridgeMethod('CalendarApp', 'RestoreTaskFromTrash')) throw desktopRequired('restore tasks')
    return normalizeEvent(await RestoreTaskFromTrash(id) as RawEvent)
  }
}

const emptyConversationStatus = (overrides: Partial<ConversationStatus> = {}): ConversationStatus => ({
  state: 'idle',
  message: '',
  codexPath: '',
  runId: '',
  lastSyncedAt: '',
  sources: 0,
  created: 0,
  updated: 0,
  pending: 0,
  skipped: 0,
  ...overrides
})

function normalizeConversationStatus(raw: Partial<ConversationStatus> | null | undefined): ConversationStatus {
  const states: AISyncState[] = ['idle', 'running', 'succeeded', 'failed', 'cancelled']
  const state = raw?.state && states.includes(raw.state) ? raw.state : 'idle'
  return emptyConversationStatus({
    state,
    message: raw?.message ?? '',
    codexPath: raw?.codexPath ?? '',
    runId: raw?.runId ?? '',
    lastSyncedAt: raw?.lastSyncedAt ?? '',
    sources: raw?.sources ?? 0,
    created: raw?.created ?? 0,
    updated: raw?.updated ?? 0,
    pending: raw?.pending ?? 0,
    skipped: raw?.skipped ?? 0
  })
}

function normalizeActivity(activity: ChatActivity): ChatActivity {
  return {
    ...activity,
    change: { ...activity.change },
    current: activity.current ? { ...activity.current } : undefined
  }
}

export const conversationApi = {
  supported: () => 'go' in window,
  status: async (): Promise<ConversationStatus> => 'go' in window
    ? normalizeConversationStatus(await GetConversationSync() as ConversationStatus)
    : emptyConversationStatus(),
  start: async () => normalizeConversationStatus(await StartConversationSync() as ConversationStatus),
  cancel: CancelConversationSync,
  saveSettings: async (codexPath: string) => normalizeConversationStatus(await SaveConversationSyncSettings(codexPath) as ConversationStatus),
  activity: async (): Promise<ChatActivity[]> => {
    if (!('go' in window)) return []
    const rows = await GetConversationActivity() as ChatActivity[]
    return rows.map(normalizeActivity)
  },
  resolve: async (id: number, accept: boolean) => normalizeActivity(await ResolveConversationChange(id, accept) as ChatActivity)
}

const browserSetup: AISyncSetup = {
  email: {
    id: 'primary',
    address: '',
    username: '',
    imapHost: '',
    imapPort: 993,
    folder: 'INBOX',
    useTLS: true,
    configured: false,
    hasCredential: false
  },
  agent: {
    settings: { provider: 'codex', codexPath: '', claudePath: '', dshPath: '' },
    agents: [
      { provider: 'codex', installed: false, path: '', error: 'Desktop runtime required' },
      { provider: 'claude', installed: false, path: '', error: 'Desktop runtime required' },
      { provider: 'dsh', installed: false, path: '', error: 'Desktop runtime required' }
    ]
  }
}

async function readLegacySetup(): Promise<AISyncSetup> {
  if (!('go' in window)) return browserSetup
  return GetAISyncSetup() as Promise<AISyncSetup>
}

export const aiSyncApi = {
  getSetup: readLegacySetup,
  getAgentConfiguration: async (): Promise<AISyncSetup['agent']> => {
    if (bridgeMethod('AISyncApp', 'GetAIPreferences')) return GetAIPreferences() as Promise<AISyncSetup['agent']>
    return (await readLegacySetup()).agent
  },
  getEmailAccount: async (): Promise<EmailAccount> => {
    if (bridgeMethod('AISyncApp', 'GetEmailAccount')) return GetEmailAccount() as Promise<EmailAccount>
    return (await readLegacySetup()).email
  },

  saveEmail: async (input: EmailAccountInput): Promise<EmailAccount> => {
    return SaveEmailAccount(input) as Promise<EmailAccount>
  },

  testEmail: async (input: EmailAccountInput): Promise<void> => {
    await TestEmailAccount(input)
  },

  getSourceEmail: async (sourceURL: string): Promise<EmailMessage> => {
    return GetSourceEmail(sourceURL) as Promise<EmailMessage>
  },

  saveSettings: async (settings: AISettings): Promise<void> => {
    await SaveAISettings(settings)
  },

  start: async (): Promise<AISyncStatus> => {
    return StartAISync() as Promise<AISyncStatus>
  },

  status: async (): Promise<AISyncStatus> => {
    if (!('go' in window)) {
      return {
        state: 'idle',
        emailCount: 0,
        readEmails: 0,
        unreadableEmails: 0,
        created: 0,
        skipped: 0,
        rejected: 0,
        conflicts: 0
      }
    }
    return GetAISyncStatus() as Promise<AISyncStatus>
  },

  cancel: async (): Promise<boolean> => {
    return CancelAISync()
  }
}


const emptyOrganizeStatus = (overrides: Partial<OrganizeStatus> = {}): OrganizeStatus => ({
  state: 'idle',
  message: '',
  applied: 0,
  ...overrides
})

function normalizeOrganizeStatus(raw: OrganizeStatus | null | undefined): OrganizeStatus {
  const states: AISyncState[] = ['idle', 'running', 'succeeded', 'failed', 'cancelled']
  const state = raw?.state && states.includes(raw.state) ? raw.state : 'idle'
  return emptyOrganizeStatus({
    runId: raw?.runId,
    state,
    message: raw?.message ?? '',
    day: raw?.day,
    applied: raw?.applied ?? 0,
    startedAt: raw?.startedAt,
    finishedAt: raw?.finishedAt
  })
}

export const organizeApi = {
  supported: () => Boolean(bridgeMethod('AISyncApp', 'StartOrganize')),

  start: async (day: string, instruction: string): Promise<OrganizeStatus> => {
    if (!bridgeMethod('AISyncApp', 'StartOrganize')) throw desktopRequired('run Organize')
    return normalizeOrganizeStatus(await StartOrganize(day, instruction) as OrganizeStatus)
  },

  status: async (): Promise<OrganizeStatus> => {
    if (!bridgeMethod('AISyncApp', 'GetOrganizeStatus')) return emptyOrganizeStatus()
    return normalizeOrganizeStatus(await GetOrganizeStatus() as OrganizeStatus)
  },

  cancel: async (): Promise<boolean> => {
    if (!bridgeMethod('AISyncApp', 'CancelOrganize')) return false
    return CancelOrganize()
  }
}
