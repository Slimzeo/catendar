import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, webkit } from 'playwright-core'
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
    host.power = enabled => listeners.get('catendar:power-mode')(enabled)
    window.runtime.WindowSetAlwaysOnTop = on => { host.pin = on }
    window.go.main.DesktopMenu = {
      LowPowerMode: async () => false,
      Update: async json => { host.items = JSON.parse(json); return true }
    }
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

async function checkMacToolbar(page, toolbar, width, month = false) {
  await page.setViewportSize({ width, height: 550 })
  await page.waitForFunction(w => matchMedia(`(width: ${w}px)`).matches, width)
  // WebKit can report the new viewport before painting the responsive toolbar.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const { cat, nav, actions, labels, controls } = await toolbar.evaluate(el => {
    const box = node => node.getBoundingClientRect().toJSON()
    const utilities = [...el.querySelectorAll('.toolbar-actions button')].filter(b => b.getClientRects().length)
    return {
      cat: box(el.querySelector('.ai-actions-trigger')),
      nav: box(el.querySelector('.calendar-nav')),
      actions: box(el.querySelector('.toolbar-actions')),
      labels: utilities.map(b => b.getAttribute('aria-label')),
      controls: [...el.querySelectorAll('.ai-actions-trigger, .calendar-nav button, h1'), ...utilities]
        .filter(b => b.getClientRects().length).map(box)
    }
  })
  assert.deepEqual(labels, [...(month ? ['New event'] : []), 'Hide event times', 'Use dark theme', 'Settings'])
  assert.ok(cat.left >= 80 && cat.left < 120 && cat.right <= actions.left, 'leave room for AppKit window buttons')
  assert.ok(Math.abs(cat.top + cat.height / 2 - actions.top - actions.height / 2) < 5)
  assert.ok(width - controls.at(-1).right <= 24, 'settings should stay on the right edge')
  if (width > 720) {
    assert.ok(nav.left >= cat.right && nav.right <= actions.left, 'all three groups share one row')
    assert.ok(Math.abs(nav.top + nav.height / 2 - cat.top - cat.height / 2) < 5)
    if (!month) assert.ok(Math.abs(nav.left + nav.width / 2 - width / 2) < 12, 'center the entire navigation group')
    assert.equal(await toolbar.locator('.today-button').isVisible(), true)
  } else {
    assert.ok(nav.top >= Math.max(cat.bottom, actions.bottom), 'put navigation below the window buttons')
  }
  for (const [i, box] of controls.entries()) {
    assert.ok(box.left >= 0 && box.right <= width, `clipped control at ${width}px: ${JSON.stringify(box)}`)
    for (const other of controls.slice(0, i)) {
      assert.ok(box.left >= other.right - 1 || box.right <= other.left + 1 ||
        box.top >= other.bottom - 1 || box.bottom <= other.top + 1, `overlapping controls at ${width}px`)
    }
  }
}

test('native commands and the preview toolbar share live workspace state', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 650 }, reducedMotion: 'reduce', colorScheme: 'light' })
    page.setDefaultTimeout(8000)
    await page.addInitScript(seedMac, true)
    await page.goto(server.resolvedUrls.local[0])
    const toolbar = page.locator('header.toolbar.system-menu')
    await toolbar.waitFor()
    const select = id => page.evaluate(id => window.testMenu.select(id), id)
    const item = id => page.evaluate(id => window.testMenu.items[id], id)
    const enabled = (id, value) => page.waitForFunction(([id, value]) => window.testMenu.items[id]?.enabled === value, [id, value])
    assert.equal(await toolbar.locator('.brand-name').isVisible(), false)
    assert.equal((await item('graph')).checked, true)
    await select('board')
    await page.waitForFunction(() => window.testMenu.items.board.checked)
    await page.waitForFunction(() => window.testMenu.items['ai-sync'].label.includes('2 to review'))
    for (const width of [360, 481, 721, 765, 1000]) await checkMacToolbar(page, toolbar, width)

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
    await toolbar.getByRole('button', { name: 'Use dark theme' }).click()
    await page.waitForFunction(() => window.testMenu.items.theme.checked && document.documentElement.dataset.theme === 'dark')
    await toolbar.getByRole('button', { name: 'Use light theme' }).waitFor()
    await select('theme')
    await page.waitForFunction(() => !window.testMenu.items.theme.checked && document.documentElement.dataset.theme === 'light')
    await select('show-time')
    await page.waitForFunction(() => !window.testMenu.items['show-time'].checked)
    await toolbar.getByRole('button', { name: 'Show event times' }).click()
    await page.waitForFunction(() => window.testMenu.items['show-time'].checked)

    await toolbar.getByRole('button', { name: 'Month', exact: true }).click()
    await enabled('organize', false)
    assert.equal((await item('month')).checked, true)
    assert.equal((await item('create')).label, 'New Event…')
    for (const width of [1001, 721, 720, 360]) await checkMacToolbar(page, toolbar, width, true)
    assert.equal(await toolbar.getByRole('button', { name: /more/i }).count(), 0)
    await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog', { name: 'Settings' }).waitFor()
    await page.keyboard.press('Escape')
    await enabled('settings', true)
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

