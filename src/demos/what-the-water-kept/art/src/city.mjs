// The drowned city: every building, street and cave the submarine meets. 64 px = 1 m.
import { Painting, C, PI, rect, ell, curve, archPts, wob, ramp, rgba, mix, lerp, fbm, clamp, rot, toPath } from './paint.mjs'
export const M = 64
const sheet = (px = 0, py = 1) => ({ pixelsPerUnit: M, pivot: [px, py] }) // pivot top-left: place by the corner
const only = process.argv[2]
const want = n => !only || only.split(',').some(o => n.startsWith(o))
const GLOW = '#a6efd2'

// ---- building vocabulary
function bricks(p, x, y, w, h, R = C.roof, s = 1) { // brickwork showing through fallen plaster
  const blob = curve(Array.from({ length: 9 }, (_, i) => { const a = i / 9 * PI * 2; return [x + w / 2 + Math.cos(a) * w / 2 * p.r.r(0.7, 1), y + h / 2 + Math.sin(a) * h / 2 * p.r.r(0.7, 1)] }), 6, true)
  p.fill(blob, ramp(R, 0.18)); p.clip(blob, () => { const bh = 9 * s, bw = 21 * s; for (let j = 0; j * bh < h + bh; j++) for (let i = -1; i * bw < w + bw; i++) { if (p.r.chance(0.05)) continue; const bx = x + i * bw + (j % 2) * bw / 2 + p.r.r(-1, 1), by = y + j * bh; const t = p.r.r(0.25, 0.6); p.fill(rect(bx, by, bw - 3, bh - 2.5), ramp(R, t)); p.dab(bx + bw / 2 - 1, by + 2, bw - 6, 2.2, 0, ramp(R, t + 0.22), 0.7, 0) } })
  p.edge([...blob.slice(26, 54)], '#0f1f28', 4, 0.5, 0.1)
}
function wall(p, x, y, w, h, R, o = {}) {
  p.area(rect(x, y, w, h), R, { tone: (u, v) => (o.t ?? 0.7) - v * 0.34 - u * 0.2, size: o.size ?? 24, len: o.len ?? 60, angle: 1.45, patch: 0.5, wob: 1, tint: [C.weed[3], C.slate[3], C.rose[3]], tintAmt: 0.3, density: 3.6 })
  for (let i = 0; i < w * h / 26000; i++) if (p.r.chance(o.brick ?? 0.32)) bricks(p, x + p.r.r(0, w * 0.85), y + p.r.r(0, h * 0.9), p.r.r(40, 110), p.r.r(30, 90))
  for (let i = 0; i < w / 9; i++) { const sx = x + p.r.r(4, w - 4), sy = y + p.r.r(0, h * 0.7), L = p.r.r(30, 160); p.stroke([[sx, sy], [sx + p.r.r(-2, 2), sy + L / 2], [sx + p.r.r(-3, 3), sy + L]], p.r.r(3, 9), p.r.pick([C.slate[1], C.weed[1], C.stone[1]]), 0.22) }
}
function cornice(p, x, y, w, h = 14, R = C.stone) { p.area(rect(x, y, w, h), R, { tone: (u, v) => 0.92 - v * 0.62 - u * 0.12, size: 6, len: 34, angle: 0, wob: 0.8 }); p.edge([[x, y + 1.5], [x + w, y + 1.5]], ramp(R, 0.98), 3.6, 0.9, 0.12); p.stroke([[x, y + h + 3], [x + w, y + h + 3]], 6, '#0d1c26', 0.55) }
function quoins(p, x, y, h, R = C.stone, side = 1) { for (let j = 0, k = 0; j < h; j += 24, k++) { const w = k % 2 ? 17 : 27; p.area(rect(side > 0 ? x : x - w, y + j, w, 22), R, { tone: (u, v) => 0.78 - v * 0.35 - (side < 0 ? 0.2 : 0) - j / h * 0.18, size: 6, len: 14, angle: 0.1, wob: 0.6 }) } }
function windowAt(p, x, y, w, h, o = {}) {
  const arch = o.arch, shape = (d) => arch ? archPts(x - d, y - d, w + d * 2, h + d, 0.9) : rect(x - d, y - d, w + d * 2, h + d * 2), FR = o.frame ?? C.bone
  p.fill(shape(9).map(([a, b]) => [a + 3, b + 4]), '#0d1c26', 0.45)
  p.area(shape(8), o.surround ?? C.stone, { tone: (u, v) => 0.86 - v * 0.3 - u * 0.24, size: 6, len: 16, angle: 1.5, wob: 0.7 })
  const pane = shape(0); p.fill(pane, C.glass[0])
  p.clip(pane, () => {
    p.area(rect(x, y, w, h), C.glass, { tone: (u, v) => 0.3 - v * 0.2 + (o.lit ? 0.3 : 0), size: 9, angle: 0.8, patch: 0.5 })
    if (o.lit) { p.glow(x + w * 0.5, y + h * 0.55, h * 0.75, GLOW, 0.55); p.glow(x + w * 0.45, y + h * 0.6, h * 0.3, '#f4ffd6', 0.55) }
    if (o.curtain) for (const s of [0, 1]) { const cx = s ? x + w : x; p.area(curve([[cx, y], [cx + (s ? -1 : 1) * w * 0.34, y], [cx + (s ? -1 : 1) * w * p.r.r(0.12, 0.4), y + h * 0.6], [cx, y + h * p.r.r(0.7, 1)]], 6), o.curtain, { tone: () => 0.45, size: 5, angle: 1.5 }) }
    p.stroke([[x + 3, y + 3], [x + w, y + 3]], 7, '#081219', 0.7); p.stroke([[x + 2, y], [x + 2, y + h]], 6, '#081219', 0.6)
  })
  if (o.broken) { p.fill([[x + w * 0.2, y + h * 0.2], [x + w * 0.75, y + h * 0.12], [x + w * 0.6, y + h * 0.5], [x + w * 0.85, y + h * 0.7], [x + w * 0.35, y + h * 0.8], [x + w * 0.42, y + h * 0.5]], '#060e14', 0.9); p.edge([[x + w * 0.2, y + h * 0.2], [x + w * 0.42, y + h * 0.5], [x + w * 0.35, y + h * 0.8]], C.glass[5], 1.8, 0.8, 0.1) }
  else for (let i = 0; i < 3; i++) p.stroke([[x + w * (0.1 + i * 0.25), y + h * 0.5], [x + w * (0.3 + i * 0.25), y + h * 0.18]], 5, C.glass[4], 0.25)
  const bar = (a, b) => { p.stroke([a, b], 5.5, ramp(FR, 0.62), 0.96); p.stroke([[a[0] - 1.2, a[1] - 1.2], [b[0] - 1.2, b[1] - 1.2]], 1.8, ramp(FR, 0.95), 0.7) }
  bar([x + w / 2, y + 2], [x + w / 2, y + h]); for (let k = 1; k < (h > w * 1.6 ? 3 : 2); k++) bar([x, y + h * k / (h > w * 1.6 ? 3 : 2)], [x + w, y + h * k / (h > w * 1.6 ? 3 : 2)])
  if (o.shutters) for (const s of [0, 1]) { if (p.r.chance(0.15)) continue; const sw = w * 0.52, sx = s ? x + w + 8 : x - 8 - sw, a = p.r.chance(0.25) ? p.r.r(-0.14, 0.14) : 0, q = rot(rect(sx, y - 3, sw, h + 6), a, sx + sw / 2, y); p.fill(q.map(([a, b]) => [a + 4, b + 5]), '#0d1c26', 0.5); p.area(q, o.shutters, { tone: (u, v) => 0.62 - v * 0.2 - u * 0.16, size: 6, angle: 0, wob: 0.6 }); for (let j = 8; j < h; j += 9) p.stroke(rot([[sx + 4, y + j], [sx + sw - 4, y + j]], a, sx + sw / 2, y), 2.4, ramp(o.shutters, 0.16), 0.6); p.edge([q[3], q[0], q[1]], ramp(o.shutters, 0.95), 2.5, 0.8, 0.15) }
  // sill, its shadow and what grows on it
  p.area(rect(x - 14, y + h + 6, w + 28, 11), C.stone, { tone: (u, v) => 0.95 - v * 0.6, size: 5, len: 20, angle: 0 }); p.stroke([[x - 12, y + h + 21], [x + w + 12, y + h + 21]], 7, '#0d1c26', 0.5)
  if (p.r.chance(o.weed ?? 0.55)) p.weed(x + p.r.r(0, w), y + h + 14, p.r.r(24, 70), { spread: 16 })
}
function balcony(p, x, y, w, h = 46) { p.area(rect(x - 6, y, w + 12, 11), C.stone, { tone: (u, v) => 0.92 - v * 0.6, size: 5, angle: 0 }); p.stroke([[x - 4, y + 15], [x + w + 4, y + 15]], 9, '#0d1c26', 0.5); for (let i = x; i <= x + w; i += 11) { p.stroke(curve([[i, y], [i - 4, y - h * 0.3], [i + 3, y - h * 0.65], [i, y - h]], 4), 3, C.iron[1], 1) } p.stroke([[x - 3, y - h], [x + w + 3, y - h]], 6, C.iron[1], 1); p.edge([[x - 3, y - h - 2], [x + w + 3, y - h - 2]], C.iron[5], 2.2, 0.85, 0.2); p.weed(x + w * 0.3, y + 8, 60, { spread: w * 0.3 }) }
function tiles(p, shape, R = C.roof, sz = 15, o = {}) { // overlapping roof tiles, lit from the upper left
  const xs = shape.map(q => q[0]), ys = shape.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  p.fill(shape, ramp(R, 0.15)); p.clip(shape, () => {
    for (let y = y0 - sz, j = 0; y < y1 + sz; y += sz * 0.72, j++) for (let x = x0 - sz + (j % 2) * sz / 2; x < x1 + sz; x += sz) {
      if (p.r.chance(0.025)) continue
      const u = (x - x0) / (x1 - x0), v = (y - y0) / (y1 - y0), t = clamp((o.t ?? 0.72) - u * (o.fall ?? 0.35) - v * 0.12 + (fbm(x * 0.012, y * 0.012 + p.seed) - 0.5) * 0.6 + p.r.r(-0.08, 0.08), 0.12, 0.95), dx = p.r.r(-1.5, 1.5), dy = p.r.r(-1.5, 1.5)
      const c = p.r.chance(0.1) ? ramp(C.weed, t * 0.8) : ramp(R, t)
      p.fill(curve([[x + dx, y + dy], [x + sz + dx, y + dy], [x + sz * 0.94 + dx, y + sz * 0.8 + dy], [x + sz / 2 + dx, y + sz + dy], [x + sz * 0.06 + dx, y + sz * 0.8 + dy]], 3, true), mix(c, '#0d1826', 0.55)); p.fill(curve([[x + dx, y + dy - 2], [x + sz + dx - 1, y + dy - 2], [x + sz * 0.9 + dx, y + sz * 0.7 + dy], [x + sz / 2 + dx, y + sz * 0.88 + dy], [x + sz * 0.08 + dx, y + sz * 0.7 + dy]], 3, true), c)
      if (p.r.chance(0.6)) p.dab(x + sz * 0.45 + dx, y + sz * 0.62 + dy, sz * 0.6, 2.6, 0.1, ramp(R, t + 0.25), 0.7)
    }
  })
}
function chimney(p, x, y, w, h) { bricksRect(p, x, y, w, h); cornice(p, x - 5, y - 8, w + 10, 12, C.stone); for (let i = 0; i < 2; i++) { const px = x + w * (0.27 + i * 0.46); p.area(rect(px - 7, y - 30, 14, 23), C.roof, { tone: u => 0.8 - u * 0.5, size: 5 }) } }
function bricksRect(p, x, y, w, h, R = C.roof) { p.fill(rect(x, y, w, h), ramp(R, 0.15)); p.clip(rect(x, y, w, h), () => { for (let j = 0; j * 10 < h; j++) for (let i = -1; i * 22 < w + 22; i++) { const t = 0.62 - (i * 22 / w) * 0.25 + p.r.r(-0.12, 0.12); p.fill(rect(x + i * 22 + (j % 2) * 11, y + j * 10, 19.5, 8), ramp(R, t)); p.dab(x + i * 22 + (j % 2) * 11 + 9, y + j * 10 + 2, 14, 2, 0, ramp(R, t + 0.2), 0.5, 0) } }); p.edge([[x + 1, y], [x + 1, y + h]], ramp(R, 0.95), 3, 0.7) }
function sectionWall(p, pts) { p.area(pts, C.stone, { tone: (u, v) => 0.36 - v * 0.08, size: 13, angle: 0.1, wob: 2.5 }) } // where a building is cut open
function deep(p, from = 0.45, amt = 0.62) { p.wash([[0, '#ffffff', 0], [from, '#8fc3c0', 0.25], [1, '#163845', amt]]); p.wash([[0, '#d9e8b8', 0.2], [0.22, '#d9e8b8', 0]], 'screen') }
function lit(p, w, h, seed) { p.wash([[0, '#dff0c0', 0.2], [0.3, '#dff0c0', 0]], 'screen', [1, 0.2]) }

