/**
 * Dense voxel grids and the operations collision building needs on them:
 * morphology (grow, shrink, closing), connected parts, smoothing. A grid is
 * x-fastest: index = x + nx * (y + ny * z).
 */

export interface GridShape {
  nx: number
  ny: number
  nz: number
}

export function gridIndex(g: GridShape, x: number, y: number, z: number): number {
  return x + g.nx * (y + g.ny * z)
}

/** 1D running max (r cells each way) along one axis of a binary grid, in place via a scratch line. */
function maxAlong(src: Uint8Array, dst: Uint8Array, g: GridShape, axis: 0 | 1 | 2, r: number, value: 0 | 1): void {
  const { nx, ny, nz } = g
  const len = axis === 0 ? nx : axis === 1 ? ny : nz
  const stride = axis === 0 ? 1 : axis === 1 ? nx : nx * ny
  const line = new Int32Array(len)
  const outer1 = axis === 0 ? ny : nx
  const outer2 = axis === 2 ? ny : nz
  for (let b = 0; b < outer2; b++) {
    for (let a = 0; a < outer1; a++) {
      const base = axis === 0 ? nx * (a + ny * b) : axis === 1 ? a + nx * ny * b : a + nx * b
      // Distance to the nearest cell equal to `value`, scanning both ways.
      let last = -1e9
      for (let i = 0; i < len; i++) {
        if (src[base + i * stride] === value) last = i
        line[i] = i - last
      }
      last = 1e9
      for (let i = len - 1; i >= 0; i--) {
        if (src[base + i * stride] === value) last = i
        const d = Math.min(line[i]!, last - i)
        dst[base + i * stride] = d <= r ? value : src[base + i * stride] === value ? value : (1 - value) as 0 | 1
      }
    }
  }
}

/** Grows solid cells (1) by `r` cells (a cube), separably. */
export function dilate(grid: Uint8Array, g: GridShape, r: number): Uint8Array {
  if (r <= 0) return grid
  const a = new Uint8Array(grid.length)
  const b = new Uint8Array(grid.length)
  maxAlong(grid, a, g, 0, r, 1)
  maxAlong(a, b, g, 1, r, 1)
  maxAlong(b, a, g, 2, r, 1)
  return a
}

/** Shrinks solid cells by `r` (grows the empty ones). */
export function erode(grid: Uint8Array, g: GridShape, r: number): Uint8Array {
  if (r <= 0) return grid
  const a = new Uint8Array(grid.length)
  const b = new Uint8Array(grid.length)
  maxAlong(grid, a, g, 0, r, 0)
  maxAlong(a, b, g, 1, r, 0)
  maxAlong(b, a, g, 2, r, 0)
  return a
}

/** Closing: fills holes and gaps up to about 2r cells wide without growing the outline. */
export function close(grid: Uint8Array, g: GridShape, r: number): Uint8Array {
  if (r <= 0) return grid
  return erode(dilate(grid, g, r), g, r)
}

/**
 * Labels 6-connected parts of solid cells. Returns the label per cell (0 =
 * empty, 1.. = part) and each part's cell count (index = label).
 */
export function components(grid: Uint8Array, g: GridShape): { labels: Int32Array; sizes: number[] } {
  const { nx, ny, nz } = g
  const labels = new Int32Array(grid.length)
  const sizes = [0]
  const stack = new Int32Array(grid.length)
  const sxy = nx * ny
  let next = 1
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start] || labels[start]) continue
    const label = next++
    let top = 0
    stack[top++] = start
    labels[start] = label
    let count = 0
    while (top) {
      const i = stack[--top]!
      count++
      const x = i % nx
      const y = Math.floor(i / nx) % ny
      const z = Math.floor(i / sxy)
      if (x > 0 && grid[i - 1] && !labels[i - 1]) { labels[i - 1] = label; stack[top++] = i - 1 }
      if (x < nx - 1 && grid[i + 1] && !labels[i + 1]) { labels[i + 1] = label; stack[top++] = i + 1 }
      if (y > 0 && grid[i - nx] && !labels[i - nx]) { labels[i - nx] = label; stack[top++] = i - nx }
      if (y < ny - 1 && grid[i + nx] && !labels[i + nx]) { labels[i + nx] = label; stack[top++] = i + nx }
      if (z > 0 && grid[i - sxy] && !labels[i - sxy]) { labels[i - sxy] = label; stack[top++] = i - sxy }
      if (z < nz - 1 && grid[i + sxy] && !labels[i + sxy]) { labels[i + sxy] = label; stack[top++] = i + sxy }
    }
    sizes.push(count)
  }
  return { labels, sizes }
}

