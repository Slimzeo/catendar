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

function seed(saving = false) {
  localStorage.setItem('catendar-home-view', 'board')
  const task = { id: 4, title: 'Print', start: '2028-02-29', phase: 'todo', color: '#4295be', allDay: true, description: '' }
  const second = { ...task, id: 8, phase: 'progressing', color: '#ad617d' }
  const yesterday = { ...task, id: 99, start: '2028-02-28' }
  // Equal titles and different ordering force matching by task ID.
  const load = rows => new Promise(resolve => setTimeout(() => resolve(rows), 60))
  window.go = { main: {
    CalendarApp: {
      GetBoardEvents: () => load([task, second]),
      GetEvents: () => load([yesterday, second, task]),
      GetTaskGraph: async day => ({ day, positions: [], dependencies: [] })
    },
    AISyncApp: {
      GetAISyncStatus: async () => ({ state: 'idle' }),
      GetConversationSync: async () => ({ state: 'idle' }),
      GetConversationActivity: async () => []
    }
  } }
  if (saving) {
    window.runtime = {
      WindowSetAlwaysOnTop() {},
      EventsOnMultiple(name, listener) {
        if (name === 'catendar:power-mode') window.power = listener
        return () => {}
      }
    }
    window.go.main.DesktopMenu = { LowPowerMode: async () => true }
  }
}

test('low power spreads travel over more frames in all six directions and restores normal motion', async () => {
  const browser = await webkit.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, reducedMotion: 'no-preference' })
    page.setDefaultTimeout(5000)
    await page.clock.setFixedTime(new Date(2028, 1, 29, 12))
    await page.addInitScript(seed, true)
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('article[data-task-id="4"]').waitFor()
    const travel = async name => {
      await page.getByRole('button', { name, exact: true }).click()
      const peak = await page.locator('.task-flight > *').first().evaluate(el => {
        const motion = el.getAnimations()[0]
        const duration = motion.effect.getTiming().duration
        const now = motion.currentTime
        const at = time => {
          motion.currentTime = time
          const box = el.getBoundingClientRect()
          return [box.x + box.width / 2, box.y + box.height / 2]
        }
        const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
        let largest = 0
        for (let t = 0; t < duration; t += 1000 / 30) {
          largest = Math.max(largest, distance(at(t), at(Math.min(t + 1000 / 30, duration))))
        }
        const fraction = largest / distance(at(0), at(duration))
        motion.currentTime = now
        return fraction
      })
      await page.locator('[data-workspace-motion]').waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-flying], .workspace-echo, .task-flight').count(), 0)
      return peak
    }
    for (const name of ['Graph', 'Month', 'Board', 'Month', 'Graph', 'Board']) {
      const peak = await travel(name)
      assert.ok(peak > 0 && peak < .13, name + ' peak step ' + peak)
    }
    await page.evaluate(() => window.power(false))
    assert.ok(await travel('Graph') > .14)
  } finally {
    await browser.close()
  }
})

