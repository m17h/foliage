/**
 * The gameplay kit's built-in icons (hearts, coins, keys, gems...), drawn by
 * this code so they need no image files: pixel grids (crisp SVG) for the
 * pixel look, smooth vector drawings of the same things for the clean and
 * storybook looks. Pure (no DOM).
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

const HEART = 'M12 20.6c-.3 0-.6-.1-.8-.3C8.6 18.2 2.6 13.7 2.6 8.9 2.6 6 4.8 3.8 7.5 3.8c1.9 0 3.5 1 4.5 2.5 1-1.5 2.6-2.5 4.5-2.5 2.7 0 4.9 2.2 4.9 5.1 0 4.8-6 9.3-8.6 11.4-.2.2-.5.3-.8.3z'
const STAR = 'M12 2.6l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.1l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z'

/** Smooth drawings (24 × 24) for the clean and storybook looks, in the pixel icons' colors. */
const SMOOTH: Record<string, string> = {
  heart: `<path d="${HEART}" fill="#e8434f" stroke="#8c1d31" stroke-width="1.4" stroke-linejoin="round"/><path d="M6.4 7.2c.6-1 1.7-1.5 2.7-1.2" fill="none" stroke="#ffb3bc" stroke-width="1.6" stroke-linecap="round"/>`,
  heartEmpty: `<path d="${HEART}" fill="#4a3f5e" fill-opacity="0.85" stroke="#2a1f3d" stroke-width="1.4" stroke-linejoin="round"/>`,
  coin: `<circle cx="12" cy="12" r="9" fill="#ffd34a" stroke="#b57718" stroke-width="1.5"/><circle cx="12" cy="12" r="5.6" fill="none" stroke="#e0a22a" stroke-width="1.4"/><path d="M8.2 7.6c1-1 2.3-1.5 3.6-1.5" fill="none" stroke="#fff6c8" stroke-width="1.5" stroke-linecap="round"/>`,
  ring: `<circle cx="12" cy="13" r="7" fill="none" stroke="#b57718" stroke-width="4.2"/><circle cx="12" cy="13" r="7" fill="none" stroke="#ffd34a" stroke-width="2.6"/><path d="M7.6 9.6c.9-1.1 2.3-1.8 3.8-1.9" fill="none" stroke="#fff6c8" stroke-width="1.3" stroke-linecap="round"/><path d="M12 2.2l1.1 1.9 1.9 1.1-1.9 1.1L12 8.2l-1.1-1.9L9 5.2l1.9-1.1z" fill="#fff6c8"/>`,
  key: `<circle cx="7.5" cy="9" r="4.4" fill="none" stroke="#b57718" stroke-width="3.6"/><circle cx="7.5" cy="9" r="4.4" fill="none" stroke="#ffd34a" stroke-width="2"/><path d="M11.4 11.6l8.4 8.4M16.4 16.6l2.2-2.2M18.6 18.8l2-2" fill="none" stroke="#b57718" stroke-width="3.4" stroke-linecap="round"/><path d="M11.4 11.6l8.4 8.4M16.4 16.6l2.2-2.2M18.6 18.8l2-2" fill="none" stroke="#ffd34a" stroke-width="1.8" stroke-linecap="round"/>`,
  gem: `<path d="M7 4h10l4.5 5.5L12 21 2.5 9.5z" fill="#5bc7ff" stroke="#1f5f9e" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.5 9.5h19M9 4l-2 5.5L12 21l5-11.5L15 4" fill="none" stroke="#2f7fd1" stroke-width="1" stroke-linejoin="round"/><path d="M7 9.5L9 4h3z" fill="#c8eeff"/>`,
  star: `<path d="${STAR}" fill="#ffd34a" stroke="#b57718" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 6.4l1.5 3" fill="none" stroke="#fff6c8" stroke-width="1.4" stroke-linecap="round"/>`,
  potion: `<path d="M9.5 3h5v2.2h-.8v3.2a7 7 0 1 1-3.4 0V5.2h-.8z" fill="#ede7f6" fill-opacity="0.35" stroke="#4b2a7a" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.6 14.2a6.4 6.4 0 0 0 12.8 0z" fill="#b57cff"/><circle cx="12" cy="14.8" r="6.4" fill="none" stroke="#4b2a7a" stroke-width="1.3"/><rect x="9.3" y="1.8" width="5.4" height="2.6" rx="0.8" fill="#9b6a3e" stroke="#6a4428" stroke-width="0.9"/><path d="M8.4 11.2c.7-.9 1.6-1.4 2.6-1.5" fill="none" stroke="#fff" stroke-opacity="0.8" stroke-width="1.2" stroke-linecap="round"/>`,
  arrow: `<path d="M4 20L18.5 5.5" stroke="#9b6a3e" stroke-width="2" stroke-linecap="round"/><path d="M20.8 3.2l-1.1 6-4.9-4.9z" fill="#c9c3d6" stroke="#5c5670" stroke-width="1" stroke-linejoin="round"/><path d="M4 20l-.6-4.2L6 18.4zM4 20l4.2.6L5.6 18z" fill="#e8434f" stroke="#8c1d31" stroke-width="0.8" stroke-linejoin="round"/>`,
  bomb: `<circle cx="10.5" cy="14" r="7.2" fill="#3a3350" stroke="#1d1729" stroke-width="1.3"/><path d="M14.6 8.6l2-2" stroke="#8b84a3" stroke-width="2.4" stroke-linecap="round"/><path d="M16.8 6.2c1-1.8 2.6-2 3.6-1.2" fill="none" stroke="#9b6a3e" stroke-width="1.3" stroke-linecap="round"/><path d="M20.6 2.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="#ffd34a"/><path d="M6.6 11.4c.6-1.2 1.6-2 2.8-2.3" fill="none" stroke="#8b84a3" stroke-width="1.3" stroke-linecap="round"/>`,
  apple: `<path d="M12 7.6c-1.6-1-5.8-1.6-7.2 2.2-1.4 3.8 1.2 10.4 4.4 10.4 1.2 0 1.8-.6 2.8-.6s1.6.6 2.8.6c3.2 0 5.8-6.6 4.4-10.4-1.4-3.8-5.6-3.2-7.2-2.2z" fill="#e8434f" stroke="#8c1d31" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 7.6c0-1.8.4-3.2 1.4-4.2" fill="none" stroke="#6a4428" stroke-width="1.5" stroke-linecap="round"/><path d="M13.2 5.4c1.2-1.8 3.4-2 4.6-1.4-.6 1.6-2.6 2.6-4.6 1.4z" fill="#7ad36b" stroke="#3f9a4a" stroke-width="0.9"/><path d="M6.6 11c.3-1.2 1-2 1.9-2.3" fill="none" stroke="#ffb3bc" stroke-width="1.3" stroke-linecap="round"/>`,
  scroll: `<path d="M6 5h11.5a2.5 2.5 0 0 1 0 5H17v7.5a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1 0-5h1z" fill="#f2e6c4" stroke="#8a7346" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 9h5M9 12h5M9 15h3" stroke="#b39b66" stroke-width="1.2" stroke-linecap="round"/>`,
  life: `<circle cx="12" cy="8.2" r="4.6" fill="#f2e6c4" stroke="#2a1f3d" stroke-width="1.3"/><path d="M7.3 7.4C7.6 4.6 9.6 3.2 12 3.2s4.4 1.4 4.7 4.2z" fill="#7ad36b" stroke="#2a1f3d" stroke-width="1.3" stroke-linejoin="round"/><path d="M4.6 21c.4-4 3.4-6.4 7.4-6.4s7 2.4 7.4 6.4z" fill="#7ad36b" stroke="#2a1f3d" stroke-width="1.3" stroke-linejoin="round"/>`,
  sword: `<path d="M20.5 3.5l-1 4.5L9.6 17.9l-3.5-3.5L16 4.5z" fill="#e6e1ef" stroke="#5c5670" stroke-width="1.2" stroke-linejoin="round"/><path d="M5 13l6 6M3.2 20.8l3.6-3.6" stroke="#9b6a3e" stroke-width="2.2" stroke-linecap="round"/><path d="M5 13l6 6" stroke="#ffd34a" stroke-width="2.2" stroke-linecap="round"/>`,
  flag: `<path d="M5 2.8v18.4" stroke="#8b84a3" stroke-width="2" stroke-linecap="round"/><path d="M6 4h12.5l-2.6 4 2.6 4H6z" fill="#e8434f" stroke="#8c1d31" stroke-width="1.2" stroke-linejoin="round"/>`,
  clock: `<circle cx="12" cy="12" r="8.8" fill="#fff6e6" stroke="#2a1f3d" stroke-width="1.5"/><path d="M12 7v5l3.2 2" fill="none" stroke="#2a1f3d" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
}

/** A smooth icon (24 × 24); `fill` 0..1 draws that part of a heart, the rest empty. */
function smoothSvg(name: string, fill: number | undefined): string {
  const art = SMOOTH[name] ?? SMOOTH.star!
  let body = art
  if (name === 'heart' && fill !== undefined && fill < 1) {
    // The empty heart, with the filled part over it (a nested svg clips to its own width).
    const width = Math.max(0, Math.min(24, Math.round(24 * fill * 100) / 100))
    body = `${SMOOTH.heartEmpty}${width > 0 ? `<svg x="0" y="0" width="${width}" height="24">${art}</svg>` : ''}`
  }
  return `<svg viewBox="0 0 24 24" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">${body}</svg>`
}

/**
 * An icon as SVG markup: the pixel look's grid (one rect per pixel run, crisp edges), or with `smooth`
 * a vector drawing of the same thing. `fill` 0..1 draws only that part of a heart (half hearts), the
 * rest empty.
 */
export function iconSvg(name: string, options: { fill?: number; smooth?: boolean } = {}): string {
  if (options.smooth) return smoothSvg(name, options.fill)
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
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`
}
