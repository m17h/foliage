/** Boxes of tagged things on the screen, and the piece of screen around one that makes a useful picture (pure). */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

type Point = readonly [number, number, number]

/** The part of the view world bounds cover, or null when they are not in it. `project`: null behind the camera. */
export function boxOnView(bounds: { min: readonly number[]; max: readonly number[] }, project: (p: Point) => { x: number; y: number } | null, width: number, height: number): Box | null {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < 8; i++) {
    const p = project([bounds[i & 1 ? 'max' : 'min'][0]!, bounds[i & 2 ? 'max' : 'min'][1]!, bounds[i & 4 ? 'max' : 'min'][2]!])
    if (!p) continue
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return within({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, { x: 0, y: 0, width, height })
}

/** The part of `box` inside `area`; null when they don't meet. */
export function within(box: Box, area: Box): Box | null {
  const x = Math.max(box.x, area.x)
  const y = Math.max(box.y, area.y)
  const right = Math.min(box.x + box.width, area.x + area.width)
  const bottom = Math.min(box.y + box.height, area.y + area.height)
  return right >= x && bottom >= y ? { x, y, width: right - x, height: bottom - y } : null
}

const MIN_AROUND = { width: 360, height: 240 }

/** What the picture of `box` shows: the thing with its surroundings, inside `area`. */
export function pictureArea(box: Box, area: Box): Box {
  const width = Math.min(area.width, Math.max(MIN_AROUND.width, box.width * 1.9))
  const height = Math.min(area.height, Math.max(MIN_AROUND.height, box.height * 1.9))
  const clamp = (at: number, from: number, room: number) => Math.min(Math.max(at, from), from + room)
  return {
    x: clamp(box.x + box.width / 2 - width / 2, area.x, area.width - width),
    y: clamp(box.y + box.height / 2 - height / 2, area.y, area.height - height),
    width,
    height,
  }
}
