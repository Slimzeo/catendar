import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

let server

before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
})

after(async () => {
  if (server) await new Promise(resolve => server.httpServer.close(resolve))
})

const day = '2026-11-13'
const instruction = '把今天任务按依赖排序，保留原有描述'

function seedApp({ nativeMac = false, day: selectedDay = '2026-11-13' } = {}) {
  localStorage.setItem('catendar-home-view', 'board')
  const sourceRows = [
    { id: 1, title: 'Draft outline', phase: 'progressing', description: 'Outline notes', result: 'v1', deadline: '2026-11-15' },
    { id: 2, title: 'Review outline', phase: 'todo', description: 'Waits for the outline', result: '', deadline: '' },
    { id: 3, title: 'Collect references', phase: 'done', description: '', result: 'Reference result', deadline: '' },
    { id: 4, title: 'Prepare checklist', phase: 'todo', description: 'Ready to start', result: '', deadline: '' }
  ].map(row => ({
    ...row,
    start: `${selectedDay}T00:00:00`,
    end: `${selectedDay}T00:00:00`,
    allDay: true,
    color: '#7663b5',
    bold: false,
    createdAt: '',
    updatedAt: '2026-11-13T09:30:00+08:00'
  }))

  const rows = sourceRows.map(row => ({ ...row }))
  const trashedRows = new Map()
  const ideas = new Map()
  let trash = []
  let positions = []
  let dependencies = [
    { prerequisite: 1, dependent: 2 },
    { prerequisite: 2, dependent: 4 }
  ]

  const reference = id => {
    const row = rows.find(item => item.id === id) ?? trashedRows.get(id)
    return {
      id,
      title: row?.title ?? `Task ${id}`,
      phase: row?.phase ?? 'todo',
      trashed: trashedRows.has(id),
      onBoard: rows.some(item => item.id === id)
    }
  }
  const dependencyRef = ids => ({
    prerequisite: reference(ids.prerequisite),
    dependent: reference(ids.dependent)
  })
  const rowOf = id => rows.find(item => item.id === id)
  const state = {
    boardReads: 0,
    orbitView: undefined,
    addedDependencies: [],
    removedDependencies: [],
    restoredIds: [],
    organize: {
      state: 'idle',
      mode: 'success',
      starts: 0,
      cancels: 0,
      polls: 0,
      day: '',
      instruction: ''
    }
  }
  window.__graphOrganizeTrash = state

  if (nativeMac) {
    window.runtime = {
      Environment: async () => ({ platform: 'darwin', arch: 'arm64', buildType: 'production' }),
      WindowIsFullscreen: async () => false,
      WindowSetAlwaysOnTop: () => {}
    }
  }

  window.go = {
    main: {
      CalendarApp: {
        GetIdeas: async () => [...ideas.values()],
        MoveTaskToIdeas: async (id, day) => {
          const index = rows.findIndex(row => row.id === id)
          if (index < 0 || day !== selectedDay) throw new Error('Task is unavailable')
          const [task] = rows.splice(index, 1)
          ideas.set(id, task)
          return task
        },
        GetEvents: async () => [],
        GetBoardEvents: async () => {
          state.boardReads++
          return rows.map(row => ({ ...row }))
        },
        GetTaskGraph: async () => ({
          day: selectedDay,
          dependencies: dependencies.map(dependencyRef),
          orbitView: state.orbitView,
          positions: positions.map(position => ({ ...position }))
        }),
        SaveGraphPositions: async (_day, next) => {
          positions = next.map(position => ({ ...position }))
        },
        AddTaskDependency: async (prerequisite, dependent) => {
          if (prerequisite === 4 && dependent === 2) {
            throw new Error('this dependency would create a cycle')
          }
          dependencies.push({ prerequisite, dependent })
          state.addedDependencies.push([prerequisite, dependent])
          return dependencyRef({ prerequisite, dependent })
        },
        RemoveTaskDependency: async (prerequisite, dependent) => {
          dependencies = dependencies.filter(item => item.prerequisite !== prerequisite || item.dependent !== dependent)
          state.removedDependencies.push([prerequisite, dependent])
        },
        MoveTaskToTrash: async (id, _viewedDay) => {
          const row = rowOf(id)
          if (!row) throw new Error('task is not visible')
          const item = {
            id: row.id,
            title: row.title,
            phase: row.phase,
            color: row.color,
            start: row.start,
            discardedAt: '2026-11-13T12:00:00+08:00',
            discardedDay: selectedDay,
            originalDay: selectedDay
          }
          rows.splice(rows.indexOf(row), 1)
          trashedRows.set(id, row)
          trash = [item, ...trash]
          return item
        },
        GetTrash: async () => trash.map(item => ({ ...item })),
        RestoreTaskFromTrash: async id => {
          const row = trashedRows.get(id)
          if (!row) throw new Error('task is not in Trash')
          trashedRows.delete(id)
          trash = trash.filter(item => item.id !== id)
          rows.push(row)
          state.restoredIds.push(id)
          return { ...row }
        },
        UpdateEvent: async (id, input) => {
          const row = rowOf(id)
          if (!row) throw new Error('task is not visible')
          Object.assign(row, input)
          row.updatedAt = '2026-11-13T09:45:00+08:00'
          return { ...row }
        },
        SetBoardEventPhase: async (id, phase) => {
          const row = rowOf(id)
          if (!row) throw new Error('task is not visible')
          row.phase = phase
          return { ...row }
        },
        SetEventPhase: async (id, phase) => {
          const row = rowOf(id)
          if (!row) throw new Error('task is not visible')
          row.phase = phase
          return { ...row }
        },
        ReorderBoardEvent: async () => {},
        CreateEvent: async input => {
          const created = {
            ...input,
            id: 100 + rows.length,
            result: input.result ?? '',
            createdAt: '',
            updatedAt: '2026-11-13T09:45:00+08:00'
          }
          rows.push(created)
          return created
        },
        DeleteEvent: async () => {}
      },
      AISyncApp: {
        GetAISyncStatus: async () => ({
          state: 'idle',
          emailCount: 0,
          readEmails: 0,
          unreadableEmails: 0,
          created: 0,
          skipped: 0,
          rejected: 0,
          conflicts: 0
        }),
        GetConversationSync: async () => ({ state: 'idle' }),
        GetConversationActivity: async () => [],
        StartOrganize: async (runDay, runInstruction) => {
          state.organize.starts++
          state.organize.day = runDay
          state.organize.instruction = runInstruction
          state.organize.mode = window.__graphOrganizeMode ?? 'success'
          state.organize.state = 'running'
          state.organize.polls = 0
          return { state: 'running', message: 'AI organizing…', day: runDay, applied: 0 }
        },
        GetOrganizeStatus: async () => {
          state.organize.polls++
          if (state.organize.state === 'running') {
            if (state.organize.mode === 'success' && state.organize.polls >= 2) {
              state.organize.state = 'succeeded'
            } else if (state.organize.mode === 'failure' && state.organize.polls >= 2) {
              state.organize.state = 'failed'
            }
          }
          return {
            state: state.organize.state,
            message: state.organize.state === 'failed'
              ? 'Organize failed: mock failure'
              : state.organize.state === 'cancelled'
                ? 'Cancelled'
                : state.organize.state === 'succeeded'
                  ? 'Organized'
                  : 'AI organizing…',
            day: state.organize.day,
            applied: state.organize.state === 'succeeded' ? 1 : 0
          }
        },
        CancelOrganize: async () => {
          state.organize.cancels++
          state.organize.state = 'cancelled'
          return true
        }
      }
    }
  }
}

