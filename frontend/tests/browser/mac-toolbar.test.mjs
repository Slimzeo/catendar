import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { webkit } from 'playwright-core'
import { preview } from 'vite'

let server
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
})
after(async () => {
  if (server) await new Promise(resolve => server.httpServer.close(resolve))
})

function seedMac(systemMenu = false) {
  window.runtime = {
    Environment: async () => ({ platform: 'darwin', arch: 'arm64', buildType: 'production' }),
    WindowIsFullscreen: async () => false,
    WindowSetAlwaysOnTop: () => {}
  }
  window.go = { main: {
    CalendarApp: { GetBoardEvents: async () => [], GetEvents: async () => [] },
    AISyncApp: { GetAISyncStatus: async () => ({ state: 'idle' }), GetConversationSync: async () => ({ state: 'idle' }), GetConversationActivity: async () => [] }
  } }
  if (systemMenu) {
    const listeners = new Map()
    const host = window.testMenu = { items: {}, pin: false, trashReads: 0, starts: 0 }
    window.runtime.EventsOnMultiple = (key, listener) => {
      listeners.set(key, listener)
      return () => listeners.delete(key)
    }
    host.select = key => listeners.get('catendar:menu-command')(key)
    window.runtime.WindowSetAlwaysOnTop = on => { host.pin = on }
    window.go.main.DesktopMenu = { Update: async json => { host.items = JSON.parse(json); return true } }
    window.go.main.AISyncApp.GetConversationSync = async () => ({ state: host.starts ? 'running' : 'idle', pending: 2 })
    window.go.main.AISyncApp.GetAIPreferences = async () => ({
      settings: { provider: 'codex', codexPath: '', claudePath: '' }, agents: []
    })
    window.go.main.AISyncApp.GetConversationActivity = async () => [
      { id: 22, state: 'pending', day: '2026-11-23', reason: 'Review before moving', beforePhase: 'todo',
        change: { source: { id: 'm1', threadId: 't1', threadTitle: 'Plan', quote: 'Review draft', at: 1 },
          eventId: 12, title: 'Review draft notes', phase: 'progressing', description: '', result: '' } }
    ]
    window.go.main.AISyncApp.StartConversationSync = async () => { host.starts++; return { state: 'running' } }
    window.go.main.CalendarApp.GetBoardEvents = async day => [{
      id: 12, phase: 'todo', title: 'Draft notes', description: '', result: '', color: '#7663b5', bold: false,
      start: day + 'T00:00:00', end: day + 'T00:00:00', allDay: true, createdAt: '', updatedAt: ''
    }]
    window.go.main.CalendarApp.GetTrash = async () => { host.trashReads++; return [] }
  }
}

test('Mac window keeps the date and month controls reachable at its minimum width', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 650 } })
    await page.clock.setFixedTime(new Date(2026, 8, 30, 12))
    await page.addInitScript(seedMac)
    await page.goto(server.resolvedUrls.local[0])
    const toolbar = page.locator('header.toolbar')
    const clock = toolbar.locator('h1')
    const today = toolbar.getByRole('button', { name: 'Go to today', exact: true })
    await today.waitFor()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.toolbar')).getPropertyValue('--wails-draggable').trim() === 'drag')
    assert.equal(await toolbar.locator('.brand-name').isVisible(), false)
    const initial = await clock.innerText()
    await toolbar.getByRole('button', { name: 'Next day' }).click()
    assert.notEqual(await clock.innerText(), initial)
    await today.click()
    assert.equal(await clock.innerText(), initial)

    await page.setViewportSize({ width: 360, height: 550 })
    const more = toolbar.getByRole('button', { name: /more|actions/i })
    await more.waitFor()
    await toolbar.getByRole('button', { name: 'Next day' }).click()
    await more.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Today' }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await clock.innerText(), initial, 'board shortcuts intercepted the open menu')
    await toolbar.getByRole('button', { name: 'Month', exact: true }).click()
    assert.equal(await clock.innerText(), 'September 2026')
    for (const label of ['Previous month', 'Next month']) await toolbar.getByRole('button', { name: label }).waitFor()
    const positions = await toolbar.evaluate(el => [...el.querySelectorAll('button,select,h1')].filter(b => b.getClientRects().length).map(b => {
      const box = b.getBoundingClientRect()
      return { left: box.left, right: box.right, middle: box.top + box.height / 2 }
    }))
    assert.ok(positions.length >= 5)
    for (const p of positions) {
      assert.ok(p.left >= 70 && p.right <= 360, `clipped control or traffic-light overlap: ${JSON.stringify(p)}`)
      assert.ok(Math.abs(p.middle - positions[0].middle) < 8, 'minimum-width toolbar gained another row')
    }
    await more.focus()
    await page.keyboard.press('Enter')
    const create = page.getByText('New event', { exact: true }).filter({ visible: true })
    await create.waitFor()
    await create.click()
    await page.locator('#event-title').waitFor()
  } finally {
    await browser.close()
  }
})

