/** What the guide shows works as it is shown: its examples run, say nothing is wrong, and its lists are complete. */
import { expect, it } from 'vitest'
import { supply } from '@shared/program/code'
import { makeDsp } from '@shared/program/dsp'
import { readFrame } from '@shared/program/frame'
import { EXAMPLE_SONG, EXAMPLE_SOUND, soundAsCodeReference, soundHelpersReference, soundRecordingsReference } from '@shared/program/guide'
import { RECORDINGS } from '@shared/program/recordings'
import { songTimes, validateProgramSong, type ProgramSong } from '@shared/program/song'
import { validateSound } from '@shared/sound/format'
import { runHere } from './program-here'
import { planRuns } from '@shared/program/frame'

/** Something for every recording: its audio lives with the editor. */
const shelf = {
  length: () => 60 * 48000,
  take: ({ from, to }: { from: number; to: number }) => ({ left: Int16Array.from({ length: to - from }, (_, i) => Math.round(9000 * Math.sin(i / 9) * Math.exp(-i / 6000))), scale: 1 / 32768 }),
}
const run = async ({ path, song, code }: { path: string; song: { code: string }; code: string }) => {
  const frame = readFrame(path, supply({ format: path.includes('.sound.') ? 'foliage.sound' : 'foliage.song', version: 1, ...song }, { [song.code]: code }, () => 'x'))
  return Promise.all(planRuns(frame).map((r) => runHere(r.job, shelf as never)))
}
const loudest = (parts: { channels: Float32Array[] }[]): number => parts.reduce((sum, p) => sum + p.channels[0]!.reduce((m, v) => Math.max(m, Math.abs(v)), 0), 0)

it('makes the song it shows', async () => {
  const checked = validateProgramSong({ format: 'foliage.song', version: 1, ...EXAMPLE_SONG.song })
  expect(checked).toMatchObject({ ok: true, warnings: [] })
  const [made] = await run(EXAMPLE_SONG)
  expect(made!.parts.map((p) => p.name)).toEqual(['reed', 'bass', 'hull', 'water'])
  expect(made!.master).toBe(true)
  expect([made!.faults, made!.notes]).toEqual([[], []])
  expect(made!.parts[0]!.channels[0]!.length / 48000).toBeCloseTo(songTimes((checked as { doc: ProgramSong }).doc).seconds!, 3)
  for (const part of made!.parts) expect(loudest([part]), part.name).toBeGreaterThan(0.01)
}, 60_000)

it('makes the effect it shows, every take another', async () => {
  expect(validateSound({ format: 'foliage.sound', version: 1, ...EXAMPLE_SOUND.song })).toMatchObject({ ok: true, warnings: [] })
  const takes = await run(EXAMPLE_SOUND)
  expect(takes).toHaveLength(5)
  for (const made of takes) expect([made.parts.map((p) => p.name), made.faults]).toEqual([['thud', 'crack', 'rattle'], []])
  expect(new Set(takes.map((t) => t.parts[0]!.channels[0]!.slice(0, 2000).join())).size).toBe(5)
}, 60_000)

it('has the motor of the helpers go round', async () => {
  const text = soundHelpersReference()
  const song = JSON.parse(/```json\n([^]*?)```/.exec(text)![1]!)
  const steps = await run({ path: 'sounds/motor.sound.json', song, code: /```js\n([^]*?)```/.exec(text)![1]! })
  expect(steps).toHaveLength(6)
  for (const made of steps) expect(made.faults).toEqual([])
})

it('is short, and names everything there is', () => {
  const first = soundAsCodeReference()
  // 10,000 since it says how to keep struck sounds in tune and a strange sound fresh, and what a person can change at one moment.
  expect(first.length).toBeLessThan(10_000)
  const all = `${first}\n${soundHelpersReference()}`
  for (const name of Object.keys(makeDsp(48000, Math.random))) {
    expect(first, name).toMatch(new RegExp(`\\b${name}\\b`))
    expect(soundHelpersReference(), name).toContain(name)
  }
  expect(all).not.toMatch(/undefined|\[object/)
  for (const name of Object.keys(RECORDINGS)) expect(soundRecordingsReference()).toContain(`\n${name} | `)
})
