import * as THREE from 'three'
import { defineBehavior, checkpointOf, controlsHint, fillHint, findPlayer, fire, gameplayUI, goToLevel, healthOf, holdPlayer, iconFor, inventoryOf, levelThreat, loopRules, playerAbilities, playerCanDefeat, playerCanFall, restartLevel, setLoopRules, stillInScene, takeCarriedLives, takeRestarted, type Entity, type HelpSpec, type HudLook, type LoopRules, type PlayerAbilities } from 'engine'

/**
 * The game's loop, as settings instead of code: what wins (reach the exit,
 * collect the coins, survive, defeat every enemy), what loses (lives run
 * out, falls, a time limit), and the screens: an optional title, "Level
 * complete!" and "Game over" with Play again / Next level / Continue
 * (Space or Enter, the arrows, a click, a controller's A). While a screen
 * shows, the game stands still and its keys do nothing else.
 *
 * It works with the kit's pieces: Health (a defeat costs a life), the
 * characters' fall reset (a fall costs a life), Teleport "Ends the level"
 * (the exit wins), Pickup and Chest (what there is to collect), Enemy (what
 * there is to defeat) and the HUD (lives and time show across from it). A
 * restart builds the level again from its file and puts the run back as
 * it was when the level started (the coins, the checkpoint).
 *
 * It tells the player what to do and how: as play starts (or on the title
 * card) the goal and the controls, built from the project's controls and
 * what the player's character can do, in the keys or buttons of the device
 * in use; the goal's count on screen says what it counts ("Defeated 0 / 2").
 * Lives count only where something can cost one (Automatic).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */

type Goal = 'exit' | 'collect' | 'survive' | 'defeat' | 'none'
type Choice = { label: string; run: () => void }

/** "1:05" from seconds. */
function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const CONFIRM = ['Space', 'Enter', 'NumpadEnter', 'GamepadA', 'GamepadStart'] as const
const UP = ['ArrowUp', 'KeyW', 'GamepadUp'] as const
const DOWN = ['ArrowDown', 'KeyS', 'GamepadDown', 'Tab'] as const