test('native commands share live workspace state and replace the Mac toolbar utilities', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 650 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(8000)
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    const toolbar = page.locator('header.toolbar.system-menu')
    await toolbar.waitFor()
    const select = id => page.evaluate(id => window.testMenu.select(id), id)
    const item = id => page.evaluate(id => window.testMenu.items[id], id)
    const enabled = (id, value) => page.waitForFunction(([id, value]) => window.testMenu.items[id]?.enabled === value, [id, value])
    assert.equal(await toolbar.locator('.toolbar-actions, .brand').count(), 0)
    assert.equal((await item('graph')).checked, true)
    await select('board')
    await page.waitForFunction(() => window.testMenu.items.board.checked)
    await page.waitForFunction(() => window.testMenu.items['ai-sync'].label.includes('2 to review'))

    const card = page.locator('article[data-task-id="12"]')
    await card.waitFor()
    const trashButton = page.locator('[data-workspace-drop="trash"]')
    await trashButton.waitFor()
    await card.dispatchEvent('dragstart')
    await page.locator('.workspace-docks.is-dragging').waitFor()
    await card.dispatchEvent('dragend')
    await page.locator('.workspace-docks.is-dragging').waitFor({ state: 'detached' })
    assert.equal(await trashButton.isVisible(), true)

    await select('organize')
    const organize = page.getByRole('dialog', { name: 'Organize with AI' })
    await organize.waitFor()
    await enabled('month', false)
    await select('month')
    assert.equal((await item('board')).checked, true)
    await organize.getByRole('button', { name: 'Close organize' }).click()
    await page.waitForFunction(() => document.activeElement?.matches('.view-picker button[aria-pressed="true"]'))

    await select('settings')
    await page.getByRole('dialog', { name: 'Settings' }).waitFor()
    await page.keyboard.press('Escape')
    await enabled('settings', true)
    await select('pin')
    await page.waitForFunction(() => window.testMenu.items.pin.checked && window.testMenu.pin)
    const wasDark = (await item('theme')).checked
    await select('theme')
    await page.waitForFunction(was => window.testMenu.items.theme.checked !== was, wasDark)
    await select('show-time')
    await page.waitForFunction(() => !window.testMenu.items['show-time'].checked)

    await page.setViewportSize({ width: 360, height: 550 })
    await toolbar.getByRole('button', { name: 'Month', exact: true }).click()
    await enabled('organize', false)
    assert.equal((await item('month')).checked, true)
    assert.equal((await item('create')).label, 'New Event…')
    const positions = await toolbar.evaluate(el => [...el.querySelectorAll('button,select,h1')]
      .filter(button => button.getClientRects().length).map(button => button.getBoundingClientRect().toJSON()))
    for (const [i, box] of positions.entries()) {
      assert.ok(box.left >= 70 && box.right <= 360)
      if (i) assert.ok(box.left >= positions[i - 1].right - 1, 'minimum-width controls overlap')
    }
    assert.equal(await toolbar.getByRole('button', { name: /more/i }).count(), 0)
    await toolbar.getByRole('button', { name: 'Next month' }).click()
    await enabled('today', true)
    await select('today')
    await enabled('today', false)

    const reads = await page.evaluate(() => window.testMenu.trashReads)
    await select('trash')
    await page.getByRole('dialog', { name: 'Trash' }).getByText('Trash is empty').waitFor()
    await page.waitForFunction(before => window.testMenu.trashReads > before, reads)
    await page.keyboard.press('Escape')
    await enabled('create', true)
    await select('create')
    await page.locator('#event-title').waitFor()
    await page.keyboard.press('Escape')
    await enabled('ai-sync', true)
    assert.equal(await page.evaluate(() => window.testMenu.starts), 0)
    await select('ai-sync')
    await page.waitForFunction(() => window.testMenu.starts === 1)
    await page.getByRole('dialog', { name: 'Settings' }).waitFor()
  } finally {
    await browser.close()
  }
})