// ---- 1. the tall house, 9 x 26 m (solid)
if (want('tallhouse')) {
  const W = 9 * M, H = 26 * M, p = new Painting(W, H, 101), e = 4.2 * M
  chimney(p, W * 0.68, 0.9 * M, 64, 150)
  const roof = [[10, e], [W * 0.2, 1.4 * M], [W * 0.8, 1.4 * M], [W - 10, e]]; tiles(p, roof, C.slate, 17); p.edge([[12, e], [W * 0.2, 1.4 * M], [W * 0.8, 1.4 * M]], C.slate[5], 6, 0.85, 0.1); p.moss([[W * 0.2, 1.4 * M], [W * 0.8, 1.4 * M]], 2)
  for (const x of [W * 0.26, W * 0.56]) { p.area([[x - 12, e - 8], [x - 12, e - 108], [x + 38, e - 138], [x + 88, e - 108], [x + 88, e - 8]], C.rose, { tone: u => 0.75 - u * 0.35, size: 8 }); p.edge([[x - 18, e - 104], [x + 38, e - 140], [x + 94, e - 104]], C.slate[5], 7, 1, 0); windowAt(p, x + 12, e - 92, 52, 70, { arch: 1, lit: x < W * 0.4 }) }
  wall(p, 14, e, W - 28, H - e, C.rose, { t: 0.76 }); cornice(p, 0, e - 6, W, 20); p.moss([[0, e - 4], [W, e - 4]], 2)
  for (let f = 0; f < 5; f++) { const y = e + 62 + f * 4.15 * M; for (let c = 0; c < 3; c++) { const x = 72 + c * 164; windowAt(p, x, y, 66, f ? 132 : 108, { shutters: C.green, lit: (f * 3 + c) % 7 === 2, broken: (f * 3 + c) % 5 === 3, curtain: p.r.chance(0.4) ? C.bone : null }) } if (f === 1 || f === 3) balcony(p, 218, y + 150, 102); if (f) cornice(p, 8, y - 42, W - 16, 10) }
  quoins(p, 8, e + 18, H - e - 18); quoins(p, W - 8, e + 18, H - e - 18, C.stone, -1)
  p.edge([[10, e + 14], [10, H]], C.rose[5], 7, 0.7, 0.25); deep(p); p.finish().save('city/tallhouse', sheet())
}

