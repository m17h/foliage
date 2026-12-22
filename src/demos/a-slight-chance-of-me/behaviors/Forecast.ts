import * as THREE from 'three'
import { defineBehavior, fire, remember, remembered, setCheckpoint } from 'engine'
import { clamp, pick } from '../lib/world'
import { folk, storm, wish } from '../lib/town'
import { speech, type Box } from '../lib/speech'
import { LINES } from '../lib/lines'

const DROP =
  '<svg viewBox="0 0 32 32"><path d="M16 4C22 13 25 17 25 21a9 9 0 0 1-18 0C7 17 10 13 16 4z" fill="#3f9fc4" stroke="#2b2342" stroke-width="2.6"/></svg>'
const BOLT =
  '<svg viewBox="0 0 32 32"><path d="M18 3L7 18h7l-3 11L25 13h-8l4-10z" fill="#fff" stroke="#2b2342" stroke-width="2.6" stroke-linejoin="round"/></svg>'
const CUP =
  '<svg viewBox="0 0 32 32"><path d="M5 12h17v8a7 7 0 0 1-7 7h-3a7 7 0 0 1-7-7z" fill="#7d4a2a" stroke="#2b2342" stroke-width="2.6"/><path d="M22 14h3a3 3 0 0 1 0 7h-3M10 8q-2-2 0-5M16 8q-2-2 0-5" fill="none" stroke="#2b2342" stroke-width="2.6" stroke-linecap="round"/></svg>'
const ICONS: Record<string, string> = { rain: DROP, zap: BOLT, coffee: CUP }
const WHY: Record<string, string> = { zapped: 're: being struck', fire: 're: my house, on fire', wet: 're: it was DRY' }

let hushed = false // the music stopped with the lamp, perhaps in an earlier try

