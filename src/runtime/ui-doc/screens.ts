/**
 * `game.screens` (ui-doc/api.ts): the UI documents showing over the game, in
 * order (HUD documents under the menus, screens over them). It loads them
 * (`ui/<name>.ui.json`), draws each with the renderer, pauses the game for
 * screens that stop it, reads the menus' keys every frame (as GameRules'
 * cards do: up/down, left/right, Space/Enter/A, Esc/B; the mouse too) and
 * does what buttons say. GameRules' title, pause, win and game-over cards
 * can be documents: their buttons go through GameRules (`ScreenRules`).
 *
 * Live updates: a document Claude wrote comes in through the editor's
 * `files-changed` message, a hand edit through `set-ui-doc`
 * (`replaceDoc(path, doc)`); what shows is drawn again at once.
 */
import { swapWords } from '@shared/live-numbers/words'
import { swapDataWords } from '../live-words'
import { fillTemplate, parsePath, parseTemplate, type BindReader } from '@shared/ui-doc/bind'
import { actionList, findNode, isUiDocPath, readUiDoc, screenPath, type UiAction, type UiDoc, type UiNode } from '@shared/ui-doc/format'
import type { Game } from '../api'
import { currentOwner } from '../scope'
import { controlsHint, hasAction } from '../gameplay/help'
import { restartLevel } from '../gameplay/loop'
import { inventoryOf } from '../gameplay/kit'
import { gameDataOf } from '../data'
import { sceneTransition } from '../gameplay/progress'
import { menuPressed } from '../gameplay/pause'
import { SettingsMenu } from '../gameplay/settings-menu'
import { gameplayUI, type HudLook } from '../gameplay/ui'
import type { ScreenEvent, ScreenNode, ScreenOpenOptions, Screens, ScreenWidgetRender } from './api'
import { gameReader, writeValue, type ScreenRules } from './read'
import { UiDocView, type NodeOverride, type RenderHost } from './render'

const CONFIRM = ['Space', 'Enter', 'NumpadEnter', 'GamepadA'] as const
const UP = ['ArrowUp', 'KeyW', 'GamepadUp'] as const
const DOWN = ['ArrowDown', 'KeyS', 'GamepadDown', 'Tab'] as const
const LEFT = ['ArrowLeft', 'KeyA', 'GamepadLeft'] as const
const RIGHT = ['ArrowRight', 'KeyD', 'GamepadRight'] as const
const BACK = ['Escape', 'Backspace', 'GamepadB'] as const
/** A moment before a screen's keys count, so the press that opened it doesn't also pick. */
const GUARD = 0.15

interface OpenScreen {
  path: string
  doc: UiDoc | null
  view: UiDocView | null
  pauses: boolean | undefined
  /** This screen paused the game (it resumes when the last such screen closes). */
  pausedGame: boolean
  /** Seconds it has shown. */
  shownFor: number
  guard: number
  /** One of GameRules' cards: its buttons go through the rules. */
  rules: boolean
  focus?: string
  overrides: Map<string, NodeOverride>
  closed: boolean
}

export interface ScreensOptions {
  /** A document's text (default: fetched from the game's files); null: missing. */
  read?: (path: string) => Promise<string | null>
  /** Draws on the page (default: when there is one). */
  dom?: boolean
  warn?: (message: string) => void
}

const impls = new WeakMap<object, ScreensImpl>()

export { screenPath }

/** How long the file of a document from the editor may take to be written. */
const GIVEN_MS = 2000

export class ScreensImpl implements Screens {
  private readonly cache = new Map<string, UiDoc>()
  private readonly loading = new Map<string, Promise<UiDoc>>()
  private readonly stack: OpenScreen[] = []
  readonly dataMap = new Map<string, unknown>()
  private readonly listeners = new Map<string, Set<(event: ScreenEvent) => void>>()
  private readonly widgets = new Map<string, ScreenWidgetRender>()
  /** GameRules' side of its cards when they are documents (null: no rules, or built-in cards). */
  rules: ScreenRules | null = null
  readonly reader: BindReader
  private readonly dom: boolean
  private settingsMenu: { menu: SettingsMenu; entry: OpenScreen } | null = null
  private rebinding: (() => void) | null = null
  private stick = { x: 0, y: 0 }
  private seen = { look: '', style: null as unknown }