async function openBoardCard(page, id) {
  await page.locator(`article[data-task-id="${id}"] .edit-title`).click()
  await page.locator('#event-title').waitFor()
}

async function closeTaskPanel(page) {
  await page.keyboard.press('Escape')
  await page.locator('#event-title').waitFor({ state: 'hidden' })
}

async function addPrerequisite(page, title) {
  const select = page.locator('.dependency-add .n-base-selection-label')
  await select.focus()
  await page.keyboard.press('Enter')
  await page.locator('.n-base-select-option', { hasText: title }).click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
}

test('Board cards drop into Idea and Trash at the window corners', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 980, height: 690 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    await page.clock.setFixedTime(new Date(2026, 10, 13, 12))
    await page.addInitScript(seedApp, { day })
    await page.goto(server.resolvedUrls.local[0])
    const title = id => page.locator(`article[data-task-id="${id}"] .edit-title`)
    const dock = target => page.locator(`[data-workspace-drop="${target}"]`)
    await title(2).dragTo(dock('idea'))
    await title(2).waitFor({ state: 'detached' })
    await title(1).dragTo(dock('trash'))
    await title(1).waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Graph', exact: true }).click()
    await page.locator('[data-idea-node="2"]').getByText('Review outline').waitFor()
    assert.equal(await page.getByText('Draft outline', { exact: true }).count(), 0)
    await dock('trash').click()
    await page.getByRole('button', { name: 'Restore Draft outline' }).waitFor()
  } finally { await browser.close() }
})

