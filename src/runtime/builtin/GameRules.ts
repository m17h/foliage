import * as THREE from 'three'
import { defineBehavior, openRulesScreen, setScreenRules, captureProgress, checkpointOf, continueGame, continuesByItself, controlsHint, fillHint, findPlayer, fire, gameplayUI, gameReadsPause, goToLevel, healthOf, holdPlayer, iconFor, inEditor, inventoryOf, levelThreat, loopRules, menuPressed, newGame, onFocusLost, playerAbilities, playerCanDefeat, playerCanFall, quitToTitle, restartLevel, saveProgress, savesOf, setLoopRules, setSaving, setSceneTransition, sceneChangeTransition, SettingsMenu, stillInScene, takeCarriedLives, takeContinued, takeRestarted, titleShown, type Entity, type HelpSpec, type HudLook, type LoopRules, type PlayerAbilities } from 'engine'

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
 * The pause menu (the pause action: Esc, a controller's Start) freezes the
 * world, quiets it, and offers Resume, Restart level, How to play, Settings
 * and Quit to title. Saved progress (gameplay/progress.ts) keeps where the
 * player is between plays: the title card offers Continue and New game.
 * Settings (gameplay/settings-menu.ts: volumes, full screen, the player's own
 * keys) are on the title card too, and are kept apart from saved progress.
 * Scene changes play a transition out and in ("Scene change": fade, dissolve,
 * iris, wipe, pixelate, shutter or a cut; runtime/transition).
 *
 * The title, pause, win and game-over cards can be UI documents of the
 * project's (`titleScreen`, `pauseScreen`, `winScreen`, `loseScreen`:
 * "Make this screen my own" writes one equal to the built-in card): this
 * still decides when they show, and their buttons' actions (start, continue,
 * resume, restart...) do what the card's buttons do.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */

type Goal = 'exit' | 'collect' | 'survive' | 'defeat' | 'none'
/** A card's button: its words, what it does (`id`: the action, for a card drawn from a UI document), and the setting its words come from (edited by hand in the paused game). */
type Choice = { id: string; label: string; run: () => void; param?: string }
/** The settings a card's title, line and subtitle come from. */
type CardTexts = { title?: string; text?: string; subtitle?: string }
type CardKind = 'title' | 'win' | 'lose' | 'pause' | 'help' | 'confirm' | 'settings'

/** "1:05" from seconds. */
function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The scene changes the card offers (shared/transition). */
const SCENE_CHANGES = [
  { value: 'fade', label: 'Fade' },
  { value: 'dissolve', label: 'Dissolve' },
  { value: 'iris', label: 'Iris' },
  { value: 'wipe', label: 'Wipe' },
  { value: 'pixelate', label: 'Pixelate' },
  { value: 'shutter', label: 'Shutter' },
  { value: 'none', label: 'None (cut)' },
]
const KINDS = ['fade', 'dissolve', 'iris', 'wipe', 'pixelate', 'shutter', '*']
const DIRECTIONS = [
  { value: 'right', label: 'Right' },
  { value: 'left', label: 'Left' },
  { value: 'down', label: 'Down' },
  { value: 'up', label: 'Up' },
  { value: 'down-right', label: 'Down and right' },
  { value: 'down-left', label: 'Down and left' },
  { value: 'up-right', label: 'Up and right' },
  { value: 'up-left', label: 'Up and left' },
]

const CONFIRM = ['Space', 'Enter', 'NumpadEnter', 'GamepadA', 'GamepadStart'] as const
const UP = ['ArrowUp', 'KeyW', 'GamepadUp'] as const
const DOWN = ['ArrowDown', 'KeyS', 'GamepadDown', 'Tab'] as const
/** Back out of a page of a menu (the pause action, Esc and Start, closes the menu itself). */
const BACK = ['Escape', 'Backspace', 'GamepadB'] as const

/** "Start a new game? Your progress will be replaced." → the question, and what follows it. */
function splitAsk(text: string): [string, string] {
  const m = /^(.*?[?!.])\s+(.+)$/.exec(text.trim())
  return m ? [m[1]!, m[2]!] : [text.trim(), '']
}

