// The Dunnock: a small old submarine, her arm, claw, screw and lamp. 110 px = 1 m.
import { Painting, C, PI, rect, ell, curve, wob, ramp, rgba, lerp } from './paint.mjs'
const U = 110, sheet = (px, py, more = {}) => ({ pixelsPerUnit: U, pivot: [px, py], ...more })

function rivets(p, pts, every) {
  let acc = 0
  for (let i = 1; i < pts.length; i++) { acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (acc > every) { acc = 0; const [x, y] = pts[i]; p.fill(ell(x + 0.8, y + 1, 2.7, 2.7, 0, 7, 10), C.brass[1], 0.9); p.fill(ell(x - 0.4, y - 0.5, 1.8, 1.8, 0, 7, 10), C.brass[5], 0.85) } }
}
function porthole(p, x, y, r) {
  p.fill(ell(x + 2, y + 2, r + 6, r + 6), C.brass[0], 0.7); p.area(ell(x, y, r + 5, r + 5), C.brass, { tone: (u, v) => 1 - (u + v) * 0.42, size: 4, angle: 1 }); p.edge(ell(x, y, r + 4, r + 4, PI, PI * 1.7), C.brass[5], 3, 0.9, 0)
  const o = ell(x, y, r, r); p.fill(o, '#f3b65a'); p.clip(o, () => { p.glow(x, y - r / 2, r * 1.6, '#ffe9a8', 0.7); p.stroke(ell(x, y, r - 4, r - 4, PI * 1.1, PI * 1.5), 3, '#fffbe0', 0.7) }); p.shade(o, [[0.5, '#8a4a20', 0], [1, '#5a2a18', 0.7]])
}

