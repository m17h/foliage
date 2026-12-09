/**
 * The Settings screen (GameRules opens it from the pause menu and the title
 * card): sound volumes, full screen where the game can switch it, how much
 * the screen shakes and flashes (full, less, off), and the
 * player's own keys and controller buttons, on two pages drawn as the other
 * screens are (`gameplayUI(game).showScreen`, kinds "settings" and
 * "controls"), in the same look.
 *
 * Keys: up and down choose (arrows, W/S, the d-pad, the left stick), left
 * and right change a volume or switch full screen, Enter / Space / a
 * controller's A take a row, Esc / Backspace / B go back a page. On a key's
 * row, taking it waits for the next key or button (Esc or Start cancels).
 * The mouse works too: hover, click, ◀ ▶ and the bar.
 *
 * What it changes goes through `game.settings` (runtime/settings.ts), so it
 * is kept between plays apart from saved progress, and every hint (the
 * prompts, how to play, the title card's controls) shows the new keys.
 */
import type { Game, SettingsControl, VolumeGroup } from '../api'
import { SHAKING_LABELS, SHAKING_LEVELS, SHAKING_SETTING, shakingLevel, shakingScale, type ShakingLevel } from '@shared/effects/impact'
import { EFFECT_GROUPS } from '../settings'
import { menuPressed } from './pause'
import { gameplayUI, type ScreenRow, type ScreenSpec } from './ui'

const CONFIRM = ['Space', 'Enter', 'NumpadEnter', 'GamepadA'] as const
const UP = ['ArrowUp', 'KeyW', 'GamepadUp'] as const
const DOWN = ['ArrowDown', 'KeyS', 'GamepadDown', 'Tab'] as const
const LEFT = ['ArrowLeft', 'KeyA', 'GamepadLeft'] as const
const RIGHT = ['ArrowRight', 'KeyD', 'GamepadRight'] as const
const BACK = ['Escape', 'Backspace', 'GamepadB'] as const
/** What cancels waiting for a key (the rest can be chosen). */
const CANCEL = ['Escape', 'GamepadStart'] as const
/** How much one ◀ ▶ step changes a volume. */
export const VOLUME_STEP = 0.1
/** Seconds waiting for a key before it gives up. */
export const WAIT_FOR_KEY = 8

/** The player's "Shaking and flashing" (full, less, off), as `game.settings` keeps it. */
export function shakingOf(game: Game): ShakingLevel {
  return shakingLevel(game.settings.get(SHAKING_SETTING, 'full'))
}

/** How much of a screen shake or flash shows for this player (1 full, 0.3 less, 0 off): cameras that shake multiply by it. */
export function shakingAmount(game: Game): number {
  try {
    return shakingScale(game.settings.get(SHAKING_SETTING, 'full'))
  } catch {
    return 1
  }
}

export type SettingsItem =
  | { kind: 'volume'; label: string; groups: readonly VolumeGroup[] }
  | { kind: 'shaking'; label: string }
  | { kind: 'fullscreen'; label: string }
  | { kind: 'controls'; label: string }
  | { kind: 'bind'; label: string; control: SettingsControl }
  | { kind: 'reset'; label: string }
  | { kind: 'back'; label: string }

export interface SettingsMenuOptions {
  /** The screen's title ("Settings"). */
  title?: string
  /** Title and picked-row color (CSS hex). */
  accent: string
  /** What the game dims to behind it (CSS hex). */
  backdrop: string
  /** The menu's click (moving, changing a value); none: silent. */
  sound?: () => void
  /** Back out of the first page: the menu that opened it comes back. */
  close: () => void
  /** What the Back buttons say (default "Back"). */
  backLabel?: string
}

export class SettingsMenu {
  page: 'settings' | 'controls' = 'settings'
  selected = 0
  /** What the last key press did, or what to press now. */
  note = ''
  /** Waiting for a key for the row at `index` (seconds so far). */
  waiting: { index: number; elapsed: number } | null = null
  private elapsed = 0
  private device = ''
  private stickX = 0
  private stickY = 0
  private open = false

  constructor(
    private readonly game: Game,
    private readonly options: SettingsMenuOptions,
  ) {}