  constructor(
    private readonly game: Game,
    private readonly options: ScreensOptions = {},
  ) {
    this.reader = gameReader(game, this.dataMap, () => this.rules)
    this.dom = options.dom ?? (typeof document !== 'undefined' && !!(game as { ui?: unknown }).ui)
  }

  private warn(message: string): void {
    if (this.options.warn) this.options.warn(message)
    else console.warn(message)
  }

  // --- documents ---------------------------------------------------------------------------------

  private async readText(path: string): Promise<string | null> {
    if (this.options.read) return this.options.read(path)
    const response = await fetch(this.game.url(path), { cache: 'no-store' })
    return response.ok ? response.text() : null
  }

  /** A document (loaded once). Rejects with what is wrong. */
  load(path: string): Promise<UiDoc> {
    const p = screenPath(path)
    const cached = this.cache.get(p)
    if (cached) return Promise.resolve(cached)
    const pending = this.loading.get(p)
    if (pending) return pending
    const run = this.readText(p).then((text) => {
      if (text === null) throw new Error(`the screen "${p}" is not in the project (a UI document: ui/<name>.ui.json)`)
      return this.take(p, text)
    })
    this.loading.set(p, run)
    void run.then(
      () => this.loading.delete(p),
      () => this.loading.delete(p),
    )
    return run
  }

