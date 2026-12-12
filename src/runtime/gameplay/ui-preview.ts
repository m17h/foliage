/**
 * The editor's preview of the built-in screens and HUD (no game running):
 * the same `GameplayUI` a game draws with, on a page element of the
 * editor's, showing each card GameRules makes (title, pause, settings, how
 * to play, win, game over) or the HUD with made-up values, in the look and
 * the ScreenStyle the scene's cards set. What is drawn is exactly what a
 * game draws; only the values (hearts, coins, the goal) are samples.
 */
import { PerspectiveCamera } from 'three'
import type { Game } from '../api'
import { SettingsMenu } from './settings-menu'
import { GameplayUI, type HelpControl, type HudLook, type HudSettings, type ScreenSpec } from './ui'
import { styleFromParams, type UiPart } from './ui-style'

export const PREVIEW_SCREENS = ['title', 'pause', 'settings', 'help', 'win', 'lose', 'hud', 'dialog'] as const
export type PreviewScreen = (typeof PREVIEW_SCREENS)[number]
export const PREVIEW_SCREEN_LABELS: Readonly<Record<PreviewScreen, string>> = {
  title: 'Title',
  pause: 'Pause',
  settings: 'Settings',
  help: 'How to play',
  win: 'Win',
  lose: 'Game over',
  hud: 'HUD',
  dialog: 'Dialog',
}

/** The parts each preview shows (a click on one chooses its settings). */
export const PREVIEW_PARTS: Readonly<Record<PreviewScreen, readonly UiPart[]>> = {
  title: ['card'],
  pause: ['card'],
  settings: ['card'],
  help: ['card'],
  win: ['card'],
  lose: ['card'],
  hud: ['hud', 'status', 'boss', 'message', 'prompt', 'help'],
  dialog: ['dialog', 'hud', 'status'],
}

/** Which preview shows a part (the first that has it). */
export function screenForPart(part: UiPart): PreviewScreen {
  return part === 'card' ? 'title' : part === 'dialog' ? 'dialog' : 'hud'
}

/** What the preview reads: the scene's GameRules, Hud and ScreenStyle settings (null: none in the scene). */
export interface PreviewInputs {
  rules: Readonly<Record<string, unknown>> | null
  hud: Readonly<Record<string, unknown>> | null
  style: Readonly<Record<string, unknown>> | null
  sceneMode: '2d' | '3d'
  projectName: string
  /** What the level holds, for the goal line: an exit, coins, enemies. */
  level?: { exit: boolean; collect: number; enemies: number }
}

const str = (p: Readonly<Record<string, unknown>> | null, key: string, d: string): string => (p && typeof p[key] === 'string' ? (p[key] as string) : d)
const bool = (p: Readonly<Record<string, unknown>> | null, key: string, d: boolean): boolean => (p && typeof p[key] === 'boolean' ? (p[key] as boolean) : d)
const num = (p: Readonly<Record<string, unknown>> | null, key: string, d: number): number => (p && typeof p[key] === 'number' && Number.isFinite(p[key]) ? (p[key] as number) : d)
const LOOKS: readonly string[] = ['pixel', 'clean', 'storybook']

/** The look the game would draw in: the Game rules card's, else the HUD's, else Pixel in 2D and Clean in 3D (as GameRules and Hud decide). */
export function previewLook(inputs: PreviewInputs, of: 'screens' | 'hud' = 'screens'): HudLook {
  const scene: HudLook = inputs.sceneMode === '2d' ? 'pixel' : 'clean'
  const hudLook = inputs.hud && LOOKS.includes(str(inputs.hud, 'look', 'auto')) ? (str(inputs.hud, 'look', 'auto') as HudLook) : scene
  if (of === 'hud' && inputs.hud) return hudLook
  const rulesLook = str(inputs.rules, 'look', 'auto')
  if (LOOKS.includes(rulesLook)) return rulesLook as HudLook
  return inputs.hud ? hudLook : scene
}

/** "1:05" from seconds. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

/** The goal line the rules would show (Automatic: guessed from what the level holds). */
export function previewGoalLine(inputs: PreviewInputs): string {
  const r = inputs.rules
  let goal = str(r, 'goal', 'auto')
  const level = inputs.level ?? { exit: false, collect: 0, enemies: 0 }
  if (goal === 'auto') goal = level.exit ? 'exit' : level.collect > 0 ? 'collect' : level.enemies > 0 ? 'defeat' : 'none'
  const collect = str(r, 'collect', 'coins')
  if (goal === 'exit') return 'Reach the exit'
  if (goal === 'collect') {
    const n = num(r, 'collectCount', 0) || level.collect || 10
    return `Collect ${num(r, 'collectCount', 0) > 0 ? n : `all ${n}`} ${collect}`
  }
  if (goal === 'survive') return `Survive ${clock(num(r, 'surviveFor', 60))}`
  if (goal === 'defeat') return level.enemies === 1 ? 'Defeat the enemy' : level.enemies === 2 ? 'Defeat both enemies' : `Defeat all ${level.enemies || 3} enemies`
  return ''
}