// ---- 2. the cut-open house, 14 x 25 m. attic: a hole in the roof; parlour: a way in on the right
if (want('openhouse')) {
  const W = 14 * M, H = 25 * M, p = new Painting(W, H, 102), g = p.g, e = 5.0 * M, m = M
  // facade below and between
  wall(p, 16, e, W - 32, H - e, C.ochre, { t: 0.74 })
  // attic room (inside): y 1.6..8 m
  const attic = [[0.7 * m, 8 * m], [0.7 * m, 5.6 * m], [4.4 * m, 1.5 * m], [9.6 * m, 1.5 * m], [13.3 * m, 5.6 * m], [13.3 * m, 8 * m]]
  p.area(attic, ['#0e1a24', '#1a2c37', '#2c434a', '#48635f', '#6f8a78'], { tone: (u, v) => 0.62 - v * 0.35 - u * 0.15, size: 16, angle: 1.4 })
  p.clip(attic, () => { for (let x = 1; x < 14; x += 0.42) p.stroke([[x * m, m], [x * m + 3, 8 * m]], 3, '#0b151e', 0.6); for (const x of [2.6, 7, 11.4]) { p.stroke([[x * m, 8 * m], [x * m, 1.4 * m]], 17, C.wood[1], 1); p.edge([[x * m - 6, 8 * m], [x * m - 6, 1.6 * m]], C.wood[4], 3.5, 0.6) } p.stroke([[1.4 * m, 5.2 * m], [12.6 * m, 5.2 * m]], 18, C.wood[1], 1); p.edge([[1.4 * m, 5.07 * m], [12.6 * m, 5.07 * m]], C.wood[4], 4, 0.6)
    // a child's drawings, toys, a round window
    p.fill(ell(10.4 * m, 4 * m, 46, 46), C.wood[1]); p.fill(ell(10.4 * m, 4 * m, 38, 38), '#5fae9f'); p.glow(10.4 * m, 4 * m, 120, GLOW, 0.5); p.line([[10.4 * m - 38, 4 * m], [10.4 * m + 38, 4 * m]], C.wood[1], 5); p.line([[10.4 * m, 4 * m - 38], [10.4 * m, 4 * m + 38]], C.wood[1], 5)
    for (const [x, y, a] of [[4.2, 5.9, 0.1], [5, 6.2, -0.12], [5.7, 5.8, 0.06]]) { const q = rot(rect(x * m, y * m, 34, 26), a, x * m, y * m); p.fill(q, C.bone[4], 0.8); p.line(curve([[x * m + 6, y * m + 18], [x * m + 14, y * m + 7], [x * m + 26, y * m + 16]], 5), C.coral[2], 2, 0.8) }
    // trunk, stacked books, a little bed
    p.area(rect(11 * m, 7 * m, 1.7 * m, 1 * m), C.wood, { tone: (u, v) => 0.7 - v * 0.4, size: 7, angle: 0 }); p.stroke([[11 * m, 7.35 * m], [12.7 * m, 7.35 * m]], 5, C.brass[2], 0.9)
    p.area(rect(1.4 * m, 7.3 * m, 2.5 * m, 0.5 * m), C.rose, { size: 7, angle: 0 }); p.area(ell(1.9 * m, 7.2 * m, 26, 13), C.bone, { size: 5 }); p.stroke([[1.35 * m, 8 * m], [1.35 * m, 6.6 * m]], 8, C.iron[1], 1); p.stroke([[3.9 * m, 8 * m], [3.9 * m, 6.9 * m]], 8, C.iron[1], 1) })
  // parlour (inside): x 1..14, y 9 .. 15 m
  const par = rect(1 * m, 9 * m, 13 * m, 6 * m)
  p.area(par, ['#101a26', '#23303c', '#40505a', '#6c6f6c', '#94907c'], { tone: (u, v) => 0.42 - v * 0.25 + u * 0.22, size: 18, angle: 1.5 })
  p.clip(par, () => { for (let x = 1.2; x < 14; x += 0.55) for (let y = 9.3; y < 12.9; y += 0.62) { const k = C.rose; p.dab(x * m, y * m, 14, 5, 0.9, ramp(k, 0.5), 0.4); p.dab(x * m, y * m, 14, 5, -0.9, ramp(k, 0.5), 0.4) }
    p.area(rect(1 * m, 13 * m, 13 * m, 2 * m), C.wood, { tone: (u, v) => 0.25 - v * 0.15 + u * 0.18, size: 12, angle: 1.5 }); p.edge([[m, 13 * m], [14 * m, 13 * m]], C.wood[4], 5, 0.6)
    // fireplace, frames gone from the wall, dresser, long clock
    p.area(rect(2.2 * m, 11.7 * m, 2.5 * m, 3.3 * m), C.stone, { tone: (u, v) => 0.6 - v * 0.25, size: 9 }); p.fill(archPts(2.75 * m, 12.7 * m, 1.4 * m, 2.3 * m), '#070f16'); cornice(p, 2 * m, 11.5 * m, 2.9 * m, 13)
    for (const [x, y, w, h] of [[6, 10, 1.1, 1.4], [7.6, 10.4, 0.8, 0.9]]) { p.fill(rect(x * m, y * m, w * m, h * m), '#8f8f7c', 0.4); p.line([[x * m, y * m], [x * m + w * m, y * m], [x * m + w * m, y * m + h * m], [x * m, y * m + h * m], [x * m, y * m]], '#0c151d', 3, 0.6) }
    p.area(rect(9.6 * m, 12.2 * m, 2 * m, 2.8 * m), C.wood, { tone: (u, v) => 0.6 - v * 0.3 - u * 0.1, size: 9 }); for (let j = 0; j < 3; j++) { p.stroke([[9.7 * m, (12.9 + j * 0.7) * m], [11.5 * m, (12.9 + j * 0.7) * m]], 4, C.wood[0], 0.8); p.fill(ell(10.6 * m, (12.6 + j * 0.7) * m, 5, 5), C.brass[3]) } for (const x of [9.9, 10.4, 11]) p.area(rect(x * m, 11.85 * m, 14, 24), C.glass, { size: 4 }) })
  // hanging lamp in the parlour
  p.stroke([[7 * m, 9 * m], [7 * m, 9.8 * m]], 3, C.iron[0], 1); p.fill([[6.7 * m, 10.15 * m], [6.85 * m, 9.75 * m], [7.15 * m, 9.75 * m], [7.3 * m, 10.15 * m]], C.green[3]); p.glow(7 * m, 10.3 * m, 90, GLOW, 0.4)
  // floors and cut walls
  for (const y of [8, 15]) { sectionWall(p, rect(0.2 * m, y * m, 13.6 * m, m)); p.edge([[0.2 * m, y * m + 3], [13.8 * m, y * m + 3]], C.wood[5], 8, 0.95, 0.06); for (let x = 0.8; x < 13.8; x += 0.9) { p.fill(rect(x * m, y * m + 14, 26, 22), C.wood[1], 0.9); p.edge([[x * m, y * m + 15], [x * m + 26, y * m + 15]], C.wood[4], 3, 0.6) } p.stroke([[1 * m, y * m + 68], [14 * m, y * m + 68]], 10, '#08121a', 0.5) }
  sectionWall(p, rect(0.2 * m, 5 * m, 0.8 * m, 11 * m)); sectionWall(p, rect(13 * m, 5.4 * m, 0.8 * m, 4.2 * m)); p.edge([[0.26 * m, 5 * m], [0.26 * m, 16 * m]], C.ochre[5], 7, 0.8, 0.2); p.edge([[13.05 * m, 5.6 * m], [13.05 * m, 9.6 * m]], C.ochre[5], 5, 0.6, 0.2)
  // roof: whole on the right, torn open on the left where the tiles slid away
  tiles(p, [[8.7 * m, 1.5 * m], [9.7 * m, 1.2 * m], [14 * m, 5.6 * m], [13 * m, 6 * m]], C.roof, 16, { t: 0.6 }); p.edge([[9 * m, 1.2 * m], [9.8 * m, 1.2 * m], [13.9 * m, 5.5 * m]], C.roof[5], 7, 0.95, 0.05)
  tiles(p, [[0, 5.6 * m], [1.7 * m, 3.7 * m], [2.3 * m, 4.4 * m], [1.1 * m, 6 * m]], C.roof, 16, { t: 0.8, fall: 0.1 }); p.edge([[0.1 * m, 5.5 * m], [1.7 * m, 3.7 * m]], C.roof[5], 7, 0.95, 0.05)
  for (const [a, b] of [[2.7, 2.6], [3.7, 1.6]]) p.stroke([[a * m, b * m + 40], [(a + 0.55) * m, b * m - 10]], 9, C.wood[2], 1)
  chimney(p, 10.6 * m, 0.62 * m, 60, 110); p.moss([[0.1 * m, 5.5 * m], [1.7 * m, 3.7 * m]], 2); p.moss([[9 * m, 1.2 * m], [13.9 * m, 5.5 * m]], 2)
  // lower facade
  cornice(p, 0, 16 * m, W, 18); p.moss([[0, 16 * m], [W, 16 * m]], 2)
  for (let c = 0; c < 4; c++) windowAt(p, 88 + c * 200, 17.2 * m, 76, 140, { shutters: C.rose, arch: c % 2, lit: c === 2, broken: c === 1, curtain: c === 0 ? C.bone : null })
  p.area(archPts(6.1 * m, 21.2 * m, 1.8 * m, 3.8 * m), C.green, { tone: (u, v) => 0.5 - v * 0.25, size: 9, angle: 1.5 }); p.edge(archPts(6.0 * m, 21.1 * m, 2 * m, 3.9 * m), C.stone[4], 11, 1, 0.05); for (const x of [2, 10]) windowAt(p, x * m, 21.7 * m, 110, 120, { arch: 1, broken: x === 10 })
  quoins(p, 4, 16.6 * m, H - 16.6 * m); quoins(p, W - 4, 16.6 * m, H - 16.6 * m, C.stone, -1)
  deep(p, 0.5); p.finish().save('city/openhouse', sheet())
}

