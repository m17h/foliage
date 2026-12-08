/**
 * `game.screens`: menus, HUD panels and screens written as UI documents
 * (`ui/<name>.ui.json`). The game draws them in the look of its built-in
 * screens; the user moves, sizes and restyles them by hand in the editor.
 * Buttons do actions written in the file (open, close, event, set...); a
 * text, bar or "shows when" reads the game by itself. Game code opens and
 * closes them, hears their events, and fills in values they show.
 */
import type { UiStyle } from '@shared/ui-doc/format'

export type { UiStyle as ScreenStyleFields } from '@shared/ui-doc/format'

export interface ScreenOpenOptions {
  /** The game stands still while it shows (default: as the file says: screens do, HUD and panels don't). */
  pauses?: boolean
  /** The node the keys start on (default: the file's `focus`, else the first button). */
  focus?: string
  /** Values its `data.<key>` paths read, set before it shows (`{ quest: 'Find the key' }`). */
  data?: Record<string, unknown>
}

/** A node of an open screen, to read and change while it shows (changes last until it closes). */
export interface ScreenNode {
  readonly id: string
  /** Its element (null while the screen is still loading, or in a game without a page). */
  readonly element: HTMLElement | null
  /** The text it shows now; setting it shows yours instead (`null`: back to the file's). */
  text: string | null
  /** Whether it shows; setting it overrides its "shows when" (`null`: back to the file's). */
  visible: boolean | null
  /** A bar's, slider's, toggle's or choice's value; setting it shows yours (`null`: back to what it reads). */
  value: unknown
  /** Its look over the file's (`{ textColor: '#ff6b6b' }`); `null` clears what code set. */
  style: Partial<UiStyle> | null
}

/** What a screen's `event` action sends (also emitted on `game.events` with the same payload). */
export interface ScreenEvent {
  /** The screen's file. */
  file: string
  /** The node that sent it (a button's id). */
  node: string
  /** The event's payload from the file ("potion"), if any. */
  payload?: string | number | boolean
}

/** What a widget's render function gets: the node's id, text and props from the file. */
export interface ScreenWidgetNode {
  readonly id: string
  readonly text: string
  readonly props: Readonly<Record<string, string | number | boolean>>
}

export interface ScreenWidgetContext {
  /** The screen's file. */
  readonly file: string
  /** Reads a path the way the file's texts do ("inventory.gold", "player.health"). */
  read(path: string): unknown
  /** The look's font and colors, to match the screen around it. */
  readonly theme: Readonly<{ font: string; text: string; sub: string; accent: string; panel: string; pixel: boolean }>
}

/** Draws a widget into `element` (a minimap, a portrait, a chart); may return a function that cleans up. */
export type ScreenWidgetRender = (element: HTMLElement, node: ScreenWidgetNode, context: ScreenWidgetContext) => void | (() => void)

export interface Screens {
  /**
   * Shows a UI document ("ui/shop.ui.json"; ".ui.json" may be left out) over the game. Resolves
   * once it shows; rejects when the file is missing or not valid (the reason says what is wrong).
   * Opened by a behavior, it closes when that behavior's object is removed.
   */
  open(file: string, options?: ScreenOpenOptions): Promise<void>
  /** Closes a screen (no file: the one on top). */
  close(file?: string): void
  /** Opens it when closed, closes it when open. */
  toggle(file: string, options?: ScreenOpenOptions): void
  isOpen(file: string): boolean
  /** The screens showing now, bottom to top. */
  readonly shown: readonly string[]
  /** A node of an open screen, to read or change (`game.screens.node('ui/shop.ui.json', 'gold').text = 'Gold: 12'`); null when it is not open or has no such node. */
  node(file: string, id: string): ScreenNode | null
  /** Values the screens' `data.<key>` paths read: `game.screens.data.set('quest', 'Find the key')`. */
  readonly data: {
    get<T = unknown>(key: string, fallback?: T): T
    set(key: string, value: unknown): void
  }
  /** Calls `fn` when a screen's button sends this event (`{ "do": "event", "name": "buy" }`). Returns a function that stops. */
  on(event: string, fn: (event: ScreenEvent) => void): () => void
  /** Registers a widget: nodes `{ "type": "widget", "widget": name }` are drawn by `render`. */
  widget(name: string, render: ScreenWidgetRender): void
}
