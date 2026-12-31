import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, layoutModule, orbitLayoutModule, orbitViewModule
let orbitForceModule, orbitProjectionModule

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent'
  })
  layoutModule = await server.ssrLoadModule('/src/utils/dagreLayout.ts')
  orbitLayoutModule = await server.ssrLoadModule('/src/components/graph/priorityOrbitLayout.ts')
  orbitViewModule = await server.ssrLoadModule('/src/components/graph/orbitView.ts')
  orbitForceModule = await server.ssrLoadModule('/src/components/graph/orbitForceLayout.ts')
  orbitProjectionModule = await server.ssrLoadModule('/src/components/graph/orbitProjection.ts')
})

after(async () => {
  await server?.close()
})

function event(id, title) {
  return {
    id,
    title,
    start: '2026-11-13T00:00:00',
    color: '#7663b5',
    allDay: true,
    description: '',
    bold: false,
    phase: 'todo',
    createdAt: '',
    updatedAt: ''
  }
}

function dependency(prerequisite, dependent) {
  return {
    prerequisite: { id: prerequisite, title: `Task ${prerequisite}`, phase: 'todo', trashed: false, onBoard: true },
    dependent: { id: dependent, title: `Task ${dependent}`, phase: 'todo', trashed: false, onBoard: true }
  }
}

test('Dagre lays a prerequisite chain left to right and keeps priority out of geometry', () => {
  const events = [event(1, 'Prerequisite'), event(2, 'Dependent'), event(3, 'Final')]
  const dependencies = [dependency(1, 2), dependency(2, 3)]
  const positions = layoutModule.layoutTaskGraph(events, dependencies)
  assert.equal(positions.size, 3)
  assert.ok(positions.get(2).x > positions.get(1).x)
  assert.ok(positions.get(3).x > positions.get(2).x)
  const repeated = layoutModule.layoutTaskGraph(events, dependencies)
  assert.deepEqual([...repeated.entries()], [...positions.entries()])
})

function overlaps(a, b) {
  const width = layoutModule.GRAPH_NODE_WIDTH
  const height = layoutModule.GRAPH_NODE_HEIGHT
  return a.x < b.x + width && a.x + width > b.x && a.y < b.y + height && a.y + height > b.y
}

test('saved positions are used and a manual layout survives new nodes', () => {
  const events = [event(1, 'One'), event(2, 'Two')]
  const dependencies = [dependency(1, 2)]
  const saved = [{ eventId: 1, x: 10, y: 20 }, { eventId: 2, x: 250, y: 20 }]
  const complete = layoutModule.graphPositionsFrom(events, dependencies, saved)
  assert.equal(complete.missing, false)
  assert.deepEqual(complete.positions.get(1), { x: 10, y: 20 })
  assert.deepEqual(complete.positions.get(2), { x: 250, y: 20 })

  const addedEvents = [...events, event(3, 'Added'), event(4, 'Restored')]
  const addedSaved = [
    saved[0],
    saved[1],
    { eventId: 99, x: 500, y: 500 }
  ]
  const partial = layoutModule.graphPositionsFrom(addedEvents, dependencies, addedSaved)
  assert.equal(partial.missing, true)
  assert.equal(partial.positions.size, 4)
  assert.deepEqual(partial.positions.get(1), { x: 10, y: 20 })
  assert.deepEqual(partial.positions.get(2), { x: 250, y: 20 })
  assert.equal(partial.positions.has(99), false, 'saved ids outside the board are ignored')
  assert.ok(partial.positions.has(3) && partial.positions.has(4))
  const existing = [partial.positions.get(1), partial.positions.get(2)]
  for (const id of [3, 4]) {
    const position = partial.positions.get(id)
    for (const manual of existing) {
      assert.equal(overlaps(position, manual), false, `new node ${id} overlaps a saved node`)
    }
  }
  assert.equal(overlaps(partial.positions.get(3), partial.positions.get(4)), false)
})