export default defineBehavior({
  name: 'Forecast',
  description: 'Runs the day: which wishes are on the note, how big the storm may get, complaints and the fan, the lamp going out, and the endings.',
  params: {
    pages: {
      type: 'list',
      label: 'Note headings',
      itemLabel: 'Page',
      item: { type: 'string', default: 'to do' },
      default: ['dear weather,', 'also, weather:', 'BIG jobs', 'HELP'],
    },
    capPerWish: { type: 'number', default: 0.45, min: 0, max: 2, step: 0.05, unit: 'cm', label: 'Room to grow per wish' },
    maxComplaints: { type: 'number', default: 5, min: 1, max: 5, step: 1, label: 'Complaints until the fan' },
    fanFor: { type: 'number', default: 12, min: 2, max: 40, step: 1, unit: 's', label: 'Fan runs for' },
    lastPage: { type: 'number', default: 4, min: 1, max: 9, step: 1, label: 'Lamp goes out on page' },
    partyFor: { type: 'number', default: 7, min: 1, max: 20, step: 0.5, unit: 's', label: 'Party before the ending' },
    fanWarning: { type: 'string', default: 'right. fetch the FAN', label: 'On the letters when there are too many' },
    note: { type: 'string', default: 'hide behind the mug!', label: 'On the note when the fan is on' },
    thanks: { type: 'string', default: 'THANK YOU. never change. (or do)', label: 'On the note at the end' },
  },
  setup({ entity, params, game }) {
    let chapter = -1
    let dark = false
    let over = false
    let party = false
    let lost = false
    let complaints = 0
    let total = 0
    let granted = 0
    let biggest = 0
    let fan = 0
    let turning = 0
    let clock = 0
    let began = false
    let first = 1
    let flip = 1
    let shown = ''
    let last = ''
    let lastSize = -1
    const talk = speech(game)
    const wishes = () => game.findByBehavior('Wish').map((e) => wish(e)!)
    const state = () => (game.findByBehavior('GameRules')[0]?.get('GameRules') as unknown as { state: string } | null)?.state ?? 'playing'
    const people = () => game.findByBehavior('TinyPerson')
    /** Continue (and a storm that evaporated) comes back to here. */
    const keep = () => {
      const s = storm(game)
      if (!s) return
      remember(game, entity, { clock, total, biggest })
      setCheckpoint(game, new THREE.Vector3(s.x, s.y, s.z))
    }
    /** The day so far: wishes granted earlier stay granted, and the note opens on the first page with something left to do. */
    const restore = () => {
      for (const e of game.findByBehavior('Wish')) {
        if (!remembered(game, e)) continue
        wish(e)!.settle()
        granted++
      }
      const day = remembered(game, entity) as { clock: number; total: number; biggest: number } | undefined
      if (day) ({ clock, total, biggest } = day)
      const s = storm(game)
      s?.setCap(s.cap + granted * params.capPerWish)
      if (granted) s?.grow(1)
      const left = wishes().filter((w) => !w.done)
      return left.length ? Math.min(...left.map((w) => w.chapter)) : params.lastPage
    }
    const open = (n: number) => {
      chapter = n
      turning = 0
      game.events.emit('chapter', n)
      game.sound.play('sounds/page.sound.json')
      if (n === params.lastPage) {
        game.events.emit('lamp-out')
        game.music.stop(1.5)
        hushed = true
        game.after(1.7, () => {
          dark = true
          let i = 0
          for (const p of people())
            game.after(0.4 + i++ * 0.45, () => {
              if (dark && Math.random() < 0.6) folk(p)?.say(pick(LINES.dark), 2.2)
            })
        })
      }
    }
    game.events.on('wish-done', ({ id }: { id: string }) => {
      granted++
      const s = storm(game)
      s?.setCap(s.cap + params.capPerWish)
      const done = game.getEntity(id)
      if (done) remember(game, done)
      keep()
      if (chapter === params.lastPage) {
        dark = false
        over = true
        party = true
        game.events.emit('lamp-on')
        game.after(1.6, () => storm(game)?.glideTo(-1, 4.5))
        game.after(0.9, () => {
          hushed = false
          game.music.play('music/forecast.song.json', { fade: 0.6 })
        })
        people().forEach((p, i) => {
          folk(p)?.cheer(params.partyFor + 3)
          game.after(0.8 + i * 0.6, () => folk(p)?.say(pick(LINES.joy), 2.4))
        })
        for (let i = 0; i < 6; i++)
          game.after(0.6 + i * 0.8, () =>
            game.effects.spawn('effects/confetti.effect.json', new THREE.Vector3((Math.random() - 0.5) * 14, 5, (Math.random() - 0.5) * 9)),
          )
        game.after(params.partyFor, () => {
          stats()
          game.events.emit('sun-returned')
          game.save.clear() // the day is over: the next one starts fresh
        })
      }
    })
    game.events.on('complaint', (e: { who: string; why: string }) => {
      if (over || fan > 0 || complaints >= params.maxComplaints || state() !== 'playing') return
      complaints++
      total++
      post?.(WHY[e.why] ?? 're: you')
      game.sound.play('sounds/letter.sound.json')
      if (complaints >= params.maxComplaints)
        game.after(1.4, () => {
          if (over) return
          fan = params.fanFor
          game.events.emit('fan', true)
        })
    })
    const stats = () => {
      const m = Math.floor(clock / 60)
      const s = Math.floor(clock % 60)
      for (const [k, v] of Object.entries({
        took: `${m}:${String(s).padStart(2, '0')}`,
        letters: total,
        biggest: biggest.toFixed(1),
        granted,
        mood:
          total === 0
            ? 'not one letter. suspicious.'
            : total < 4
              ? 'they are mostly fine about it'
              : total < 9
                ? 'the post office is busy'
                : 'they have named a disaster after you',
      }))
        game.screens.data.set(k, v)
    }
    game.events.on('evaporated', () => {
      over = true
      stats()
      game.after(1.5, () => fire(game, entity, 'dried-out'))
    })

    // --- the bits of paper on the screen
    let post: ((why: string) => void) | null = null
    let note: ((dt: number) => void) | null = null
    let rule: ((dt: number) => void) | null = null
    const boxOf = (el: HTMLElement): Box => {
      const at = el.getBoundingClientRect()
      const all = game.ui.getBoundingClientRect()
      return { left: at.left - all.left, top: at.top - all.top, right: at.right - all.left, bottom: at.bottom - all.top }
    }
    const FONT = `<style>@font-face{font-family:Scribble;src:url(${game.url('assets/fonts/gaegu-700-normal.ttf')});font-weight:700}</style>`
    // Loaded behind the title card, so the papers are there the moment they show.
    for (const file of [game.url('assets/ui/sticky.png'), game.url('assets/ui/ruler.png'), game.url('assets/ui/env.png')]) new Image().src = file
    game.screens.widget('note', (el) => {
      el.style.cssText += ';position:relative;pointer-events:none'
      el.innerHTML = `${FONT}<div data-n style="width:31vh;height:31vh;background:url(${game.url('assets/ui/sticky.png')}) center/100% 100%;transform-origin:20% 0;box-sizing:border-box;padding:3.1vh 3vh 0 3.2vh;font:700 2.75vh/1.05 Scribble,cursive;color:#2b2342;text-align:left"><div data-h style="font-size:3.1vh;margin-bottom:.9vh"></div><div data-l></div></div>`
      const box = el.querySelector('[data-n]') as HTMLElement
      const h = el.querySelector('[data-h]') as HTMLElement
      const list = el.querySelector('[data-l]') as HTMLElement
      last = ''
      note = (dt) => {
        const mine = wishes().filter((w) => w.chapter === chapter)
        const blow = fan > 0
        const key = party ? 'party' : blow ? 'fan' : `${chapter}|${mine.map((w) => `${w.title}${w.done ? 1 : 0}`).join('|')}`
        const page = party ? 'party' : blow ? 'fan' : String(chapter)
        if (key !== last) {
          if (page !== shown) {
            flip = 0
            shown = page
          }
          last = key
          h.textContent = party ? 'dear weather,' : blow ? 'THE FAN' : (params.pages[chapter - 1] ?? '')
          list.innerHTML = ''
          // A long page is written smaller.
          const tight = mine.length > 3
          list.style.fontSize = tight ? '2.35vh' : ''
          if (blow || party) {
            const d = document.createElement('div')
            d.textContent = party ? params.thanks : params.note
            d.style.fontSize = '3.4vh'
            list.append(d)
          } else
            for (const w of mine) {
              const row = document.createElement('div')
              const ic = document.createElement('span')
              const t = document.createElement('span')
              row.style.cssText = `display:flex;gap:1vh;align-items:center;margin-bottom:${tight ? 0.6 : 1}vh;opacity:${w.done ? 0.5 : 1}`
              ic.style.cssText = `flex:none;width:${tight ? 3 : 3.7}vh;height:${tight ? 3 : 3.7}vh`
              ic.innerHTML = ICONS[w.kind] ?? ''
              t.textContent = w.title
              t.style.cssText = w.done ? 'text-decoration:line-through;text-decoration-thickness:.35vh' : ''
              row.append(ic, t)
              list.append(row)
            }
        }
        flip = Math.min(1, flip + dt * 2.2)
        const e = 1 - Math.pow(1 - flip, 3)
        box.style.transform = `rotate(${-3 + (1 - e) * -28 + Math.sin(game.time.elapsed * (blow ? 30 : 0.9)) * (blow ? 2.5 : 0.5)}deg) scale(${0.6 + e * 0.4 + Math.sin(e * Math.PI) * 0.08})`
        box.style.opacity = chapter < 1 ? '0' : String(Math.min(1, flip * 4))
        talk.paper(box, chapter < 1 ? null : boxOf(box))
      }
      note(0)
      return () => {
        talk.paper(box, null)
        note = null
      }
    })
    game.screens.widget('ruler', (el) => {
      el.style.cssText += ';position:relative;pointer-events:none'
      // 0 sits at 40/1400 and 10 at 1360/1400 of the picture.
      el.innerHTML = `${FONT}<div style="position:relative;width:64vh;height:6.9vh;background:url(${game.url('assets/ui/ruler.png')}) center/100% 100%;filter:drop-shadow(0 .5vh .6vh #0c082077)">
        <div data-room style="position:absolute;top:5%;height:36%;background:repeating-linear-gradient(115deg,#2b234266 0 .35vh,#0000 .35vh 1vh);right:.6vh;border-left:.35vh solid #d8573f"></div>
        <div data-low style="position:absolute;left:.4vh;top:5%;height:36%;width:7%;background:#e2614a99;border-radius:.6vh 0 0 0"></div>
        <svg data-me viewBox="0 0 60 44" style="position:absolute;width:7.6vh;height:5.6vh;bottom:72%;overflow:visible;transform-origin:50% 100%"><g stroke="#2b2342" stroke-width="3"><path data-body d="M14 38a11 11 0 0 1-1-21 13 13 0 0 1 24-6 11 11 0 0 1 12 9 9 9 0 0 1-2 18z" fill="#fbf7ff"/><path d="M26 40h8l-4 8z" fill="#2b2342"/></g><circle cx="24" cy="24" r="2.6" fill="#2b2342"/><circle cx="37" cy="24" r="2.6" fill="#2b2342"/><path data-mouth d="M27 29q3.5 4 7 0" stroke="#2b2342" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>
        <div data-cm style="position:absolute;bottom:172%;padding:.35vh 1.1vh .45vh;background:#fbf3e1;border-radius:1vh;box-shadow:0 .25vh 0 #2b234244,0 .4vh 1vh #0c082055;font:700 2.7vh/1 Scribble,cursive;color:#2b2342;white-space:nowrap;transform:translateX(-50%)"></div></div>`
      const q = (s: string) => el.querySelector(s) as HTMLElement
      const me = q('[data-me]')
      const body = q('[data-body]')
      const cm = q('[data-cm]')
      const room = q('[data-room]')
      const mouth = q('[data-mouth]')
      const at = (v: number) => (40 + clamp(v, 0, 10) * 132) / 14
      let bump = 0
      rule = (dt) => {
        const s = storm(game)
        if (!s) return
        const low = s.size < 1.35
        const t = game.time.elapsed
        const d = lastSize < 0 ? 0 : s.size - lastSize
        lastSize = s.size
        bump = Math.max(clamp(Math.abs(d) * 4, 0, 0.25), bump - dt * 0.7)
        me.style.left = `calc(${at(s.size)}% - 3.8vh)`
        me.style.transform = `translateY(${low ? Math.sin(t * 22) * 0.25 : 0}vh) scale(${0.78 + s.size * 0.05 + bump}) rotate(${clamp(d * 160, -14, 14)}deg)`
        body.setAttribute('fill', s.coffee > 0.45 ? '#b98a64' : low ? '#ffb3a3' : s.size > 4.5 ? '#aaa2d6' : '#fbf7ff')
        mouth.setAttribute('d', low ? 'M27 32q3.5-4 7 0' : 'M27 29q3.5 4 7 0')
        cm.style.left = `${at(s.size)}%`
        cm.textContent = low ? 'drink something!' : s.size >= s.cap - 0.06 ? 'full!' : `${s.size.toFixed(1)} cm`
        room.style.left = `${at(s.cap)}%`
        const b = boxOf(el)
        talk.paper(el, { ...b, top: b.top - (b.bottom - b.top) * 1.35 })
      }
      rule(0)
      return () => {
        talk.paper(el, null)
        rule = null
      }
    })
    // Complaints: a card that is only there while there is something on it.
    game.screens.widget('letters', (el) => {
      el.style.cssText += ';position:relative;pointer-events:none'
      const n = params.maxComplaints
      el.innerHTML = `${FONT}<div data-card style="padding:1.1vh 1.4vh .9vh;background:#fbf3e1;border-radius:1.4vh 2vh 1.3vh 2.1vh/2vh 1.3vh 2.1vh 1.4vh;box-shadow:0 .3vh 0 #2b234244,0 .6vh 1.7vh #0c082055;transform-origin:80% 0;transition:transform .5s cubic-bezier(.3,1.4,.5,1),opacity .3s"><div style="display:flex;gap:.6vh;justify-content:flex-end">${Array.from({ length: n }, () => `<div style="width:6vh;height:4.5vh;position:relative;background:#2b234212;border-radius:.7vh"><div data-env style="position:absolute;inset:-.3vh;background:url(${game.url('assets/ui/env.png')}) center/100% 100%;opacity:0;transition:transform .45s cubic-bezier(.3,1.5,.5,1),opacity .2s"></div></div>`).join('')}</div><div data-why style="text-align:center;margin-top:.7vh;font:700 2.5vh/1 Scribble,cursive;color:#2b2342"></div></div>`
      const card = el.querySelector('[data-card]') as HTMLElement
      const envs = [...el.querySelectorAll<HTMLElement>('[data-env]')]
      const why = el.querySelector('[data-why]') as HTMLElement
      let until = 0
      let count = -1
      const show = () => {
        if (count !== complaints) {
          count = complaints
          card.style.opacity = count ? '1' : '0'
          card.style.transform = count ? 'rotate(1.2deg)' : 'translateY(-14vh) rotate(8deg)'
          envs.forEach((e, i) => {
            e.style.opacity = i < count ? '1' : '0'
            e.style.transform = i < count ? `rotate(${((i * 37) % 17) - 8}deg)` : 'translateY(-9vh) rotate(40deg)'
          })
        }
        if (game.time.elapsed > until) why.textContent = count >= n ? params.fanWarning : `complaints: ${count}. at ${n}, the fan`
        talk.paper(card, count ? boxOf(card) : null)
      }
      const timer = window.setInterval(show, 100)
      show()
      post = (text) => {
        why.textContent = text
        until = game.time.elapsed + 3.4
        show()
      }
      return () => {
        clearInterval(timer)
        talk.paper(card, null)
        post = null
      }
    })

    // --- one line of help at a time, until it has been done once
    const learned = new Set<string>()
    game.events.on('strike', () => learned.add('zap'))
    let moved = 0
    let grew = 0
    let soaked = 0
    const lesson = (dt: number): string => {
      const s = storm(game)
      if (!s || chapter < 1 || party) return ''
      if (Math.hypot(game.input.move.x, game.input.move.y) > 0.3) moved += dt
      if (s.drinking === 'sea') grew += dt
      if (s.raining) soaked += dt
      if (moved > 0.8) learned.add('move')
      if (grew > 1) learned.add('drink')
      if (soaked > 2) learned.add('rain')
      if (s.size < 1.35) return 'dry'
      if (!learned.has('move')) return 'move'
      let near = 5.5
      let tip = ''
      for (const w of wishes()) {
        if (!w.active) continue
        const d = Math.hypot(w.at.x - s.x, w.at.z - s.z)
        if (d > near) continue
        near = d
        if (w.kind === 'zap') tip = s.size < w.minSize ? 'grow' : learned.has('zap') ? '' : 'zap'
        else if (w.kind === 'coffee') tip = s.coffee < 0.45 ? 'coffee' : ''
        else tip = learned.has('rain') ? '' : 'rain'
      }
      return tip || (!learned.has('drink') && s.size < 2 ? 'drink' : '')
    }

    return {
      update(dt) {
        const playing = state() === 'playing'
        if (!playing) {
          if (state() === 'lost') lost = true
          return
        }
        if (!began) {
          began = true
          if (hushed) {
            hushed = false
            game.music.play('music/forecast.song.json', { fade: 1 })
          }
          chapter = 0
          turning = 0
          first = restore()
        }
        if (lost) {
          // "condense", on the card: the day goes on as it was.
          lost = over = false
          complaints = 0
          storm(game)!.reform()
        }
        if (!over) clock += dt
        biggest = Math.max(biggest, storm(game)?.size ?? 0)
        if (fan > 0) {
          fan -= dt
          if (fan <= 0) {
            complaints = 0
            game.events.emit('fan', false)
            const p = pick(people())
            if (p) folk(p)?.say('ok. we feel better now', 2.6)
          }
        }
        if (over) {
          game.screens.data.set('lesson', '')
          talk.paper(learned, null)
          return
        }
        const help = lesson(dt)
        const H = game.ui.clientHeight
        const W = game.ui.clientWidth
        game.screens.data.set('lesson', help)
        talk.paper(learned, help ? { left: W / 2 - H * 0.36, right: W / 2 + H * 0.36, top: H * 0.72, bottom: H * 0.81 } : null)
        turning += dt
        if (chapter === 0) {
          if (turning > 1.6) open(first)
          return
        }
        const mine = wishes().filter((w) => w.chapter === chapter)
        if (mine.length && mine.every((w) => w.done)) {
          if (turning > 1000) {
            if (turning > 1002.8) open(chapter + 1)
          } else turning = 1000
        } else turning = 1
      },
      lateUpdate(dt) {
        talk.update(dt)
        note?.(dt)
        rule?.(dt)
      },
      get chapter() {
        return chapter
      },
      get dark() {
        return dark
      },
      get playing() {
        return state() === 'playing'
      },
      get complaints() {
        return complaints
      },
      get granted() {
        return granted
      },
      get fan() {
        return fan
      },
      get party() {
        return party
      },
    }
  },
})
