/**
 * Tags in the chat (docs/design/2026-12-21-tags.md): pointing at real things and what Claude and
 * Codex get. Replies are scripted; `dev:received` tells the exact text and pictures.
 */
import { join } from 'node:path'
import { App } from './driver.mjs'
import { expect, newProject, settledShot, startFromTitle, untilFile, waitForEditor } from './scenarios.mjs'

const S = 'window.__foliage'
const FIELD = '[data-agent-panel] textarea'
const active = `${S}.agent.getState().threads.find((x) => x.id === ${S}.agent.getState().activeThreadId)`
/** The message being written, tags as `[name]`. */
const written = `document.querySelector('${FIELD}').value.replace(/[\\u2007\\u202f\\u2060]/g, '').replace(/\\u00a0/g, ' ')`
const draftTags = `${S}.agentUi.getState().tags[${S}.agent.getState().activeThreadId] ?? []`
const pointing = `document.documentElement.dataset.aiPointing !== undefined`
const idle = `${S}.agent.getState().threads.every((x) => !x.running && !x.finishing)`

/** Where an object is on the page in the editor's view. */
const onView = (app, id) => app.eval(`(() => { const b = window.__foliageViewport.screenBox(${JSON.stringify(id)}); const r = document.querySelector('[data-world-view]').getBoundingClientRect(); return b && [r.x + b.x + b.width / 2, r.y + b.y + b.height / 2] })()`)
const clickAt = (app, [x, y], extra = {}) => app.call('dev:click', { x, y, ms: 80, ...extra })
const written_ = (app, text, what) => app.waitFor(`${written} === ${JSON.stringify(text)}`, `${what} (${JSON.stringify(text)})`)

/** The <tagged> block of a message as Claude or Codex reads it, by tag name. */
function taggedIn(text) {
  const block = /<tagged>\n([\s\S]*?)\n<\/tagged>/.exec(text)?.[1] ?? ''
  return Object.fromEntries(block.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).map((t) => [t.tag, t]))
}

/** Drops something on the message box as the panels' rows do (their own drag data). */
const dropOn = (app, type, data) => app.eval(`(() => {
  const dt = new DataTransfer()
  dt.setData(${JSON.stringify(type)}, ${JSON.stringify(data)})
  const to = document.querySelector('.agent-composer')
  for (const name of ['dragenter', 'dragover', 'drop']) to.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer: dt }))
})()`)

