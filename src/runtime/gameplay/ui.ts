/**
 * The gameplay kit's screen parts, drawn in the game's own UI layer
 * (`game.ui`) so they scale with the window, show the same in Play and in
 * exported games, and follow the device the player uses: hearts or a health
 * bar, counters with icons, a prompt ("E  Open"), messages, a dialog box with
 * pages and choices, a boss bar. Three looks: `pixel` (blocky, whole-pixel
 * sizes for pixel art), `clean` (smooth glass for 3D) and `storybook`
 * (parchment and ink).
 *
 * One `GameplayUI` per game (`gameplayUI(game)`): the Hud behavior sets what
 * the HUD shows; Talk, Sign and the characters use the prompt and the dialog
 * whether or not a HUD is shown. Game code can still draw its own with
 * `game.addUI`. The parts are plain elements under one root
 * (`[data-gameplay-ui]`) so a menu builder can grow from them.
 *
 * Parts are tagged so they can be clicked in the paused game (runtime/edit/ui-pick.ts):
 * `data-ui-part` ("hud", "card"...), the card's `data-ui-screen`, `data-ui-param` on words
 * that come from a setting (GameRules' "startText"...) and the dialog box's `data-ui-source`
 * (the object that speaks).
 */
import { Box3, Vector3 } from 'three'
import type { Entity, Game } from '../api'
import { iconSvg, isBuiltinIcon } from './icons'
import { findPlayer, healthOf, iconFor, inventoryOf, lastUsable, linkUI, stillInScene } from './kit'
import { DEFAULT_UI_STYLE, PART_HOMES, anchorOf, inkOn, UI_FONT_FACE, fontEmOf, fadeColor, hudHome, pixelFrame, placeBox, placeCard, rgba, statusHome, styledTheme, type PartPlace, type Theme, type UiPart, type UiStyle } from './ui-style'

export const HUD_LOOKS = ['pixel', 'clean', 'storybook'] as const
export type HudLook = (typeof HUD_LOOKS)[number]
export const HUD_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type HudCorner = (typeof HUD_CORNERS)[number]

export interface HudSettings {
  look: HudLook
  health: 'hearts' | 'bar' | 'none'
  /** Counters to show, by name ("coins", "keys"); '*' shows every counter the player has. */
  counters: string[]
  corner: HudCorner
  /** A bar for a boss that fights the player. */
  boss: boolean
  /** Whose health it shows (default: the player). */
  target: Entity | null
  /** How many health points one heart is. */
  perHeart: number
  /** Counters show how many there are in all ("3 / 10") when the scene's pickups and chests tell. */
  totals: boolean
  /** Where the "interact" prompt is drawn: by the thing it uses, or at the bottom of the screen. */
  promptAt: 'object' | 'screen'
}

export interface DialogPage {
  text: string
  /** Who speaks (shown over the box). */
  name?: string
  /** Project image of the speaker. */
  portrait?: string
  /** Choices at the end of this page. */
  choices?: string[]
}

/**
 * A full-screen card over the game: the title, "Level complete!", "Game
 * over", the pause menu and its pages (how to play, "Start a new game?").
 * The game rules (GameRules) say what it reads and which choice is picked;
 * the player picks with the keys GameRules reads, the mouse, or a click.
 */
export interface ScreenSpec {
  kind: 'title' | 'win' | 'lose' | 'pause' | 'help' | 'confirm' | 'settings' | 'controls'
  title: string
  /** A line under the title ("Coins 10 / 10 · 1:23"). */
  text?: string
  /** The choices ("Play again", "Next level"); Space or Enter takes the picked one. */
  choices: string[]
  /** The choice shown picked (index). */
  selected: number
  /** Title and picked-choice color (CSS hex). */
  accent: string
  /** Color the game dims to behind the card (CSS hex). */
  backdrop: string
  /** Key hints under the choices ("Space", "Enter"). */
  keys?: string[]
  /** The key that goes back or closes the card, and what it does ("Esc", "Resume"). */
  back?: { key: string; label: string }
  /** How to play, on the card (the title): the controls ("Space" "Jump"), or a line written by hand. */
  controls?: HelpControl[]
  controlsText?: string
  /**
   * Settings rows (the Settings screen): per choice, what shows right of its label (a value, a bar
   * that ◀ ▶ change, key caps); null: a plain button. Without `rows` the choices are buttons.
   */
  rows?: (ScreenRow | null)[]
  /** Headings over the rows' key columns ("Keyboard", "Controller"). */
  columns?: string[]
  /** A line under the choices: what to press now, or what a press did. */
  note?: string
  /** A line right under the title, a little bigger than `text` (the title card's subtitle). */
  subtitle?: string
  /** A picture over the title (a logo): its URL, and its height in % of the view (default 28). */
  image?: string
  imageHeight?: number
  /** The setting whose value is each choice's words (GameRules "startText"; "" for none), for editing them in the paused game. */
  choiceParams?: string[]
  /** The settings whose values are the title, the line under it and the subtitle. */
  textParams?: { title?: string; text?: string; subtitle?: string }
}

/** Made-up values the editor's preview shows in the HUD (no game is running). */
export interface UiSample {
  health: { amount: number; max: number } | null
  counters: { name: string; count: number; total: number | null; icon?: string }[]
}

/** A settings row's right side. */
export interface ScreenRow {
  /** Shown as text ("80%", "On"). */
  value?: string
  /** A bar filled this much (0..1), with ◀ ▶ around it. */
  bar?: number
  /** Key caps, one per column ("Space", "A"); an empty one shows a dash. */
  keys?: string[]
  /** Waiting for a key for this row (it pulses). */
  waiting?: boolean
}

/** One control of the "how to play" hint: the key or button and what it does. */
export interface HelpControl {
  keys: string
  label: string
}

/** The "how to play" panel at the start: the goal and the controls. */
export interface HelpSpec {
  /** What to do ("Defeat both enemies"); empty: none. */
  goal?: string
  controls: HelpControl[]
  /** A line written by hand instead of the controls. */
  text?: string
}

/** The game rules' readout in the top corner: lives, time, the goal's count. */
export interface LoopStatus {
  /** Lives left (null: not counted). */
  lives: number | null
  /** The clock, as shown ("0:45"), or null. */
  time: string | null
  /** What the clock is for, before it ("Survive"); empty: the clock alone. */
  timeLabel?: string
  /** The clock is nearly out (it shows in warning red). */
  hurry?: boolean
  /** The goal's progress with its icon and what it counts ("sword", "Defeated", "0 / 2"), or null. */
  goal: { icon: string; label?: string; text: string } | null
}

const uis = new WeakMap<object, GameplayUI>()

/** The game's gameplay UI (made on first use; without a page, as in tests and the runtime harness, a silent stand-in). */
export function gameplayUI(game: Game): GameplayUI {
  let ui = uis.get(game)
  if (!ui) uis.set(game, (ui = typeof document === 'undefined' || !game.ui || typeof requestAnimationFrame === 'undefined' ? (headless() as GameplayUI) : new GameplayUI(game)))
  return ui
}

/**
 * The UI without a page: nothing is shown, but dialogs work as on screen
 * without the typing (next turns the page, up/down pick a choice), so
 * headless games and tests play conversations the same way.
 */
