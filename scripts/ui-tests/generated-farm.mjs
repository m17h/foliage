import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodePng } from '../lib/png.mjs'
import { expect, newProject, settledShot } from './scenarios.mjs'

// A little blue porch rug. Its two tiles are cut from one imported PNG.
function porchRug() {
  const width = 64, height = 32
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const edge = Math.min(x, width - x - 1, y, height - y - 1)
    const half = x < 32 ? 1 : -1
    const diamond = Math.abs(x % 32 - 15.5) + Math.abs(y - 15.5)
    const c = edge === 0 ? 0x473749 : edge === 2 || diamond === 9 ? 0xffde87 :
      diamond < 6 ? (half === 1 ? 0xffac55 : 0xffeee0) : (x + y) % 4 ? 0x24607b : 0x286d82
    data.set([c >> 16, c >> 8, c, 255], (y * width + x) * 4)
  }
  return encodePng({ width, height, data })
}

export async function checkGeneratedFarm(t) {
  const { app } = t
  const folder = await newProject(t, '2d', 'Generated farm')
  const scene = 'window.__foliage.scene.getState().doc'
  if (!await app.eval(scene + '.entities.some(e => e.components.behaviors?.TopDownCharacter)')) {
    await app.call('scene.batch', { create: [{
      preset: 'empty', id: 'farmer', name: 'Farmer',
      components: {
        tags: ['player'], sprite: { image: 'builtin:kit/rich/top/farmer', lit: false },
        collider: { shape: 'sphere', size: [0.55, 0.55, 1], offset: [0, 0.26, 0] },
        body: { kind: 'kinematic' }, behaviors: { TopDownCharacter: { attack: 'none' } },
      },
    }] })
  }
  const farm = await app.eval(`window.__foliageTilemap.actions.createTilemap({
    start: 'farm', seed: 7, look: 'rich'
  }).then(r => ({
    id: r.id, file: r.file, start: r.start, moved: r.moved,
    door: r.doc.places.find(p => p.kind === 'door' && p.tags?.includes('farmhouse')),
    names: r.dress?.placed.map(p => p.name),
  }))`, 90_000)
  expect(farm.door && farm.names.some(n => /farmhouse/i.test(n)) && farm.names.some(n => /well/i.test(n)), 'The farm is missing its farmhouse or well.')
  expect(farm.moved.player.length > 0, 'The farm did not place the farmer.')
  const [x, y] = farm.start
  await app.waitFor('(() => { const { done, total } = window.__foliageViewport.loading(); return total > 0 && done === total })()', 'the painted terrain and crops in the editor', 60_000)
  const camera = await app.eval('window.__foliageViewport.saveCamera().pose.target.toArray()')
  expect(Math.hypot(camera[0] - x, camera[1] - y) < 2, 'The editor did not frame the farmer. Target ' + camera + ', start ' + farm.start)
  await settledShot(app, 'generated-farm')

  const source = join(t.dir, 'porch.png')
  const rug = porchRug()
  writeFileSync(source, rug)
  const imported = await app.eval("window.bridge.invoke('project:importFiles', [" + JSON.stringify(source) + "], 'assets')")
  expect(imported.ok && readFileSync(join(folder, 'assets/porch.png')).equals(rug), 'The imported rug did not match the source.')
  const painted = await app.call('tool:tilemap_edit', { map: farm.id, ops: [{
    op: 'grid', layer: 'details', at: [farm.door.x - 1, farm.door.y], rows: ['ab'],
    legend: { a: 'assets/porch.png/0', b: 'assets/porch.png/1' },
  }] })
  expect(!painted.isError, painted.text)
  const play = '[role=group][aria-label="Play controls"] button'
  await app.click({ text: 'Play', selector: play })
  const map = "window.__game.world.getEntity(" + JSON.stringify(farm.id) + ").tilemap"
  await app.waitForGame(map + '?.view.sheetsLoaded === 1', 'the two-tile rug in Play', 60_000)
  await app.waitForGame("window.__game.world.findByBehavior('TopDownCharacter')[0]?.sprite.ready", 'the farmer to draw')
  // The active camera is a child of its scene object. Its local position is zero.
  const at = await app.gameEval('(() => { const c = window.__game.camera; return c.getWorldPosition(c.position.clone()).toArray() })()')
  expect(Math.hypot(at[0] - x, at[1] - y) < 2, 'Play opened away from the farmyard. Camera ' + at + ', start ' + farm.start)
  await settledShot(app, 'farm-porch')
  await app.eval('document.activeElement?.blur()')
  await app.key('F11')
  await app.waitFor('Object.values(window.__foliage.editor.getState().panels).every(v => !v)', 'the wide farm view')
  await settledShot(app, 'farm-porch-wide')
  await app.click({ text: 'Stop', selector: play })
}
