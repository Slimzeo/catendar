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

function seed() {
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
      await page.locator('[data-task-id="4"]').waitFor()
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
