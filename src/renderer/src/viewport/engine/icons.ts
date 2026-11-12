/**
 * Billboard icon textures for entities without geometry (cameras, lights,
 * empties). Drawn once into canvases from 24x24 stroke paths (same visual
 * language as the UI's icon set) on a round chip.
 */
import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace, type Texture } from 'three'
import { THEME } from './constants'

export type IconKind = 'camera' | 'directional' | 'point' | 'spot' | 'ambient' | 'empty'
export type IconVariant = 'normal' | 'selected'

interface Glyph {
  paths: string[]
  circles?: Array<[number, number, number]>
  fill?: boolean
}

const GLYPHS: Record<IconKind, Glyph> = {
  camera: {
    paths: [
      'm16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5',
      'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
    ],
  },
  directional: {
    paths: [
      'M12 2v2',
      'M12 20v2',
      'm4.93 4.93 1.41 1.41',
      'm17.66 17.66 1.41 1.41',
      'M2 12h2',
      'M20 12h2',
      'm6.34 17.66-1.41 1.41',
      'm19.07 4.93-1.41 1.41',
    ],
    circles: [[12, 12, 4]],
  },
  point: {
    paths: [
      'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5',
      'M9 18h6',
      'M10 22h4',
    ],
  },
  spot: {
    paths: ['M12 2v5', 'M6 7h12l4 9H2l4-9Z', 'M9.17 16a3 3 0 1 0 5.66 0'],
  },
  ambient: {
    paths: [
      'M12 4h.01',
      'M20 12h.01',
      'M12 20h.01',
      'M4 12h.01',
      'M17.657 6.343h.01',
      'M17.657 17.657h.01',
      'M6.343 17.657h.01',
      'M6.343 6.343h.01',
    ],
    circles: [[12, 12, 4]],
  },
  empty: {
    paths: ['M12 3v6', 'M12 15v6', 'M3 12h6', 'M15 12h6'],
    circles: [[12, 12, 1.6]],
  },
}

const SIZE = 128

function drawIcon(kind: IconKind, variant: IconVariant): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  const c = SIZE / 2
  const empty = kind === 'empty'

  // Chip
  const radius = SIZE * 0.44
  ctx.beginPath()
  ctx.arc(c, c, radius, 0, Math.PI * 2)
  if (variant === 'selected') {
    ctx.fillStyle = THEME.accent
    ctx.fill()
    ctx.lineWidth = SIZE * 0.035
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.stroke()
  } else {
    ctx.fillStyle = empty ? 'rgba(19,21,25,0.72)' : 'rgba(22,24,29,0.9)'
    ctx.fill()
    ctx.lineWidth = SIZE * 0.03
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'
    ctx.stroke()
  }

  // Glyph
  const glyph = GLYPHS[kind]
  const scale = (SIZE * (empty ? 0.5 : 0.54)) / 24
  ctx.save()
  ctx.translate(c - 12 * scale, c - 12 * scale)
  ctx.scale(scale, scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = empty ? 2.2 : 2
  ctx.strokeStyle = '#ffffff'
  for (const d of glyph.paths) ctx.stroke(new Path2D(d))
  for (const [x, y, r] of glyph.circles ?? []) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
  return canvas
}

export class IconAtlas {
  private readonly textures = new Map<string, Texture>()

  get(kind: IconKind, variant: IconVariant): Texture {
    const key = `${kind}:${variant}`
    let texture = this.textures.get(key)
    if (!texture) {
      const t = new CanvasTexture(drawIcon(kind, variant))
      t.colorSpace = SRGBColorSpace
      t.minFilter = LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.anisotropy = 4
      texture = t
      this.textures.set(key, texture)
    }
    return texture
  }

  dispose(): void {
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
  }
}