for (const engine of [chromium, webkit]) {
  test(engine.name() + ' connects both daily views to Month across delayed reads and interruptions', async () => {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, reducedMotion: 'no-preference' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(5000)
      await page.clock.setFixedTime(new Date(2028, 1, 29, 12))
      await page.addInitScript(seed)
      await page.goto(server.resolvedUrls.local[0])
      const root = page.locator('.calendar-area')
      const live = root.locator('.workspace-view')
      const day = live.locator('[data-calendar-date="2028-02-29"]')
      const loaded = {
        Board: live.locator('[data-task-id="4"]'),
        Graph: live.locator('[data-orbit-task="4"]'),
        Month: day.locator('.event-chip[data-event-id="4"]')
      }
      const open = name => page.getByRole('button', { name, exact: true }).click()
      const settled = async name => {
        await loaded[name].waitFor()
        await page.locator('[data-workspace-motion]').waitFor({ state: 'detached' })
        assert.equal(await root.locator('.workspace-echo, .task-flight, [data-flying]').count(), 0)
        assert.equal(await live.count(), 1)
      }
      const travel = async name => {
        await open(name)
        const ids = await root.locator('.task-flight [data-flight-id="4"]').evaluate(el => {
          const area = el.closest('.calendar-area')
          const target = area.querySelector('.workspace-view')
          const clock = el.getAnimations()[0]
          const duration = clock.effect.getTiming().duration
          const players = area.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().duration === duration)
          const now = clock.currentTime
          for (const a of players) a.currentTime = duration - .01
          const destination = target.querySelector('[data-calendar-date="2028-02-29"] [data-event-id="4"] .event-dot, [data-orbit-task="4"] .orbit-planet, [data-task-id="4"]')
          const rect = destination.getBoundingClientRect()
          const card = destination.matches('article')
          const box = el.getBoundingClientRect()
          const gap = Math.hypot(rect.x + (card ? 17 : rect.width / 2) - box.x - box.width / 2,
            rect.y + (card ? 22 : rect.height / 2) - box.y - box.height / 2)
          for (const a of players) a.currentTime = now
          return {
            aligned: gap < 1,
            interactive: !target.closest('[inert]') && getComputedStyle(target).pointerEvents !== 'none',
            moving: area.hasAttribute('data-workspace-motion'),
            inert: !!area.querySelector('.workspace-echo[inert]') && !!el.closest('.task-flight[inert]'),
            ids: [...area.querySelectorAll('.task-flight [data-flight-id]')].map(n => n.dataset.flightId).sort()
          }
        })
        assert.deepEqual(ids, { aligned: true, interactive: true, moving: true, inert: true, ids: ['4', '8'] })
      }
      await settled('Board')
      for (const name of ['Month', 'Graph', 'Month', 'Board']) {
        await travel(name)
        await settled(name)
      }
      // Change back before the data promise resolves. The old Board must
      // remain visible over both loads, without even one empty Month frame.
      const held = await page.evaluate(async () => {
        const open = name => [...document.querySelectorAll('.view-picker button')].find(el => el.innerText === name).click()
        open('Month')
        await new Promise(resolve => setTimeout(resolve, 0))
        open('Board')
        await new Promise(resolve => setTimeout(resolve, 0))
        return !!document.querySelector('.workspace-echo [data-task-id="4"]')
      })
      assert.ok(held)
      await settled('Board')

      // A tiny pinch preceding a click must not change the destination later.
      await live.dispatchEvent('wheel', { ctrlKey: true, deltaY: 4, bubbles: true })
      await travel('Month')
      await settled('Month')
      await travel('Graph')
      const reversed = await page.evaluate(async () => {
        const marker = document.querySelector('.task-flight [data-flight-id="4"]')
        const duration = marker.getAnimations()[0].effect.getTiming().duration
        for (const a of document.querySelector('.calendar-area').getAnimations({ subtree: true })) {
          if (a.effect.getTiming().duration === duration) { a.pause(); a.currentTime = .41 * duration }
        }
        const start = marker.getBoundingClientRect()
        const button = [...document.querySelectorAll('.view-picker button')].find(el => el.innerText === 'Month')
        // Sample in the same rendering turn, before the reversed animation
        // advances, even when timers are delivered after the next paint.
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('No reversal')), 1800)
          const area = document.querySelector('.calendar-area')
          const observer = new MutationObserver(() => {
            if (!marker.isConnected || area.querySelectorAll('.workspace-echo').length > 1) {
              observer.disconnect()
              clearTimeout(timeout)
              resolve()
            }
          })
          observer.observe(area, { childList: true })
          button.click()
        })
        const current = marker.getBoundingClientRect()
        return { rate: marker.getAnimations()[0]?.playbackRate, gap: Math.hypot(current.x - start.x, current.y - start.y) }
      })
      assert.ok(reversed.rate < 0 && reversed.gap < 1, JSON.stringify(reversed))
      await settled('Month')
      await travel('Board')
      await open('Graph')
      await settled('Graph')

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await open('Month')
      await loaded.Month.waitFor()
      assert.equal(await page.locator('[data-workspace-motion], .task-flight, .workspace-echo').count(), 0)
      await day.locator('.cell-date').click()
      await page.getByRole('region', { name: 'Day events' }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}
