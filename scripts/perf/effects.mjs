// Capsule rings, in its own Play. Place a grid relative to the camera so every
// fire is on screen. The renderer should share a small pool of point lights.
export async function measureEffects(app, sample) {
  const fires = await app.gameEval(`(() => {
    const { camera, effects } = window.__game
    const runs = window.__perfFires = Array.from({ length: 48 }, (_, i) => {
      const point = camera.position.clone().set(((i % 8) - 3.5) * .23, (Math.floor(i / 8) - 2.5) * .28, .98)
      point.unproject(camera)
      return effects.spawn('campfire', { position: point, size: .55, amount: 2, seed: i + 1, loop: true })
    })
    return runs.length
  })()`)
  await app.waitForGame('window.__perfFires.every(f => f.playing && f.particles > 0)', 'all campfires to emit')
  // Count actual draws during warm-up, then release the hooks before sampling.
  await app.gameEval(`(() => {
    window.__perfDrawn = new Set()
    window.__perfRestore = []
    for (const fire of window.__perfFires) {
      fire.anchor.traverse(mesh => {
        if (!mesh.isMesh && !mesh.isPoints) return
        const after = mesh.onAfterRender
        window.__perfRestore.push(() => { mesh.onAfterRender = after })
        mesh.onAfterRender = function (...args) {
          after.apply(this, args)
          window.__perfDrawn.add(fire)
        }
      })
    }
  })()`)
  await app.waitForGame('window.__perfDrawn.size === window.__perfFires.length', 'all campfires to draw')
  await app.gameEval('window.__perfRestore.splice(0).forEach(restore => restore())')
  const timing = await sample(app)
  const result = await app.gameEval(`(() => {
    const game = window.__game
    let lights = 0
    game.view.scene.traverseVisible(node => {
      if (node.isPointLight && node.name === 'Effect light' && node.intensity > 0) lights++
    })
    return { lights, active: window.__perfFires.filter(f => f.playing && f.particles > 0).length,
      particles: window.__perfFires.reduce((n, f) => n + f.particles, 0) }
  })()`)
  if (result.active !== fires || ![2, 4, 8].includes(result.lights)) {
    throw new Error('Incomplete particle or light workload: ' + JSON.stringify(result))
  }
  return { ...timing, fires, ...result }
}
