// Lantern platformer, already in gameplay. Exercise independent sprite animators
// and lit drawing with a shared sheet, without adding physics or controllers.
export async function measureCharacters(app, sample) {
  const characters = await app.gameEval(`(() => {
    const { world, camera } = window.__game
    if (!camera.isOrthographicCamera) throw new Error('Expected the Lantern platformer 2D camera')
    const n = 16
    // Fit the current viewport, leaving room for the HUD. Hero frames are
    // 24 px at 16 px per unit, anchored at the bottom center.
    const side = .9 * Math.min(.86 * (camera.right - camera.left), .68 * (camera.top - camera.bottom)) / camera.zoom / n
    const scale = side / (24 / 16)
    const actors = world.spawn({ name: 'Animated crowd', children: Array.from({ length: n * n }, (_, i) => {
      const x = ((i % n + .5) / n * 2 - 1) * .86
      const y = ((Math.floor(i / n) + .5) / n * 2 - 1) * .68
      const center = camera.position.clone().set(x, y, 0).unproject(camera)
      return {
        name: 'Runner',
        transform: { position: [center.x, center.y - side / 2, 1], scale: [scale, scale, 1] },
        components: { sprite: { image: 'assets/sprites/hero.sprite.json', animation: 'run', autoplay: true, lit: true, order: 100 } },
      }
    }) }).children
    if (actors.length !== n * n) throw new Error('Incomplete animated crowd')
    window.__perfCharacters = actors
    return actors.length
  })()`)
  const ready = await app.waitForGame(`window.__perfCharacters.find(a => a.sprite.error)?.sprite.error ||
    window.__perfCharacters.every(a => a.sprite.ready)`, 'the hero sprite sheet')
  if (ready !== true) throw new Error('Failed to load hero sprites: ' + ready)

  // Observe two different frames actually drawn per actor during warm-up.
  // Remove each hook as soon as it succeeds, before measuring the workload.
  await app.gameEval(`(() => {
    const actors = window.__perfCharacters
    window.__perfAnimated = 0
    actors.forEach(({ sprite }, i) => {
      sprite.time = sprite.durationOf('run') * i / actors.length
      const mesh = sprite.object
      const after = mesh.onAfterRender
      let first
      mesh.onAfterRender = function (...args) {
        after.apply(this, args)
        first ??= sprite.frame
        if (first !== sprite.frame) {
          mesh.onAfterRender = after
          window.__perfAnimated++
        }
      }
    })
  })()`)
  const animated = await app.waitForGame(`window.__perfAnimated === ${characters} && window.__perfAnimated`,
    'all ' + characters + ' runners to draw different frames')
  const metrics = await sample(app)
  const visible = await app.gameEval(`(() => {
    const camera = window.__game.camera
    const point = camera.position.clone()
    return window.__perfCharacters.filter(({ active, sprite }) => {
      const mesh = sprite.object
      if (!active || !sprite.playing || sprite.animation !== 'run' || !mesh.visible) return false
      const corners = mesh.geometry.getAttribute('position')
      for (let i = 0; i < corners.count; i++) {
        point.fromBufferAttribute(corners, i).applyMatrix4(mesh.matrixWorld).project(camera)
        if (!(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1)) return false
      }
      return true
    }).length
  })()`)
  if (visible !== characters) throw new Error('Only ' + visible + ' of ' + characters + ' runners visible and playing')
  return { characters, animated, visible, ...metrics }
}
