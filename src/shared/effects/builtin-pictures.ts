/**
 * Built-in particle pictures (`render.picture.file: "builtin:sparkle"`):
 * small hand-drawn pixel art that ships inside the engine, like the engine's
 * shapes, so built-in effects can use real pixel art and exported games need
 * no files for it. Each is drawn in grays (white the hottest or lightest) to
 * be tinted by the part's colors over life (`tint: true`), so recoloring and
 * palettes work on it as on engine shapes.
 *
 * Pictures are written as text grids, one string per row, so they stay
 * readable and editable here. Silhouettes drawn with `x` are shaded by
 * `shadeSilhouette` (light from the top left, a darker rim at the bottom
 * right), the way a pixel artist shades a round puff. A person who wants
 * one of their own makes a copy in the project ("Edit a copy…" by the
 * Picture row): `builtinPictureDoc` turns it into a pixel art document.
 */
import type { RgbaImage } from '../pixel/png'
import { createPixelDoc, type PixelDoc } from '../pixel/format'

export const BUILTIN_PICTURE_PREFIX = 'builtin:'

/** The gray tones of built-in pictures (tinted by the colors over life). */
const TONES: Record<string, string> = {
  '#': '#ffffff',
  o: '#d4d4d4',
  '+': '#9c9c9c',
  '-': '#626262',
}

export interface BuiltinPicture {
  /** `builtin:<name>`. */
  name: string
  label: string
  description: string
  /** Frames, each a list of rows (`.` see-through, `#`/`o`/`+`/`-` light to dark; `x` a silhouette shaded automatically). */
  frames: readonly (readonly string[])[]
  /** Milliseconds a frame shows when played at its own speed (play fps). */
  frameMs: number
}

const sparkle: BuiltinPicture = {
  name: 'sparkle',
  label: 'Sparkle',
  description: 'A four-point twinkle that pops, holds and shrinks to a dot over its life: pickups, shine, magic.',
  frameMs: 70,
  frames: [
    ['.......', '.......', '...+...', '..+#+..', '...+...', '.......', '.......'],
    ['...+...', '...o...', '...#...', '+o###o+', '...#...', '...o...', '...+...'],
    ['...+...', '...o...', '...#...', '+o###o+', '...#...', '...o...', '...+...'],
    ['.......', '...+...', '...o...', '.+o#o+.', '...o...', '...+...', '.......'],
    ['.......', '.......', '...+...', '..+o+..', '...+...', '.......', '.......'],
    ['.......', '.......', '.......', '...o...', '.......', '.......', '.......'],
  ],
}

const sparkleSmall: BuiltinPicture = {
  name: 'sparkle-small',
  label: 'Small sparkle',
  description: 'A small four-point twinkle, for second glints and fine shine next to the sparkle.',
  frameMs: 70,
  frames: [
    ['.....', '.....', '..o..', '.....', '.....'],
    ['.....', '..+..', '.+#+.', '..+..', '.....'],
    ['..+..', '..o..', '+o#o+', '..o..', '..+..'],
    ['..+..', '..o..', '+o#o+', '..o..', '..+..'],
    ['.....', '..+..', '.+o+.', '..+..', '.....'],
    ['.....', '.....', '..+..', '.....', '.....'],
  ],
}

const star: BuiltinPicture = {
  name: 'star',
  label: 'Star',
  description: 'A chunky five-point star with a bright middle: level-ups, rewards, stunned.',
  frameMs: 100,
  frames: [
    [
      '....#....',
      '...o#o...',
      '...###...',
      '+o#####o+',
      '.+o###o+.',
      '..o###o..',
      '..o#o#o..',
      '.o#+.+#o.',
      '.++...++.',
    ],
  ],
}

const plus: BuiltinPicture = {
  name: 'plus',
  label: 'Plus',
  description: 'A plus with a dark rim that reads on light and dark ground: healing, bonuses.',
  frameMs: 100,
  frames: [['..---..', '..-#-..', '---#---', '-###oo-', '---o---', '..-o-..', '..---..']],
}