{ // ---- hull, facing right. 4.0 x 2.75 m
  const W = 440, H = 302, p = new Painting(W, H, 11), g = p.g
  const finT = curve([[70, 158], [30, 96], [14, 92], [22, 150], [34, 176]], 8), finB = curve([[34, 186], [18, 232], [12, 258], [34, 256], [88, 214]], 8)
  for (const f of [finT, finB]) { p.area(f, C.red, { tone: (u, v) => 0.62 - v * 0.35, size: 9, angle: 1.9 }); p.edge(f.slice(0, 22), C.red[4], 3, 0.8) }
  // skids
  p.area(curve([[128, 262], [150, 276], [300, 276], [326, 262], [322, 270], [300, 285], [150, 285], [124, 268]], 5), C.iron, { size: 5, angle: 0 })
  for (const x of [160, 226, 290]) p.stroke([[x, 240], [x - 3, 258], [x - 5, 278]], 8, C.iron[2], 0.95)
  p.edge([[146, 275], [300, 275]], C.iron[4], 2.5, 0.8)
  // conning tower, hatch, rail, periscope
  p.area(curve([[150, 100], [154, 48], [170, 34], [232, 32], [250, 46], [262, 104]], 8), C.brass, { tone: (u, v) => 0.72 - u * 0.45 - v * 0.12, size: 11, angle: 1.55 })
  p.edge([[156, 98], [158, 52], [172, 37], [228, 35]], C.brass[5], 5, 0.9, 0.1)
  p.area(curve([[164, 36], [168, 22], [200, 14], [232, 22], [238, 36]], 6), C.brass, { tone: u => 0.65 - u * 0.4, size: 6, angle: 0 }); p.edge([[168, 25], [198, 16], [220, 18]], C.brass[5], 3, 0.9)
  p.stroke([[186, 20], [186, 10], [214, 10], [214, 20]], 5, C.iron[2], 1)
  p.stroke([[246, 60], [247, 10], [252, 5], [272, 5]], 9, C.iron[2], 1); p.stroke([[244, 56], [245, 12]], 2.5, C.iron[5], 0.8); p.fill(ell(273, 6, 4, 6), C.glass[5])
  // hull: a fat painted cigar
  const hull = curve([[36, 170], [70, 128], [130, 104], [214, 96], [300, 102], [364, 126], [392, 172], [376, 218], [320, 248], [220, 256], [130, 248], [70, 214]], 12, true)
  p.area(hull, C.brass, { tone: (u, v) => 0.95 - Math.abs(v - 0.2) * 1.12 - Math.max(0, u - 0.7) * 0.4, size: 15, len: 58, angle: (u, v) => (v - 0.5) * (u - 0.5) * -1.2, patch: 0.3, density: 5 })
  p.clip(hull, () => {
    p.area([[20, 206], [130, 214], [260, 214], [400, 200], [420, 280], [20, 280]], C.red, { tone: (u, v) => 0.62 - v * 0.62, size: 11, len: 40, angle: 0, wob: 4 })
    p.edge([[40, 206], [130, 213], [260, 213], [392, 200]], C.bone[4], 5, 0.75, 0.3)
    for (const x of [96, 158, 262, 322]) {
      const s = []; for (let i = 0; i <= 20; i++) { const t = i / 20; s.push([x + Math.sin(t * PI) * (x > 214 ? 13 : -13), 92 + t * 172]) }
      p.stroke(s, 4, C.brass[0], 0.55); p.stroke(s.map(([a, b]) => [a - 3.5, b]), 2.4, C.brass[5], 0.45); rivets(p, s.map(([a, b]) => [a + 7, b]), 14)
    }
    for (let i = 0; i < 16; i++) p.dab(p.r.r(60, 370), p.r.r(112, 200), p.r.r(6, 26), p.r.r(3, 8), p.r.r(1.2, 1.9), p.r.pick([C.red[1], C.brass[1], C.green[3]]), 0.5)
    for (let i = 0; i < 26; i++) p.dab(p.r.r(50, 380), p.r.r(228, 256), p.r.r(6, 14), p.r.r(4, 8), 0.2, ramp(C.weed, p.r.r(0.2, 0.7)), 0.55)
  })
  p.shade(hull, [[0, '#fff2c8', 0], [0.55, '#234a55', 0], [1, '#0f2f3d', 0.8]], [0.12, 1])
  p.shade(hull, [[0, '#ffeebb', 0.32], [0.3, '#ffdd90', 0]], [0.1, 1], 'screen')
  p.edge(hull.slice(6, 50), C.brass[5], 6, 0.95, 0.12); p.edge(hull.slice(76, 118), C.glass[3], 3, 0.5, 0.35)
  porthole(p, 122, 158, 17); porthole(p, 188, 72, 14)
  // the big bow window with the pilot and the cat
  const px = 318, py = 160, R = 47
  p.fill(ell(px + 3, py + 4, R + 13, R + 13), C.brass[0], 0.75)
  p.area(ell(px, py, R + 11, R + 11), C.brass, { tone: (u, v) => 0.95 - (u + v) * 0.42, size: 8, angle: u => u * 3 })
  p.edge(ell(px, py, R + 9, R + 9, PI * 0.95, PI * 1.75), C.brass[5], 5, 1, 0.05); rivets(p, ell(px, py, R + 5.5, R + 5.5), 25)
  const win = ell(px, py, R, R); p.fill(win, '#3a2a24')
  p.clip(win, () => {
    p.area(rect(px - R, py - R, R * 2, R * 2), ['#4a2c20', '#8a4f28', '#d08a3c', '#f6bf62', '#ffe39a'], { tone: (u, v) => 0.78 - v * 0.5, size: 13, angle: 0.6 })
    p.glow(px - 18, py - 34, 60, '#ffd98a', 0.65)
    for (const [x, y, r] of [[px - 32, py - 14, 7], [px - 27, py + 5, 5]]) { p.fill(ell(x, y, r, r), C.brass[1]); p.fill(ell(x, y, r - 2, r - 2), C.bone[4]); p.line([[x, y], [x + 3, y - 3]], C.red[2], 1.4) }
    // pilot: coat, scarf, face, leather cap
    p.area(curve([[px - 26, py + 50], [px - 20, py + 22], [px + 2, py + 14], [px + 22, py + 22], [px + 28, py + 50]], 6), C.slate, { tone: u => 0.55 - u * 0.25, size: 7 })
    p.area(curve([[px - 13, py - 6], [px + 4, py - 14], [px + 18, py - 6], [px + 23, py + 3], [px + 17, py + 15], [px + 2, py + 18], [px - 11, py + 12]], 6, true), ['#5a2f2a', '#9a5a45', '#cf8b62', '#efb888', '#ffdcae'], { tone: u => 0.45 + u * 0.35, size: 5 })
    p.area(curve([[px - 16, py + 20], [px, py + 14], [px + 19, py + 17], [px + 17, py + 27], [px - 14, py + 28]], 5, true), C.red, { tone: () => 0.68, size: 5, angle: 0.1 })
    p.area(curve([[px - 18, py + 12], [px - 20, py - 12], [px - 6, py - 27], [px + 12, py - 24], [px + 20, py - 10], [px + 6, py - 9], [px - 4, py - 5], [px - 5, py + 12], [px - 12, py + 17]], 6, true), C.wood, { tone: (u, v) => 0.75 - v * 0.35, size: 5 })
    p.edge([[px - 14, py - 18], [px - 4, py - 25], [px + 10, py - 22]], C.wood[5], 3, 0.9)
    p.fill(ell(px + 11, py - 1, 2.3, 3), '#1a1418'); p.fill(ell(px + 11.8, py - 2, 0.9, 1), '#ffffff'); p.line([[px + 6, py - 6], [px + 15, py - 7]], '#4a2a22', 2); p.line([[px + 11, py + 10], [px + 17, py + 8.5]], '#7a3a30', 1.8); p.fill(ell(px + 5, py + 6, 4, 2.6), '#e07a58', 0.5)
    // the cat on the sill
    const kx = px + 29, ky = py + 27
    p.area(curve([[kx - 11, ky + 18], [kx - 10, ky], [kx, ky - 6], [kx + 9, ky], [kx + 11, ky + 18]], 5), ['#15131c', '#262230', '#403848', '#665a62', '#8f7f7c'], { tone: u => 0.4 - u * 0.2, size: 4 })
    p.fill(curve([[kx - 9, ky - 6], [kx - 9, ky - 17], [kx - 3, ky - 13], [kx + 3, ky - 13], [kx + 9, ky - 17], [kx + 8, ky - 5], [kx, ky]], 4, true), '#2a2534')
    for (const s of [-1, 1]) { p.fill(ell(kx + s * 3.6, ky - 7.5, 1.9, 2.3), '#ffe27a'); p.fill(ell(kx + s * 3.6, ky - 7.5, 0.7, 2), '#1a1418') }
    p.glow(px - 22, py - 26, 30, '#ffffff', 0.25); p.stroke(ell(px, py, R - 7, R - 7, PI * 1.08, PI * 1.42), 6, '#fffbe0', 0.6); p.stroke(ell(px, py, R - 6, R - 6, PI * 0.12, PI * 0.35), 4, C.glass[4], 0.45)
    const q = g.createRadialGradient(px, py, R * 0.7, px, py, R); q.addColorStop(0, 'rgba(20,14,20,0)'); q.addColorStop(1, 'rgba(20,14,20,.6)'); g.fillStyle = q; g.fillRect(px - R, py - R, R * 2, R * 2)
  })
  // lamp on the brow
  p.stroke([[340, 108], [352, 100], [362, 98]], 7, C.iron[1], 1)
  p.area(curve([[352, 92], [362, 74], [392, 70], [402, 78], [402, 104], [390, 110], [362, 106]], 6, true), C.iron, { tone: (u, v) => 0.7 - v * 0.5, size: 6 }); p.fill(ell(401, 91, 6, 15), C.brass[5]); p.fill(ell(403, 91, 3, 11), '#fffbe6'); p.edge([[356, 86], [366, 76], [392, 72]], C.iron[5], 3, 0.9)
  // a line of little flags
  p.stroke(curve([[250, 46], [290, 74], [345, 92]], 10), 2.2, C.bone[3], 0.8)
  ;[0.3, 0.55, 0.8].forEach((t, i) => { const x = lerp(250, 345, t), y = lerp(46, 92, t) + 9 * Math.sin(t * PI); p.fill([[x - 6, y], [x + 6, y + 3], [x - 1, y + 15]], [C.red[3], C.bone[4], C.green[3]][i]) })
  p.finish({ oil: 2, keep: 0.45, ridge: 0.18, grain: 7 }).save('sub/hull', sheet(214 / W, 1 - 172 / H))
}

