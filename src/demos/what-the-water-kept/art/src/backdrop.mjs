// What lies behind and in front: two skies, the drowned skyline, open water,
// two depths of city, dark things close to the eye. And the screens' paper and brass.
import { Painting, C, PI, rect, ell, curve, archPts, wob, ramp, rgba, mix, lerp, rot, fbm, clamp, createCanvas } from './paint.mjs'
const only = process.argv[2], want = n => !only || only.split(',').some(o => n.startsWith(o))
const S = (u, px = 0.5, py = 0.5, more = {}) => ({ pixelsPerUnit: u, pivot: [px, py], ...more })

function sky(name, seed, R, sun, cloudR, stars) { // 48 x 18 m at 34 px
  const W = 48 * 34, H = 18 * 34, p = new Painting(W, H, seed)
  p.area(rect(0, 0, W, H), R, { tone: (u, v) => Math.pow(v, 1.25) * 0.95 + 0.03 - Math.abs(u - sun[0]) * 0.22 * v, size: 40, len: 190, angle: 0.03, patch: 0.22, wob: 0, density: 5, alpha: 0.5 })
  if (stars) for (let i = 0; i < 90; i++) { const x = p.r.r(0, W), y = p.r() * p.r() * H * 0.75; p.fill(ell(x, y, p.r.r(0.8, 2.2), p.r.r(0.8, 2.2), 0, 7, 8), '#f3f6da', p.r.r(0.3, 0.9)) }
  const sx = sun[0] * W, sy = sun[1] * H; p.glow(sx, sy, 330, sun[3], stars ? 0.5 : 0.22); p.glow(sx, sy, 130, sun[3], stars ? 0.5 : 0.3); p.area(ell(sx, sy, sun[2], sun[2]), stars ? [sun[3], '#fff6d8', '#fffdf0'] : ['#ffbe6e', '#ffd48c', '#ffe6b0'], { tone: (u, v) => 0.8 - v * 0.3, size: 9, patch: 0.7 })
  for (let i = 0; i < 22; i++) { const v = p.r(), y = H * (0.12 + v * 0.8), x = p.r.r(-0.1, 1.1) * W, L = p.r.r(160, 460) * (0.6 + v), th = p.r.r(14, 44); for (let k = 0; k < 16; k++) { const dx = p.r.r(-0.5, 0.5) * L, up = Math.cos(dx / L * PI) * th, yy = y - p.r() * up; const lit = clamp(1 - Math.hypot(x + dx - sx, yy - sy) / (W * 0.55)); p.dab(x + dx, yy, L * p.r.r(0.2, 0.42), p.r.r(9, 22), p.r.r(-0.06, 0.06), ramp(cloudR, 0.2 + v * 0.35 + lit * 0.45 - (y - yy < up * 0.3 ? 0.16 : -0.06)), 0.55) } }
  p.finish({ oil: 4, keep: 0.15, grain: 8 }).save('back/' + name, S(34, 0.5, 0))
}
if (want('sky')) {
  sky('sky-night', 301, ['#111b33', '#1b2d4d', '#2e4a66', '#567082', '#a08d88', '#e0a67e'], [0.7, 0.36, 30, '#f2e9bd'], ['#1a2742', '#2c3f5a', '#4c5d72', '#8b8088', '#d3a286', '#f7d3a0'], 1)
  sky('sky-dawn', 302, ['#35607f', '#5f8a9a', '#98aca2', '#d6b98e', '#e8a56c', '#e07f52'], [0.4, 0.8, 40, '#ffc878'], ['#5f6f8a', '#8c7f92', '#c49088', '#e3aa84', '#f2c896', '#f8dcae'], 0)
}
if (want('skyline')) { // roofs and spires above the water, 60 x 8 m at 32 px, seen against the sky
  const m = 32, W = 60 * m, H = 8 * m, p = new Painting(W, H, 303), K = ['#1d2f45', '#2b4359', '#40596b', '#66757c', '#968a86']
  for (const [n, t, hh] of [[17, 0.62, 0.62], [15, 0.36, 0.8], [12, 0.14, 0.62]]) for (let i = 0; i < n; i++) { const x = (i + p.r.r(0, 0.8)) / n * W, w = p.r.r(1.4, 3.4) * m, h = p.r.r(0.7, 3.2) * m * hh, k = p.r.i(0, 3), T = { tone: (u, v) => t + 0.22 - u * 0.2 + v * 0.2, size: 9 }
    if (k === 0) { p.area([[x, H], [x + w / 2, H - h * 2.1], [x + w, H]], K, T); p.edge([[x, H], [x + w / 2, H - h * 2.1]], '#e8b48c', 2.5, 0.5, 0.2) } else if (k === 1) { p.area([[x, H], [x, H - h * 0.6], [x + w / 2, H - h * 1.3], [x + w, H - h * 0.6], [x + w, H]], K, T); p.area(rect(x + w * 0.65, H - h * 1.35, 9, h * 0.6), K, T) } else if (k === 2) { p.area(curve([[x, H], [x + w * 0.05, H - h * 0.7], [x + w / 2, H - h * 1.15], [x + w * 0.95, H - h * 0.7], [x + w, H]], 6), K, T); p.stroke([[x + w / 2, H - h * 1.1], [x + w / 2, H - h * 1.6]], 3, K[1], 1) } else p.area(rect(x, H - h, w, h), K, T)
    if (p.r.chance(0.4)) p.fill(rect(x + w * 0.4, H - h * 0.5, 5, 8), '#ffce7a', 0.85) }
  p.wash([[0, '#ffffff', 0], [0.6, '#c79a8c', 0.05], [1, '#d9a58c', 0.4]], 'source-atop'); p.finish({ oil: 2 }).save('back/skyline', S(m, 0.5, 0))
}
if (want('water')) { // the open water itself, 72 x 60 m at 16 px, its top edge is the surface
  const W = 1152, H = 960, p = new Painting(W, H, 304); p.area(rect(0, 0, W, H), ['#0f3440', '#13434d', '#19545c', '#226a6e', '#2f7a7c', '#5daa98', '#a3d6b4'], { tone: (u, v) => 0.9 * Math.pow(1 - v, 1.45) + 0.09 - Math.abs(u - 0.45) * 0.12, size: 46, len: 210, angle: (u, v) => Math.sin(u * 5 + v * 4) * 0.35, patch: 0.26, wob: 0, density: 6, alpha: 0.42 }); p.finish({ oil: 5, keep: 0.1, grain: 5 }).save('back/water', S(16, 0.5, 1))
}
function dome(p, cx, y, r, K, t, u) { // ribs, a ring of small windows and a lantern on top
  for (const f of [-0.75, -0.42, 0, 0.42, 0.75]) p.stroke(ell(cx, y, r * Math.abs(f) + 0.5, r * 1.02, f < 0 ? PI : PI * 1.5, f < 0 ? PI * 1.5 : PI * 2), u * 0.08, ramp(K, t + 0.36 - f * 0.12), 0.45)
  p.area(rect(cx - r * 1.06, y - u * 0.75, r * 2.12, u * 0.8), K, { tone: a => t + 0.24 - a * 0.3, size: u * 0.2, angle: 0 }); for (let i = 0; i < 9; i++) p.fill(ell(cx + (i - 4) * r * 0.23, y - u * 0.36, u * 0.15, u * 0.2), ramp(K, t - 0.34), 0.8)
  p.area(rect(cx - r * 0.13, y - r * 1.27, r * 0.26, r * 0.28), K, { tone: a => t + 0.34 - a * 0.4, size: 5 }); p.fill(archPts(cx - r * 0.05, y - r * 1.22, r * 0.1, r * 0.2), '#a9ecd0', 0.55); p.area(ell(cx, y - r * 1.26, r * 0.15, r * 0.15, PI, PI * 2), K, { tone: () => t + 0.3, size: 4 }); p.line([[cx, y - r * 1.4], [cx, y - r * 1.62]], ramp(K, t), u * 0.07)
}
function city(name, W, H, u, seed, K, o) {
  const p = new Painting(W * u, H * u, seed), w = W * u, h = H * u
  for (const [n, dt, base] of [[o.n, o.fade, o.top], [Math.round(o.n * 0.8), 0, o.top + o.step]]) for (let i = 0; i < n; i++) {
    const bw = p.r.r(0.75, 1.35) * w / n, x = clamp(((i + p.r.r(-0.15, 0.35)) / n) * w, 0, w - bw), y = (base + p.r.r(0, o.vary)) * u, t = 0.5 + dt, kind = p.r.i(0, 5), T = { tone: (a, b) => t + 0.2 - a * 0.22 - b * 0.55, size: u * 0.5, angle: 1.5, patch: 0.4 }
    const draw = ox => { const X = x + ox; p.area(rect(X, y, bw, h - y), K, T)
      if (kind < 2) p.area([[X - 8, y + 2], [X + bw / 2, y - bw * 0.55], [X + bw + 8, y + 2]], K, { tone: (a, b) => t + 0.3 - a * 0.35, size: u * 0.35 }); else if (kind === 2) { // a steeple: belfry stage, slate spire with bands and little windows, a weathervane
        const s = bw * 0.29, cx = X + bw / 2, b = y - bw * 0.42, top = b - bw * 1.25, half = f => s * 1.12 * (1 - f), at = f => lerp(b, top, f)
        p.area(rect(cx - s, b, s * 2, bw * 0.44), K, { tone: a => t + 0.26 - a * 0.35, size: u * 0.3, angle: 1.5 }); for (const q of [-0.5, 0.5]) p.fill(archPts(cx + q * s - s * 0.26, b + bw * 0.1, s * 0.52, bw * 0.28), ramp(K, t - 0.34), 0.85)
        for (const q of [-1, 1]) p.area([[cx + q * s * 1.05 - s * 0.16, b], [cx + q * s * 1.05, b - bw * 0.3], [cx + q * s * 1.05 + s * 0.16, b]], K, { tone: () => t + 0.2, size: 5 })
        p.area([[cx - s * 1.12, b + 2], [cx, top], [cx + s * 1.12, b + 2]], K, { tone: a => t + 0.34 - a * 0.42, size: u * 0.28, angle: 0.1 })
        for (const f of [0.02, 0.2, 0.38, 0.56, 0.74]) p.stroke([[cx - half(f), at(f)], [cx, at(f) + 5], [cx + half(f), at(f)]], u * 0.09, ramp(K, t + 0.38), 0.5)
        for (const f of [0.1, 0.45]) p.fill(archPts(cx - s * 0.13, at(f) - s * 0.34, s * 0.26, s * 0.4), ramp(K, t - 0.34), 0.85)
        p.edge([[cx - s * 1.1, b], [cx, top]], ramp(K, t + 0.55), u * 0.1, 0.7, 0.2); p.line([[cx, top + 6], [cx, top - u * 1.1]], ramp(K, t), u * 0.07); p.line([[cx - u * 0.35, top - u * 0.7], [cx + u * 0.45, top - u * 0.7]], ramp(K, t), u * 0.07)
      } else if (kind === 3) p.area(ell(X + bw / 2, y + 3, bw * 0.48, bw * 0.5, PI, PI * 2), K, { tone: a => t + 0.34 - a * 0.35, size: u * 0.35 }), dome(p, X + bw / 2, y, bw * 0.48, K, t, u); else p.area(rect(X - 6, y - 7, bw + 12, 12), K, { tone: () => t + 0.35, size: 6, angle: 0 })
      p.edge([[X + 2, y], [X + 2, h * 0.86]], ramp(K, t + 0.4), u * 0.09, 0.55, 0.3)
      const c = Math.max(2, Math.round(bw / u / 1.5)), ws = u * 0.5; for (let r = 0; y + (r + 0.6) * u * 2 < h * 0.96; r++) for (let q = 0; q < c; q++) { const wx = X + (q + 0.5) / c * bw - ws / 2, wy = y + (r + 0.45) * u * 2, on = p.r.chance(o.lit); if (p.r.chance(0.14)) continue; p.fill((kind === 3 ? archPts : rect)(wx, wy, ws, u * 0.95), on ? '#a9ecd0' : ramp(K, t - 0.32), on ? 0.75 : 0.75); if (on) p.glow(wx + ws / 2, wy + u * 0.4, u * 1.5, '#8fe3c8', 0.3) } }
    draw(0)
  }
  for (let i = 0; i < o.n; i++) p.weed(p.r.r(0, w), p.r.r(0.3, 0.8) * h, u * 2.4, { ramp: K, n: 5 })
  p.wash([[0, '#ffffff', 0], [0.45, K[1], 0.1], [0.8, K[0], 0.6], [1, K[0], 0.95]], 'source-atop'); const g = p.g; g.save(); g.globalCompositeOperation = 'destination-out'; const q = g.createLinearGradient(0, h * 0.8, 0, h); q.addColorStop(0, 'rgba(0,0,0,0)'); q.addColorStop(1, 'rgba(0,0,0,1)'); g.fillStyle = q; g.fillRect(0, 0, w, h); g.restore()
  p.finish({ oil: 3, keep: 0.15, grain: 6 }).save('back/' + name, S(u, 0.5, 1))
}
if (want('far')) city('far-city', 44, 34, 26, 305, ['#0c2a36', '#143f4c', '#205a63', '#34787a', '#559a8e', '#84bda4'], { n: 9, fade: 0.12, top: 6, step: 6, vary: 6, lit: 0.05 })
if (want('mid')) city('mid-city', 48, 40, 32, 306, ['#081d28', '#0f303c', '#1a4852', '#2c6466', '#4d857a', '#80aa8e'], { n: 7, fade: 0.08, top: 8, step: 8, vary: 8, lit: 0.08 })

