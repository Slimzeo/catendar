import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { webkit, chromium } from 'playwright-core'
import { preview } from 'vite'

let server
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
})
after(async () => {
  if (server) await new Promise(resolve => server.httpServer.close(resolve))
})

function seed(long = false) {
  const task = { id: 4, title: 'Print', start: '2028-02-29', phase: 'todo', color: '#4295be', allDay: true, description: '' }
  window.go = { main: {
    CalendarApp: {
      GetBoardEvents: async day => day === task.start ? [task] : [],
      GetEvents: async (a,b) => a <= task.start && b >= task.start ? [task] : []
    },
    AISyncApp: {
      GetAISyncStatus: async () => ({ state: 'idle' }),
      GetConversationSync: async () => ({ state: 'idle' }),
      GetConversationActivity: async () => []
    }
  } }
  if (!long) return
  localStorage.setItem('catendar-home-view', 'board')
  const rows = Array.from({ length: 22 }, (_, i) => ({
    id: i + 1, title: 'Frame ' + i, description: 'Studio', phase: i < 18 ? 'todo' : 'progressing',
    start: '2028-02-29', allDay: true, color: '#4295be', result: ''
  }))
  window.go.main.CalendarApp.GetBoardEvents = async () => rows
  window.go.main.CalendarApp.GetTaskGraph = async day => ({ day, positions: [], dependencies: [] })
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' keeps the same day through the calendar atlas, ruler and task transitions', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 690 }, reducedMotion: 'no-preference' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(6000)
      await page.clock.setFixedTime(new Date(2028, 1, 29, 12))
      await page.addInitScript(seed)
      await page.goto(server.resolvedUrls.local[0])
      const button = name => page.getByRole('button', { name, exact: true })
      const planet = page.locator('[data-orbit-task="4"]')
      await planet.waitFor()
      await button('Board').click()
      await page.locator('.task-flight canvas').waitFor()
      await page.locator('.task-flight').waitFor({ state: 'detached' })
      const wheel = deltaY => page.locator('.workspace-view').dispatchEvent('wheel', { ctrlKey: true, deltaY, bubbles: true })
      await wheel(28)
      await planet.waitFor()
      await wheel(-25)
      await page.locator('.workspace-view [data-task-id="4"]').waitFor()
      await page.locator('.task-flight').waitFor({ state: 'detached' })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await button('Graph').click()
      await planet.waitFor()
      assert.equal(await page.locator('.task-flight').count(), 0)
      const date = page.locator('.date-handle')
      await date.click()
      await page.locator('#date-ruler').getByRole('button', { name: 'Wednesday, March 1, 2028' }).click()
      await page.locator('.quiet-orbit .world canvas').waitFor()
      await button('Today').click()
      await button('Month').click()
      await button('Atlas').click()
      const leapDay = page.locator('.atlas-day[title="Feb 29 · Print"]')
      await leapDay.waitFor()
      assert.equal(await page.locator('.atlas-day').count(), 29)
      const image = () => leapDay.locator('canvas').evaluate(c => c.toDataURL())
      const original = await image()
      await page.setViewportSize({ width: 360, height: 360 })
      await button('2028').click()
      await page.locator('.annual .atlas-day').last().waitFor()
      assert.equal(await page.locator('.atlas-day').count(), 366)
      const visible = await page.locator('.atlas-day canvas').evaluateAll(nodes =>
        nodes.every(n => n.offsetWidth > 0 && n.offsetHeight > 0))
      assert.ok(visible)
      await leapDay.click()
      await page.locator('.weekdays').waitFor()
      assert.equal(await image(), original)
      await leapDay.click()
      await page.getByText('Print', { exact: true }).first().waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' keeps the task markers aligned through reversal, scrolling and interrupted motion', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1120, height: 600 }, reducedMotion: 'no-preference' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(5000)
      await page.clock.setFixedTime(new Date(2028, 1, 29, 12))
      await page.addInitScript(seed, true)
      await page.goto(server.resolvedUrls.local[0])
      const list = page.locator('.workspace-view .card-list').first()
      await list.locator('article').last().waitFor()
      const scroll = await list.evaluate(el => { el.scrollTop = 265; return el.scrollTop })
      assert.ok(scroll > 0)
      const trip = await page.evaluate(async () => {
        const open = name => new Promise((resolve, reject) => {
          const root = document.querySelector('.calendar-area')
          const observer = new MutationObserver(() => {
            const layer = root.querySelector('.task-flight')
            if (!layer) return
            observer.disconnect()
            clearTimeout(timeout)
            resolve(layer)
          })
          const timeout = setTimeout(() => {
            observer.disconnect()
            reject(new Error('Missing workspace transition to ' + name))
          }, 2000)
          observer.observe(root, { childList: true })
          Array.from(document.querySelectorAll('.view-picker button')).find(b => b.innerText === name).click()
        })
        const layer = await open('Graph')
        const shots = [...layer.querySelectorAll('canvas')]
        const dots = [...document.querySelectorAll('.workspace-echo [data-flying]')]
        const duration = shots[0].getAnimations()[0].effect.getTiming().duration
        const players = [...document.querySelector('.calendar-area').getAnimations({ subtree: true })]
          .filter(a => a.effect.getTiming().duration === duration)
        const sample = ratio => {
          for (const a of players) { a.pause(); a.currentTime = ratio * a.effect.getTiming().duration }
          return shots.map(el => {
            const box = el.getBoundingClientRect()
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
          })
        }
        const origin = sample(0)
        const aligned = dots.every((card, i) => {
          const box = card.getBoundingClientRect()
          const mark = getComputedStyle(card, '::before')
          return Math.abs(box.x + 1 + parseFloat(mark.left) + parseFloat(mark.width) / 2 - origin[i].x) < 1 &&
            Math.abs(box.y + 1 + parseFloat(mark.top) + parseFloat(mark.height) / 2 - origin[i].y) < 1
        })
        const landing = sample(1)
        const settled = dots.every((card, i) => {
          const b = document.querySelector('[data-orbit-task="' + card.dataset.taskId + '"] .orbit-planet').getBoundingClientRect()
          return Math.hypot(b.x + b.width / 2 - landing[i].x, b.y + b.height / 2 - landing[i].y) < 1
        })
        sample(.41)
        const composited = players.every(a => a.effect.getKeyframes().every(
          k => !('height' in k || 'width' in k || 'borderRadius' in k || 'backgroundColor' in k)))
        const reverseFrom = shots[0].getBoundingClientRect()
        const back = await open('Board')
        const returning = back.querySelector('canvas')
        const reversed = returning.getAnimations()[0].playbackRate < 0
        const reverseTo = returning.getBoundingClientRect()
        return { count: dots.length, aligned, settled, composited, reversed,
          jump: Math.hypot(reverseTo.x - reverseFrom.x, reverseTo.y - reverseFrom.y) }
      })
      assert.ok(trip.count > 2 && trip.count < 22, 'animate only the visible cards')
      assert.ok(trip.aligned && trip.settled && trip.composited && trip.reversed && trip.jump < 1, JSON.stringify(trip))
      const overlays = page.locator('.task-flight, .workspace-echo, [data-workspace-motion], [data-flying]')
      await page.waitForFunction(() => !document.querySelector('[data-workspace-motion]'))
      assert.equal(await list.evaluate(el => el.scrollTop), scroll)
      await page.getByRole('button', { name: 'Graph', exact: true }).click()
      await page.locator('.task-flight').waitFor()
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.waitForFunction(() => !document.querySelector('[data-workspace-motion]'))
      assert.equal(await overlays.count(), 0)
      assert.equal(await page.locator('[data-orbit-task]').count(), 22)
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}