  /** The rows of the page shown. */
  items(): SettingsItem[] {
    const s = this.game.settings
    if (this.page === 'controls') {
      return [...s.controls().map((control): SettingsItem => ({ kind: 'bind', label: control.label, control })), { kind: 'reset', label: 'Reset to defaults' }, { kind: 'back', label: this.options.backLabel || 'Back' }]
    }
    const out: SettingsItem[] = [
      { kind: 'volume', label: 'Master volume', groups: ['master'] },
      { kind: 'volume', label: 'Music', groups: ['music'] },
      { kind: 'volume', label: 'Effects', groups: EFFECT_GROUPS },
    ]
    if (s.fullscreenAvailable) out.push({ kind: 'fullscreen', label: 'Full screen' })
    // Screen shake and flashes (hits, explosions): turned down for players they bother.
    out.push({ kind: 'shaking', label: 'Shaking and flashing' })
    if (s.controls().length) out.push({ kind: 'controls', label: 'Controls' })
    out.push({ kind: 'back', label: this.options.backLabel || 'Back' })
    return out
  }

  /** What the screen shows now. */
  spec(): ScreenSpec {
    const items = this.items()
    const s = this.game.settings
    const pad = this.game.input.device === 'gamepad'
    const rows = items.map((item, i): ScreenRow | null => {
      if (item.kind === 'volume') {
        const v = s.volume(item.groups[0]!)
        return { bar: v, value: `${Math.round(v * 100)}%` }
      }
      if (item.kind === 'fullscreen') return { value: s.fullscreen ? 'On' : 'Off' }
      if (item.kind === 'shaking') return { value: SHAKING_LABELS[shakingOf(this.game)] }
      if (item.kind === 'controls') return { value: '›' }
      if (item.kind === 'bind') {
        const waiting = this.waiting?.index === i
        return { keys: waiting ? ['…', item.control.gamepadFixed ? item.control.gamepad : '…'] : [item.control.keyboard, item.control.gamepad], waiting }
      }
      return null
    })
    const name = (code: string) => this.game.input.hint(code)
    return {
      kind: this.page,
      title: this.page === 'controls' ? 'Controls' : this.options.title || 'Settings',
      choices: items.map((i) => i.label),
      selected: Math.min(this.selected, items.length - 1),
      accent: this.options.accent,
      backdrop: this.options.backdrop,
      keys: this.waiting ? [] : [pad ? name('GamepadA') : 'Enter'],
      back: this.waiting ? undefined : { key: pad ? name('GamepadB') : 'Esc', label: this.options.backLabel || 'Back' },
      rows,
      columns: this.page === 'controls' ? ['Keyboard', 'Controller'] : undefined,
      note: this.note || undefined,
    }
  }

  /** Shows the first page. */
  show(): void {
    this.page = 'settings'
    this.selected = 0
    this.note = ''
    this.waiting = null
    this.elapsed = 0
    this.open = true
    this.draw()
  }

  draw(): void {
    if (!this.open) return
    const ui = gameplayUI(this.game)
    ui.showScreen(this.spec())
    ui.onScreenChoice(
      (i) => {
        if (this.waiting || this.elapsed < 0.1) return
        this.selected = i
        this.activate()
      },
      (i) => {
        if (this.waiting || i === this.selected) return
        this.selected = i
        this.draw()
      },
      (i, by, to) => {
        if (this.waiting) return
        this.selected = i
        this.adjust(by, to)
      },
    )
  }

  /** Moves the pick up (-1) or down (+1), round the ends. */
  move(step: number): void {
    const n = this.items().length
    this.selected = (this.selected + n + step) % n
    this.options.sound?.()
    this.draw()
  }

  /** Changes the picked row: a volume by a step (`by`) or to `to` (0..1); full screen on (+) or off (-). */
  adjust(by: number, to?: number): void {
    const item = this.items()[this.selected]
    if (!item) return
    if (item.kind === 'volume') {
      const s = this.game.settings
      const now = s.volume(item.groups[0]!)
      const next = to !== undefined ? Math.round(to * 20) / 20 : Math.round((now + by * VOLUME_STEP) * 10) / 10
      const v = Math.max(0, Math.min(1, next))
      if (v === now) return
      for (const g of item.groups) s.setVolume(g, v)
      this.options.sound?.()
      this.draw()
    } else if (item.kind === 'fullscreen' && by !== 0) {
      this.setFullscreen(by > 0)
    } else if (item.kind === 'shaking' && by !== 0) {
      // Right: less and then off; left: back to full.
      const at = SHAKING_LEVELS.indexOf(shakingOf(this.game))
      const next = SHAKING_LEVELS[Math.max(0, Math.min(SHAKING_LEVELS.length - 1, at + (by > 0 ? 1 : -1)))]!
      if (next === SHAKING_LEVELS[at]) return
      this.game.settings.set(SHAKING_SETTING, next)
      this.options.sound?.()
      this.draw()
    }
  }