/**
 * Removes solid parts smaller than `minCells`, and (when `maxSpan` > 0) parts
 * that fit in a box of `maxSpan` cells each way, except parts that touch the
 * grid's outer `margin` cells (they may continue in the next chunk).
 * Returns how many cells were removed.
 */
export function removeSmallParts(grid: Uint8Array, g: GridShape, minCells: number, margin = 0, maxSpan = 0): number {
  if (minCells <= 1 && maxSpan <= 0) return 0
  const { labels, sizes } = components(grid, g)
  const keep = new Uint8Array(sizes.length)
  for (let l = 1; l < sizes.length; l++) if (sizes[l]! >= minCells) keep[l] = 1
  if (maxSpan > 0) {
    // Each part's bounds; a big one that fits in the box goes too.
    const n = sizes.length
    const lo = new Int32Array(n * 3).fill(1 << 30)
    const hi = new Int32Array(n * 3).fill(-1)
    const { nx, ny, nz } = g
    for (let z = 0, i = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++, i++) {
          const l = labels[i]!
          if (!l || !keep[l]) continue
          const b = l * 3
          if (x < lo[b]!) lo[b] = x
          if (x > hi[b]!) hi[b] = x
          if (y < lo[b + 1]!) lo[b + 1] = y
          if (y > hi[b + 1]!) hi[b + 1] = y
          if (z < lo[b + 2]!) lo[b + 2] = z
          if (z > hi[b + 2]!) hi[b + 2] = z
        }
      }
    }
    for (let l = 1; l < n; l++) {
      const b = l * 3
      if (keep[l] && hi[b]! - lo[b]! < maxSpan && hi[b + 1]! - lo[b + 1]! < maxSpan && hi[b + 2]! - lo[b + 2]! < maxSpan) keep[l] = 0
    }
  }
  if (margin > 0) {
    const { nx, ny, nz } = g
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          if (x >= margin && x < nx - margin && y >= margin && y < ny - margin && z >= margin && z < nz - margin) {
            // Jump to the far margin of this row.
            if (x === margin) x = nx - margin - 1
            continue
          }
          const l = labels[x + nx * (y + ny * z)]!
          if (l) keep[l] = 1
        }
      }
    }
  }
  let removed = 0
  for (let i = 0; i < grid.length; i++) {
    const l = labels[i]!
    if (l && !keep[l]) {
      grid[i] = 0
      removed++
    }
  }
  return removed
}

/** Box blur of a binary grid into 0..1 floats (3 taps per axis, separable). */
export function smooth(grid: Uint8Array, g: GridShape): Float32Array {
  const { nx, ny, nz } = g
  const n = grid.length
  let a = new Float32Array(n)
  for (let i = 0; i < n; i++) a[i] = grid[i]!
  let b = new Float32Array(n)
  const strides = [1, nx, nx * ny]
  const lens = [nx, ny, nz]
  for (let axis = 0; axis < 3; axis++) {
    const s = strides[axis]!
    const len = lens[axis]!
    for (let i = 0; i < n; i++) {
      const c = axis === 0 ? i % nx : axis === 1 ? Math.floor(i / nx) % ny : Math.floor(i / (nx * ny))
      const prev = c > 0 ? a[i - s]! : a[i]!
      const next = c < len - 1 ? a[i + s]! : a[i]!
      b[i] = prev * 0.25 + a[i]! * 0.5 + next * 0.25
    }
    ;[a, b] = [b, a]
  }
  return a
}
