/**
 * A-B-A flicker in indexed animation frames: a pixel that is A, then B for
 * one frame, then A again, in a change of at most `maxSize` connected
 * pixels, reads as a pixel popping (a shading band or an edge pixel), not
 * as motion; real motion changes larger connected areas. Loops wrap around.
 * Used by the 3D-to-pixel baker (which repairs it, see bake/temporal.ts) and
 * by the pixel documents' animation checks (which report it).
 */
/** Positions (pixel indices) that are A-B-A at frame `t` (`before`, `at`, `after` are frames t-1, t, t+1). */
export function abaPixels(before: Uint8Array, at: Uint8Array, after: Uint8Array): number[] {
  const out: number[] = []
  for (let i = 0; i < at.length; i++) if (before[i] === after[i] && at[i] !== before[i]) out.push(i)
  return out
}

/**
 * Flicker at frame `cur`: connected groups (8-neighbours) of at most
 * `maxSize` pixels that changed since `prev` and all come back in `next`,
 * none of them on a thin part. Larger changes are motion.
 */
export function flickerAt(prev: FlickerFrame, cur: FlickerFrame, next: FlickerFrame, width: number, maxSize = 2, thin?: Uint8Array): number[][] {
  const w = width
  const h = cur.pixels.length / w
  const diff = new Uint8Array(w * h)
  for (let i = 0; i < diff.length; i++) if (cur.pixels[i] !== prev.pixels[i]) diff[i] = 1
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  const out: number[][] = []
  for (let start = 0; start < diff.length; start++) {
    if (!diff[start] || seen[start]) continue
    const component: number[] = []
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      component.push(i)
      const x = i % w
      const y = (i - x) / w
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (diff[j] && !seen[j]) {
            seen[j] = 1
            stack.push(j)
          }
        }
      }
    }
    if (component.length > maxSize) continue
    if (!component.every((i) => next.pixels[i] === prev.pixels[i])) continue
    if (thin && cur.part && prev.part && component.some((i) => thin[cur.part![i]!] || thin[prev.part![i]!])) continue
    out.push(component)
  }
  return out
}

export interface FlickerFrame {
  pixels: Uint8Array
  part?: Uint8Array
}

/** Flicker pixels over a sequence (cyclic for loops), as `flickerAt` finds them. */
export function countFlicker(frames: readonly FlickerFrame[], loop: boolean, width?: number, options: { maxSize?: number; thin?: Uint8Array } = {}): number {
  const n = frames.length
  if (n < 3) return 0
  const w = width ?? (frames[0] as { width?: number }).width ?? frames[0]!.pixels.length
  let total = 0
  for (let t = loop ? 0 : 1; t < (loop ? n : n - 1); t++) {
    for (const c of flickerAt(frames[(t - 1 + n) % n]!, frames[t]!, frames[(t + 1) % n]!, w, options.maxSize, options.thin)) total += c.length
  }
  return total
}
