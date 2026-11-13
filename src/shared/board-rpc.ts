/**
 * Engine RPC methods for plan boards (see `engine-rpc.ts`). They run in the
 * live editor, so agent changes appear on the open board at once, light up
 * the cards they touched and can be undone by the user.
 */
import type { BoardStatus } from './board'
import type { BoardEdit } from './board-ops'

export interface BoardListing {
  path: string
  title: string
  cards: number
  counts: Record<BoardStatus, number>
  /** Set when the file cannot be read. */
  error?: string
}

export interface BoardCardStatusUpdate {
  id: string
  status: BoardStatus
  /** What was built and where (replaces the card's note). */
  note?: string
  /** Links to what was built, e.g. "entity:gate", "behavior:IntroCutscene" (replaces the card's links). */
  links?: string[]
  /** What still needs to change (for status "changes"); empty clears it. */
  feedback?: string
}

export interface BoardRpcMethods {
  'board.list': {
    params: Record<string, never>
    result: { boards: BoardListing[]; open: string | null; selection: string[] }
  }
  /** A board as a readable outline. */
  'board.read': {
    params: { board: string; cards?: string[]; brief?: boolean }
    result: { path: string; outline: string; warnings: string[] }
  }
  'board.create': {
    params: { title: string; description?: string; edit?: BoardEdit; show?: boolean }
    result: { path: string; summary: string; added: { id: string; title: string }[] }
  }
  'board.edit': {
    params: { board: string; edit: BoardEdit }
    result: { path: string; summary: string; added: { id: string; title: string }[]; changed: string[]; removed: string[] }
  }
  'board.setStatus': {
    params: { board: string; cards: BoardCardStatusUpdate[] }
    result: { path: string; summary: string }
  }
  /** Brings the Plan screen up on a board, optionally selecting and framing cards. */
  'board.show': {
    params: { board: string; cards?: string[] }
    result: { path: string; selection: string[] }
  }
}