test('Priority orbit preserves depth and rank independently of prerequisite direction', () => {
  const tasks = [
    { id: 1, title: 'Higher priority', phase: 'todo', priority: 1, blocked: 1 },
    { id: 2, title: 'Prerequisite', phase: 'todo', priority: 3, blocked: 0 },
    { id: 3, title: 'Parallel work', phase: 'todo', priority: 2, blocked: 0 }
  ]
  const edge = { prerequisiteId: 2, dependentId: 1 }
  const { layoutPriorityOrbit, createOrbitProjector, DEFAULT_ORBIT_OPTIONS } = orbitLayoutModule
  const layout = layoutPriorityOrbit(tasks, [edge, edge, { prerequisiteId: 99, dependentId: 1 }])
  const positions = new Map(layout.tasks.map(item => [item.task.id, item.position]))
  const radius = id => Math.hypot(...Object.values(positions.get(id)))

  assert.deepEqual(layout.edges, [edge])
  assert.ok(radius(1) < radius(3) && radius(3) < radius(2))
  assert.ok(positions.get(1).z !== positions.get(2).z)

  const point = positions.get(2)
  const home = createOrbitProjector(layout, DEFAULT_ORBIT_OPTIONS.camera, 760, 440)(point)
  const rotated = createOrbitProjector(layout, { yaw: 0.62, pitch: 0.8 }, 760, 440)(point)
  assert.notEqual(rotated.depth, home.depth)
  assert.notEqual(rotated.scale, home.scale)
  assert.notEqual(rotated.x, home.x)
})

test('Orbit customization keeps daily colors stable and follows fixed and custom colors', () => {
  const { resolveOrbitAppearance } = orbitViewModule
  const first = resolveOrbitAppearance('2026-11-21')
  assert.deepEqual(resolveOrbitAppearance('2026-11-21'), first)
  assert.notEqual(resolveOrbitAppearance('2026-11-22').name, first.name)

  const fixed = { mode: 'fixed', name: 'plum' }
  assert.equal(resolveOrbitAppearance('2026-11-22', fixed).name, 'plum')
  assert.deepEqual(resolveOrbitAppearance('2026-11-22', fixed), resolveOrbitAppearance('2026-11-23', fixed))
  const sameColor = { mode: 'custom', background: '#18191f', accent: '#18191f' }
  const custom = resolveOrbitAppearance('2026-11-22', sameColor)
  assert.equal(custom.name, 'custom')
  assert.equal(custom.style['--orbit-bg'], sameColor.background)
  assert.notEqual(custom.style['--orbit-accent'], sameColor.accent)
})

test('Orbit group and individual hints change where cards sit while keeping the solved radius', () => {
  const tasks = [1, 2, 3].map(priority => ({ id: priority, title: 'Task ' + priority, phase: 'todo', priority, blocked: 0 }))
  const edges = [{ prerequisiteId: 2, dependentId: 3 }]
  const { layoutPriorityOrbit, createOrbitProjector, DEFAULT_ORBIT_OPTIONS } = orbitLayoutModule
  const options = orbitViewModule.resolveOrbitOptions(tasks, {
    spacing: 'roomy',
    groups: [{ taskIds: [1, 2, 3, 999], sector: 'right' }],
    placements: [{ taskId: 1, angleDeg: 180, inclinationDeg: 0 }]
  })
  const result = layoutPriorityOrbit(tasks, edges, options)
  const project = createOrbitProjector(result, DEFAULT_ORBIT_OPTIONS.camera, 1000, 500)
  const center = project({ x: 0, y: 0, z: 0 })
  const worlds = new Map(result.tasks.map(item => [item.task.id, item.position]))
  assert.ok(project(worlds.get(1)).x < center.x)
  assert.ok(project(worlds.get(2)).x > center.x && project(worlds.get(3)).x > center.x)
  assert.deepEqual(result.edges, edges)
  for (const { task, position } of result.tasks) {
    const expected = DEFAULT_ORBIT_OPTIONS.innerRadius + (task.priority - 1) * DEFAULT_ORBIT_OPTIONS.rankSpacing
    assert.ok(Math.abs(Math.hypot(position.x, position.y, position.z) - expected) < 0.001)
  }

  const balanced = layoutPriorityOrbit(tasks, edges, { ...options, viewportPaddingScale: 1 })
  const normal = createOrbitProjector(balanced, DEFAULT_ORBIT_OPTIONS.camera, 1000, 500)
  assert.ok(project(worlds.get(2)).x > normal(worlds.get(2)).x)
})

const orbitArc = Math.PI / 18

