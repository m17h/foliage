/**
 * Which pixel document a sprite's image or sheet comes from, so the
 * inspector can offer "Edit pixel art…". Documents export next to
 * themselves under their own name by default (`hero.pixel.json` writes
 * `hero.png` and `hero.sprite.json`); loaded documents are also matched by
 * their actual export settings.
 */
import { resolveDocRelative } from '@shared/pixel/compose'
import { usePixelStore, type PixelState } from '@/store/pixel'

const stemOf = (p: string) => p.split('/').pop()!.replace(/\.sprite\.json$/i, '').replace(/\.[^.]+$/, '')
const folderOf = (p: string) => p.split('/').slice(0, -1).join('/')

export function pixelDocForSprite(sprite: string, state: Pick<PixelState, 'paths' | 'files'>): string | null {
  const path = sprite.replaceAll('\\', '/')
  for (const [docPath, file] of Object.entries(state.files)) {
    const doc = file.doc
    if (doc && (resolveDocRelative(docPath, doc.export.image) === path || resolveDocRelative(docPath, doc.export.sheet) === path)) return docPath
  }
  const folder = folderOf(path)
  const guess = `${folder ? `${folder}/` : ''}${stemOf(path)}.pixel.json`
  return state.paths.includes(guess) ? guess : null
}

export function usePixelDocForSprite(sprite: string | null): string | null {
  return usePixelStore((s) => (sprite ? pixelDocForSprite(sprite, s) : null))
}
