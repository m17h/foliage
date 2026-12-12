import { join } from 'node:path'
import { expect, settledShot, untilFile, waitForEditor } from './scenarios.mjs'

export const replayScenario = {
  name: 'Gameplay replay captures a contact, shares one moment and flags a changed score on identical input',
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Ring Runner demo' })
    await waitForEditor(t, 60_000)
    const path = await app.eval('window.__foliage.project.getState().project.path')
    const save = 'foliage.playSave.v1:' + path.replaceAll('\\', '/').toLowerCase()
    const keys = JSON.stringify([save, save + '#claude'])
    await app.eval(keys + '.forEach((k,i) => localStorage.setItem(k, "keep"+i))')
    const open = async () => {
      await app.click({ text: 'Play', selector: 'button[aria-haspopup=menu]' })
      await app.click({ text: 'Gameplay replay', selector: '[role=menuitem]' })
      await app.waitFor("document.querySelector('#gameplay-replay')", 'the replay window')
    }
    await open()
    await app.click('[data-testid=replay-record]')
    await app.waitFor("document.querySelector('[data-testid=check-recorder][data-ready=true]') === document.activeElement", 'a private recording', 30_000)
    const edge = type => app.eval("document.activeElement.dispatchEvent(new KeyboardEvent('" + type + "',{code:'KeyD',key:'d',bubbles:true,cancelable:true}))")
    await edge('keydown')
    await app.waitForGame("window.__game.world.getEntity('player').position.x > 5.5", 'crossing a ring')
    await edge('keyup')
    await app.click({ text: 'Finish recording', selector: '[data-testid=check-recorder] button' })
    await app.waitFor("document.querySelector('[data-testid=replay-timeline] img')?.naturalWidth && document.querySelector('[data-replay-event=contact]')", 'a recorded picture and a physics contact')
    const event = '[data-replay-event=event] span[title*="collected"]'
    await app.waitFor(`document.querySelector('${event}')`, 'the collected event')
    await app.eval(`document.querySelector('${event}').scrollIntoView({ block: 'center' })`)
    await app.click(event)
    await settledShot(app, 'moment')
    await app.click('[aria-label="Previous moment"]')
    await app.click('[data-testid=replay-to-here]')
    await app.waitFor("document.querySelector('[data-testid=replay-result]')?.textContent.includes('Through ')", 'replaying only the prefix of the recording', 35_000)
    await app.waitFor("document.querySelectorAll('[data-testid=replay-timeline] img').length === 2", 'the selected moment and new replay')
    await app.eval(`document.querySelector('${event}').scrollIntoView({ block: 'center' })`)
    await app.click(event)
    await app.click('[data-testid=replay-save]')
    await app.waitFor("document.querySelector('[data-testid=replay-save]')?.textContent.includes('Check saved')", 'the input saved as an editable Play check')
    const saved = JSON.parse(await untilFile(join(path, 'tests', 'gameplay-replay.playcheck.json'), text => !!text, 'the check on disk'))
    expect(Number.isInteger(saved.seed) && saved.steps.some(s => s.kind === 'score' && s.value === 1) && saved.steps.some(s => s.keys?.includes('KeyD')) && !JSON.stringify(saved).includes('base64'), 'Missing reproducible input or unexpected pictures on disk.')
    await app.click('[data-testid=replay-ask]')
    const draft = await app.waitFor(`(() => {
      const d = document.querySelector('[data-agent-panel] textarea')?.value
      return d?.includes('replayFrame') && d.includes('collected') && d.includes('gameplay-replay.playcheck.json') && d
    })()`, 'an unsent question with a reference to the selected picture')
    expect(draft.includes('matches recording') && draft.includes('behaviors/') && draft.includes('"code":') && draft.includes('editor revision'), 'Expected a source excerpt and scene context from the captured build.')
    const id = /replayFrame: "([^"]+)"/.exec(draft)?.[1]
    expect(id, 'The AI draft lacks a shared picture.')
    const reply = await app.call('tool:play_game', { replayFrame: id })
    expect(!reply.isError && reply.text.includes('collected'), 'The AI could not inspect the selected moment. ' + reply.text)
    const change = points => app.call('scene.updateEntity', { id: 'ring-3', patch: { components: { behaviors: { Collectible: { points } } } } })
    await change(2)
    const rerun = () => app.call('tool:play_game', { check: 'tests/gameplay-replay.playcheck.json' })
    const changed = await rerun()
    expect(changed.isError && /score/i.test(changed.text), 'Saved check missed the scoring change. ' + changed.text)
    await open()
    await app.click('[data-testid=replay-run]')
    await app.waitFor("document.querySelector('[data-testid=replay-result]')?.textContent.includes('Score changed from 1 to 2')", 'a detected scoring difference', 35_000)
    await app.waitFor("document.querySelectorAll('[data-testid=replay-timeline] img').length === 2", 'original and replay side by side')
    await settledShot(app, 'difference')
    await change(1)
    await app.click('[data-testid=replay-run]')
    await app.waitFor("document.querySelector('[role=dialog]')?.textContent.includes('Replaying keys')", 'a second replay')
    await app.waitFor("document.querySelector('[data-testid=replay-result]') && !document.querySelector('[data-testid=replay-result]').textContent.includes('Score changed')", 'the scoring repair', 35_000)
    const repaired = await rerun()
    expect(!repaired.isError && repaired.text.includes('PASSED'), 'Saved replay check failed after the scoring repair. ' + repaired.text)
    await app.click('[aria-label="Forget recording"]')
    await app.waitFor("!document.querySelector('[data-testid=replay-timeline]')", 'clip discarded')
    expect((await app.call('tool:play_game', { replayFrame: id })).isError, 'A discarded picture remained available to the AI.')
    expect(await app.eval(keys + '.every((k,i) => localStorage.getItem(k) === "keep"+i)'), 'Replay changed a player or AI save.')
  },
}
