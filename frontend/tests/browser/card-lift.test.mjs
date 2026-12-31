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

function seedBoard() {
  localStorage.setItem('catendar-home-view', 'board')
  window.runtime = {
    WindowSetAlwaysOnTop() {},
    EventsOnMultiple(name, listener) {
      if (name === 'catendar:power-mode') window.power = listener
      return () => {}
    }
  }
  const task = { id: 1, title: 'Review the layout', phase: 'progressing', allDay: true, description: '', color: '#ad617d' }
  window.go = { main: {
    DesktopMenu: { LowPowerMode: async () => false },
    CalendarApp: {
      GetBoardEvents: async day => [{ ...task, start: day }, { ...task, id: 2, title: 'Plan', start: day, phase: 'done' }],
      SetBoardEventPhase: (id, phase, day) => new Promise((resolve, reject) => {
        window.finishSave = success => {
          if (!success) return reject(new Error('Save failed'))
          task.phase = phase
          resolve({ ...task, id, start: day })
        }
      })
    },
    AISyncApp: {
      GetAISyncStatus: async () => ({ state: 'idle' }),
      GetConversationSync: async () => ({ state: 'idle' }),
      GetConversationActivity: async () => []
    }
  }}
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' lifts at the grab point and collects only saved task colours', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ reducedMotion: 'no-preference', viewport: { width: 1060, height: 700 } })
      page.setDefaultTimeout(6000)
      await page.addInitScript(seedBoard)
      await page.goto(server.resolvedUrls.local[0])
      const source = page.locator('[data-phase="progressing"] [data-task-id="1"]')
      const done = page.locator('section[data-phase="done"]')
      const swatch = done.locator('[data-pigment="1"]')
      const ghost = page.locator('.lifted')
      await done.locator('[data-pigment="2"]').waitFor()
      for (const [saving, success] of [[false, false], [true, false], [false, true]]) {
        await page.evaluate(enabled => window.power(enabled), saving)
        const title = source.locator('.edit-title')
        await title.hover()
        await source.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
        const card = await source.boundingBox()
        const target = await done.boundingBox()
        const start = await title.boundingBox()
        await page.mouse.move(start.x + 9, start.y + 7)
        await page.mouse.down()
        await page.mouse.move(target.x + 60, target.y + 120, { steps: 12 })
        if (saving) {
          assert.equal(await ghost.count(), 0, 'use the native drag image while saving power')
        } else {
          await ghost.waitFor()
          const origin = await ghost.evaluate(el => getComputedStyle(el).transformOrigin.split(' ').map(parseFloat))
          assert.ok(Math.abs(origin[0] - start.x - 9 + card.x) < 2)
          assert.ok(Math.abs(origin[1] - start.y - 7 + card.y) < 2)
        }
        assert.equal(await page.locator('[data-task-id="1"]').count(), 1)
        await page.mouse.up()
        await done.locator('[data-task-id="1"]').waitFor()
        await ghost.waitFor({ state: 'detached' })
        assert.equal(await swatch.count(), 0, 'save is still pending')
        await page.evaluate(ok => window.finishSave(ok), success)
        if (!success) {
          await source.waitFor()
          assert.equal(await swatch.count(), 0, 'failed drop left a colour in the ribbon')
        }
      }
      await swatch.waitFor()
      assert.equal(await swatch.evaluate(el => el.style.backgroundColor), 'rgb(173, 97, 125)')
    } finally {
      await browser.close()
    }
  })
}
