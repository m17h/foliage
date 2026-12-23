/** Songs: composed the way an agent does it, rendered in the background, played in the game, exported. */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'

/** A small song with sections and a layer. */
export const MILL_SONG = {
  name: 'Mill road in the morning',
  description: 'Cozy, on the way to the village',
  tempo: 108,
  key: 'G major',
  sections: [{ name: 'walk', bars: 4 }, { name: 'view', bars: 4 }],
  layers: [{ name: 'danger', on: false }],
  tracks: [
    { name: 'Harp', instrument: 'silken-harp', gain: -5, pan: -0.2, sends: { room: -12 }, parts: [{ in: 'walk', kind: 'chords', progression: 'G Em7 Cadd9 D', style: 'broken' }, { in: 'view', kind: 'chords', progression: 'Em7 Cadd9 G D', style: 'arp' }] },
    { name: 'Flute tune', instrument: 'flute', gain: -5, sends: { hall: -12 }, parts: [{ in: 'walk', kind: 'melody', notes: 'D5:1:0.6 G5:1:0.75 B5:1.5:0.9 A5:0.5:0.7 | G5:2:0.75 r:2 | E5:1:0.6 G5:1:0.75 A5:1:0.85 G5:1:0.7 | D5:3:0.65 r:1' }] },
    { name: 'Bass', instrument: 'double-bass', gain: -4, parts: [{ in: 'walk', kind: 'chords', progression: 'G Em C D', style: 'bass', octave: 2 }, { in: 'view', kind: 'chords', progression: 'Em C G D', style: 'root', octave: 2 }] },
    { name: 'War drums', instrument: 'orchestral-percussion-kit', layer: 'danger', gain: -4, parts: [{ kind: 'steps', rows: { taiko: 'X..o..x.X..o.xx.' }, repeat: 'fill' }] },
  ],
}

/** Calls one of the agent's tools the way Claude or Codex does. */
export async function useTool(app, name, params, timeoutMs = 120_000) {
  const reply = await app.call(`tool:${name}`, params, timeoutMs)
  return { text: reply?.text ?? '', images: reply?.images ?? [], failed: !reply || !!reply.isError }
}

const music = "window.__game.soundSystem.stats()"
/** Seconds of the song heard now, or null. */
const position = "([...window.__game.soundSystem.engine.voices].map((v) => v.songPosition).find((p) => p !== null) ?? null)"

