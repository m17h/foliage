/**
 * Talking: a dialog with pages and choices in the gameplay UI's box, with
 * the player held still while it is open and the buttons the player uses
 * (interact, primary or jump for the next page; move up and down for
 * choices; a click works too). Used by Talk and Sign; game code can call it.
 */
import type { Entity, Game } from '../api'
import { findPlayer, PLAYER_BEHAVIORS } from './kit'
import { gameplayUI, type DialogPage } from './ui'
import { currentOwner } from '../scope'

/**
 * Pages from plain text: pages are separated by an empty line; lines
 * starting with "> " or "- " at the end of a page are its choices.
 */
export function parsePages(text: string, name?: string, portrait?: string): DialogPage[] {
  const pages: DialogPage[] = []
  for (const block of String(text ?? '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trimEnd())
    const choices: string[] = []
    while (lines.length && /^\s*[>-]\s+/.test(lines[lines.length - 1]!)) choices.unshift(lines.pop()!.replace(/^\s*[>-]\s+/, '').trim())
    const body = lines.join('\n').trim()
    if (!body && !choices.length) continue
    pages.push({ text: body, ...(name ? { name } : {}), ...(portrait ? { portrait } : {}), ...(choices.length ? { choices } : {}) })
  }
  return pages
}

/** Holds or releases the player character's control. */
export function holdPlayer(game: Game, hold: boolean): void {
  const player = findPlayer(game)
  if (!player) return
  for (const name of PLAYER_BEHAVIORS) {
    const api = player.get(name) as { setInputEnabled?: (on: boolean) => void } | null
    api?.setInputEnabled?.(!hold)
  }
}

/** Something talking right now, driving the dialog with the player's buttons each frame. */
export class DialogDriver {
  private open = false
  private skipFrame = false
  private lastY = 0

  constructor(private readonly game: Game) {}

  get talking(): boolean {
    return this.open
  }

  /**
   * Opens the pages; resolves with the choice made (-1 without). `source`: the object that speaks (default:
   * the object of the behavior running now), so the paused game's editor knows whose words they are.
   */
  async run(pages: DialogPage[], options: { hold?: boolean; source?: Entity } = {}): Promise<number> {
    if (this.open || !pages.length) return -1
    const ui = gameplayUI(this.game)
    if (ui.dialogOpen) return -1
    this.open = true
    this.skipFrame = true
    if (options.hold !== false) holdPlayer(this.game, true)
    try {
      return await ui.openDialog(pages, options.source?.id ?? speakerId())
    } finally {
      this.open = false
      if (options.hold !== false) holdPlayer(this.game, false)
    }
  }

  /** Call every frame (a behavior's update) while talking. */
  update(): void {
    if (!this.open) return
    gameplayUI(this.game).tick()
    if (this.skipFrame) {
      this.skipFrame = false
      return
    }
    const input = this.game.input
    const next = input.pressed('interact') || input.pressed('primary') || input.pressed('jump')
    const y = input.move.y
    const up = y > 0.5 && this.lastY <= 0.5
    const down = y < -0.5 && this.lastY >= -0.5
    this.lastY = y
    gameplayUI(this.game).dialogInput(next, up, down)
  }

  close(): void {
    if (this.open) gameplayUI(this.game).closeDialog()
  }
}

/** The object of the behavior whose code runs now, or undefined. */
function speakerId(): string | undefined {
  const id = (currentOwner() as { entity?: { id?: unknown } } | null)?.entity?.id
  return typeof id === 'string' ? id : undefined
}

export type { DialogPage }
export type { Entity }