function headless(): Partial<GameplayUI> {
  const none = () => {}
  let d: { pages: DialogPage[]; page: number; choice: number; resolve: (choice: number) => void } | null = null
  let status: LoopStatus | null = null
  let help: HelpSpec | null = null
  let lastScreen: ScreenSpec | null = null
  let shownStyle: UiStyle = DEFAULT_UI_STYLE as UiStyle
  const end = (choice: number) => {
    const open = d
    d = null
    open?.resolve(choice)
  }
  return {
    look: 'pixel',
    get dialogOpen() {
      return !!d
    },
    configure: none,
    hideHud: none,
    tick: none,
    setLook: none,
    // The style is kept (not drawn), so headless games and tests can read it.
    setStyle: (style: UiStyle | null) => {
      shownStyle = style ?? (DEFAULT_UI_STYLE as UiStyle)
    },
    get styleShown() {
      return shownStyle
    },
    setSample: none,
    partElement: () => null,
    prompt: none,
    message: none,
    bossBar: none,
    onScreenChoice: none,
    fade: none,
    banner: none,
    // The readout and the help are kept (not drawn), so headless games and tests can read what would show.
    setStatus: (s: LoopStatus | null) => {
      status = s
    },
    get statusShown() {
      return status
    },
    showHelp: (spec: HelpSpec | null) => {
      help = spec
    },
    get helpShown() {
      return help
    },
    newTry: none,
    hudShows: () => false,
    get screenShown() {
      return false
    },
    // The card is kept (not drawn), so headless games and tests can read what would show.
    showScreen: (spec: ScreenSpec) => {
      lastScreen = spec
    },
    hideScreen: () => {
      lastScreen = null
    },
    get screenSpec() {
      return lastScreen
    },
    openDialog: (pages: DialogPage[]) => {
      end(-1)
      return new Promise<number>((resolve) => {
        d = { pages: pages.length ? pages : [{ text: '' }], page: 0, choice: 0, resolve }
      })
    },
    closeDialog: () => end(-1),
    dialogInput: (next: boolean, up: boolean, down: boolean) => {
      if (!d) return
      const choices = d.pages[d.page]!.choices ?? []
      if ((up || down) && choices.length) d.choice = (d.choice + (down ? 1 : -1) + choices.length) % choices.length
      if (!next) return
      if (choices.length) return end(d.choice)
      if (d.page + 1 < d.pages.length) {
        d.page++
        d.choice = 0
      } else end(-1)
    },
    dispose: () => end(-1),
  }
}

linkUI.message = (game, text) => gameplayUI(game).message(text)

function el(tag: string, style: Partial<CSSStyleDeclaration> = {}, parent?: HTMLElement): HTMLElement {
  const e = document.createElement(tag)
  Object.assign(e.style, style)
  if (parent) parent.appendChild(e)
  return e
}

export class GameplayUI {
  readonly root: HTMLElement
  private hudBox: HTMLElement
  private healthBox: HTMLElement
  private countersBox: HTMLElement
  private promptBox: HTMLElement
  private messageBox: HTMLElement
  private bossBox: HTMLElement
  private dialogBox: HTMLElement
  private statusBox: HTMLElement
  private bannerBox: HTMLElement
  private fadeBox: HTMLElement
  private screenBox: HTMLElement
  private helpBox: HTMLElement
  private help: HelpSpec | null = null
  private helpKey = ''
  /** The HUD and the readout fade while what matters (the player, pickups, enemies) is under them. */
  private underHud = { hud: false, status: false, checked: 0 }
  private screen: ScreenSpec | null = null
  private screenKey = ''
  private screenPick: ((choice: number) => void) | null = null
  private screenHover: ((choice: number) => void) | null = null
  private screenAdjust: ((choice: number, by: number, to?: number) => void) | null = null
  private status: LoopStatus | null = null
  private lastStatus = ''
  private bannerUntil = 0
  private settings: HudSettings = { look: 'pixel', health: 'none', counters: [], corner: 'top-left', boss: true, target: null, perHeart: 1, totals: true, promptAt: 'object' }
  /** What the prompt is about (drawn above it), or null: the bottom of the screen. */
  private promptFor: Entity | null = null
  private promptPlaced = ''
  /** Counters whose total was known once in this run: they keep showing it ("10 / 10" once all are taken). */
  private totalsKnown = new Set<string>()
  private hudOn = false
  private lastHealth = ''
  private lastCounters = ''
  private promptUntil = 0
  private promptText = ''
  private messageUntil = 0
  private boss: { name: string; fraction: number; until: number } | null = null
  private unit = 3
  private raf = 0
  private dialog: { pages: DialogPage[]; page: number; shown: number; choice: number; resolve: (choice: number) => void; done: boolean } | null = null
  /** What ScreenStyle set by hand (fonts, colors, places, sizes); the default changes nothing. */
  private style: UiStyle = DEFAULT_UI_STYLE as UiStyle
  private themeCache: { look: HudLook; style: UiStyle; theme: Theme } | null = null
  /** The view's size and edge margin, as last measured. */
  private view = { width: 960, height: 540, pad: '2.5%' }
  /** The font file loaded for the style (its path), so it loads once. */
  private fontLoaded = ''
  /** The editor's preview: made-up HUD values, nothing read from a game. */
  private sample: UiSample | null = null
  private readonly preview: boolean

