/**
 * What `npm run bench:smooth` does inside a running game, the same in the editor and in an exported page
 * (`window.__game`): keys, mouse and view like a player's, then everything the project has once
 * (`everything`), then lights that come and go (`lights`). Sent as text: nothing here may use this module's scope.
 */

/* global window, document, performance, requestAnimationFrame, PointerEvent, MouseEvent, WebGL2RenderingContext */

/** Every shader made from now on is one no driver has seen: a factor just over 1 that nobody can see, another in every run. */
export function uniqueShaders(salt) {
  const context = WebGL2RenderingContext.prototype
  const real = context.shaderSource
  const factor = (1 + salt).toFixed(7)
  context.shaderSource = function (shader, code) {
    const result = code.includes('pc_fragColor') ? `pc_fragColor.rgb *= ${factor};` : code.includes('gl_Position') ? `gl_Position *= ${factor};` : ''
    const end = code.lastIndexOf('}')
    return real.call(this, shader, result && end > 0 ? code.slice(0, end) + result + code.slice(end) : code)
  }
}

export function installPlayer(everyCall) {
  const game = window.__game
  // For stalls nothing else explains: which WebGL call waited (every call is timed, so frame times are not true).
  if (everyCall) {
    const gl = game.view.renderer.getContext()
    for (const name in gl) {
      const real = gl[name]
      if (typeof real !== 'function') continue
      gl[name] = (...args) => {
        const t = performance.now()
        const result = real.apply(gl, args)
        const ms = performance.now() - t
        if (ms > 8) window.__foliageStalls.note('driver', ms, `${name}: ${window.__foliageStalls.subject()}`)
        return result
      }
    }
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const send = (events) => game.input.applySynthetic(events)
  let at = null
  const canvas = () => game.view.canvas
  const mouseEvent = (kind, button, x, y) => {
    const box = canvas().getBoundingClientRect()
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: box.left + x * box.width, clientY: box.top + y * box.height,
      movementX: at ? Math.round((x - at[0]) * box.width) : 0, movementY: at ? Math.round((y - at[1]) * box.height) : 0,
      button: kind === 'move' ? 0 : button, buttons: kind === 'down' ? [1, 4, 2][button] : 0, detail: kind === 'click' ? 1 : 0, pointerId: 4242, pointerType: 'mouse', isPrimary: true }
    const target = document.elementFromPoint(init.clientX, init.clientY) ?? canvas()
    if (kind === 'click') return target.dispatchEvent(new PointerEvent('click', init))
    target.dispatchEvent(new PointerEvent('pointer' + kind, { ...init, button: kind === 'move' ? -1 : button }))
    target.dispatchEvent(new MouseEvent('mouse' + kind, init))
  }
  // The same "random" choices every run.
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const p = (window.__player = {
    log: [], error: null, done: false, steady: [],
    wait, random,
    phase(name) { p.log.push({ name, at: Math.round(performance.timeOrigin + performance.now() - game.firstFrameAt) }) },
    async hold(keys, ms, during) {
      const codes = [keys].flat()
      send(codes.map((code) => ({ kind: 'key', code, down: true })))
      if (during) await during()
      await wait(ms)
      send(codes.map((code) => ({ kind: 'key', code, down: false })))
    },
    tap: (key) => p.hold(key, 90),
    async look(dx, dy, ms = 200) {
      const n = Math.max(1, Math.round(ms / 16))
      for (let i = 0; i < n; i++) { send([{ kind: 'look', dx: dx / n, dy: dy / n }]); await wait(16) }
    },
    async mouse(x, y, ms = 0) {
      const from = at ?? [0.5, 0.5]
      const n = Math.max(1, Math.round(ms / 16))
      for (let i = 1; i <= n; i++) {
        const next = [from[0] + ((x - from[0]) * i) / n, from[1] + ((y - from[1]) * i) / n]
        mouseEvent('move', 0, ...next)
        at = next
        if (n > 1) await wait(16)
      }
    },
    async click(ms = 80, button = 0) {
      const [x, y] = at ?? [0.5, 0.5]
      mouseEvent('down', button, x, y)
      await wait(ms)
      mouseEvent('up', button, x, y)
      if (button === 0) mouseEvent('click', 0, x, y)
    },
    /** Clicks a button that says this; whether there was one. */
    press(text) {
      const button = [...document.querySelectorAll('button, [role=button], [data-ui-node]')].filter((e) => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && e.textContent.trim().toLowerCase().includes(text.toLowerCase())).sort((a, b) => a.textContent.length - b.textContent.length)[0]
      button?.click()
      return !!button
    },
    async until(test, ms) {
      const end = performance.now() + ms
      while (performance.now() < end) { try { if (test()) return true } catch { /* not there yet */ } await wait(50) }
      return false
    },
    /** Keys at random for a while: `ways` held one or two at a time, `acts` tapped or held between. */
    async roam(ways, acts, seconds, each) {
      const end = performance.now() + seconds * 1000
      while (performance.now() < end) {
        const keys = [ways[Math.floor(random() * ways.length)]]
        if (random() < 0.4) keys.push(ways[Math.floor(random() * ways.length)])
        const act = random() < 0.7 && acts.length ? acts[Math.floor(random() * acts.length)] : null
        await each?.()
        await p.hold([...new Set(keys)], 250 + random() * 700, act ? async () => { await wait(100); await p.hold(act, random() < 0.3 ? 900 : 120) } : undefined)
      }
    },
    /** Frame time where nothing new happens (GPU passes timed). */
    async steadily(name, ms = 4000) {
      const profile = window.__foliageProfile
      const was = profile.gpu
      profile.gpu = true
      await wait(1200)
      const list = []
      let last = game.lastProfile
      const end = performance.now() + ms
      while (performance.now() < end) {
        await wait(60)
        if (game.lastProfile !== last) list.push((last = game.lastProfile))
      }
      profile.gpu = was
      const frames = list.reduce((n, s) => n + s.frames, 0)
      const mean = (get) => Math.round((100 * list.reduce((n, s) => n + (get(s) ?? 0) * s.frames, 0)) / Math.max(1, frames)) / 100
      const middle = (get) => { const v = list.map(get).filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null }
      p.steady.push({ name, frames, fps: Math.round(10000 / mean((s) => s.intervalMs)) / 10, cpuMs: middle((s) => s.cpuMs), gpuMs: middle((s) => s.gpuMs), drawCalls: Math.round(mean((s) => s.drawCalls)) })
    },
    /** Each reusable object, effect and scene of the project once, in view, one after another. */
    async everything({ objects, effects, scenes }) {
      const camera = () => game.camera?.object3D ?? game.view.look?.camera ?? game.active ?? null
      const front = () => {
        const c = window.__game.active ?? camera()
        c.updateMatrixWorld()
        const e = c.matrixWorld.elements
        if (game.sceneMode === '2d') return [e[12], e[13], 0]
        const d = 7
        return [e[12] - e[8] * d, e[13] - e[9] * d, e[14] - e[10] * d]
      }
      for (const effect of effects) {
        p.phase('effect ' + effect)
        try { game.effects.spawn(effect, front()) } catch (error) { p.log.push({ name: 'failed: ' + error.message }) }
        await wait(260)
      }
      for (const object of objects) {
        p.phase('object ' + object)
        try {
          const made = game.spawn(object, { position: front() })
          await wait(420)
          if (!made.destroyed) made.destroy()
        } catch (error) { p.log.push({ name: 'failed: ' + error.message }) }
        await wait(120)
      }
      for (const scene of scenes) {
        p.phase('scene ' + scene)
        await game.loadScene(scene).catch((error) => p.log.push({ name: 'failed: ' + error.message }))
        await wait(1500)
      }
    },
    /** Lights that come one by one, go out, come back and cast shadows: what lamps, shots and explosions do. */
    async lights() {
      const c = game.active
      const e = c.matrixWorld.elements
      const flat = game.sceneMode === '2d'
      const spot = (i) => (flat ? [e[12] - 2 + i, e[13], 0.6] : [e[12] - e[8] * 7 + i - 2, e[13] - e[9] * 7 + 1, e[14] - e[10] * 7])
      const make = (i, more = {}) => game.spawn({ name: 'Test lamp', components: { light: { kind: 'point', color: '#ffd9a0', intensity: flat ? 0.6 : 6, range: 8, castShadow: false, ...more } } }, { position: spot(i) })
      const lamps = []
      for (let i = 0; i < 4; i++) { p.phase('lamp ' + (i + 1) + ' comes'); lamps.push(make(i)); await wait(500) }
      p.phase('lamps blink')
      for (let i = 0; i < 6; i++) { lamps[i % 4].enabled = !lamps[i % 4].enabled; await wait(250) }
      p.phase('lamps go')
      for (const lamp of lamps) { lamp.destroy(); await wait(250) }
      p.phase('a spot light comes')
      const one = make(1, { kind: 'spot', angle: 40 })
      await wait(500)
      one.destroy()
      if (!flat) {
        p.phase('a lamp with shadows comes')
        const two = make(2, { castShadow: true })
        await wait(900)
        p.phase('and goes')
        two.destroy()
      }
      await wait(900)
    },
  })
  return true
}

/** The page's findings so far. */
export function findings() {
  const p = window.__player, s = window.__foliageStalls, g = window.__game
  return { done: p.done, error: p.error, log: p.log, steady: p.steady, stalls: s.list, count: s.count, frames: g.totalFrames, load: g.lastLoad, seconds: Math.round((performance.timeOrigin + performance.now() - g.firstFrameAt) / 1000), programs: g.view.renderer.info.programs.length }
}
