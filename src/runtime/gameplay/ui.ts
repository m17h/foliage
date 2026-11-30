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
 */
import { Box3, Vector3 } from 'three'
import type { Entity, Game } from '../api'
import { iconSvg, isBuiltinIcon } from './icons'
import { findPlayer, healthOf, iconFor, inventoryOf, lastUsable, linkUI, stillInScene } from './kit'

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
  kind: 'title' | 'win' | 'lose' | 'pause' | 'help' | 'confirm'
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

interface Theme {
  font: string
  panel: string
  border: string
  radius: string
  shadow: string
  text: string
  sub: string
  accent: string
  bar: string
  barBack: string
  barBorder: string
  pixel: boolean
}

const THEMES: Record<HudLook, Theme> = {
  pixel: {
    font: '700 1em/1.35 ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace',
    panel: '#1d1730',
    border: '#f4ecd8',
    radius: '0',
    shadow: '0 0.25em 0 #0b0814',
    text: '#f4ecd8',
    sub: '#b9aee0',
    accent: '#ffd34a',
    bar: '#e8434f',
    barBack: '#3a2f52',
    barBorder: '#f4ecd8',
    pixel: true,
  },
  clean: {
    font: '600 1em/1.4 system-ui, -apple-system, "Segoe UI", sans-serif',
    panel: 'rgba(16, 18, 26, 0.72)',
    border: 'rgba(255, 255, 255, 0.14)',
    radius: '0.7em',
    shadow: '0 0.4em 1.6em rgba(0, 0, 0, 0.35)',
    text: '#f5f6fa',
    sub: '#a7adc0',
    accent: '#8fd0ff',
    bar: 'linear-gradient(90deg, #ff5b6e, #ff8a5b)',
    barBack: 'rgba(255, 255, 255, 0.12)',
    barBorder: 'rgba(255, 255, 255, 0.2)',
    pixel: false,
  },
  storybook: {
    font: '600 1.05em/1.45 Georgia, "Palatino Linotype", "Book Antiqua", serif',
    panel: 'linear-gradient(180deg, #f7ecd2, #ead8b0)',
    border: '#5a3d22',
    radius: '0.35em',
    shadow: '0 0.3em 0 rgba(60, 38, 18, 0.45), inset 0 0 0 0.15em #f9f1de',
    text: '#3b2715',
    sub: '#7a5a38',
    accent: '#a8243a',
    bar: 'linear-gradient(90deg, #b3263b, #d9483c)',
    barBack: '#d8c39a',
    barBorder: '#5a3d22',
    pixel: false,
  },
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
    prompt: none,
    message: none,
    bossBar: none,
    showScreen: none,
    hideScreen: none,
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

  constructor(private readonly game: Game) {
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

  /** Measures the game view: text and pixel sizes follow it (whole pixels for the pixel look). */
  private measure(): void {
    const r = this.game.ui.getBoundingClientRect()
    const short = Math.max(1, Math.min(r.width || 960, r.height || 540))
    this.unit = Math.max(2, Math.round(short / 180))
    const size = this.settings.look === 'pixel' ? this.unit * 5 : Math.round(Math.max(13, Math.min(30, short * 0.032)))
    this.root.style.fontSize = `${size}px`
    const pad = this.settings.look === 'pixel' ? `${this.unit * 4}px` : '2.5%'
    const c = this.settings.corner
    Object.assign(this.hudBox.style, { top: c.startsWith('top') ? pad : '', bottom: c.startsWith('bottom') ? pad : '', left: c.endsWith('left') ? pad : '', right: c.endsWith('right') ? pad : '', alignItems: c.endsWith('right') ? 'flex-end' : 'flex-start' })
    // The game rules' readout (lives, time) in the top corner across from the HUD.
    const right = c !== 'top-right'
    Object.assign(this.statusBox.style, { top: pad, left: right ? '' : pad, right: right ? pad : '', alignItems: right ? 'flex-end' : 'flex-start' })
    this.lastStatus = ''
    this.screenKey = ''
    if (this.screen) this.renderScreen()
    this.helpKey = ''
    if (this.help) this.renderHelp()
    this.lastHealth = ''
    this.lastCounters = ''
  }

  private panelStyle(box: HTMLElement): void {
    const t = THEMES[this.settings.look]
    const u = this.unit
    Object.assign(box.style, {
      background: t.panel,
      color: t.text,
      font: t.font,
      borderRadius: t.radius,
      boxShadow: t.pixel ? `0 0 0 ${u}px ${t.border}, 0 0 0 ${u * 2}px #0b0814, 0 ${u * 2}px 0 ${u * 2}px #0b0814` : t.shadow,
      border: t.pixel ? 'none' : `0.08em solid ${t.border}`,
      backdropFilter: this.settings.look === 'clean' ? 'blur(8px)' : '',
      textShadow: t.pixel ? `${u * 0.5}px ${u * 0.5}px 0 #0b0814` : this.settings.look === 'clean' ? '0 1px 2px rgba(0,0,0,0.4)' : 'none',
    })
  }

  private applyLook(): void {
    for (const box of [this.promptBox, this.messageBox, this.dialogBox, this.bannerBox, this.helpBox]) this.panelStyle(box)
    this.helpKey = ''
    const t = THEMES[this.settings.look]
    Object.assign(this.root.style, { font: t.font, color: t.text, imageRendering: t.pixel ? 'pixelated' : 'auto' })
    this.measure()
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
    const html = `${this.keyCap(hint)}<span>${escapeHtml(text)}</span>`
    if (html !== this.promptText) {
      this.promptText = html
      this.promptBox.innerHTML = html
    }
    this.promptUntil = performance.now() + 120
  }

  private keyCap(label: string): string {
    const t = THEMES[this.settings.look]
    const u = this.unit
    const style = t.pixel
      ? `display:inline-block;min-width:1em;padding:0 0.3em;background:${t.text};color:${t.panel};text-shadow:none;box-shadow:0 ${u}px 0 ${t.sub}`
      : `display:inline-block;min-width:1em;padding:0.05em 0.45em;border-radius:0.35em;background:${t.text};color:${this.settings.look === 'clean' ? '#151821' : '#f7ecd2'};text-shadow:none;font-size:0.85em;text-align:center`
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
  openDialog(pages: DialogPage[]): Promise<number> {
    this.dialog?.resolve(-1)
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
    const t = THEMES[this.settings.look]
    const page = d.pages[d.page]!
    const typed = escapeHtml(page.text.slice(0, Math.floor(d.shown))).replace(/\n/g, '<br>')
    const doneTyping = d.shown >= page.text.length
    const portrait = page.portrait
      ? `<div style="flex:none;width:4.2em;height:4.2em;background:url('${this.game.url(page.portrait)}') center/contain no-repeat;image-rendering:${t.pixel ? 'pixelated' : 'auto'}"></div>`
      : ''
    const name = page.name ? `<div style="position:absolute;top:-1.15em;left:0.8em;padding:0.05em 0.6em;background:${t.pixel ? t.accent : t.accent};color:${t.pixel ? t.panel : this.settings.look === 'clean' ? '#0d1220' : '#fff6e6'};border-radius:${t.radius};text-shadow:none;font-size:0.9em">${escapeHtml(page.name)}</div>` : ''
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

  /** Called with the index of a choice the player clicks (and, with `hover`, one the mouse moves onto). */
  onScreenChoice(fn: ((choice: number) => void) | null, hover: ((choice: number) => void) | null = null): void {
    this.screenPick = fn
    this.screenHover = fn ? hover : null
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
    const t = THEMES[this.settings.look]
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
  private controlsRow(controls: readonly HelpControl[], text?: string): string {
    if (text) return `<div style="max-width:40em">${escapeHtml(text)}</div>`
    const gap = THEMES[this.settings.look].pixel ? `${this.unit * 2}px ${this.unit * 5}px` : '0.35em 1.1em'
    const items = controls.map((c) => `<span style="display:inline-flex;align-items:center;gap:0.4em;white-space:nowrap">${this.keyCap(c.keys)}<span>${escapeHtml(c.label)}</span></span>`).join('')
    return `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:${gap}">${items}</div>`
  }

  private renderHelp(): void {
    const h = this.help
    if (!h) return
    const key = JSON.stringify(h) + this.settings.look + this.unit
    if (key === this.helpKey) return
    this.helpKey = key
    const t = THEMES[this.settings.look]
    const goal = h.goal ? `<div style="color:${t.accent};font-size:1.05em">${escapeHtml(h.goal)}</div>` : ''
    const controls = h.text || h.controls.length ? `<div style="font-size:0.85em;color:${t.text}">${this.controlsRow(h.controls, h.text)}</div>` : ''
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
    const key = st ? `${st.lives}|${st.time}|${st.timeLabel}|${st.hurry}|${st.goal?.icon}|${st.goal?.label}|${st.goal?.text}|${s.look}|${this.unit}` : 'none'
    if (key === this.lastStatus) return
    this.lastStatus = key
    if (!st || (st.lives === null && st.time === null && !st.goal)) {
      this.statusBox.style.display = 'none'
      return
    }
    const t = THEMES[s.look]
    const u = this.unit
    const size = t.pixel ? `${u * 9}px` : '1.35em'
    const pad = t.pixel ? `${u}px ${u * 3}px ${u}px ${u * 2}px` : '0.15em 0.65em 0.15em 0.4em'
    const panel = s.look === 'clean' ? `background:${t.panel};border-radius:99px;border:0.08em solid ${t.border}` : s.look === 'storybook' ? `background:${t.panel};border-radius:${t.radius};border:0.08em solid ${t.border}` : ''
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

  private renderScreen(): void {
    const sc = this.screen
    if (!sc) return
    const look = this.settings.look
    const t = THEMES[look]
    const u = this.unit
    const key = JSON.stringify(sc) + look + u
    if (key === this.screenKey) return
    const first = !this.screenKey
    this.screenKey = key
    this.screenBox.style.background = `radial-gradient(ellipse at center, ${rgba(sc.backdrop, 0.4)} 0%, ${rgba(sc.backdrop, 0.88)} 80%)`
    const pixel = t.pixel
    // The card: the HUD's panel in this look, bigger.
    const cardStyle = pixel
      ? `background:${t.panel};color:${t.text};box-shadow:0 0 0 ${u}px ${t.border},0 0 0 ${u * 2}px #0b0814,0 ${u * 3}px 0 ${u * 2}px #0b0814;padding:${u * 7}px ${u * 11}px ${u * 6}px;text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814`
      : look === 'clean'
        ? `background:rgba(16,18,26,0.8);color:${t.text};border:0.08em solid rgba(255,255,255,0.16);border-radius:1.1em;box-shadow:0 1.2em 3em rgba(0,0,0,0.45);backdrop-filter:blur(10px);padding:1.5em 2.8em 1.3em;text-shadow:0 1px 2px rgba(0,0,0,0.4)`
        : `background:${t.panel};color:${t.text};border:0.12em solid ${t.border};border-radius:${t.radius};box-shadow:${t.shadow};padding:1.4em 2.6em 1.2em`
    const titleStyle = pixel
      ? `font-size:2.6em;line-height:1.15;white-space:nowrap;color:${sc.accent};letter-spacing:0.04em;text-shadow:${u}px ${u}px 0 #0b0814`
      : look === 'clean'
        ? `font-size:2.4em;line-height:1.1;white-space:nowrap;font-weight:800;letter-spacing:-0.01em;color:${sc.accent};text-shadow:0 0.06em 0.5em ${rgba(sc.accent, 0.35)}`
        : `font-size:2.3em;line-height:1.1;white-space:nowrap;color:${sc.accent}`
    const choices = sc.choices
      .map((c, i) => {
        const on = i === sc.selected
        const style = pixel
          ? on
            ? `background:${sc.accent};color:${t.panel};text-shadow:none;box-shadow:0 ${u}px 0 #0b0814`
            : `color:${t.text};box-shadow:inset 0 0 0 ${Math.max(1, Math.round(u * 0.5))}px ${t.sub}`
          : look === 'clean'
            ? on
              ? `background:${sc.accent};color:#10131c;text-shadow:none;border-radius:99px;box-shadow:0 0.3em 1em ${rgba(sc.accent, 0.35)}`
              : `color:${t.text};border-radius:99px;box-shadow:inset 0 0 0 0.08em rgba(255,255,255,0.25)`
            : on
              ? `background:${sc.accent};color:#fff6e6;border-radius:${t.radius}`
              : `color:${t.text};border-radius:${t.radius};box-shadow:inset 0 0 0 0.08em ${t.border}`
        const pad = pixel ? `${u * 1.5}px ${u * 6}px` : '0.45em 1.6em'
        return `<div data-screen-choice="${i}" style="cursor:pointer;padding:${pad};min-width:9em;text-align:center;${style}">${escapeHtml(c)}</div>`
      })
      .join('')
    const keys = (sc.keys ?? []).map((k) => this.keyCap(k)).join('<span style="opacity:0.7">or</span>')
    const back = sc.back ? `<span style="margin-left:0.6em">${this.keyCap(sc.back.key)}</span><span>${escapeHtml(sc.back.label)}</span>` : ''
    const hint = keys ? `<div style="margin-top:1.1em;font-size:0.75em;color:${t.sub};display:flex;align-items:center;justify-content:center;gap:0.45em;flex-wrap:wrap">${keys}${sc.choices.length > 1 ? '<span>· arrows choose</span>' : ''}${back}</div>` : ''
    const sub = sc.text ? `<div style="margin-top:0.6em;color:${t.sub}">${escapeHtml(sc.text)}</div>` : ''
    // How to play, on the title card: the controls under the goal.
    const how = sc.controlsText || sc.controls?.length ? `<div style="margin-top:0.9em;font-size:0.78em;color:${t.text}">${this.controlsRow(sc.controls ?? [], sc.controlsText)}</div>` : ''
    // The look's font names are quoted: single quotes inside the style attribute.
    this.screenBox.innerHTML = `<div style="${cardStyle};font:${t.font.replace(/"/g, "'")};text-align:center;max-width:94%;box-sizing:border-box;transform:${first ? 'translateY(0.8em) scale(0.96)' : 'translateY(0) scale(1)'};transition:transform 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.2)"><div style="${titleStyle}">${escapeHtml(sc.title)}</div>${sub}${how}<div style="margin-top:1.2em;display:flex;flex-direction:column;align-items:center;gap:${pixel ? `${u * 2.5}px` : '0.55em'}">${choices}</div>${hint}</div>`
    for (const node of this.screenBox.querySelectorAll<HTMLElement>('[data-screen-choice]')) {
      node.onclick = () => this.screenPick?.(Number(node.dataset.screenChoice))
      node.onmouseenter = () => this.screenHover?.(Number(node.dataset.screenChoice))
    }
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
    if (now - this.underHud.checked > 100) {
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
    if (place === 'screen') Object.assign(box, { left: '50%', top: '', bottom: '18%', transform: 'translateX(-50%)' })
    else {
      const [x, y] = place.split(',')
      // A little above the top of the thing, centred on it.
      Object.assign(box, { left: `${x}px`, top: `${y}px`, bottom: '', transform: 'translate(-50%, calc(-100% - 0.4em))' })
    }
  }

  private drawHealth(): void {
    const s = this.settings
    const who = s.target ?? findPlayer(this.game)
    const h = healthOf(who)
    if (s.health === 'none' || !h) {
      if (this.lastHealth !== 'none') {
        this.healthBox.innerHTML = ''
        this.lastHealth = 'none'
      }
      return
    }
    const key = `${s.health}|${h.amount}|${h.max}|${s.look}|${this.unit}|${s.perHeart}`
    if (key === this.lastHealth) return
    this.lastHealth = key
    const t = THEMES[s.look]
    if (s.health === 'hearts') {
      const per = Math.max(0.01, s.perHeart)
      const hearts = Math.max(1, Math.ceil(h.max / per - 1e-6))
      const size = t.pixel ? `${this.unit * 9}px` : '1.5em'
      let html = ''
      for (let i = 0; i < hearts; i++) {
        const fill = Math.max(0, Math.min(1, (h.amount - i * per) / per))
        const shadow = t.pixel ? '' : `filter:drop-shadow(0 0.08em 0.12em rgba(0,0,0,${s.look === 'clean' ? 0.45 : 0.25}))`
        html += `<div style="width:${size};height:${size};${shadow}">${iconSvg('heart', { fill: fill >= 1 ? 1 : fill <= 0 ? 0 : 0.5, smooth: !t.pixel })}</div>`
      }
      this.healthBox.innerHTML = html
      this.healthBox.style.gap = t.pixel ? `${this.unit}px` : '0.15em'
      return
    }
    const u = this.unit
    const w = t.pixel ? `${u * 60}px` : '11em'
    const hgt = t.pixel ? `${u * 5}px` : '0.75em'
    const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
    this.healthBox.innerHTML = `<div style="position:relative;width:${w};height:${hgt};background:${t.barBack};${border};overflow:hidden"><div style="position:absolute;inset:0;width:${(h.fraction * 100).toFixed(1)}%;background:${t.bar};transition:width 0.2s"></div></div>`
  }

  private drawCounters(): void {
    const s = this.settings
    const inv = inventoryOf(this.game)
    const names = s.counters.includes('*') ? inv.items.filter((i) => i.count > 0).map((i) => i.name) : s.counters
    // How many there are in all: what the player holds and what the scene still holds (null: no total).
    const total = (n: string): number | null => {
      if (!s.totals) return null
      const left = stillInScene(this.game, n)
      const k = n.trim().toLowerCase()
      if (left !== null && left > 0) this.totalsKnown.add(k)
      if (left === null && !this.totalsKnown.has(k)) return null
      return inv.count(n) + (left ?? 0)
    }
    const totals = names.map(total)
    const key = `${names.map((n, i) => `${n}=${inv.count(n)}/${totals[i]}`).join(',')}|${s.look}|${this.unit}`
    if (key === this.lastCounters) return
    this.lastCounters = key
    const t = THEMES[s.look]
    const size = t.pixel ? `${this.unit * 9}px` : '1.35em'
    this.countersBox.innerHTML = names
      .map((n, i) => {
        const item = inv.items.find((i) => i.name.toLowerCase() === n.toLowerCase())
        const icon = item?.icon ?? iconFor(n)
        const art = isBuiltinIcon(icon) ? iconSvg(icon, { smooth: !t.pixel }) : `<div style="width:100%;height:100%;background:url('${this.game.url(icon)}') center/contain no-repeat"></div>`
        const pad = t.pixel ? `${this.unit}px ${this.unit * 3}px ${this.unit}px ${this.unit * 2}px` : '0.15em 0.6em 0.15em 0.35em'
        const panel = s.look === 'clean' ? `background:${t.panel};border-radius:99px;border:0.08em solid ${t.border}` : s.look === 'storybook' ? `background:${t.panel};border-radius:${t.radius};border:0.08em solid ${t.border}` : ''
        const shadow = t.pixel ? `text-shadow:${this.unit * 0.5}px ${this.unit * 0.5}px 0 #0b0814` : ''
        return `<div style="display:flex;align-items:center;gap:0.4em;padding:${pad};${panel};${shadow}"><div style="width:${size};height:${size}">${art}</div><span>${inv.count(n)}${totals[i] !== null ? `<span style="opacity:0.75"> / ${totals[i]}</span>` : ''}</span></div>`
      })
      .join('')
  }

  private drawBoss(now: number): void {
    const b = this.boss
    if (!b || !this.settings.boss || now > b.until) {
      this.bossBox.style.display = 'none'
      return
    }
    const t = THEMES[this.settings.look]
    const u = this.unit
    this.bossBox.style.display = 'flex'
    const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
    const name = `<div style="${t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814;color:${t.text}` : `color:${this.settings.look === 'storybook' ? '#f7ecd2' : t.text};text-shadow:0 1px 3px rgba(0,0,0,0.6)`}">${escapeHtml(b.name)}</div>`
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

/** A CSS hex color with an alpha (anything else comes back as it is). */
function rgba(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return color
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  const n = parseInt(h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