  constructor(
    private readonly game: Game,
    options: { preview?: boolean } = {},
  ) {
    this.preview = !!options.preview
    const ui = game.ui
    this.root = el('div', { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', userSelect: 'none', zIndex: '5' }, ui)
    this.root.dataset.gameplayUi = ''
    this.hudBox = el('div', { position: 'absolute', display: 'none', flexDirection: 'column', gap: '0.45em', alignItems: 'flex-start' }, this.root)
    this.healthBox = el('div', { display: 'flex', alignItems: 'center', gap: '0.15em' }, this.hudBox)
    this.countersBox = el('div', { display: 'flex', flexDirection: 'column', gap: '0.3em' }, this.hudBox)
    this.bossBox = el('div', { position: 'absolute', left: '50%', bottom: '7%', transform: 'translateX(-50%)', width: 'min(60%, 34em)', display: 'none', flexDirection: 'column', gap: '0.25em', alignItems: 'center' }, this.root)
    this.promptBox = el('div', { position: 'absolute', left: '50%', bottom: '18%', transform: 'translateX(-50%)', display: 'none', alignItems: 'center', gap: '0.5em', padding: '0.35em 0.7em', whiteSpace: 'nowrap' }, this.root)
    this.messageBox = el('div', { position: 'absolute', left: '50%', top: '16%', transform: 'translateX(-50%)', display: 'none', padding: '0.55em 1em', maxWidth: '70%', textAlign: 'center', transition: 'opacity 0.25s' }, this.root)
    this.dialogBox = el('div', { position: 'absolute', left: '50%', bottom: '5%', transform: 'translateX(-50%)', width: 'min(86%, 46em)', minHeight: '6.2em', display: 'none', padding: '0.9em 1.1em', boxSizing: 'border-box', pointerEvents: 'auto' }, this.root)
    this.statusBox = el('div', { position: 'absolute', display: 'none', flexDirection: 'column', gap: '0.3em', alignItems: 'flex-end' }, this.root)
    for (const box of [this.hudBox, this.statusBox]) box.style.transition = 'opacity 0.25s ease-out'
    // How to play (the goal and the controls) at the start, low in the middle; it fades out.
    this.helpBox = el('div', { position: 'absolute', left: '50%', bottom: '6%', transform: 'translateX(-50%)', display: 'none', flexDirection: 'column', alignItems: 'center', gap: '0.45em', padding: '0.6em 1.1em', width: 'max-content', maxWidth: '92%', boxSizing: 'border-box', textAlign: 'center', opacity: '0', transition: 'opacity 0.6s ease-out' }, this.root)
    this.bannerBox = el('div', { position: 'absolute', left: '50%', top: '36%', transform: 'translate(-50%, -50%)', display: 'none', alignItems: 'center', gap: '0.5em', padding: '0.45em 1em', whiteSpace: 'nowrap', transition: 'opacity 0.3s', zIndex: '2' }, this.root)
    // The dim over everything when a life is lost; the banner (lives left) and the screens show above it.
    this.fadeBox = el('div', { position: 'absolute', inset: '0', background: '#0b0814', opacity: '0', pointerEvents: 'none', zIndex: '1' }, this.root)
    this.screenBox = el('div', { position: 'absolute', inset: '0', display: 'none', alignItems: 'center', justifyContent: 'center', pointerEvents: 'auto', opacity: '0', transition: 'opacity 0.35s ease-out', zIndex: '3' }, this.root)
    // What each part is, for clicking it in the paused game (the card is tagged as it is drawn).
    for (const [part, box] of [['hud', this.hudBox], ['status', this.statusBox], ['prompt', this.promptBox], ['message', this.messageBox], ['dialog', this.dialogBox], ['boss', this.bossBox], ['help', this.helpBox]] as const) box.dataset.uiPart = part
    const resize = () => this.measure()
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(ui)
    resize()
    this.applyLook()
    const tick = () => {
      this.raf = requestAnimationFrame(tick)
      this.frame()
    }
    this.raf = requestAnimationFrame(tick)
  }

  get look(): HudLook {
    return this.settings.look
  }

  /** The look with the style set by hand over it. */
  private th(): Theme {
    const c = this.themeCache
    if (c && c.look === this.settings.look && c.style === this.style) return c.theme
    const theme = styledTheme(this.settings.look, this.style)
    this.themeCache = { look: this.settings.look, style: this.style, theme }
    return theme
  }

  /** A part's place and size (as the engine has it when nothing was set). */
  private placeOf(part: UiPart): PartPlace {
    return this.style.places[part]
  }

  /** The pixel unit for a part: the view's, times the part's size, in whole pixels (the pixel look). */
  private uOf(part: UiPart): number {
    const size = this.placeOf(part).size
    return size === 1 ? this.unit : Math.max(1, Math.round(this.unit * size))
  }

  /** A part's font size for its size (empty: as the look has it). */
  private partFont(part: UiPart, panel: boolean): string {
    const size = this.placeOf(part).size
    if (size === 1) return ''
    const t = this.th()
    if (t.pixel) return `${Math.max(4, Math.round(this.uOf(part) * 5 * this.style.textSize))}px`
    return `${+((panel ? fontEmOf(t.font) : 1) * size).toFixed(3)}em`
  }

  /** A length in % of the view's height or width: in a game the page is the view; the editor's preview draws in a part of its page. */
  private viewLength(percent: number, axis: 'w' | 'h'): string {
    if (!this.preview) return `${percent}${axis === 'w' ? 'vw' : 'vh'}`
    return `${Math.round(((axis === 'w' ? this.view.width : this.view.height) * percent) / 100)}px`
  }

  /** Measures the game view: text and pixel sizes follow it (whole pixels for the pixel look). */
  private measure(): void {
    const r = this.game.ui.getBoundingClientRect()
    const short = Math.max(1, Math.min(r.width || 960, r.height || 540))
    this.unit = Math.max(2, Math.round(short / 180))
    const scale = this.style.textSize
    const size = this.settings.look === 'pixel' ? Math.round(this.unit * 5 * scale) : Math.round(Math.max(13, Math.min(30, short * 0.032)) * scale)
    this.root.style.fontSize = `${size}px`
    const pad = this.settings.look === 'pixel' ? `${this.unit * 4}px` : '2.5%'
    this.view = { width: r.width || 960, height: r.height || 540, pad }
    const ctx = { width: this.view.width, height: this.view.height, pad, snap: this.settings.look === 'pixel' ? this.unit : 1 }
    // The HUD in its corner (or where ScreenStyle put it); the game rules' readout (lives, time) in the top corner across from it.
    const hudHomeAt = hudHome(this.settings.corner)
    const hudAt = anchorOf(hudHomeAt, this.placeOf('hud'))
    Object.assign(this.hudBox.style, { ...placeBox(hudHomeAt, this.placeOf('hud'), ctx), alignItems: hudAt.endsWith('right') ? 'flex-end' : hudAt.endsWith('left') ? 'flex-start' : 'center' })
    const statusHomeAt = statusHome(hudAt)
    const statusAt = anchorOf(statusHomeAt, this.placeOf('status'))
    Object.assign(this.statusBox.style, { ...placeBox(statusHomeAt, this.placeOf('status'), ctx), alignItems: statusAt.endsWith('left') ? 'flex-start' : statusAt.endsWith('right') ? 'flex-end' : 'center' })
    for (const [part, box] of [['message', this.messageBox], ['dialog', this.dialogBox], ['boss', this.bossBox], ['help', this.helpBox]] as const) Object.assign(box.style, placeBox(PART_HOMES[part], this.placeOf(part), ctx))
    this.promptPlaced = ''
    // Sizes: a part's text (and, in the pixel look, its pixel unit) grows with it.
    for (const [part, box, panel] of [['hud', this.hudBox, false], ['status', this.statusBox, false], ['boss', this.bossBox, false], ['prompt', this.promptBox, true], ['message', this.messageBox, true], ['dialog', this.dialogBox, true], ['help', this.helpBox, true]] as const) {
      const font = this.partFont(part, panel)
      if (font || box.style.fontSize) box.style.fontSize = font || (panel ? fontEmOf(this.th().font) + 'em' : '')
    }
    // The title and menu cards: where the screen puts them.
    const card = placeCard(this.placeOf('card'), ctx)
    Object.assign(this.screenBox.style, { justifyContent: card.justifyContent, alignItems: card.alignItems, padding: card.padding, boxSizing: card.padding ? 'border-box' : '' })
    this.lastStatus = ''
    this.screenKey = ''
    if (this.screen) this.renderScreen()
    this.helpKey = ''
    if (this.help) this.renderHelp()
    this.lastHealth = ''
    this.lastCounters = ''
  }

  private panelStyle(box: HTMLElement, part: UiPart | null): void {
    const t = this.th()
    const u = part ? this.uOf(part) : this.unit
    Object.assign(box.style, {
      background: t.panel,
      color: t.text,
      font: t.font,
      borderRadius: t.radius,
      boxShadow: t.pixel ? (t.set.border || t.set.shadow ? pixelFrame(t, u, 2) : `0 0 0 ${u}px ${t.border}, 0 0 0 ${u * 2}px #0b0814, 0 ${u * 2}px 0 ${u * 2}px #0b0814`) : t.shadow,
      border: t.pixel ? 'none' : t.line === '0' ? 'none' : `${t.line} solid ${t.border}`,
      backdropFilter: this.settings.look === 'clean' ? 'blur(8px)' : '',
      textShadow: t.pixel ? `${u * 0.5}px ${u * 0.5}px 0 #0b0814` : this.settings.look === 'clean' ? '0 1px 2px rgba(0,0,0,0.4)' : 'none',
    })
  }

  private applyLook(): void {
    for (const [box, part] of [[this.promptBox, 'prompt'], [this.messageBox, 'message'], [this.dialogBox, 'dialog'], [this.bannerBox, null], [this.helpBox, 'help']] as const) this.panelStyle(box, part)
    this.helpKey = ''
    const t = this.th()
    Object.assign(this.root.style, { font: t.font, color: t.text, imageRendering: t.pixel ? 'pixelated' : 'auto' })
    this.measure()
    if (this.dialog) this.renderDialog()
  }

  /**
   * The style set by hand (the ScreenStyle behavior): fonts, colors, rounding, the panels, and
   * each part's place and size; null: as the look has it. Everything shown redraws in it.
   */
  setStyle(style: UiStyle | null): void {
    const next = style ?? (DEFAULT_UI_STYLE as UiStyle)
    if (JSON.stringify(next) === JSON.stringify(this.style)) return
    this.style = next
    this.loadFont(next.fontFile)
    this.applyLook()
  }

  /** The style shown now. */
  get styleShown(): UiStyle {
    return this.style
  }

  /** Loads the project's font file once (the text shows in the look's font until it is in). */
  private loadFont(file: string): void {
    if (!file || file === this.fontLoaded || typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return
    this.fontLoaded = file
    const face = new FontFace(UI_FONT_FACE, `url("${this.game.url(file)}")`)
    face
      .load()
      .then((loaded) => {
        document.fonts.add(loaded)
        if (this.fontLoaded === file) this.applyLook()
      })
      .catch(() => console.warn(`ScreenStyle: the font file "${file}" could not be loaded (a .ttf, .otf, .woff or .woff2 in the project).`))
  }

  /** The editor's preview: made-up values for the HUD instead of the game's (null: the game's). */
  setSample(sample: UiSample | null): void {
    this.sample = sample
    this.lastHealth = ''
    this.lastCounters = ''
    if (this.hudOn) {
      this.drawHealth()
      this.drawCounters()
    }
  }

  /** The element each part is drawn in (the editor's preview finds and outlines them); null while it is not shown. */
  partElement(part: UiPart): HTMLElement | null {
    const box: Record<UiPart, HTMLElement | null> = {
      hud: this.hudOn ? this.hudBox : null,
      status: this.statusBox,
      prompt: this.promptBox,
      message: this.messageBox,
      dialog: this.dialogBox,
      boss: this.bossBox,
      help: this.helpBox,
      card: this.screen ? (this.screenBox.firstElementChild as HTMLElement | null) : null,
    }
    const el = box[part]
    return el && el.style.display !== 'none' ? el : null
  }

  /** The HUD: what it shows, where, in which look. Called by the Hud behavior. */
  configure(settings: Partial<HudSettings>): void {
    const lookChanged = settings.look !== undefined && settings.look !== this.settings.look
    const cornerChanged = settings.corner !== undefined && settings.corner !== this.settings.corner
    Object.assign(this.settings, settings)
    this.hudOn = true
    this.hudBox.style.display = 'flex'
    if (lookChanged) this.applyLook()
    else if (cornerChanged) this.measure()
    this.lastHealth = ''
    this.lastCounters = ''
  }

  /** Hides the HUD (the Hud behavior was removed). Prompts and dialogs still work. */
  hideHud(): void {
    this.hudOn = false
    this.hudBox.style.display = 'none'
    this.hudBox.style.opacity = '1'
    this.underHud.hud = false
    this.bossBox.style.display = 'none'
  }

  /** Sets the look without a HUD (dialogs and prompts follow it). */
  setLook(look: HudLook): void {
    if (look === this.settings.look) return
    this.settings.look = look
    this.applyLook()
  }

  /**
   * Shows a prompt for this frame and a little after ("E  Open"); call it every frame while it applies.
   * `at`: the thing it is about, drawn above it (default: what the player's "interact" found this frame;
   * null: the bottom of the screen).
   */
  prompt(text: string, action = 'interact', at?: Entity | null): void {
    this.promptFor = at === undefined ? lastUsable(this.game) : at
    const hint = this.game.input.hint(action) || action
    const html = `${this.keyCap(hint, this.uOf('prompt'))}<span>${escapeHtml(text)}</span>`
    if (html !== this.promptText) {
      this.promptText = html
      this.promptBox.innerHTML = html
    }
    this.promptUntil = performance.now() + 120
  }

  private keyCap(label: string, u = this.unit): string {
    const t = this.th()
    const style = t.pixel
      ? `display:inline-block;min-width:1em;padding:0 0.3em;background:${t.text};color:${t.ink || t.panel};text-shadow:none;box-shadow:0 ${u}px 0 ${t.sub}`
      : `display:inline-block;min-width:1em;padding:0.05em 0.45em;border-radius:${t.set.radius ? t.radius : '0.35em'};background:${t.text};color:${t.ink || (this.settings.look === 'clean' ? '#151821' : '#f7ecd2')};text-shadow:none;font-size:0.85em;text-align:center`
    return `<span style="${style}">${escapeHtml(label)}</span>`
  }

  /** Shows a message for a few seconds (`seconds`, default by length). */
  message(text: string, seconds?: number): void {
    this.messageBox.textContent = text
    this.messageBox.style.display = 'block'
    this.messageBox.style.opacity = '1'
    this.messageUntil = performance.now() + (seconds ?? Math.min(6, 1.6 + text.length * 0.05)) * 1000
  }

  /** Shows the boss bar (call it while the fight lasts; it hides a moment after the last call). */
  bossBar(name: string, fraction: number): void {
    this.boss = { name, fraction: Math.max(0, Math.min(1, fraction)), until: performance.now() + 600 }
  }

  get dialogOpen(): boolean {
    return !!this.dialog
  }

  /**
   * Opens the dialog box with pages; resolves with the index of the choice
   * picked on the last page that has choices (-1 without). Drive it with
   * `dialogInput` from a behavior's update.
   */
  openDialog(pages: DialogPage[], source?: string): Promise<number> {
    this.dialog?.resolve(-1)
    // Who speaks (Talk, Sign): the paused game's editor offers that object's card.
    if (source) this.dialogBox.dataset.uiSource = source
    else delete this.dialogBox.dataset.uiSource
    return new Promise((resolve) => {
      this.dialog = { pages: pages.length ? pages : [{ text: '' }], page: 0, shown: 0, choice: 0, resolve, done: false }
      this.dialogBox.style.display = 'block'
      this.renderDialog()
    })
  }

  closeDialog(): void {
    if (!this.dialog) return
    const d = this.dialog
    this.dialog = null
    this.dialogBox.style.display = 'none'
    d.resolve(-1)
  }

  /** The player's buttons for the open dialog: next or skip the typing, and up/down for choices. */
  dialogInput(next: boolean, up: boolean, down: boolean): void {
    const d = this.dialog
    if (!d) return
    const page = d.pages[d.page]!
    const choices = page.choices ?? []
    if ((up || down) && choices.length) {
      d.choice = (d.choice + (down ? 1 : -1) + choices.length) % choices.length
      this.renderDialog()
    }
    if (!next) return
    if (d.shown < page.text.length) {
      d.shown = page.text.length
      this.renderDialog()
      return
    }
    this.advance(choices.length ? d.choice : -1)
  }

  private advance(choice: number): void {
    const d = this.dialog
    if (!d) return
    if (d.page + 1 < d.pages.length && choice < 0) {
      d.page++
      d.shown = 0
      d.choice = 0
      this.renderDialog()
      return
    }
    this.dialog = null
    this.dialogBox.style.display = 'none'
    d.resolve(choice)
  }

  private renderDialog(): void {
    const d = this.dialog
    if (!d) return
    const t = this.th()
    const page = d.pages[d.page]!
    const typed = escapeHtml(page.text.slice(0, Math.floor(d.shown))).replace(/\n/g, '<br>')
    const doneTyping = d.shown >= page.text.length
    const portrait = page.portrait
      ? `<div style="flex:none;width:4.2em;height:4.2em;background:url('${this.game.url(page.portrait)}') center/contain no-repeat;image-rendering:${t.pixel ? 'pixelated' : 'auto'}"></div>`
      : ''
    // The speaker's name sits on the box's top edge; with the box at the top of the view (ScreenStyle), inside it.
    const atTop = this.placeOf('dialog').at.startsWith('top')
    const name = page.name ? `<div style="${atTop ? 'display:inline-block;margin-bottom:0.45em' : 'position:absolute;top:-1.15em;left:0.8em'};padding:0.05em 0.6em;background:${t.pixel ? t.accent : t.accent};color:${inkOn(t, t.accent) || (t.pixel ? t.panel : this.settings.look === 'clean' ? '#0d1220' : '#fff6e6')};border-radius:${t.radius};text-shadow:none;font-size:0.9em">${escapeHtml(page.name)}</div>` : ''
    const choices = doneTyping && page.choices?.length
      ? `<div style="margin-top:0.5em;display:flex;flex-direction:column;gap:0.15em">${page.choices
          .map((c, i) => `<div data-choice="${i}" style="cursor:pointer;padding:0.05em 0.4em;color:${i === d.choice ? t.accent : t.text}">${i === d.choice ? '▶ ' : '&nbsp;&nbsp;'}${escapeHtml(c)}</div>`)
          .join('')}</div>`
      : ''
    const more = doneTyping && !page.choices?.length ? `<div style="position:absolute;right:0.8em;bottom:0.35em;color:${t.accent};font-size:0.8em">▼</div>` : ''
    this.dialogBox.innerHTML = `${name}<div style="display:flex;gap:0.8em;align-items:flex-start">${portrait}<div style="flex:1;min-width:0">${typed}${choices}</div></div>${more}`
    for (const node of this.dialogBox.querySelectorAll<HTMLElement>('[data-choice]')) {
      node.onclick = () => {
        d.choice = Number(node.dataset.choice)
        this.advance(d.choice)
      }
    }
    this.dialogBox.onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-choice]')) return
      this.dialogInput(true, false, false)
    }
  }

  // --- the game loop's parts (GameRules) -----------------------------------------------

  /** A full-screen card (title, win, game over); `showScreen` again with another `selected` moves the pick. */
  showScreen(spec: ScreenSpec): void {
    const shown = !!this.screen
    this.screen = spec
    this.renderScreen()
    if (shown) return
    this.screenBox.style.display = 'flex'
    this.screenBox.style.opacity = '0'
    // Fades in, and the card rises into place, from the next frame.
    void this.screenBox.offsetWidth
    this.screenBox.style.opacity = '1'
    const card = this.screenBox.firstElementChild as HTMLElement | null
    if (card) card.style.transform = 'translateY(0) scale(1)'
  }

  hideScreen(): void {
    this.screen = null
    this.screenKey = ''
    this.screenBox.style.display = 'none'
    this.screenBox.innerHTML = ''
  }

  get screenShown(): boolean {
    return !!this.screen
  }

  /** The card shown now, as it was asked for (null: none). */
  get screenSpec(): ScreenSpec | null {
    return this.screen
  }

  /** Called with the index of a choice the player clicks (and, with `hover`, one the mouse moves onto). */
  onScreenChoice(fn: ((choice: number) => void) | null, hover: ((choice: number) => void) | null = null, adjust: ((choice: number, by: number, to?: number) => void) | null = null): void {
    this.screenPick = fn
    this.screenHover = fn ? hover : null
    // A settings row's ◀ ▶ (by -1 / +1) or a click on its bar (`to`: where, 0..1).
    this.screenAdjust = fn ? adjust : null
  }

  /** Dims the whole view to `amount` (0 clear .. 1 solid) over `seconds`, in `color` (default near black). */
  fade(amount: number, seconds = 0.3, color = '#0b0814'): void {
    const box = this.fadeBox.style
    box.background = color
    box.transition = seconds > 0 ? `opacity ${seconds}s ease-in-out` : 'none'
    box.opacity = String(Math.max(0, Math.min(1, amount)))
    if (seconds <= 0) void this.fadeBox.offsetWidth
  }

  /** A short card in the middle of the view (lives left after a fall): an icon (built-in) and text, for `seconds`. */
  banner(text: string, icon = '', seconds = 1.6): void {
    const t = this.th()
    const size = t.pixel ? `${this.unit * 11}px` : '1.9em'
    const art = icon ? `<div style="width:${size};height:${size};flex:none">${iconSvg(icon, { smooth: !t.pixel })}</div>` : ''
    this.bannerBox.innerHTML = `${art}<span style="font-size:1.6em">${escapeHtml(text)}</span>`
    this.bannerBox.style.display = 'flex'
    this.bannerBox.style.opacity = '1'
    this.bannerUntil = performance.now() + seconds * 1000
  }

  /** The HUD shows this counter ("coins"). */
  hudShows(name: string): boolean {
    const n = name.trim().toLowerCase()
    return this.hudOn && (this.settings.counters.includes('*') || this.settings.counters.some((c) => c.trim().toLowerCase() === n))
  }

  /** The game rules' readout (lives, time, goal), or null to hide it. */
  setStatus(status: LoopStatus | null): void {
    this.status = status
  }

  /** The readout set last (null: none). */
  get statusShown(): LoopStatus | null {
    return this.status
  }

  /**
   * How to play: the goal and the controls in a panel low in the middle of the view (GameRules shows
   * it as play starts). Calling it again with other text redraws it; null fades it out.
   */
  showHelp(spec: HelpSpec | null): void {
    if (!spec || (!spec.goal && !spec.text && !spec.controls.length)) {
      if (!this.help) return
      this.help = null
      this.helpBox.style.opacity = '0'
      const box = this.helpBox
      setTimeout(() => {
        if (!this.help) box.style.display = 'none'
      }, 650)
      return
    }
    const first = !this.help
    this.help = spec
    this.renderHelp()
    if (!first) return
    this.helpBox.style.display = 'flex'
    void this.helpBox.offsetWidth
    this.helpBox.style.opacity = '1'
  }

  /** The help shown now (null: none). */
  get helpShown(): HelpSpec | null {
    return this.help
  }

  /** The controls as key caps with what they do ("[Space] Jump"), wrapping as one row. */
  private controlsRow(controls: readonly HelpControl[], text?: string, u = this.unit): string {
    if (text) return `<div style="max-width:40em">${escapeHtml(text)}</div>`
    const gap = this.th().pixel ? `${u * 2}px ${u * 5}px` : '0.35em 1.1em'
    const items = controls.map((c) => `<span style="display:inline-flex;align-items:center;gap:0.4em;white-space:nowrap">${this.keyCap(c.keys, u)}<span>${escapeHtml(c.label)}</span></span>`).join('')
    return `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:${gap}">${items}</div>`
  }

  private renderHelp(): void {
    const h = this.help
    if (!h) return
    const key = JSON.stringify(h) + this.settings.look + this.uOf('help')
    if (key === this.helpKey) return
    this.helpKey = key
    const t = this.th()
    const goal = h.goal ? `<div style="color:${t.accent};font-size:1.05em">${escapeHtml(h.goal)}</div>` : ''
    const controls = h.text || h.controls.length ? `<div style="font-size:0.85em;color:${t.text}">${this.controlsRow(h.controls, h.text, this.uOf('help'))}</div>` : ''
    this.helpBox.innerHTML = goal + controls
  }

  /** A new try of the level (a restart): forgets the totals the HUD remembered; clears the loop's card, fade, banner and readout. */
  newTry(): void {
    this.totalsKnown.clear()
    this.lastCounters = ''
    this.hideScreen()
    this.fade(0, 0)
    this.status = null
    this.bannerBox.style.display = 'none'
    this.help = null
    this.helpBox.style.display = 'none'
    this.helpBox.style.opacity = '0'
  }

  private drawStatus(): void {
    const st = this.status
    const s = this.settings
    const key = st ? `${st.lives}|${st.time}|${st.timeLabel}|${st.hurry}|${st.goal?.icon}|${st.goal?.label}|${st.goal?.text}|${s.look}|${this.uOf('status')}` : 'none'
    if (key === this.lastStatus) return
    this.lastStatus = key
    if (!st || (st.lives === null && st.time === null && !st.goal)) {
      this.statusBox.style.display = 'none'
      return
    }
    const t = this.th()
    const u = this.uOf('status')
    const size = t.pixel ? `${u * 9}px` : '1.35em'
    const pad = t.pixel ? `${u}px ${u * 3}px ${u}px ${u * 2}px` : '0.15em 0.65em 0.15em 0.4em'
    const panel = this.pillPanel()
    const shadow = t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814` : ''
    // A pill: its icon, what it counts in a quieter color ("Defeated"), and the value.
    const pill = (icon: string, text: string, color = '', label = '') =>
      `<div style="display:flex;align-items:center;gap:0.4em;padding:${pad};${panel};${shadow}"><div style="width:${size};height:${size}">${iconSvg(icon, { smooth: !t.pixel })}</div>${label ? `<span style="${t.pixel ? `color:${t.text}` : `color:${t.sub};font-size:0.8em`}">${escapeHtml(label)}</span>` : ''}<span${color ? ` style="color:${color}"` : ''}>${escapeHtml(text)}</span></div>`
    let html = ''
    if (st.lives !== null) html += pill('life', `× ${st.lives}`)
    if (st.time !== null) html += pill('clock', st.time, st.hurry ? '#ff7a7a' : '', st.timeLabel ?? '')
    if (st.goal) html += pill(st.goal.icon, st.goal.text, '', st.goal.label ?? '')
    this.statusBox.innerHTML = html
    this.statusBox.style.display = 'flex'
  }

  /** The panel behind the HUD's pills (counters, lives, time): none in the pixel look. */
  private pillPanel(): string {
    const t = this.th()
    const look = this.settings.look
    if (look === 'pixel') return ''
    const border = t.set.border ? (t.line === '0' ? 'none' : `${t.line} solid ${t.border}`) : `0.08em solid ${t.border}`
    const shadow = t.set.shadow && t.shadow !== 'none' ? `;box-shadow:${t.shadow}` : ''
    return `background:${t.panel};border-radius:${look === 'clean' && !t.set.radius ? '99px' : t.radius};border:${border}${shadow}`
  }

  /** The title and menu cards' frame in this look, with what was set by hand over it. */
  private cardFrame(u: number): string {
    const t = this.th()
    const look = this.settings.look
    const set = t.set
    if (t.pixel) {
      const frame = set.border || set.shadow ? pixelFrame(t, u, 3, ',') : `0 0 0 ${u}px ${t.border},0 0 0 ${u * 2}px #0b0814,0 ${u * 3}px 0 ${u * 2}px #0b0814`
      return `background:${t.panel};color:${t.text};box-shadow:${frame};padding:${u * 7}px ${u * 11}px ${u * 6}px;text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814${set.radius ? `;border-radius:${t.radius}` : ''}`
    }
    const line = (width: string, color: string) => (set.border ? (t.line === '0' ? 'none' : `${t.line} solid ${t.border}`) : `${width} solid ${color}`)
    if (look === 'clean') {
      if (!set.colors && !set.radius && !set.border && !set.shadow && set.opacity === 1)
        return `background:rgba(16,18,26,0.8);color:${t.text};border:0.08em solid rgba(255,255,255,0.16);border-radius:1.1em;box-shadow:0 1.2em 3em rgba(0,0,0,0.45);backdrop-filter:blur(10px);padding:1.5em 2.8em 1.3em;text-shadow:0 1px 2px rgba(0,0,0,0.4)`
      const panel = set.colors ? t.panel : fadeColor('rgba(16, 18, 26, 0.8)', set.opacity)
      return `background:${panel};color:${t.text};border:${line('0.08em', set.colors ? t.border : 'rgba(255,255,255,0.16)')};border-radius:${set.radius ? t.radius : '1.1em'};box-shadow:${set.shadow ? t.shadow : '0 1.2em 3em rgba(0,0,0,0.45)'};backdrop-filter:blur(10px);padding:1.5em 2.8em 1.3em;text-shadow:0 1px 2px rgba(0,0,0,0.4)`
    }
    return `background:${t.panel};color:${t.text};border:${line('0.12em', t.border)};border-radius:${t.radius};box-shadow:${t.shadow};padding:1.4em 2.6em 1.2em`
  }