{ // ---- screw: 6 frames of turning blades seen from the side
  const F = 6, w = 48, h = 116, p = new Painting(w * F, h, 5)
  for (let f = 0; f < F; f++) {
    const ox = f * w + w / 2, a = f / F * PI / 2
    for (const k of [0, 1]) {
      const s = Math.cos(a + k * PI / 2), z = Math.abs(Math.sin(a + k * PI / 2)), L = 48 * s; if (Math.abs(s) < 0.12) continue
      for (const m of [1, -1]) p.area(curve([[ox - 3, 58], [ox - 10 * z - 5, 58 + m * L * 0.6], [ox - 3, 58 + m * L], [ox + 9 * z + 4, 58 + m * L * 0.7]], 6, true), C.brass, { tone: () => 0.5 - 0.2 * m * Math.sign(s), size: 5, angle: 1.4 })
    }
    p.area(ell(ox, 58, 9, 11), C.brass, { tone: (u, v) => 0.9 - v * 0.7, size: 4 })
  }
  p.finish({ oil: 1, grain: 5 }).save('sub/screw', { pixelsPerUnit: U, pivot: [0.5, 0.5], frames: { type: 'grid', frameWidth: w, frameHeight: h }, animations: { turn: { frames: [0, 1, 2, 3, 4, 5], fps: 16 } } })
}