  /** A document's text, checked and kept. Throws with what is wrong. */
  private take(p: string, text: string): UiDoc {
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (error) {
      throw new Error(`the screen "${p}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
    const read = readUiDoc(raw)
    if (!read.ok) throw new Error(`the screen "${p}" can't be shown: ${read.error}`)
    this.cache.set(p, read.doc)
    return read.doc
  }

  /** When the editor last handed over a document (ms): its file is written a moment later. */
  private readonly given = new Map<string, number>()

  /** A new version of a document (the editor's hand edit): what shows is drawn again at once. */
  replaceDoc(path: string, doc: unknown): boolean {
    const p = screenPath(path)
    const read = readUiDoc(doc)
    if (!read.ok) {
      this.warn(`The screen "${p}" from the editor can't be shown: ${read.error}`)
      return false
    }
    this.cache.set(p, read.doc)
    this.given.set(p, Date.now())
    for (const e of this.stack) if (e.path === p && e.doc) this.mountDoc(e, read.doc)
    return true
  }

  /** Words changed in the game's code: what it already gave the screens says the new ones (runtime/live-words.ts). */
  swapWords(from: string, to: string): void {
    for (const [key, value] of this.dataMap) {
      const next = swapDataWords(value, from, to)
      if (next !== value) this.dataMap.set(key, next)
    }
    for (const entry of this.stack) {
      for (const [id, o] of entry.overrides) {
        const text = typeof o.text === 'string' ? swapWords(o.text, from, to) : null
        if (text === null) continue
        entry.overrides.set(id, { ...o, text })
        entry.view?.setOverride(id, { text })
      }
    }
  }

  /** A document changed on disk (Claude wrote it): read again; what shows follows. */
  reload(path: string): void {
    const p = screenPath(path)
    if (!this.cache.has(p) && !this.stack.some((e) => e.path === p)) return
    void this.readText(p).then(
      (text) => {
        // The file went (an undo of "make it my own", Claude removed it): forgotten quietly. What shows
        // keeps showing until whatever opened it closes it (GameRules goes back to its built-in card);
        // opening it again says it is missing.
        if (text === null) {
          // Unless the editor has just handed it over (an undo and a redo right after it): its file is
          // on the way, and this is news of the one before. Looked at again once it must be there.
          const since = Date.now() - (this.given.get(p) ?? 0)
          if (since < GIVEN_MS) setTimeout(() => this.reload(p), GIVEN_MS - since)
          else this.cache.delete(p)
          return
        }
        try {
          // From this text: a second read could already meet the next change.
          const doc = this.take(p, text)
          for (const e of this.stack) if (e.path === p && e.doc) this.mountDoc(e, doc)
        } catch (error) {
          this.warn(error instanceof Error ? error.message : String(error))
        }
      },
      () => undefined,
    )
  }

  // --- open and close ----------------------------------------------------------------------------

  get shown(): readonly string[] {
    return this.stack.map((e) => e.path)
  }

  isOpen(file: string): boolean {
    const p = screenPath(file)
    return this.stack.some((e) => e.path === p)
  }

  open(file: string, options: ScreenOpenOptions = {}): Promise<void> {
    return this.openWith(file, options)
  }

  /** `open` with the engine's own options: GameRules' cards (`rules`, `guard`). */
  async openWith(file: string, options: ScreenOpenOptions & { rules?: boolean; guard?: number } = {}): Promise<void> {
    const path = screenPath(file)
    if (!path) throw new Error('game.screens.open(file) needs a UI document, like "ui/shop.ui.json".')
    if (options.data) for (const [k, v] of Object.entries(options.data)) this.dataMap.set(k, v)
    const already = this.stack.find((e) => e.path === path)
    if (already) {
      if (options.focus) already.view?.setFocus(options.focus)
      return
    }
    const entry: OpenScreen = { path, doc: null, view: null, pauses: options.pauses, pausedGame: false, shownFor: 0, guard: options.guard ?? GUARD, rules: !!options.rules, focus: options.focus, overrides: new Map(), closed: false }
    this.stack.push(entry)
    currentOwner()?.own(() => {
      if (!entry.closed) this.closeEntry(entry)
    })
    let doc: UiDoc
    try {
      doc = this.cache.get(path) ?? (await this.load(path))
    } catch (error) {
      this.removeEntry(entry)
      throw error
    }
    if (entry.closed) return
    this.mountDoc(entry, doc)
    const pauses = entry.rules ? false : (entry.pauses ?? doc.pauses ?? doc.layer === 'screen')
    if (pauses && !this.game.paused) {
      this.game.pause()
      entry.pausedGame = true
    }
    this.emit('opened', { file: path, node: '' })
  }

  /** The game's look for documents with look "game": the HUD's or GameRules' (as their cards), else Pixel in 2D and Clean in 3D. */
  gameLook(): HudLook {
    const game = this.game
    if (game.findByBehavior('Hud').length || game.findByBehavior('GameRules').length) return gameplayUI(game).look
    return game.sceneMode === '2d' ? 'pixel' : 'clean'
  }

  private host(entry: OpenScreen): RenderHost {
    const game = this.game
    const self = this
    return {
      get look() {
        return self.gameLook()
      },
      get style() {
        return gameplayUI(game).styleShown
      },
      read: this.reader,
      url: (p) => game.url(p),
      run: (actions, node, value) => this.run(entry, actions, node, value),
      keys: (name) => this.keyNames(name),
      howToPlay: () => self.howToPlay(),
      widget: (name) => this.widgets.get(name) ?? null,
      moved: () => this.sound(),
    }
  }

  private mountDoc(entry: OpenScreen, doc: UiDoc): void {
    entry.doc = doc
    if (!this.dom) return
    if (entry.view) {
      entry.view.setDoc(doc)
      return
    }
    const index = this.stack.indexOf(entry)
    entry.view = new UiDocView(this.game.ui, entry.path, doc, this.host(entry), { zIndex: doc.layer === 'hud' ? 4 : 6 + Math.max(0, index) })
    for (const [id, o] of entry.overrides) entry.view.setOverride(id, o)
    if (entry.focus) entry.view.setFocus(entry.focus)
  }

  close(file?: string): void {
    const entry = file === undefined ? this.stack.at(-1) : this.stack.find((e) => e.path === screenPath(file))
    if (entry) this.closeEntry(entry)
  }

  toggle(file: string, options?: ScreenOpenOptions): void {
    if (this.isOpen(file)) this.close(file)
    else this.open(file, options).catch((error: unknown) => this.warn(error instanceof Error ? error.message : String(error)))
  }

  private removeEntry(entry: OpenScreen): void {
    entry.closed = true
    const i = this.stack.indexOf(entry)
    if (i >= 0) this.stack.splice(i, 1)
  }

  private closeEntry(entry: OpenScreen): void {
    if (entry.closed) return
    this.removeEntry(entry)
    if (this.settingsMenu?.entry === entry) {
      this.settingsMenu = null
      gameplayUI(this.game).hideScreen()
    }
    entry.view?.close()
    entry.view = null
    if (entry.pausedGame && !this.stack.some((e) => e.pausedGame) && this.game.paused) this.game.resume()
    this.emit('closed', { file: entry.path, node: '' })
  }

  // --- nodes and data ------------------------------------------------------------------------------

  node(file: string, id: string): ScreenNode | null {
    const entry = this.stack.find((e) => e.path === screenPath(file))
    if (!entry) return null
    if (entry.doc && !findNode(entry.doc, id)) return null
    const set = (change: NodeOverride) => {
      const next = { ...entry.overrides.get(id), ...change }
      for (const k of Object.keys(next) as (keyof NodeOverride)[]) if (next[k] === undefined) delete next[k]
      entry.overrides.set(id, next)
      entry.view?.setOverride(id, change)
    }
    const self = this
    return {
      id,
      get element() {
        return entry.view?.element(id) ?? null
      },
      get text() {
        const o = entry.overrides.get(id)?.text
        if (o !== undefined) return o
        const n = entry.doc ? findNode(entry.doc, id) : null
        const parsed = parseTemplate(n?.text ?? '')
        return parsed.ok ? fillTemplate(parsed.value, self.reader) : (n?.text ?? '')
      },
      set text(v) {
        set({ text: v === null || v === undefined ? undefined : String(v) })
      },
      get visible() {
        const o = entry.overrides.get(id)?.visible
        if (o !== undefined) return o
        const e = entry.view?.element(id)
        return e ? e.style.display !== 'none' : true
      },
      set visible(v) {
        set({ visible: v === null || v === undefined ? undefined : !!v })
      },
      get value() {
        const o = entry.overrides.get(id)?.value
        if (o !== undefined) return o
        const n = entry.doc ? findNode(entry.doc, id) : null
        if (typeof n?.value === 'string') {
          const p = parsePath(n.value)
          if (p.ok) return self.reader(p.value)
        }
        return n?.value
      },
      set value(v) {
        set({ value: v === null ? undefined : v })
      },
      get style() {
        return entry.overrides.get(id)?.style ?? null
      },
      set style(v) {
        set({ style: v ?? undefined })
      },
    }
  }

  readonly data = {
    get: <T = unknown>(key: string, fallback?: T): T => (this.dataMap.has(key) ? (this.dataMap.get(key) as T) : (fallback as T)),
    set: (key: string, value: unknown): void => {
      this.dataMap.set(String(key), value)
    },
  }

  on(event: string, fn: (event: ScreenEvent) => void): () => void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(fn)
    const off = () => set!.delete(fn)
    currentOwner()?.own(off)
    return off
  }

  private emit(event: string, info: ScreenEvent): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) {
      try {
        fn(info)
      } catch (error) {
        console.error(error)
      }
    }
  }

  widget(name: string, render: ScreenWidgetRender): void {
    if (typeof render !== 'function') throw new TypeError('game.screens.widget(name, render) needs a function that draws into an element.')
    this.widgets.set(name, render)
    for (const e of this.stack) if (e.doc && e.view) e.view.setDoc(e.doc)
  }

  // --- what buttons do -----------------------------------------------------------------------------

  /** Does a node's actions in order (`value`: what a slider, toggle or choice chose). */
  run(entry: OpenScreen, actions: readonly UiAction[], node: UiNode, value?: unknown): void {
    if (entry.closed || entry.shownFor < entry.guard) return
    for (const action of actions) {
      try {
        this.doAction(entry, action, node, value)
      } catch (error) {
        this.warn(`${entry.path}: "${node.id}" could not ${action.do}: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (entry.closed && action.do !== 'sound' && action.do !== 'event') break
    }
  }

  /** Presses a node as the player would (tests, the agent's checks): its actions, or a toggle's flip. */
  press(file: string, id: string, value?: unknown): boolean {
    const entry = this.stack.find((e) => e.path === screenPath(file))
    const node = entry?.doc ? findNode(entry.doc, id) : null
    if (!entry || !node) return false
    let actions = actionList(node.action)
    if (!actions.length && typeof node.value === 'string' && node.type !== 'button') actions = [{ do: 'set', path: node.value }]
    if (node.type === 'toggle' && value === undefined && typeof node.value === 'string') {
      const p = parsePath(node.value)
      value = p.ok ? !this.reader(p.value) : true
    }
    const guard = entry.guard
    entry.guard = 0
    this.run(entry, actions, node, value)
    entry.guard = guard
    return true
  }

  private rulesRun(action: string): boolean {
    return !!this.rules && this.rules.run(action)
  }

  private doAction(entry: OpenScreen, action: UiAction, node: UiNode, value: unknown): void {
    const game = this.game
    switch (action.do) {
      case 'start':
        if (this.rulesRun('start')) return
        this.closeEntry(entry)
        if (game.paused) game.resume()
        return
      case 'resume':
        if (this.rulesRun('resume')) return
        this.closeEntry(entry)
        if (game.paused) game.resume()
        return
      case 'continue':
        if (this.rulesRun('continue')) return
        void game.save.continue()
        return
      case 'newGame':
        if (this.rulesRun('newGame')) return
        game.save.clear()
        this.closeEntry(entry)
        if (game.paused) game.resume()
        return
      case 'restart':
        if (this.rulesRun('restart')) return
        this.closeEntry(entry)
        void restartLevel(game, { fresh: true })
        return
      case 'next':
        if (this.rulesRun('next')) return
        this.warn(`${entry.path}: "Next level" needs GameRules with a next level set.`)
        return
      case 'quit':
        if (this.rulesRun('quit')) return
        this.warn(`${entry.path}: "Quit to title" needs GameRules with a title screen.`)
        return
      case 'open':
        if (action.screen === 'builtin:settings') {
          if (entry.rules && this.rulesRun('settings')) return
          this.openSettings(entry)
          return
        }
        if (action.screen === 'builtin:help') {
          if (this.rulesRun('help')) return
          this.warn(`${entry.path}: "builtin:help" (how to play) needs GameRules in the scene.`)
          return
        }
        this.open(action.screen).catch((error: unknown) => this.warn(error instanceof Error ? error.message : String(error)))
        return
      case 'close':
        if (action.screen) return this.close(action.screen)
        if (entry.rules && this.rulesRun('close')) return
        this.closeEntry(entry)
        return
      case 'back':
        this.back(entry)
        return
      case 'scene': {
        const path = action.path.endsWith('.scene.json') ? action.path : `${action.path}.scene.json`
        // The scene's own transition (GameRules' "Scene change") when it is more than the plain fade these always had.
        const own = sceneTransition(game)
        game.loadScene(path, action.fade === false ? undefined : own && own.kind !== 'fade' ? { transition: own } : { fade: true }).catch((error: unknown) => this.warn(`${entry.path}: the scene "${path}" could not load: ${error instanceof Error ? error.message : String(error)}`))
        return
      }
      case 'event': {
        const info: ScreenEvent = { file: entry.path, node: node.id, ...(action.payload !== undefined ? { payload: action.payload } : {}) }
        const here = this.listeners.get(action.name)?.size ?? 0
        ;(game.events as { emit(name: string, payload?: unknown, others?: number): void }).emit(action.name, info, here)
        this.emit(action.name, info)
        return
      }
      case 'set': {
        const p = parsePath(action.path)
        if (!p.ok) return this.warn(`${entry.path}: ${p.error}`)
        const why = writeValue(game, this.dataMap, p.value, action.value !== undefined ? action.value : value)
        if (why) this.warn(`${entry.path}: "${node.id}" could not set ${action.path}: ${why}`)
        return
      }
      case 'toggle': {
        const p = parsePath(action.path)
        if (!p.ok) return this.warn(`${entry.path}: ${p.error}`)
        const why = writeValue(game, this.dataMap, p.value, !this.reader(p.value))
        if (why) this.warn(`${entry.path}: "${node.id}" could not toggle ${action.path}: ${why}`)
        return
      }
      case 'rebind':
        this.rebind(entry, node, action.action)
        return
      case 'sound':
        game.sound.play(action.id, { group: 'interface', volume: 0.7 })
        return
      case 'item': {
        const why = itemAction(game, action)
        if (why) this.warn(`${entry.path}: "${node.id}" could not ${action.act}: ${why}`)
        return
      }
    }
  }

  /** Esc or B on a screen: its `back`, else it closes (GameRules' cards: as the card does). */
  private back(entry: OpenScreen): void {
    const doc = entry.doc
    if (!doc || doc.layer === 'hud') return
    const actions = actionList(doc.back)
    if (actions.length) return this.run(entry, actions, { id: '', type: 'button' })
    if (entry.rules) {
      this.rulesRun('close')
      return
    }
    this.closeEntry(entry)
  }

  /** The engine's Settings screen (volumes, full screen, keys) over a document, which comes back after. */
  private openSettings(entry: OpenScreen): void {
    const view = entry.view
    const ui = gameplayUI(this.game)
    const restore = () => {
      if (view) {
        view.covered = false
        view.root.style.visibility = ''
      }
    }
    const menu = new SettingsMenu(this.game, {
      title: 'Settings',
      accent: '#8fd0ff',
      backdrop: entry.doc?.backdrop?.slice(0, 7) ?? '#0b0814',
      sound: () => this.sound(),
      backLabel: 'Back',
      close: () => {
        this.settingsMenu = null
        ui.onScreenChoice(null)
        ui.hideScreen()
        restore()
      },
    })
    if (view) {
      view.covered = true
      view.root.style.visibility = 'hidden'
    }
    this.settingsMenu = { menu, entry }
    menu.show()
  }

  /** Waits for a key for an input action (the button says so meanwhile); Esc keeps the old one. */
  private rebind(entry: OpenScreen, node: UiNode, action: string): void {
    if (typeof window === 'undefined' || this.rebinding) return
    const view = entry.view
    view?.setOverride(node.id, { text: 'Press a key…' })
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = () => {
      window.removeEventListener('keydown', onKey, true)
      clearTimeout(timer)
      view?.setOverride(node.id, { text: undefined })
      this.rebinding = null
    }
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code !== 'Escape') {
        const result = this.game.settings.rebind(action, e.code)
        if (!result.ok) this.warn(result.message)
      }
      done()
    }
    window.addEventListener('keydown', onKey, true)
    timer = setTimeout(done, 6000)
    this.rebinding = done
  }

  private sound(): void {
    const ref = this.rules ? (this.rules.menuSound ?? '') : 'builtin:ui-click'
    if (ref) this.game.sound.play(ref, { group: 'interface', volume: 0.6 })
  }

  /** Names of the keys for an input action, or the menus' pick / back / choose, for the device in use. */
  keyNames(name: string): string[] {
    const input = this.game.input
    const pad = input.device === 'gamepad'
    if (name === 'pick') return pad ? [input.hint('GamepadA') || 'A'] : ['Space', 'Enter']
    if (name === 'back') return [pad ? input.hint('GamepadB') || 'B' : 'Esc']
    // "move" is the game's own action when the controls have it (a HUD's "WASD to move"); "choose" is the menus' up and down.
    const own = name === 'move' && hasAction(this.game, 'move') ? input.hint('move') : ''
    if (own) return [own]
    if (name === 'move' || name === 'choose') return [pad ? 'D-pad' : '↑ ↓']
    if (name === 'pause') return [input.hint('pause') || (pad ? 'Start' : 'Esc')]
    return [input.hint(name) || name]
  }

  private howToPlay(): { controls: { keys: string; label: string }[]; text?: string } | null {
    const how = this.rules?.read('howToPlay') as { controls?: { keys: string; label: string }[]; text?: string } | undefined
    if (how) return { controls: how.controls ?? [], text: how.text }
    try {
      return { controls: controlsHint(this.game) }
    } catch {
      return null
    }
  }

  // --- each frame --------------------------------------------------------------------------------

  /** Moves the screens on: values they show, the keys of the one on top. Called once a frame, paused too. */
  frame(dt: number): void {
    if (!this.stack.length) return
    for (const e of this.stack) e.shownFor += dt
    if (this.dom) {
      // The look or ScreenStyle changed (the HUD's look, a style set by hand): drawn again.
      const ui = gameplayUI(this.game)
      const look = this.gameLook()
      const style = ui.styleShown
      const changed = look !== this.seen.look || style !== this.seen.style
      this.seen = { look, style }
      for (const e of this.stack) {
        if (!e.view) continue
        if (changed) e.view.layout()
        e.view.update()
      }
    }
    if (this.settingsMenu) {
      this.settingsMenu.menu.frame(dt)
      return
    }
    if (this.rebinding) return
    const top = [...this.stack].reverse().find((e) => e.doc && e.doc.layer !== 'hud')
    if (!top || top.shownFor < top.guard || !top.view || top.view.covered) return
    this.keys(top)
  }

  private keys(entry: OpenScreen): void {
    const game = this.game
    const view = entry.view!
    const pressed = (keys: readonly string[]) => keys.some((k) => menuPressed(game, k))
    if (menuPressed(game, 'pause') || pressed(BACK)) {
      this.sound()
      this.back(entry)
      return
    }
    // The left stick: one step per push.
    const move = game.input.move
    const wayY = move.y > 0.6 ? -1 : move.y < -0.6 ? 1 : 0
    const wayX = move.x > 0.6 ? 1 : move.x < -0.6 ? -1 : 0
    const pushY = wayY !== 0 && wayY !== this.stick.y ? wayY : 0
    const pushX = wayX !== 0 && wayX !== this.stick.x ? wayX : 0
    this.stick = { x: wayX, y: wayY }
    const dy = pressed(UP) ? -1 : pressed(DOWN) ? 1 : pushY
    if (dy) {
      if (view.move(dy as -1 | 1)) this.sound()
      return
    }
    const dx = pressed(LEFT) ? -1 : pressed(RIGHT) ? 1 : pushX
    if (dx) {
      if (view.adjust(dx as -1 | 1)) this.sound()
      return
    }
    if (pressed(CONFIRM)) view.activate()
  }

  /** Closes everything (the game stops). */
  dispose(): void {
    this.rebinding?.()
    for (const e of [...this.stack]) {
      e.view?.dispose()
      this.removeEntry(e)
    }
  }
}

/** A UI document's `item` action on game data inventories. Null when done (or nothing to do), else why not. */
export function itemAction(game: Game, action: Extract<UiAction, { do: 'item' }>): string | null {
  const data = gameDataOf(game)
  if (!data?.kinds.has(action.inventory)) return `there is no inventory "${action.inventory}" (data/${action.inventory}.inventory.json)`
  const box = game.inventories.get(action.inventory)
  const at = action.at ?? ''
  const place = /^\d+$/.test(at) ? Number(at) : at
  const stack = typeof place === 'number' ? box.spaces[place] : place ? box.slots[place] : null
  switch (action.act) {
    case 'use':
      if (stack) box.use(place)
      return null
    case 'unequip':
      if (stack && typeof place === 'string' && !box.unequip(place)) gameplayUI(game).message('No room to take it off.', 1.6)
      return null
    case 'drop':
      if (stack) box.remove(stack.item, stack.count)
      return null
    case 'equip': {
      if (!stack) return null
      // Into this inventory's own slots, else one whose things come from here (its bag), else any that takes it.
      const kinds = [action.inventory, ...[...data.kinds].filter(([k, def]) => k !== action.inventory && def.slots.length && def.bag === action.inventory).map(([k]) => k), ...[...data.kinds].filter(([k, def]) => k !== action.inventory && def.slots.length && def.bag !== action.inventory).map(([k]) => k)]
      for (const k of kinds) {
        const target = game.inventories.get(k)
        if (!Object.keys(target.slots).length) continue
        if (k === action.inventory && typeof place === 'number' ? target.equip(place) : target.equip(stack.item)) return null
        if (k !== action.inventory && Object.keys(target.slots).some((s) => target.fits(stack.item, s))) {
          // Its slots take things from another inventory: move it there through a free fitting slot.
          const slot = Object.keys(target.slots).find((s) => target.fits(stack.item, s) && !target.slots[s]) ?? Object.keys(target.slots).find((s) => target.fits(stack.item, s))!
          const old = target.slots[slot]
          if (old && !target.unequip(slot)) continue
          if (typeof place === 'number' && box.move(place, slot, target)) return null
        }
      }
      gameplayUI(game).message(`${stack.name} can't be put on.`, 1.6)
      return null
    }
    case 'buy': {
      const ref = action.item ?? ''
      const row = data.item(ref)
      if (!row) return `"${ref}" is not a row of game data`
      const priceField = action.price ?? 'price'
      const price = typeof row[priceField] === 'number' ? (row[priceField] as number) : 0
      const currency = action.currency ?? 'coins'
      const counters = inventoryOf(game)
      if (!counters.has(currency, price)) {
        gameplayUI(game).message(`Not enough ${currency}.`, 1.6)
        return null
      }
      if (!box.add(ref, 1)) {
        gameplayUI(game).message(`No room for ${data.nameOf(row)}.`, 1.6)
        return null
      }
      if (price > 0) counters.take(currency, price)
      return null
    }
  }
}

/** Gives a game its `screens` (the runtime and the test harness call this once). */
export function attachScreens(game: Game, options: ScreensOptions & { listen?: (handler: (message: { type: string }) => void) => () => void } = {}): ScreensImpl {
  const impl = new ScreensImpl(game, options)
  impls.set(game, impl)
  // Claude's writes (files-changed) and the editor's hand edits (set-ui-doc) reach what shows.
  options.listen?.((message) => {
    const m = message as { type: string; paths?: unknown; path?: unknown; doc?: unknown }
    if (m.type === 'files-changed' && Array.isArray(m.paths)) {
      for (const p of m.paths.slice(0, 200)) if (typeof p === 'string' && isUiDocPath(p)) impl.reload(p)
    } else if (m.type === 'set-ui-doc' && typeof m.path === 'string') impl.replaceDoc(m.path, m.doc)
  })
  return impl
}

/** The game's screens (the engine's side: GameRules, UiScreen). */
export function screensOf(game: Game): ScreensImpl | null {
  return impls.get(game) ?? null
}

/** GameRules' cards as documents: what their buttons do and what `rules.*` reads (null: none). */
export function setScreenRules(game: Game, rules: ScreenRules | null): void {
  const impl = screensOf(game)
  if (impl) impl.rules = rules
}

/** Opens one of GameRules' cards as a document (its buttons go through the rules; `guard`: seconds before keys count; `focus`: the node picked first). */
export function openRulesScreen(game: Game, file: string, guard: number, focus?: string): Promise<void> {
  const impl = screensOf(game)
  if (!impl) return Promise.reject(new Error('screens are not available in this game'))
  return impl.openWith(file, { rules: true, guard, pauses: false, focus })
}