  private renderScreen(): void {
    const sc = this.screen
    if (!sc) return
    const look = this.settings.look
    const t = this.th()
    const u = this.uOf('card')
    const key = JSON.stringify(sc) + look + u
    if (key === this.screenKey) return
    const first = !this.screenKey
    this.screenKey = key
    this.screenBox.style.background = `radial-gradient(ellipse at center, ${rgba(sc.backdrop, 0.4)} 0%, ${rgba(sc.backdrop, 0.88)} 80%)`
    const pixel = t.pixel
    // The card: the HUD's panel in this look, bigger.
    const cardStyle = this.cardFrame(u)
    // Its size, width and shift when set by hand (ScreenStyle).
    const font = this.partFont('card', true)
    const shift = placeCard(this.placeOf('card'), { width: this.view.width, height: this.view.height, pad: this.view.pad, snap: pixel ? this.unit : 1 })
    const width = this.style.cardWidth
    const extra = `${font ? `;font-size:${font}` : ''}${width ? `;width:${width}%` : ''}${shift.left || shift.top ? `;position:relative;left:${shift.left}px;top:${shift.top}px` : ''}`
    const titleStyle = pixel
      ? `font-size:2.6em;line-height:1.15;white-space:nowrap;color:${sc.accent};letter-spacing:0.04em;text-shadow:${u}px ${u}px 0 #0b0814`
      : look === 'clean'
        ? `font-size:2.4em;line-height:1.1;white-space:nowrap;font-weight:800;letter-spacing:-0.01em;color:${sc.accent};text-shadow:0 0.06em 0.5em ${rgba(sc.accent, 0.35)}`
        : `font-size:2.3em;line-height:1.1;white-space:nowrap;color:${sc.accent}`
    const choices = sc.choices
      .map((c, i) => {
        const on = i === sc.selected
        const pill = t.set.radius ? t.radius : '99px'
        const style = pixel
          ? on
            ? `background:${sc.accent};color:${inkOn(t, sc.accent) || t.panel};text-shadow:none;box-shadow:0 ${u}px 0 #0b0814${t.set.radius ? `;border-radius:${t.radius}` : ''}`
            : `color:${t.text};box-shadow:inset 0 0 0 ${Math.max(1, Math.round(u * 0.5))}px ${t.sub}${t.set.radius ? `;border-radius:${t.radius}` : ''}`
          : look === 'clean'
            ? on
              ? `background:${sc.accent};color:${inkOn(t, sc.accent) || '#10131c'};text-shadow:none;border-radius:${pill};box-shadow:0 0.3em 1em ${rgba(sc.accent, 0.35)}`
              : `color:${t.text};border-radius:${pill};box-shadow:inset 0 0 0 0.08em ${t.set.colors ? rgba(t.text, 0.3) : 'rgba(255,255,255,0.25)'}`
            : on
              ? `background:${sc.accent};color:${inkOn(t, sc.accent) || '#fff6e6'};border-radius:${t.radius}`
              : `color:${t.text};border-radius:${t.radius};box-shadow:inset 0 0 0 0.08em ${t.border}`
        const pad = pixel ? `${u * 1.5}px ${u * 6}px` : '0.45em 1.6em'
        const row = sc.rows?.[i]
        const param = sc.choiceParams?.[i] ? ` data-ui-param="${escapeHtml(sc.choiceParams[i]!)}"` : ''
        if (row) return `<div data-screen-choice="${i}"${param} style="cursor:pointer;padding:${pixel ? `${u * 1.5}px ${u * 4}px` : '0.4em 1.1em'};width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:1.2em;text-align:left;${style}"><span style="white-space:nowrap">${escapeHtml(c)}</span>${this.rowSide(row, i)}</div>`
        return `<div data-screen-choice="${i}"${param} style="cursor:pointer;padding:${pad};min-width:9em;text-align:center;${style}">${escapeHtml(c)}</div>`
      })
      .join('')
    const keys = (sc.keys ?? []).map((k) => this.keyCap(k, u)).join('<span style="opacity:0.7">or</span>')
    const back = sc.back ? `<span style="margin-left:0.6em">${this.keyCap(sc.back.key, u)}</span><span>${escapeHtml(sc.back.label)}</span>` : ''
    const hint = keys ? `<div style="margin-top:1.1em;font-size:0.75em;color:${t.sub};display:flex;align-items:center;justify-content:center;gap:0.45em;flex-wrap:wrap">${keys}${sc.choices.length > 1 ? '<span>· arrows choose</span>' : ''}${back}</div>` : ''
    const tag = (param: string | undefined) => (param ? ` data-ui-param="${escapeHtml(param)}"` : '')
    const sub = sc.text ? `<div${tag(sc.textParams?.text)} style="margin-top:0.6em;color:${t.sub}">${escapeHtml(sc.text)}</div>` : ''
    // The title card's own parts: a picture (a logo) over the title and a subtitle under it.
    const image = sc.image
      ? `<img src="${escapeHtml(sc.image)}" alt="" draggable="false" style="display:block;margin:0 auto${sc.title ? ' 0.5em' : ''};max-width:100%;max-height:${Math.round((this.view.height * Math.max(5, Math.min(80, sc.imageHeight ?? 28))) / 100)}px;object-fit:contain;image-rendering:${pixel ? 'pixelated' : 'auto'}">`
      : ''
    const subtitle = sc.subtitle ? `<div${tag(sc.textParams?.subtitle)} style="margin-top:0.35em;font-size:1.15em;color:${t.sub}">${escapeHtml(sc.subtitle)}</div>` : ''
    const title = sc.title ? `<div${tag(sc.textParams?.title)} style="${width ? titleStyle.replace('white-space:nowrap', 'white-space:normal') : titleStyle}">${escapeHtml(sc.title)}</div>` : ''
    // How to play, on the title card: the controls under the goal.
    const how = sc.controlsText || sc.controls?.length ? `<div style="margin-top:0.9em;font-size:0.78em;color:${t.text}">${this.controlsRow(sc.controls ?? [], sc.controlsText, u)}</div>` : ''
    // Settings rows: a list that scrolls when long, key columns' headings over it, and a note under it.
    const rows = !!sc.rows?.some((r) => r)
    const heads = rows && sc.columns?.length ? `<div style="display:flex;justify-content:flex-end;gap:0.6em;padding:0 ${pixel ? `${u * 4}px` : '1.1em'};font-size:0.7em;color:${t.sub}">${sc.columns.map((c) => `<span style="width:${KEY_COLUMN};text-align:center">${escapeHtml(c)}</span>`).join('')}</div>` : ''
    const listStyle = rows ? `min-width:min(24em, ${this.viewLength(80, 'w')});max-height:${this.viewLength(56, 'h')};overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:${t.sub} transparent;padding:${pixel ? `${u * 2}px` : '0.2em'};align-items:stretch` : 'align-items:center'
    const note = sc.note ? `<div data-screen-note style="margin-top:0.9em;font-size:0.8em;color:${t.text};max-width:30em;margin-left:auto;margin-right:auto">${escapeHtml(sc.note)}</div>` : ''
    // The look's font names are quoted: single quotes inside the style attribute.
    this.screenBox.innerHTML = `<div data-ui-part="card" data-ui-screen="${escapeHtml(sc.kind)}" style="${cardStyle};font:${t.font.replace(/"/g, "'")}${extra};text-align:center;max-width:94%;max-height:96%;box-sizing:border-box;transform:${first ? 'translateY(0.8em) scale(0.96)' : 'translateY(0) scale(1)'};transition:transform 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.2)">${image}${title}${subtitle}${sub}${how}<div style="margin-top:1.2em">${heads}<div data-screen-list style="display:flex;flex-direction:column;${listStyle};gap:${pixel ? `${u * 2.5}px` : '0.55em'}">${choices}</div></div>${note}${hint}</div>`
    for (const node of this.screenBox.querySelectorAll<HTMLElement>('[data-screen-choice]')) {
      node.onclick = () => this.screenPick?.(Number(node.dataset.screenChoice))
      node.onmouseenter = () => this.screenHover?.(Number(node.dataset.screenChoice))
    }
    for (const node of this.screenBox.querySelectorAll<HTMLElement>('[data-screen-adjust]')) {
      node.onclick = (e) => {
        e.stopPropagation()
        const [i, by] = (node.dataset.screenAdjust ?? '').split(':').map(Number)
        this.screenAdjust?.(i!, by!)
      }
    }
    for (const node of this.screenBox.querySelectorAll<HTMLElement>('[data-screen-bar]')) {
      node.onclick = (e) => {
        e.stopPropagation()
        const r = node.getBoundingClientRect()
        this.screenAdjust?.(Number(node.dataset.screenBar), 0, r.width ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : undefined)
      }
    }
    // The picked row stays in view in a long list.
    if (rows) this.screenBox.querySelector<HTMLElement>(`[data-screen-choice="${sc.selected}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }

  /** A settings row's right side: its bar (◀ ▶), value or key caps. */
  private rowSide(row: ScreenRow, i: number): string {
    const parts: string[] = []
    if (row.bar !== undefined) {
      const f = Math.max(0, Math.min(1, row.bar))
      const arrow = (by: number) => `<span data-screen-adjust="${i}:${by}" style="cursor:pointer;padding:0 0.25em;opacity:0.85">${by < 0 ? '◀' : '▶'}</span>`
      parts.push(`${arrow(-1)}<span data-screen-bar="${i}" style="cursor:pointer;position:relative;display:inline-block;width:6em;height:0.55em;box-shadow:inset 0 0 0 0.09em currentColor;border-radius:${this.th().pixel ? '0' : '99px'};overflow:hidden"><span style="position:absolute;left:0;top:0;bottom:0;width:${(f * 100).toFixed(1)}%;background:currentColor"></span></span>${arrow(1)}`)
    }
    if (row.value !== undefined) parts.push(`<span style="min-width:3.2em;text-align:right">${escapeHtml(row.value)}</span>`)
    if (row.keys) parts.push(...row.keys.map((k) => `<span style="width:${KEY_COLUMN};display:inline-flex;justify-content:center;overflow:hidden;${row.waiting ? 'opacity:0.7' : ''}">${this.keyCap(k || '—', this.uOf('card'))}</span>`))
    return `<span style="display:inline-flex;align-items:center;gap:0.6em;white-space:nowrap">${parts.join('')}</span>`
  }

  // --- per frame -----------------------------------------------------------------------

  private lastFrame = 0

  /** Moves the UI on (typing, fades, the HUD): the page's frames call it, and the behaviors that use it do too, so it keeps going when the page's own frames are throttled. */
  tick(): void {
    this.frame()
  }

  private frame(): void {
    const now = performance.now()
    if (this.lastFrame && now - this.lastFrame < 4) return
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0
    this.lastFrame = now
    const prompting = now < this.promptUntil && !this.dialog
    this.promptBox.style.display = prompting ? 'flex' : 'none'
    if (prompting) this.placePrompt()
    if (this.messageBox.style.display !== 'none' && now > this.messageUntil) {
      this.messageBox.style.opacity = '0'
      if (now > this.messageUntil + 300) this.messageBox.style.display = 'none'
    }
    const d = this.dialog
    if (d) {
      const page = d.pages[d.page]!
      if (d.shown < page.text.length) {
        d.shown = Math.min(page.text.length, d.shown + dt * 48)
        this.renderDialog()
      }
    }
    if (this.bannerBox.style.display !== 'none' && now > this.bannerUntil) {
      this.bannerBox.style.opacity = '0'
      if (now > this.bannerUntil + 320) this.bannerBox.style.display = 'none'
    }
    this.drawStatus()
    if (this.help) this.helpBox.style.visibility = this.dialog || this.screen ? 'hidden' : 'visible'
    if (now - this.underHud.checked > 100 && !this.preview) {
      this.underHud.checked = now
      this.keepClear()
    }
    if (!this.hudOn) return
    this.drawHealth()
    this.drawCounters()
    this.drawBoss(now)
  }

  /**
   * The HUD and the readout fade (still readable) while the player, a pickup or an enemy is under
   * them, so nothing that matters hides behind the corner text (a coin high in a platformer level).
   */
  private keepClear(): void {
    const boxes = [
      { box: this.hudBox, on: this.hudOn, key: 'hud' as const },
      { box: this.statusBox, on: this.statusBox.style.display !== 'none', key: 'status' as const },
    ]
    if (!boxes.some((b) => b.on)) return
    const view = this.game.ui.getBoundingClientRect()
    if (!view.width || !view.height) return
    const pad = 6
    const rects = boxes.map((b) => {
      if (!b.on) return null
      const r = b.box.getBoundingClientRect()
      return r.width && r.height ? { l: r.left - view.left - pad, r: r.right - view.left + pad, t: r.top - view.top - pad, b: r.bottom - view.top + pad } : null
    })
    const things: Entity[] = []
    const player = findPlayer(this.game)
    if (player) things.push(player)
    for (const name of ['Pickup', 'Enemy']) for (const e of this.game.findByBehavior(name)) if (things.length < 80 && e.active) things.push(e)
    const camera = this.game.camera
    camera.updateMatrixWorld()
    const under = [false, false]
    for (const thing of things) {
      if (under.every((u, i) => u || !rects[i])) break
      const p = thing.getWorldPosition(_top).project(camera)
      if (p.z < -1 || p.z > 1) continue
      const x = ((p.x + 1) / 2) * view.width
      const y = ((1 - p.y) / 2) * view.height
      rects.forEach((r, i) => {
        if (r && x >= r.l && x <= r.r && y >= r.t && y <= r.b) under[i] = true
      })
    }
    boxes.forEach((b, i) => {
      if (this.underHud[b.key] === under[i]) return
      this.underHud[b.key] = under[i]!
      b.box.style.opacity = under[i] ? '0.45' : '1'
    })
  }

  /** Puts the prompt above what it is about (on screen), else at the bottom of the screen. */
  private placePrompt(): void {
    const box = this.promptBox.style
    const thing = this.settings.promptAt === 'object' && this.promptFor && !this.promptFor.destroyed ? this.promptFor : null
    let place = 'screen'
    if (thing) {
      const top = topOf(thing)
      const camera = this.game.camera
      camera.updateMatrixWorld()
      const ndc = top.project(camera)
      if (ndc.z > -1 && ndc.z < 1 && Math.abs(ndc.x) < 0.95 && ndc.y < 0.92 && ndc.y > -1) {
        const r = this.game.ui.getBoundingClientRect()
        const x = ((ndc.x + 1) / 2) * (r.width || 1)
        const y = ((1 - ndc.y) / 2) * (r.height || 1)
        place = `${Math.round(x)},${Math.round(y)}`
      }
    }
    if (place === this.promptPlaced) return
    this.promptPlaced = place
    if (place === 'screen') Object.assign(box, placeBox(PART_HOMES.prompt, this.placeOf('prompt'), { width: this.view.width, height: this.view.height, pad: this.view.pad, snap: this.th().pixel ? this.unit : 1 }))
    else {
      const [x, y] = place.split(',')
      // A little above the top of the thing, centred on it.
      Object.assign(box, { left: `${x}px`, top: `${y}px`, bottom: '', transform: 'translate(-50%, calc(-100% - 0.4em))' })
    }
  }

  private drawHealth(): void {
    const s = this.settings
    const sample = this.sample?.health
    const h = this.sample ? (sample ? { amount: sample.amount, max: sample.max, fraction: sample.max > 0 ? sample.amount / sample.max : 0 } : null) : healthOf(s.target ?? findPlayer(this.game))
    if (s.health === 'none' || !h) {
      if (this.lastHealth !== 'none') {
        this.healthBox.innerHTML = ''
        this.lastHealth = 'none'
      }
      return
    }
    const u = this.uOf('hud')
    const key = `${s.health}|${h.amount}|${h.max}|${s.look}|${u}|${s.perHeart}`
    if (key === this.lastHealth) return
    this.lastHealth = key
    const t = this.th()
    if (s.health === 'hearts') {
      const per = Math.max(0.01, s.perHeart)
      const hearts = Math.max(1, Math.ceil(h.max / per - 1e-6))
      const size = t.pixel ? `${u * 9}px` : '1.5em'
      let html = ''
      for (let i = 0; i < hearts; i++) {
        const fill = Math.max(0, Math.min(1, (h.amount - i * per) / per))
        const shadow = t.pixel ? '' : `filter:drop-shadow(0 0.08em 0.12em rgba(0,0,0,${s.look === 'clean' ? 0.45 : 0.25}))`
        html += `<div style="width:${size};height:${size};${shadow}">${iconSvg('heart', { fill: fill >= 1 ? 1 : fill <= 0 ? 0 : 0.5, smooth: !t.pixel })}</div>`
      }
      this.healthBox.innerHTML = html
      this.healthBox.style.gap = t.pixel ? `${u}px` : '0.15em'
      return
    }
    const w = t.pixel ? `${u * 60}px` : '11em'
    const hgt = t.pixel ? `${u * 5}px` : '0.75em'
    const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
    this.healthBox.innerHTML = `<div style="position:relative;width:${w};height:${hgt};background:${t.barBack};${border};overflow:hidden"><div style="position:absolute;inset:0;width:${(h.fraction * 100).toFixed(1)}%;background:${t.bar};transition:width 0.2s"></div></div>`
  }

  private drawCounters(): void {
    const s = this.settings
    const inv = inventoryOf(this.game)
    const sample = this.sample
    const names = sample ? sample.counters.map((c) => c.name) : s.counters.includes('*') ? inv.items.filter((i) => i.count > 0).map((i) => i.name) : s.counters
    const count = (n: string, i: number) => (sample ? (sample.counters[i]?.count ?? 0) : inv.count(n))
    // How many there are in all: what the player holds and what the scene still holds (null: no total).
    const total = (n: string, i: number): number | null => {
      if (!s.totals) return null
      if (sample) return sample.counters[i]?.total ?? null
      const left = stillInScene(this.game, n)
      const k = n.trim().toLowerCase()
      if (left !== null && left > 0) this.totalsKnown.add(k)
      if (left === null && !this.totalsKnown.has(k)) return null
      return inv.count(n) + (left ?? 0)
    }
    const totals = names.map(total)
    const u = this.uOf('hud')
    const key = `${names.map((n, i) => `${n}=${count(n, i)}/${totals[i]}`).join(',')}|${s.look}|${u}`
    if (key === this.lastCounters) return
    this.lastCounters = key
    const t = this.th()
    const size = t.pixel ? `${u * 9}px` : '1.35em'
    const panel = this.pillPanel()
    this.countersBox.innerHTML = names
      .map((n, i) => {
        const item = inv.items.find((i) => i.name.toLowerCase() === n.toLowerCase())
        const icon = (sample ? sample.counters[i]?.icon : item?.icon) ?? iconFor(n)
        const art = isBuiltinIcon(icon) ? iconSvg(icon, { smooth: !t.pixel }) : `<div style="width:100%;height:100%;background:url('${this.game.url(icon)}') center/contain no-repeat"></div>`
        const pad = t.pixel ? `${u}px ${u * 3}px ${u}px ${u * 2}px` : '0.15em 0.6em 0.15em 0.35em'
        const shadow = t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814` : ''
        return `<div style="display:flex;align-items:center;gap:0.4em;padding:${pad};${panel};${shadow}"><div style="width:${size};height:${size}">${art}</div><span>${count(n, i)}${totals[i] !== null ? `<span style="opacity:0.75"> / ${totals[i]}</span>` : ''}</span></div>`
      })
      .join('')
  }

  private drawBoss(now: number): void {
    const b = this.boss
    if (!b || !this.settings.boss || now > b.until) {
      this.bossBox.style.display = 'none'
      return
    }
    const t = this.th()
    const u = this.uOf('boss')
    this.bossBox.style.display = 'flex'
    const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
    const name = `<div style="${t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814;color:${t.text}` : `color:${this.settings.look === 'storybook' && !t.set.colors ? '#f7ecd2' : t.text};text-shadow:0 1px 3px rgba(0,0,0,0.6)`}">${escapeHtml(b.name)}</div>`
    this.bossBox.innerHTML = `${name}<div style="position:relative;width:100%;height:${t.pixel ? `${u * 4}px` : '0.6em'};background:${t.barBack};${border};overflow:hidden"><div style="position:absolute;inset:0;width:${(b.fraction * 100).toFixed(1)}%;background:${t.bar}"></div></div>`
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.root.remove()
  }
}

const _box = new Box3()
const _top = new Vector3()
/** The middle of the top of what is drawn for a thing (its art), else a little above where it stands. */
function topOf(entity: Entity): Vector3 {
  _box.setFromObject(entity.object3D)
  if (_box.isEmpty() || !Number.isFinite(_box.max.y)) return entity.getWorldPosition(_top).add(new Vector3(0, 1, 0))
  return _top.set((_box.min.x + _box.max.x) / 2, _box.max.y, (_box.min.z + _box.max.z) / 2)
}

/** The width of a key column on a settings row ("Keyboard", "Controller"). */
const KEY_COLUMN = '6.5em'

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