const SAMPLE_CONTROLS: HelpControl[] = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
  { keys: 'E', label: 'Use' },
]

/** A card as GameRules draws it, from its settings (`kind`: the card; samples where the game would fill in values). */
export function previewScreenSpec(kind: Exclude<PreviewScreen, 'hud' | 'dialog' | 'settings'>, inputs: PreviewInputs, url: (path: string) => string): ScreenSpec {
  const r = inputs.rules
  const label = (key: string, d: string) => str(r, key, d) || d
  const accent = str(r, 'titleColor', '#8fd0ff')
  const backdrop = str(r, 'backdrop', '#0b0814')
  const keys = ['Space', 'Enter']
  const goal = previewGoalLine(inputs)
  const helpOn = bool(r, 'help', true)
  const helpText = str(r, 'helpText', '').trim()
  const how = helpOn ? (helpText ? { controlsText: helpText } : { controls: SAMPLE_CONTROLS }) : {}
  if (kind === 'title') {
    const image = str(r, 'titleImage', '')
    const choices = [label('startText', 'Start')]
    if (bool(r, 'settings', true)) choices.push(label('settingsText', 'Settings'))
    return {
      kind,
      title: str(r, 'titleText', '') || (image ? '' : inputs.projectName || 'Ready?'),
      text: goal,
      choices,
      selected: 0,
      accent,
      backdrop,
      keys,
      ...how,
      subtitle: str(r, 'subtitle', '') || undefined,
      image: image ? url(image) : undefined,
      imageHeight: num(r, 'titleImageSize', 28),
    }
  }
  if (kind === 'pause') {
    const choices = [label('resumeText', 'Resume')]
    if (str(r, 'restartText', 'Restart level')) choices.push(str(r, 'restartText', 'Restart level'))
    if (helpOn && str(r, 'helpLabel', 'How to play')) choices.push(str(r, 'helpLabel', 'How to play'))
    if (bool(r, 'settings', true)) choices.push(label('settingsText', 'Settings'))
    if (bool(r, 'title', false) && str(r, 'quitText', 'Quit to title')) choices.push(str(r, 'quitText', 'Quit to title'))
    return { kind, title: label('pauseText', 'Paused'), text: '', choices, selected: 0, accent, backdrop, keys, back: { key: 'Esc', label: label('resumeText', 'Resume') } }
  }
  if (kind === 'help') return { kind, title: label('helpLabel', 'How to play'), text: goal, choices: [label('backText', 'Back')], selected: 0, accent, backdrop, keys, back: { key: 'Esc', label: label('backText', 'Back') }, ...(helpText ? { controlsText: helpText } : { controls: SAMPLE_CONTROLS }) }
  if (kind === 'win') {
    const choices = str(r, 'next', '') ? [label('nextText', 'Next level'), label('againText', 'Play again')] : [label('againText', 'Play again')]
    const collect = str(r, 'collect', 'coins')
    return { kind, title: label('winText', 'Level complete!'), text: `${collect.charAt(0).toUpperCase()}${collect.slice(1)} 10 / 10  ·  Time 1:05`, choices, selected: 0, accent: str(r, 'winColor', '#ffd34a'), backdrop, keys }
  }
  return { kind, title: label('loseText', 'Game over'), text: 'Out of lives', choices: [label('tryAgainText', 'Try again')], selected: 0, accent: str(r, 'loseColor', '#ff6b6b'), backdrop, keys }
}