export const tagScenarios = [
  {
    name: 'Tags (3D): point at things while writing, drag one in, a spot, "@", undo, sent to Claude with pictures, kept after a restart, a deleted thing is said',
    env: { FOLIAGE_SCRIPTED_ONLY: '1' },
    timeoutMs: 240_000,
    async run(t) {
      let { app } = t
      const folder = await newProject(t, '3d', 'Tags')
      const make = async (preset, name, position) => (await app.call('scene.createEntity', { preset, name, transform: { position } }))
      await make('box', 'Crate', [-2, 0.5, 0])
      await make('box', 'Crate 3', [2, 0.5, 0])
      await make('sphere', 'Red ball', [0, 0.5, 2])
      const id = (name) => app.eval(`${S}.scene.getState().doc.entities.find((e) => e.name === ${JSON.stringify(name)}).id`)
      const [crate, crate3, ball] = [await id('Crate'), await id('Crate 3'), await id('Red ball')]
      await app.eval(`${S}.scene.getState().select(${JSON.stringify(ball)}, 'replace')`)

      // Write, point, write on: one sentence.
      await app.click(FIELD)
      await app.type('Make ')
      await app.click('[data-testid=point-button]')
      await app.waitFor(`${pointing} && document.querySelector('[data-testid=point-hint]')`, 'pointing to start')
      const at = await onView(app, crate3)
      expect(at, 'Crate 3 is not in view.')
      await app.call('dev:move', { x: at[0], y: at[1], ms: 200 })
      await app.waitFor(`document.querySelector('[data-testid=point-pill]')?.textContent.includes('Crate 3')`, 'the name of what is under the pointer')
      await settledShot(app, '1-pointing')
      await clickAt(app, at)
      await written_(app, 'Make [Crate 3] ', 'the tag where the caret was')
      await app.waitFor(`!(${pointing}) && document.activeElement === document.querySelector('${FIELD}')`, 'the keyboard back in the message')
      expect(await app.eval(`${S}.scene.getState().selection.join() === ${JSON.stringify(ball)}`), 'Pointing changed the selection.')
      await app.type('look like ')

      // A row of the Objects panel dragged in.
      await dropOn(app, 'application/x-foliage-entities', JSON.stringify([ball]))
      await written_(app, 'Make [Crate 3] look like [Red ball] ', 'the dropped object as a tag')
      // Backspace takes a tag out whole; undo brings it back.
      await app.key('Backspace')
      await app.key('Backspace')
      await written_(app, 'Make [Crate 3] look like ', 'Backspace to remove the whole tag')
      await app.key('z', ['control'])
      await app.waitFor(`${written}.includes('[Red ball]')`, 'undo to bring the tag back')
      await app.key('End', ['control'])
      await app.type(await app.eval(`${written}.endsWith(' ')`) ? 'and put ' : ' and put ')

      // "@" by name, with the keyboard only.
      await app.type('@cra')
      await app.waitFor(`document.querySelectorAll('[data-testid=mention-menu] [role=option]').length >= 3`, 'the list of names')
      await settledShot(app, '2-names')
      await app.key('Enter')
      await app.waitFor(`${written}.includes('and put [Crate] ')`, 'the first name as a tag')
      await app.type('here: ')

      // A spot on the ground.
      await app.key('F8')
      await app.waitFor(pointing, 'F8 to start pointing')
      const [a, b] = [await onView(app, crate), await onView(app, crate3)]
      const ground = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 6]
      await app.call('dev:move', { x: ground[0], y: ground[1], ms: 200 })
      await app.waitFor(`document.querySelector('[data-testid=point-pill]')?.textContent.includes('Spot')`, 'the spot under the pointer')
      await clickAt(app, ground)
      await app.waitFor(`${written}.includes('here: [this spot]')`, 'the spot as a tag')
      // Pictures come a moment later.
      await app.waitFor(`(${draftTags}).filter((x) => x.picture).length >= 2`, 'pictures of what was pointed at')
      await settledShot(app, '3-message')

      // Hovering a tag outlines the thing.
      const chip = await app.locate('[data-testid=draft-tag][data-label="Crate 3"]')
      await app.call('dev:move', { x: chip.x, y: chip.y, ms: 500 })
      await app.waitFor(`document.querySelector('[data-testid=tag-mark]')`, 'the outline around the tagged thing')
      await settledShot(app, '4-highlight')

      await app.eval(`${S}.scene.getState().clearSelection()`)

      // One is renamed before sending: the agent is told both names.
      await app.eval(`${S}.scene.getState().commit('Rename', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === ${JSON.stringify(crate)} ? { ...e, name: 'Old crate' } : e)) }))`)
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'cone', name: 'Marker' }]] })
      await app.click(FIELD)
      await app.key('Enter')
      await app.waitFor(`${active}.items.some((i) => i.kind === 'user') && ${idle}`, 'the reply', 60_000)
      const got = (await app.call('dev:received')).claude.at(-1)
      const content = Array.isArray(got) ? got : got?.content
      expect(Array.isArray(content), `Claude got ${JSON.stringify(got)?.slice(0, 300)}`)
      const words = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
      const tagged = taggedIn(words)
      expect(words.includes('Make [Crate 3] look like [Red ball]') && !/[\u2007\u202f\u2060]/.test(words), `The message reads: ${words.slice(-600)}`)
      expect(tagged['Crate 3']?.id === crate3 && tagged['Crate 3'].scene?.endsWith('.scene.json') && tagged['Crate 3'].position, `Crate 3: ${JSON.stringify(tagged['Crate 3'])}`)
      expect(tagged['Red ball']?.id === ball, `Red ball: ${JSON.stringify(tagged['Red ball'])}`)
      expect(tagged.Crate?.id === crate && tagged.Crate.name === 'Old crate' && tagged.Crate.renamedFrom === 'Crate', `Crate: ${JSON.stringify(tagged.Crate)}`)
      expect(tagged['this spot']?.at?.length === 3 && Math.abs(tagged['this spot'].at[1]) < 0.6, `Spot: ${JSON.stringify(tagged['this spot'])}`)
      expect(content.filter((c) => c.type === 'image').length >= 2, 'Claude got no pictures.')
      console.log(words.slice(words.indexOf('<tagged>')).split('\n').map((l) => `    ${l.slice(0, 400)}`).join('\n'))

      // The sent message shows them; a click goes to the thing.
      await app.waitFor(`document.querySelectorAll('[data-agent-panel] [data-testid=tag-chip]').length === 4`, 'the tags in the sent message')
      await app.click({ text: 'Crate 3', selector: '[data-testid=tag-chip]' })
      await app.waitFor(`${S}.scene.getState().selection.join() === ${JSON.stringify(crate3)}`, 'a click on the tag to go to the crate')
      await settledShot(app, '5-sent')

      // The AI can point back: links to things in its reply are tags too.
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === s.activeThreadId ? { ...x, items: [...x.items, { kind: 'text', id: 'pointing-back', text: 'I made [Crate 3](object:${crate3}) round. Its scene is [main](file:scenes/main.scene.json).', provider: 'claude', streaming: false }] } : x)) }))`)
      await app.waitFor(`document.querySelectorAll('[data-agent-panel] [data-testid=tag-chip]').length === 6`, 'the things the reply points at')
      await settledShot(app, '7-points-back')
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => ({ ...x, items: x.items.filter((i) => i.id !== 'pointing-back') })) }))`)

      // A message waiting in the draft, a restart, and the thing deleted meanwhile.
      await app.click(FIELD)
      await app.type('Now ')
      await app.eval(`window.__foliage.tags.tagForAi(window.__foliage.tags.objectTag(${JSON.stringify(ball)}))`)
      await written_(app, 'Now [Red ball] ', 'a tag in the next message')
      // Another conversation and back: still there.
      const first = await app.eval(`${S}.agent.getState().activeThreadId`)
      await app.click(`[data-agent-panel] button[aria-label='New conversation']`)
      await app.waitFor(`${S}.agent.getState().activeThreadId !== ${JSON.stringify(first)} && document.querySelector('${FIELD}').value === ''`, 'an empty message in the new conversation')
      await app.eval(`${S}.agent.getState().selectThread(${JSON.stringify(first)})`)
      await written_(app, 'Now [Red ball] ', 'the first conversation\'s message with its tag')
      await app.eval('new Promise((r) => setTimeout(r, 900))')
      await untilFile(join(folder, 'scenes', 'main.scene.json'), (s) => s?.includes('Marker'), 'the scene to be saved')
      const { options } = app
      await app.quit()
      t.app = app = new App(options)
      await app.start()
      await app.eval(`window.__foliageOpenProject(${JSON.stringify(folder)})`, 60_000)
      await waitForEditor(t)
      await app.waitFor(`document.querySelectorAll('[data-agent-panel] [data-testid=tag-chip]').length === 4`, 'the tags of the sent message after a restart', 30_000)
      await written_(app, 'Now [Red ball] ', 'the draft and its tag after a restart')
      await app.eval(`(${S}.scene.getState().select(${JSON.stringify(ball)}, 'replace'), ${S}.scene.getState().deleteSelection())`)
      await app.waitFor(`document.querySelector('[data-testid=draft-tag]')?.dataset.now === 'gone' && [...document.querySelectorAll('[data-testid=tag-chip]')].some((c) => c.dataset.now === 'gone')`, 'the tags to say the ball was deleted')
      await settledShot(app, '6-deleted')
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'cone', name: 'Marker 2' }]] })
      await app.click(FIELD)
      await app.key('Enter')
      await app.waitFor(`${active}.items.filter((i) => i.kind === 'user').length === 2 && ${idle}`, 'the second reply', 60_000)
      const again = JSON.stringify((await app.call('dev:received')).claude.at(-1))
      expect(again.includes('deleted from the scene'), `Claude was not told that the ball is gone: ${again.slice(-900)}`)
    },
  },
  {
    name: 'Tags (2D): F8 in the running game pauses it, point at a platform, a UI piece and the sky, Esc runs on, Ask AI, a queued message, Codex gets them',
    env: { FOLIAGE_SCRIPTED_ONLY: '1' },
    timeoutMs: 240_000,
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      const rules = `window.__game.world.getEntity('game').get('GameRules').state`
      await app.waitForGame(`${rules} === 'title'`, 'the title card')
      await startFromTitle(app, rules, 'Start to begin the game')
      // The hero stands by the first platform (the camera follows).
      await app.gameEval(`(window.__game.world.getEntity('player').position.set(3, 0.2, 0), true)`)
      const walked = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${walked + 40}`, 'the camera to follow the hero')
      const view = await app.eval(`(() => { const r = document.querySelector('[data-play-layer]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      await clickAt(app, [view[0] + view[2] / 2, view[1] + view[3] * 0.85])

      // F8 with the keyboard in the game: it stands still at once. Esc without a tag: it runs on.
      await app.key('F8')
      await app.waitFor(`${pointing} && ${S}.play.getState().status === 'paused'`, 'F8 to pause the game and start pointing', 10_000)
      await app.waitFor(`document.querySelector('[data-testid=point-hint]')?.textContent.includes('Game paused')`, 'the line that says so')
      await app.key('Escape')
      await app.waitFor(`!(${pointing}) && ${S}.play.getState().status === 'playing'`, 'Esc to let the game run on')

      await app.key('F8')
      await app.waitFor(`${pointing} && ${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'pointing again', 10_000)
      const canvas = await app.eval(`(() => { const c = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [c.x, c.y, c.width, c.height] })()`)
      // What a click would find on a grid over the view: a platform, a piece of the game's UI, open sky.
      const found = await app.eval(`(async () => {
        const out = {}
        for (let fy = 0.06; fy < 0.95; fy += 0.06) for (let fx = 0.05; fx < 0.95; fx += 0.05) {
          const [x, y] = [${canvas[2]} * fx, ${canvas[3]} * fy]
          const a = await ${S}.pauseEdit.session.pick(x, y, { max: 8, ui: true })
          if (!a) continue
          if (a.ui) out.ui ??= [x, y, a.ui.label]
          else if (a.hits[0]?.inScene && !a.hits[0].backdrop && /^platform/.test(a.hits[0].id)) out.object ??= [x, y, a.hits[0].id]
          else if (a.hits.every((h) => h.backdrop)) out.sky ??= [x, y]
        }
        return out
      })()`, 60_000)
      expect(found.object && found.ui && found.sky, `The paused game shows ${JSON.stringify(found)}`)
      const at = ([x, y]) => [canvas[0] + x, canvas[1] + y]
      await app.call('dev:move', { x: at(found.object)[0], y: at(found.object)[1], ms: 300 })
      await app.waitFor(`document.querySelector('[data-testid=point-pill]')`, 'the name of the platform')
      await settledShot(app, '1-pointing-paused')
      for (const [i, spot] of [found.object, found.ui, found.sky].entries()) {
        await clickAt(app, at(spot), { modifiers: ['shift'] })
        await app.waitFor(`(${draftTags}).length === ${i + 1}`, `tag ${i + 1}`)
      }
      await app.waitFor(pointing, 'Shift to keep pointing')
      await app.key('Escape')
      await app.waitFor(`!(${pointing}) && ${S}.play.getState().status === 'paused'`, 'the game to stay paused once something was tagged')
      expect(await app.eval(`${S}.scene.getState().selection.length === 0 && !${S}.pauseEdit.store.getState().ui`), 'Pointing selected something in the paused game.')
      await app.waitFor(`(${draftTags}).every((x) => x.picture)`, 'their pictures')
      const kinds = await app.eval(`(${draftTags}).map((x) => x.kind).join()`)
      expect(kinds === 'object,ui,place', `The tags are ${kinds}`)
      // (A click in the middle of the message box could land on a tag, which goes to its thing.)
      await app.eval(`document.querySelector('${FIELD}').focus()`)
      await app.key('End', ['control'])
      await app.type('fix these')
      await settledShot(app, '2-message')

      // Codex gets the same, as text and pictures; the message was queued first and taken back once.
      await app.waitFor(`${S}.agent.getState().providers && !${S}.agent.getState().statusLoading`, 'the providers')
      await app.eval(`${S}.agent.setState((s) => ({ providers: s.providers.map((p) => ({ ...p, installed: true, authenticated: true, problem: null })), threads: s.threads.map((x) => (x.id === s.activeThreadId ? { ...x, provider: 'codex', running: true, startedAt: Date.now() } : x)) }))`)
      const before = await app.eval(written)
      await app.click({ text: 'Queue', selector: '.agent-composer button' })
      await app.waitFor(`document.querySelectorAll('[data-testid=agent-queue] [data-testid=tag-chip]').length === 3`, 'the waiting message with its tags')
      await settledShot(app, '3-queued')
      await app.click(`[data-testid=agent-queue] button[aria-label='Edit']`)
      await written_(app, before, 'the message back with its tags')
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => ({ ...x, running: false, startedAt: null })) }))`)
      await app.call('dev:scriptNext', { provider: 'codex', calls: [['describe_scene', {}]] })
      await app.eval(`document.querySelector('${FIELD}').focus()`)
      await app.key('Enter')
      await app.waitFor(`${active}.items.some((i) => i.kind === 'user') && ${idle}`, 'the reply', 60_000)
      const input = (await app.call('dev:received')).codex.at(-1)
      const words = input?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') ?? ''
      const tagged = Object.values(taggedIn(words))
      expect(tagged.length === 3 && tagged.some((x) => x.id === found.object[2] && x.whenTagged), `Codex got: ${words.slice(-1500)}`)
      expect(input.filter((c) => c.type === 'image' && c.url.startsWith('data:image/')).length === 3, 'Codex did not get three pictures.')
      console.log(words.slice(words.indexOf('<tagged>')).split('\n').map((l) => `    ${l.slice(0, 500)}`).join('\n'))

      // "Ask AI" in the paused game tags what is selected.
      // (The chat is wider once it has messages, so the view moved.)
      const center = await app.eval(`(async () => { const p = await ${S}.pauseEdit.centerOf('platform-1'); const c = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [c.x + p.x, c.y + p.y] })()`)
      await clickAt(app, center)
      await app.waitFor(`${S}.scene.getState().selection.join() === 'platform-1'`, 'a plain click to select again')
      await app.click('[data-testid=pause-ask]')
      await app.waitFor(`(${draftTags}).some((x) => x.ref.id === 'platform-1' && x.picture)`, 'Ask AI to tag it, with a picture')
      await settledShot(app, '4-ask')
    },
  },
  {
    name: 'Tags from menus (2D): an object and an image by right-click, lines of code, sent to an experiment that gets them all',
    env: { FOLIAGE_SCRIPTED_ONLY: '1' },
    timeoutMs: 240_000,
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)

      // An object, from its row's menu.
      await app.rightClick('#hierarchy-row-player')
      await settledShot(app, '1-object-menu')
      await app.click('[data-testid=menu-tag]')
      await written_(app, '[Player] ', 'the player as a tag')
      await app.waitFor(`document.activeElement === document.querySelector('${FIELD}')`, 'the keyboard in the message after the menu closed')
      await app.type('should hold ')

      // An image, from Assets.
      await app.eval(`(${S}.editor.getState().showBottomTab('assets'))`)
      await app.eval(`${S}.tags.tagForAi(${S}.tags.assetTag('assets/sprites/platform-5.png'))`)
      await app.waitFor(`${written}.includes('[platform-5.png]') && (${draftTags}).some((x) => x.kind === 'asset' && x.picture)`, 'the image as a tag with its picture')
      const chip = await app.locate('[data-testid=draft-tag][data-label="platform-5.png"]')
      await clickAt(app, [chip.x, chip.y])
      await app.waitFor(`document.querySelector('[data-path="assets/sprites/platform-5.png"]')`, 'a click on the tag to show the file in Assets')
      await app.rightClick('[data-path="assets/sprites/platform-5.png"]')
      await app.waitFor(`document.querySelector('[data-testid="menu-assets.tag"]')`, 'Tag for AI in the file menu')
      await settledShot(app, '2-asset-menu')
      await app.key('Escape')

      // Lines of code: Ask AI in the code view.
      await app.eval(`window.__foliage.tags.tagForAi(window.__foliage.tags.codeTag('behaviors/Gem.ts', { from: 2, to: 3, text: 'not what is there' }))`)
      await app.waitFor(`${written}.includes('[Gem.ts lines 2–3]')`, 'the lines as a tag')
      const code = await app.locate('[data-testid=draft-tag][data-label="Gem.ts lines 2–3"]')
      await clickAt(app, [code.x, code.y])
      await app.waitFor(`document.querySelector('[aria-label="Code"]')?.innerText.includes('Gem.ts')`, 'a click on the tag to open the code')
      await app.click({ text: 'Ask AI', selector: '[aria-label="Code"] button' })
      await app.waitFor(`(${draftTags}).filter((x) => x.kind === 'code').length === 2`, 'Ask AI in the code view to tag the code')
      await settledShot(app, '3-code')

      // To an experiment: the copy's Claude gets the same.
      await app.click(`[data-testid=try-separately]`)
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'sphere', name: 'Moon' }]] })
      await app.click(`[data-agent-panel] button[aria-label='Send message']`)
      await app.waitFor(`${S}.experiments.getState().list.length === 1 && ${idle} && ${S}.agent.getState().threads.some((x) => x.items.some((i) => i.kind === 'reply-end'))`, 'the reply in the experiment', 120_000)
      const got = (await app.call('dev:received')).claude.at(-1)
      const content = Array.isArray(got) ? got : (got?.content ?? [])
      const tagged = taggedIn(content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'))
      expect(tagged.Player?.id === 'player' && tagged['platform-5.png']?.file === 'assets/sprites/platform-5.png' && tagged['Gem.ts lines 2–3']?.file === 'behaviors/Gem.ts', `The experiment got ${JSON.stringify(Object.keys(tagged))}: ${JSON.stringify(got)?.slice(0, 600)}`)
      expect(/edited since/.test(tagged['Gem.ts lines 2–3'].changed ?? ''), 'Lines that changed are not said to have changed.')
      expect(content.some((c) => c.type === 'image'), 'The experiment got no pictures.')
      await app.waitFor(`document.querySelectorAll('[data-agent-panel] [data-testid=tag-chip]').length === 4`, 'the tags in the sent message')
      await settledShot(app, '4-experiment')
    },
  },
  {
    name: 'Tags (3D game): something the game made is tagged with what made it, kept after Stop, and an error from the Console asks around its tag',
    env: { FOLIAGE_SCRIPTED_ONLY: '1' },
    timeoutMs: 180_000,
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the game to run')
      await app.gameEval(`(() => { const p = window.__game.world.findByName('Player'); const v = p.object3D.getWorldPosition(new p.object3D.position.constructor()); window.__game.spawn({ name: 'Spark', components: { mesh: { shape: 'sphere', color: '#ffcc33' } } }, { position: [v.x + 1.6, v.y + 1.4, v.z], scale: 0.6 }); setTimeout(() => { throw new Error('The lamp has no light') }, 0); return true })()`)
      await app.waitFor(`${S}.play.getState().errorCount > 0`, 'the error in the Console')
      await app.click('[data-testid=point-button]')
      await app.waitFor(`${pointing} && ${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'the game to pause for pointing', 10_000)
      const spark = await app.gameEval(`(() => { const e = window.__game.world.findByName('Spark'); const v = e.object3D.getWorldPosition(new e.object3D.position.constructor()); return [v.x, v.y, v.z] })()`)
      const at = await app.eval(`(() => { const p = ${S}.pauseEdit.screenOf(${JSON.stringify(spark)}); const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x + p.x, r.y + p.y] })()`)
      await app.call('dev:move', { x: at[0], y: at[1], ms: 300 })
      await app.waitFor(`document.querySelector('[data-testid=point-pill]')?.textContent === 'SparkMade while playing'`, 'the name of the spark')
      await settledShot(app, '1-made')
      await clickAt(app, at)
      await app.waitFor(`(${draftTags})[0]?.kind === 'made' && (${draftTags})[0].picture`, 'the spark as a tag with its picture')
      await app.type('is too bright. ')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      await written_(app, '[Spark] is too bright. ', 'the tag to stay after Stop')

      await app.eval(`${S}.editor.getState().showBottomTab('console')`)
      await app.click({ text: 'Fix with AI', selector: 'button' })
      await app.waitFor(`${written}.includes('My game hit an error: [') && ${written}.includes(']. Please find the cause and fix it.')`, 'the error as a tag in a sentence')
      await settledShot(app, '2-problem')
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'cone', name: 'Marker' }]] })
      await app.eval(`document.querySelector('${FIELD}').focus()`)
      await app.key('Enter')
      await app.waitFor(`${active}.items.some((i) => i.kind === 'user') && ${idle}`, 'the reply', 60_000)
      const got = (await app.call('dev:received')).claude.at(-1)
      const content = Array.isArray(got) ? got : (got?.content ?? [])
      const words = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
      const tagged = Object.values(taggedIn(words))
      expect(tagged.length === 2 && tagged[0].tag === 'Spark' && tagged[0].madeBy && /run of the game has ended/.test(tagged[0].noted), `Claude got ${JSON.stringify(tagged)}`)
      expect(/The lamp has no light/.test(tagged[1].text), `The error reads ${JSON.stringify(tagged[1])}`)
      console.log(words.slice(words.indexOf('<tagged>'), words.indexOf('</tagged>')).split('\n').map((l) => `    ${l.slice(0, 700)}`).join('\n'))
    },
  },
]
