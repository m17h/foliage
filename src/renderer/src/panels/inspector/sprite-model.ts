/**
 * What the sprite inspector shows for a sheet or a layered character,
 * without React: which editor the edit button opens, the animations listed
 * (clips drawn per facing, "walk@up", are one animation), the facings
 * offered, and the clip a facing plays (the game's rule: "walk@<facing>",
 * else its mirror source's, else plain "walk").
 */
import { isRigPath } from '@shared/rig/format'

interface SheetLike<C> {
  animations: Record<string, C>
  directions?: readonly string[]
  mirror?: Record<string, string>
}

/** The edit button: layered characters get their own editor (not the frame editor). */
export function spriteEditAction(path: string): { label: string; rig: boolean } {
  return isRigPath(path) ? { label: 'Edit layered character…', rig: true } : { label: 'Edit frames and animations…', rig: false }
}

/** Facings a sheet offers: drawn ones, then mirrored ones. */
export function sheetDirections(sheet: SheetLike<unknown>): string[] {
  return [...new Set([...(sheet.directions ?? []), ...Object.keys(sheet.mirror ?? {})])]
}

/** Animation names with direction clips folded into one and internal clips ("_rest@down") left out. */
export function animationNames(sheet: SheetLike<unknown>, directions: readonly string[] = sheetDirections(sheet)): string[] {
  const out = new Set<string>()
  for (const key of Object.keys(sheet.animations)) {
    if (key.startsWith('_')) continue
    const at = key.lastIndexOf('@')
    out.add(at > 0 && directions.includes(key.slice(at + 1)) ? key.slice(0, at) : key)
  }
  return [...out]
}

/** The clip an animation plays facing `facing` (none: the plain clip, else any direction's). */
export function directionalClip<C>(sheet: SheetLike<C>, animation: string, facing: string | null | undefined): C | undefined {
  const a = sheet.animations
  if (facing) {
    const own = a[`${animation}@${facing}`]
    if (own) return own
    const source = sheet.mirror?.[facing]
    if (source && a[`${animation}@${source}`]) return a[`${animation}@${source}`]
  }
  return a[animation] ?? Object.entries(a).find(([k]) => k.startsWith(`${animation}@`))?.[1]
}