/** A round puff that grows, opens up and breaks into blobs and specks (shaded silhouettes). */
const puff: BuiltinPicture = {
  name: 'puff',
  label: 'Puff',
  description: 'A round cloud that swells, opens and breaks into blobs and specks instead of fading: defeats, poofs, dust.',
  frameMs: 90,
  frames: [
    [
      '............',
      '............',
      '............',
      '.....xxx....',
      '...xxxxxxx..',
      '..xxxxxxxx..',
      '..xxxxxxxxx.',
      '..xxxxxxxxx.',
      '...xxxxxxx..',
      '....xxxxx...',
      '............',
      '............',
    ],
    [
      '............',
      '....xxx.....',
      '..xxxxxxxx..',
      '.xxxxxxxxxx.',
      '.xxxxxxxxxxx',
      'xxxxxxxxxxxx',
      'xxxxxxxxxxxx',
      '.xxxxxxxxxx.',
      '.xxxxxxxxxx.',
      '..xxx..xxx..',
      '............',
      '............',
    ],
    [
      '....xxx.....',
      '..xxxxx.xx..',
      '.xxxx..xxxx.',
      '.xxx....xxx.',
      'xxx......xxx',
      'xxx.......xx',
      '.xx......xxx',
      '.xxx....xxx.',
      '..xxxx.xxxx.',
      '...xxx..xx..',
      '............',
      '............',
    ],
    [
      '...xx.......',
      '..xxxx..xx..',
      '..xxx..xxxx.',
      '.........xx.',
      'xx..........',
      'xxx.........',
      '.x.......xx.',
      '........xxx.',
      '...xx...xx..',
      '..xxx.......',
      '...x........',
      '............',
    ],
    [
      '............',
      '...x........',
      '.........x..',
      '............',
      '............',
      'x...........',
      '............',
      '..........x.',
      '............',
      '....x.......',
      '............',
      '............',
    ],
  ],
}

/** A small dust cloud for feet: jumps, landings, skids. */
const dust: BuiltinPicture = {
  name: 'dust',
  label: 'Dust',
  description: 'A small dust cloud that puffs up and breaks apart: jumps, landings, skids.',
  frameMs: 90,
  frames: [
    ['........', '........', '..xxx...', '.xxxxx..', '.xxxxxx.', '..xxxx..', '........', '........'],
    ['........', '..xxx...', '.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', '.xxxxxx.', '........', '........'],
    ['..xx....', '.xxx.xx.', 'xx....xx', 'x......x', 'xx....xx', '.xx..xx.', '........', '........'],
    ['.x......', '......x.', '........', 'x.......', '.......x', '..x.....', '........', '........'],
  ],
}

/** A hit: a white impact star, held, then spikes flying apart. */
const hit: BuiltinPicture = {
  name: 'hit',
  label: 'Hit',
  description: 'A spiky impact star that bursts, holds a moment and flies apart into spikes: hits and blows.',
  frameMs: 60,
  frames: [
    [
      '.......+.......',
      '.......o.......',
      '..+....o....+..',
      '...o...#...o...',
      '....o.###.o....',
      '.....#####.....',
      '....#######....',
      '+oo#########oo+',
      '....#######....',
      '.....#####.....',
      '....o.###.o....',
      '...o...#...o...',
      '..+....o....+..',
      '.......o.......',
      '.......+.......',
    ],
    [
      '.......o.......',
      '.......#.......',
      '..o....#....o..',
      '...#..o#o..#...',
      '....#.###.#....',
      '.....##o##.....',
      '....##o.o##....',
      'o####.....####o',
      '....##o.o##....',
      '.....##o##.....',
      '....#.###.#....',
      '...#..o#o..#...',
      '..o....#....o..',
      '.......#.......',
      '.......o.......',
    ],
    [
      '.......o.......',
      '.+.....#.....+.',
      '..#....o....#..',
      '...o.......o...',
      '...............',
      '...............',
      '...............',
      'o#o.........o#o',
      '...............',
      '...............',
      '...............',
      '...o.......o...',
      '..#....o....#..',
      '.+.....#.....+.',
      '.......o.......',
    ],
    [
      '.......+.......',
      '...............',
      '.+...........+.',
      '...............',
      '...............',
      '...............',
      '...............',
      '+.............+',
      '...............',
      '...............',
      '...............',
      '...............',
      '.+...........+.',
      '...............',
      '.......+.......',
    ],
  ],
}

