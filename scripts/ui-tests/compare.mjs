/** Comparing versions of a sound by ear on the Sounds page: before and after a change, versions an agent offers, a replacement. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MILL_SONG, useTool } from './music.mjs'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'
import { toneWav } from './sounds-page.mjs'

const PATH = 'music/mill-road-in-the-morning.song.json'
const compare = '[data-testid=compare]'
const row = (ref) => `[data-sound-row="${ref}"]`
const inner = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '')`
/** What sounds now: its gain is what matching the loudness comes to, its place where in the song it is. */
const heard = "(() => { const v = window.__foliageSound.heard(); return v && { place: v.position, tempo: v.sound.song?.render.barSeconds, loudness: v.sound.song?.render.loudness, volume: v.settings.volume } })()"

export const compareScenario = {
  name: 'Versions of a song are compared by ear, blind when wanted, and one is kept; an agent offers versions and hears which',
  timeoutMs: 420_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const read = () => JSON.parse(readFileSync(join(folder, PATH), 'utf8'))
    const made = await useTool(app, 'compose_song', { song: MILL_SONG, scene: true })
    expect(!made.failed, made.text)
    await app.eval("window.__foliage.shell.getState().setScreen('data')")
    await app.click({ text: 'Music and sounds', selector: 'nav button' })
    await app.waitFor(`!!document.querySelector('${row(PATH)}')`, 'the list')
    await app.click(row(PATH))
    await new Promise((done) => setTimeout(done, 1000))
    expect(!(await app.eval(inner(compare))), 'There is something to compare before anything changed.')

    // The agent changes the song, the person touches it after: both belong to one comparison.
    const louder = await useTool(app, 'compose_song', { path: PATH, changes: [{ at: 'tempo', to: 132 }, { at: 'tracks/Flute tune/gain', to: 2 }, { at: 'master', to: { loudness: -13 } }] })
    expect(!louder.failed, louder.text)
    await app.waitFor(`${inner(compare)}.includes('The AI changed this')`, 'the quiet line about the change')
    await settledShot(app, 'quiet')
    await app.click('[data-testid=sound-detail] [aria-label="Mute Bass"]')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tracks[2].mute === true, 'the bass muted')
    await app.click({ text: 'Compare', selector: `${compare} button` })
    await app.waitFor(`!document.querySelector('${compare} [aria-label="Play Before"]').disabled`, 'both versions to be ready', 60_000)
    expect((await app.eval(inner(compare))).includes('Without what you set since: Bass mute'), 'It does not say what would be lost · ' + (await app.eval(inner(compare))))

    // Switching goes on from the same bar, and the louder one is turned down.
    await app.click(`${compare} [aria-label="Play Now"]`)
    await app.waitFor(`${heard}?.place > 2.5`, 'the version there is now to play')
    const now = await app.eval(heard)
    await app.click(`${compare} [aria-label="Play Before"]`)
    await app.waitFor(`${heard}?.tempo > ${now.tempo}`, 'the version before to play')
    const before = await app.eval(heard)
    console.log(JSON.stringify({ now, before }))
    expect(Math.abs(before.place / before.tempo - now.place / now.tempo) < 0.5, 'Switching lost the place in the song.')
    const level = (v) => v.loudness + 20 * Math.log10(v.volume)
    expect(Math.abs(level(now) - level(before)) < 0.1, `The versions are not equally loud: ${level(now)} and ${level(before)}`)
    await settledShot(app, 'comparing')

    // Hidden: no names, no hints.
    await app.click({ text: 'Hide which is which', selector: `${compare} label` })
    await app.waitFor(`${inner(compare)}.includes('Version 1') && ${inner(compare)}.includes('Version 2')`, 'the names to be hidden')
    expect(!/Before|Now|As it|Without/.test(await app.eval(inner(compare))), 'Something gives away which is which · ' + (await app.eval(inner(compare))))
    await app.click(`${compare} [aria-label="Play Version 1"]`)
    await app.waitFor(`${heard}?.place > 0.3`, 'a hidden version to play')
    await settledShot(app, 'hidden')
    await app.click({ text: 'Hide which is which', selector: `${compare} label` })

    // Kept with a note; undo takes it back, with the comparison.
    await app.fill(`${compare} [aria-label="A note for the AI"]`, 'The slow one breathes')
    await app.click(`${compare} [aria-label="Keep Before"]`)
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tempo === 108 && !JSON.parse(file).tracks[2].mute, 'the version before in the file')
    await app.waitFor(`document.body.innerText.includes('Gone with it, set by you since: Bass mute')`, 'word of what went with it')
    await settledShot(app, 'kept')
    await app.waitFor(`!${inner(compare)}`, 'nothing left to compare')
    await app.key('z', ['control'])
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tempo === 132 && JSON.parse(file).tracks[2].mute === true, 'undo')
    await app.waitFor(`${inner(compare)}.includes('The AI changed this')`, 'the comparison to be back')
    await app.key('y', ['control'])
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tempo === 108, 'redo')
    const told = await app.eval("window.__foliage.versions.takeAnswers(null).lines")
    expect(told.length === 1 && told[0].includes('BEFORE') && told[0].includes('The slow one breathes'), 'The AI is not told · ' + JSON.stringify(told))

    // An agent offers three tunes; they survive the project being opened again.
    const tune = (notes) => [{ at: 'tracks/Flute tune/parts/1/notes', to: notes }]
    const offered = await useTool(app, 'compose_song', { path: PATH, ask: 'Which tune suits the road to the mill?', versions: [
      { name: 'Rising line', about: 'Starts low and opens up over four bars', changes: tune('D5:1 E5:1 G5:2 | A5:1 B5:3 | D6:2 B5:2 | A5:3 r:1') },
      { name: 'Two calls', about: 'A short call, then its answer', changes: tune('B5:0.5 A5:0.5 G5:1 r:2 | D5:0.5 E5:0.5 G5:1 r:2 | B5:0.5 A5:0.5 G5:1 r:2 | D5:3 r:1') },
    ] })
    expect(!offered.failed && offered.images.length === 2 && offered.text.includes('## Two calls'), 'The versions were not offered · ' + offered.text)
    expect(read().tempo === 108 && read().tracks[1].parts[0].notes === MILL_SONG.tracks[1].parts[0].notes, 'Offering versions changed the song.')
    await app.waitFor(`${inner(row(PATH))}.includes('2 versions to choose from')`, 'the list to say so')
    expect(!(await app.eval('document.body.innerText')).includes('to listen to'), 'It says twice that there is something to hear.')
    await app.waitFor(`${inner(compare)}.includes('Which tune suits the road to the mill?')`, 'the question')
    await app.waitFor(`!document.querySelector('${compare} [aria-label="Play Two calls"]').disabled`, 'all versions to be ready', 60_000)
    await app.click(`${compare} [aria-label="Play Two calls"]`)
    await app.waitFor(`${heard}?.place > 0.5`, 'an offered version to play')
    await settledShot(app, 'offered')
    await app.eval('window.__foliage.versions.versionsSaved()')
    expect(readFileSync(join(folder, '.foliage/earlier/.gitignore'), 'utf8').trim() === '*', 'Earlier versions are not kept out of git.')
    await app.eval(`window.__foliage.versions.openVersions(${JSON.stringify(folder)})`)
    await app.waitFor(`${inner(row(PATH))}.includes('2 versions to choose from')`, 'the versions read from disk')
    await app.click(`${compare} [aria-label="Keep Rising line"]`)
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tracks[1].parts[0].notes.startsWith('D5:1 E5:1'), 'the tune that was kept')
    await app.waitFor(`!${inner(row(PATH))}.includes('versions')`, 'the others to go')
    const asked = await useTool(app, 'compose_song', { path: PATH })
    expect(asked.text.includes('chose "Rising line"'), 'The agent cannot find out what was chosen · ' + asked.text)
    await app.eval('window.__foliage.versions.versionsSaved()')
    expect(!readFileSync(join(folder, '.foliage/earlier/sounds.json'), 'utf8').includes('"offer"'), 'A version nobody kept is still on disk.')

    // The agent puts the song back in the person's name.
    const change = await useTool(app, 'compose_song', { path: PATH, changes: [{ at: 'tempo', to: 90 }] })
    expect(!change.failed, change.text)
    await app.waitFor(`${inner(compare)}.includes('The AI changed this')`, 'the new change')
    const back = await useTool(app, 'compose_song', { path: PATH, keep: 'before' })
    expect(!back.failed && back.text.includes('from before the last changes'), back.text)
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tempo === 108, 'the agent to put it back')

    // A sound and what replaced it.
    mkdirSync(join(folder, 'assets/sounds'), { recursive: true })
    writeFileSync(join(folder, 'assets/sounds/mine.wav'), toneWav(1.5))
    writeFileSync(join(folder, 'assets/sounds/bell.wav'), toneWav(1.5, 1200, 1100, 0.6))
    await app.waitFor(`!!document.querySelector('${row('assets/sounds/bell.wav')}')`, 'the files in the list')
    await app.eval(`window.__foliage.sounds.changeSoundBook('Replace', (book) => ({ ...book, swaps: { 'assets/sounds/bell.wav': { to: 'assets/sounds/mine.wav', gain: -3, volume: 1 } } }))`)
    await app.click(row('assets/sounds/bell.wav'))
    await app.click({ text: 'Compare', selector: `${compare} button` })
    await app.waitFor(`!document.querySelector('${compare} [aria-label="Play Original"]')?.disabled`, 'the sounds to be ready')
    await settledShot(app, 'replacement')
    await app.click(`${compare} [aria-label="Keep Original"]`)
    await untilFile(join(folder, 'sounds/sounds.json'), (file) => !JSON.parse(file).swaps['assets/sounds/bell.wav'], 'the original to play again')

    const exported = await useTool(app, 'export_game', { folder: join(t.dir, 'web'), webOnly: true }, 180_000)
    expect(!exported.failed, 'The export failed · ' + exported.text)
    const carried = readdirSync(join(t.dir, 'web'), { recursive: true }).map(String)
    expect(carried.length > 3 && !carried.some((f) => /(^|[\\/])(\.foliage|earlier)([\\/]|$)/.test(f)), 'The export carries earlier versions: ' + carried)
  },
}