export default defineBehavior({
  name: 'GameRules',
  description: 'The game’s loop: a goal to win, lives to lose, the title, win, game-over and pause screens, and saved progress.',
  category: 'Rules',
  events: [
    { name: 'started', label: 'Starts (after the title)' },
    { name: 'won', label: 'Is won' },
    { name: 'lost', label: 'Is lost (game over)' },
    { name: 'lifeLost', label: 'A life is lost' },
    { name: 'paused', label: 'Is paused' },
    { name: 'resumed', label: 'Is resumed' },
  ],
  actions: [
    { name: 'win', label: 'Win now' },
    { name: 'lose', label: 'Game over now' },
    { name: 'restart', label: 'Start the level over' },
    { name: 'addLife', label: 'Give a life' },
    { name: 'pause', label: 'Open the pause menu' },
    { name: 'save', label: 'Save the game now' },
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
    title: { type: 'boolean', default: false, label: 'Title screen', description: 'A title card before play starts (with Continue and New game when there is saved progress).', group: 'Screens' },
    titleText: { type: 'string', default: '', label: 'Title', description: 'Empty: the project’s name (none with a title picture).', group: 'Screens', when: { title: [true] } },
    subtitle: { type: 'string', default: '', label: 'Subtitle', description: 'A line under the title (empty: none).', group: 'Screens', when: { title: [true] } },
    titleImage: { type: 'string', default: '', label: 'Title picture', description: 'An image in the project shown over the title, such as a logo ("assets/logo.png"). With a picture, the title text shows only when written above.', group: 'Screens', when: { title: [true] } },
    titleImageSize: { type: 'number', default: 28, min: 5, max: 80, step: 1, unit: '%', label: 'Picture height', description: 'The title picture’s height, in % of the view’s height.', group: 'Screens', when: { title: [true] } },
    help: { type: 'boolean', default: true, label: 'How to play', description: 'The goal and the controls as play starts, in a panel that fades (on the title card when there is one, and in the pause menu). The controls come from the game’s controls and what the player’s character can do, in the keys or buttons of the device in use.', group: 'Screens' },
    helpFor: { type: 'number', default: 8, min: 2, max: 60, step: 1, unit: 's', label: 'Shown for', description: 'Seconds of play the panel stays before it fades.', group: 'Screens', when: { help: [true] } },
    helpText: { type: 'string', default: '', label: 'Controls text', description: 'Empty: built from the controls. Your own words instead; {jump} shows the key or button of an action ("{jump} jumps, {primary} swings").', group: 'Screens', when: { help: [true] } },
    winText: { type: 'string', default: 'Level complete!', label: 'Win title', group: 'Screens' },
    loseText: { type: 'string', default: 'Game over', label: 'Game-over title', group: 'Screens' },
    next: { type: 'string', default: '', label: 'Next level', description: 'A scene the win card goes on to ("scenes/level2.scene.json"; empty: play again).', group: 'Screens' },
    look: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'pixel', label: 'Pixel' }, { value: 'clean', label: 'Clean' }, { value: 'storybook', label: 'Storybook' }], label: 'Look', description: 'Automatic: the HUD’s look (Pixel in 2D, Clean in 3D).', group: 'Screens' },
    winColor: { type: 'color', default: '#ffd34a', label: 'Win color', group: 'Screens' },
    loseColor: { type: 'color', default: '#ff6b6b', label: 'Game-over color', group: 'Screens' },
    titleColor: { type: 'color', default: '#8fd0ff', label: 'Title color', description: 'The title card’s and the pause menu’s color.', group: 'Screens' },
    backdrop: { type: 'color', default: '#0b0814', label: 'Dims to', description: 'The color the game dims to behind a screen and when a life is lost.', group: 'Screens' },
    titleScreen: { type: 'string', default: '', label: 'Title screen file', description: 'A UI document drawn instead of the built-in title card ("ui/title.ui.json"); empty: the built-in one. "Make this screen my own" writes one.', group: 'More: Screen files' },
    pauseScreen: { type: 'string', default: '', label: 'Pause screen file', description: 'A UI document drawn instead of the built-in pause menu; empty: the built-in one.', group: 'More: Screen files' },
    winScreen: { type: 'string', default: '', label: 'Win screen file', description: 'A UI document drawn instead of the built-in "Level complete!" card; empty: the built-in one.', group: 'More: Screen files' },
    loseScreen: { type: 'string', default: '', label: 'Game-over screen file', description: 'A UI document drawn instead of the built-in "Game over" card; empty: the built-in one.', group: 'More: Screen files' },
    pauseMenu: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'on', label: 'On' },
        { value: 'off', label: 'Off' },
      ],
      label: 'Pause menu',
      description: 'The pause action (Esc, a controller’s Start) opens it: the world stops and goes quiet. Automatic: on, unless the game’s own code reads the pause action or the Esc or Start keys (it pauses its own way).',
      group: 'Pause menu',
    },
    pauseOnBlur: { type: 'boolean', default: true, label: 'Auto-pause', description: 'Pauses when the window loses focus: an exported game pauses when the player switches to another window or tab. (Play in the editor doesn’t: use its Pause button.)', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    pauseText: { type: 'string', default: 'Paused', label: 'Menu title', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    resumeText: { type: 'string', default: 'Resume', label: 'Resume', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    restartText: { type: 'string', default: 'Restart level', label: 'Restart', description: 'Empty: not in the menu.', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    helpLabel: { type: 'string', default: 'How to play', label: 'How to play', description: 'Empty: not in the menu (it shows only with "How to play" on).', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    settings: { type: 'boolean', default: true, label: 'Settings', description: 'A Settings screen in the pause menu and on the title card: volume (master, music, effects), full screen in exported games, and the player’s own keys and controller buttons. Kept between plays, apart from saved progress.', group: 'Pause menu' },
    settingsText: { type: 'string', default: 'Settings', label: 'Settings label', group: 'Pause menu', when: { settings: [true] } },
    quitText: { type: 'string', default: 'Quit to title', label: 'Quit to title', description: 'Shown when there is a title screen; saves first. Empty: not in the menu.', group: 'Pause menu', when: { pauseMenu: ['auto', 'on'] } },
    save: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'With title screen' },
        { value: 'on', label: 'Always' },
        { value: 'off', label: 'Never' },
      ],
      label: 'Save progress',
      description: 'Keeps the player’s progress between plays: the level and checkpoint they reached, lives, what they carry, and what they collected or opened. Saved at checkpoints, when a level is won and when the game closes. The title screen offers Continue and New game; “Always” without a title screen continues by itself. Play in the editor keeps its own save (Play menu › Clear saved progress).',
      group: 'Saving',
    },
    continueText: { type: 'string', default: 'Continue', label: 'Continue', group: 'Saving', when: { save: ['auto', 'on'] } },
    newGameText: { type: 'string', default: 'New game', label: 'New game', group: 'Saving', when: { save: ['auto', 'on'] } },
    newGameAsk: { type: 'string', default: 'Start a new game? Your saved progress will be replaced.', label: 'New game asks', description: 'Asked before New game replaces a save: the question, then what it means.', group: 'Saving', when: { save: ['auto', 'on'] } },
    transition: { type: 'select', picker: 'transition', default: 'fade', options: SCENE_CHANGES, label: 'Scene change', description: 'How the view goes from one scene to the next: a restart, the next level, a Teleport to another scene, Continue, Quit to title.', group: 'Scene change' },
    transitionTime: { type: 'number', default: 0.5, min: 0.1, max: 3, step: 0.05, unit: 's', label: 'Time', description: 'Going out and coming back in, together (More: each on its own).', group: 'Scene change', when: { transition: KINDS } },
    transitionColor: { type: 'color', default: '#000000', label: 'Color', group: 'Scene change', when: { transition: KINDS } },
    transitionDirection: { type: 'select', default: 'right', options: DIRECTIONS, label: 'Direction', description: 'The way the color moves across the view.', group: 'Scene change', when: { transition: ['wipe', 'shutter'] } },
    transitionOut: { type: 'number', default: 0, zero: 'Half the time', min: 0, max: 3, step: 0.05, unit: 's', label: 'Going out', description: 'Seconds the old scene takes to go (Half the time: half of Time).', group: 'More: Scene change', when: { transition: KINDS } },
    transitionIn: { type: 'number', default: 0, zero: 'Half the time', min: 0, max: 3, step: 0.05, unit: 's', label: 'Coming in', description: 'Seconds the new scene takes to show.', group: 'More: Scene change', when: { transition: KINDS } },
    transitionEase: { type: 'select', default: 'smooth', options: [{ value: 'smooth', label: 'Smooth' }, { value: 'linear', label: 'Even' }, { value: 'both', label: 'Gentle' }, { value: 'steps', label: 'Steps (retro)' }], label: 'Easing', description: 'Smooth: eases into the cover and out of it. Gentle: slow at both ends. Steps: a few even steps, like old consoles.', group: 'More: Scene change', when: { transition: KINDS } },
    transitionEdge: { type: 'select', default: 'soft', options: [{ value: 'soft', label: 'Soft' }, { value: 'hard', label: 'Hard' }], label: 'Edge', description: 'A soft edge (dithered in pixel art) or a hard one.', group: 'More: Scene change', when: { transition: ['iris', 'wipe', 'shutter', '*'] } },
    transitionAt: { type: 'entity', auto: { behaviors: ['PlatformerCharacter', 'TopDownCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'], tag: 'player' }, label: 'Iris closes on', description: 'The object the circle closes on (empty: the player). It opens on the new scene’s player.', group: 'More: Scene change', when: { transition: ['iris'] } },
    winEvent: { type: 'string', default: '', label: 'Wins on event', description: 'A game event that wins, for the game’s own code (game.events.emit("goal-reached")); empty: none.', group: 'More' },
    livesIcon: { type: 'string', default: '', label: 'Lives picture', description: 'A small portrait from the project (e.g. art/hero.png), or a built-in icon such as heart, star or gem. Leave blank for the original character.', group: 'More' },
    showStatus: { type: 'boolean', default: true, label: 'Lives and time on screen', group: 'More' },
    fade: { type: 'boolean', default: true, label: 'Fade when a life is lost', description: 'The view dims and comes back with the lives left.', group: 'More' },
    winSound: { type: 'sound', default: 'builtin:level-complete', label: 'Win sound', group: 'More' },
    loseSound: { type: 'sound', default: 'builtin:defeat', label: 'Game-over sound', group: 'More' },
    fallSound: { type: 'sound', default: 'builtin:hurt', label: 'Fall sound', group: 'More' },
    menuSound: { type: 'sound', default: 'builtin:ui-click', label: 'Menu sound', description: 'Moving between choices on a screen (empty: silent).', group: 'More' },
    startText: { type: 'string', default: 'Start', label: 'Start', description: 'The title card’s button when there is no saved game.', group: 'More: Screen buttons' },
    nextText: { type: 'string', default: 'Next level', label: 'Next level', group: 'More: Screen buttons' },
    againText: { type: 'string', default: 'Play again', label: 'Play again', group: 'More: Screen buttons' },
    tryAgainText: { type: 'string', default: 'Try again', label: 'Try again', description: 'Game over’s button (“Start over” when there is a checkpoint to continue from).', group: 'More: Screen buttons' },
    startOverText: { type: 'string', default: 'Start over', label: 'Start over', group: 'More: Screen buttons' },
    backText: { type: 'string', default: 'Back', label: 'Back', description: 'Going back from a page of the menus (How to play, Settings, “Start a new game?”).', group: 'More: Screen buttons' },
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
    let screen: { kind: CardKind; title: string; text: string; accent: string; texts?: CardTexts } | null = null
    let started = false
    // The pause menu is open (its page: the menu, how to play, settings).
    let menu: 'pause' | 'help' | 'settings' | null = null
    // The Settings screen while it shows (from the pause menu or the title card).
    let settingsMenu: SettingsMenu | null = null
    // A scene change was asked for from a card (Continue, Restart...): further picks wait.
    let leaving = false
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
    // The pointer was locked last frame (a lock the player lets go with Esc pauses).
    let wasLocked = false
    // The left stick's last way on a card (menus move once per push).
    let stickWay = 0
    // The card shown is a UI document (its file), not the built-in card: game.screens draws it and reads its keys.
    let docCard: string | null = null

    const ui = () => gameplayUI(game)
    const counted = () => params.lives > 0 && counting
    /** Whether the game saves progress: always, never, or (the default) when there is a title screen to offer Continue on. */
    const saving = (): boolean => params.save === 'on' || (params.save === 'auto' && params.title)
    setSaving(game, saving)
    setSceneTransition(game, () => sceneChangeTransition(params))
    /** The pause menu opens here: on, or (Automatic) unless the game's own code reads the pause keys. */
    const pauseMenuOn = (): boolean => params.pauseMenu === 'on' || (params.pauseMenu === 'auto' && !gameReadsPause(game))
    const sound = (ref: string) => {
      if (ref) game.sound.play(ref, { group: 'interface', volume: 0.6 })
    }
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
    // A card takes the controller's bottom face button (named as the controller in use names it), whatever jump is now.
    const keys = () => (game.input.device === 'gamepad' ? [game.input.hint('GamepadA') || 'A'] : ['Space', 'Enter'])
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
      ui().setStatus({ lives: counted() ? lives : null, livesIcon: params.livesIcon.trim(), time: left === null ? null : clock(left), timeLabel, hurry: left !== null && left <= 10, goal: g })
    }

    /** How to play: the goal and the controls (built from the controls and the character), in the device's names. */
    const howToPlay = (): HelpSpec => {
      const text = params.helpText.trim()
      return { goal: goalLine(), controls: text ? [] : controlsHint(game, game.input.device, abilities ?? undefined), text: text ? fillHint(game, text) : undefined }
    }

    /** Shows a card. Title, win and game over stop the world (it stays drawn); the pause menu's pages show while the game is paused. */
    /** The card's UI document, when the project has one for it (empty: the built-in card). */
    const docFor = (kind: CardKind): string => (kind === 'title' ? params.titleScreen : kind === 'pause' ? params.pauseScreen : kind === 'win' ? params.winScreen : kind === 'lose' ? params.loseScreen : '').trim()
    const closeDocCard = () => {
      if (!docCard) return
      game.screens.close(docCard)
      docCard = null
    }
    const showCard = (kind: CardKind, title: string, text: string, accent: string, list: Choice[], pick = 0, texts?: CardTexts) => {
      screen = { kind, title, text, accent, texts }
      choices = list
      selected = Math.max(0, Math.min(list.length - 1, pick))
      screenFor = 0
      leaving = false
      if (kind === 'title' || kind === 'win' || kind === 'lose') {
        game.time.scale = 0
        freeMouse(true)
      }
      ui().setLook(look())
      const file = docFor(kind)
      if (docCard && docCard !== file) closeDocCard()
      if (file) {
        // The project's own screen: game.screens draws it; its buttons come back here (rules.run).
        ui().onScreenChoice(null)
        ui().hideScreen()
        docCard = file
        const shown = screen
        openRulesScreen(game, file, guard(kind), list[selected]?.id).catch((error: unknown) => {
          console.warn(`GameRules: ${error instanceof Error ? error.message : String(error)} The built-in card shows instead.`)
          if (docCard !== file || screen !== shown) return
          docCard = null
          drawCard()
          ui().onScreenChoice((i) => pick_(i), (i) => {
            if (i === selected || !choices[i]) return
            selected = i
            drawCard()
          })
        })
        return
      }
      drawCard()
      ui().onScreenChoice(
        (i) => pick_(i),
        (i) => {
          if (i === selected || !choices[i]) return
          selected = i
          drawCard()
        },
      )
    }
    /** The key that goes back on this card, and what it does (none on title, win and game over). */
    const backHint = (): { key: string; label: string } | undefined => {
      if (!screen) return undefined
      const pad = game.input.device === 'gamepad'
      if (screen.kind === 'pause') return { key: game.input.hint('pause') || (pad ? 'Start' : 'Esc'), label: params.resumeText || 'Resume' }
      if (screen.kind === 'help' || screen.kind === 'confirm') return { key: pad ? 'B' : 'Esc', label: params.backText || 'Back' }
      return undefined
    }
    /** The title card's subtitle and picture (ScreenStyle sets where the cards sit and how they look). */
    const titleExtras = (kind: CardKind) =>
      kind === 'title' ? { subtitle: params.subtitle || undefined, image: params.titleImage ? game.url(params.titleImage) : undefined, imageHeight: params.titleImageSize } : {}
    const drawCard = () => {
      if (!screen) return
      if (settingsMenu) return settingsMenu.draw()
      if (docCard) return
      // The title card and the pause menu's "How to play" say how to play under the goal.
      const how = (screen.kind === 'title' && params.help) || screen.kind === 'help' ? howToPlay() : null
      ui().showScreen({ kind: screen.kind, title: screen.title, text: screen.text, choices: choices.map((c) => c.label), selected, accent: screen.accent, backdrop: params.backdrop, keys: keys(), back: backHint(), controls: how?.controls, controlsText: how?.text, ...titleExtras(screen.kind), choiceParams: choices.map((c) => c.param ?? ''), ...(screen.texts ? { textParams: screen.texts } : {}) })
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
    /**
     * A moment before a card's keys count, so a jump pressed as the player was caught doesn't restart at once.
     * The title interrupts nothing: a press as it appears is meant for it.
     */
    const guard = (kind: CardKind) => (kind === 'win' || kind === 'lose' ? 0.7 : kind === 'title' ? 0 : 0.1)
    const pick_ = (i: number) => {
      const c = choices[i]
      if (!c || leaving || !screen || screenFor < guard(screen.kind)) return
      selected = i
      c.run()
    }
    /** Behaviors still update behind a card (time stands still): a click on its buttons must not catch the mouse. */
    const freeMouse = (on: boolean) => (game.input as { freePointer?: (on: boolean) => void }).freePointer?.(on)
    const closeCard = () => {
      settingsMenu = null
      closeDocCard()
      screen = null
      choices = []
      ui().onScreenChoice(null)
      ui().hideScreen()
      freeMouse(false)
    }
    /** Leaves for another scene from a card: the card stays (under the fade) and takes no more picks. */
    const leave = (go: () => Promise<unknown>) => {
      leaving = true
      ui().onScreenChoice(null)
      void go().catch(() => {
        leaving = false
      })
    }

    // --- saved progress ------------------------------------------------------------------------

    const store = savesOf(game)
    /** Saves where the run is now (when the game saves). */
    const autosave = () => {
      if (saving() && state === 'playing') saveProgress(game)
    }
    /** Says once (kindly) that an earlier save couldn't be used. */
    const saveProblem = () => {
      const problem = store.problem
      if (!problem || !saving()) return
      store.problem = null
      ui().message(problem === 'unavailable' ? 'This browser can’t keep saved games, so progress won’t be saved.' : 'Your saved game couldn’t be loaded, so a new game starts.', 4)
    }
    const continueSaved = (instant = false) => {
      leave(async () => {
        const ok = await continueGame(game, { instant })
        // The saved level isn't in the game anymore: play starts here (the message said so).
        if (!ok) {
          leaving = false
          if (state === 'title') begin()
          else {
            holdPlayer(game, false)
            fire(game, entity, 'started', { goal })
            startHelp()
            autosave()
          }
        }
      })
    }

    // --- the loop's screens ---------------------------------------------------------------------

    const begin = () => {
      state = 'playing'
      closeCard()
      game.time.scale = 1
      holdPlayer(game, false)
      fire(game, entity, 'started', { goal })
      autosave()
    }

    /** The title card: Start, or Continue and New game when there is saved progress. */
    const showTitle = (pickAt = 0) => {
      titleShown(game)
      // With a title picture (a logo) the title text shows only when written.
      const name = params.titleText || (params.titleImage ? '' : (game as { projectName?: string }).projectName || 'Ready?')
      const saved = saving() && !!store.progress
      const list: Choice[] = saved
        ? [
            { id: 'continue', label: params.continueText || 'Continue', run: () => continueSaved(), param: 'continueText' },
            { id: 'newGame', label: params.newGameText || 'New game', run: askNewGame, param: 'newGameText' },
          ]
        : [{ id: 'start', label: params.startText || 'Start', run: begin, param: 'startText' }]
      if (params.settings) list.push({ id: 'settings', label: params.settingsText || 'Settings', run: () => openSettings('title', list.length - 1), param: 'settingsText' })
      showCard('title', name, goalLine(), params.titleColor, list, pickAt, { title: 'titleText', subtitle: 'subtitle' })
    }

    /** The Settings screen; its Back comes back to the menu or the title card, on Settings. */
    const openSettings = (from: 'pause' | 'title', at: number) => {
      if (from === 'pause') menu = 'settings'
      const title = params.settingsText || 'Settings'
      showCard('settings', title, '', params.titleColor, [], 0, { title: 'settingsText' })
      settingsMenu = new SettingsMenu(game, {
        title,
        accent: params.titleColor,
        backdrop: params.backdrop,
        sound: () => sound(params.menuSound),
        backLabel: params.backText || 'Back',
        close: () => {
          settingsMenu = null
          if (from === 'pause') showPauseMenu(at)
          else showTitle(at)
        },
      })
      settingsMenu.show()
    }

    /** New game over a save asks first; Back (the picked choice) keeps the save. */
    const askNewGame = () => {
      const [question, more] = splitAsk(params.newGameAsk || 'Start a new game?')
      showCard('confirm', question, more, params.titleColor, [
        {
          id: 'newGame',
          label: params.newGameText || 'New game',
          run: () => {
            newGame(game)
            begin()
          },
          param: 'newGameText',
        },
        { id: 'back', label: params.backText || 'Back', run: showTitle, param: 'backText' },
      ], 1, { title: 'newGameAsk', text: 'newGameAsk' })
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
      if (menu) resumeGame()
      // Won with a next level: the save points at its start (quitting on the card continues there).
      if (saving() && params.next) {
        const now = captureProgress(game)
        const next = params.next.endsWith('.scene.json') ? params.next : `${params.next}.scene.json`
        saveProgress(game, { ...now, scene: next, checkpoint: null, arrive: undefined, entry: now.inventory })
      }
      state = 'won'
      holdPlayer(game, true)
      ui().setStatus(null)
      if (params.winSound) game.sound.play(params.winSound)
      fire(game, entity, 'won', { goal, time: played })
      const list: Choice[] = []
      if (params.next) list.push({ id: 'next', label: params.nextText || 'Next level', run: () => leave(() => goToLevel(game, params.next)), param: 'nextText' })
      list.push({ id: 'again', label: params.againText || 'Play again', run: () => leave(() => restartLevel(game, { fresh: true })), param: 'againText' })
      // A moment to see it (the exit's sparkle, the last coin) before the world stops.
      game.after(0.6, () => showCard('win', params.winText || 'Level complete!', summary(), params.winColor, list, 0, { title: 'winText' }))
    }

    const lose = (why: 'defeated' | 'fell' | 'time' | 'link') => {
      if (state !== 'playing') return
      if (menu) resumeGame()
      state = 'lost'
      holdPlayer(game, true)
      ui().setStatus(null)
      // A defeat already played its sad phrase (Health's defeat sound).
      if (params.loseSound && why !== 'defeated') game.sound.play(params.loseSound)
      fire(game, entity, 'lost', { why, time: played })
      // The game said so (a castle fell, a friend was lost) with lives to spare: the title says it, not the lives.
      const text = why === 'time' ? 'Time’s up' : why === 'fell' && !counted() ? 'You fell' : counted() && lives <= 0 ? 'Out of lives' : ''
      const list: Choice[] = []
      const back = checkpointOf(game)
      if (back) list.push({ id: 'continue', label: params.continueText || 'Continue', run: () => carryOn(back), param: 'continueText' })
      list.push({ id: back ? 'startOver' : 'tryAgain', label: back ? params.startOverText || 'Start over' : params.tryAgainText || 'Try again', run: () => leave(() => restartLevel(game, { fresh: true })), param: back ? 'startOverText' : 'tryAgainText' })
      if (params.fade) ui().fade(0.35, 0.8, params.backdrop)
      // The defeat plays out (the hero falls) before the card.
      game.after(why === 'defeated' ? 1.1 : 0.5, () => showCard('lose', params.loseText || 'Game over', text, params.loseColor, list, 0, { title: 'loseText' }))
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

    // --- the pause menu -------------------------------------------------------------------------

    const openPause = () => {
      if (state !== 'playing' || screen || menu || game.paused || !pauseMenuOn()) return
      endHelp()
      game.pause()
      menu = 'pause'
      showPauseMenu()
      fire(game, entity, 'paused', {})
    }
    const showPauseMenu = (pickAt = 0) => {
      menu = 'pause'
      const list: Choice[] = [{ id: 'resume', label: params.resumeText || 'Resume', run: () => resumeGame(), param: 'resumeText' }]
      if (params.restartText) list.push({ id: 'restart', label: params.restartText, run: () => {
        closePause()
        leave(() => restartLevel(game))
      }, param: 'restartText' })
      if (params.help && params.helpLabel) list.push({ id: 'help', label: params.helpLabel, run: () => showHowToPlay(), param: 'helpLabel' })
      if (params.settings) {
        const at = list.length
        list.push({ id: 'settings', label: params.settingsText || 'Settings', run: () => openSettings('pause', at), param: 'settingsText' })
      }
      if (params.title && params.quitText) list.push({ id: 'quit', label: params.quitText, run: () => {
        closePause()
        leave(() => quitToTitle(game))
      }, param: 'quitText' })
      showCard('pause', params.pauseText || 'Paused', '', params.titleColor, list, pickAt, { title: 'pauseText' })
    }
    const showHowToPlay = () => {
      menu = 'help'
      showCard('help', params.helpLabel || 'How to play', goalLine(), params.titleColor, [{ id: 'back', label: params.backText || 'Back', run: () => showPauseMenu(choicesIndexOfHelp()), param: 'backText' }], 0, { title: 'helpLabel' })
    }
    /** Where "How to play" sits in the menu (Back lands on it). */
    const choicesIndexOfHelp = () => 1 + (params.restartText ? 1 : 0)
    /** Closes the menu's card (the game stays paused: a restart or a quit follows). */
    const closePause = () => {
      menu = null
      closeCard()
    }
    const resumeGame = () => {
      closePause()
      game.resume()
      fire(game, entity, 'resumed', {})
    }

    // --- card keys ------------------------------------------------------------------------------

    /**
     * Up and down on the arrows, W/S, the d-pad or the left stick: one step per push. The arrows and
     * W/S also move "move", so a key and the way "move" points count once together.
     */
    const moveKeys = (): -1 | 0 | 1 => {
      const y = game.input.move.y
      const way = y > 0.6 ? -1 : y < -0.6 ? 1 : 0
      const pushed = way !== 0 && way !== stickWay ? way : 0
      stickWay = way
      if (UP.some((k) => menuPressed(game, k))) return -1
      if (DOWN.some((k) => menuPressed(game, k))) return 1
      return pushed as -1 | 0 | 1
    }
    /** A card's keys: move the pick, take it, or go back. */
    const cardKeys = (dt: number) => {
      if (!screen) return
      screenFor += dt
      // The card's key names (and the title's controls) follow the device in use.
      if (game.input.device !== helpDevice) {
        helpDevice = game.input.device
        drawCard()
      }
      // The Settings screen reads its own keys, with its own moment before they count (left and right
      // change values; it waits for a key to rebind).
      if (settingsMenu) return settingsMenu.frame(dt)
      // A card drawn from a UI document: game.screens reads its keys (its buttons come back through rules.run).
      if (docCard) return
      if (screenFor < guard(screen.kind) || leaving) return
      const kind = screen.kind
      // The pause action (Esc, Start) closes the pause menu; on its pages, and on "New game?", it goes back.
      const back = menuPressed(game, 'pause') || BACK.some((k) => menuPressed(game, k))
      if (back && (kind === 'pause' || kind === 'help' || kind === 'confirm')) {
        sound(params.menuSound)
        if (kind === 'pause') resumeGame()
        else if (kind === 'help') showPauseMenu(choicesIndexOfHelp())
        else showTitle()
        return
      }
      const step = choices.length > 1 ? moveKeys() : 0
      if (step) {
        selected = (selected + choices.length + step) % choices.length
        sound(params.menuSound)
        drawCard()
      } else if (CONFIRM.some((k) => menuPressed(game, k))) pick_(selected)
    }

    /** When the player last came back after a lost life (game seconds, -1 not yet), and whether a fall right after was said. */
    let backAt = -1
    let warnedFall = false
    const rules: LoopRules = {
      lifeLost(_who, why) {
        if (state === 'lost') return 'over'
        if (state !== 'playing') return 'back'
        if (why === 'fell' && !params.falls) return 'back'
        // A fall right after coming back: where the player comes back has no ground that holds it (it would
        // lose every life without anyone pressing a key). Said once, for the play test and the console.
        if (why === 'fell' && backAt >= 0 && game.time.elapsed - backAt < 1.5 && !warnedFall) {
          warnedFall = true
          console.warn('GameRules: the player fell again right after coming back: where it starts or comes back (the start, a checkpoint) has no solid ground under it.')
        }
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
      canSave() {
        // On the title, win or game-over card, the last save stays (it is the better place to continue).
        return state === 'playing' && !leaving
      },
    }
    setLoopRules(game, rules)

    /** What the buttons' actions of a card drawn from a UI document do (their choice on the card), and what rules.* reads. */
    const CHOICE_IDS: Record<string, readonly string[]> = { start: ['start'], continue: ['continue'], newGame: ['newGame'], resume: ['resume'], restart: ['restart', 'again', 'tryAgain', 'startOver'], next: ['next'], quit: ['quit'], help: ['help'], settings: ['settings'] }
    const screenRules = {
      run(action: string): boolean {
        const ids = CHOICE_IDS[action]
        const i = screen && ids ? choices.findIndex((c) => ids.includes(c.id)) : -1
        if (i >= 0) {
          pick_(i)
          return true
        }
        // Esc on the card, or a "Close" button: what the card's back does.
        if (action === 'close' || action === 'resume') {
          if (menu) {
            resumeGame()
            return true
          }
          return action === 'close'
        }
        if (action === 'restart' && state === 'playing') {
          if (menu) closePause()
          leave(() => restartLevel(game, { fresh: true }))
          return true
        }
        // "Quit" on a win or game-over screen of the game's own (the built-in cards don't offer it).
        if (action === 'quit' && params.title && state !== 'title') {
          if (menu) closePause()
          leave(() => quitToTitle(game))
          return true
        }
        if (action === 'next' && params.next && state !== 'title') {
          leave(() => goToLevel(game, params.next))
          return true
        }
        return false
      },
      read(key: string): unknown {
        const limit = goal === 'survive' ? params.surviveFor : params.timeLimit
        switch (key) {
          case 'lives':
            return counted() ? lives : null
          case 'time':
            return played
          case 'timeLeft':
            return limit > 0 ? Math.max(0, limit - played) : null
          case 'goal':
            return goalLine()
          case 'text':
            return screen?.text ?? ''
          case 'state':
            return state
          case 'saved':
            return saving() && !!store.progress
          case 'checkpoint':
            return !!checkpointOf(game)
          case 'next':
            return !!params.next
          case 'title':
            return params.titleText || (game as { projectName?: string }).projectName || ''
          case 'howToPlay':
            return howToPlay()
          default:
            return undefined
        }
      },
      get menuSound() {
        return params.menuSound
      },
    }
    setScreenRules(game, screenRules)
    // An exported game's window lost focus: the pause menu, when it's on.
    onFocusLost(game, () => {
      if (params.pauseOnBlur) openPause()
    })

    /** The player is back after a lost life: the view clears and says how many are left. */
    const comeBack = () => {
      if (!pendingBack || state !== 'playing') return
      pendingBack = false
      backAt = game.time.elapsed
      if (params.fade) ui().fade(0, 0.55, params.backdrop)
      if (counted()) ui().banner(`× ${lives}`, 'life', 2, params.livesIcon.trim())
    }
    game.events.on('player-respawned', () => game.after(0.3, comeBack))
    if (params.winEvent.trim()) game.events.on(params.winEvent.trim(), () => win())

    return {
      /** Its words changed by hand in the editor's paused game: the card showing now says them at once. */
      edited(change) {
        if (!change.params || !screen) return
        // The card showing now got a file of its own (Make this screen my own), or lost it (undo): shown again from it.
        const files: Partial<Record<CardKind, string>> = { title: 'titleScreen', pause: 'pauseScreen', win: 'winScreen', lose: 'loseScreen' }
        const fileParam = files[screen.kind]
        if (fileParam && change.params.includes(fileParam) && (docCard ?? '') !== docFor(screen.kind)) {
          const shown = screen
          if (!docFor(shown.kind)) closeDocCard()
          showCard(shown.kind, shown.title, shown.text, shown.accent, choices, selected, shown.texts)
          return
        }
        const words = params as unknown as Record<string, unknown>
        const said = (param: string | undefined) => (param && typeof words[param] === 'string' && words[param] ? (words[param] as string) : null)
        for (const choice of choices) choice.label = said(choice.param) ?? choice.label
        const texts = screen.texts
        if (screen.kind === 'confirm') [screen.title, screen.text] = splitAsk(params.newGameAsk || 'Start a new game?')
        else if (screen.kind === 'title') screen.title = params.titleText || (params.titleImage ? '' : (game as { projectName?: string }).projectName || 'Ready?')
        else screen.title = said(texts?.title) ?? screen.title
        drawCard()
      },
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
      /** The pause menu is open. */
      get menuOpen() {
        return menu !== null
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
      /** Opens the pause menu (when play is on and the menu isn't off). */
      pause() {
        openPause()
      },
      /** Saves now (whatever "Save progress" says). */
      save() {
        if (state === 'playing') saveProgress(game)
      },

      start() {
        // Without a HUD to set it, the loop's parts (lives, banner, screens) take the scene's look.
        if (params.look !== 'auto' || !game.findByBehavior('Hud').length) ui().setLook(look())
        abilities = playerAbilities(game)
        counting = livesCount()
        goal = resolveGoal()
        const continued = takeContinued(game)
        if (!restarted) saveProblem()
        if (state === 'title') {
          holdPlayer(game, true)
          showTitle()
        } else if (!started) {
          started = true
          // "Save progress: Always" without a title card: a saved game continues by itself as the game starts.
          if (!restarted && saving() && !params.title && store.progress && continuesByItself(game)) {
            holdPlayer(game, true)
            continueSaved(true)
            return
          }
          fire(game, entity, 'started', { goal })
          if (continued) {
            ui().message('Continuing where you left off', 2.5)
            if (inEditor(game)) console.info('GameRules: continued the saved game. Play menu › Clear saved progress starts a new one.')
          } else startHelp()
          autosave()
        }
        status()
      },

      update() {
        const real = game.time.unscaledDelta
        // Something else resumed the game (its own code) while the menu was open: the menu goes too.
        if (menu && !game.paused) closePause()
        if (screen) {
          cardKeys(real)
          return
        }
        if (state !== 'playing') return endHelp()
        // The pause action opens the pause menu; so does letting the mouse go with Esc in an exported game
        // (browsers keep that key). In the editor, Esc just frees the mouse to tune things while the game runs.
        const locked = game.input.pointerLocked
        const letGo = wasLocked && !locked && !inEditor(game) && performance.now() - ((game.input as { unlockAsked?: number }).unlockAsked ?? 0) > 400
        wasLocked = locked
        if (menuPressed(game, 'pause') || letGo) {
          openPause()
          if (menu) return
        }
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

      /** While the game is paused: the pause menu's keys. */
      pausedUpdate(dt: number) {
        if (menu && screen) cardKeys(dt)
      },

      destroy() {
        if (loopRules(game) === rules) setLoopRules(game, null)
        setScreenRules(game, null)
        closeDocCard()
        // Saving is the game's choice: it stays as these rules said for scenes without rules of their own.
        setSaving(game, saving())
        onFocusLost(game, null)
        if (menu && game.paused) game.resume()
        ui().onScreenChoice(null)
        ui().setStatus(null)
        ui().showHelp(null)
        if (screen) ui().hideScreen()
        freeMouse(false)
        if (game.time.scale === 0) game.time.scale = 1
      },
    }
  },
})