export const musicScenario = {
  name: 'A song an agent composes is checked, saved, rendered and played with its layers, and exports carry it',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const path = 'music/mill-road-in-the-morning.song.json'

    // Names are refused before anything is saved, mistakes name their place.
    const unnamed = await useTool(app, 'compose_song', { song: { ...MILL_SONG, name: 'Theme 1' } })
    expect(unnamed.failed && unnamed.text.includes('generic name') && unnamed.text.includes('Nothing was saved'), 'A generic name was accepted · ' + unnamed.text)
    const wrong = await useTool(app, 'compose_song', { song: { ...MILL_SONG, tracks: [{ ...MILL_SONG.tracks[0], instrument: 'concert-grand' }] } })
    expect(wrong.failed && wrong.text.includes('no instrument "concert-grand"') && wrong.text.includes('grand-piano'), 'A wrong instrument was not explained · ' + wrong.text)
    expect(!existsSync(join(folder, 'music')), 'A refused song was saved.')

    let started = Date.now()
    const made = await useTool(app, 'compose_song', { song: MILL_SONG, scene: true })
    console.log('compose_song', Date.now() - started, 'ms')
    expect(!made.failed && made.images.length === 1, 'compose_song failed · ' + made.text)
    expect(!made.text.includes('not loaded'), 'The recorded instruments did not load · ' + made.text)
    expect(/Loudness -1[4-8]/.test(made.text) && made.text.includes('Tracks (level') && made.text.includes('now the music of the scene'), 'The report misses parts · ' + made.text)
    expect(statSync(made.images[0]).size > 2000, 'The picture of the song is empty.')
    console.log(made.text)
    await untilFile(join(folder, path), (text) => JSON.parse(text).name === MILL_SONG.name, 'the song file')
    const status = await app.waitFor(`(() => { const s = window.__foliageSound.songs.getState().songs['${path}']; return s && !s.rendering && s.render && JSON.stringify({ ms: s.ms, stems: s.render.stems.length, seconds: s.render.seconds, error: s.error }) })()`, 'the render')
    console.log('render', status)
    const cache = readdirSync(join(folder, '.foliage/music'))
    console.log(cache.join(' '))
    expect(cache.filter((f) => f.endsWith('.ogg')).length === 2, 'Expected one file per stem: ' + cache)

    started = Date.now()
    await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
    await app.waitForGame(`${position} !== null && ${music}.state === 'running'`, 'the song to play')
    console.log('Play to music', Date.now() - started, 'ms')
    await app.waitForGame(`${music}.rms > -50`, 'sound at the output')
    console.log(JSON.stringify(await app.gameEval(music)), await app.gameEval(position))
    // The layer comes in while the song goes on.
    const before = await app.gameEval(position)
    await app.gameEval("window.__game.music.layer('danger', 1, 0.1)")
    await app.gameEval("window.__game.music.section('view')")
    const seconds = JSON.parse(status).seconds
    await app.waitForGame(`${position} >= ${seconds / 2 - 0.05}`, 'the song to move to its view section', 15_000)
    console.log('from', before, 'to', await app.gameEval(position))
    // It stays in the section: past its end the position is back at its start.
    await new Promise((done) => setTimeout(done, (seconds / 2) * 1000 + 500))
    const stays = await app.gameEval(position)
    expect(stays >= seconds / 2 - 0.1, 'The section did not repeat: ' + stays)

    // A change by the agent while the game runs: the new version takes over in place.
    const changed = await useTool(app, 'compose_song', { path, changes: [{ at: 'tempo', to: 120 }, { at: 'tracks/Harp/gain', to: -8 }] })
    expect(!changed.failed && changed.text.includes('120 BPM'), 'The change failed · ' + changed.text)
    await app.waitForGame(`Math.abs([...window.__game.soundSystem.engine.voices].find((v) => v.sound.song).sound.duration - 16) < 0.01`, 'the running game to take the new version')
    const errors = await app.eval("window.__foliage.play.getState().console.filter(l => l.level !== 'info' && l.level !== 'log').map(l => l.text ?? l.message)")
    expect(!errors.length, 'The game complained: ' + JSON.stringify(errors))
    await settledShot(app, 'playing')
    await app.call('tool:play_game', { mode: 'stop' })

    const exported = await useTool(app, 'export_game', { folder: join(t.dir, 'web'), webOnly: true }, 180_000)
    expect(!exported.failed, 'The export failed · ' + exported.text)
    const files = readdirSync(join(t.dir, 'web', 'web', 'songs'))
    expect(files.length === 3 && files.some((f) => f.endsWith('.json')), 'The export misses the song: ' + files)
  },
}

export const earlyPlayScenario = {
  name: 'Play before a song is ready: the music comes in by itself, and a changed song is never heard in its old version',
  timeoutMs: 180_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const path = 'music/mill-road-in-the-morning.song.json'
    const play = async (song) => {
      mkdirSync(join(folder, 'music'), { recursive: true })
      writeFileSync(join(folder, path), JSON.stringify(song))
      await app.waitFor(`window.__foliage.songs.getState().songs['${path}']?.rendering`, 'the song to be on its way')
      await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
      await app.waitForGame('window.__game?.totalFrames > 5', 'the game to run', 60_000)
      const early = await app.eval(`window.__foliage.songs.getState().songs['${path}'].rendering`)
      const silent = await app.gameEval(`${position} === null`)
      await app.waitForGame(`${position} !== null && ${music}.rms > -50`, 'the music to come in by itself', 60_000)
      const seconds = await app.gameEval("[...window.__game.soundSystem.engine.voices].find((v) => v.sound.song).sound.duration")
      await app.call('tool:play_game', { mode: 'stop' })
      return { early, silent, seconds }
    }
    await app.eval(`window.__foliage.scene.getState().commit('Music', d => ({ ...d, environment: { ...d.environment, sound: { ...d.environment.sound, music: '${path}' } } }))`)
    const first = await play(MILL_SONG)
    expect(first.early && first.silent, 'Play came too late to show anything: ' + JSON.stringify(first))
    // 8 bars of 4 beats: at another tempo the song has another length.
    const second = await play({ ...MILL_SONG, tempo: 144 })
    expect(Math.abs(first.seconds - (32 * 60) / 108) < 0.05 && Math.abs(second.seconds - (32 * 60) / 144) < 0.05, 'The old version was heard: ' + JSON.stringify([first, second]))
  },
}
