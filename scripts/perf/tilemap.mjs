// Only the benchmark's disposable copy gets these files. An empty pack lets
// the real map loader skip probing hundreds of individual missing chunks.
const file = 'tilemaps/perf-scroll.tilemap.json'
const size = [2048, 256]
const cellsPerSecond = 64
const files = [
  { path: file, text: JSON.stringify({
    format: 'foliage.tilemap', version: 1, size, seed: 42,
    layers: [{ id: 'ground', name: 'Ground', collide: false }],
    terrains: ['grass', 'sand', 'path'].map(id => ({ id })),
  }) },
  { path: 'tilemaps/perf-scroll.tilemap/chunks.pack', text: 'foliage.tilemap-pack 1\n' },
]

// Runs in the game page. Paint half a million cells before sampling, then
// cross two new chunk columns per second regardless of the refresh rate.
function scroll(speed) {
  const game = window.__game
  const run = window.__perfMap
  const map = run.entity.tilemap
  const { width, height } = map
  map.fillCells(0, 0, width, height, 'grass')
  for (let x = 0; x < width; x += 32) map.fillCells(x, 0, 12, height, 'sand')
  for (let y = 0; y < height; y += 16) map.fillCells(0, y, width, 3, 'path')

  const camera = game.camera.clone(false)
  const start = map.cellToWorld(96, height / 2 + 1)
  camera.position.set(start.x, start.y, 50)
  camera.top = 24
  camera.bottom = -24
  game.setCamera(camera)

  // A camera change alone could report excellent timings with a blank
  // screen. Count at most one actual tile draw per animation frame, even
  // when the compositor draws both the color and lighting passes.
  let drawn = false
  function rendered(renderer, scene, cam) {
    if (drawn) return
    drawn = true
    run.renderedFrames++
    run.lastX = cam.position.x
    run.lastY = cam.position.y
  }
  map.view.object.addEventListener('childadded', ({ child }) => {
    if (child.userData.tileChunk) child.onAfterRender = rendered
  })
  const began = performance.now()
  function move(now) {
    drawn = false
    camera.position.x = start.x + (now - began) * speed / 1000
    run.raf = requestAnimationFrame(move)
  }
  run.raf = requestAnimationFrame(move)
}

/** Run on the final Lantern platformer Play, after the ordinary demo timings. */
export async function measureTilemap(app, sample) {
  const made = await app.eval(`window.bridge.invoke('project:makeFiles', ${JSON.stringify(files)})`)
  if (!made.ok) throw new Error(made.error)
  await app.gameEval(`(() => {
    const game = window.__game
    const previous = game.world.getEntity('main-camera')
    if (game.camera !== previous?.camera || !game.camera.isOrthographicCamera) throw new Error('Expected the Lantern platformer camera')
    const entity = game.spawn({ name: 'Scrolling map', transform: { position: [1000, 500, 0] },
      components: { tilemap: { file: ${JSON.stringify(file)}, collider: false } } })
    window.__perfMap = { entity, previous, renderedFrames: 0 }
  })()`)
  try {
    await app.waitForGame('window.__perfMap.entity.tilemap.ready && !window.__perfMap.entity.tilemap.view.loadingPictures', 'tile pictures')
    await app.gameEval(`(${scroll})(${cellsPerSecond})`)
    await app.waitForGame('window.__perfMap.renderedFrames > 0', 'the first rendered tile chunk')
    const snapshot = () => app.gameEval(`(() => {
      const { entity, renderedFrames, lastX, lastY } = window.__perfMap
      const map = entity.tilemap
      return { cell: map.cellAt(lastX, lastY), terrain: map.terrainAt(lastX, lastY, 'ground'),
        renderedFrames, ...map.view.stats() }
    })()`)
    const start = await snapshot()
    const timing = await sample(app)
    const end = await snapshot()
    const renderedFrames = end.renderedFrames - start.renderedFrames
    if (start.terrain !== 'path' || end.terrain !== 'path' || end.cell.x - start.cell.x < 2 * cellsPerSecond ||
        renderedFrames < 2 || end.chunks <= start.chunks || end.quads <= start.quads) {
      throw new Error('Scrolling map did not draw new terrain: ' + JSON.stringify({ start, end }))
    }
    return { ...timing, size, cellsPerSecond, startCell: start.cell, endCell: end.cell, renderedFrames,
      chunks: end.chunks, meshes: end.meshes, quads: end.quads }
  } finally {
    await app.gameEval(`(() => {
      const run = window.__perfMap
      cancelAnimationFrame(run.raf)
      window.__game.setCamera(run.previous)
      run.entity.destroy()
      delete window.__perfMap
    })()`)
  }
}
