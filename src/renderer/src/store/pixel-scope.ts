/**
 * The limits of Claude's replies in the Pixel Studio ("Claude may change:
 * frames 4–11 · area x 10–22, y 3–14 · layer Body"), and what was left
 * alone because of them.
 *
 * - The composer holds a limit for the next message (`setDraftScope`, shown
 *   as a chip the user can drop with ×). Sending moves it to the thread
 *   (`holdScope`), and the reply's id binds it (`bindTurn`, on
 *   "turn-started"): from then on it belongs to that reply alone and ends
 *   with it (`endTurn`). Nothing Claude sends can widen or remove it: it
 *   lives in the editor, keyed by the reply the editor itself started.
 * - The pixel store asks `scopeForAiWrite(origin)` before an AI change
 *   lands. A change whose reply can't be told apart while a limited reply is
 *   running gets that reply's limit (it fails closed).
 * - Refusals are kept for the studio's quiet note and for Claude (a change
 *   to a file on disk that was put back is told with Claude's next pixel
 *   call, `takeClaudeNotes`).
 */
import { create } from 'zustand'
import type { EditOrigin } from '@shared/agent'
import type { PixelScope } from '@shared/pixel/protect'

interface ScopeState {
  /** The limit the composer will send with the next message, per conversation. */
  drafts: Record<string, PixelScope>
  /** Things Claude left alone, newest last (for the studio's note). */
  refused: { at: number; path: string; text: string }[]
}

export const usePixelScopes = create<ScopeState>(() => ({ drafts: {}, refused: [] }))

/** Sent, waiting for the reply's id (conversation id -> limit). */
const held = new Map<string, PixelScope>()
/** Replies in progress with a limit (reply id -> limit). */
const active = new Map<string, PixelScope>()
/** Replies in progress (reply id -> conversation id), with or without a limit. */
const running = new Map<string, string>()
let notes: string[] = []

/** The composer's limit for the next message of a conversation (null drops it). */
export function setDraftScope(threadId: string, scope: PixelScope | null): void {
  usePixelScopes.setState((s) => {
    const drafts = { ...s.drafts }
    if (scope) drafts[threadId] = scope
    else delete drafts[threadId]
    return { drafts }
  })
}

export function draftScope(threadId: string): PixelScope | null {
  return usePixelScopes.getState().drafts[threadId] ?? null
}

/** The message is being sent with this limit (or none): it applies to the reply that answers it. */
export function holdScope(threadId: string, scope: PixelScope | null): void {
  if (scope) held.set(threadId, scope)
  else held.delete(threadId)
}

/** The message was not sent after all. */
export function releaseScope(threadId: string): void {
  held.delete(threadId)
}

/** The reply to a conversation's message started: a held limit becomes this reply's. */
export function bindTurn(threadId: string, turnId: string): void {
  running.set(turnId, threadId)
  const scope = held.get(threadId)
  held.delete(threadId)
  if (scope) active.set(turnId, scope)
}

/** The reply ended: its limit ends with it. */
export function endTurn(turnId: string): void {
  running.delete(turnId)
  active.delete(turnId)
}

/** True while a reply is in progress (changes from disk then may be Claude's). */
export function replyRunning(): boolean {
  return running.size > 0 || held.size > 0
}

/** The limit an AI change must respect: its reply's, else (unknown reply) the only limit in force; null when none. */
export function scopeForAiWrite(origin: EditOrigin | null): PixelScope | null {
  if (origin && active.has(origin.reply)) return active.get(origin.reply)!
  if (origin && running.has(origin.reply)) return null
  // Unknown reply (its start not seen yet, or several calls at once): any limit in force applies.
  return [...active.values()][0] ?? [...held.values()][0] ?? null
}

/** Records a refusal: the studio says it quietly, and Claude hears of disk changes that were put back. */
export function noteRefusal(path: string, message: string, tellClaude: boolean): void {
  const text = message.replace(/^Left alone:\s*/, '').replace(/\. Nothing was changed\..*$/s, '.')
  usePixelScopes.setState((s) => ({ refused: [...s.refused, { at: Date.now(), path, text }].slice(-20) }))
  if (tellClaude) notes = [...notes, `${path} changed on disk was put back: ${message}`].slice(-5)
}

/** Notes for Claude about its file changes that were put back (each told once). */
export function takeClaudeNotes(): string[] {
  const out = notes
  notes = []
  return out
}

/** For tests: forget everything. */
export function resetPixelScopes(): void {
  held.clear()
  active.clear()
  running.clear()
  notes = []
  usePixelScopes.setState({ drafts: {}, refused: [] })
}