// ---- 3. the cafe house, 10 x 22 m, flat terrace on top (solid)
if (want('cafe')) {
  const W = 10 * M, H = 22 * M, p = new Painting(W, H, 103)
  wall(p, 10, 22, W - 20, H - 22, C.green, { t: 0.72 }); cornice(p, 0, 8, W, 26); p.moss([[0, 10], [W, 10]], 2)
  for (let i = 0; i < 12; i++) p.area(rect(18 + i * 52, 40, 20, 26), C.stone, { tone: (u, v) => 0.8 - v * 0.5, size: 5 })
  p.area(rect(70, 96, W - 140, 74), C.red, { tone: (u, v) => 0.55 - v * 0.2 - u * 0.1, size: 14, angle: 0 }); p.edge([[70, 98], [W - 70, 98]], C.brass[4], 4, 0.8, 0.1); p.edge([[70, 168], [W - 70, 168]], C.brass[2], 4, 0.8, 0.1); const g = p.g; g.font = '56px Fell'; g.textAlign = 'center'; g.fillStyle = rgba('#1a1018', 0.7); g.fillText('CAFÉ MAREE', W / 2 + 3, 155); g.fillStyle = rgba(C.bone[4], 0.9); g.fillText('CAFÉ MAREE', W / 2, 152); for (let i = 0; i < 40; i++) p.dab(p.r.r(80, W - 80), p.r.r(100, 165), p.r.r(8, 24), p.r.r(3, 9), 1.3, p.r.pick([C.red[1], C.weed[2]]), 0.4)
  for (let f = 0; f < 4; f++) { const y = 240 + f * 4.4 * M; for (let c = 0; c < 3; c++) windowAt(p, 82 + c * 192, y, 90, 150, { arch: f === 0, shutters: f ? C.wood : null, lit: (f + c * 2) % 5 === 1, broken: (f * 3 + c) % 4 === 3, curtain: p.r.chance(0.4) ? C.coral : null }); if (f === 1) balcony(p, 64, y + 168, W - 128); cornice(p, 6, y + 212, W - 12, 11) }
  p.edge([[7, 34], [7, H]], C.green[5], 7, 0.7, 0.25); quoins(p, W - 6, 60, H - 60, C.stone, -1)
  deep(p); p.finish().save('city/cafe', sheet())
}

