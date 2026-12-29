import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { webkit } from 'playwright-core'
import { preview } from 'vite'

let server, browser
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
  browser = await webkit.launch()
})
after(async () => {
  await browser?.close()
  if (server) await new Promise(resolve => server.httpServer.close(resolve))
})

function seed() {
  localStorage.setItem('catendar-home-view', 'graph')
  const rows = ['Explore a new idea', 'Discard this task', 'Continue working'].map((title, i) => ({
    id: i + 1, title, phase: 'todo', start: '2026-11-27', end: '2026-11-27', allDay: true,
    color: '#7663b5', description: title + ' notes', result: ''
  }))
  const stored = JSON.parse(localStorage.getItem('dock-memberships') ?? '{}')
  const inCollection = name => rows.filter(row => (stored[row.id] ?? 'board') === name)
  const positions = rows.map((row, i) => ({ eventId: row.id, x: i * 245, y: 40 }))
  const writes = window.dockWrites = []
  function move(id, where) {
    writes.push([id, where])
    if (window.failDrop) { window.failDrop = false; throw new Error('Save interrupted') }
    stored[id] = where
    localStorage.setItem('dock-memberships', JSON.stringify(stored))
    return rows.find(row => row.id === id)
  }
  window.go = { main: {
    CalendarApp: {
      GetBoardEvents: async () => inCollection('board'), GetIdeas: async () => inCollection('idea'),
      GetTrash: async () => inCollection('trash').map(item => ({ ...item, discardedDay: '2026-11-27' })),
      GetTaskGraph: async day => ({ day, dependencies: [], positions }),
      SaveGraphPositions: async (_, points) => { writes.push(['positions', points]) },
      SetBoardEventPhase: async (id, phase) => { writes.push(['phase', id, phase]) },
      ReorderBoardEvent: async (...args) => { writes.push(['order', ...args]) },
      MoveTaskToIdeas: async id => move(id, 'idea'),
      MoveTaskToTrash: async id => ({ ...move(id, 'trash'), discardedDay: '2026-11-27' }),
      RestoreTaskFromTrash: async id => move(id, 'board')
    },
    AISyncApp: { GetAISyncStatus: async () => ({ state: 'idle' }), GetConversationSync: async () => ({ state: 'idle' }) }
  } }
}

async function drag(page, source, destination, cancel = false) {
  await source.hover()
  const box = await source.boundingBox()
  const dock = page.locator('[data-workspace-drop="' + destination + '"]')
  const bounds = await dock.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 14 })
  await page.waitForFunction(name => document.querySelector('[data-workspace-drop="' + name + '"]')?.classList.contains('drop-hover'), destination)
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
}

for (const mode of ['orbit', 'free']) {
  test('WebKit ' + mode + ' drops cards into Ideas and Trash without changing layout or phase', async () => {
    const page = await browser.newPage({ viewport: { width: 1010, height: 700 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    try {
      await page.addInitScript(seed)
      await page.goto(server.resolvedUrls.local[0])
      if (mode === 'free') {
        await page.getByRole('button', { name: '星图选项' }).click()
        await page.getByRole('button', { name: '自由布局' }).click()
      }
      const source = id => mode === 'orbit'
        ? page.locator('[data-orbit-task="' + id + '"] .orbit-planet')
        : page.locator('.vue-flow__node[data-id="' + id + '"]')
      await source(1).hover()
      await drag(page, source(1), 'trash', true)
      assert.deepEqual(await page.evaluate(() => window.dockWrites), [])
      if (mode === 'free') {
        const oldPosition = await source(1).evaluate(el => el.style.transform)
        await page.evaluate(() => { window.failDrop = true })
        await drag(page, source(1), 'idea')
        await page.getByText('Save interrupted', { exact: true }).first().waitFor()
        assert.equal(await source(1).evaluate(el => el.style.transform), oldPosition)
        assert.deepEqual(await page.evaluate(() => window.dockWrites.splice(0)), [[1, 'idea']])
      }
      await drag(page, source(1), 'idea')
      await page.locator('[data-idea-node="1"]').waitFor()
      await source(1).waitFor({ state: 'detached' })
      await drag(page, source(2), 'trash')
      await source(2).waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.dockWrites), [[1, 'idea'], [2, 'trash']])
      await page.reload()
      await page.locator('[data-idea-node="1"]').waitFor()
      assert.equal(await page.getByText('Discard this task', { exact: true }).count(), 0)
      assert.equal(await page.locator('[data-orbit-task="1"], [data-orbit-task="2"]').count(), 0)
      await page.locator('[data-workspace-drop="trash"]').click()
      await page.getByRole('button', { name: 'Restore Discard this task' }).click()
      await page.keyboard.press('Escape')
      await page.locator('[data-orbit-task="2"]').waitFor()
    } finally { await page.close() }
  })
}
