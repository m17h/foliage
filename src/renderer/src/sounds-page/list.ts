/**
 * The rows of the Sounds page: every song, recipe and audio file of the project, and every built-in
 * sound the game uses, each with where it is used. Pure, so it can be tested without the editor.
 */
import { isSongRef } from '@shared/music/rendered'
import type { SoundBook, SoundSwap } from '@shared/sound/book'
import { swapFor } from '@shared/sound/book'
import { isBuiltinSound, isSoundPath } from '@shared/sound/format'
import { builtinSound } from '@shared/sound/library'
import { isSoundFile, type SoundUse } from '@shared/sound/usage'
import { nameOfSound } from './names'
import type { SoundEntry } from './store'

export type SoundKind = 'music' | 'ambience' | 'effect' | 'voice'
export const KIND_LABELS: Record<SoundKind, string> = { music: 'Music', ambience: 'Ambience', effect: 'Effect', voice: 'Voice' }

export interface SoundItem {
  /** What the game asks for: `builtin:<id>` or a project path. */
  ref: string
  name: string
  kind: SoundKind
  source: 'song' | 'recipe' | 'file' | 'builtin'
  uses: SoundUse[]
  /** The person replaced it: what plays instead. */
  swap: SoundSwap | null
  swapName: string | null
  /** Names of the sounds it plays in place of. */
  standsInFor: string[]
  /** Nothing plays it, neither by its own name nor for another sound. */
  unused: boolean
  /** Why it cannot play. */
  error: string | null
}

const GROUP_KIND: Record<string, SoundKind> = { music: 'music', ambience: 'ambience', voices: 'voice' }

/** What an audio file is: by what plays it, else by its folder and name. */
function fileKind(path: string, uses: readonly SoundUse[]): SoundKind {
  if (uses.some((u) => u.kind === 'music')) return 'music'
  const words = path.toLowerCase()
  if (/music|song|bgm|soundtrack|theme/.test(words)) return 'music'
  if (/ambien|atmos/.test(words)) return 'ambience'
  if (/voice|dialog|speech|narrat|\bvo[_\-/]/.test(words)) return 'voice'
  return 'effect'
}

function kindOf(ref: string, doc: Record<string, unknown> | null, uses: readonly SoundUse[]): SoundKind {
  if (isSongRef(ref)) return 'music'
  const group = isBuiltinSound(ref) ? builtinSound(ref.slice(8))?.group : isSoundPath(ref) ? String(doc?.group ?? '') : null
  return group === null ? fileKind(ref, uses) : (GROUP_KIND[group ?? ''] ?? 'effect')
}

export interface SoundListInput {
  /** Every file path of the project. */
  paths: readonly string[]
  files: Record<string, SoundEntry>
  book: SoundBook
  uses: Record<string, SoundUse[]>
}

export function soundItems({ paths, files, book, uses }: SoundListInput): SoundItem[] {
  const own = new Set([...paths.map((p) => p.replaceAll('\\', '/')).filter(isSoundFile), ...Object.keys(files).filter(isSoundFile)])
  const refs = new Set([...own, ...Object.keys(uses).filter((ref) => isBuiltinSound(ref)), ...Object.keys(book.swaps)])
  // Named by the game, but the file is not there: listed, so it can be replaced.
  const missing = Object.keys(uses).filter((ref) => !refs.has(ref))
  for (const ref of missing) refs.add(ref)
  const standsIn = new Map<string, string[]>()
  for (const ref of Object.keys(book.swaps)) {
    const to = swapFor(book, ref)?.to
    if (to) standsIn.set(to, [...(standsIn.get(to) ?? []), ref])
  }
  const items: SoundItem[] = []
  for (const ref of refs) {
    const used = uses[ref] ?? []
    const swap = swapFor(book, ref)
    const replaces = standsIn.get(ref) ?? []
    const source = isBuiltinSound(ref) ? 'builtin' : isSongRef(ref) ? 'song' : isSoundPath(ref) ? 'recipe' : 'file'
    // A file that only stands in for another sound is shown there, not twice.
    if (source === 'file' && replaces.length && !used.length) continue
    // A swap of a sound nothing uses any more.
    if (!used.length && !own.has(ref) && !swap) continue
    const entry = files[ref]
    items.push({
      ref,
      name: nameOfSound(ref, files, book),
      kind: kindOf(ref, entry?.doc ?? null, used),
      source,
      uses: used,
      swap,
      swapName: swap ? nameOfSound(swap.to, files, book) : null,
      standsInFor: replaces.map((r) => nameOfSound(r, files, book)),
      unused: !used.length && !replaces.length,
      error: missing.includes(ref) && !swap ? 'The game asks for this file, but it is not in the project.' : (entry?.error ?? null),
    })
  }
  const order: SoundKind[] = ['music', 'ambience', 'effect', 'voice']
  return items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(a.unused) - Number(b.unused) || a.name.localeCompare(b.name))
}

export type SoundFilter = 'all' | SoundKind | 'own' | 'unused'

export function filterSounds(items: readonly SoundItem[], filter: SoundFilter, query: string): SoundItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    if (filter === 'unused' ? !item.unused : filter === 'own' ? item.source === 'builtin' && !item.swap : filter !== 'all' && item.kind !== filter) return false
    if (!words.length) return true
    const text = `${item.name} ${item.swapName ?? ''} ${KIND_LABELS[item.kind]} ${item.ref} ${item.uses.map((u) => u.where).join(' ')}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** Where a sound is used, short: "Music of Village" or "Music of Village and 2 more places". */
export function usesLine(item: SoundItem): string {
  const [first] = item.uses
  if (!first) return item.standsInFor.length ? `In place of ${item.standsInFor.join(', ')}` : 'Not used'
  const more = item.uses.length - 1
  return `${textOfUse(first)}${more ? ` and ${more} more ${more === 1 ? 'place' : 'places'}` : ''}`
}

export const textOfUse = (use: SoundUse): string => (use.kind === 'code' ? `Code: ${use.file}${use.line ? `, line ${use.line}` : ''}` : use.where)
