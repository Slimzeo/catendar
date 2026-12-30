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

function seed(moving) {
  localStorage.setItem('catendar-graph-auto-orbit', String(moving))
  localStorage.setItem('catendar-graph-self-spin', String(moving))
  const rows = [
    ['Scope', 'done'], ['Build', 'progressing'], ['Review', 'todo'],
    ['Publish', 'todo'], ['Study', 'progressing'], ['Practice', 'done'], ['Archive', 'todo']
  ].map(([title, phase], i) => ({
    id: i + 1, phase, title, description: title + ' notes', result: '', color: '#7663b5',
    start: '2026-11-13T00:00:00', end: '2026-11-13T00:00:00', allDay: true
  }))
  const ref = id => ({ ...rows[id - 1], onBoard: true, trashed: false })
  const dependencies = [[1, 2], [2, 3], [3, 4], [5, 6]].map(([a, b]) => ({ prerequisite: ref(a), dependent: ref(b) }))
  window.go = { main: {
    CalendarApp: { GetBoardEvents: async () => rows, GetTaskGraph: async day => ({ day, dependencies, positions: [] }), GetTrash: async () => [] },
    AISyncApp: { GetConversationSync: async () => ({ state: 'idle' }), GetAISyncStatus: async () => ({ state: 'idle' }) }
  } }
}

async function openGraph(viewport, reducedMotion, moving = false) {
  const page = await browser.newPage({ viewport, reducedMotion })
  page.setDefaultTimeout(5000)
  await page.addInitScript(seed, moving)
  await page.goto(server.resolvedUrls.local[0])
  await page.getByRole('button', { name: 'Graph', exact: true }).click()
  await page.locator('[data-route="3:4"]').waitFor()
  await page.locator('.workspace-view').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  return page
}

const planet = (page, id) => page.locator('[data-orbit-task="' + id + '"] .orbit-planet')

// Use the drawn bounds (including ancestor transforms), not camera state or inline CSS.
async function snapshot(page) {
  return page.locator('.priority-orbit').evaluate(root => {
    function rect(el) {
      const { left, right, top, bottom, width } = el.getBoundingClientRect()
      return { left, right, top, bottom, width }
    }
    function opacity(el) {
      let value = 1
      for (; el && el !== root; el = el.parentElement) {
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none') return 0
        value *= Number(style.opacity)
      }
      return value
    }
    const nodes = Object.fromEntries([...root.querySelectorAll('[data-orbit-task]')].map(button => {
      const body = button.querySelector('.orbit-planet')
      return [button.dataset.orbitTask, { body: rect(body), label: rect(button.querySelector('.orbit-label')), opacity: opacity(body) }]
    }))
    const routes = Object.fromEntries([...root.querySelectorAll('[data-route]')].map(link =>
      [link.dataset.route, opacity(link.querySelector('.orbit-edge'))]))
    const stage = rect(root.querySelector('.orbit-stage'))
    const viewport = rect(root.closest('.priority-scroll'))
    const inspector = root.querySelector('.orbit-detail')
    return { nodes, routes, inspector: inspector && rect(inspector),
      field: { left: Math.max(stage.left, viewport.left), right: Math.min(stage.right, viewport.right),
        top: Math.max(stage.top, viewport.top), bottom: Math.min(stage.bottom, viewport.bottom) } }
  })
}

// Record at presentation frames from the input event, before Playwright's click returns.
async function sampleClick(page, id, action) {
  await page.evaluate(id => {
    const body = document.querySelector('[data-orbit-task="' + id + '"] .orbit-planet')
    window.focusSamples = new Promise(resolve => {
      document.addEventListener('pointerdown', () => {
        const sizes = []
        const start = performance.now()
        function sample() {
          sizes.push(body.getBoundingClientRect().width)
          if (performance.now() - start < 1000) requestAnimationFrame(sample)
          else resolve(sizes)
        }
        sample()
      }, { capture: true, once: true })
    })
  }, id)
  await action()
  return page.evaluate(() => window.focusSamples)
}

function assertInterpolated(sizes, name) {
  const first = sizes[0], last = sizes.at(-1)
  const progress = sizes.map(size => (size - first) / (last - first))
  assert.ok(progress.some(t => t > .08 && t < .92), name + ' should have visible intermediate zoom levels')
}

function assertFramed(base, focused, chain) {
  const view = { ...focused.field }
  const detail = focused.inspector
  assert.ok(detail && detail.width > 0)
  if (detail.width < (view.right - view.left) * .55) view.right = Math.min(view.right, detail.left)
  else view.bottom = Math.min(view.bottom, detail.top)
  for (const id of chain) {
    const { body, label, opacity } = focused.nodes[id]
    assert.ok(body.width > base.nodes[id].body.width * 1.1, 'planet ' + id + ' is magnified')
    assert.ok(opacity > .7, 'planet ' + id + ' is readable')
    for (const box of [body, label]) {
      assert.ok(box.left >= view.left - 1 && box.right <= view.right + 1 &&
        box.top >= view.top - 1 && box.bottom <= view.bottom + 1,
        'planet and caption ' + id + ' should fit the visible map: ' + JSON.stringify({ box, view }))
    }
  }
}

