import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp } from '../lib/world'
import { folk, rainOn, storm, story } from '../lib/town'
import { speech } from '../lib/speech'

const ICON: Record<string, string> = {
  rain: '<path d="M16 4C22 13 25 17 25 21a9 9 0 0 1-18 0C7 17 10 13 16 4z" fill="#3f9fc4" stroke="#2b2342" stroke-width="2.4"/>',
  zap: '<path d="M18 3L7 18h7l-3 11L25 13h-8l4-10z" fill="#fff" stroke="#2b2342" stroke-width="2.4" stroke-linejoin="round"/>',
  coffee:
    '<path d="M5 12h17v8a7 7 0 0 1-7 7h-3a7 7 0 0 1-7-7z" fill="#7d4a2a" stroke="#2b2342" stroke-width="2.4"/><path d="M22 14h3a3 3 0 0 1 0 7h-3M10 8q-2-2 0-5M16 8q-2-2 0-5" fill="none" stroke="#2b2342" stroke-width="2.4" stroke-linecap="round"/>',
}

export default defineBehavior({
  name: 'Wish',
  description: 'Something the islanders need from the weather. Shows a yellow tag, fills up as you rain on it or zap it, then thanks you.',
  params: {
    title: { type: 'string', default: 'Water it', label: 'On the note', description: 'The line on the yellow sticky note.' },
    kind: {
      type: 'select',
      options: [
        { value: 'rain', label: 'Rain' },
        { value: 'zap', label: 'Lightning' },
        { value: 'coffee', label: 'Coffee rain' },
      ],
      default: 'rain',
      label: 'Needs',
    },
    chapter: {
      type: 'number',
      default: 1,
      min: 1,
      max: 9,
      step: 1,
      label: 'Page',
      description: 'Which sticky note it is on. The next page comes when this one is done.',
    },
    amount: {
      type: 'number',
      default: 4,
      min: 0.5,
      max: 30,
      step: 0.5,
      label: 'How much',
      description: 'Seconds of ordinary rain, or number of zaps.',
    },
    radius: { type: 'number', default: 1.2, min: 0.2, max: 8, step: 0.1, unit: 'm', label: 'Target size' },
    minSize: {
      type: 'number',
      default: 0,
      min: 0,
      max: 9,
      step: 0.1,
      unit: 'cm',
      label: 'Storm at least',
      description: 'A smaller storm only tickles it.',
    },
    high: { type: 'number', default: 2.6, min: 0, max: 12, step: 0.1, unit: 'm', label: 'Tag height' },
    owner: { type: 'entity', label: 'Asked by' },
    pleas: { type: 'list', label: 'They ask', itemLabel: 'Line', item: { type: 'string', default: 'please?' }, default: ['please?'] },
    tooSmall: { type: 'string', default: 'bigger!!', label: 'If you are too small' },
    thanks: { type: 'string', default: 'oh! thank you, weather', label: 'They thank you' },
    doneSound: { type: 'sound', default: 'sounds/granted.sound.json', label: 'Granted sound' },
    doneEffect: { type: 'effect', default: 'effects/confetti.effect.json', label: 'Granted effect' },
  },
  setup({ entity, params, game }) {
    let progress = 0
    let done = false
    let before = false
    let shown = 0
    let begged = 2
    let nudge = 0
    let last = -1
    let aside = 0
    const at = new THREE.Vector3()
    const v = new THREE.Vector3()
    const el = game.addUI(
      `<div style="position:absolute;left:0;top:0;pointer-events:none;opacity:0"><svg width="7.4vh" height="7.4vh" viewBox="-10 -10 52 52" style="overflow:visible;display:block;filter:drop-shadow(0 .3vh .5vh #0c0820aa)"><g data-arrow><path d="M16 52L6 38H26z" fill="#f6c945" stroke="#2b2342" stroke-width="2.4" stroke-linejoin="round"/></g><circle cx="16" cy="16" r="23" fill="#f6c945" stroke="#2b2342" stroke-width="2.6"/><circle data-ring cx="16" cy="16" r="19.5" fill="none" stroke="#fff" stroke-width="4.4" stroke-dasharray="0 200" transform="rotate(-90 16 16)" stroke-linecap="round"/>${ICON[params.kind]}</svg></div>`,
    )
    const ring = el.querySelector('[data-ring]') as SVGElement
    const arrow = el.querySelector('[data-arrow]') as SVGElement
    const talk = speech(game)
    const isActive = () => !done && !!story(game)?.playing && (story(game)?.chapter ?? 0) === params.chapter
    const finish = () => {
      if (done) return
      done = true
      progress = 1
      entity.getWorldPosition(at)
      at.y += params.high * 0.6
      if (params.doneEffect) game.effects.spawn(params.doneEffect, at)
      game.sound.play(params.doneSound)
      storm(game)?.cheer()
      game.after(0.5, () => folk(params.owner)?.say(params.thanks, 3.2))
      for (const p of game.findByBehavior('TinyPerson')) {
        p.getWorldPosition(v)
        if (v.distanceTo(at) < 7) folk(p)?.cheer(2.6)
      }
      game.events.emit('wish-done', { id: entity.id })
    }
    game.events.on('strike', (e: { x: number; z: number; size: number; radius: number }) => {
      if (params.kind !== 'zap' || !isActive()) return
      entity.getWorldPosition(at)
      if (Math.hypot(e.x - at.x, e.z - at.z) > params.radius + e.radius) return
      if (e.size < params.minSize) {
        nudge = 1
        folk(params.owner)?.say(params.tooSmall, 2.2)
        return
      }
      progress = Math.min(1, progress + 1 / params.amount)
      nudge = 1
      if (progress > 0.999) finish()
    })
    return {
      update(dt) {
        const active = isActive()
        if (active && params.kind !== 'zap' && !entity.get('Flammable')) {
          entity.getWorldPosition(at)
          const s = storm(game)
          const r = rainOn(game, at.x, at.z, params.radius)
          if (r > 0 && s && (params.kind === 'coffee' ? s.coffee > 0.45 : s.coffee < 0.55)) {
            progress = Math.min(1, progress + (r * dt) / params.amount)
            nudge = Math.max(nudge, 0.15)
          } else if (r > 0 && s && nudge <= 0 && params.kind === 'coffee') {
            nudge = 1
            folk(params.owner)?.say(params.tooSmall, 2.2)
          }
          if (progress >= 1) finish()
        }
        if (active && (begged -= dt) <= 0 && params.pleas.length) {
          begged = 9 + Math.random() * 7
          folk(params.owner)?.say(params.pleas[Math.floor(Math.random() * params.pleas.length)]!, 3)
        }
        nudge = Math.max(0, nudge - dt * 2.2)
      },
      lateUpdate(dt) {
        const active = isActive()
        shown = THREE.MathUtils.damp(shown, active ? 1 : 0, 9, dt)
        if (shown < 0.02) {
          el.style.opacity = '0'
          talk.keepClear(entity, null)
          return
        }
        entity.getWorldPosition(at)
        at.y += params.high
        v.copy(at).project(game.camera)
        const W = game.ui.clientWidth
        const H = game.ui.clientHeight
        const size = H * 0.074
        const pad = size * 0.8
        const t = game.time.elapsed
        let x = (v.x * 0.5 + 0.5) * W
        let y = (0.5 - v.y * 0.5) * H
        let turn = 0
        const py = clamp(y, H * 0.13, H * 0.82)
        const px = clamp(x, py < H * 0.4 ? H * 0.42 : pad, W - pad) // clear of the note and the ruler
        if (px !== x || py !== y) turn = (Math.atan2(y - py, x - px) * 180) / Math.PI - 90
        x = px
        y = py
        const s = storm(game)
        if (s) {
          // steps aside so the storm's face stays clear
          v.set(s.x, s.y, s.z).project(game.camera)
          const sx = (v.x * 0.5 + 0.5) * W
          const sy = (0.5 - v.y * 0.5) * H
          v.set(s.x + s.radius * 1.15, s.y, s.z).project(game.camera)
          const room = Math.abs((v.x * 0.5 + 0.5) * W - sx) + size * 0.62
          const over = Math.abs(y - size * 0.55 - sy) < room * 0.85 ? clamp((room - Math.abs(x - sx)) / room, 0, 1) : 0
          aside += ((over > 0 ? (sx + room - x) * Math.min(1, over * 3) : 0) - aside) * Math.min(1, dt * 9)
          x = Math.min(x + aside, W - pad)
        }
        const box = (cy: number) => ({
          left: x - size * 0.62,
          right: x + size * 0.62,
          top: cy - size * 0.62,
          bottom: cy + size * (turn ? 0.62 : 0.85),
        })
        let cy = turn ? y : y - size * 0.55
        for (const paper of talk.papers.values()) {
          const b = box(cy)
          if (b.left < paper.right && b.right > paper.left && b.top < paper.bottom && b.bottom > paper.top)
            cy = paper.top > H / 2 ? paper.top - size * 0.9 : paper.bottom + size * 0.7
        }
        talk.keepClear(entity, active ? box(cy) : null)
        const scale = shown * (1 + nudge * 0.25 + Math.sin(t * 3 + at.x) * 0.035)
        el.style.opacity = String(Math.min(1, shown))
        el.style.transform = `translate(${x - size / 2}px,${cy - size / 2}px) scale(${scale})`
        arrow.setAttribute('transform', `rotate(${turn} 16 16)`)
        if (progress !== last) {
          last = progress
          ring.setAttribute('stroke-dasharray', `${progress * 122.5} 200`)
          ring.style.opacity = progress > 0.005 ? '1' : '0'
        }
      },
      setProgress(p: number) {
        progress = clamp(p, 0, 0.999)
      },
      complete: finish,
      /** Granted earlier, in the day that goes on. */
      settle() {
        done = before = true
        progress = 1
      },
      get before() {
        return before
      },
      get minSize() {
        return params.minSize
      },
      get at() {
        return entity.getWorldPosition(v)
      },
      get active() {
        return isActive()
      },
      get done() {
        return done
      },
      get progress() {
        return progress
      },
      get title() {
        return params.title
      },
      get kind() {
        return params.kind
      },
      get chapter() {
        return params.chapter
      },
    }
  },
})