test('three view segments and the floating AI menu work across native workspaces', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 650 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(8000)
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    const toolbar = page.locator('header.toolbar.system-menu')
    const picker = toolbar.getByRole('group', { name: 'View', exact: true })
    await picker.waitFor()
    assert.equal(await picker.getByRole('button', { name: 'Graph', pressed: true }).count(), 1)
    for (const name of ['Board', 'Graph', 'Month']) await picker.getByRole('button', { name, exact: true }).waitFor()
    await picker.getByRole('button', { name: 'Graph' }).focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => window.testMenu.items.board.checked)
    assert.equal(await picker.getByRole('button', { name: 'Board' }).evaluate(el => el === document.activeElement), true)
    const trigger = page.getByRole('button', { name: 'AI actions', exact: true })
    const menu = page.getByRole('menu', { name: 'AI actions', exact: true })
    const starts = () => page.evaluate(() => window.testMenu.starts)
    await trigger.waitFor()
    const corner = await trigger.boundingBox()
    const trash = await page.locator('[data-workspace-drop="trash"]').boundingBox()
    assert.ok(corner.width <= 56 && corner.height <= 56 && corner.y > 540)
    assert.ok(trash.x > 930 && trash.x >= corner.x + corner.width && trash.x - corner.x - corner.width < 30)

    await trigger.focus()
    await page.keyboard.press('Enter')
    await menu.waitFor()
    const review = menu.getByRole('menuitem', { name: /Review Changes/ })
    await review.waitFor()
    assert.match(await review.innerText(), /2/)
    assert.equal(await starts(), 0)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true)
    await trigger.click()
    await menu.waitFor()
    await toolbar.locator('h1').click()
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await starts(), 0)

    const openConfig = async () => {
      await trigger.click()
      await menu.getByRole('menuitem', { name: /AI Settings/ }).click()
      await page.getByRole('combobox', { name: 'Planning agent' }).waitFor()
      assert.equal(await page.getByRole('tab', { name: 'Configuration' }).getAttribute('aria-selected'), 'true')
    }
    // The cat is still an entry to preferences even when both planning sources are off.
    await openConfig()
    const codex = page.getByRole('switch', { name: 'Codex conversations on Board', exact: true })
    await codex.click()
    await page.keyboard.press('Escape')
    await openConfig()
    assert.equal(await codex.getAttribute('aria-checked'), 'false')
    await codex.click()
    await page.keyboard.press('Escape')
    assert.equal(await starts(), 0)

    await trigger.click()
    await review.click()
    await page.locator('.conversation-panel [data-activity-id="22"]').waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Activity' }).getAttribute('aria-selected'), 'true')
    assert.equal(await starts(), 0)
    await page.keyboard.press('Escape')
    await trigger.click()
    await menu.getByRole('menuitem', { name: /Organize/ }).click()
    const organize = page.getByRole('dialog', { name: 'Organize with AI' })
    await organize.getByRole('button', { name: 'Close organize' }).click()
    await page.waitForFunction(() => document.activeElement?.matches('.ai-actions-trigger'))

    await page.evaluate(() => window.testMenu.select('graph'))
    await picker.getByRole('button', { name: 'Graph', pressed: true }).waitFor()
    await trigger.waitFor()
    await page.setViewportSize({ width: 360, height: 360 })
    await picker.getByRole('button', { name: 'Month' }).click()
    await page.waitForFunction(() => window.testMenu.items.month.checked)
    await trigger.click()
    const organizeItem = menu.getByRole('menuitem', { name: /Organize/ })
    assert.equal(await organizeItem.isDisabled(), true)
    const popup = await menu.boundingBox()
    assert.ok(popup && popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= 360 && popup.y + popup.height <= 360)
    assert.equal(await starts(), 0)
    await menu.getByRole('menuitem', { name: 'Sync Conversations', exact: true }).click()
    await page.waitForFunction(() => window.testMenu.starts === 1)
    assert.equal(await page.getByRole('dialog', { name: 'Settings' }).isVisible(), false)
    await trigger.click()
    await menu.getByRole('menuitem', { name: /View Sync Activity/ }).click()
    await page.getByRole('dialog', { name: 'Settings' }).waitFor()
    assert.equal(await starts(), 1)
  } finally {
    await browser.close()
  }
})

