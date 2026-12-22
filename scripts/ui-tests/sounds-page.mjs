/** The Sounds page: list, play, rename, replace with a file, undo and put back, and a song changed by hand. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MILL_SONG, useTool } from './music.mjs'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'

/** A second of a falling tone as a WAV file: the person's own sound. */
export function toneWav(seconds = 1, from = 900, to = 300, level = 0.2) {
  const rate = 44100
  const n = Math.round(rate * seconds)
  const out = Buffer.alloc(44 + n * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + n * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * 2, 40)
  let phase = 0
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * (from + ((to - from) * i) / n)) / rate
    out.writeInt16LE(Math.round(Math.sin(phase) * level * (1 - i / n) * 32767), 44 + i * 2)
  }
  return out
}

const row = (ref) => `[data-sound-row="${ref}"]`
const detail = '[data-testid=sound-detail]'
const text = (app, selector) => app.eval(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`)

/** Drops files from the computer on an element, the way the file manager does. */
const dropFiles = (app, selector, paths) =>
  app.eval(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)})
    const data = new DataTransfer()
    data.setData('application/x-folifoliage-test-paths', ${JSON.stringify(JSON.stringify(paths))})
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
    return true
  })()`)

const CODE = `import { defineBehavior } from 'engine'

/** Opens a chest: a coin, and a bell the engine does not know about. */
export default defineBehavior({
  name: 'ChestSounds',
  description: 'Sounds of a chest.',
  params: {},
  setup({ game, entity }) {
    return {
      open() {
        game.sound.play('builtin:coin')
        void new Audio(game.url('assets/bell.wav')).play()
        game.sound.play('builtin:' + entity.name)
      },
    }
  },
})
`