/** The HUD's settings as the Hud behavior would set them (no Hud: hearts and coins, so the parts can be placed). */
export function previewHudSettings(inputs: PreviewInputs): Partial<HudSettings> {
  const h = inputs.hud
  const corner = str(h, 'corner', 'top-left')
  return {
    look: previewLook(inputs, 'hud'),
    health: (['hearts', 'bar', 'none'].includes(str(h, 'health', 'hearts')) ? str(h, 'health', 'hearts') : 'hearts') as HudSettings['health'],
    counters: str(h, 'counters', 'coins, keys').split(',').map((s) => s.trim()).filter((s) => s && s !== '*'),
    corner: (['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(corner) ? corner : 'top-left') as HudSettings['corner'],
    boss: bool(h, 'boss', true),
    perHeart: Math.max(0.1, num(h, 'perHeart', 1)),
    totals: bool(h, 'totals', true),
    showNames: bool(h, 'showNames', false),
    promptAt: 'screen',
  }
}

/** A stand-in for the game the UI draws for: no world, the keyboard, the project's files through `url`. */
function previewGame(host: HTMLElement, url: (path: string) => string, sceneMode: '2d' | '3d'): Game {
  const controls = [
    { action: 'jump', label: 'Jump', keyboard: 'Space', gamepad: 'A', gamepadFixed: false },
    { action: 'interact', label: 'Use', keyboard: 'E', gamepad: 'X', gamepadFixed: false },
  ]
  const game = {
    ui: host,
    sceneMode,
    time: { frame: 0, scale: 1 },
    input: { device: 'keyboard', hint: (a: string) => ({ interact: 'E', jump: 'Space', pause: 'Esc', GamepadA: 'A', GamepadB: 'B' })[a] ?? a },
    url,
    camera: new PerspectiveCamera(),
    findByBehavior: () => [],
    findByTag: () => [],
    settings: {
      volume: (g: string) => (g === 'music' ? 0.6 : 0.8),
      fullscreen: false,
      fullscreenAvailable: true,
      controls: () => controls,
    },
  }
  return game as unknown as Game
}

/** The preview on an element of the editor's page (it fills it). Call `show` again when a setting changes. */
export class ScreenPreview {
  readonly ui: GameplayUI
  private readonly game: Game
  private shown: PreviewScreen | null = null

  constructor(
    host: HTMLElement,
    private readonly url: (path: string) => string,
    sceneMode: '2d' | '3d',
  ) {
    this.game = previewGame(host, url, sceneMode)
    this.ui = new GameplayUI(this.game, { preview: true })
    this.ui.setSample({ health: { amount: 3, max: 5 }, counters: [] })
  }

  show(kind: PreviewScreen, inputs: PreviewInputs): void {
    const ui = this.ui
    ;(this.game as { sceneMode: string }).sceneMode = inputs.sceneMode
    ui.setStyle(inputs.style ? styleFromParams(inputs.style) : null)
    const screens = kind !== 'hud' && kind !== 'dialog'
    // The HUD under the cards too (a game shows it under the pause menu).
    const hud = previewHudSettings(inputs)
    ui.configure(hud)
    if (!inputs.hud && screens) ui.hideHud()
    const names = hud.counters?.length ? hud.counters : ['coins']
    ui.setSample({ health: { amount: 3, max: 5 }, counters: names.map((name, i) => ({ name, count: i === 0 ? 3 : 1, total: i === 0 ? 10 : null })) })
    ui.setLook(screens ? previewLook(inputs) : previewLook(inputs, 'hud'))
    const showStatus = bool(inputs.rules, 'showStatus', true)
    ui.setStatus(inputs.rules && showStatus ? { lives: 3, livesIcon: str(inputs.rules, 'livesIcon', '').trim(), time: num(inputs.rules, 'timeLimit', 0) > 0 ? clock(num(inputs.rules, 'timeLimit', 0)) : null, goal: { icon: 'coin', label: 'Coins', text: '3 / 10' } } : null)
    if (kind !== this.shown) {
      ui.closeDialog()
      ui.showHelp(null)
      ui.hideScreen()
    }
    this.shown = kind
    if (kind === 'hud') {
      ui.showHelp({ goal: previewGoalLine(inputs) || 'Reach the exit', controls: SAMPLE_CONTROLS })
      ui.prompt('Open', 'interact', null)
      ui.message('The gate is open', 3600)
      ui.bossBar('Boss', 0.65)
    } else if (kind === 'dialog') {
      if (!ui.dialogOpen) void ui.openDialog([{ name: 'Guide', text: 'Welcome, traveller! The lanterns went out last night.', choices: ['I’ll help', 'Not now'] }])
      ui.dialogInput(true, false, false)
    } else if (kind === 'settings') {
      const r = inputs.rules
      const menu = new SettingsMenu(this.game, { title: str(r, 'settingsText', 'Settings') || 'Settings', accent: str(r, 'titleColor', '#8fd0ff'), backdrop: str(r, 'backdrop', '#0b0814'), close: () => {}, backLabel: str(r, 'backText', 'Back') || 'Back' })
      ui.showScreen(menu.spec())
    } else ui.showScreen(previewScreenSpec(kind, inputs, this.url))
    ui.tick()
  }

  /** Keeps the HUD's samples showing (they fade like a game's when not called again). */
  tick(): void {
    if (this.shown === 'hud') {
      this.ui.prompt('Open', 'interact', null)
      this.ui.bossBar('Boss', 0.65)
    }
    this.ui.tick()
  }

  dispose(): void {
    this.ui.closeDialog()
    this.ui.dispose()
  }
}