test('AI settings can open and close while WebKit suspends animation frames', async () => {
  const browser = await webkit.launch()
  const page = await browser.newPage()
  try {
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('header.toolbar.system-menu').waitFor()
    const launcher = page.getByRole('button', { name: 'AI actions', exact: true })
    await launcher.waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

    // A background WKWebView can receive a menu action without getting another animation frame.
    await page.evaluate(() => {
      const saved = window.requestAnimationFrame
      window.restoreFrames = () => { window.requestAnimationFrame = saved }
      window.requestAnimationFrame = () => 0
    })
    await launcher.evaluate(button => button.click())
    await page.getByRole('menuitem', { name: /AI Settings/ }).evaluate(button => button.click())

    const polling = { polling: 25, timeout: 3000 }
    await page.waitForFunction(() => {
      const card = document.querySelector('.settings-card')
      const mask = document.querySelector('.n-modal-mask')
      const configuration = document.querySelector('#ai-config-tab')
      return configuration?.getAttribute('aria-selected') === 'true' && [card, mask].every(node =>
        node && node.getBoundingClientRect().width > 0 && Number(getComputedStyle(node).opacity) > 0.9
      )
    }, null, polling)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.settings-card, .n-modal-mask'), null, polling)
  } finally {
    try {
      await page.evaluate(() => window.restoreFrames?.())
    } finally {
      await browser.close()
    }
  }
})

test('workspace changes take effect on the next DOM update even with animation frames paused', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' })
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('.view-picker').waitFor()
    const views = await page.evaluate(async () => {
      const original = window.requestAnimationFrame
      window.requestAnimationFrame = () => 0
      const results = []
      try {
        for (const [id, selector] of [['board', '.board'], ['graph', '.graph-workspace'], ['month', '.calendar'], ['board', '.board']]) {
          const buttons = document.querySelectorAll('.view-picker button')
          buttons[['board', 'graph', 'month'].indexOf(id)].click()
          await Promise.resolve()
          const current = document.querySelector(selector)
          results.push(Boolean(current && current.clientHeight && Number(getComputedStyle(current).opacity) >= .9))
        }
      } finally {
        window.requestAnimationFrame = original
      }
      return results
    })
    assert.deepEqual(views, [true, true, true, true])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Month', exact: true }).click()
    const motion = await page.locator('.calendar').evaluate(el => getComputedStyle(el).animationName)
    assert.equal(motion, 'none')
  } finally {
    await browser.close()
  }
})

test('homepage is independent of the active segment and survives relaunch', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    const picker = page.getByRole('group', { name: 'View', exact: true })
    const selected = name => picker.getByRole('button', { name, exact: true, pressed: true })
    const homepage = page.getByRole('combobox', { name: 'Homepage', exact: true })
    await selected('Graph').waitFor()
    await page.locator('.graph-workspace').waitFor()
    await picker.getByRole('button', { name: 'Board' }).click()
    await page.reload()
    await selected('Graph').waitFor()

    for (const home of ['Month', 'Board', 'Graph']) {
      await page.evaluate(() => window.testMenu.select('settings'))
      await homepage.selectOption(home.toLowerCase())
      await page.keyboard.press('Escape')
      const transient = home === 'Month' ? 'Board' : 'Month'
      await picker.getByRole('button', { name: transient }).click()
      await selected(transient).waitFor()
      await page.reload()
      await selected(home).waitFor()
      await page.locator({ Board: '.board', Graph: '.graph-workspace', Month: '.calendar' }[home]).waitFor()
    }

    await page.evaluate(() => localStorage.setItem('catendar-home-view', 'obsolete'))
    await page.reload()
    await selected('Graph').waitFor()
  } finally {
    await browser.close()
  }
})