function limb(name, L, w0, w1, seed) { // points right, pivot at the left joint
  const W = L + 60, H = 60, p = new Painting(W, H, seed), y = 32, x0 = 30, x1 = 30 + L
  const hose = d => curve([[x0 + 6, y - w0 * 0.5 - 5 - d], [x0 + L * 0.5, y - w0 * 0.5 - 12 - d], [x1 - 8, y - w1 * 0.5 - 4 - d]], 8)
  p.stroke(hose(0), 5, C.iron[1], 1); p.stroke(hose(1), 1.8, C.iron[4], 0.8)
  p.area([[x0, y - w0 / 2], [x1, y - w1 / 2], [x1, y + w1 / 2], [x0, y + w0 / 2]], C.brass, { tone: (u, v) => 0.95 - v * 0.75, size: 6, len: 26, angle: 0 })
  p.edge([[x0 + 6, y - w0 / 2 + 1], [x1 - 4, y - w1 / 2 + 1]], C.brass[5], 3, 0.9, 0.1); p.edge([[x0 + 6, y + w0 / 2], [x1 - 4, y + w1 / 2]], C.brass[0], 3, 0.8, 0)
  for (let i = 1; i < 5; i++) p.fill(ell(lerp(x0, x1, i / 5), y, 4.5, 4.5), C.brass[0], 0.85)
  p.area(rect(x0 + L * 0.22, y + w0 * 0.3, L * 0.4, 8), C.iron, { tone: (u, v) => 0.8 - v * 0.6, size: 4, angle: 0 }); p.stroke([[x0 + L * 0.6, y + w0 * 0.3 + 4], [x1 - 14, y + 5]], 4, C.bone[4], 0.95)
  for (const [x, r] of [[x0, w0 * 0.72], [x1, w1 * 0.75]]) { p.fill(ell(x + 1, y + 1.5, r + 2, r + 2), C.iron[0]); p.area(ell(x, y, r, r), C.iron, { tone: (u, v) => 1 - (u + v) * 0.45, size: 4 }); p.fill(ell(x, y, r * 0.42, r * 0.42), C.brass[4]); p.edge(ell(x, y, r - 1, r - 1, PI, PI * 1.7), C.iron[5], 2, 0.9, 0) }
  p.finish({ oil: 1, grain: 6, keep: 0.5 }).save('sub/' + name, sheet(x0 / W, 1 - y / H))
}
limb('arm-upper', 187, 25, 19, 21); limb('arm-fore', 176, 20, 14, 22)

{ // claw: the wrist, and one finger (its pair is the same, flipped)
  const p = new Painting(60, 60, 31); p.area(curve([[14, 14], [34, 10], [50, 18], [50, 42], [34, 50], [14, 46]], 5, true), C.iron, { tone: (u, v) => 0.95 - v * 0.7, size: 5 }); p.edge([[14, 16], [34, 12], [48, 18]], C.iron[5], 3, 0.9, 0)
  p.fill(ell(30, 30, 8, 8), C.brass[1]); p.fill(ell(29, 29, 6, 6), C.brass[4]); p.finish({ oil: 1, grain: 5 }).save('sub/claw-wrist', sheet(0.35, 0.5))
  const q = new Painting(96, 64, 32), f = curve([[8, 48], [14, 26], [38, 10], [66, 14], [88, 40], [86, 54], [76, 46], [58, 30], [38, 28], [26, 40], [20, 54]], 7, true)
  q.area(f, C.brass, { tone: (u, v) => 0.95 - v * 0.6, size: 6, angle: 0.2 }); q.edge(f.slice(6, 28), C.brass[5], 3.5, 1, 0.05); q.edge(f.slice(36, 60), C.brass[0], 3, 0.8, 0.1)
  q.fill(ell(14, 46, 7, 7), C.iron[1]); q.fill(ell(13.5, 45, 4, 4), C.brass[4]); q.finish({ oil: 1, grain: 5 }).save('sub/claw-finger', sheet(14 / 96, 1 - 46 / 64))
}

{ // ---- her name, a piece of its own so it reads the right way round whichever way she turns
  const p = new Painting(136, 34, 5), g = p.g
  g.font = '23px Fell'; g.textAlign = 'center'; g.fillStyle = rgba(C.brass[0], 0.6); g.fillText('DUNNOCK', 69.5, 25.5); g.fillStyle = rgba(C.bone[4], 0.95); g.fillText('DUNNOCK', 68, 24)
  p.finish({ oil: 0, grain: 8 }).save('sub/name', sheet(0.5, 0.5))
}
