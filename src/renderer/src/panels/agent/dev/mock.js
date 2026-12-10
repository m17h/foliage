/*
 * Dev-only mock state for the agent panel. NOT imported by the app.
 * Injects fake providers / conversations into the agent store so the panel can
 * be screenshotted without talking to a real agent (no quota is spent).
 *
 *   node scripts/shot.mjs --name agent --sample --eval "$(cat src/renderer/src/panels/agent/dev/mock.js)"
 *
 * Options (set before the script, e.g. --eval "window.__mock={scenario:'missing'};$(cat …)"):
 *   scenario   full (default) | done | errors | stream | empty | missing | signin | unknown | loading
 *   width      panel width in px (e.g. 320, 560)
 *   scroll     'top' | number (px from top) | 'up' (a little above the bottom)
 *   expand     true to expand every tool / thinking row
 *   select     number of scene entities to select (default 1)
 *   mode       permission mode to show ('ask' | 'accept-edits' | 'auto')
 *   draft      text to put in the composer
 *   menu       'mode' | 'model' | 'threads' to open that menu
 */
void (async () => {
  const opts = Object.assign({ scenario: 'full', select: 1 }, window.__mock || {})
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const foliage = window.__foliage
  const a = foliage.agent

  // Let the real status check finish so it cannot overwrite the mock.
  for (let i = 0; i < 60 && (a.getState().statusLoading || a.getState().providers === null); i++) await sleep(100)

  const claude = {
    id: 'claude',
    label: 'Claude Code',
    supported: true,
    installed: true,
    executablePath: 'C:/Users/me/.local/bin/claude.exe',
    version: '2.1.322',
    authenticated: true,
    problem: null,
    models: [
      { id: 'default', label: 'Default', description: null },
      { id: 'opus', label: 'Opus', description: 'Most capable, for complex work' },
      { id: 'sonnet', label: 'Sonnet', description: 'Balanced speed and capability' },
      { id: 'haiku', label: 'Haiku', description: 'Fastest, for quick tasks' },
    ],
  }
  const codex = {
    id: 'codex', label: 'Codex', supported: false, installed: false, executablePath: null,
    version: null, authenticated: null, problem: 'Codex support is coming later.', models: [],
  }
  const providers = {
    missing: [{ ...claude, installed: false, executablePath: null, version: null, authenticated: null,
      problem: 'Claude Code was not found on this computer. Looked in PATH and ~/.local/bin.', models: [] }, codex],
    signin: [{ ...claude, authenticated: false, problem: null }, codex],
    unknown: [{ ...claude, authenticated: null }, codex],
  }[opts.scenario] || [claude, codex]

  let n = 0
  const id = (p) => `${p}-${++n}`
  const user = (text) => ({ kind: 'user', id: id('u'), text })
  const text = (t) => ({ kind: 'text', id: id('t'), text: t })
  const thinking = (t) => ({ kind: 'thinking', id: id('th'), text: t })
  const notice = (tone, t) => ({ kind: 'notice', id: id('n'), tone, text: t })
  const tool = (name, toolKind, title, input, status = 'ok', output = '', permission = null) => ({
    kind: 'tool', id: id('tool'), name, toolKind, title, input, status, output, permission,
  })
  const perm = (state) => ({ requestId: id('req'), state })
  const eng = (action) => `mcp__engine__${action}`

  const flickerTs = `import { onUpdate, type Entity } from '@engine/runtime'

/** Makes a point light flicker like a small fire. */
export function flicker(light: Entity, base = 1.4) {
  let t = Math.random() * 100
  onUpdate((dt) => {
    t += dt * 9
    const noise = Math.sin(t) * 0.5 + Math.sin(t * 2.3) * 0.3 + Math.sin(t * 5.1) * 0.2
    light.light!.intensity = base + noise * 0.35
  })
}
`

  const forestItems = [
    user('Build a small forest clearing with a campfire in the middle. Keep it low-poly and cozy.'),
    thinking(
      'The user wants a forest clearing with a campfire. First I should look at what is already in the scene so I build around the existing ground plane rather than duplicating it. Then: campfire at the origin, a ring of pine trees at radius 6–9, a few rocks, and warm evening lighting.',
    ),
    tool(eng('describe_scene'), 'engine', 'Describe scene', {}, 'ok',
      'Scene "main" — 4 entities\n• Main Camera (camera) at 0, 4, 10\n• Sun (directional light)\n• Ground (plane 20×20)\n• Cube (box) at 0, 0.5, 0'),
    text(`I'll build around the existing ground. Plan:

1. Replace the placeholder **Cube** with a campfire at the origin
2. Ring the clearing with low-poly pines at a radius of 6–9 m
3. Scatter a few rocks for silhouette
4. Warm the lighting for an evening mood`),
    tool(eng('delete_entities'), 'engine', 'Delete entity "Cube"', { ids: ['e_cube'] }, 'ok', 'Deleted 1 entity.'),
    tool(eng('create_entity'), 'engine', 'Create entity "Campfire"',
      { name: 'Campfire', preset: 'cylinder', position: [0, 0.15, 0], scale: [0.7, 0.3, 0.7], color: '#6b3b22' }, 'ok', 'Created "Campfire" (e_7f2a).'),
    tool(eng('create_entity'), 'engine', 'Create entity "Fire Light"',
      { name: 'Fire Light', preset: 'point-light', parent: 'e_7f2a', position: [0, 0.6, 0], intensity: 1.4, color: '#ff9a3c' }, 'ok', 'Created "Fire Light" (e_7f2b).'),
    tool(eng('create_entity'), 'engine', 'Create 8 entities "Pine 1" … "Pine 8"',
      { preset: 'cone', count: 8, layout: 'ring', radius: [6, 9], scale: [1.2, 3.4, 1.2], color: '#2f5d3a' }, 'ok', 'Created 8 entities.'),
    tool(eng('set_environment'), 'engine', 'Set environment',
      { sky: 'sunset', ambientIntensity: 0.35, fog: { color: '#d9a37a', density: 0.02 } }, 'ok', 'Environment updated.'),
    tool(eng('capture_viewport'), 'engine', 'Capture viewport', {}, 'ok', ''),
    text(`The clearing is in place. Here's what's in the scene now:

| Entity | Shape | Notes |
| --- | --- | --- |
| Campfire | cylinder | at the origin, \`#6b3b22\` |
| Fire Light | point light | intensity \`1.4\`, warm orange |
| Pine 1–8 | cone | ring at 6–9 m, varied heights |

The fire light is static for now. If you want it to flicker, I can add a small script — something like:

\`\`\`ts
light.intensity = base + Math.sin(t * 9) * 0.35
\`\`\`

> Tip: select the **Fire Light** and ask me to tune its color or range.`),
    user('Yes — add a flicker script to the fire light, then run the tests.'),
    tool('Glob', 'search', 'Search scripts/**/*.ts', { pattern: 'scripts/**/*.ts' }, 'ok', 'scripts/lantern.ts\nscripts/rotate.ts'),
    tool('Read', 'read', 'Read scripts/lantern.ts', { file_path: 'scripts/lantern.ts' }, 'ok',
      "import { onUpdate, type Entity } from '@engine/runtime'\n\nexport function sway(entity: Entity) {\n  onUpdate((dt) => {\n    entity.rotation.z = Math.sin(performance.now() / 600) * 0.05\n  })\n}\n"),
    tool('Write', 'edit', 'Write scripts/flicker.ts', { file_path: 'scripts/flicker.ts', content: flickerTs }, 'ok',
      'File created successfully at: scripts/flicker.ts', perm('allow')),
    tool('Edit', 'edit', 'Edit scenes/main.scene.json', {
      file_path: 'scenes/main.scene.json',
      old_string: '      "name": "Fire Light",\n      "components": {\n        "light": { "type": "point", "intensity": 1.4 }\n      }',
      new_string: '      "name": "Fire Light",\n      "components": {\n        "light": { "type": "point", "intensity": 1.4 },\n        "script": { "src": "scripts/flicker.ts", "export": "flicker" }\n      }',
    }, 'ok', 'The file scenes/main.scene.json has been updated.', perm('allow-always')),
    tool('Bash', 'command', 'Run npm test', { command: 'npm test -- --run', description: 'Run the unit tests' }, 'error',
      ' FAIL  scripts/flicker.test.ts > flicker > stays within range\nTypeError: Cannot read properties of undefined (reading \'intensity\')\n    at scripts/flicker.ts:10:18\n\n Test Files  1 failed | 6 passed (7)\n      Tests  1 failed | 41 passed (42)', perm('allow')),
    text('One test failed: the test entity has no `light` component, so `light.light!` is undefined. I\'ll guard against that and re-run just that test file.'),
    tool('Edit', 'edit', 'Edit scripts/flicker.ts', {
      file_path: 'scripts/flicker.ts',
      old_string: '  let t = Math.random() * 100\n  onUpdate((dt) => {',
      new_string: '  const source = light.light\n  if (!source) return\n  let t = Math.random() * 100\n  onUpdate((dt) => {',
    }, 'running', '', perm('pending')),
    tool('Bash', 'command', 'Run npx vitest run scripts/flicker.test.ts', {
      command: 'npx vitest run scripts/flicker.test.ts', description: 'Re-run the flicker test',
    }, 'running', '', perm('pending')),
  ]

  const doneItems = forestItems.slice(0, -2).concat([
    tool('Edit', 'edit', 'Edit scripts/flicker.ts', {
      file_path: 'scripts/flicker.ts',
      old_string: '  let t = Math.random() * 100\n  onUpdate((dt) => {',
      new_string: '  const source = light.light\n  if (!source) return\n  let t = Math.random() * 100\n  onUpdate((dt) => {',
    }, 'ok', 'Updated.', perm('allow')),
    tool('Bash', 'command', 'Run npx vitest run scripts/flicker.test.ts', { command: 'npx vitest run scripts/flicker.test.ts' },
      'ok', ' ✓ scripts/flicker.test.ts (3 tests) 12ms\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)', perm('allow')),
    tool('TodoWrite', 'other', 'Update todos', { todos: [
      { content: 'Add flicker script', status: 'completed' },
      { content: 'Attach it to Fire Light', status: 'completed' },
      { content: 'Make the tests pass', status: 'completed' },
      { content: 'Tune flicker speed with the user', status: 'in_progress' },
    ] }),
    text('Done — all tests pass. The **Fire Light** now runs `flicker()` from `scripts/flicker.ts`; press Play to see it. Want it a little calmer? I can lower the amplitude from `0.35` to `0.2`.'),
  ])

  const errorItems = [
    user('Make the sun set more slowly and add god rays'),
    text('I\'ll look at how the day cycle is driven first.'),
    tool('Grep', 'search', 'Search "sunAngle"', { pattern: 'sunAngle', path: 'scripts' }, 'ok', 'scripts/day-cycle.ts:4: let sunAngle = 0'),
    tool('Read', 'read', 'Read scripts/day-cycle.ts', { file_path: 'scripts/day-cycle.ts' }, 'error', 'EACCES: permission denied, open \'scripts/day-cycle.ts\''),
    tool('WebSearch', 'web', 'Search the web for "three.js god rays postprocessing"', { query: 'three.js god rays postprocessing' }, 'error', '', perm('deny')),
    tool('Bash', 'command', 'Run npm run build', { command: 'npm run build' }, 'error', ''),
    notice('info', 'Stopped.'),
    user('Try again but skip the web search.'),
    notice('error', 'Claude Code exited unexpectedly (code 1). If this keeps happening, run `claude` in a terminal to check that you are signed in.'),
  ]

  const thread = (tid, title, items, extra = {}) => ({
    id: tid, provider: 'claude', title, items, running: false, turnId: null, sessionId: 's-' + tid,
    renamed: false, settings: a.getState().defaults, loaded: true, preview: '', open: true, updatedAt: Date.now(), startedAt: extra.running ? Date.now() - 72000 : null,
    unread: false, outcome: null, review: null, question: null, queue: [], queueHeld: false, finishing: false, undoNotes: [], sessionTotals: null, checkpoint: null,
    activeModel: 'claude-sonnet-4-5-20250929', lastUsage: null, totalCostUsd: 0, totalTokens: 0, ...extra,
  })

  const s = opts.scenario
  let threads
  let active
  if (s === 'empty' || s === 'missing' || s === 'signin' || s === 'unknown' || s === 'loading') {
    threads = [thread('mock-empty', 'New conversation', [], { activeModel: null, sessionId: null })]
    active = 'mock-empty'
  } else {
    const forest = thread('mock-forest', 'Build a forest clearing',
      s === 'done' ? doneItems : forestItems,
      s === 'done'
        ? { lastUsage: { inputTokens: 24180, outputTokens: 3122, costUsd: 0.0874, durationMs: 41000 } }
        : { running: true, turnId: 'turn-2' })
    const errors = thread('mock-errors', 'Slower sunset with god rays', errorItems, {
      lastUsage: { inputTokens: 8210, outputTokens: 640, costUsd: null, durationMs: 12500 },
    })
    const other = thread('mock-other', 'Explain how the scene is organized', [user('Explain how this scene is organized'), text('The scene has four entities...')], { running: s !== 'done' })
    threads = [other, errors, forest]
    active = s === 'errors' ? 'mock-errors' : 'mock-forest'
    if (s === 'thinking') {
      threads = [thread('mock-think', 'Thinking test', [forestItems[0], forestItems[1]], { running: true }), errors]
      active = 'mock-think'
    }
    if (s === 'working') {
      threads = [thread('mock-work', 'Working test', forestItems.slice(0, 3), { running: true })]
      active = 'mock-work'
    }
    if (s === 'many') {
      // Several at once: one working (with messages waiting), one that needs an answer, one finished, some from earlier.
      const queued = (text) => ({ id: id(), text, context: null, limit: null })
      const ago = (min) => Date.now() - min * 60000
      threads = [
        thread('mock-old-1', 'Explain how the scene is organized', [user('Explain how this scene is organized'), text('The scene has four objects: the hero, a camera...')], { open: false, updatedAt: ago(60 * 26) }),
        thread('mock-old-2', 'Rain and puddles in the village', [user('Rain'), text('It rains now, and puddles reflect the lanterns.')], { open: false, updatedAt: ago(60 * 5) }),
        thread('mock-forest', 'Cave bats', forestItems, { running: true, updatedAt: ago(0.2) }),
        thread('mock-done', 'Title screen', doneItems, { unread: true, updatedAt: ago(2) }),
        thread('mock-work', 'Hero run animation', forestItems.slice(0, 4).concat(opts.steered ? [{ kind: 'user', id: id(), text: 'Make the scarf longer', steer: 'read' }] : []), { running: true, queue: opts.queue === false ? [] : [queued('Then give the hero a double jump with a little puff of dust'), queued('Add a sound for landing')] }),
      ]
      if (opts.held) Object.assign(threads[4], { running: false, startedAt: null, queueHeld: true })
      active = 'mock-work'
      if (opts.together) {
        // Two that share work; `together`: the state of their card.
        const members = [{ id: 'mock-work', title: 'Hero run animation' }, { id: 'mock-done', title: 'Title screen' }]
        const result = opts.question ? 'Should the totem be grey or gold?' : 'Both work together; the run key now also works on the title screen'
        const card = { kind: 'together', id: 'g1', members, things: ['behaviors/Hero.ts', 'controls.json'], turns: [], state: opts.together, manual: false, check: ['checking', 'checked'].includes(opts.together) ? { threadId: 'mock-check', result } : null }
        for (const t of threads) if (members.some((m) => m.id === t.id)) t.items = [...t.items, card]
        if (card.check) threads.push(thread('mock-check', 'Check: Hero run animation + Title screen', [{ kind: 'user', id: id(), text: 'Check', review: { members: members.map((m) => m.title) } }, text(result)], { review: 'g1', running: opts.together === 'checking', question: opts.question ? result : null }))
        if (opts.together !== 'working') Object.assign(threads[4], { running: false, startedAt: null, queue: [] })
      }
    }
    if (s === 'stream') {
      threads = [thread('mock-stream', 'Streaming test', [user('Write a long design note for the forest level'), text('')], { running: true })]
      active = 'mock-stream'
    }
  }

  // Opening the project resets conversations; wait for it so the mock sticks.
  for (let i = 0; i < 60 && !(foliage.project.getState().project && foliage.scene.getState().doc); i++) await sleep(100)
  await sleep(300)

  const apply = () => {
    a.setState({ providers, statusLoading: false, threads, activeThreadId: active })
    if (s === 'loading') a.setState({ providers: null, statusLoading: true })
  }
  apply()
  if (opts.mode) a.getState().setPermissionMode(opts.mode)
  await sleep(400)
  if (a.getState().activeThreadId !== active) apply()

  // Scene selection for the context chips.
  const scene = foliage.scene.getState()
  if (scene.doc && opts.select) {
    const ids = scene.doc.entities.slice(0, opts.select).map((e) => e.id)
    scene.select(ids)
  }

  const panel = document.querySelector('[data-agent-panel]')
  if (opts.width && panel) {
    // Overlay the panel at an exact width, independent of the shell's dock sizes.
    const rect = panel.getBoundingClientRect()
    Object.assign(panel.style, {
      position: 'fixed', top: `${rect.top}px`, height: `${rect.height}px`, right: '0px',
      width: `${opts.width}px`, zIndex: '40', borderLeft: '1px solid var(--color-line)',
    })
  }

  if (opts.draft) {
    const ta = panel?.querySelector('textarea')
    if (ta) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(ta, opts.draft)
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  await sleep(150)
  if (opts.expand) {
    panel?.querySelectorAll('[role=log] button[aria-expanded=false]').forEach((b) => b.click())
    await sleep(100)
  }
  const log = panel?.querySelector('[role=log]')
  if (log && opts.scroll !== undefined) {
    if (opts.scroll === 'top') log.scrollTop = 0
    else if (opts.scroll === 'up') log.scrollTop = log.scrollHeight - log.clientHeight - 500
    else log.scrollTop = opts.scroll
    log.dispatchEvent(new WheelEvent('wheel', { deltaY: -10 }))
  }

  if (opts.menu) {
    const label = { mode: 'Permission mode', model: 'Model', threads: 'All conversations' }[opts.menu]
    const trigger = [...panel.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith(label))
    trigger?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    if (opts.menu !== 'mode') trigger?.click()
  }

  if (s === 'stream') {
    // Append a long markdown answer in small chunks and measure frame times.
    const source = Array.from({ length: 14 }, (_, i) => `## Section ${i + 1}

The forest level opens in a **clearing** lit by a campfire. Players arrive from the north path; the tree line funnels them toward the fire, where the first \`interactable\` waits.

- Keep sight lines short so the fire reads as a landmark
- Use fog density \`0.02\` to hide the boundary
- Pines vary between 2.8 and 4.1 m

\`\`\`ts
export const clearing = { radius: 8, pines: ${8 + i}, fog: 0.02 }
\`\`\`
`).join('\n')
    let pos = 0
    const frames = []
    let last = performance.now()
    let raf = 0
    const tick = (now) => {
      frames.push(now - last)
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const timer = setInterval(() => {
      const st = a.getState()
      const t = st.threads[0]
      const items = t.items.slice()
      const lastItem = items[items.length - 1]
      const chunk = source.slice(pos, pos + 24)
      pos += 24
      items[items.length - 1] = { ...lastItem, text: lastItem.text + chunk }
      a.setState({ threads: [{ ...t, items }] })
      if (pos >= source.length) {
        clearInterval(timer)
      }
    }, 16)
    await sleep(opts.streamMs || 2600)
    cancelAnimationFrame(raf)
    clearInterval(timer)
    const sorted = frames.slice(2).sort((x, y) => x - y)
    const p = (q) => sorted[Math.floor(sorted.length * q)]?.toFixed(1)
    const long = sorted.filter((f) => f > 20).length
    const div = document.createElement('div')
    div.style.cssText = 'position:fixed;left:8px;top:48px;z-index:9999;background:#000c;color:#fff;font:12px monospace;padding:6px 8px;border-radius:6px'
    div.textContent = `frames ${sorted.length}  p50 ${p(0.5)}ms  p95 ${p(0.95)}ms  max ${sorted[sorted.length - 1]?.toFixed(1)}ms  >20ms: ${long}  chars ${pos}`
    document.body.appendChild(div)
  }
})()
