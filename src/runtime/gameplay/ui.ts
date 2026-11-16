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
import type { Entity, Game } from '../api'
import { iconSvg, isBuiltinIcon } from './icons'
import { findPlayer, healthOf, iconFor, inventoryOf, linkUI } from './kit'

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
  private settings: HudSettings = { look: 'pixel', health: 'none', counters: [], corner: 'top-left', boss: true, target: null, perHeart: 1 }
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
    for (const box of [this.promptBox, this.messageBox, this.dialogBox]) this.panelStyle(box)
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
    this.bossBox.style.display = 'none'
  }

  /** Sets the look without a HUD (dialogs and prompts follow it). */
  setLook(look: HudLook): void {
    if (look === this.settings.look) return
    this.settings.look = look
    this.applyLook()
  }

  /** Shows a prompt for this frame and a little after ("E  Open"); call it every frame while it applies. */
  prompt(text: string, action = 'interact'): void {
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
    this.promptBox.style.display = now < this.promptUntil && !this.dialog ? 'flex' : 'none'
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
    if (!this.hudOn) return
    this.drawHealth()
    this.drawCounters()
    this.drawBoss(now)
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
    const key = `${names.map((n) => `${n}=${inv.count(n)}`).join(',')}|${s.look}|${this.unit}`
    if (key === this.lastCounters) return
    this.lastCounters = key
    const t = THEMES[s.look]
    const size = t.pixel ? `${this.unit * 9}px` : '1.35em'
    this.countersBox.innerHTML = names
      .map((n) => {
        const item = inv.items.find((i) => i.name.toLowerCase() === n.toLowerCase())
        const icon = item?.icon ?? iconFor(n)
        const art = isBuiltinIcon(icon) ? iconSvg(icon, { smooth: !t.pixel }) : `<div style="width:100%;height:100%;background:url('${this.game.url(icon)}') center/contain no-repeat"></div>`
        const pad = t.pixel ? `${this.unit}px ${this.unit * 3}px ${this.unit}px ${this.unit * 2}px` : '0.15em 0.6em 0.15em 0.35em'
        const panel = s.look === 'clean' ? `background:${t.panel};border-radius:99px;border:0.08em solid ${t.border}` : s.look === 'storybook' ? `background:${t.panel};border-radius:${t.radius};border:0.08em solid ${t.border}` : ''
        const shadow = t.pixel ? `text-shadow:${this.unit * 0.5}px ${this.unit * 0.5}px 0 #0b0814` : ''
        return `<div style="display:flex;align-items:center;gap:0.4em;padding:${pad};${panel};${shadow}"><div style="width:${size};height:${size}">${art}</div><span>${inv.count(n)}</span></div>`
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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