function sampleOrbit(layout, camera, size) {
  const { projectOrbit, projectOrbitArrows, placeOrbitLabels, distance } = orbitProjectionModule
  return [0, -orbitArc, orbitArc].map(offset => {
    const view = projectOrbit(layout, { ...camera, yaw: camera.yaw + offset }, size)
    let overlaps = 0
    for (const [index, a] of view.planets.entries()) {
      for (const b of view.planets.slice(index + 1)) {
        if (distance(a.point, b.point) < a.radius + b.radius) overlaps++
      }
    }
    return { overlaps, labels: placeOrbitLabels(view, projectOrbitArrows(layout.edges, view)).size }
  })
}

test('returning to a crowded lane preserves geometry but refreshes tasks, links and placements', async () => {
  const { layoutKanbanOrbit } = await server.ssrLoadModule('/src/components/graph/kanbanOrbit.ts')
  const options = { ...orbitLayoutModule.DEFAULT_ORBIT_OPTIONS, innerRadius: 85, rankSpacing: 44, startAngle: .12 }
  const tasks = Array.from({ length: 16 }, (_, i) => ({
    id: i + 1, title: 'Task ' + i, phase: 'todo', priority: i + 1, blocked: 0
  }))
  const links = [{ prerequisiteId: 1, dependentId: 2 }]
  const first = layoutKanbanOrbit(tasks, links, options)
  const edited = tasks.map(task => ({ ...task, title: 'Updated ' + task.id, color: '#cf6380' }))
  const next = layoutKanbanOrbit(edited, links, options)
  const geometry = model => model.planets.map(p => [p.angle, p.tilt, p.radius])
  assert.deepEqual(geometry(next), geometry(first))
  assert.equal(next.routes[0].source.task, edited[0])
  assert.equal(next.byId.get(1).color, '#cf6380')
  const pinned = layoutKanbanOrbit(edited, [], { ...options, placements: { 1: { angle: .8, inclination: .15 } } })
  assert.ok(Math.abs(pinned.byId.get(1).angle - .8) < 1e-8)
  assert.equal(pinned.routes.length, 0)
  const fast = layoutKanbanOrbit(edited, links, { ...options, placements: { 1: { angle: .8, inclination: .15 } } }, 24)
  assert.ok(Math.abs(fast.byId.get(1).angle - .8) < 1e-8)
  assert.equal(fast.routes[0].target.task, edited[1])
  assert.deepEqual(fast.planets.map(p => p.radius), pinned.planets.map(p => p.radius))
  layoutKanbanOrbit(tasks, links, options, 24)
  assert.deepEqual(geometry(layoutKanbanOrbit(tasks, links, options)), geometry(first))
})

test('3D force spreads crowded planets while preserving radii, placements and arrow direction', () => {
  const { layoutPriorityOrbit, DEFAULT_ORBIT_OPTIONS } = orbitLayoutModule
  const { separateOrbitPlanets } = orbitForceModule
  const topics = [
    ['部署说明', '安装验证', '平台支持', '打包发布', '同步配置', '桌面快捷键', '导入任务', 'README 校对', '快捷搜索', '录屏演示'],
    ['验证本地栈', '整理工程结构', '构建检查', '测试升级', '回顾配置项', '补充恢复流程', '整理问答', '优化启动', '回收旧资源', '论坛复盘'],
    ['记录用户反馈', '核对云端索引', '盘点旧脚本', '修复日历样式', '梳理接口字段', '确认编辑流程', '整理安装日志', '归档试用意见', '更新快捷键说明', '同步素材']
  ]
  const nodes = ['todo', 'progressing', 'done'].flatMap((phase, group) =>
    topics[group].map((title, index) => ({
      id: group * 10 + index + 1,
      title,
      phase,
      priority: index + 1,
      blocked: phase === 'todo' ? 1 : 0
    }))
  )
  const edges = Array.from({ length: 10 }, (_, index) => [
    { prerequisiteId: 21 + index, dependentId: 11 + index },
    { prerequisiteId: 11 + index, dependentId: 1 + index }
  ]).flat()
  const options = {
    ...DEFAULT_ORBIT_OPTIONS,
    placements: {
      1: { angle: 0.45, inclination: 0.1 },
      11: { angle: 0, inclination: -0.02 },
      21: { angle: -0.45, inclination: 0.12 }
    }
  }
  const baseline = layoutPriorityOrbit(nodes, edges, options)
  const result = separateOrbitPlanets(baseline, options, orbitArc)
  assert.notEqual(result, baseline)
  assert.equal(result.edges, baseline.edges)
  assert.deepEqual(separateOrbitPlanets(baseline, options, orbitArc), result)
  assert.deepEqual(baseline, layoutPriorityOrbit(nodes, edges, options))

  for (const [index, { task, position }] of result.tasks.entries()) {
    const radius = Math.hypot(position.x, position.y, position.z)
    const expected = options.innerRadius + (task.priority - 1) * options.rankSpacing
    assert.ok(Math.abs(radius - expected) < 1e-9)
    if (options.placements[task.id]) assert.deepEqual(position, baseline.tasks[index].position)
  }

  for (const size of [{ width: 358, height: 413 }, { width: 1022, height: 500 }]) {
    const before = sampleOrbit(baseline, options.camera, size)
    const after = sampleOrbit(result, options.camera, size)
    const total = (samples, key) => samples.reduce((sum, sample) => sum + sample[key], 0)
    assert.ok(total(after, 'overlaps') < total(before, 'overlaps'))
    assert.ok(after[0].labels >= before[0].labels)
    assert.ok(Math.min(...after.map(view => view.labels)) >= Math.min(...before.map(view => view.labels)))
    assert.ok(total(after, 'labels') >= total(before, 'labels'))
  }
})