for (const engine of [webkit, chromium]) {
  test(`${engine.name()} clears the theme hint and button fill after pointer activation`, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'no-preference' })
      page.setDefaultTimeout(4500)
      await page.addInitScript(seedMac, true)
      await page.goto(server.resolvedUrls.local[0])
      const button = page.getByRole('button', { name: /^Use (dark|light) theme$/ })
      const hint = page.locator('.n-tooltip:visible')
      const fill = () => button.evaluate(el => getComputedStyle(el).backgroundColor)
      await page.locator('header.toolbar.system-menu').waitFor()
      const idle = await fill()
      for (const theme of ['dark', 'light']) {
        await button.hover()
        await hint.waitFor()
        await button.click()
        await page.waitForFunction(theme => document.documentElement.dataset.theme === theme &&
          !document.documentElement.hasAttribute('data-theme-transition'), theme)
        await hint.waitFor({ state: 'hidden' })
        assert.equal(await fill(), idle)
        await page.mouse.move(350, 325)
        assert.equal(await fill(), idle)
      }
      await button.focus()
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
      assert.ok(await button.evaluate(el => el === document.activeElement && el.matches(':focus-visible')))
    } finally {
      await browser.close()
    }
  })

  test(`${engine.name()} crossfades both themes with ripples and keeps the last choice`, async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'no-preference' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(seedMac, true)
      await page.goto(server.resolvedUrls.local[0])
      await page.locator('header.toolbar.system-menu').waitFor()
      await page.evaluate(() => {
        const start = document.startViewTransition.bind(document)
        window.themeTransitions = []
        window.originalRandom = Math.random
        Math.random = () => .2
        document.startViewTransition = (...args) => {
          const transition = start(...args)
          window.themeTransitions.push(transition)
          return transition
        }
      })
      const checkTheme = theme => page.waitForFunction(value => {
        const root = document.documentElement
        return root.dataset.theme === value && localStorage.getItem('catendar-theme') === value &&
          window.testMenu.items.theme.checked === (value === 'dark') &&
          !root.hasAttribute('data-theme-transition') &&
          !Array.from(root.style).some(key => key.startsWith('--ripple-')) &&
          !document.getAnimations().some(animation => animation.animationName === 'theme-ink-spread')
      }, theme, { timeout: 4000 })
      const checkInk = async () => {
        const { name, mask, column, row, opacity, origin, later } = await page.evaluate(async () => {
          const transition = window.themeTransitions.at(-1)
          await transition.ready
          const root = document.documentElement
          const name = getComputedStyle(root, '::view-transition').animationName
          const origin = root.style.getPropertyValue('--ripple-a-x')
          Math.random = () => .5
          // At 29% the fractional frame 13.92 must wrap cleanly to row 2, column 0.
          const animation = document.getAnimations().find(a => a.animationName === name)
          const duration = animation.effect.getTiming().duration
          animation.pause()
          animation.currentTime = duration * .29
          const oldView = getComputedStyle(root, '::view-transition-old(root)')
          const mask = oldView.maskImage
          const [x, y] = oldView.maskPosition.split(',')[1].trim().split(' ').map(parseFloat)
          const opacity = [.29, .5, .8].map(progress => {
            animation.currentTime = duration * progress
            return Number(getComputedStyle(root, '::view-transition-old(root)').opacity)
          })
          animation.play()
          await new Promise(requestAnimationFrame)
          const later = root.style.getPropertyValue('--ripple-a-x')
          Math.random = window.originalRandom
          await transition.finished
          return { name, mask, column: -x / innerWidth, row: -y / innerHeight, opacity, origin, later }
        })
        assert.equal(name, 'theme-ink-spread')
        const [early, mid, late] = opacity
        assert.ok(1 > early && early > mid && mid > late && late > 0, 'the entire window should fade throughout the spread')
        assert.ok(mid > .35 && mid < .7, 'both themes should be visible midway through the fade')
        assert.match(mask, /linear-gradient\(/, 'keep some of the old theme visible behind the advancing wash')
        assert.ok(Math.abs(column) < .02 && Math.abs(row - 2) < .05, 'no seam at the row boundary')
        assert.match(mask, /\burl\(/, 'the old theme should use an ink texture as its mask')
        assert.match(mask, /radial-gradient\(/, 'the ink mask should also include ripples')
        assert.ok(origin)
        assert.equal(later, origin, 'the ripple origin should stay fixed within one transition')
        return origin
      }

      await page.getByRole('button', { name: 'Use dark theme' }).click()
      const firstOrigin = await checkInk()
      await checkTheme('dark')
      const waves = await page.evaluate(async () => {
        window.testMenu.power(true)
        window.testMenu.select('theme')
        const transition = window.themeTransitions.at(-1)
        await transition.ready
        const names = document.getAnimations().map(a => a.animationName).filter(n => n?.startsWith('theme-'))
        const mask = getComputedStyle(document.documentElement, '::view-transition-old(root)').maskImage
        const gradients = ['a', 'b'].every(id =>
          getComputedStyle(document.documentElement, '::view-transition-image-pair(ripple-' + id + ')')
            .backgroundImage.includes('radial-gradient'))
        window.testMenu.power(false)
        await transition.finished
        return { names: names.sort(), mask, gradients }
      })
      assert.deepEqual(waves, { names: ['theme-dissolve', 'theme-wave', 'theme-wave'], mask: 'none', gradients: true })
      await checkTheme('light')
      assert.equal(await page.locator('.theme-ripple:visible').count(), 0)
      await page.getByRole('button', { name: 'Use dark theme' }).click()
      await checkInk()
      await checkTheme('dark')
      await page.evaluate(() => {
        Math.random = () => .8
        window.testMenu.select('theme')
      })
      assert.notEqual(await checkInk(), firstOrigin, 'each transition should sample a new ripple origin')
      await checkTheme('light')

      // Interrupt an active spread as well as one still waiting for its first snapshot.
      await page.evaluate(async () => {
        window.testMenu.select('theme')
        await window.themeTransitions.at(-1).ready
        window.testMenu.select('theme')
        await window.themeTransitions.at(-1).finished
      })
      await checkTheme('light')
      await page.evaluate(async () => {
        window.testMenu.select('theme')
        window.testMenu.select('theme')
        await Promise.all(window.themeTransitions.map(transition => transition.finished))
      })
      await checkTheme('light')
      const count = await page.evaluate(() => window.themeTransitions.length)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.getByRole('button', { name: 'Use dark theme' }).click()
      await checkTheme('dark')
      assert.equal(await page.evaluate(() => window.themeTransitions.length), count)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.evaluate(() => {
        document.startViewTransition = undefined
        window.testMenu.select('theme')
      })
      await checkTheme('light')
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}

test('three view segments and the cat menu in the title bar work across native workspaces', async () => {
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
    const trigger = toolbar.getByRole('button', { name: 'AI actions', exact: true })
    const menu = page.getByRole('menu', { name: 'AI actions', exact: true })
    const starts = () => page.evaluate(() => window.testMenu.starts)
    await trigger.waitFor()
    assert.equal(await page.locator('.ai-actions-trigger').count(), 1, 'avoid a second cat in the bottom dock')
    assert.equal(await trigger.locator('.ai-cat-mark').isVisible(), true)
    assert.equal(await trigger.evaluate(button => getComputedStyle(button).boxShadow), 'none')
    const cat = await trigger.boundingBox()
    const trash = await page.locator('[data-workspace-drop="trash"]').boundingBox()
    assert.ok(cat.x >= 80 && cat.y + cat.height <= 58)
    assert.ok(trash.x > 930 && trash.y > 540)

    await trigger.focus()
    await page.keyboard.press('Tab')
    assert.equal(await picker.getByRole('button', { name: 'Board' }).evaluate(el => el === document.activeElement), true)
    await trigger.focus()
    await page.keyboard.press('Enter')
    await menu.waitFor()
    const dropdown = await menu.boundingBox()
    assert.ok(dropdown.y >= cat.y + cat.height && Math.abs(dropdown.x - cat.x) <= 8, 'anchor the menu below the cat')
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