  /** Takes the picked row (Enter, A, a click). */
  activate(): void {
    const item = this.items()[this.selected]
    if (!item) return
    this.options.sound?.()
    switch (item.kind) {
      case 'fullscreen':
        this.setFullscreen(!this.game.settings.fullscreen)
        break
      case 'shaking': {
        // Enter goes round: full, less, off.
        const at = SHAKING_LEVELS.indexOf(shakingOf(this.game))
        this.game.settings.set(SHAKING_SETTING, SHAKING_LEVELS[(at + 1) % SHAKING_LEVELS.length]!)
        this.draw()
        break
      }
      case 'controls':
        this.page = 'controls'
        this.selected = 0
        this.note = ''
        this.draw()
        break
      case 'bind':
        this.waiting = { index: this.selected, elapsed: 0 }
        this.note = item.control.gamepadFixed ? `Press a key for ${item.control.label}. Esc cancels.` : `Press a key or controller button for ${item.control.label}. Esc or Start cancels.`
        this.draw()
        break
      case 'reset':
        this.game.settings.resetControls()
        this.note = 'The controls are back to the game’s own.'
        this.draw()
        break
      case 'back':
        this.back()
        break
      case 'volume':
        // Enter on a volume: a step up, round to silent after full.
        this.adjust(0, this.game.settings.volume(item.groups[0]!) >= 1 ? 0 : Math.min(1, this.game.settings.volume(item.groups[0]!) + VOLUME_STEP))
        break
    }
  }

  /** Back a page (from the first: closes). */
  back(): void {
    this.waiting = null
    this.note = ''
    if (this.page === 'controls') {
      this.page = 'settings'
      this.selected = Math.max(0, this.items().findIndex((i) => i.kind === 'controls'))
      this.draw()
      return
    }
    this.close()
  }

  close(): void {
    if (!this.open) return
    this.open = false
    gameplayUI(this.game).onScreenChoice(null)
    this.options.close()
  }

  private setFullscreen(on: boolean): void {
    void this.game.settings.setFullscreen(on).then((ok) => {
      if (!this.open) return
      this.note = ok ? '' : on ? 'Full screen needs a key press or a click here.' : ''
      this.draw()
    })
    this.draw()
  }

  /** The player's keys this frame (call it every frame while the screen shows; `dt`: real seconds). */
  frame(dt: number): void {
    if (!this.open) return
    const game = this.game
    this.elapsed += dt
    if (game.input.device !== this.device) {
      this.device = game.input.device
      this.draw()
    }
    if (this.waiting) return this.listen(dt)
    if (this.elapsed < 0.1) return
    if (menuPressed(game, 'pause') || BACK.some((k) => menuPressed(game, k))) {
      this.options.sound?.()
      return this.back()
    }
    const [sx, sy] = this.stick()
    const v = UP.some((k) => menuPressed(game, k)) ? -1 : DOWN.some((k) => menuPressed(game, k)) ? 1 : sy
    if (v) return this.move(v)
    const h = LEFT.some((k) => menuPressed(game, k)) ? -1 : RIGHT.some((k) => menuPressed(game, k)) ? 1 : sx
    if (h) return this.adjust(h)
    if (CONFIRM.some((k) => menuPressed(game, k))) this.activate()
  }

  /** The left stick's push this frame (once per push, each way). */
  private stick(): [number, number] {
    const m = (this.game.input as { menu?<T>(read: () => T): T }).menu?.(() => this.game.input.move) ?? this.game.input.move
    const x = m.x > 0.6 ? 1 : m.x < -0.6 ? -1 : 0
    const y = m.y > 0.6 ? -1 : m.y < -0.6 ? 1 : 0
    const out: [number, number] = [x !== this.stickX ? x : 0, y !== this.stickY ? y : 0]
    this.stickX = x
    this.stickY = y
    return out
  }

  /** Waiting for a key: the next key, mouse or controller button pressed goes to the row's action. */
  private listen(dt: number): void {
    const w = this.waiting!
    w.elapsed += dt
    // The press that started waiting (and a click's own release) don't count.
    if (w.elapsed < 0.2) return
    const game = this.game
    if (CANCEL.some((k) => menuPressed(game, k)) || menuPressed(game, 'pause')) {
      this.waiting = null
      this.note = ''
      this.options.sound?.()
      return this.draw()
    }
    const input = game.input as { pressedCodes?(): string[] }
    const code = (input.pressedCodes?.() ?? []).find((c) => !(CANCEL as readonly string[]).includes(c))
    if (!code) {
      if (w.elapsed > WAIT_FOR_KEY) {
        this.waiting = null
        this.note = 'Nothing was pressed; the key stays.'
        this.draw()
      }
      return
    }
    const item = this.items()[w.index]
    this.waiting = null
    if (item?.kind === 'bind') {
      const result = game.settings.rebind(item.control.action, code, item.control.way)
      this.note = result.message
    }
    this.options.sound?.()
    this.draw()
  }
}
