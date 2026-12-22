// A square two kilometres across, with one cell per metre. An empty v1 pack
// avoids probing over a thousand missing tile files in the disposable project.
const file = 'terrains/perf-hills.terrain.json'
const resolution = 2048
const files = [
  { path: file, text: JSON.stringify({
    format: 'foliage.terrain', version: 1, size: resolution, resolution, horizon: false,
    layers: [{ id: 'grass', name: 'Grass' }, { id: 'rock', name: 'Rock', material: 'rock' }],
  }) },
  { path: 'terrains/perf-hills.terrain/tiles.pack', base64: 'VFJOUAEAAAAA' },
]

// Runs in the game page. Make repeatable ridges and rocky peaks in memory
// before spawning the terrain, so its textures and height tree are built once.
async function prepare(path) {
  const game = window.__game
  const previous = game.world.getEntity('main-camera')
  if (game.camera !== previous?.camera || !game.camera.isPerspectiveCamera) throw new Error('Expected the Capsule rings camera')
  const { data } = await game.terrains.load(path)
  const { n, count, heights, paint } = data
  for (let z = 0; z < n; z++) {
    const ridge = 25 * Math.sin(z / 63)
    for (let x = 0; x < n; x++) {
      const i = z * n + x
      const h = ridge * Math.cos(x / 86) + 9 * Math.sin((x + z) / 26) + 3 * Math.cos((x - z) / 9)
      heights[i] = h
      const rock = Math.max(0, Math.min(255, Math.round((h - 9) * 18)))
      paint[i] = 255 - rock
      paint[count + i] = rock
    }
  }
  const origin = data.size
  const entity = game.spawn({ name: 'Hills', transform: { position: [origin, 0, 0] },
    components: { terrain: { file: path, collider: false, castShadow: false } } })
  const camera = game.camera.clone(false)
  camera.far = 1600
  camera.rotation.set(-0.42, 0, 0)
  camera.position.set(origin - 480, 64, 600)
  game.setCamera(camera)

  // Count only the main camera's nonempty ground draws. A shadow pass or
  // a camera moving over an unloaded landscape must not qualify.
  const run = window.__perfHills = { entity, previous, renderedFrames: 0, peakChunks: 0 }
  const ground = entity.terrain.view.ground
  const after = ground.onAfterRender
  ground.onAfterRender = function (renderer, scene, cam, geometry, ...rest) {
    after.call(this, renderer, scene, cam, geometry, ...rest)
    if (cam !== camera || !geometry.instanceCount || run.frame === game.totalFrames) return
    run.frame = game.totalFrames
    run.renderedFrames++
    run.x = Math.round(cam.position.x - origin)
    run.peakChunks = Math.max(run.peakChunks, geometry.instanceCount)
  }
  run.fly = () => {
    const began = performance.now()
    function move(now) {
      const t = (now - began) / 1000
      camera.position.x = origin - 480 * Math.cos(t * Math.PI / 4)
      camera.position.y = 64 + 100 * Math.sin(t * Math.PI / 4) ** 2
      run.raf = requestAnimationFrame(move)
    }
    run.raf = requestAnimationFrame(move)
  }
}

// Count the levels submitted in the instanced ground geometry at each end
// of the flight. Keep the per-chunk scan out of the frame loop.
function snapshot() {
  const { entity, x, renderedFrames, peakChunks } = window.__perfHills
  const geometry = entity.terrain.view.ground.geometry
  const chunk = geometry.getAttribute('chunk')
  const lod = {}
  for (let i = 0; i < geometry.instanceCount; i++) {
    const level = chunk.getW(i)
    lod[level] = (lod[level] ?? 0) + 1
  }
  return { x, renderedFrames, peakChunks, lod }
}

export async function measureTerrain(app, sample) {
  const made = await app.eval(`window.bridge.invoke('project:makeFiles', ${JSON.stringify(files)})`)
  if (!made.ok) throw new Error(made.error)
  await app.gameEval(`(${prepare})(${JSON.stringify(file)})`)
  try {
    await app.waitForGame('window.__perfHills.renderedFrames >= 2', 'the first terrain draws')
    const start = await app.gameEval(`(${snapshot})()`)
    await app.gameEval('window.__perfHills.fly()')
    const timing = await sample(app)
    const end = await app.gameEval(`(${snapshot})()`)
    const renderedFrames = end.renderedFrames - start.renderedFrames
    const levels = Object.keys(end.lod).length
    if (renderedFrames < 2 || end.x - start.x < 400 || levels < 2 ||
        JSON.stringify(start.lod) === JSON.stringify(end.lod)) {
      throw new Error('Expected a moving camera and changing terrain detail: ' + JSON.stringify({ start, end }))
    }
    return { ...timing, resolution, renderedFrames, peakChunks: end.peakChunks, levels,
      startX: start.x, endX: end.x, startLod: start.lod, endLod: end.lod }
  } finally {
    await app.gameEval(`(() => {
      const run = window.__perfHills
      cancelAnimationFrame(run.raf)
      window.__game.setCamera(run.previous)
      run.entity.destroy()
      delete window.__perfHills
    })()`)
  }
}
