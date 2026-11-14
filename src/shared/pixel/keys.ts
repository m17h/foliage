/** Text-grid characters and palette keys (kept free of heavy imports: the paint sandbox bundles this). */

/** Characters that mean something in text grids and are never palette keys. */
export const GRID_TRANSPARENT = '.'
export const GRID_KEEP = '~'
const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#@$%&*+=-:;!?<>^/|()[]{}'

/** Assigns unique grid keys: keeps valid ones, then the name's first letter, other letters, then spare characters. */
export function assignKeys(colors: { name: string; key?: string }[]): string[] {
  const used = new Set<string>([GRID_TRANSPARENT, GRID_KEEP])
  const out: (string | null)[] = colors.map(() => null)
  colors.forEach((c, i) => {
    const k = c.key
    if (k && [...k].length === 1 && k.trim() && !used.has(k)) {
      out[i] = k
      used.add(k)
    }
  })
  colors.forEach((c, i) => {
    if (out[i]) return
    const letters = c.name.replace(/[^A-Za-z0-9]/g, '')
    const candidates = [...letters.slice(0, 1).toLowerCase(), ...letters.slice(0, 1).toUpperCase(), ...letters.toLowerCase(), ...KEY_CHARS]
    const pick = candidates.find((ch) => !used.has(ch))
    out[i] = pick ?? '?'
    used.add(out[i]!)
  })
  return out as string[]
}

