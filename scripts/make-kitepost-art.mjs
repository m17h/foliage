/**
 * The cut-paper sky, islands and sprite strips for Kitepost.
 * Run node scripts/make-kitepost-art.mjs to redraw the shipped art.
 * Each sheet stays editable in the copied game. All coordinates are art pixels.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { encodePng } from './lib/png.mjs'

const dir = new URL('../src/demos/kitepost/assets/', import.meta.url)
mkdirSync(dir, { recursive: true })
const ink = '312744', plum = '58405a', rust = '9f4149', red = 'e55442', poppy = 'ff774a'
const peach = 'ffb876', sun = 'ffdf73', paper = 'fff4ce', white = 'fffbe7'
const navy = '26354f', pine = '2a5157', teal = '29767a', jade = '3fa089', mint = '9edb96'
const leaf = '6fa34d', lime = 'b8d453', limeHi = 'e0e57b'
let seed = 643
const rand = (n) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n)
const pick = (colors) => colors[rand(colors.length)]
let img, ox
function begin(width, height) {
  img = { width, height, data: new Uint8Array(width * height * 4) }
  ox = 0
}
function dot(x, y, c) {
  x = Math.round(x) + ox
  y = Math.round(y)
  if (x < 0 || x >= img.width || y < 0 || y >= img.height) return
  const v = parseInt(c, 16), i = (y * img.width + x) * 4
  img.data[i] = v >> 16
  img.data[i + 1] = v >> 8
  img.data[i + 2] = v
  img.data[i + 3] = 255
}
function box(x, y, w, h, c) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dot(x + i, y + j, c)
}
function disc(x, y, rx, ry, c) {
  for (let j = -ry; j <= ry; j++) {
    const r = Math.round(Math.sqrt(1 - (j / ry) ** 2) * rx)
    box(x - r, y + j, r * 2 + 1, 1, c)
  }
}
function line(x, y, u, v, c) {
  const steps = Math.max(Math.abs(x - u), Math.abs(y - v), 1)
  for (let i = 0; i <= steps; i++) dot(x + (u - x) * i / steps, y + (v - y) * i / steps, c)
}
function mix(a, b, f) {
  const channel = (s, n) => parseInt(s.slice(n, n + 2), 16)
  return [0, 2, 4].map(n => Math.round((1 - f) * channel(a, n) + f * channel(b, n)).toString(16).padStart(2, '0')).join('')
}
function save(name, pivot = [0.5, 0], animations, count = 1) {
  const image = name + '.png'
  const doc = { format: 'foliage.sprite', version: 1, image, pixelsPerUnit: 16, filter: 'pixel', pivot }
  if (animations) {
    doc.frames = { type: 'grid', frameWidth: img.width / count, frameHeight: img.height }
    doc.animations = animations
  }
  writeFileSync(new URL(image, dir), encodePng(img))
  writeFileSync(new URL(name + '.sprite.json', dir), JSON.stringify(doc, null, 2) + '\n')
}
const loop = (fps, ...frames) => ({ frames, fps, loop: true })

// A golden sun, above the inversion layer. The sky itself stays still.
begin(640, 320)
const sky = [
  [0, '41608e'], [65, '6ea8c2'], [111, 'ffc4a4'], [148, 'ffe4ae'],
  [193, 'fbac88'], [260, 'bb799d'], [320, '88568a'],
]
for (let y = 0; y < img.height; y++) {
  const i = sky.findIndex(([row]) => row > y)
  const [a, c] = sky[i - 1], [b, d] = sky[i]
  const color = mix(c, d, (y - a) / (b - a))
  for (let x = 0; x < img.width; x++) {
    const r = Math.hypot(x - 373, y - 121)
    dot(x, y, r < 22 ? 'fffbd2' : mix(color, 'ffe392', 0.6 * Math.max(0, 1 - (r - 22) / 75) ** 2))
  }
}
for (const [x, y] of [[255, 120], [265, 116], [432, 97], [441, 93], [447, 99], [173, 94]]) {
  line(x - 3, y - 1, x, y + 1, '986885')
  line(x, y + 1, x + 3, y - 1, '986885')
}
save('sunrise', [0.5, 0.5])

// Strands of cloud and distant flying boats drift independently of the peaks.
function cloud(x, y, w, h, c, shade) {
  disc(x, y, w, 2, shade)
  for (let k = -2; k <= 2; k++) {
    const r = Math.floor((3 - Math.abs(k)) * h / 3)
    disc(x + Math.round(w * k / 3), y - 2, Math.ceil(w / 4), r, c)
  }
  box(x - w, y, 2 * w, 5, shade)
  box(x - w - 4, y - 1, w * 2 + 10, 1, c)
  box(x - w - 8, y + 3, w, 1, c)
  box(x - w + 3, y + 7, w / 2, 1, shade)
}
begin(576, 224)
for (const [x, y, w, h] of [[70, 81, 37, 10], [130, 88, 24, 5], [208, 69, 47, 17], [280, 90, 23, 6], [403, 61, 28, 8], [497, 84, 51, 17], [360, 141, 49, 11], [120, 132, 58, 16]]) {
  cloud(x, y, w, h, 'ffedc4', 'ffcfaf')
}
save('clouds', [0.5, 0.5])

begin(544, 256)
for (const [n, ground, color, shade, highlight] of [
  [13, 153, 'd58d94', 'c47f90', 'fcb794'],
  [9, 174, '9e7492', '87638a', 'cd8c9c'],
  [11, 199, '70618a', '68567f', '96759b'],
]) {
  for (let i = 0; i < n; i++) {
    const x = Math.floor((i + 0.5) * img.width / n), y = ground - 36 - rand(34)
    const w = 8 + rand(12), phase = rand(15)
    for (let j = 0; y + j < img.height; j++) {
      const r = Math.round(w + 0.39 * j + 2 * Math.sin((phase + j) * 0.23))
      const k = Math.round(x + Math.sin(j * 0.09) * 4)
      box(k - r, y + j, r * 2, 1, color)
      box(k - r, y + j, 2 + rand(4), 1, highlight)
      box(k + Math.round(Math.sin(j * 0.11) * 4), y + j, r, 1, shade)
    }
    for (let j = 0; j < 10; j++) {
      const u = x - w + rand(w * 2), v = y - rand(8)
      box(u, v, 2 + rand(5), y - v + 3, color)
      line(u, v, u, y, highlight)
    }
  }
}
save('spires', [0.5, 0.5])

begin(480, 208)
for (const [x, y, r] of [[52, 65, 9], [142, 83, 6], [340, 61, 12], [416, 88, 5]]) {
  const c = r > 8 ? 'aa596a' : 'ac7781'
  disc(x, y, r, r, c)
  disc(x - 1, y, Math.floor(r * 0.65), r, 'f79b72')
  disc(x - 2, y - 2, Math.floor(r * 0.26), r - 2, 'ffe4a4')
  box(x - 1, y - r - 2, 3, 2, c)
  for (const side of [-1, 1]) line(x + side * (r - 1), y + Math.floor(r / 2), x + side * 2, y + r + 6, c)
  box(x - 3, y + r + 5, 7, 3, c)
  box(x - 2, y + r + 4, 4, 1, 'ffc886')
  box(x - 2, y + r + 8, 5, 1, c)
}
save('balloons', [0.5, 0.5])

begin(384, 160)
for (let x = 0; x < img.width; x += 9) {
  const y = Math.round(55 + Math.sin(x * 0.039) * 8 + Math.cos(x * 0.08) * 6)
  disc(x, y + 60, 18, 66, '514770')
  disc(x, y - 5, 11, 5, '67587d')
  const h = rand(21)
  for (let j = 0; j <= h; j++) {
    const dx = Math.floor(j / 5 + (j % 6) / 3)
    box(x - dx, y - h + j - 5, dx * 2 + 1, 1, '67587d')
  }
}
save('valley', [0.5, 0.5])

// Floating islands. The lip is eight pixels down, flush with the top of the collider.
for (const width of [3, 4, 8, 11, 13]) {
  const w = width * 16, h = width > 4 ? 120 : 64
  begin(w, h)
  for (let x = 0; x < w; x += 6) {
    const cx = x + 3
    const end = Math.floor((h - 12) * (0.38 + 0.43 * Math.sin(cx * Math.PI / w))) + rand(14)
    const stratum = pick([plum, '705068', '795465', '66455c'])
    for (let y = 14; y < end; y += 12) {
      const len = Math.min(12, end - y)
      const left = Math.max(0, x - rand(2)), right = Math.min(w - 1, x + 5 + rand(3))
      box(left, y, right - left + 1, len + 2, ink)
      box(left + 1, y, right - left - 1, len, y > 38 ? plum : stratum)
      line(left + 1, y + 1, left + 1, y + len - 1, y > 38 ? stratum : 'a56661')
      if (rand(3) === 0) box(left + 2, y + 1, 2, 3, 'b97460')
    }
  }
  for (let x = 0; x < w; x++) {
    const len = 11 + Math.round(1.6 * Math.sin(x / 8)) + rand(4)
    box(x, 8, 1, len, pine)
    box(x, 8, 1, len - 4, '497844')
    box(x, 8, 1, rand(6) + 3, leaf)
    box(x, 8, 1, 1 + rand(3), lime)
    dot(x, 8, limeHi)
    if (rand(3) === 1) line(x, 8, x - rand(3), 7 - rand(3), lime)
    if (rand(9) === 1) {
      const low = 20 + rand(21)
      line(x, 18, x, low, pine)
      for (let y = 17; y < low; y += 4) {
        disc(x + pick([-1, 1]), y, 1, 1, pick([teal, leaf, jade]))
        dot(x, y - 1, lime)
      }
    }
  }
  for (let x = 4; x < w - 4; x += 3 + rand(18)) {
    const y = 2 + rand(4)
    line(x, 8, x - 1, y, pine)
    disc(x - 1, y, 1, 1, pick([paper, poppy, sun]))
    dot(x - 1, y, rust)
  }
  save('bluff-' + width, [0.5, 1 - 8 / h])
}

function leafTuft(x, y, r) {
  disc(x, y + 2, r, r - 1, pine)
  disc(x, y, r, r - 1, teal)
  disc(x - 1, y - 2, r - 1, r - 3, jade)
  disc(x - 2, y - 4, r - 2, r - 4, leaf)
  for (let i = 0; i < r; i++) {
    const u = x - r + rand(2 * r - 4) + 2, v = y - 5 - rand(r - 3)
    box(u, v, 2 + rand(2), 2, pick([mint, lime, leaf]))
  }
}
begin(72, 72)
for (const [u, v] of [[16, 39], [54, 33], [40, 22], [25, 23]]) leafTuft(u, v, 14)
for (let y = 16; y < 72; y++) {
  const x = Math.floor(31 + 2 * Math.sin(y / 7))
  box(x - 2, y, 9, 1, ink)
  box(x, y, 4, 1, '9a5752')
  dot(x, y, 'cd8057')
  if (y % 4 === 1) dot(x + 1, y, plum)
}
for (const [u, v] of [[12, 30], [49, 21], [21, 16]]) {
  for (let k = 0; k < 4; k++) line(32 + k, 48, u + k, v, k ? plum : 'ba7651')
}
for (const [u, v, r] of [[15, 30, 13], [55, 28, 13], [40, 20, 15], [24, 22, 13]]) {
  leafTuft(u, v, r)
  for (let i = 0; i < 4; i++) {
    const x = u - 8 + rand(15), y = v - 4 + rand(12)
    disc(x, y, 2, 2, pick([poppy, red]))
    dot(x - 1, y - 1, sun)
    dot(x, y - 3, pine)
  }
}
leafTuft(14, 65, 10)
leafTuft(56, 65, 11)
save('tangerine')

begin(52, 26)
for (const [x, y, r] of [[11, 18, 10], [25, 13, 11], [39, 17, 10]]) leafTuft(x, y, r)
save('hedge')

// A postal flag gives the wind a direction.
begin(38 * 4, 50)
for (let i = 0; i < 4; i++) {
  ox = i * 38
  box(4, 3, 3, 47, plum)
  line(4, 3, 4, 49, peach)
  disc(5, 3, 3, 3, rust)
  disc(5, 2, 2, 2, sun)
  for (let x = 0; x < 31; x++) {
    const h = 13 - Math.floor(x * 0.4), y = 11 - Math.floor(h / 2) + Math.round(2 * Math.sin(x * 0.25 + i * Math.PI / 2))
    box(7 + x, y, 1, h + 1, rust)
    box(7 + x, y, 1, h, x < 4 ? sun : red)
    if (x > 8 && x < 16) box(7 + x, y + 2, 1, 4, paper)
  }
}
save('pennant', [0.14, 0], { wave: loop(7, 0, 1, 2, 3) }, 4)

function windowAt(x, y) {
  box(x, y, 10, 14, 'ae6559')
  box(x + 1, y + 1, 8, 12, navy)
  box(x + 2, y + 2, 6, 9, '618891')
  box(x + 3, y + 4, 5, 5, sun)
  line(x + 5, y, x + 5, y + 12, plum)
  line(x, y + 6, x + 8, y + 6, plum)
  box(x - 1, y + 12, 12, 2, rust)
}
function wall(x, y, w, h) {
  box(x, y, w, h, plum)
  box(x + 1, y + 1, w - 2, h - 2, peach)
  box(x + 1, y + 4, Math.floor(w * 0.72), h - 7, paper)
  for (let j = 0; j < h / 2; j++) box(x + rand(w - 6) + 1, y + 3 + rand(h - 7), 4, 1, 'e9a969')
  box(x + 2, y + h - 5, w - 4, 4, 'b17162')
}
function roof(x, y, w, h) {
  for (let j = 0; j < h; j++) {
    const r = Math.floor(j * (w / 2 - 5) / h) + 4
    box(x - r - 2, y + j, 2 * r + 5, 1, plum)
    box(x - r, y + j, 2 * r, 1, j % 5 === 4 ? pine : teal)
    box(x - r, y + j, Math.floor(r * 1.3), 1, j % 5 === 4 ? teal : jade)
    for (let u = x - r + (j % 7); u < x + r; u += 8) dot(u, y + j, teal)
    dot(x - r, y + j, sun)
  }
  box(x - w / 2, y + h, w, 3, pine)
  box(x - w / 2 + 1, y + h, w - 2, 1, mint)
}
function door(x, y) {
  disc(x, y - 18, 8, 7, rust)
  box(x - 8, y - 18, 17, 18, rust)
  box(x - 6, y - 17, 12, 17, red)
  box(x - 4, y - 17, 8, 2, plum)
  dot(x + 4, y - 8, sun)
  box(x - 10, y - 2, 21, 2, plum)
}
begin(92, 85)
wall(8, 37, 76, 48)
wall(62, 15, 10, 21)
box(60, 13, 14, 4, rust)
roof(46, 8, 92, 33)
door(43, 85)
windowAt(16, 53)
windowAt(63, 53)
box(28, 46, 31, 11, rust)
box(29, 47, 29, 9, red)
box(37, 48, 13, 7, paper)
line(37, 48, 43, 52, rust)
line(49, 48, 43, 52, rust)
for (let x = 9; x <= 75; x += 6) box(x, 44, 5, 4, x % 12 < 6 ? poppy : paper)
leafTuft(82, 78, 9)
save('post-office')

begin(64, 103)
wall(9, 49, 46, 54)
wall(16, 26, 32, 30)
roof(32, 6, 50, 18)
roof(32, 38, 64, 17)
windowAt(17, 60)
door(39, 103)
leafTuft(10, 97, 9)
save('mill')

begin(88, 88)
for (const dir of [-1, 1]) {
  for (let i = 0; i < 42; i++) {
    for (let j = -1; j <= (i > 12 ? 7 : 1); j++) {
      const c = j <= 1 ? plum : j === 2 || j === 7 || i % 9 === 0 ? rust : i % 18 < 9 ? poppy : paper
      dot(43 + dir * i, 43 + dir * j, c)
      dot(43 + dir * j, 43 - dir * i, c)
    }
  }
}
disc(43, 43, 6, 6, plum)
disc(43, 43, 4, 4, sun)
disc(43, 43, 2, 2, red)
save('sails', [0.5, 0.5])

begin(78, 129)
for (let j = 0; j < 90; j++) {
  const r = 13 + Math.floor(j / 9)
  const stripe = Math.floor(j / 19) % 2 === 1
  const y = 39 + j
  box(39 - r - 1, y, 2 * r + 3, 1, plum)
  box(39 - r, y, 2 * r, 1, stripe ? rust : 'd39376')
  box(39 - r, y, Math.floor(r * 1.45), 1, stripe ? red : paper)
  box(40 - r, y, 3, 1, stripe ? poppy : white)
}
box(25, 14, 28, 24, pine)
box(27, 19, 24, 15, sun)
for (const x of [32, 44]) box(x, 18, 2, 18, rust)
disc(39, 26, 5, 5, white)
roof(39, 3, 38, 12)
box(18, 36, 42, 5, pine)
box(18, 36, 42, 1, mint)
for (let i = 18; i < 62; i += 7) line(i, 28, i, 36, pine)
line(18, 28, 60, 28, pine)
windowAt(35, 47)
windowAt(30, 83)
door(40, 129)
leafTuft(18, 122, 9)
leafTuft(58, 122, 10)
save('beacon')

// Stop flags rise on delivery. A cream letter bobs over the next box.
begin(64, 36)
for (let done = 0; done <= 1; done++) {
  ox = done * 32
  box(13, 21, 6, 15, ink)
  box(14, 21, 2, 15, 'b4765b')
  box(10, 33, 12, 3, plum)
  disc(16, 15, 10, 8, ink)
  box(6, 15, 21, 12, ink)
  disc(16, 15, 9, 7, done ? teal : red)
  box(7, 15, 19, 10, done ? teal : red)
  box(7, 22, 19, 3, done ? pine : rust)
  box(8, 13, 2, 9, done ? mint : poppy)
  box(10, 13, 12, 3, ink)
  box(10, 12, 12, 1, paper)
  box(24, done ? 1 : 15, 2, done ? 19 : 8, ink)
  box(25, done ? 1 : 15, 7, 5, ink)
  box(25, done ? 2 : 16, 6, 3, sun)
  for (let d = 0; d < 2; d++) {
    if (done) {
      line(13, 19 + d, 15, 21 + d, paper)
      line(15, 21 + d, 19, 17 + d, paper)
    } else box(13, 18 + d, 6, 1, paper)
  }
}
save('postbox', [0.5, 0], { waiting: loop(1, 0), delivered: loop(1, 1) }, 2)

begin(96, 20)
for (let i = 0; i < 4; i++) {
  ox = 24 * i
  const y = [3, 1, 0, 1][i]
  box(2, y, 20, 13, rust)
  box(3, y + 1, 18, 11, paper)
  line(3, y + 1, 11, y + 7, rust)
  line(20, y + 1, 12, y + 7, rust)
  disc(12, y + 7, 2, 2, red)
  for (let j = 0; j < 3; j++) box(9 + j, y + 14 + j, 6 - 2 * j, 1, ink)
}
save('letter', [0.5, 0], { hover: loop(4, 0, 1, 2, 3) }, 4)

begin(80, 20)
for (let i = 0; i < 4; i++) {
  ox = i * 20
  const y = [2, 1, 0, 1][i]
  box(4, y + 2, 12, 14, rust)
  for (let j = 0; j < 4; j++) {
    box(3, y + 2 + 4 * j, 14, 2, rust)
    box(5 + 3 * j, y + 1, 2, 16, rust)
  }
  box(5, y + 3, 10, 12, paper)
  box(6, y + 4, 8, 10, sun)
  disc(10, y + 8, 3, 3, poppy)
  line(6, y + 12, 13, y + 12, rust)
  dot(8, y + 7, white)
  const x = [3, 16, 16, 3][i], v = i % 2 ? 3 : 14
  line(x - 1, v, x + 1, v, white)
  line(x, v - 2, x, v + 2, white)
}
save('stamp', [0.5, 0.5], { shine: loop(5, 0, 1, 2, 3) }, 4)

// A cap with brass goggles, a long flying scarf and an envelope satchel.
begin(32 * 14, 32)
for (let i = 0; i < 14; i++) {
  ox = 32 * i
  const run = i >= 4 && i <= 11, air = i > 11
  const f = i - 4
  const lift = run ? (f % 4 === 1 ? 2 : 1) : air ? 3 : (i === 1 ? 1 : 0)
  const x = 16 + (run ? 2 : 0), y = 16 - lift
  for (const side of [-1, 1]) {
    const span = air ? (i === 12 ? 6 : -4) : run ? [4, 6, 4, 0, -4, -6, -4, 0][f] : 3
    const u = 16 + span * side, v = air ? side * 2 + 26 : 30 - lift - (run && span * side < 0 ? 2 : 0)
    for (let k = -2; k <= 1; k++) line(x + k, y + 6, u + k, v, k === -2 ? ink : navy)
    box(u - 2, v - 2, 6, 4, ink)
    box(u - 1, v - 2, 4, 2, side === 1 ? poppy : rust)
    box(u - 1, v + 1, 5, 1, plum)
  }
  // The scarf tail swings further when running or falling.
  const tail = air || run ? 16 : 12
  for (let k = 0; k < tail; k++) {
    const wave = Math.round(Math.sin(i * 1.55 + k / 3) * k / 9)
    const v = y - 1 + wave + Math.round((air ? i === 13 ? -0.59 : 0.3 : run ? 0.05 : 0.56) * k)
    box(x - k, v - 1, 1, 5, rust)
    box(x - k, v - 1, 1, 3, k === tail - 3 ? sun : red)
  }
  box(x - 6, y - 1, 11, 10, ink)
  box(x - 5, y, 9, 8, teal)
  box(x - 3, y + 1, 7, 6, jade)
  line(x + 3, y, x - 5, y + 6, rust)
  box(x - 8, y + 3, 8, 7, ink)
  box(x - 7, y + 4, 6, 5, peach)
  box(x - 7, y + 6, 6, 1, rust)
  dot(x - 5, y + 6, sun)
  const arm = run ? Math.round(Math.sin(f * 0.79) * 3) : 0
  box(x + 2 + arm, y + 2, 5, 5, ink)
  box(x + 3 + arm, y + 2, 3, 4, paper)
  box(x - 6, y - 2, 12, 4, rust)
  box(x - 5, y - 2, 11, 3, red)
  line(x - 3, y, x + 3, y, poppy)
  disc(x, y - 7, 7, 6, ink)
  disc(x + 2, y - 6, 5, 4, 'd98a5a')
  box(x, y - 7, 6, 5, peach)
  box(x + 6, y - 5, 2, 2, peach)
  box(x + 4, y - 7, 2, i === 3 ? 1 : 3, ink)
  dot(x + 1, y - 4, red)
  disc(x - 4, y - 4, 2, 2, plum)
  disc(x - 1, y - 10, 7, 5, ink)
  disc(x - 1, y - 10, 6, 4, teal)
  box(x - 4, y - 13, 7, 2, jade)
  box(x - 7, y - 10, 15, 3, ink)
  box(x - 5, y - 10, 14, 2, teal)
  box(x + 2, y - 10, 6, 1, mint)
  for (const u of [-4, 2]) {
    disc(x + u, y - 11, 3, 3, ink)
    disc(x + u, y - 11, 2, 2, sun)
    disc(x + u, y - 11, 1, 1, teal)
    dot(x + u - 1, y - 12, white)
  }
}
save('pip', [0.5, 0], {
  idle: loop(4, 0, 1, 1, 2, 0, 1, 2, 3),
  run: loop(14, 4, 5, 6, 7, 8, 9, 10, 11),
  jump: loop(1, 12), fall: loop(1, 13),
}, 14)
