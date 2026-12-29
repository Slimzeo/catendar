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
  const make = (id, title, description = title) => ({
    id, title, description, phase: 'todo', result: '', color: '#7663b5', allDay: true, start: '', end: ''
  })
  const data = JSON.parse(localStorage.getItem('test-idea-state') ?? 'null') ?? {
    ideas: [make(7, '整理开发经验'), make(8, 'Desktop mode'), make(9, '宣传片的另一个结尾'), make(10, '游戏心得')],
    trash: []
  }
  const persist = () => localStorage.setItem('test-idea-state', JSON.stringify(data))
  const transfer = (id, from, to) => {
    const index = from.findIndex(row => row.id === id)
    if (index === -1) throw new Error('missing idea')
    const [row] = from.splice(index, 1)
    to.unshift(row)
    persist()
    return row
  }
  window.go = { main: {
    CalendarApp: {
      GetBoardEvents: async () => [make(1, 'An active task')], GetTaskGraph: async day => ({ day, dependencies: [], positions: [] }),
      GetIdeas: async () => data.ideas,
      GetTrash: async () => data.trash.map(row => ({ ...row, fromIdea: true, discardedDay: '2026-11-27' })),
      CreateIdea: async text => {
        const row = make(11, text.trim().split('\n')[0], text)
        data.ideas.unshift(row)
        persist()
        return row
      },
      MoveIdeaToTrash: async id => ({ ...transfer(id, data.ideas, data.trash), fromIdea: true, discardedDay: '2026-11-27' }),
      RestoreTaskFromTrash: async id => transfer(id, data.trash, data.ideas)
    },
    AISyncApp: { GetAISyncStatus: async () => ({ state: 'idle' }), GetConversationSync: async () => ({ state: 'idle' }) }
  } }
}

async function open(viewport) {
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  await page.addInitScript(seed)
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('[data-idea-node="7"]').waitFor()
  return page
}

test('Idea Blank preserves draft and submitted multiline text across reloads', async () => {
  const page = await open({ width: 930, height: 660 })
  try {
    const openIdeas = page.locator('[data-workspace-drop="idea"]')
    const note = page.getByRole('textbox', { name: 'Idea text' })
    const original = '  为什么桌面版应该更轻？\n\n先把零散的想法放在这里。\n  '
    assert.equal(await page.locator('[data-idea-node]').count(), 3)
    await page.getByRole('button', { name: 'Next ideas, page 1 of 2' }).click()
    await page.locator('[data-idea-node="10"]').waitFor()
    assert.equal(await page.locator('[data-idea-panel]').count(), 0)
    await page.getByRole('button', { name: 'Next ideas, page 2 of 2' }).click()
    await page.locator('[data-idea-node="7"]').waitFor()
    await openIdeas.click()
    await note.fill(original)
    await page.reload()
    await openIdeas.click()
    assert.equal(await note.inputValue(), original)
    await page.getByRole('button', { name: 'Save idea' }).click()
    await page.locator('[data-idea-row="11"]').waitFor()
    assert.equal(await note.inputValue(), '')
    await page.reload()
    await page.locator('[data-idea-node="11"]').click()
    assert.equal(await page.locator('.idea-details p').textContent(), original)
    assert.equal(await page.locator('[data-orbit-task="11"]').count(), 0)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 650 })
    await page.waitForFunction(() => document.querySelectorAll('[data-idea-node]').length === 1)
    const seen = []
    for (let i = 1; i <= 5; i++) {
      seen.push(await page.locator('[data-idea-node]').getAttribute('data-idea-node'))
      await page.getByRole('button', { name: `Next ideas, page ${i} of 5` }).click()
    }
    assert.deepEqual(seen, ['11', '7', '8', '9', '10'])
    assert.equal(await page.locator('[data-idea-panel]').count(), 0)
  } finally { await page.close() }
})

test('Graph idea nodes and Idea Blank rows drag into Trash and restore to Idea', async () => {
  const page = await open({ width: 990, height: 700 })
  try {
    const trash = page.locator('[data-workspace-drop="trash"]')
    const title = '整理开发经验'
    for (const source of ['node', 'row']) {
      if (source === 'row') await page.locator('[data-workspace-drop="idea"]').click()
      await page.locator('[data-idea-' + source + '="7"]').dragTo(trash)
      // Reload closes the Idea panel and leaves only persisted items visible.
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('test-idea-state') ?? '{}').trash?.some(row => row.id === 7))
      await page.reload()
      await page.locator('[data-idea-node="8"]').waitFor()
      assert.equal(await page.getByText(title, { exact: true }).count(), 0)
      await trash.click()
      await page.getByRole('button', { name: 'Restore ' + title }).click()
      await page.getByRole('button', { name: 'Restore ' + title }).waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await page.locator('[data-idea-node="7"]').waitFor()
      assert.equal(await page.locator('[data-orbit-task="7"]').count(), 0)
    }
  } finally { await page.close() }
})