test('planet selection flies to its transitive dependency chain and blank-space click flies back', async () => {
  const page = await openGraph({ width: 1000, height: 700 }, 'no-preference')
  try {
    const original = await snapshot(page)
    const enter = await sampleClick(page, 2, () => planet(page, 2).click())
    const focused = await snapshot(page)
    assertInterpolated(enter, 'focus')
    assertFramed(original, focused, [1, 2, 3, 4])
    assert.ok(focused.nodes[5].opacity < .35 && focused.nodes[7].opacity < .35)
    for (const edge of ['1:2', '2:3', '3:4']) assert.ok(focused.routes[edge] > focused.routes['5:6'] * 2)
    const leave = await sampleClick(page, 2, () => page.mouse.click(focused.field.left + 8, focused.field.top + 12))
    assertInterpolated(leave, 'return')
    const restored = await snapshot(page)
    assert.equal(restored.inspector, null)
    for (const [id, initial] of Object.entries(original.nodes)) {
      for (const key of ['left', 'top', 'width']) {
        assert.ok(Math.abs(restored.nodes[id].body[key] - initial.body[key]) < 1, 'restore planet ' + id + ' ' + key)
      }
      assert.equal(restored.nodes[id].opacity, initial.opacity)
    }
  } finally {
    await page.close()
  }
})

test('narrow reduced-motion focus fits the whole path and handles an isolated planet', async () => {
  const page = await openGraph({ width: 390, height: 650 }, 'reduce')
  try {
    const original = await snapshot(page)
    await planet(page, 3).click()
    await page.locator('.orbit-detail h2', { hasText: 'Review' }).waitFor()
    // Sample the first presented layout, after WebKit commits the new transforms.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assertFramed(original, await snapshot(page), [1, 2, 3, 4])
    await page.keyboard.press('Escape')
    await page.locator('.orbit-detail').waitFor({ state: 'hidden' })
    await planet(page, 7).click()
    await page.locator('.orbit-detail h2', { hasText: 'Archive' }).waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const focused = await snapshot(page)
    assertFramed(original, focused, [7])
    assert.ok(focused.nodes[2].opacity < .35)
    await page.keyboard.press('Escape')
    await page.locator('.orbit-detail').waitFor({ state: 'hidden' })
  } finally {
    await page.close()
  }
})

test('a stalled frame loop still settles retargeted focus and Escape restores the overview', async () => {
  const page = await openGraph({ width: 1000, height: 700 }, 'no-preference')
  try {
    const original = await snapshot(page)
    await page.evaluate(() => {
      const originalRAF = window.requestAnimationFrame
      window.resumeOrbitTestFrames = () => { window.requestAnimationFrame = originalRAF }
      window.requestAnimationFrame = () => 0
      const build = document.querySelector('[data-orbit-task="2"]')
      build.focus()
      build.click()
    })
    // A second choice can arrive before the frame for the first choice.
    const review = page.locator('.orbit-detail-links button').filter({ hasText: 'Review' })
    await review.evaluate(button => button.click())
    const polling = { polling: 30, timeout: 1800 }
    await page.waitForFunction(before => {
      const body = document.querySelector('[data-orbit-task="3"] .orbit-planet')
      return document.querySelector('.orbit-detail h2')?.textContent === 'Review' &&
        body.getBoundingClientRect().width > before * 1.5
    }, original.nodes[3].body.width, polling)
    assertFramed(original, await snapshot(page), [1, 2, 3, 4])

    await page.keyboard.press('Escape')
    await page.waitForFunction(before => {
      const rect = document.querySelector('[data-orbit-task="3"] .orbit-planet').getBoundingClientRect()
      return Math.abs(rect.width - before.width) < 1 && Math.abs(rect.left - before.left) < 1
    }, original.nodes[3].body, polling)
  } finally {
    try { await page.evaluate(() => window.resumeOrbitTestFrames?.()) } finally { await page.close() }
  }
})

test('revolution moves each frame while slowly rotating surfaces reuse their pixels', async () => {
  const page = await openGraph({ width: 1000, height: 700 }, 'no-preference', true)
  try {
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await page.evaluate(() => {
      const surface = document.querySelector('[data-orbit-task] canvas')
      window.startSurface = surface.toDataURL()
      window.surfaceUploads = 0
      const upload = CanvasRenderingContext2D.prototype.putImageData
      CanvasRenderingContext2D.prototype.putImageData = function (...args) {
        window.surfaceUploads++
        return upload.apply(this, args)
      }
      window.orbitPositions = new Set()
      function sample() {
        window.orbitPositions.add(surface.closest('button').style.transform)
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    await page.clock.runFor(960)
    const sample = await page.evaluate(() => {
      const surfaces = document.querySelectorAll('[data-orbit-task] canvas')
      return { positions: window.orbitPositions.size, uploads: window.surfaceUploads, count: surfaces.length,
        spun: surfaces[0].toDataURL() !== window.startSurface }
    })
    assert.ok(sample.positions > 45, 'the orbital position should keep moving between texture updates')
    assert.ok(sample.spun, 'the surface texture should still turn')
    assert.ok(sample.uploads < sample.count * sample.positions / 2, 'slow spin repainted the whole fleet every frame')
  } finally {
    await page.close()
  }
})