test('3D force leaves clear views and fully pinned layouts in place', () => {
  const { layoutPriorityOrbit, DEFAULT_ORBIT_OPTIONS } = orbitLayoutModule
  const { separateOrbitPlanets } = orbitForceModule
  const tasks = ['本地栈评估', '打包桌面端', '校对 README'].map((title, index) =>
    ({ id: index + 1, title, phase: 'todo', priority: index + 1, blocked: 0 })
  )
  const layout = layoutPriorityOrbit(tasks, [])
  assert.equal(separateOrbitPlanets(layout, DEFAULT_ORBIT_OPTIONS, orbitArc), layout)

  const options = {
    ...DEFAULT_ORBIT_OPTIONS,
    rankSpacing: 0,
    placements: Object.fromEntries(tasks.map(task => [task.id, { angle: 0, inclination: 0 }]))
  }
  const pinned = layoutPriorityOrbit(tasks, [], options)
  assert.equal(separateOrbitPlanets(pinned, options, orbitArc), pinned)
})

test('Kanban planets keep phase axes, card colors and priority sizes even beyond twelve ranks', async () => {
  const { layoutKanbanOrbit, orbitRegions, projectPlanet, homeCamera, dependencyChain } =
    await server.ssrLoadModule('/src/components/graph/kanbanOrbit.ts')
  const nodes = Array.from({ length: 26 }, (_, i) => ({
    id: i + 1, title: 'Task ' + (i + 1), phase: i < 24 ? 'todo' : i === 24 ? 'progressing' : 'done',
    priority: i < 24 ? i + 1 : 1, color: '#3f83b8', blocked: 0
  }))
  const dependencies = [[3, 25], [25, 1], [1, 26], [3, 2], [99, 1], [3, 25]].map(([prerequisiteId, dependentId]) => ({ prerequisiteId, dependentId }))
  const options = { ...orbitLayoutModule.DEFAULT_ORBIT_OPTIONS, innerRadius: 85, rankSpacing: 44,
    placements: { 25: { angle: 0, inclination: 0 } } }
  const model = layoutKanbanOrbit(nodes, dependencies, options)
  assert.equal(model.routes.length, 4)
  assert.deepEqual([...dependencyChain(25, model.routes).tasks].sort((a, b) => a - b), [1, 3, 25, 26])
  assert.deepEqual([1,2,3,4].map(id => model.byId.get(id).size), [30,24,18,12])
  assert.equal(model.byId.get(25).angle, 0)
  for (const [width,height] of [[752,384],[330,822]]) {
    const regions = orbitRegions(width,height,model.radii,1)
    for (const p of model.planets) {
      assert.equal(p.color, '#3f83b8')
      const r = regions[p.lane]
      for (const angle of [0,.8,1.7,3.2,4.7]) {
        const pos = projectPlanet(r,homeCamera,p.radius,angle,p.tilt)
        assert.ok(pos.x > r.left && pos.x < r.left+r.w && pos.y > r.top && pos.y < r.top+r.h)
      }
    }
  }
})