export default defineBehavior({
  name: 'GameRules',
  description: 'The game’s loop: a goal to win, lives to lose, and the title, win and game-over screens with Play again / Next level.',
  category: 'Rules',
  events: [
    { name: 'started', label: 'Starts (after the title)' },
    { name: 'won', label: 'Is won' },
    { name: 'lost', label: 'Is lost (game over)' },
    { name: 'lifeLost', label: 'A life is lost' },
  ],
  actions: [
    { name: 'win', label: 'Win now' },
    { name: 'lose', label: 'Game over now' },
    { name: 'restart', label: 'Start the level over' },
    { name: 'addLife', label: 'Give a life' },
  ],
  params: {
    goal: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'exit', label: 'Reach the exit' },
        { value: 'collect', label: 'Collect' },
        { value: 'survive', label: 'Survive' },
        { value: 'defeat', label: 'Defeat every enemy' },
        { value: 'none', label: 'None (play freely)' },
      ],
      label: 'Goal',
      description: 'What wins. Automatic: the exit if the level has one (a Teleport that ends the level), else every coin, else every enemy the player can defeat (with an attack, a stomp, shots or traps), else surviving while enemies the player can’t beat are about, else nothing.',
    },
    collect: { type: 'string', default: 'coins', label: 'Collect', description: 'The counter to fill ("coins", "gems", "stars").', when: { goal: ['collect', 'auto'] } },
    collectCount: { type: 'number', default: 0, min: 0, max: 100000, step: 1, zero: 'All of them', label: 'How many', description: 'How many to collect (0: all there are in the level).', when: { goal: ['collect'] } },
    surviveFor: { type: 'number', default: 60, min: 1, max: 3600, step: 5, unit: 's', label: 'Survive for', when: { goal: ['survive'] } },
    lives: { type: 'number', default: 3, min: 0, max: 99, step: 1, zero: 'Endless', label: 'Lives', description: 'Tries before game over: a defeat or a fall costs one. 0: endless (it always comes back).' },
    useLives: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'on', label: 'Always' },
        { value: 'off', label: 'Never (endless)' },
      ],
      label: 'Lives count',
      description: 'Automatic: only where something can cost one (enemies or hazards that hurt, a time limit, a fall the player can make off the level); elsewhere play is endless and no lives show. They start counting when something that can turns up.',
    },
    falls: { type: 'boolean', default: true, label: 'Falls cost a life', description: 'Falling off the world or below the level costs a life (it always brings the player back).' },
    timeLimit: { type: 'number', default: 0, min: 0, max: 3600, step: 5, unit: 's', zero: 'None', label: 'Time limit', description: 'Game over when it runs out (0: no limit).', when: { goal: ['auto', 'exit', 'collect', 'defeat', 'none'] } },
    title: { type: 'boolean', default: false, label: 'Title screen', description: 'A title card before play starts.', group: 'Screens' },
    titleText: { type: 'string', default: '', label: 'Title', description: 'Empty: the project’s name.', group: 'Screens', when: { title: [true] } },
    help: { type: 'boolean', default: true, label: 'How to play', description: 'The goal and the controls as play starts, in a panel that fades (on the title card when there is one). The controls come from the game’s controls and what the player’s character can do, in the keys or buttons of the device in use.', group: 'Screens' },
    helpFor: { type: 'number', default: 8, min: 2, max: 60, step: 1, unit: 's', label: 'Shown for', description: 'Seconds of play the panel stays before it fades.', group: 'Screens', when: { help: [true] } },
    helpText: { type: 'string', default: '', label: 'Controls text', description: 'Empty: built from the controls. Your own words instead; {jump} shows the key or button of an action ("{jump} jumps, {primary} swings").', group: 'Screens', when: { help: [true] } },
    winText: { type: 'string', default: 'Level complete!', label: 'Win title', group: 'Screens' },
    loseText: { type: 'string', default: 'Game over', label: 'Game-over title', group: 'Screens' },
    next: { type: 'string', default: '', label: 'Next level', description: 'A scene the win card goes on to ("scenes/level2.scene.json"; empty: play again).', group: 'Screens' },
    look: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'pixel', label: 'Pixel' }, { value: 'clean', label: 'Clean' }, { value: 'storybook', label: 'Storybook' }], label: 'Look', description: 'Automatic: the HUD’s look (Pixel in 2D, Clean in 3D).', group: 'Screens' },
    winColor: { type: 'color', default: '#ffd34a', label: 'Win color', group: 'Screens' },
    loseColor: { type: 'color', default: '#ff6b6b', label: 'Game-over color', group: 'Screens' },
    titleColor: { type: 'color', default: '#8fd0ff', label: 'Title color', group: 'Screens', when: { title: [true] } },
    backdrop: { type: 'color', default: '#0b0814', label: 'Dims to', description: 'The color the game dims to behind a screen and when a life is lost.', group: 'Screens' },
    winEvent: { type: 'string', default: '', label: 'Wins on event', description: 'A game event that wins, for the game’s own code (game.events.emit("goal-reached")); empty: none.', group: 'More' },
    showStatus: { type: 'boolean', default: true, label: 'Lives and time on screen', group: 'More' },
    fade: { type: 'boolean', default: true, label: 'Fade when a life is lost', description: 'The view dims and comes back with the lives left.', group: 'More' },
    winSound: { type: 'sound', default: 'builtin:level-complete', label: 'Win sound', group: 'More' },
    loseSound: { type: 'sound', default: 'builtin:defeat', label: 'Game-over sound', group: 'More' },
    fallSound: { type: 'sound', default: 'builtin:hurt', label: 'Fall sound', group: 'More' },
  },

  setup({ entity, params, game }) {
    type State = 'title' | 'playing' | 'won' | 'lost'
    // The title card (and the how-to-play panel) show when the game starts, not again after "Play again" or on the next level.
    const restarted = takeRestarted(game)
    let state: State = params.title && !restarted ? 'title' : 'playing'
    let lives = Math.max(0, Math.round(params.lives))
    const carried = takeCarriedLives(game)
    if (carried !== null && lives > 0) lives = Math.max(1, carried)
    let goal: Goal = 'none'
    let played = 0
    let screenFor = 0
    let choices: Choice[] = []
    let selected = 0
    let screen: { kind: 'title' | 'win' | 'lose'; title: string; text: string; accent: string } | null = null
    let started = false
    // Collect: the counter's start and target.
    let collectFrom = 0
    let collectTarget = 0
    // What the level holds of the counter (for the win card, whatever the goal): null when nothing gives it.
    let levelHolds: number | null = null
    const seen = new Set<Entity>()
    let pendingBack = false
    // What the player's character can do (read when the level starts).
    let abilities: PlayerAbilities | null = null
    // Lives count (Automatic: once something in the level can cost one); rechecked now and then until they do.
    let counting = false
    let recheck = 0
    // Whether a fall can cost one is looked at a moment into play: rays see the level only after physics has stepped.
    let fallsToCheck = false
    // The how-to-play panel: seconds of play it stays, and the device it was drawn for.
    let helpOn = false
    let helpLeft = 0
    let helpDevice = ''

    const ui = () => gameplayUI(game)
    const counted = () => params.lives > 0 && counting
    /** Whether lives count here: always, never, or (Automatic) when something in the level can cost one. */
    const livesCount = (): boolean => {
      if (params.lives <= 0 || params.useLives === 'off') return false
      if (params.useLives === 'on') return true
      if (levelThreat(game) || params.timeLimit > 0) return true
      fallsToCheck = params.falls
      return false
    }
    /** Automatic: the HUD's look when the scene has one, else Pixel in 2D and Clean in 3D. */
    const look = (): HudLook => (params.look !== 'auto' ? (params.look as HudLook) : game.findByBehavior('Hud').length ? ui().look : game.sceneMode === '2d' ? 'pixel' : 'clean')
    const keys = () => (game.input.device === 'gamepad' ? [game.input.hint('jump', 'gamepad') || 'A'] : ['Space', 'Enter'])
    const collected = () => inventoryOf(game).count(params.collect) - collectFrom

    /** An enemy the player can defeat: it has Health, and the player an attack, a stomp, shots or traps. */
    const defeatable = (e: Entity) => !!healthOf(e) && playerCanDefeat(game, e, abilities ?? playerAbilities(game))
    /** Which enemies the "defeat" goal counts (Automatic: those the player can defeat). */
    let counts: (e: Entity) => boolean = () => true

    /** Looks at the level: what "Automatic" means here, and what there is to collect or defeat. */
    const resolveGoal = (): Goal => {
      const exits = game.findByBehavior('Teleport').some((e) => !e.destroyed && (e.get('Teleport') as { endsLevel?: boolean } | null)?.endsLevel)
      const enemies = () => game.findByBehavior('Enemy').filter((e) => !e.destroyed)
      const toCollect = () => stillInScene(game, params.collect)
      levelHolds = toCollect()
      collectFrom = inventoryOf(game).count(params.collect)
      let g = params.goal as Goal | 'auto'
      const auto = g === 'auto'
      // Automatic picks "defeat" only when the player can defeat them; enemies it can't beat make it "survive".
      if (g === 'auto') g = exits ? 'exit' : (toCollect() ?? 0) > 0 ? 'collect' : enemies().some((e) => defeatable(e)) ? 'defeat' : enemies().length ? 'survive' : 'none'
      if (g === 'exit' && !exits) console.warn(`GameRules: the goal is "Reach the exit", but nothing ends the level: give the exit a Teleport with "Ends the level" on.`)
      if (g === 'collect') {
        const there = toCollect() ?? 0
        collectTarget = params.collectCount > 0 ? Math.round(params.collectCount) : there
        if (collectTarget <= 0) {
          console.warn(`GameRules: the goal is to collect "${params.collect}", but the level has none to collect (pickups or chests that give it).`)
          g = 'none'
        }
      }
      if (g === 'defeat') {
        counts = auto ? defeatable : () => true
        for (const e of enemies()) if (counts(e)) seen.add(e)
        if (!seen.size) {
          console.warn('GameRules: the goal is "Defeat every enemy", but the level has no enemies.')
          g = 'none'
        }
      }
      return g
    }

    const goalLine = (): string => {
      if (goal === 'exit') return 'Reach the exit'
      if (goal === 'collect') return `Collect ${params.collectCount > 0 ? collectTarget : `all ${collectTarget}`} ${params.collect}`
      if (goal === 'survive') return `Survive ${clock(params.surviveFor)}`
      if (goal === 'defeat') return `Defeat ${seen.size === 1 ? 'the enemy' : seen.size === 2 ? 'both enemies' : `all ${seen.size} enemies`}`
      return ''
    }

    const enemiesLeft = () => [...seen].filter((e) => !e.destroyed && !healthOf(e)?.defeated).length
    const counterName = () => `${params.collect.charAt(0).toUpperCase()}${params.collect.slice(1)}`

    const status = () => {
      if (!params.showStatus || state === 'title') return ui().setStatus(null)
      const limit = goal === 'survive' ? params.surviveFor : params.timeLimit
      const left = limit > 0 ? limit - played : null
      // The goal's count says what it counts, with an icon to match.
      let g: { icon: string; label: string; text: string } | null = null
      if (goal === 'collect' && !ui().hudShows(params.collect)) g = { icon: iconFor(params.collect), label: counterName(), text: `${Math.min(collected(), collectTarget)} / ${collectTarget}` }
      if (goal === 'defeat') g = { icon: 'sword', label: 'Defeated', text: `${seen.size - enemiesLeft()} / ${seen.size}` }
      const timeLabel = left === null ? '' : goal === 'survive' ? 'Survive' : 'Time'
      ui().setStatus({ lives: counted() ? lives : null, time: left === null ? null : clock(left), timeLabel, hurry: left !== null && left <= 10, goal: g })
    }

    /** How to play: the goal and the controls (built from the controls and the character), in the device's names. */
    const howToPlay = (): HelpSpec => {
      const text = params.helpText.trim()
      return { goal: goalLine(), controls: text ? [] : controlsHint(game, game.input.device, abilities ?? undefined), text: text ? fillHint(game, text) : undefined }
    }

    /** Stops the world (it stays drawn) and shows a card. */
    const showCard = (kind: 'title' | 'win' | 'lose', title: string, text: string, accent: string, list: Choice[]) => {
      screen = { kind, title, text, accent }
      choices = list
      selected = 0
      screenFor = 0
      game.time.scale = 0
      ui().setLook(look())
      drawCard()
      ui().onScreenChoice((i) => pick(i))
    }
    const drawCard = () => {
      if (!screen) return
      // The title card says how to play under the goal.
      const how = screen.kind === 'title' && params.help ? howToPlay() : null
      ui().showScreen({ kind: screen.kind, title: screen.title, text: screen.text, choices: choices.map((c) => c.label), selected, accent: screen.accent, backdrop: params.backdrop, keys: keys(), controls: how?.controls, controlsText: how?.text })
    }

    /** The how-to-play panel as play starts (a title card already said it). */
    const startHelp = () => {
      if (!params.help || restarted || params.title) return
      const how = howToPlay()
      if (!how.goal && !how.text && !how.controls.length) return
      helpOn = true
      helpLeft = Math.max(2, params.helpFor)
      helpDevice = game.input.device
      ui().showHelp(how)
    }
    const endHelp = () => {
      if (!helpOn) return
      helpOn = false
      helpLeft = 0
      ui().showHelp(null)
    }
    const pick = (i: number) => {
      const c = choices[i]
      if (!c || screenFor < 0.25) return
      ui().onScreenChoice(null)
      c.run()
    }

    const begin = () => {
      state = 'playing'
      screen = null
      ui().hideScreen()
      game.time.scale = 1
      holdPlayer(game, false)
      fire(game, entity, 'started', { goal })
    }

    const summary = (): string => {
      const parts: string[] = []
      const name = counterName()
      if (goal === 'collect') parts.push(`${name} ${Math.min(collected(), collectTarget)} / ${collectTarget}`)
      else if (levelHolds) parts.push(`${name} ${Math.max(0, collected())} / ${levelHolds}`)
      if (goal === 'defeat') parts.push(`${seen.size} defeated`)
      parts.push(`Time ${clock(Math.floor(played))}`)
      return parts.join('  ·  ')
    }

    const win = () => {
      if (state !== 'playing') return
      state = 'won'
      holdPlayer(game, true)
      ui().setStatus(null)
      if (params.winSound) game.sound.play(params.winSound)
      fire(game, entity, 'won', { goal, time: played })
      const list: Choice[] = []
      if (params.next) list.push({ label: 'Next level', run: () => void goToLevel(game, params.next) })
      list.push({ label: 'Play again', run: () => void restartLevel(game, { fresh: true }) })
      // A moment to see it (the exit's sparkle, the last coin) before the world stops.
      game.after(0.6, () => showCard('win', params.winText || 'Level complete!', summary(), params.winColor, list))
    }

    const lose = (why: 'defeated' | 'fell' | 'time' | 'link') => {
      if (state !== 'playing') return
      state = 'lost'
      holdPlayer(game, true)
      ui().setStatus(null)
      // A defeat already played its sad phrase (Health's defeat sound).
      if (params.loseSound && why !== 'defeated') game.sound.play(params.loseSound)
      fire(game, entity, 'lost', { why, time: played })
      const text = why === 'time' ? 'Time’s up' : why === 'fell' && !counted() ? 'You fell' : counted() ? 'Out of lives' : ''
      const list: Choice[] = []
      const back = checkpointOf(game)
      if (back) list.push({ label: 'Continue', run: () => carryOn(back) })
      list.push({ label: back ? 'Start over' : 'Try again', run: () => void restartLevel(game, { fresh: true }) })
      if (params.fade) ui().fade(0.35, 0.8, params.backdrop)
      // The defeat plays out (the hero falls) before the card.
      game.after(why === 'defeated' ? 1.1 : 0.5, () => showCard('lose', params.loseText || 'Game over', text, params.loseColor, list))
    }

    /** Game over's "Continue": lives full again, back at the checkpoint, the level as it is. */
    const carryOn = (at: THREE.Vector3) => {
      const player = findPlayer(game)
      lives = Math.max(1, Math.round(params.lives))
      if (player) {
        if (player.body) player.body.teleport(at)
        else player.position.copy(at)
        const h = healthOf(player)
        if (h?.defeated) h.revive()
      }
      ui().fade(0, 0.4, params.backdrop)
      begin()
      status()
    }

    const rules: LoopRules = {
      lifeLost(_who, why) {
        if (state === 'lost') return 'over'
        if (state !== 'playing') return 'back'
        if (why === 'fell' && !params.falls) return 'back'
        if (counted()) lives = Math.max(0, lives - 1)
        fire(game, entity, 'lifeLost', { why, lives: counted() ? lives : null })
        if (why === 'fell' && params.fallSound) game.sound.play(params.fallSound, { volume: 0.8 })
        if (counted() && lives <= 0) {
          lose(why)
          return 'over'
        }
        // The view dims; it clears when the player is back (a fall: at once; a defeat: after it plays out).
        if (params.fade) ui().fade(why === 'fell' ? 0.85 : 0.7, why === 'fell' ? 0.08 : 0.7, params.backdrop)
        pendingBack = true
        if (why === 'fell') game.after(0.35, () => comeBack())
        status()
        return 'back'
      },
      finished(_exit, _by) {
        if (state !== 'playing') return 'won'
        if (goal === 'collect' && collected() < collectTarget) {
          ui().message(`Collect ${collectTarget - collected()} more ${params.collect} first`, 2.2)
          return 'notYet'
        }
        if (goal === 'defeat' && enemiesLeft() > 0) {
          ui().message(enemiesLeft() === 1 ? 'Defeat the last enemy first' : `Defeat the ${enemiesLeft()} enemies left first`, 2.2)
          return 'notYet'
        }
        win()
        return 'won'
      },
      livesLeft() {
        return counted() ? lives : null
      },
    }
    setLoopRules(game, rules)

    /** The player is back after a lost life: the view clears and says how many are left. */
    const comeBack = () => {
      if (!pendingBack || state !== 'playing') return
      pendingBack = false
      if (params.fade) ui().fade(0, 0.55, params.backdrop)
      if (counted()) ui().banner(`× ${lives}`, 'life', 2)
    }
    game.events.on('player-respawned', () => game.after(0.3, comeBack))
    if (params.winEvent.trim()) game.events.on(params.winEvent.trim(), () => win())

    return {
      get state() {
        return state
      },
      get lives() {
        return counted() ? lives : null
      },
      get goal() {
        return goal
      },
      /** Seconds played (the title and screens don't count). */
      get time() {
        return played
      },
      /** How to play, as the panel and the title card say it: the goal line and the controls (in the device's names). */
      get howToPlay(): HelpSpec {
        return howToPlay()
      },
      win() {
        win()
      },
      lose() {
        lose('link')
      },
      restart() {
        void restartLevel(game, { fresh: true })
      },
      addLife() {
        if (!counted()) return
        lives = Math.min(99, lives + 1)
        status()
      },

      start() {
        // Without a HUD to set it, the loop's parts (lives, banner, screens) take the scene's look.
        if (params.look !== 'auto' || !game.findByBehavior('Hud').length) ui().setLook(look())
        abilities = playerAbilities(game)
        counting = livesCount()
        goal = resolveGoal()
        if (state === 'title') {
          holdPlayer(game, true)
          const name = params.titleText || (game as { projectName?: string }).projectName || 'Ready?'
          showCard('title', name, goalLine(), params.titleColor, [{ label: 'Start', run: begin }])
        } else if (!started) {
          started = true
          fire(game, entity, 'started', { goal })
          startHelp()
        }
        status()
      },

      update() {
        const real = game.time.unscaledDelta
        if (screen) {
          screenFor += real
          const input = game.input
          // The card's key names (and the title's controls) follow the device in use.
          if (input.device !== helpDevice) {
            helpDevice = input.device
            drawCard()
          }
          // A moment before the keys count, so a jump pressed as the player was caught doesn't restart at once.
          if (screenFor < (screen.kind === 'title' ? 0.2 : 0.7)) return
          if (UP.some((k) => input.pressed(k)) && choices.length > 1) {
            selected = (selected + choices.length - 1) % choices.length
            drawCard()
          } else if (DOWN.some((k) => input.pressed(k)) && choices.length > 1) {
            selected = (selected + 1) % choices.length
            drawCard()
          } else if (CONFIRM.some((k) => input.pressed(k))) pick(selected)
          return
        }
        if (state !== 'playing') return endHelp()
        played += game.time.delta
        // The how-to-play panel: it follows the device in use, and fades after its time.
        if (helpOn) {
          helpLeft -= game.time.delta
          if (helpLeft <= 0) endHelp()
          else if (game.input.device !== helpDevice) {
            helpDevice = game.input.device
            ui().showHelp(howToPlay())
          }
        }
        // Automatic lives: they start counting when something that can cost one turns up (a spawned enemy).
        if (fallsToCheck && played >= 0.1) {
          fallsToCheck = false
          if (!counting && playerCanFall(game)) counting = true
        }
        if (!counting && params.useLives === 'auto' && params.lives > 0 && (recheck -= game.time.delta) <= 0) {
          recheck = 1
          if (levelThreat(game)) counting = true
        }
        if (goal === 'collect' && collected() >= collectTarget) win()
        else if (goal === 'defeat') {
          for (const e of game.findByBehavior('Enemy')) if (!e.destroyed && !seen.has(e) && counts(e)) seen.add(e)
          if (enemiesLeft() === 0) win()
        } else if (goal === 'survive' && played >= params.surviveFor) win()
        if (state === 'playing' && goal !== 'survive' && params.timeLimit > 0 && played >= params.timeLimit) lose('time')
        if (state === 'playing') status()
      },

      destroy() {
        if (loopRules(game) === rules) setLoopRules(game, null)
        ui().onScreenChoice(null)
        ui().setStatus(null)
        ui().showHelp(null)
        if (screen) ui().hideScreen()
        if (game.time.scale === 0) game.time.scale = 1
      },
    }
  },
})