/** A heart with a dark rim that pops in, holds and shrinks back: health pickups, love, charm. */
const heart: BuiltinPicture = {
  name: 'heart',
  label: 'Heart',
  description: 'A heart with a dark rim that pops in, holds and shrinks back: health pickups, love, charm.',
  frameMs: 90,
  frames: [
    ['.........', '.........', '..--.--..', '.-#o-oo-.', '.-ooooo-.', '..-oo+-..', '...-+-...', '....-....'],
    ['.--...--.', '-##o-ooo-', '-#ooooo+-', '-oooooo+-', '.-oooo+-.', '..-oo+-..', '...-+-...', '....-....'],
    ['.--...--.', '-##o-ooo-', '-#ooooo+-', '-oooooo+-', '.-oooo+-.', '..-oo+-..', '...-+-...', '....-....'],
    ['.--...--.', '-##o-ooo-', '-#ooooo+-', '-oooooo+-', '.-oooo+-.', '..-oo+-..', '...-+-...', '....-....'],
    ['.--...--.', '-##o-ooo-', '-#ooooo+-', '-oooooo+-', '.-oooo+-.', '..-oo+-..', '...-+-...', '....-....'],
    ['.........', '.........', '..--.--..', '.-#o-oo-.', '.-ooooo-.', '..-oo+-..', '...-+-...', '....-....'],
  ],
}

/** A round bubble with a glint that wobbles up and pops into four specks at the end of its life. */
const bubble: BuiltinPicture = {
  name: 'bubble',
  label: 'Bubble',
  description: 'A hollow bubble with a glint that pops into specks at the end: underwater, potions, swamps, soap.',
  frameMs: 120,
  frames: [
    ['.oo.', 'o#.o', 'o..+', '.++.'],
    ['.oo.', 'o#.o', 'o..+', '.++.'],
    ['.oo.', 'o#.o', 'o..+', '.++.'],
    ['.oo.', 'o#.o', 'o..+', '.++.'],
    ['.oo.', 'o#.o', 'o..+', '.++.'],
    ['o..o', '....', '....', 'o..+'],
  ],
}

/** A small falling drop of water, light at the top left. */
const drop: BuiltinPicture = {
  name: 'drop',
  label: 'Drop',
  description: 'A small drop of water with a highlight and a dark rim: drips, rain, splashes, sweat.',
  frameMs: 100,
  frames: [['.o.', '.#.', 'o#+', '#o-', '.-.']],
}

/** An arrow pointing up with a dark rim: stat boosts (turned upside down: stat drops). */
const arrow: BuiltinPicture = {
  name: 'arrow',
  label: 'Arrow',
  description: 'A chunky arrow pointing up with a dark rim: buffs and stat boosts; turned over, debuffs.',
  frameMs: 100,
  frames: [['...-...', '..-#-..', '.-#oo-.', '-#oooo-', '--#o+--', '.-#o+-.', '.-#o+-.', '.-----.']],
}