export const soundsPageScenario = {
  name: 'The Sounds page lists, plays, renames and replaces sounds, and a song is changed by hand',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    mkdirSync(join(folder, 'assets'), { recursive: true })
    writeFileSync(join(folder, 'assets/bell.wav'), toneWav(0.5, 1200, 1100))
    mkdirSync(join(folder, 'behaviors'), { recursive: true })
    writeFileSync(join(folder, 'behaviors/ChestSounds.ts'), CODE)
    const path = 'music/mill-road-in-the-morning.song.json'
    const made = await useTool(app, 'compose_song', { song: MILL_SONG, scene: true })
    expect(!made.failed, made.text)

    await app.eval("window.__foliage.shell.getState().setScreen('data')")
    await app.click({ text: 'Music and sounds', selector: 'nav button' })
    await app.waitFor(`!!document.querySelector('${row(path)}')`, 'the list')
    await app.waitFor(`!!document.querySelector('${row('assets/bell.wav')}')`, 'the new file in the list')
    await app.waitFor(`document.querySelector('${row(path)}').innerText.includes('18 s')`, 'the length of the song', 60_000)
    const list = await text(app, '[data-testid=sounds-view]')
    console.log(list)
    expect(list.includes('Mill road in the morning') && list.includes('Music of ') && list.includes('Coin'), 'The list misses sounds · ' + list)
    expect(list.includes('Chosen while the game runs') && list.includes('ChestSounds.ts, line 13'), 'Code that picks its sound is not listed · ' + list)

    // Hear the song, from a place in it, and change it while it plays.
    await app.click(row(path))
    await settledShot(app, 'song')
    await app.click(`${detail} [data-play-sound]`)
    const clock = `document.querySelector('[data-testid=sound-clock]').innerText`
    await app.waitFor(`${clock} !== '0:00'`, 'the song to be heard')
    await app.click({ text: 'view', selector: `${detail} [aria-label="Play from a section"] button` })
    await app.waitFor(`${clock} >= '0:09'`, 'the song to go to its view section')
    let started = Date.now()
    await app.click(`${detail} [aria-label="Mute Harp"]`)
    await untilFile(join(folder, path), (file) => JSON.parse(file).tracks[0].mute === true && JSON.parse(file).hand.includes('tracks/Harp/mute'), 'the muted harp in the file')
    await app.waitFor(`${detailText()}.includes('Making your change')`, 'the change to be made')
    await settledShot(app, 'song-changed')
    await app.waitFor(`!${detailText()}.includes('Making your change')`, 'the changed song', 60_000)
    console.log('a change by hand is heard after', Date.now() - started, 'ms')
    expect((await app.eval(clock)) !== '0:00', 'The song stopped when it was changed')
    await app.key('z', ['control'])
    await untilFile(join(folder, path), (file) => !JSON.parse(file).tracks[0].mute, 'undo in the file')
    // The agent's next version keeps what the person set.
    await app.click({ text: 'view', selector: `${detail} [aria-pressed]` })
    await untilFile(join(folder, path), (file) => JSON.parse(file).sections[1].on === false, 'the section turned off')
    const again = await useTool(app, 'compose_song', { path, song: { ...MILL_SONG, tempo: 100 } })
    expect(!again.failed && again.text.includes('Kept as the user set them by hand: sections/view/on'), 'The hand edit was lost · ' + again.text)

    // One instrument alone, in a marked moment: as loud as in the song, and nothing is written.
    const before = readFileSync(join(folder, path), 'utf8')
    const voice = 'window.__foliageSound.heard()'
    const level = `(() => { const d = ${voice}?.sound.buffers[0]?.getChannelData(0); let s = 0; if (d) for (let i = 0; i < d.length; i += 7) s += d[i] * d[i]; return d ? Math.sqrt(s / (d.length / 7)) : 0 })()`
    await app.waitFor(`!${detailText()}.includes('Making your change')`, 'the new version', 60_000)
    await app.click({ text: 'Mark this moment', selector: `${detail} button` })
    await app.waitFor(`/Bar \\d/.test(document.querySelector('[data-testid=moment]')?.innerText) && document.querySelectorAll('[data-moment-part]').length`, 'the parts heard there', 60_000)
    const full = await app.waitFor(`${level}`, 'the moment to go round')
    await app.click('[data-moment-part="Harp"] [aria-label="Hear only Harp"]')
    await app.waitFor(`${level} > 0 && Math.abs(${level} - ${full}) > ${full * 0.02}`, 'the harp alone', 60_000)
    const alone = await app.eval(level)
    console.log('all', full, 'harp alone', alone)
    expect(alone < full, 'One instrument alone is louder than all of them.')
    await settledShot(app, 'solo')
    expect(readFileSync(join(folder, path), 'utf8') === before, 'Listening changed the song.')
    await app.click({ text: 'Hear all', selector: `${detail} button` })
    await app.click('[data-testid=moment] [aria-label="Close"]')
    await app.waitFor("!document.querySelector('[data-testid=moment]')", 'the moment to close')

    // "Ask AI" puts the song itself into the message, with what the agent needs to know about it.
    await app.click({ text: 'Ask AI', selector: `${detail} button` })
    await app.waitFor(`!!document.querySelector('[data-testid=draft-tag][data-label="Mill road in the morning"]')`, 'the song as a tag in the message')
    const tags = "(() => { const s = window.__foliage; return s.agentUi.getState().tags[s.agent.getState().activeThreadId] ?? [] })()"
    await app.waitFor(`${tags}.some((t) => t.facts.file === '${path}' && t.facts.instruments?.includes('Harp') && t.facts.seconds > 5 && t.facts.usedIn?.length)`, 'what the tag tells the agent')
    console.log(JSON.stringify(await app.eval(`${tags}.map((t) => t.facts)`)))
    await settledShot(app, 'tagged')

    // Rename and replace a built-in sound with the person's own file.
    await app.click(row('builtin:coin'))
    await app.click(`${detail} button[aria-label^="Name: "]`)
    await app.fill(`${detail} input[aria-label="Name"]`, 'Chest opens')
    await app.key('Enter')
    await app.waitFor(`document.querySelector('${row('builtin:coin')}').innerText.includes('Chest opens')`, 'the new name')
    const own = join(t.dir, 'My jingle.wav')
    writeFileSync(own, toneWav(1.2))
    await dropFiles(app, row('builtin:coin'), [own])
    await app.waitFor(`document.querySelector('${row('builtin:coin')}').innerText.includes('Plays My jingle')`, 'the replacement')
    await untilFile(join(folder, 'sounds/sounds.json'), (file) => JSON.parse(file).swaps?.['builtin:coin']?.to === 'assets/sounds/My jingle.wav', 'the sound book')
    await settledShot(app, 'replaced')
    await app.key('z', ['control'])
    await app.waitFor(`!document.querySelector('${row('builtin:coin')}').innerText.includes('Plays')`, 'undo to put the sound back')
    expect((await text(app, row('builtin:coin'))).includes('Chest opens'), 'Undo took back more than one step')
    await app.key('y', ['control'])
    await app.waitFor(`document.querySelector('${row('builtin:coin')}').innerText.includes('Plays My jingle')`, 'redo')

    // The game plays the person's file where it asks for the coin.
    await app.eval("window.__foliage.shell.getState().setScreen('world')")
    await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
    await app.waitForGame("window.__game?.soundSystem?.stats().state === 'running'", 'the game')
    const heard = await app.gameEval("window.__game.soundSystem.assets.load('builtin:coin').then((s) => JSON.stringify({ from: s.playsFrom, seconds: s.duration }))")
    expect(heard.includes('My jingle.wav') && JSON.parse(heard).seconds > 1.1, 'The game does not play the replacement: ' + heard)
    await app.call('tool:play_game', { mode: 'stop' })

    // Code that opens a file itself is said not to follow; Put back works after everything else.
    await app.eval("window.__foliage.shell.getState().setScreen('data')")
    await app.click(row('assets/bell.wav'))
    expect((await text(app, detail)).includes('replacing it is not heard there'), 'A file opened by code looks replaceable')
    await app.click(row('builtin:coin'))
    await app.click({ text: 'Put back', selector: `${detail} button` })
    await untilFile(join(folder, 'sounds/sounds.json'), (file) => !JSON.parse(file).swaps['builtin:coin'], 'the sound put back')
    expect(readFileSync(join(folder, 'assets/sounds/My jingle.wav')).length > 1000, 'The own file is gone')
  },
}

function detailText() {
  return `document.querySelector('${detail}').innerText`
}
