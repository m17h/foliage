/** What the person changed on the Sounds page, in words for the AI's next message (store/hand-edits). */
import type { SoundBook } from '@shared/sound/book'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { isSongRef } from '@shared/music/rendered'
import { songValue } from '@shared/music/edit'
import type { SoundDocument, SoundStep } from './store'

const text = (value: unknown): string => (value === undefined ? 'nothing' : JSON.stringify(value))
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function bookChanges(before: SoundBook | null, after: SoundBook | null): string[] {
  const lines: string[] = []
  const swaps = { ...before?.swaps, ...after?.swaps }
  for (const ref of Object.keys(swaps)) {
    const was = before?.swaps[ref]
    const now = after?.swaps[ref]
    if (same(was, now)) continue
    lines.push(!now ? `${ref} plays itself again` : was?.to === now.to ? `volume of the replacement of ${ref} → ${now.volume}` : `${ref} now plays ${now.to} everywhere (the game goes on asking for ${ref}; keep it so)`)
  }
  for (const ref of Object.keys({ ...before?.names, ...after?.names })) if (before?.names[ref] !== after?.names[ref]) lines.push(`${ref} is called ${text(after?.names[ref])}`)
  if (!!before?.creditFree !== !!after?.creditFree) lines.push(after?.creditFree ? 'only instruments that need no credit are wanted in songs' : 'instruments that need a credit are fine again')
  return lines
}

function songChanges(before: SoundDocument, after: SoundDocument): string[] {
  const places = new Set([before, after].flatMap((song) => (Array.isArray(song.hand) ? (song.hand as string[]) : [])))
  return [...places].filter((at) => !same(songValue(before, at), songValue(after, at))).map((at) => `${at} ${text(songValue(before, at))} → ${text(songValue(after, at))}`)
}

/** One line per file, from before the first of these steps to after the last. */
export function soundLines(steps: readonly SoundStep[]): string[] {
  const files = new Map<string, { before: SoundDocument | null; after: SoundDocument | null }>()
  // What the person chose by ear is told in its own words (versions.ts).
  for (const { changes, chosen } of steps) for (const c of chosen ? [] : changes) files.set(c.path, { before: files.get(c.path)?.before ?? c.before, after: c.after })
  return [...files].flatMap(([path, { before, after }]) => {
    if (path === SOUND_BOOK_FILE) {
      const changes = bookChanges(before as unknown as SoundBook | null, after as unknown as SoundBook | null)
      return changes.length ? [`${path} (sounds the user replaced or named): ${changes.join('; ')}`] : []
    }
    const name = text((after ?? before)?.name)
    if (!before || !after) return [`${path} (${name}): ${after ? 'made' : 'deleted'} by hand`]
    if (same(before, after)) return []
    const changes = isSongRef(path) || before.hand || after.hand ? songChanges(before, after) : before.name !== after.name ? [`name ${text(before.name)} → ${name}`] : []
    return [`${path} (${name}, set by hand; keep it): ${changes.join('; ') || 'changed'}`]
  })
}