// ================= the screens: lettering, brass, paper
function lettering(p, text, x, y, size, font, R, o = {}) { // letters filled with paint, lit along the top
  const t = createCanvas(p.w, p.h), k = t.getContext('2d'); k.font = `${size}px ${font}`; k.textAlign = 'center'; k.fillStyle = '#fff'; k.fillText(text, x, y); const q = new Painting(p.w, p.h, p.seed + size); q.g.drawImage(t, 0, 0); q.g.globalCompositeOperation = 'source-atop'
  const w = k.measureText(text).width; for (let i = 0; i < w * size / 60; i++) { const px = x + p.r.r(-0.52, 0.52) * w, py = y - p.r.r(-0.3, 0.85) * size, v = clamp((y - py) / size); q.dab(px, py, size * 0.3, size * 0.07, 0.35 + p.r.r(-0.4, 0.4), ramp(R, 0.3 + v * 0.65 + p.r.r(-0.1, 0.1)), 0.75) }
  const g = p.g; g.save(); g.shadowColor = o.shadow ?? 'rgba(4,16,24,.85)'; g.shadowBlur = size * 0.12; g.shadowOffsetY = size * 0.035; g.drawImage(q.cv, 0, 0); g.shadowBlur = size * 0.4; g.globalAlpha = 0.6; g.drawImage(q.cv, 0, 0); g.restore(); g.drawImage(q.cv, 0, 0)
}
const cream = ['#7a5a3a', '#c4935a', '#edc98a', '#fbeec4', '#fffbe8']
if (want('ui')) {
  { const p = new Painting(1300, 560, 320); lettering(p, 'What the', 470, 170, 130, 'FellIt', cream); lettering(p, 'Water Kept', 650, 385, 262, 'Fell', cream)
    for (const [y, a] of [[438, 1], [456, 0.6]]) p.stroke(curve([[110, y], [260, y - 14], [420, y + 8], [600, y - 10], [780, y + 9], [960, y - 9], [1180, y + 2]], 12), 7, '#8fd6bd', 0.7 * a, { dry: 1 }); for (const [x, y, r] of [[1080, 160, 17], [1118, 118, 11], [1092, 86, 7], [1140, 70, 5]]) { p.fill(ell(x, y, r, r), '#bfeee0', 0.25); p.stroke(ell(x, y, r - 1, r - 1), 3, '#e4fff2', 0.9) } p.finish({ oil: 1, grain: 7 }).save('ui/title') }
  for (const [n, t] of [['won', 'Every last one'], ['lost', 'The water keeps you']]) { const p = new Painting(1100, 240, 321); if (n === 'won') p.stroke(curve([[170, 122], [400, 112], [700, 126], [930, 116]], 10), 170, '#0b2631', 1, { dry: 0.3, vary: 7 }); lettering(p, t, 550, 155, 116, 'Fell', n === 'won' ? cream : ['#3f6f74', '#7fb3a6', '#c8e4c4', '#f0fbe0']); p.finish({ oil: 1, grain: 7 }).save('ui/' + n) }
  { const p = new Painting(400, 400, 322), c = 200 // the air dial
    p.fill(ell(c + 5, c + 8, 186, 186), '#04121a', 0.5); p.area(ell(c, c, 182, 182), C.brass, { tone: (u, v) => 0.98 - (u + v) * 0.42, size: 16, angle: 0.8 }); p.edge(ell(c, c, 176, 176, PI * 0.95, PI * 1.7), C.brass[5], 9, 1, 0.03); p.edge(ell(c, c, 156, 156), C.brass[0], 7, 0.8, 0); p.area(ell(c, c, 150, 150), C.bone, { tone: (u, v) => 0.96 - (u + v) * 0.13, size: 22, patch: 0.4 }); for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2 + 0.39; p.fill(ell(c + Math.cos(a) * 168, c + Math.sin(a) * 168, 8, 8), C.brass[1]); p.fill(ell(c + Math.cos(a) * 168 - 2, c + Math.sin(a) * 168 - 2, 5, 5), C.brass[5]) }
    const A = t => PI * (0.8 + 1.4 * t); for (const [a, b, col] of [[0, 0.25, C.red[3]], [0.25, 0.5, C.brass[3]], [0.5, 1, '#4f9c86']]) p.stroke(ell(c, c, 122, 122, A(a), A(b), 30), 17, col, 0.95, { dry: 0.1 }); for (let i = 0; i <= 10; i++) { const a = A(i / 10), r = i % 5 ? 98 : 88; p.stroke([[c + Math.cos(a) * r, c + Math.sin(a) * r], [c + Math.cos(a) * 110, c + Math.sin(a) * 110]], i % 5 ? 4 : 7, '#2a2028', 1) } p.g.font = '50px Fell'; p.g.textAlign = 'center'; p.g.fillStyle = '#33262a'; p.g.fillText('AIR', c, 292); p.stroke(ell(c, c, 138, 138, PI * 1.1, PI * 1.45), 10, '#ffffff', 0.35); p.finish({ oil: 1, grain: 6 }).save('ui/dial')
    const n = new Painting(400, 400, 323); n.fill([[c - 32, c - 9], [c + 108, c - 2.5], [c + 108, c + 2.5], [c - 32, c + 9]].map(([a, b]) => [a + 3, b + 5]), '#04121a', 0.35); n.area([[c - 34, c - 9], [c + 108, c - 3], [c + 108, c + 3], [c - 34, c + 9]], C.red, { tone: (u, v) => 0.6 - v * 0.3, size: 5, angle: 0 }); n.area(ell(c, c, 20, 20), C.brass, { tone: (u, v) => 1 - (u + v) * 0.4, size: 7 }); n.finish({ oil: 1, grain: 4 }).save('ui/needle') }
  { const paper = (name, w, h, seed) => { const p = new Painting(w, h, seed), e = wob(rect(16, 16, w - 32, h - 34), 5, true, 0.03, seed); p.g.save(); p.g.shadowColor = 'rgba(3,14,20,.7)'; p.g.shadowBlur = 14; p.g.shadowOffsetY = 6; p.fill(e, '#e6d9b2'); p.g.restore(); p.area(e, ['#a48a5e', '#cdb685', '#e6d6ac', '#f5eac6', '#fdf7de'], { tone: (u, v) => 0.7 - v * 0.12, size: 30, len: 120, angle: 0.05, patch: 0.4, wob: 0 }); p.edge([...e, e[0]], '#9c7f52', 6, 0.5, 0.15); for (let i = 0; i < 5; i++) p.stroke(ell(p.r.r(0, w), p.r.r(0, h), 40, 36, p.r.r(0, 3), p.r.r(4, 6)), 5, '#a07f52', 0.16); p.clip(e, g => { g.globalCompositeOperation = 'destination-over' }); p.finish({ oil: 2, grain: 9 }).save('ui/' + name) }; paper('letter', 1100, 250, 324) }
  // one broad stroke of dark paint, behind every line of words
  { const p = new Painting(640, 120, 326); p.stroke(curve([[44, 62], [180, 57], [360, 64], [592, 59]], 10), 92, '#0b2631', 1, { dry: 0.25, vary: 7 }); p.stroke(curve([[52, 24], [220, 21], [400, 26], [580, 22]], 10), 4, '#4f8f86', 0.45); p.finish({ oil: 1, grain: 5 }).save('ui/brush') }
}
