import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'

export const perfHelpScenario = {
  name: 'Frame time compares a real 3D view, restores it, drafts help and saves one undoable change',
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '3d')
    const file = join(folder, 'scenes', 'main.scene.json')
    const scene = 'window.__foliage.scene.getState()'
    const play = 'window.__foliage.play.getState()'
    const playButtons = '[role=group][aria-label="Play controls"] button'
    // A small lit courtyard to check fine edges, contact shadows and highlights.
    await app.eval(`${scene}.commit('Set up comparison', d => {
      const prop = (id, shape, color, position, scale) => ({
        id, name: id, parent: null, enabled: true, transform: { position, rotation: [0, 0, 0], scale },
        components: { mesh: { shape, color } },
      })
      return { ...d, environment: { ...d.environment, quality: 'medium' }, entities: [
        ...d.entities,
        prop('garden', 'box', '#70a58b', [0, -0.25, 0], [8, 0.5, 6]),
        prop('plinth', 'box', '#f9dec2', [0, 0.25, 0], [2.5, 0.5, 2.5]),
        prop('pearl', 'sphere', '#ed7350', [0, 1.5, 0], [2, 2, 2]),
        ...[-2.6, 2.6].flatMap((x, i) => [
          prop('post' + i, 'box', '#425c7c', [x, 1.25, -1.7], [0.7, 2.5, 0.7]),
          prop('finial' + i, 'sphere', '#f7bf46', [x, 3, -1.7], [1, 1, 1]),
        ]),
      ] }
    })`)
    const saved = await untilFile(file, s => s && JSON.parse(s).environment.quality === 'medium', 'initial quality')
    await app.fill('[data-agent-panel] textarea', 'Keep the scenery.')
    await app.click({ text: 'Play', selector: playButtons })
    await app.waitFor(play + ".stats?.breakdown?.quality === 'medium' && " + play + ".stats.fps > 0", 'live profiling data', 60_000)
    const open = async () => {
      await app.click('[data-testid=frame-time]')
      await app.waitFor("document.querySelector('[data-testid=frame-advice]')?.innerText.includes('Ask AI')", 'a suggestion based on this game')
    }
    const compare = async () => {
      await app.click('[data-testid=compare-quality]')
      await app.waitFor(`(() => {
        const photos = [...document.querySelectorAll('[data-testid=quality-dialog] img')]
        return photos.length === 2 && photos.every(img => img.naturalWidth > 0 && img.src.startsWith('data:image/jpeg')) &&
          document.querySelector('[data-testid=quality-keep]')?.disabled === false
      })()`, 'two measured pictures and a choice', 12_000)
      expect(await app.gameEval("window.__game.view.look.quality === 'medium' && window.__game.view.look.explicitQuality === null"), 'Comparing left an override in the game.')
      expect(readFileSync(file, 'utf8') === saved, 'The comparison changed the scene file.')
    }
    const cancel = async () => {
      await app.click('[data-testid=quality-cancel]')
      await app.waitFor("!document.querySelector('[data-testid=quality-dialog]')", 'comparison to close')
    }
    await open()
    await settledShot(app, 'advice')
    await compare()
    await settledShot(app, 'comparison')
    await cancel()
    expect(readFileSync(file, 'utf8') === saved, 'Cancelling changed the scene.')
    await open()
    await app.click('[data-testid=frame-ask-ai]')
    await app.waitFor(`(() => {
      const draft = document.querySelector('[data-agent-panel] textarea')?.value ?? ''
      return draft.startsWith('Keep the scenery.') && draft.includes('fps, CPU') && draft.includes('draw calls')
    })()`, 'an unsent draft preserving the original text')
    await open()
    await compare()
    await app.eval(scene + ".commit('New lighting', d => ({ ...d, environment: { ...d.environment, ambientIntensity: 1.234 } }))")
    await app.waitFor("document.querySelector('[data-testid=quality-keep]')?.disabled", 'a later edit to block an old choice')
    await cancel()
    await app.eval(scene + '.undo()')
    await untilFile(file, s => s === saved, 'hand edit undone')
    await open()
    await compare()
    await app.click('[data-testid=quality-keep]')
    await untilFile(file, s => s && JSON.parse(s).environment.quality === 'low', 'new quality saved')
    await app.waitFor("!document.querySelector('[data-testid=quality-dialog]')", 'dialog to close')
    await app.click({ text: 'Stop', selector: playButtons })
    await app.waitFor(play + ".status === 'stopped'", 'Stop')
    await app.click({ text: 'Play', selector: playButtons })
    await app.waitFor(play + ".stats?.breakdown?.quality === 'low'", 'low quality on restart', 60_000)
    await app.click({ text: 'Stop', selector: playButtons })
    await app.waitFor(play + ".status === 'stopped'", 'Stop')
    await app.eval(scene + '.undo()')
    await untilFile(file, s => s === saved, 'one undo restoring the original file')
  },
}