test('Board and Graph share identity, dependencies stay explicit, Trash keeps blockers', { timeout: 45000 }, async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1060, height: 700 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(6000)
    await page.clock.setFixedTime(new Date(2026, 10, 13, 12))
    await page.addInitScript(seedApp, { nativeMac: false, day })
    await page.goto(server.resolvedUrls.local[0])

    const card = id => page.locator(`article[data-task-id="${id}"]`)
    await card(1).waitFor()
    assert.match(await card(2).locator('.card-badge').innerText(), /Blocked by 1/)

    await openBoardCard(page, 2)
    assert.equal(await page.locator('#event-description').inputValue(), 'Waits for the outline')
    await page.locator('#event-title').fill('Review outline v2')
    await page.locator('#event-description').fill('Updated shared detail')
    await page.getByRole('button', { name: 'Save task', exact: true }).click()
    await page.locator('#event-title').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('article[data-task-id="2"] .edit-title')?.textContent?.includes('Review outline v2'))

    await page.getByRole('button', { name: 'Graph', exact: true }).click()
    await page.locator('.orbit-edge').nth(1).waitFor()
    const workspace = page.getByRole('region', { name: 'Task graph' })
    const stage = workspace.locator('.orbit-stage')
    const [field, graph] = await Promise.all([stage.boundingBox(), workspace.boundingBox()])
    assert.ok(field && graph)
    assert.ok(Math.abs(field.x - graph.x) <= 1 && Math.abs(field.y - graph.y) <= 1)
    assert.ok(Math.abs(field.width - graph.width) <= 1)
    assert.ok(field.height >= graph.height - 56)
    assert.equal(await workspace.getByText('拖动旋转 · 点选任务查看详情').count(), 0)
    const orbitOptions = page.getByRole('button', { name: '星图选项', exact: true })
    const orbitToggle = page.getByRole('button', { name: '行星公转', exact: true })
    const resetView = page.getByRole('button', { name: '复位视角', exact: true })
    const freeLayout = page.getByRole('button', { name: '自由布局', exact: true })
    assert.deepEqual(await stage.locator('.orbit-phase').allTextContents(), ['Todo', 'Progress', 'Done'])
    assert.equal(await stage.locator('marker,[marker-end]').count(), 0)
    assert.equal(await stage.locator('.orbit-travel').first().evaluate(el => getComputedStyle(el).opacity), '0.32')
    assert.equal(await orbitOptions.getAttribute('aria-expanded'), 'false')
    assert.equal(await orbitToggle.count() + await resetView.count() + await freeLayout.count(), 0)
    await orbitOptions.click()
    assert.equal(await orbitToggle.getAttribute('aria-pressed'), 'false')
    await orbitToggle.click()
    assert.equal(await orbitToggle.getAttribute('aria-pressed'), 'true')
    await orbitToggle.click()
    await orbitToggle.press('Escape')
    assert.equal(await orbitOptions.getAttribute('aria-expanded'), 'false')
    assert.equal(await orbitOptions.evaluate(button => button === document.activeElement), true)
    await orbitOptions.press('Enter')
    await resetView.click()
    assert.equal(await orbitOptions.getAttribute('aria-expanded'), 'false')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const priorityNode = page.getByRole('button', { name: /^待办，优先级 1：Review outline v2(?:，|$)/ })
    const detail = page.getByRole('complementary', { name: '任务详情' })
    const detailField = name => detail.locator('.orbit-detail-group', {
      has: page.getByRole('heading', { name, exact: true })
    }).locator('.orbit-detail-text')
    assert.equal(await detail.count(), 0)
    await priorityNode.click()
    await detail.getByRole('heading', { name: 'Review outline v2' }).waitFor()
    assert.equal(await stage.locator('.orbit-route[data-related="true"]').count(), 2)
    assert.equal(await stage.locator('.orbit-route[data-related="true"] .orbit-travel').first().evaluate(el => getComputedStyle(el).opacity), '0.46')
    assert.equal(await detailField('描述').innerText(), 'Updated shared detail')
    assert.equal(await page.locator('#event-title').count(), 0)
    await detail.getByRole('button', { name: 'Draft outline', exact: true }).click()
    await detail.getByRole('heading', { name: 'Draft outline', exact: true }).waitFor()
    assert.equal(await detailField('描述').innerText(), 'Outline notes')
    assert.equal(await detailField('结果').innerText(), 'v1')
    await page.keyboard.press('Escape')
    await detail.waitFor({ state: 'hidden' })
    await priorityNode.click()
    await detail.getByRole('button', { name: '编辑任务', exact: true }).click()
    await page.locator('#event-title').waitFor()
    assert.equal(await page.locator('#event-title').inputValue(), 'Review outline v2')
    assert.equal(await stage.locator('.orbit-edge').count(), 2)
    await addPrerequisite(page, 'Collect references')
    await page.waitForFunction(() => document.querySelectorAll('.orbit-edge').length === 3)
    await page.getByRole('button', { name: 'Remove prerequisite Collect references' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.orbit-edge').length === 2)
    await closeTaskPanel(page)
    await page.getByRole('button', { name: 'Board', exact: true }).click()
    await card(2).waitFor()
    await page.getByRole('button', { name: 'Graph', exact: true }).click()
    await orbitOptions.click()
    assert.equal(await orbitToggle.getAttribute('aria-pressed'), 'false')
    await freeLayout.click()
    await page.waitForFunction(() => document.querySelectorAll('.vue-flow__node').length === 4)
    const graphNode = page.locator('.vue-flow__node', { hasText: 'Review outline v2' })
    await graphNode.waitFor()
    await graphNode.click()
    await page.locator('#event-title').waitFor()
    assert.equal(await page.locator('#event-title').inputValue(), 'Review outline v2')
    assert.equal(await page.locator('#event-description').inputValue(), 'Updated shared detail')

    await addPrerequisite(page, 'Prepare checklist')
    await page.locator('.dependency-section .field-error').waitFor()
    assert.match(await page.locator('.dependency-section .field-error').innerText(), /cycle/)

    await addPrerequisite(page, 'Collect references')
    await page.waitForFunction(() => window.__graphOrganizeTrash.addedDependencies.some(ids => ids[0] === 3 && ids[1] === 2))
    await page.getByRole('button', { name: 'Remove prerequisite Collect references' }).click()
    await page.waitForFunction(() => window.__graphOrganizeTrash.removedDependencies.some(ids => ids[0] === 3 && ids[1] === 2))
    await closeTaskPanel(page)

    await page.getByRole('button', { name: 'Board', exact: true }).click()
    await card(1).waitFor()
    await openBoardCard(page, 1)
    await page.getByRole('button', { name: 'Move to Trash' }).click()
    await page.waitForFunction(() => !document.querySelector('article[data-task-id="1"]'))
    await page.waitForFunction(() => document.querySelector('article[data-task-id="2"] .card-badge')?.textContent?.includes('Blocked by 1'))

    await page.locator('[data-workspace-drop="trash"]').click()
    await page.getByRole('button', { name: 'Restore Draft outline' }).click()
    await card(1).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Trash' }).waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.restoredIds.at(-1)), 1)
    await openBoardCard(page, 1)
    assert.equal(await page.locator('#event-description').inputValue(), 'Outline notes')
    await closeTaskPanel(page)
    await page.waitForFunction(() => document.querySelector('article[data-task-id="2"] .card-badge')?.textContent?.includes('Blocked by 1'))

    await page.getByRole('button', { name: 'Graph', exact: true }).click()
    await orbitOptions.click()
    await freeLayout.click()
    await page.waitForFunction(() => document.querySelectorAll('.vue-flow__node').length === 4)
    assert.equal(await page.locator('.vue-flow__node', { hasText: 'Draft outline' }).count(), 1)
  } finally {
    await browser.close()
  }
})

