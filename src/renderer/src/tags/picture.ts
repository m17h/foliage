/** The small picture of a tagged thing that goes with the message: what the person saw, the thing outlined. */
import type { AgentTagPicture } from '@shared/agent-tags'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { pictureArea, type Box } from './boxes'

const MAX_SIDE = 560
const QUALITY = 0.82
/** Seen on any picture: a bright line in a dark one. */
const MARK = '#ff3df2'

const frames = () => new Promise<void>((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  setTimeout(resolve, 250)
})

/** `overlays`: also hide what floats over the view (menus, notes), when a menu was used to tag. */
export async function takePicture(box: Box, area: Box, options: { spot?: boolean; overlays?: boolean } = {}): Promise<AgentTagPicture | undefined> {
  const shown = pictureArea(box, area)
  const { dataset } = document.documentElement
  dataset.tagPicture = ''
  if (options.overlays) dataset.cleanCapture = ''
  let shot: Awaited<ReturnType<typeof requestShot>> = null
  try {
    await frames()
    shot = await requestShot(shown)
  } catch {
    // No picture: the exact ids and places go all the same.
  } finally {
    delete dataset.tagPicture
    if (options.overlays) delete dataset.cleanCapture
  }
  if (!shot) return undefined
  const picture = await draw(`data:image/png;base64,${shot.base64}`, (g, scale) => {
    const k = scale * (shot.width / shown.width)
    const x = (box.x - shown.x) * k
    const y = (box.y - shown.y) * k
    const line = (width: number, color: string) => {
      g.lineWidth = width
      g.strokeStyle = color
      g.beginPath()
      if (options.spot) {
        const [cx, cy, r] = [x + (box.width * k) / 2, y + (box.height * k) / 2, 11]
        g.arc(cx, cy, r, 0, Math.PI * 2)
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          g.moveTo(cx + dx * 4, cy + dy * 4)
          g.lineTo(cx + dx * (r + 7), cy + dy * (r + 7))
        }
      } else g.roundRect(x - 3, y - 3, box.width * k + 6, box.height * k + 6, 4)
      g.stroke()
    }
    line(5, 'rgba(0,0,0,.55)')
    line(2.5, MARK)
  }).catch(() => undefined)
  return picture && { ...picture, marked: true }
}

const requestShot = (area: Box) => bridge.invoke('app:pictureArea', { x: area.x, y: area.y, width: area.width, height: area.height })

/** An image file of the project, small. Tiny pixel art is enlarged so its pixels can be seen. */
export function filePicture(path: string): Promise<AgentTagPicture | undefined> {
  return draw(projectFileUrl(path, Date.now())).catch(() => undefined)
}

async function draw(url: string, over?: (g: CanvasRenderingContext2D, scale: number) => void): Promise<AgentTagPicture> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.src = url
  await image.decode()
  return paint(image, image.naturalWidth, image.naturalHeight, over)
}

export const bitmapPicture = (bitmap: ImageBitmap): AgentTagPicture => paint(bitmap, bitmap.width, bitmap.height)

function paint(image: CanvasImageSource, width: number, height: number, over?: (g: CanvasRenderingContext2D, scale: number) => void): AgentTagPicture {
  const longest = Math.max(width, height, 1)
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : longest < 128 ? Math.floor(256 / longest) : 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const g = canvas.getContext('2d')!
  // Art with see-through parts on a mid grey, so light and dark outlines both show.
  g.fillStyle = '#7a7f87'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.imageSmoothingEnabled = scale <= 1
  g.drawImage(image, 0, 0, canvas.width, canvas.height)
  over?.(g, scale)
  return { mimeType: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', QUALITY).split(',')[1]!, width: canvas.width, height: canvas.height }
}
