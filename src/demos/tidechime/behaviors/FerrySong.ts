import { defineBehavior, gameplayUI, holdPlayer, remember, remembered, setCheckpoint, type Entity } from 'engine'

const names = ['Sun', 'Moon', 'Wave']
const intervals = [1, 1.5, 1.25]
const bells = ['sun', 'moon', 'wave'] as const
const drums = ['sunDrum', 'moonDrum', 'waveDrum'] as const

/** Visit the three islands in any order. Reproduce that order at the harbor.
 * The player can see the song as well as hear it, including after Continue. */
export default defineBehavior({
  name: 'FerrySong',
  description: 'The island bells write a song. Echo it on the three harbor drums to bring the ferry home.',
  params: {
    sun: { type: 'entity', label: 'Sun bell' },
    moon: { type: 'entity', label: 'Moon bell' },
    wave: { type: 'entity', label: 'Wave bell' },
    sunDrum: { type: 'entity', label: 'Sun drum', group: 'Harbor' },
    moonDrum: { type: 'entity', label: 'Moon drum', group: 'Harbor' },
    waveDrum: { type: 'entity', label: 'Wave drum', group: 'Harbor' },
    sunStar: { type: 'entity', label: 'Sun echo', group: 'Lights' },
    moonStar: { type: 'entity', label: 'Moon echo', group: 'Lights' },
    waveStar: { type: 'entity', label: 'Wave echo', group: 'Lights' },
    ferry: { type: 'entity', label: 'Ferry', group: 'Harbor' },
    ripples: { type: 'entity', label: 'Water reflections', group: 'Harbor' },
    seconds: { type: 'number', label: 'Ferry crossing', unit: 's', default: 3, min: 1, max: 10, step: 0.5 },
    sound: { type: 'sound', label: 'Bell note', default: 'assets/bronze.sound.json' },
  },

  setup({ game, entity, params }) {
    let keeper: Entity | null
    const song: number[] = []
    let played = 0
    let sailing = false
    let elapsed = 0
    let start: Entity['position'] | undefined
    let foamX = 0
    let shown = ''

    function ring(i: number, target: Entity) {
      game.sound.play(params.sound, { pitch: intervals[i] })
      game.effects?.spawn('magic-sparkle', target.position.clone().setY(target.position.y + 1.7), { size: 1, light: false })
    }

    function show() {
      const stars = [params.sunStar, params.moonStar, params.waveStar]
      stars.forEach((star, i) => { if (star) star.enabled = song.includes(i) })
      game.screens.data.set('notes', song.length ? song.map(i => names[i]).join(' · ') : 'Bells   0 / 3')
    }

    function hint(line: string) {
      if (line === shown) return
      shown = line
      game.screens.data.set('task', line)
    }

    // Guide the player back over the bridge before pointing down the next one.
    function task(hero: Entity) {
      const { x, z } = hero.position
      const goal = bells.findIndex((key, i) => !!params[key] && !song.includes(i))
      if (z < -1 && Math.abs(x) < 6 && goal !== 1) return 'Go south to the harbor  ↓'
      if (x < -1 && goal !== 0 && (x < -6 || z < 2)) return 'Go east to the harbor  →'
      if (x > 1 && goal !== 2 && (x > 6 || z < 2)) return '←  Go west to the harbor'
      if (z > 1 && goal === 0) return 'Sun bell  ↑  then  ←'
      if (z > 1 && goal === 2) return 'Wave bell  ↑  then  →'
      if (goal === 0) return '←  Sun bell · West'
      if (goal === 1) return '↑  Moon bell · North'
      if (goal === 2) return 'Wave bell · East  →'
      if (song.length !== 3) return 'Check the missing bell'
      if (z < 2) return 'Drums at the south pier  ↓'
      return 'Play ' + names[song[played]!] + '   ' + (played + 1) + ' / 3'
    }

    function nearby(hero: Entity) {
      const targets = song.length < 3 ? bells : drums
      let nearest = 2.25, index = -1
      for (let i = 0; i < targets.length; i++) {
        const target = params[targets[i]!]
        if (!target || !target.enabled) continue
        const distance = hero.position.distanceTo(target.position)
        if (distance >= nearest) continue
        nearest = distance
        index = i
      }
      const target = index < 0 ? null : params[targets[index]!]
      return target ? { target, index } : null
    }

    game.events.on('interact', event => {
      if (!keeper || event.entity !== keeper || sailing || entity.get('GameRules')?.state !== 'playing') return
      const hit = nearby(keeper)
      if (!hit) return
      const { target, index } = hit
      ring(index, target)
      if (song.length < 3) {
        if (song.includes(index)) return
        song.push(index)
        remember(game, entity, song.join(''))
        show()
        // Save on the island's landing, even if a player rings the bell in a jump.
        const landing = target.position.clone()
        landing.z += 1.48
        landing.y += 0.09
        setCheckpoint(game, landing)
        game.events.emit('bell-rung', { bell: names[index], count: song.length })
        gameplayUI(game).message(song.length === 3 ? 'Play that song on the three drums at the south pier.' : names[index] + ' joined the song.', 2.5)
        return
      }
      if (index !== song[played]) {
        played = 0
        game.events.emit('missed-note')
        gameplayUI(game).message('Try the song again, starting with ' + names[song[0]!] + '.', 2)
        return
      }
      played++
      game.events.emit('drum-played', { count: played })
      if (played < song.length) return
      sailing = true
      holdPlayer(game, true)
      hint('The ferry is coming!')
      game.events.emit('ferry-called')
      for (const [i, note] of song.entries()) {
        game.after((i + 1) * params.seconds / 4, () => game.sound.play(params.sound, { pitch: intervals[note] }))
      }
    })

    return {
      start() {
        keeper = game.findByTag('player')[0] ?? null
        start = params.ferry?.position.clone()
        foamX = params.ripples?.position.x ?? 0
        const saved = remembered(game, entity)
        if (typeof saved === 'string' && /^[012]{1,3}$/.test(saved)) {
          for (const code of saved) if (!song.includes(Number(code))) song.push(Number(code))
        }
        show()
        if (keeper) hint(task(keeper))
      },
      update(dt) {
        if (!keeper || entity.get('GameRules')?.state !== 'playing') return
        const t = game.time.elapsed
        if (params.ripples) params.ripples.position.x = foamX + Math.sin(t * 0.61) * 0.72
        if (params.ferry && start) {
          const p = Math.min(1, elapsed / params.seconds)
          const u = p * p * (3 - 2 * p)
          const dest = params.moonDrum?.position
          params.ferry.position.set(
            start.x + ((dest?.x ?? 0) - start.x) * u,
            start.y + Math.sin(t * 1.75) * 0.065,
            start.z + ((dest?.z ?? 5.35) + 4.1 - start.z) * u,
          )
          params.ferry.rotation.z = Math.sin(t * 1.76) * 0.035
        }
        if (sailing) {
          elapsed += dt
          if (elapsed >= params.seconds) game.events.emit('ferry-home')
          return
        }
        hint(task(keeper))
        const hit = nearby(keeper)
        if (hit) gameplayUI(game).prompt((song.length < 3 ? 'Ring ' : 'Play ') + hit.target.name, 'interact')
      },
    }
  },
})