test('Organize keeps toolbar state, reopens the run, and handles success, failure, retry and cancel', { timeout: 45000 }, async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1060, height: 700 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(6000)
    await page.clock.setFixedTime(new Date(2026, 10, 13, 12))
    await page.addInitScript(seedApp, { nativeMac: true, day })
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('header.toolbar.native-mac').waitFor()
    const organizeButton = page.locator('.organize-button')
    await organizeButton.waitFor()
    const readsBefore = await page.evaluate(() => window.__graphOrganizeTrash.boardReads)

    // Keep the fake runtime running until all background-state assertions end.
    await page.evaluate(() => { window.__graphOrganizeMode = 'running' })

    await organizeButton.focus()
    await organizeButton.click()
    await page.getByRole('textbox', { name: 'Organize instruction' }).fill(instruction)
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.organize-popover button')]
        .find(element => element.textContent?.trim() === 'Send')
      button?.click()
      button?.click()
    })
    await page.waitForFunction(() => window.__graphOrganizeTrash.organize.starts === 1)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.starts), 1)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.day), day)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.instruction), instruction)
    assert.equal(await page.locator('.running-text').innerText(), 'AI organizing…')
    assert.match(await organizeButton.getAttribute('aria-label'), /AI organizing…/)
    assert.match(await organizeButton.innerText(), /AI organizing…/)
    assert.match(await organizeButton.getAttribute('title'), /Nov 13/)

    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.organize-popover'))
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.cancels), 0)
    assert.match(await organizeButton.innerText(), /AI organizing…/)
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('organize-button')), true)

    await page.setViewportSize({ width: 360, height: 560 })
    await page.waitForFunction(() => document.querySelector('.overflow-button') !== null)
    assert.match(await page.locator('.overflow-button').getAttribute('aria-label'), /AI organizing…/)
    assert.equal(await page.locator('.compact-organize-dot').isVisible(), true)
    await page.locator('.overflow-button').focus()
    await page.keyboard.press('Enter')
    const busyMenuItem = page.getByRole('menuitem', { name: /AI organizing…/ })
    await busyMenuItem.waitFor()
    assert.match(await busyMenuItem.innerText(), /Nov 13/)
    await busyMenuItem.click()
    await page.locator('.organize-popover').waitFor()
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.starts), 1)
    assert.equal(await page.locator('.running-text').innerText(), 'AI organizing…')
    assert.match(await page.locator('.organize-day').innerText(), /Nov 13/)
    const popover = await page.locator('.organize-popover').boundingBox()
    assert.ok(popover && popover.x >= 0 && popover.x + popover.width <= 360)
    await page.getByRole('button', { name: 'Close organize' }).click()
    await page.waitForFunction(() => !document.querySelector('.organize-popover'))
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('overflow-button')), true)

    await page.evaluate(() => {
      const state = window.__graphOrganizeTrash
      state.orbitView = {
        revision: 1,
        view: {
          version: 1,
          palette: { mode: 'fixed', name: 'plum' },
          layout: { spacing: 'roomy', groups: [{ taskIds: [1, 2, 4], sector: 'right' }] }
        }
      }
      state.organize.mode = 'success'
    })
    await page.waitForFunction(() => window.__graphOrganizeTrash.organize.state === 'succeeded')
    await page.getByText('Organized', { exact: true }).waitFor()
    await page.waitForFunction(reads => window.__graphOrganizeTrash.boardReads > reads, readsBefore)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.cancels), 0)

    await page.setViewportSize({ width: 1060, height: 700 })
    await page.locator('.organize-button').waitFor()
    await page.evaluate(() => { window.__graphOrganizeMode = 'failure' })
    await page.locator('.organize-button').click()
    await page.getByRole('textbox', { name: 'Organize instruction' }).fill('再整理一次')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.locator('.organize-error').waitFor()
    assert.match(await page.locator('.organize-error').innerText(), /mock failure/)
    assert.equal(await page.locator('.organize-button').getAttribute('aria-label'), 'Organize with AI')

    await page.evaluate(() => { window.__graphOrganizeMode = 'running' })
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.waitForFunction(() => window.__graphOrganizeTrash.organize.starts === 3)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.starts), 3)
    assert.equal(await page.evaluate(() => window.__graphOrganizeTrash.organize.instruction), '再整理一次')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.waitForFunction(() => window.__graphOrganizeTrash.organize.cancels === 1)
    await page.locator('.organize-notice').waitFor()
    assert.equal(await page.locator('.organize-notice').innerText(), 'Cancelled')
    await page.waitForFunction(() => !document.querySelector('.organize-button')?.classList.contains('busy'))

    await page.evaluate(() => { window.__graphOrganizeMode = 'success' })
    await page.locator('.organize-button').click()
    await page.getByRole('textbox', { name: 'Organize instruction' }).fill('完成时恢复焦点')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.waitForFunction(() => window.__graphOrganizeTrash.organize.starts === 4)
    await page.waitForFunction(() =>
      !document.querySelector('.organize-popover') &&
      !document.querySelector('.organize-button')?.classList.contains('busy'))
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('organize-button')), true)
    await page.setViewportSize({ width: 360, height: 560 })
    await page.getByRole('button', { name: 'Graph', exact: true }).click()
    await page.locator('.priority-orbit[data-orbit-palette="plum"][data-orbit-spacing="roomy"]').waitFor()
    const orbitOptions = page.getByRole('button', { name: '星图选项', exact: true })
    await orbitOptions.click()
    await page.getByRole('button', { name: '自由布局', exact: true }).click()
    await page.getByRole('button', { name: 'Auto layout', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Fit view', exact: true }).waitFor()
    const returnToOrbit = page.getByRole('button', { name: '返回星图', exact: true })
    assert.equal(await returnToOrbit.evaluate(button => button === document.activeElement), true)
    await returnToOrbit.press('Enter')
    await page.locator('.orbit-planet').first().waitFor()
    assert.equal(await orbitOptions.evaluate(button => button === document.activeElement), true)
  } finally {
    await browser.close()
  }
})
