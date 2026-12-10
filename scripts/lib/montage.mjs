// Puts several PNG pictures side by side (cropped to a box around a point, optionally enlarged), for
// frame strips of a game in motion: node scripts/lib/montage.mjs out.png [--crop x,y,w,h] [--scale 2] in1.png in2.png ...
import { readFileSync, writeFileSync } from 'node:fs'
import { decodePng, encodePng } from './png.mjs'
const args = process.argv.slice(2)
const opt = (n) => { const i = args.indexOf(`--${n}`); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v }
const crop = opt('crop')?.split(',').map(Number) ?? null
const scale = Number(opt('scale') ?? 1)
const [out, ...files] = args
const pics = files.map((f) => decodePng(readFileSync(f)))
const box = crop ?? [0, 0, pics[0].width, pics[0].height]
const [cx, cy, cw, ch] = box
const W = files.length * (cw * scale + 4), H = ch * scale
const data = new Uint8Array(W * H * 4)
pics.forEach((p, k) => {
  for (let y = 0; y < ch * scale; y++) for (let x = 0; x < cw * scale; x++) {
    const sx = cx + Math.floor(x / scale), sy = cy + Math.floor(y / scale)
    if (sx < 0 || sy < 0 || sx >= p.width || sy >= p.height) continue
    const s = (sy * p.width + sx) * 4, t = (y * W + k * (cw * scale + 4) + x) * 4
    data.set([p.data[s], p.data[s + 1], p.data[s + 2], 255], t)
  }
})
writeFileSync(out, encodePng({ width: W, height: H, data }))
console.log(`${out}: ${W}x${H}`)
