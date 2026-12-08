/**
 * The gameplay kit's built-in icons (hearts, coins, keys, gems...), drawn by
 * this code as pixel grids so they need no image files: crisp SVG for the
 * pixel look, the same shapes smoothed for the others. Pure (no DOM).
 */

/** Palette letters used in the grids. */
const COLORS: Record<string, string> = {
  k: '#2a1f3d', // outline
  r: '#e8434f', // red
  R: '#a8243a', // dark red
  p: '#ff9aa6', // pink shine
  y: '#ffd34a', // gold
  Y: '#c98a1c', // dark gold
  w: '#fff6c8', // shine
  b: '#5bc7ff', // blue
  B: '#2f7fd1', // dark blue
  g: '#7ad36b', // green
  G: '#3f9a4a', // dark green
  s: '#c9c3d6', // steel
  S: '#8b84a3', // dark steel
  n: '#9b6a3e', // brown
  N: '#6a4428', // dark brown
  o: '#ff9a3c', // orange
  e: '#4a3f5e', // empty (dark)
  E: '#6f6488', // empty edge
  v: '#b57cff', // violet
  V: '#7a45c9', // dark violet
  c: '#f2e6c4', // parchment
  C: '#cdb98a', // parchment shade
}

const GRIDS: Record<string, string[]> = {
  heart: [
    '.kk...kk.',
    'krrk.krpk',
    'krrrkrrpk',
    'krrrrrrrk',
    'kRrrrrrrk',
    '.kRrrrrk.',
    '..kRrrk..',
    '...kRk...',
    '....k....',
  ],
  heartEmpty: [
    '.kk...kk.',
    'keek.keEk',
    'keeekeeEk',
    'keeeeeeek',
    'keeeeeeek',
    '.keeeeek.',
    '..keeek..',
    '...kek...',
    '....k....',
  ],
  coin: [
    '..kkkkk..',
    '.kyyyywk.',
    'kyyYYywyk',
    'kyYyyYyyk',
    'kyYyyYyyk',
    'kyYyyYyyk',
    'kyyYYyyYk',
    '.kYyyyYk.',
    '..kkkkk..',
  ],
  ring: [
    '..kkkkk..',
    '.kyyyywk.',
    'kyykkkywk',
    'kyk...kyk',
    'kyk...kyk',
    'kyk...kyk',
    'kYykkkyYk',
    '.kYYyYYk.',
    '..kkkkk..',
  ],
  key: [
    '..kkk....',
    '.kyywk...',
    'kyk.kyk..',
    'kyk.kyk..',
    '.kyyyk...',
    '..kyk....',
    '..kyykk..',
    '..kyk....',
    '..kyykk..',
    '...kk....',
  ],
  gem: [
    '..kkkkk..',
    '.kbwbbBk.',
    'kbwbbbbBk',
    'kkkkkkkkk',
    '.kbbbbBk.',
    '..kbbBk..',
    '...kBk...',
    '....k....',
  ],
  star: [
    '....k....',
    '...kyk...',
    '...kyk...',
    'kkkkywkkk',
    '.kyyyyyk.',
    '..kyyyk..',
    '.kyYkYyk.',
    '.kYk.kYk.',
    '.kk...kk.',
  ],
  potion: [
    '...kkk...',
    '...knk...',
    '...kSk...',
    '..kvvwk..',
    '.kvvvvwk.',
    'kvvvvvvVk',
    'kvvvvvvVk',
    '.kVVVVVk.',
    '..kkkkk..',
  ],
  arrow: [
    '......kkk',
    '.....kssk',
    '....ksSk.',
    '...knkk..',
    '..knk....',
    '.knk.....',
    'kgnk.....',
    'kggk.....',
    '.kk......',
  ],
  bomb: [
    '......ko.',
    '.....kok.',
    '...kkkk..',
    '..keEeek.',
    '.keEeeeek',
    '.keeeeeek',
    '.keeeeeek',
    '..keeeek.',
    '...kkkk..',
  ],
  apple: [
    '....kGk..',
    '...kGk...',
    '.kkkkkkk.',
    'krrrrrprk',
    'krrrrrrpk',
    'kRrrrrrrk',
    'kRrrrrrrk',
    '.kRrrrrk.',
    '..kkkkk..',
  ],
  scroll: [
    '.kkkkkkk.',
    'kcccccCck',
    '.kcSSScCk',
    '.kcccccCk',
    '.kcSSScCk',
    '.kcccccCk',
    '.kcSScccCk',
    'kcccccCck',
    '.kkkkkkk.',
  ],
  prompt: [],
  // The game rules' readout: a life (a little hero's head) and the clock.
  life: [
    '..kkkkk..',
    '.kgggggk.',
    'kgwggggGk',
    'kkkkkkkkk',
    '.kckckck.',
    '.kccccCk.',
    '..kcCCk..',
    '.kGgggGk.',
    'kGgggggGk',
  ],
  // The goals: enemies to defeat (a sword) and an exit to reach (a flag).
  sword: [
    '.......kk',
    '......kwk',
    '.....kwSk',
    '....kwSk.',
    '.k.kwSk..',
    '.kykSk...',
    '..kyk....',
    '.knkyk...',
    'knk..k...',
  ],
  flag: [
    '.kk......',
    'kskkkkkk.',
    'ksrrrrrpk',
    'ksrrrrrrk',
    'ksRrrrrk.',
    'ksRRRRk..',
    'kskkkk...',
    'ksk......',
    'kkk......',
  ],
  clock: [
    '...kkk...',
    '..kkkkk..',
    '.kwwwwwk.',
    'kwwwkwwSk',
    'kwwwkwwSk',
    'kwwwkkwSk',
    'kwwwwwwSk',
    '.kSwwwSk.',
    '..kkkkk..',
  ],
}

export const BUILTIN_ICONS = ['heart', 'coin', 'ring', 'key', 'gem', 'star', 'potion', 'arrow', 'bomb', 'apple', 'scroll'] as const
export type BuiltinIcon = (typeof BUILTIN_ICONS)[number]

export function isBuiltinIcon(name: string): name is BuiltinIcon {
  return (BUILTIN_ICONS as readonly string[]).includes(name)
}

/**
 * An icon as SVG markup: one rect per pixel run, crisp edges. `fill`
 * 0..1 draws only that part of a heart (half hearts), the rest empty.
 */
export function iconSvg(name: string, options: { fill?: number; smooth?: boolean } = {}): string {
  const grid = GRIDS[name] ?? GRIDS.star!
  const empty = name === 'heart' ? GRIDS.heartEmpty! : null
  const w = Math.max(...grid.map((r) => r.length))
  const h = grid.length
  const cut = options.fill === undefined ? w : Math.round(w * Math.max(0, Math.min(1, options.fill)))
  const rects: string[] = []
  for (let y = 0; y < h; y++) {
    const row = grid[y]!
    let x = 0
    while (x < w) {
      const ch = (empty && x >= cut ? empty[y]![x] : row[x]) ?? '.'
      if (ch === '.' || !COLORS[ch]) {
        x++
        continue
      }
      let run = 1
      while (x + run < w && ((empty && x + run >= cut) !== (empty && x >= cut) ? false : ((empty && x + run >= cut ? empty[y]![x + run] : row[x + run]) ?? '.') === ch)) run++
      rects.push(`<rect x="${x}" y="${y}" width="${run}" height="1" fill="${COLORS[ch]}"/>`)
      x += run
    }
  }
  const render = options.smooth ? '' : ' shape-rendering="crispEdges"'
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"${render} xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`
}
