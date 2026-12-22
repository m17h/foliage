/**
 * Words written in game code: which strings are words, templates with named
 * holes, text between HTML tags, writing them back, and the Play build
 * reading them live (the running code says the same until they change).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as esbuild from 'esbuild'
import { LiveTable } from '../../runtime/live'
import { runtimeValue, type LiveNumber, type LiveValue } from '@shared/live-numbers/format'
import { matchWords, missingHoles, swapWords, unescapeText, wordsCode, wordsPattern } from '@shared/live-numbers/words'
import { scanLiveNumbers, type ScannedNumber } from './scan'
import { gameValueOf, liveShape, transformLiveNumbers } from './transform'
import { rewriteLiveNumber } from './write'

const scan = (text: string, file = 'behaviors/Cat.ts') => scanLiveNumbers(text, file)
const wordsOf = (text: string, file?: string) => scan(text, file).numbers.filter((n) => n.words)
const saidIn = (text: string) => wordsOf(text).sort((a, b) => a.start - b.start).map((n) => n.value)

const write = (text: string, n: ScannedNumber | LiveNumber, value: LiveValue) =>
  rewriteLiveNumber(text, { file: n.file, anchor: n.anchor, kind: n.kind, expect: n.value, value, label: n.label, section: n.section })

describe('colors in styling text', () => {
  const colors = (text: string) => scan(text).numbers.filter((n) => n.css)
  const css = 'const STYLE = `\n.scrap { background: #fbf3e1; box-shadow: 0 0 ${size}px #0008, 0 0 0 2px #2B2342 }\n.scrap.loud::after { border-color: #fff }`'

  it('are found with their property and the rule or tag they are in', () => {
    expect(colors(`${css}\nel.innerHTML = '<b class="big red" style="color:#f00">hi there</b><path fill="#0f0"/>'\nel.style.boxShadow = '0 0 8px #ffaa00'`).map((n) => [n.label, n.raw, n.value])).toEqual([
      ['Scrap background', '#fbf3e1', '#fbf3e1'],
      ['Scrap shadow', '#2B2342', '#2b2342'],
      ['Scrap loud added shape border', '#fff', '#ffffff'],
      ['Big red text color', '#f00', '#ff0000'],
      ['Fill', '#0f0', '#00ff00'],
      ['Shadow', '#ffaa00', '#ffaa00'],
    ])
  })

  it('leaves alone what only looks like one', () => {
    expect(colors("open('page.html#abc'); say('room #123'); q('#fade .x')\nconst s = '#add { left: 0 }'")).toEqual([])
  })

  it('writes just that color, and the game reads it live', () => {
    const [, shadow] = colors(css)
    const written = write(css, shadow!, '#ffffff')
    expect(written.ok && written.text).toBe(css.replace('#2B2342', '#FFFFFF'))
    const { game, scan: s } = play(`return { a: () => { const parts = [1, 'color:#123456;border:1px solid #abc']; return parts[1] }, b: (n) => \`x{left:\${n}px;color:#123456}\`, c: () => 'color:#123456'.toUpperCase() }`)
    expect([game.a!(), game.b!(2), game.c!()]).toEqual(['color:#123456;border:1px solid #abc', 'x{left:2px;color:#123456}', 'COLOR:#123456'])
    for (const n of s.numbers.filter((x) => x.css && !x.still)) (globalThis as { __foliageLive?: LiveTable }).__foliageLive!.set(n.id, '#ff0000')
    expect([game.a!(), game.b!(2), game.c!()]).toEqual(['color:#ff0000;border:1px solid #ff0000', 'x{left:2px;color:#ff0000}', 'COLOR:#123456'])
  })
})

describe('finding words', () => {
  it('finds what people read, wherever it is written', () => {
    expect(
      saidIn(`
        const LINES = { cat: ['i brought a hat for the hat', 'no', 'mrrp?'], dog: ["it's wet"] }
        export function start(say, el, ctx, n, keys) {
          say(cat, 'not the hat!!')
          el.textContent = n > 3 ? 'At the surface' : \`\${Math.round(n)} m down\`
          ctx.fillText('SALVAGE', 0, 0)
          state.tip = \`Steer with \${keys.move}.\`
          return 'Seven things, left behind.'
        }`),
    ).toEqual(['i brought a hat for the hat', 'no', 'mrrp?', "it's wet", 'not the hat!!', 'At the surface', '{n} m down', 'SALVAGE', 'Steer with {move}.', 'Seven things, left behind.'])
  })

  it('finds a word with its count, also when code adds the count', () => {
    expect(saidIn("data.set('stamps', 'Stamps   ' + got + ' / ' + all)\ndata.set('notes', song.length ? song.join() : 'Bells   0 / 3')\nel.style.border = 'Solid ' + w\nif (name === 'Door 2') open(find('Door 3'))")).toEqual(['Stamps   ', 'Bells   0 / 3'])
  })

  it('leaves out ids, styles, paths, shaders, developer messages and things looked up by name', () => {
    expect(
      saidIn(`
        import x from './some file here'
        el.className = 'scrap loud big'
        el.style.font = '700 20px Inter'
        el.style.transition = 'opacity 0.3s ease-in'
        box.cssText = 'position:absolute;left:0;top:0'
        const FONT = 'Comic Sans MS'
        const STYLE = 'color:red; top:0; left:0;'
        console.warn('the door is not here')
        if (!a) throw new Error('No door in this scene')
        reject('the file is not there')
        world.find('The big door').open()
        sound.play('door creaks open')
        if (name === 'The big door') go()
        switch (name) { case 'The other door': break }
        const frag = 'void main() { gl_FragColor = vec4(1.0); }'
        const mode = 'walk run'
        game.spawn('assets/objects/small crate')
        say(cat, 'meow meow', 1, 'loud')
        const o = { 'a key with spaces': 1, kind: 'big red one' }`),
    ).toEqual(['meow meow'])
  })

  it('takes one word next to words, but not a name the file looks up', () => {
    expect(saidIn(`const MENU = ['New game', 'Continue', 'Options']; const pick = (s) => s === 'Options'`)).toEqual(['New game', 'Continue'])
    expect(saidIn(`const A = ['Idle', 'Walk', 'Run']`)).toEqual([])
  })

  it('reads the text between HTML tags, not the tags', () => {
    const found = wordsOf('el.innerHTML = `<div class="big card" style="color:${c}"><b>Game over</b> You found ${n} &amp; kept ${kept.length}<style>.a b{top:0}</style></div>`')
    expect(found.map((n) => n.value)).toEqual(['Game over', 'You found {n} & kept {length}'])
    expect(found.every((n) => n.html)).toBe(true)
  })

  it('names the holes simply, and tells two of the same name apart', () => {
    const [n] = wordsOf('say(`${a.count} of ${b.count}, ${left().toFixed(1)}s left, ${a.count} again`)')
    expect(n!.value).toBe('{count} of {count 2}, {left}s left, {count} again')
    expect(n!.holes!.map((h) => h.code)).toEqual(['a.count', 'b.count', 'left().toFixed(1)', 'a.count'])
  })

  it('never moves the anchors of the values there were before', () => {
    const text = `const A = { title: 'Level 1', speed: 4, words: 'a few words here' }\nel.textContent = 'Game over'`
    expect(scan(text).numbers.filter((n) => !n.anchor.includes('@w')).map((n) => n.anchor)).toEqual(['A.title@t0', 'A.speed@n0', '=el.textContent@t0'])
  })

  it('says which function a value is in', () => {
    const found = scan(`export function sayHello() { say('hello there, you') }\nconst hoist = (dt) => { y += 3.5 * dt }`).numbers
    expect(found.map((n) => n.place)).toEqual(['Say hello', 'Hoist'])
  })
})

describe('writing words back', () => {
  it('keeps the quotes and the code of the holes', () => {
    const text = "say(cat, 'i brought a hat')\nsay(cat, `Steer with ${keys.move ?? 'WASD'}. ${n} left`)\n"
    const [a, b] = wordsOf(text)
    const one = write(text, a!, "it's a `hat`")
    expect(one.ok && one.text).toBe(text.replace("'i brought a hat'", "'it\\'s a `hat`'"))
    const two = write(text, b!, `{n} left! Use {move}: a \`tick\` and \${this}`)
    expect(two.ok && two.text.split('\n')[1]).toBe("say(cat, `${n} left! Use ${keys.move ?? 'WASD'}: a \\`tick\\` and \\${this}`)")
    expect(two.ok && two.number.value).toBe('{n} left! Use {move}: a `tick` and ${this}')
  })

  it('writes HTML text as text', () => {
    const text = `el.innerHTML = '<b>Game over</b>'`
    const done = write(text, wordsOf(text)[0]!, `You & me <3 it's`)
    expect(done.ok && done.text).toBe(`el.innerHTML = '<b>You &amp; me &lt;3 it\\'s</b>'`)
    expect(done.ok && done.number.value).toBe(`You & me <3 it's`)
  })

  it('words that become one short word can be changed again', () => {
    const text = `el.innerText = x\nsay(cat, 'come here now')\ntell(cat, 'and then this one')`
    const first = write(text, wordsOf(text)[0]!, 'go')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(wordsOf(first.text).map((n) => n.value)).toEqual(['go', 'and then this one'])
    const again = write(first.text, wordsOf(first.text)[0]!, 'come back here')
    expect(again.ok && again.text).toContain("'come back here'")
  })

  it('refuses when the words changed meanwhile', () => {
    const text = `say(cat, 'come here now')`
    const [n] = wordsOf(text)
    const result = write(text.replace('come here', 'go away'), n!, 'x y z')
    expect(result.ok).toBe(false)
  })
})

// --- live --------------------------------------------------------------------------------------------

afterEach(() => {
  delete (globalThis as { __foliageLive?: unknown }).__foliageLive
})

const GAME = `
function say(x) { return x }
const el = {}
return {
  tip: (keys, n) => say(\`Steer with \${keys.move}. \${n > 1 ? \`\${n} left\` : 'only one left'}\`),
  html: (n) => { el.innerHTML = \`
    <div class="card">
      <b>Found \${n} of 7</b>
      <i>Press any key</i>
    </div>\`; return el.innerHTML },
  quoted: (n) => { el.innerHTML = '<b class="x">Game over</b> ' + n + '<i>Try again?</i>'; return el.innerHTML },
  name: (i) => { const names = ['The first one', 'The second one']; return names[i] },
  order: () => { const log = []; const f = (x) => { log.push(x); return x }; say(\`one \${f(1)} and \${f(2)} here\`); return log },
}`

function play(text: string) {
  const s = scanLiveNumbers(text, 'game.js')
  const built = transformLiveNumbers(text, s)!
  const table = new LiveTable()
  ;(globalThis as { __foliageLive?: LiveTable }).__foliageLive = table
  const make = new Function(built.code) as () => Record<string, (...args: never[]) => unknown>
  const of = (value: string) => s.numbers.find((n) => n.value === value)!
  return { game: make() as Record<string, (...args: unknown[]) => unknown>, set: (value: string, next: string) => table.set(of(value).id, runtimeValue(of(value), next)), built, scan: s }
}

describe('words in the running game', () => {
  it('says exactly what the code said, until the words change', () => {
    const plain = new Function(GAME)() as Record<string, (...args: unknown[]) => unknown>
    const { game, set, built } = play(GAME)
    for (const [name, args] of [['tip', [{ move: 'WASD' }, 3]], ['tip', [{ move: 'WASD' }, 1]], ['html', [4]], ['quoted', [2]], ['name', [1]], ['order', []]] as const) {
      expect(game[name]!(...args)).toEqual(plain[name]!(...args))
    }
    // No line moves.
    expect(built.code.split('\n').findIndex((l) => l.includes('class="card"'))).toBe(GAME.split('\n').findIndex((l) => l.includes('class="card"')))

    set('Steer with {move}. {n}', 'x')
    set('Found {n} of 7', '{n} & counting')
    set('Try again?', 'Once <more>?')
    set('The second one', 'Number two')
    set('only one left', 'the last one')
    expect(game.html!(4)).toContain('<b>4 &amp; counting</b>')
    expect(game.quoted!(2)).toBe('<b class="x">Game over</b> 2<i>Once &lt;more&gt;?</i>')
    expect(game.name!(1)).toBe('Number two')
  })

  it('moves and leaves out holes live', () => {
    const { game, set, scan: s } = play('return { tip: (keys, n) => say(`Steer with ${keys.move}, ${n} left`) }\nfunction say(x) { return x }')
    expect(s.numbers[0]!.value).toBe('Steer with {move}, {n} left')
    set('Steer with {move}, {n} left', '{n}: use {move} ($&, {nothing})')
    expect(game.tip!({ move: 'WASD' }, 3)).toBe('3: use WASD ($&, {nothing})')
  })

  it('a build with only other words has the same shape (the game keeps running)', async () => {
    const bundle = async (text: string) => {
      const t = transformLiveNumbers(text, scanLiveNumbers(text, 'game.js'))!
      return liveShape(Buffer.from((await esbuild.transform(t.code, { loader: 'js' })).code))
    }
    const text = 'export const f = (n) => say(`You have ${n} left, "friend"`)\nexport const g = () => say(\'hello out there\')'
    const same = await bundle(text)
    expect(await bundle(text.replace('left', 'to go')).then((s) => s === same)).toBe(true)
    expect(await bundle(text.replace('hello out', 'goodbye you')).then((s) => s === same)).toBe(true)
    expect(await bundle(text.replace('${n}', '${n + 1}')).then((s) => s === same)).toBe(false)
  })

  it('a build knows its words as the game reads them', () => {
    const [n] = wordsOf('say(`Steer with ${keys.move}.`)')
    expect(gameValueOf(n!)).toBe('Steer with \u00010\u0001.')
    expect(gameValueOf(n!)).toBe(runtimeValue(n!, n!.value))
  })

  it('every demo still builds, with its words live', async () => {
    const root = join(import.meta.dirname, '../../demos')
    let words = 0
    for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.ts$/.test(path) || /\.d\.ts$|node_modules/.test(path)) continue
      const text = readFileSync(join(root, path), 'utf8')
      const s = scanLiveNumbers(text, path.replaceAll('\\', '/'))
      expect(s.error, path).toBeUndefined()
      const found = s.numbers.filter((n) => n.words)
      words += found.length
      // Each can be written back as it is: the same code.
      for (const n of found) if (!/\\u|\\x|[\r\n]/.test(n.raw)) expect(wordsCode(n, String(n.value)).replace(/\\(['"`$])/g, '$1'), `${path} ${n.anchor}`).toBe(n.raw.replace(/\\(['"`$])/g, '$1'))
      const t = transformLiveNumbers(text, s)
      if (t) await esbuild.transform(t.code, { loader: 'ts' })
    }
    expect(words).toBeGreaterThan(100)
  })
})

describe('words on the screen', () => {
  const holes = [{ name: 'move', code: 'keys.move' }, { name: 'n', code: 'n' }]
  const items = [
    { value: 'Steer with {move}.', holes },
    { value: '{move}: {n}', holes },
    { value: 'Seven things, left behind.' },
    { value: 'Game over' },
    { value: 'over' },
    { value: 'Try again?' },
  ]

  it('finds the words that say what is shown', () => {
    expect(matchWords('Steer with WASD.', items)).toEqual([items[0]])
    expect(matchWords('SEVEN  things,\nleft behind.', items)).toEqual([items[2]])
    // Nothing but holes and a colon: it could be anything.
    expect(matchWords('W: 3', items)).toEqual([])
    expect(matchWords('Something else', items)).toEqual([])
  })

  it('finds the several pieces a card is made of, in order', () => {
    expect(matchWords('Try again? Game over', items)).toEqual([items[5], items[3]])
  })

  it('changes shown words, keeping what fills the holes', () => {
    const from = wordsPattern({ holes }, 'Steer with {move}, {n} left.')
    expect(swapWords('Steer with WASD, 3 left.', from, wordsPattern({ holes }, '{n} left: {move}'))).toBe('3 left: WASD')
    expect(swapWords('Something else', from, 'x')).toBeNull()
    expect(swapWords('> Game over <', 'Game over', 'The $& end')).toBe('> The $& end <')
  })

  it('says which values a new text leaves out', () => {
    expect(missingHoles('Steer.', holes)).toEqual(['move', 'n'])
    expect(missingHoles('{n} {move}', holes)).toEqual([])
  })

  it('reads escapes as the game does', () => {
    expect(unescapeText(String.raw`it\'s \"a\" A\n\x42`)).toBe('it\'s "a" A\nB')
  })
})