// ---- 4. the bell tower, 9 x 41 m: spire in the air, an open belfry you can sail through (19..24.6 m from the top)
if (want('tower')) {
  const W = 9 * M, H = 41 * M, p = new Painting(W, H, 104), m = M, cx = W / 2
  // belfry seen through: far side arch and beam
  const back = rect(1 * m, 19 * m, 7 * m, 5.6 * m); p.area(back, ['#0d1a24', '#1b303a', '#33505a', '#4e7074', '#7a9a8c'], { tone: (u, v) => 0.4 - v * 0.2, size: 16 }); p.clip(back, () => { p.g.save(); p.g.globalCompositeOperation = 'destination-out'; p.fill(archPts(2.4 * m, 20 * m, 4.2 * m, 6 * m), '#000000'); p.g.restore(); p.edge(archPts(2.4 * m, 20 * m, 4.2 * m, 6 * m), C.stone[3], 8, 0.8, 0.1) }); p.stroke([[1 * m, 19.7 * m], [8 * m, 19.7 * m]], 26, C.wood[1], 1); p.edge([[1 * m, 19.52 * m], [8 * m, 19.52 * m]], C.wood[4], 5, 0.8); p.stroke([[4.1 * m, 19.7 * m], [4.6 * m, 20.7 * m]], 4, C.bone[2], 0.9)
  // spire
  const sp = [[cx, 0.6 * m], [cx + 2.9 * m, 11 * m], [cx - 2.9 * m, 11 * m]]; tiles(p, sp, ['#132530', '#1f4044', '#357062', '#5f9c80', '#a3cba0', '#dcecc0'], 17, { t: 0.78, fall: 0.6 }); p.edge([[cx - 2.9 * m, 11 * m], [cx, 0.6 * m]], '#e2f0c8', 7, 0.85, 0.12); p.stroke([[cx, 0.7 * m], [cx, 0.05 * m]], 6, C.iron[1], 1); p.fill([[cx, 8], [cx + 40, 16], [cx, 30]], C.brass[3]); p.fill(ell(cx, 0.66 * m, 9, 9), C.brass[3])
  for (const s of [-1, 1]) { const x = cx + s * 3.35 * m; p.fill([[x - 26, 11.2 * m], [x, 8.6 * m], [x + 26, 11.2 * m]], C.stone[s < 0 ? 4 : 2]); p.edge([[x - 26, 11.2 * m], [x, 8.6 * m]], C.stone[5], 5, 0.9, 0) }
  // clock stage
  wall(p, 0.8 * m, 11 * m, 7.4 * m, 8 * m, C.stone, { t: 0.84, brick: 0.15 }); cornice(p, 0.4 * m, 10.9 * m, 8.2 * m, 24); const cy = 14.6 * m
  p.area(ell(cx, cy, 2.05 * m, 2.05 * m), C.brass, { tone: (u, v) => 0.8 - (u + v) * 0.35, size: 9 }); p.area(ell(cx, cy, 1.78 * m, 1.78 * m), C.bone, { tone: (u, v) => 0.92 - (u + v) * 0.2, size: 14, patch: 0.5 }); const g = p.g; g.font = '30px Fell'; g.textAlign = 'center'; g.fillStyle = rgba('#2a2530', 0.9)
  ;['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => { const a = i / 12 * PI * 2 - PI / 2; g.save(); g.translate(cx + Math.cos(a) * 1.42 * m, cy + Math.sin(a) * 1.42 * m); g.rotate(a + PI / 2); g.fillText(n, 0, 10); g.restore() }); p.stroke([[cx, cy], [cx - 0.62 * m, cy - 0.5 * m]], 9, '#231d28', 1); p.stroke([[cx, cy], [cx + 0.25 * m, cy - 1.2 * m]], 6, '#231d28', 1); p.fill(ell(cx, cy, 9, 9), C.brass[2]); for (let i = 0; i < 14; i++) p.dab(cx + p.r.r(-90, 90), cy + p.r.r(20, 110), 20, 8, 1.5, C.green[3], 0.35)
  cornice(p, 0.5 * m, 18.4 * m, 8 * m, 40); p.moss([[0.5 * m, 18.4 * m], [8.5 * m, 18.4 * m]], 2); for (let i = 0; i < 7; i++) p.weed((1 + i * 1.15) * m, 18.98 * m, p.r.r(30, 90), { n: 4 })
  // belfry floor and shaft
  wall(p, 0.8 * m, 24.6 * m, 7.4 * m, 16.4 * m, C.stone, { t: 0.72, brick: 0.22 }); cornice(p, 0.4 * m, 24.6 * m, 8.2 * m, 32); p.moss([[0.4 * m, 24.6 * m], [8.6 * m, 24.6 * m]], 3)
  for (let i = 0; i < 3; i++) windowAt(p, cx - 34, (26.6 + i * 4.4) * m, 68, 160, { arch: 1, lit: i === 1, broken: i === 2, surround: C.stone })
  for (const y of [30.2, 34.8]) cornice(p, 0.6 * m, y * m, 7.8 * m, 14); quoins(p, 0.72 * m, 25.2 * m, 15.8 * m); quoins(p, 8.28 * m, 25.2 * m, 15.8 * m, C.stone, -1)
  p.edge([[0.82 * m, 11.4 * m], [0.82 * m, 18.4 * m]], C.stone[5], 8, 0.85, 0.12); p.edge([[0.82 * m, 25.2 * m], [0.82 * m, 41 * m]], C.stone[5], 7, 0.6, 0.25)
  p.wash([[0, '#ffffff', 0], [0.19, '#ffffff', 0], [0.2, '#a9cfc4', 0.35], [0.6, '#5f9c9a', 0.4], [1, '#163845', 0.62]]); p.finish().save('city/tower', sheet())
}

// ---- 5. the opera house, 26 x 24 m: enter through the broken dome; stage left, boxes right
if (want('opera')) {
  const W = 26 * M, H = 24 * M, m = M, p = new Painting(W, H, 105)
  const cav = [[2 * m, 22 * m], [2 * m, 8 * m], ...curve([[2 * m, 8 * m], [4.6 * m, 5.1 * m], [8.6 * m, 2.7 * m], [13 * m, 2 * m], [17.4 * m, 2.7 * m], [21.4 * m, 5.1 * m], [24 * m, 8 * m]], 6), [24 * m, 22 * m]]
  p.area(cav, ['#121a28', '#2a2a3a', '#4c3d4c', '#7a5658', '#a87a68'], { tone: (u, v) => 0.5 - v * 0.28 - Math.abs(u - 0.45) * 0.25, size: 30, len: 90, angle: 1.5 })
  p.clip(cav, () => {
    // painted ceiling ribs
    for (let i = 0; i < 9; i++) { const a = PI + (i + 0.5) / 9 * PI; p.stroke(curve([[13 * m, 3 * m], [13 * m + Math.cos(a) * 5 * m, 5 * m + Math.sin(a) * 1.2 * m], [13 * m + Math.cos(a) * 11 * m, 8.6 * m]], 8), 9, C.brass[2], 0.55) }
    p.edge(curve([[2 * m, 8.6 * m], [13 * m, 7.6 * m], [24 * m, 8.6 * m]], 12), C.brass[3], 10, 0.8, 0.1)
    // boxes on the right, three tiers
    for (let t = 0; t < 3; t++) for (let i = 0; i < 3; i++) { const x = (15.3 + i * 2.8) * m, y = (9.4 + t * 3.7) * m; p.area(archPts(x, y, 2.2 * m, 2.6 * m), ['#0a1018', '#161a28', '#2a2434', '#40303c'], { tone: () => 0.35, size: 12 }); p.area(curve([[x, y + 10], [x + 0.7 * m, y + 20], [x + 0.35 * m, y + 1.3 * m], [x, y + 2.3 * m]], 5), C.red, { tone: () => 0.4, size: 8 }); p.area(curve([[x + 2.2 * m, y + 10], [x + 1.5 * m, y + 20], [x + 1.85 * m, y + 1.3 * m], [x + 2.2 * m, y + 2.3 * m]], 5), C.red, { tone: () => 0.3, size: 8 }); p.edge(archPts(x, y, 2.2 * m, 2.6 * m), C.brass[3], 7, 0.75, 0.15); p.area(curve([[x - 12, y + 2.3 * m], [x + 1.1 * m, y + 2.45 * m], [x + 2.2 * m + 12, y + 2.3 * m], [x + 2.2 * m, y + 3.1 * m], [x + 1.1 * m, y + 3.3 * m], [x, y + 3.1 * m]], 5, true), C.ochre, { tone: (u, v) => 0.7 - v * 0.45, size: 8, angle: 0 }); p.edge([[x - 10, y + 2.32 * m], [x + 2.3 * m, y + 2.34 * m]], C.brass[4], 5, 0.85, 0.1) }
    // stage: proscenium and torn velvet
    p.area(rect(2 * m, 8.8 * m, 9.6 * m, 10 * m), ['#0b1420', '#15283a', '#2a4c5c', '#4d7f80', '#8abfa6'], { tone: (u, v) => 0.4 + (0.5 - Math.abs(u - 0.5)) * 0.35 - v * 0.2, size: 24 }) // a painted sea on the backcloth
    for (let i = 0; i < 6; i++) p.edge(curve([[2 * m, (14.5 + i * 0.7) * m], [5 * m, (14.2 + i * 0.72) * m], [8 * m, (14.7 + i * 0.7) * m], [11.6 * m, (14.3 + i * 0.7) * m]], 8), C.glass[4], 5, 0.4, 0.3); p.fill(ell(8.6 * m, 11 * m, 52, 52), C.bone[4], 0.75); p.area(curve([[4 * m, 15 * m], [4.4 * m, 15.6 * m], [6.2 * m, 15.6 * m], [6.6 * m, 15 * m]], 5), C.wood, { tone: () => 0.4, size: 6 }); p.fill([[5.3 * m, 12.4 * m], [5.3 * m, 14.8 * m], [6.8 * m, 14.8 * m]], C.bone[3], 0.7)
    const vel = (x, w, y1, s) => { p.area(curve([[x, 8.4 * m], [x + w, 8.4 * m], [x + w * 0.8, 12 * m], [x + w * (s ? 0.35 : 0.65), 15 * m], [x + w * 0.5, y1], [x, y1]], 6), C.red, { tone: (u, v) => 0.6 - v * 0.25, size: 14, angle: 1.5 }); for (let k = 0; k < 6; k++) p.stroke([[x + w * k / 6, 8.6 * m], [x + w * k / 6.5, 12 * m], [x + w * k / 9, y1 - 20]], 9, k % 2 ? C.red[1] : C.red[4], 0.4) }
    vel(2 * m, 2.4 * m, 18.6 * m, 0); vel(9.6 * m, 2 * m, 14 * m, 1); p.area(curve([[2 * m, 8.2 * m], [11.8 * m, 8.2 * m], [11.8 * m, 9.4 * m], [9.5 * m, 10.2 * m], [7 * m, 9.5 * m], [4.6 * m, 10.3 * m], [2 * m, 9.5 * m]], 6, true), C.red, { tone: (u, v) => 0.62 - v * 0.35, size: 12 }); p.edge(curve([[2 * m, 9.5 * m], [4.6 * m, 10.3 * m], [7 * m, 9.5 * m], [9.5 * m, 10.2 * m], [11.8 * m, 9.4 * m]], 8), C.brass[4], 7, 0.85, 0.15)
    p.area(rect(11.5 * m, 8 * m, 0.8 * m, 11 * m), C.ochre, { tone: (u, v) => 0.85 - u * 0.4 - v * 0.3, size: 9 }); p.edge([[11.56 * m, 8 * m], [11.56 * m, 19 * m]], C.brass[5], 5, 0.7, 0.15)
    // rows of seats in the pit
    for (let i = 0; i < 11; i++) { const x = (12.8 + i) * m; p.area(curve([[x, 22 * m], [x + 4, 20.9 * m], [x + 26, 20.7 * m], [x + 46, 20.9 * m], [x + 48, 22 * m]], 5), C.red, { tone: (u, v) => 0.5 - v * 0.3, size: 7 }) }
  })
  // stage deck (solid 2..12.2, y 19..22)
  p.area(rect(2 * m, 19 * m, 10.2 * m, 3 * m), C.wood, { tone: (u, v) => 0.6 - v * 0.4, size: 14, angle: 1.5 }); p.edge([[2 * m, 19 * m + 3], [12.2 * m, 19 * m + 3]], C.wood[5], 10, 0.95, 0.05); for (let i = 0; i < 6; i++) { const x = (2.9 + i * 1.6) * m; p.fill(ell(x, 19.06 * m, 16, 13, PI, PI * 2), C.brass[2]); p.fill(ell(x, 19.05 * m, 11, 8, PI, PI * 2), C.brass[4]) }
  // walls cut through
  sectionWall(p, rect(0.3 * m, 7.4 * m, 1.8 * m, 16.6 * m)); sectionWall(p, rect(23.9 * m, 7.4 * m, 1.8 * m, 16.6 * m)); sectionWall(p, rect(0.3 * m, 21.9 * m, 25.4 * m, 2.1 * m)); p.edge([[2 * m, 21.95 * m], [24 * m, 21.95 * m]], C.stone[5], 8, 0.9, 0.05); p.edge([[0.4 * m, 7.6 * m], [0.4 * m, 24 * m]], C.stone[5], 8, 0.8, 0.12); p.edge([[23.95 * m, 8 * m], [23.95 * m, 21.8 * m]], C.stone[4], 5, 0.7, 0.2)
  // dome shell, broken between 10 and 16.5 m
  const shell = (pts, inn) => { p.area([...pts, ...inn.reverse()], ['#132530', '#1f4044', '#357062', '#5f9c80', '#a3cba0', '#dcecc0'], { tone: (u, v) => 0.72 - v * 0.3 - u * 0.15, size: 14, angle: -0.5 }); p.edge(pts, '#e2f0c8', 9, 0.95, 0.05) }
  shell(curve([[0.2 * m, 7.6 * m], [3 * m, 4.6 * m], [6.4 * m, 2.5 * m], [9.6 * m, 1.6 * m]], 9), curve([[2 * m, 8.2 * m], [4.4 * m, 5.8 * m], [7.2 * m, 3.9 * m], [9.9 * m, 2.9 * m]], 9)); shell(curve([[16.6 * m, 1.6 * m], [19.6 * m, 2.5 * m], [23 * m, 4.6 * m], [25.8 * m, 7.6 * m]], 9), curve([[16.2 * m, 2.9 * m], [18.8 * m, 3.9 * m], [21.6 * m, 5.8 * m], [24 * m, 8.2 * m]], 9))
  for (const [x, y, a, l] of [[9.7, 2.2, 0.5, 60], [9.9, 2.6, 1.2, 80], [16.3, 2.2, 2.6, 64], [16.1, 2.7, 2.1, 72]]) p.stroke([[x * m, y * m], [x * m + Math.cos(a) * l, y * m + Math.sin(a) * l]], 6, C.iron[1], 1)
  cornice(p, 0, 7.3 * m, 2.4 * m, 24); cornice(p, 23.6 * m, 7.3 * m, 2.4 * m, 24); for (const x of [0.6, 24.9]) { p.area(curve([[x * m, 7.3 * m], [x * m + 8, 6.3 * m], [x * m + 20, 5.7 * m], [x * m + 34, 6.3 * m], [x * m + 40, 7.3 * m]], 5), C.stone, { tone: u => 0.85 - u * 0.4, size: 7 }); p.area(ell(x * m + 20, 5.6 * m, 13, 15), C.stone, { tone: u => 0.9 - u * 0.4, size: 5 }) }
  p.moss(curve([[0.2 * m, 7.6 * m], [3 * m, 4.6 * m], [6.4 * m, 2.5 * m], [9.6 * m, 1.6 * m]], 9), 2); p.moss([[16.6 * m, 1.6 * m], [23 * m, 4.6 * m]], 2); for (const x of [3, 5.5, 8.6, 17.5, 20, 22.4]) p.weed(x * m, (9.2 - Math.sin((x - 2) / 22 * PI) * 5.4) * m, p.r.r(60, 150), { n: 5 })
  p.wash([[0, '#ffffff', 0], [0.4, '#a9cfc4', 0.18], [1, '#1d4552', 0.5]]); p.finish({ oil: 3 }).save('city/opera', sheet())
}

// ---- 6. the glasshouse, 16 x 13 m: iron ribs, air still caught under the dome (above 6 m from the top)
if (want('glasshouse')) {
  const W = 16 * M, H = 13 * M, m = M, dome = (d) => [[0.5 * m + d, 13 * m], [0.5 * m + d, 6 * m], ...curve([[0.5 * m + d, 6 * m], [2.2 * m + d * 0.7, 3 * m + d * 0.7], [5 * m + d * 0.4, 1.3 * m + d], [8 * m, 0.8 * m + d], [11 * m - d * 0.4, 1.3 * m + d], [13.8 * m - d * 0.7, 3 * m + d * 0.7], [15.5 * m - d, 6 * m]], 8), [15.5 * m - d, 13 * m]]
  const p = new Painting(W, H, 106), g = p.g // behind: air and water inside, palms
  p.clip(dome(0), () => {
    p.area(rect(0, 0, W, 6.4 * m), ['#2b5a58', '#4f8a78', '#8cc09a', '#cfe2a8', '#fbf0b8'], { tone: (u, v) => 0.78 - v * 0.35 - Math.abs(u - 0.4) * 0.4, size: 26, len: 80, angle: 0.3, alpha: 0.5 })
    p.area(rect(0, 6 * m, W, 7 * m), ['#0f2f38', '#1c4d54', '#2f7470', '#55a08c', '#8fcaa6'], { tone: (u, v) => 0.62 - v * 0.42, size: 24, len: 70, angle: 0.1 })
    p.edge([[0.5 * m, 6 * m], [15.5 * m, 6 * m]], '#f4ffdf', 8, 0.95, 0.03); p.stroke([[0.5 * m, 6.16 * m], [15.5 * m, 6.16 * m]], 9, '#bfe8c0', 0.5)
    const palm = (x, y, h, n) => { p.stroke(curve([[x, y], [x + 10, y - h * 0.5], [x + 4, y - h]], 8), 13, C.wood[2], 1); p.edge(curve([[x - 4, y], [x + 6, y - h * 0.5], [x, y - h]], 8), C.wood[4], 4, 0.7); for (let i = 0; i < n; i++) { const a = PI + (i + 0.5) / n * PI + p.r.r(-0.1, 0.1), L = p.r.r(70, 120), pts = curve([[x + 4, y - h], [x + 4 + Math.cos(a) * L * 0.6, y - h + Math.sin(a) * L * 0.6 - 14], [x + 4 + Math.cos(a) * L * 1.1, y - h + Math.sin(a) * L * 0.3 + 26]], 8); p.stroke(pts, 4, C.green[1], 0.95); pts.forEach(([a1, b1], k) => { if (k % 2) for (const s of [-1, 1]) p.dab(a1, b1 + 9, 24, 5, PI / 2 + s * 0.5, ramp(C.weed, p.r.r(0.35, 0.85)), 0.85) }) } }
    palm(2.6 * m, 12.6 * m, 480, 9); palm(13.2 * m, 12.6 * m, 520, 10); palm(11.6 * m, 12.6 * m, 330, 8)
    for (let i = 0; i < 30; i++) { const x = p.r.r(0.8, 15) * m; if (x > 5.2 * m && x < 10.6 * m) continue; p.weed(x, 13 * m, p.r.r(50, 170), { up: 1, n: 5, w: 1.6 }) }
  })
  // planter in the middle: solid 6..10 m, top at 7.2 m
  p.area([[5.8 * m, 13 * m], [6.2 * m, 7.6 * m], [9.8 * m, 7.6 * m], [10.2 * m, 13 * m]], C.stone, { tone: (u, v) => 0.85 - v * 0.4 - u * 0.25, size: 15 }); cornice(p, 5.8 * m, 7.2 * m, 4.4 * m, 26); p.moss([[5.8 * m, 7.2 * m], [10.2 * m, 7.2 * m]], 3); for (let i = 0; i < 6; i++) p.weed((6.1 + i * 0.7) * m, 7.5 * m, p.r.r(40, 130), { n: 4 }); p.area(ell(8 * m, 10 * m, 52, 62), C.stone, { tone: (u, v) => 0.7 - v * 0.35, size: 8 }); p.stroke(ell(8 * m, 10 * m, 40, 50, 0, 7), 5, C.stone[1], 0.7); for (let i = 0; i < 9; i++) { const a = i / 9 * PI * 2; p.dab(8 * m + Math.cos(a) * 24, 10 * m + Math.sin(a) * 30, 26, 11, a, C.stone[i % 2 ? 4 : 1], 0.7) }
  // iron and glass over it
  p.g.globalAlpha = 1; const rib = (pts, w) => { p.stroke(pts, w, '#1d3d3c', 1); p.edge(pts.map(([a, b]) => [a - w * 0.28, b - w * 0.2]), '#d6eac2', w * 0.32, 0.85, 0.12) }
  for (let i = 0; i < 26; i++) p.stroke([[p.r.r(1, 14) * m, p.r.r(2.5, 9) * m], [p.r.r(1, 14) * m, p.r.r(2.5, 9) * m]].map(([a, b], k, q) => [q[0][0] + k * 40, q[0][1] - k * 70]), 9, '#e8fbe0', 0.1)
  for (const x of [3, 5.5, 8, 10.5, 13]) { const top = 0.8 + Math.pow(Math.abs(x - 8) / 7.5, 2.3) * 5.2; rib([[x * m, top * m], [x * m, 6 * m], [x * m, (x > 5 && x < 11 ? 7 : 13) * m]], 5) } for (const y of [3.2, 6, 9.4]) rib([[(0.5 + Math.max(0, 6 - y) * 0.62) * m, y * m], [(15.5 - Math.max(0, 6 - y) * 0.62) * m, y * m]], y === 6 ? 9 : 5)
  const rim = dome(0); rib(rim.slice(1, -1), 17); rib([[15.45 * m, 6 * m], [15.45 * m, 13 * m]], 20); rib([[0.55 * m, 6 * m], [0.55 * m, 8 * m]], 20) // left wall is open below 8 m
  for (const s of [5, 8, 11]) p.fill(ell(s * m, (s === 8 ? 0.7 : 1.2) * m, 7, 7), '#d6eac2'); p.stroke([[8 * m, 0.7 * m], [8 * m, 0.05 * m]], 7, '#1d3d3c', 1); p.stroke(rot([[-0.0, 0], [0.5 * m, 2.6 * m]], 0, 0, 0).map(([a, b]) => [a + 0.7 * m, b + 8.2 * m]), 12, '#1d3d3c', 1); g.globalAlpha = 1
  p.finish({ oil: 2, keep: 0.4 }).save('city/glasshouse', sheet())
}

// ---- 7. ground: two street pieces, earth, sea wall, rock, undercroft, terrace
function street(name, seed) {
  const W = 16 * M, H = 5 * M, p = new Painting(W, H, seed)
  p.area(rect(0, 10, W, H - 10), C.stone, { tone: (u, v) => 0.42 - v * 0.36, size: 24, wob: 0, angle: 0.1 })
  for (let j = 0; j < 5; j++) { let x = -p.r.r(0, 60); const h = 40 + j * 7, y = 52 + j * 52; while (x < W) { const w = p.r.r(70, 150), t = 0.44 - j * 0.07 + p.r.r(-0.07, 0.07); p.area(rect(x + 3, y, w - 6, h), C.stone, { tone: (u, v) => t + 0.12 - v * 0.24, size: 12, wob: 1.6, angle: 0.1 }); p.edge([[x + 6, y + 2], [x + w - 8, y + 2]], ramp(C.stone, t + 0.3), 4, 0.6, 0.2); x += w } }
  { let x = 0; while (x < W) { const w = Math.min(W - x, p.r.r(24, 44)), t = p.r.r(0.6, 0.85); p.area(curve([[x + 1, 48], [x + 2, 14], [x + w / 2, 8], [x + w - 2, 14], [x + w - 1, 48]], 4), C.stone, { tone: (u, v) => t - v * 0.42 - u * 0.1, size: 8, wob: 0.5, angle: 0 }); p.edge([[x + 4, 13], [x + w / 2, 9], [x + w - 4, 13]], C.stone[5], 4, 0.8, 0.1); x += w } }
  p.stroke([[0, 54], [W, 54]], 9, '#08131b', 0.6); p.moss([[0, 14], [W, 14]], 2); for (let i = 0; i < 12; i++) p.weed(p.r.r(20, W - 20), 48, p.r.r(20, 70))
  p.wash([[0, '#ffffff', 0], [0.25, '#7fb4b2', 0.25], [1, '#1d4552', 0.6]]); p.finish().save('city/' + name, sheet())
}
if (want('street')) { street('street-a', 111); street('street-b', 112) }
if (want('earth')) {
  const W = 16 * M, H = 14 * M, p = new Painting(W, H, 113); p.area(rect(0, 0, W, H), ['#0d1f29', '#142c36', '#1f3f48', '#2f5558', '#46706a'], { tone: (u, v) => 0.44 - v * 0.2, size: 44, len: 120, wob: 0, angle: 0.2, patch: 0.7 })
  for (let i = 0; i < 46; i++) { const x = p.r.r(0, W), y = p.r.r(0, H), s = p.r.r(16, 58); p.area(curve(Array.from({ length: 7 }, (_, k) => [x + Math.cos(k / 7 * 6.28) * s * p.r.r(0.7, 1.2), y + Math.sin(k / 7 * 6.28) * s * p.r.r(0.5, 0.8)]), 5, true), ['#0b1a23', '#152b35', '#264248', '#41605d', '#6a8778'], { tone: (u, v) => 0.6 - v * 0.55, size: 9 }) }
  p.finish().save('city/earth', sheet())
}
if (want('seawall')) {
  const W = 8 * M, H = 24 * M, p = new Painting(W, H, 114); let j = 0; p.fill(rect(0, 0, W, H), C.stone[0]); for (let y = 0; y < H; j++) { const h = Math.min(H - y, 62); let x = -(j % 2) * 60; while (x < W) { const w = p.r.r(100, 170), t = 0.62 - y / H * 0.1 + p.r.r(-0.1, 0.1); p.area(rect(x + 2, y + 2, w - 5, h - 5), C.stone, { tone: (u, v) => t + 0.1 - v * 0.26, size: 15, wob: 2, tint: [C.weed[3], C.rose[3]], tintAmt: 0.3 }); p.edge([[x + 5, y + 5], [x + w - 8, y + 5]], ramp(C.stone, t + 0.32), 4, 0.6, 0.2); x += w } y += 62 }
  for (let i = 0; i < 16; i++) p.weed(p.r.r(0, W), p.r.r(0, H), p.r.r(50, 190), { n: 6, spread: 26 }); for (const y of [3, 10, 17]) { p.stroke(ell(W - 90, y * M + 40, 34, 40, 0, 7), 12, C.iron[1], 1); p.edge(ell(W - 92, y * M + 38, 34, 40, PI, PI * 1.7), C.iron[5], 4, 0.8, 0) }
  p.finish().save('city/seawall', sheet())
}
if (want('cliff')) {
  const W = 12 * M, H = 26 * M, p = new Painting(W, H, 115), L = []; for (let y = 0; y <= 26; y += 1) L.push([(1.6 + (fbm(y * 0.35, 3) - 0.5) * 4.2 + (26 - y) * 0.03) * M, y * M]); const s = [...L, [W, H], [W, 0]]
  p.area(s, C.stone, { tone: (u, v) => 0.66 - u * 0.45 - v * 0.1, size: 34, len: 100, angle: 1.1, patch: 0.7, wob: 0 }); p.clip(s, () => { for (let i = 0; i < 90; i++) { const x = p.r.r(0, W), y = p.r.r(0, H), q = p.r.r(20, 80), t = 0.72 - x / W * 0.45; p.area([[x, y], [x + q, y - q * 0.3], [x + q * 1.5, y + q * 0.3], [x + q * 0.8, y + q * 0.8], [x - q * 0.1, y + q * 0.6]], C.stone, { tone: (u, v) => t + 0.12 - v * 0.5, size: 12, wob: 3 }) } }); p.edge(curve(L, 4), C.stone[5], 9, 0.85, 0.15); for (const [x, y] of L) if (p.r.chance(0.6)) p.weed(x + 14, y, p.r.r(40, 130), { n: 5 })
  p.finish().save('city/cliff', sheet())
}
/** Another row of vaults, dim, seen through an arch. */
function farVault(p, cx, m, floor = 7) {
  p.area(archPts(cx - 0.85 * m, 2.6 * m, 1.7 * m, (floor - 2.6) * m, 0.9), ['#0b222c', '#143a43', '#235457'], { tone: (u, v) => 0.25 + v * 0.45, size: 14 })
  p.edge(archPts(cx - 0.85 * m, 2.6 * m, 1.7 * m, (floor - 2.6) * m, 0.9), '#5f9a8c', 7, 0.5, 0.2)
  for (const s of [-1, 1]) p.stroke([[cx + s * 1.15 * m, 3 * m], [cx + s * 1.15 * m, floor * m]], 15, '#2f6363', 0.8)
}
if (want('rocks')) { // 8 x 2.4 m: loose stones with ragged edges, laid over a seam between two pieces of ground
  const W = 8 * M, H = 2.4 * M, p = new Painting(W, H, 118), R = ['#0c1d26', '#173039', '#26454a', '#3d605e', '#5d8074']
  const stone = (x, y, s) => { const q = curve(Array.from({ length: 7 }, (_, k) => [x + Math.cos(k / 7 * 6.28) * s * p.r.r(0.75, 1.2), y + Math.sin(k / 7 * 6.28) * s * p.r.r(0.5, 0.8)]), 5, true), t = p.r.r(0.42, 0.62); p.area(q, R, { tone: (u, v) => t + 0.2 - v * 0.5 - u * 0.1, size: 8, wob: 1 }); p.edge(q.slice(18, 32), R[4], 3.5, 0.6, 0.2) }
  for (let i = 0; i < 90; i++) { const x = p.r.r(0.3, 7.7) * M, far = p.r.r(-1, 1), s = lerp(34, 11, Math.abs(far)) * p.r.r(0.7, 1.1); stone(x, H / 2 + far * 0.95 * M * (0.75 + 0.25 * Math.sin(x * 0.02)), Math.min(s, x - 4, W - x - 4)) }
  for (let i = 0; i < 9; i++) p.weed(p.r.r(0.5, 7.5) * M, H * 0.45, p.r.r(20, 60), { n: 4 })
  p.finish().save('city/rocks', { pixelsPerUnit: M, pivot: [0.5, 0.5] })
}
if (want('undercroft')) { // 37 x 8 m: vaults under the square; floor at 7 m; the crypt at the left end is taller
  const m = M, W = 37 * m, H = 8 * m, p = new Painting(W, H, 116)
  p.area(rect(0, 0, W, H), ['#10252f', '#1f3d45', '#34585a', '#55796f', '#7a9a86'], { tone: (u, v) => 0.5 - v * 0.2, size: 30, len: 70, wob: 0, angle: 1.4 })
  for (let j = 0; j < 9; j++) for (let x = -(j % 2) * 40; x < W; x += 84) if (p.r.chance(0.7)) p.edge([[x + 4, j * 58 + 4], [x + 76, j * 58 + 4]], '#5e8478', 4, 0.35, 0.3)
  for (let i = 0; i < 8; i++) { const x = (0.4 + i * 4.6) * m; p.area(archPts(x + 0.7 * m, 1.2 * m, 3.2 * m, 5.8 * m, 0.8), ['#0d2a34', '#17424b', '#28605f', '#4a877b'], { tone: (u, v) => 0.3 + v * 0.42, size: 20 })
    farVault(p, x + 2.3 * m, m); p.edge(archPts(x + 0.7 * m, 1.2 * m, 3.2 * m, 5.8 * m, 0.8), C.stone[4], 14, 0.8, 0.1); p.glow(x + 2.3 * m, 5.2 * m, 150, GLOW, i % 3 === 1 ? 0.4 : 0.18)

    p.area(rect(x - 0.35 * m, 1.6 * m, 0.7 * m, 5.4 * m), C.stone, { tone: (u, v) => 0.62 - u * 0.35 - v * 0.2, size: 11 }); p.edge([[x - 0.3 * m, 1.7 * m], [x - 0.3 * m, 7 * m]], C.stone[4], 6, 0.75, 0.15); cornice(p, x - 0.55 * m, 1.4 * m, 1.1 * m, 18); cornice(p, x - 0.5 * m, 6.6 * m, m, 24) }
  p.area(rect(0, 0, W, 0.55 * m), C.stone, { tone: (u, v) => 0.3 - v * 0.1, size: 14, wob: 2 }); for (let i = 0; i < 40; i++) p.weed(p.r.r(0, W), 0.45 * m, p.r.r(20, 110), { n: 4 })
  p.area(rect(0, 7 * m, W, m), C.stone, { tone: (u, v) => 0.62 - v * 0.5, size: 13, wob: 1.5, angle: 0 }); p.edge([[0, 7 * m + 4], [W, 7 * m + 4]], C.stone[5], 8, 0.8, 0.08); for (let i = 0; i < 26; i++) p.weed(p.r.r(0, W), 7.1 * m, p.r.r(20, 70), { up: 1, n: 4 })
  p.finish().save('city/undercroft', sheet())
}
if (want('terrace')) { const m = M, W = 20 * m, H = 8 * m, p = new Painting(W, H, 117); wall(p, 12, 20, W - 24, H - 20, C.stone, { t: 0.62, brick: 0.5 }); cornice(p, 0, 6, W, 34); p.moss([[0, 8], [W, 8]], 3); for (let i = 0; i < 4; i++) { const x = (1.6 + i * 4.6) * m; p.area(archPts(x, 2.2 * m, 2.9 * m, 5.8 * m), ['#0d2a34', '#17424b', '#28605f', '#4a877b'], { tone: (u, v) => 0.3 + v * 0.3, size: 18 }); farVault(p, x + 1.45 * m, m, 8); p.edge(archPts(x, 2.2 * m, 2.9 * m, 5.8 * m), C.stone[4], 13, 0.9, 0.08); p.weed(x + 1.4 * m, 2.3 * m, 110, { n: 7, spread: 50 }) } p.edge([[14, 40], [14, H]], C.stone[5], 7, 0.7, 0.2); deep(p, 0.4, 0.55); p.finish().save('city/terrace', sheet()) }
