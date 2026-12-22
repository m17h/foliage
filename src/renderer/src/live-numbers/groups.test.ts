import { describe, expect, it } from 'vitest'
import type { LiveNumber, LiveScan } from '@shared/live-numbers/format'
import { scanLiveNumbers } from '../../../main/live-numbers/scan'
import { codeValues, searchValues, usedFiles } from './groups'

const scan = (file: string, code: string, uses?: string[]): LiveScan => ({ ...scanLiveNumbers(code, file), ...(uses ? { uses } : {}) })
const names = (rows: LiveNumber[][]) => rows.map((r) => (r[0]!.words ? `“${r[0]!.value}”` : (r[0]!.vector?.label ?? r[0]!.label)))

const crab = scan(
  'behaviors/Crab.ts',
  `import { TIDES } from '../lib/tides'
const SPEED = 2
const REACH = 3
const PINCH = 4
const SHELL = '#ff8800'
const HEALTH = 10
const NAP = 5
const JUMP = 6
/** How sleepy it is at each hour. */
const HOURS = { dawn: 0.2, noon: 0.5, dusk: 0.8, night: 1 }
export default defineBehavior({
  name: 'Crab',
  params: {},
  setup({ entity, game }) {
    const say = (text: string) => game.ui.toast(text)
    say('The tide is coming in.')
    return {
      update(dt) {
        entity.position.y = Math.sin(game.time * 3) * 0.2
        entity.rotation.y += dt * 1.5
      },
    }
  },
})
`,
  ['lib/tides.ts'],
)
const tides = scan('lib/tides.ts', `export const TIDES = { low: 0.5, high: 3, storm: 6 }\nexport const GREETINGS = ['Hello, little crab.', 'Mind the gulls today.', 'What a lovely shell.']\n`, ['behaviors/Crab.ts'])

describe('the values of a behavior, laid out', () => {
  const values = codeValues('behaviors/Crab.ts', 'Crab', { 'behaviors/Crab.ts': crab, 'lib/tides.ts': tides })

  it('shows the plainest first and keeps every other one in a named group', () => {
    expect(names(values.rows)).toEqual(['Speed', 'Reach', 'Pinch', 'Shell', 'Health', 'Nap'])
    const titles = values.files.map((f) => [f.file, ...f.groups.map((g) => g.title)])
    expect(titles[0]).toEqual(expect.arrayContaining(['behaviors/Crab.ts', 'Hours', 'Every frame', 'Words']))
    expect(titles[1]).toEqual(['lib/tides.ts', 'Tides', 'Greetings'])
    const all = [...values.rows, ...values.files.flatMap((f) => f.groups.flatMap((g) => g.rows))].flat().map((n) => n.id)
    expect(new Set(all).size).toBe(all.length)
    expect(all.length).toBe(crab.numbers.length + tides.numbers.length)
    expect(values.extra).toBe(values.files.reduce((n, f) => n + f.count, 0))
  })

  it('finds values by name, words and the comment beside them', () => {
    expect(names(searchValues(values, 'gulls'))).toEqual(['“Mind the gulls today.”'])
    expect(names(searchValues(values, 'jump'))).toEqual(['Jump'])
    expect(searchValues(values, 'sleepy').length).toBeGreaterThan(0)
    expect(searchValues(values, '  ')).toEqual([])
    expect(searchValues(values, 'zeppelin')).toEqual([])
  })

  it('follows the files it uses once each, also when they use each other', () => {
    expect(usedFiles('behaviors/Crab.ts', { 'behaviors/Crab.ts': crab, 'lib/tides.ts': tides })).toEqual(['lib/tides.ts'])
    expect(codeValues('behaviors/Crab.ts', 'Crab', {}).file).toBeNull()
  })
})