/** Glowing glyphs, one per frame: play them `random` so each particle shows its own rune. */
const rune: BuiltinPicture = {
  name: 'rune',
  label: 'Runes',
  description: 'Six glowing rune glyphs, one per frame (play random): summoning circles, spells, curses, wards.',
  frameMs: 100,
  frames: [
    ['.#...', '.#.#.', '.##..', '.#.#.', '.##..', '.#...', '.#...'],
    ['#.#.#', '.###.', '..#..', '..#..', '..#..', '..o..', '..#..'],
    ['..#..', '.#.#.', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
    ['###..', '#..#.', '###..', '#.#..', '#..#.', '#...#', '#....'],
    ['...#.', '..#..', '.#...', '..#..', '...#.', '..#..', '.#...'],
    ['..#..', '.###.', '#.#.#', '..#..', '..o..', '..#..', '.###.'],
  ],
}

export const BUILTIN_PICTURES: readonly BuiltinPicture[] = [sparkle, sparkleSmall, star, plus, puff, dust, hit, heart, bubble, drop, arrow, rune]

export const BUILTIN_PICTURE_NAMES: readonly string[] = BUILTIN_PICTURES.map((p) => p.name)

/** A built-in picture reference (`builtin:sparkle`). */
export function isBuiltinPicture(file: string): boolean {
  return file.startsWith(BUILTIN_PICTURE_PREFIX)
}

export function builtinPicture(file: string): BuiltinPicture | null {
  const name = isBuiltinPicture(file) ? file.slice(BUILTIN_PICTURE_PREFIX.length) : file
  return BUILTIN_PICTURES.find((p) => p.name === name) ?? null
}

/**
 * Shades a silhouette (`x`) like a lit round shape: light where the top or left is open, a dark rim
 * where the bottom or right is open, a shade just inside it, the body in between.
 */
export function shadeSilhouette(rows: readonly string[]): string[] {
  const at = (x: number, y: number) => (rows[y]?.[x] ?? '.') !== '.'
  return rows.map((row, y) =>
    [...row]
      .map((c, x) => {
        if (c !== 'x') return c
        // A lone speck (a cloud's last bits) stays light, not a dark dot.
        if (!at(x, y + 1) && !at(x + 1, y) && !at(x, y - 1) && !at(x - 1, y)) return 'o'
        if (!at(x, y + 1) || !at(x + 1, y)) return '-'
        if (!at(x, y - 1) || !at(x - 1, y)) return '#'
        if (!at(x + 1, y + 1) || !at(x, y + 2) || !at(x + 2, y)) return '+'
        return 'o'
      })
      .join(''),
  )
}

/** The picture's frames as images (RGBA), each the size of the first. */
export function builtinPictureFrames(picture: BuiltinPicture): { frames: RgbaImage[]; width: number; height: number; fps: number | null } {
  const height = picture.frames[0]!.length
  const width = picture.frames[0]![0]!.length
  const frames = picture.frames.map((rows) => {
    const shaded = shadeSilhouette(rows)
    const data = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const hex = TONES[shaded[y]?.[x] ?? '.']
        if (!hex) continue
        const n = parseInt(hex.slice(1), 16)
        const o = (y * width + x) * 4
        data[o] = (n >> 16) & 255
        data[o + 1] = (n >> 8) & 255
        data[o + 2] = n & 255
        data[o + 3] = 255
      }
    }
    return { width, height, data }
  })
  return { frames, width, height, fps: frames.length > 1 ? 1000 / picture.frameMs : null }
}

/** The picture as a pixel art document, for an editable copy in the project. */
export function builtinPictureDoc(picture: BuiltinPicture): PixelDoc {
  const tones = Object.entries(TONES)
  const doc = createPixelDoc({
    width: picture.frames[0]![0]!.length,
    height: picture.frames[0]!.length,
    palette: tones.map(([, color], i) => ({ name: ['white', 'light', 'mid', 'dark'][i] ?? `tone ${i + 1}`, color })),
    frames: picture.frames.length,
    frameDuration: picture.frameMs,
    base: picture.name,
    pivot: [0.5, 0.5],
  })
  const layer = doc.layers[0]!.id
  doc.cels[layer] = picture.frames.map((rows) => {
    const shaded = shadeSilhouette(rows)
    const cel = new Uint8Array(doc.width * doc.height)
    shaded.forEach((row, y) => [...row].forEach((c, x) => (cel[y * doc.width + x] = tones.findIndex(([key]) => key === c) + 1)))
    return cel
  })
  doc.export = { ...doc.export, enabled: false }
  doc.notes = `${picture.description} Drawn in grays to be tinted by the effect's colors (picture tint on).`
  return doc
}
