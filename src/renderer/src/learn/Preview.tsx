/**
 * The small pictures of how-to entries, all made by the engine's own code:
 * the built-in character walking, effects playing, materials and terrains
 * as the engine draws them, demo pictures, and little scenes drawn here for
 * the rest (rain falling, parallax layers drifting, a 3D figure becoming
 * pixels). Moving pictures run only while on screen, at a calm frame rate,
 * and hold still for people who prefer less motion.
 */
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Database,
  Bot,
  Boxes,
  Brush,
  Camera,
  Clapperboard,
  Cuboid,
  FolderOpen,
  Gamepad2,
  Hand,
  ListTree,
  MousePointerClick,
  Move3d,
  PersonStanding,
  Play,
  Puzzle,
  Repeat2,
  Route,
  Shield,
  Skull,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Volume2,
  Waypoints,
  Weight,
  BoxSelect,
  Image as ImageIcon,
} from 'lucide-react'
import { builtinSpriteSheet } from '@shared/character2d/placeholder'
import { cachedKitSheet, kitSheetAsync, parseKitSprite } from '@shared/kit2d/catalog'
import { generateTerrain, type TerrainStart } from '@shared/terrain/generate'
import { renderTerrainMap } from '@shared/terrain/maps'
import { EffectThumbnail } from '@/effects/EffectPicker'
import { MaterialThumb } from '@/surfaces/MaterialThumb'
import { layerColors } from '@/terrain/map-image'
import { cn } from '@/lib/cn'
import type { HowToPreview } from './howto'

const W = 240
const H = 135

// --- one calm clock for every moving picture ------------------------------------------------------

type Tick = (t: number) => void
const ticks = new Set<Tick>()
let running = false
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

function loop(now: number) {
  if (!ticks.size) {
    running = false
    return
  }
  for (const tick of ticks) tick(now / 1000)
  // About 15 pictures a second: enough to read as moving, cheap beside the viewport.
  setTimeout(() => requestAnimationFrame(loop), 66)
}

function useTick(tick: Tick | null, active: boolean) {
  const ref = useRef(tick)
  ref.current = tick
  useEffect(() => {
    if (!active || !ref.current) return
    const fn: Tick = (t) => ref.current?.(t)
    if (reducedMotion()) {
      fn(1.2)
      return
    }
    ticks.add(fn)
    if (!running) {
      running = true
      requestAnimationFrame(loop)
    }
    return () => {
      ticks.delete(fn)
    }
  }, [active])
}

/** True while the element is (nearly) on screen. */
function useOnScreen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(([e]) => setOn(!!e?.isIntersecting), { rootMargin: '120px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, on]
}

// --- the built-in character -------------------------------------------------------------------------

interface SpriteFrames {
  frames: ImageBitmap[] | HTMLCanvasElement[]
  fps: number
  width: number
  height: number
  /** Rows the drawing actually covers in any frame (sheets leave room around it). */
  top: number
  bottom: number
}

const spriteCache = new Map<string, SpriteFrames | null>()

/** Kit art that arrived so far: pictures that hold still draw again when it changes. */
let artVersion = 0
const artListeners = new Set<() => void>()
const artAsked = new Set<string>()
const onArt = (listener: () => void) => {
  artListeners.add(listener)
  return () => void artListeners.delete(listener)
}

/** Null while the kit draws the sheet in the background (seconds for a character: never on the page's own time). */
function spriteFrames(sheetRef: string, animation?: string): SpriteFrames | null {
  const key = `${sheetRef}|${animation ?? ''}`
  if (spriteCache.has(key)) return spriteCache.get(key)!
  const kit = parseKitSprite(sheetRef)
  if (kit && !cachedKitSheet(kit)) {
    if (!artAsked.has(sheetRef)) {
      artAsked.add(sheetRef)
      void kitSheetAsync(kit).then(
        () => {
          artVersion++
          for (const listener of artListeners) listener()
        },
        () => undefined,
      )
    }
    return null
  }
  const built = builtinSpriteSheet(sheetRef)
  const grid = built?.sheet.frames
  if (!built || !grid || grid.type !== 'grid') {
    spriteCache.set(key, null)
    return null
  }
  const { frameWidth: fw, frameHeight: fh } = grid
  const columns = Math.max(1, Math.floor(built.image.width / fw))
  const anims = built.sheet.animations
  // "walk" on a sheet drawn in facings is "walk@down" (or "@right" for side views).
  const named = animation ? (anims[animation] ?? anims[`${animation}@down`] ?? anims[`${animation}@right`] ?? Object.entries(anims).find(([k]) => k.startsWith(`${animation}@`))?.[1]) : undefined
  const anim = named ?? anims['idle@down'] ?? anims.idle ?? Object.values(anims)[0]
  const indices = (anim?.frames ?? [0]).map((f) => (typeof f === 'number' ? f : 0))
  const whole = document.createElement('canvas')
  whole.width = built.image.width
  whole.height = built.image.height
  whole.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(built.image.data), built.image.width, built.image.height), 0, 0)
  const frames = indices.map((i) => {
    const c = document.createElement('canvas')
    c.width = fw
    c.height = fh
    c.getContext('2d')!.drawImage(whole, (i % columns) * fw, Math.floor(i / columns) * fh, fw, fh, 0, 0, fw, fh)
    return c
  })
  // The drawn part: the first and last rows with any pixel, across frames.
  let top = fh
  let bottom = 0
  for (const c of frames) {
    const data = c.getContext('2d')!.getImageData(0, 0, fw, fh).data
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        if (data[(y * fw + x) * 4 + 3]! > 8) {
          top = Math.min(top, y)
          bottom = Math.max(bottom, y + 1)
          break
        }
      }
    }
  }
  if (bottom <= top) {
    top = 0
    bottom = fh
  }
  const out = { frames, fps: anim?.fps ?? 8, width: fw, height: fh, top, bottom }
  spriteCache.set(key, out)
  return out
}

/** Draws the sprite with the bottom of its drawing (its feet) at y. */
function drawSprite(ctx: CanvasRenderingContext2D, sprite: SpriteFrames, t: number, x: number, y: number, scale: number) {
  const frame = sprite.frames[Math.floor(t * sprite.fps) % sprite.frames.length]!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(frame as CanvasImageSource, Math.round(x - (sprite.width * scale) / 2), Math.round(y - sprite.bottom * scale), sprite.width * scale, sprite.height * scale)
}

/** Whole-pixel scale that makes the drawing about `tall` pixels high. */
const fitScale = (sprite: SpriteFrames, tall: number) => {
  const exact = tall / Math.max(1, sprite.bottom - sprite.top)
  // Whole pixels when that is close enough; a small picture may use an in-between size rather than look tiny.
  return exact >= 2 ? Math.min(6, Math.floor(exact)) : Math.max(1, exact)
}

// --- drawn scenes -----------------------------------------------------------------------------------

type Draw = (ctx: CanvasRenderingContext2D, t: number) => void

const sky = (ctx: CanvasRenderingContext2D, top: string, bottom: string) => {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

function hills(ctx: CanvasRenderingContext2D, color: string, base: number, amp: number, freq: number, shift: number) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, H)
  for (let x = 0; x <= W; x += 4) ctx.lineTo(x, base - amp * (0.6 * Math.sin((x + shift) * freq) + 0.4 * Math.sin((x + shift) * freq * 2.3 + 1)))
  ctx.lineTo(W, H)
  ctx.fill()
}

const sprout = () => spriteFrames('builtin:sprout', 'walk')
const sproutDown = () => spriteFrames('builtin:sprout', 'walk@down')

/** Pictures other areas draw themselves (a tile map from the engine's own tiles...). */
const EXTRA_DRAWN = new Map<string, Draw>()
export function registerDrawnPreview(id: string, draw: Draw): void {
  EXTRA_DRAWN.set(id, draw)
}

const DRAWN: Record<string, Draw> = {
  'from-3d': (ctx, t) => {
    sky(ctx, '#1d2430', '#14181f')
    ctx.save()
    ctx.translate(0, 14)
    // A shaded figure turning, as a model would on the bake turntable.
    const turn = Math.cos(t * 1.4)
    const cx = 62
    const body = ctx.createRadialGradient(cx - 8 * turn, 70, 4, cx, 78, 30)
    body.addColorStop(0, '#d9a07a')
    body.addColorStop(1, '#7a3b2e')
    ctx.fillStyle = body
    ctx.beginPath()
    ctx.ellipse(cx, 84, 14 * (0.75 + 0.25 * Math.abs(turn)), 26, 0, 0, Math.PI * 2)
    ctx.fill()
    const head = ctx.createRadialGradient(cx - 5 * turn, 44, 2, cx, 48, 14)
    head.addColorStop(0, '#f1d2b4')
    head.addColorStop(1, '#a8775a')
    ctx.fillStyle = head
    ctx.beginPath()
    ctx.arc(cx, 48, 11, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(0,0,0,.35)'
    ctx.beginPath()
    ctx.ellipse(cx, 112, 20, 4, 0, 0, Math.PI * 2)
    ctx.fill()
    // The arrow, then the same character as pixels.
    ctx.fillStyle = '#8fa3bf'
    ctx.beginPath()
    ctx.moveTo(104, 64)
    ctx.lineTo(128, 64)
    ctx.lineTo(128, 58)
    ctx.lineTo(140, 68)
    ctx.lineTo(128, 78)
    ctx.lineTo(128, 72)
    ctx.lineTo(104, 72)
    ctx.fill()
    ctx.restore()
    const s = spriteFrames('builtin:kit/rich/top/knight', 'walk') ?? sproutDown()
    if (s) drawSprite(ctx, s, t, 186, 128, fitScale(s, 80))
  },
  rain: (ctx, t) => {
    sky(ctx, '#1b2330', '#2c3a4a')
    hills(ctx, '#223040', 96, 10, 0.03, 0)
    ctx.fillStyle = '#1a2430'
    ctx.fillRect(0, 112, W, H - 112)
    ctx.strokeStyle = 'rgba(180,205,235,.55)'
    ctx.lineWidth = 1
    for (let i = 0; i < 70; i++) {
      const x = (i * 37.7 + t * 40) % (W + 30) - 15
      const y = (i * 53.3 + t * 260) % (H + 20) - 10
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x - 3, y + 9)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(180,205,235,.4)'
    for (let i = 0; i < 9; i++) {
      const p = (t * 1.3 + i * 0.37) % 1
      ctx.beginPath()
      ctx.ellipse((i * 29 + 11) % W, 120 + (i % 3) * 4, 2 + p * 7, 1 + p * 2, 0, 0, Math.PI * 2)
      ctx.globalAlpha = 1 - p
      ctx.stroke()
      ctx.globalAlpha = 1
    }
  },
  layers: (ctx, t) => {
    sky(ctx, '#f0b37a', '#8a6fa8')
    ctx.fillStyle = 'rgba(255,240,200,.85)'
    ctx.beginPath()
    ctx.arc(176, 46, 16, 0, Math.PI * 2)
    ctx.fill()
    hills(ctx, '#7c6a9a', 86, 16, 0.025, t * 6)
    hills(ctx, '#5a4d7a', 102, 14, 0.04, t * 16)
    ctx.fillStyle = 'rgba(255,255,255,.12)'
    ctx.fillRect(0, 96, W, 10)
    hills(ctx, '#2d2a45', 120, 8, 0.07, t * 40)
  },
  light2d: (ctx, t) => {
    ctx.fillStyle = '#0d0f14'
    ctx.fillRect(0, 0, W, H)
    const flicker = 1 + 0.06 * Math.sin(t * 11) + 0.04 * Math.sin(t * 23)
    const g = ctx.createRadialGradient(150, 84, 2, 150, 84, 70 * flicker)
    g.addColorStop(0, 'rgba(255,190,110,.75)')
    g.addColorStop(1, 'rgba(255,140,60,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#3a2f2a'
    for (let x = 0; x < W; x += 16) ctx.fillRect(x, 112, 15, 23)
    ctx.fillStyle = '#ffcf7a'
    ctx.fillRect(148, 70, 4, 10)
    ctx.fillStyle = '#6b4a2e'
    ctx.fillRect(149, 80, 2, 32)
    const s = sprout()
    if (s) {
      ctx.globalAlpha = 0.95
      drawSprite(ctx, s, t, 104, 112, 3)
      ctx.globalAlpha = 1
    }
  },
  sliders: (ctx, t) => {
    sky(ctx, '#1e2a22', '#15201a')
    const v = 0.5 + 0.45 * Math.sin(t * 0.9)
    const blades = Math.round(10 + v * 70)
    for (let i = 0; i < blades; i++) {
      const x = (i * 97.13) % W
      const h = 10 + ((i * 13) % 14)
      ctx.strokeStyle = i % 3 ? '#5f9a4e' : '#7fbf5f'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x, 112)
      ctx.quadraticCurveTo(x + 2 + Math.sin(t * 2 + i) * 2, 112 - h / 2, x + 4 + Math.sin(t * 2 + i) * 3, 112 - h)
      ctx.stroke()
    }
    ctx.fillStyle = '#2a3a2c'
    ctx.fillRect(0, 112, W, H)
    ctx.fillStyle = '#3b4250'
    ctx.fillRect(40, 30, 160, 4)
    ctx.fillStyle = '#7aa2ff'
    ctx.fillRect(40, 30, 160 * v, 4)
    ctx.fillStyle = '#e8ecf4'
    ctx.beginPath()
    ctx.arc(40 + 160 * v, 32, 7, 0, Math.PI * 2)
    ctx.fill()
  },
  pixel: (ctx, t) => {
    ctx.fillStyle = '#1b1f27'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = 'rgba(255,255,255,.05)'
    for (let x = 0; x < W; x += 8) {
      ctx.beginPath()
      ctx.moveTo(x + 0.5, 0)
      ctx.lineTo(x + 0.5, H)
      ctx.stroke()
    }
    for (let y = 0; y < H; y += 8) {
      ctx.beginPath()
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(W, y + 0.5)
      ctx.stroke()
    }
    const s = spriteFrames('builtin:sprout', 'idle@down')
    if (s) drawSprite(ctx, s, t, 120, 122, 5)
  },
  play: (ctx, t) => {
    sky(ctx, '#8ec5ff', '#d9efff')
    hills(ctx, '#7fbf6a', 104, 6, 0.05, 0)
    ctx.fillStyle = '#5e8f48'
    ctx.fillRect(0, 112, W, H)
    const s = sprout()
    if (s) drawSprite(ctx, s, t, ((t * 40) % (W + 40)) - 20, 112, 3)
  },
  model: (ctx, t) => {
    sky(ctx, '#1d2633', '#141922')
    cube(ctx, 120, 72, 34, t * 0.7, ['#6fa8dc', '#3d6e9c', '#2a4d70'])
    floorShadow(ctx, 120, 112, 34)
  },
  animations: (ctx, t) => {
    sky(ctx, '#1d2633', '#141922')
    for (let i = 0; i < 3; i++) stickFigure(ctx, 64 + i * 56, 110, t + i * 0.33, i === 1 ? '#e8ecf4' : '#6b7689', i === 0 ? 0 : i === 1 ? 1 : 2)
  },
  enemy: (ctx, t) => {
    sky(ctx, '#2a2433', '#1b1722')
    ctx.fillStyle = '#3b3346'
    ctx.fillRect(0, 112, W, H)
    const x = 120 + 70 * Math.sin(t * 0.9)
    const dir = Math.cos(t * 0.9) >= 0 ? 1 : -1
    const squash = 1 + 0.12 * Math.sin(t * 9)
    pixelBlob(ctx, x, 112, squash, dir)
  },
  reusable: (ctx, t) => {
    sky(ctx, '#2a2620', '#1c1a16')
    const lit = Math.floor(t * 1.2) % 4
    for (let i = 0; i < 4; i++) crate(ctx, 48 + i * 48, 96, 22, i === 0 ? '#d1a35a' : i === lit ? '#c08a43' : '#8a6233', i === 0)
    ctx.fillStyle = 'rgba(209,163,90,.8)'
    ctx.font = '10px sans-serif'
    ctx.fillText('original', 30, 124)
  },
  kit: (ctx, t) => {
    sky(ctx, '#232832', '#171b22')
    for (let i = 0; i < 4; i++) cube(ctx, 70 + i * 34, 96 - (i % 2) * 6, 16, 0.6, ['#b9a68a', '#8a7a62', '#6c5f4c'])
    const k = Math.min(1, (t * 0.5) % 1.6)
    cube(ctx, 104, 40 + k * 44, 16, 0.6, ['#d6c3a3', '#a8957a', '#857660'])
  },
  brush: (ctx, t) => {
    sky(ctx, '#1e2a22', '#15201a')
    ctx.fillStyle = '#2b3b2c'
    ctx.fillRect(0, 90, W, H)
    const shown = Math.floor((t * 6) % 26)
    for (let i = 0; i < shown; i++) {
      const x = 22 + i * 7.5 + ((i * 37) % 9)
      const y = 108 + Math.sin(i * 1.7) * 12
      const r = 3 + ((i * 13) % 5)
      ctx.fillStyle = i % 3 ? '#4f7a3e' : '#7d8794'
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.strokeStyle = 'rgba(122,162,255,.8)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(22 + shown * 7.5, 108 + Math.sin(shown * 1.7) * 12, 16, 7, 0, 0, Math.PI * 2)
    ctx.stroke()
  },
  light: (ctx, t) => {
    ctx.fillStyle = '#12141a'
    ctx.fillRect(0, 0, W, H)
    const f = 1 + 0.05 * Math.sin(t * 7)
    const g = ctx.createRadialGradient(120, 40, 2, 120, 70, 90 * f)
    g.addColorStop(0, 'rgba(255,214,140,.7)')
    g.addColorStop(1, 'rgba(255,170,80,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#2c2f38'
    ctx.fillRect(0, 112, W, H)
    ctx.fillStyle = '#ffe0a0'
    ctx.beginPath()
    ctx.arc(120, 40, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#4a4f5c'
    ctx.fillRect(118, 47, 4, 65)
  },
  sound: (ctx, t) => {
    sky(ctx, '#1a2420', '#121a17')
    for (let i = 0; i < 40; i++) {
      const h = 6 + 38 * Math.abs(Math.sin(i * 0.5 + t * 3) * Math.sin(i * 0.13 + t))
      ctx.fillStyle = i % 2 ? '#6fcf97' : '#4ea877'
      ctx.fillRect(20 + i * 5, 68 - h / 2, 3, h)
    }
  },
  behaviors: (ctx, t) => card(ctx, 'Top-down character', [['Speed', 0.55 + 0.25 * Math.sin(t)], ['Run speed', 0.8], ['Turns', 0.35 + 0.2 * Math.sin(t * 0.7 + 1)]]),
  controls: (ctx, t) => {
    sky(ctx, '#1d2230', '#151924')
    const lit = ['W', 'A', 'S', 'D'][Math.floor(t * 1.5) % 4]
    key(ctx, 'W', 106, 40, lit === 'W')
    key(ctx, 'A', 76, 70, lit === 'A')
    key(ctx, 'S', 106, 70, lit === 'S')
    key(ctx, 'D', 136, 70, lit === 'D')
    key(ctx, 'Space', 76, 100, Math.floor(t * 1.5) % 6 === 5, 88)
  },
  plan: (ctx, t) => {
    sky(ctx, '#211d2b', '#17141f')
    const cards: [number, number, string][] = [[20, 30, 'Meet the hero'], [96, 70, 'Find the key'], [96, 18, 'Side quest'], [170, 46, 'Open the gate']]
    ctx.strokeStyle = 'rgba(187,135,252,.6)'
    ctx.lineWidth = 1.5
    for (const [a, b] of [[0, 1], [0, 2], [1, 3], [2, 3]] as const) {
      ctx.beginPath()
      ctx.moveTo(cards[a]![0] + 54, cards[a]![1] + 14)
      ctx.lineTo(cards[b]![0], cards[b]![1] + 14)
      ctx.stroke()
    }
    cards.forEach(([x, y, label], i) => {
      ctx.fillStyle = i === Math.floor(t * 0.8) % 4 ? '#3a2f52' : '#2a2438'
      ctx.fillRect(x, y, 54, 28)
      ctx.fillStyle = '#d9cdee'
      ctx.font = '8px sans-serif'
      ctx.fillText(label, x + 4, y + 17)
    })
  },
  attack: (ctx, t) => {
    sky(ctx, '#2a2024', '#1b1517')
    ctx.fillStyle = '#3a2c2e'
    ctx.fillRect(0, 112, W, H)
    const s = sprout()
    if (s) drawSprite(ctx, s, 0, 96, 112, 3)
    const p = (t * 1.6) % 1
    if (p < 0.45) {
      const a = -1.2 + (p / 0.45) * 2.2
      ctx.strokeStyle = `rgba(255,236,200,${1 - p / 0.45})`
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(110, 84, 34, a - 0.9, a)
      ctx.stroke()
    }
    pixelBlob(ctx, 160, 112, p < 0.45 ? 1 : 1 + 0.2 * Math.sin(p * 20), -1, p > 0.3 && p < 0.6)
  },
  layered: (ctx, t) => {
    sky(ctx, '#211d2b', '#17141f')
    const swing = Math.sin(t * 3) * 0.5
    ctx.save()
    ctx.translate(120, 92)
    const part = (x: number, y: number, w: number, h: number, angle: number, color: string) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.fillStyle = color
      ctx.fillRect(-w / 2, 0, w, h)
      ctx.strokeStyle = 'rgba(187,135,252,.7)'
      ctx.setLineDash([2, 2])
      ctx.strokeRect(-w / 2 - 2, -2, w + 4, h + 4)
      ctx.setLineDash([])
      ctx.restore()
    }
    part(-7, 0, 7, 24, swing, '#4d6fa3')
    part(7, 0, 7, 24, -swing, '#4d6fa3')
    part(0, -30, 20, 30, 0, '#c0504d')
    part(-13, -28, 6, 22, -swing, '#e8c39e')
    part(13, -28, 6, 22, swing, '#e8c39e')
    ctx.fillStyle = '#e8c39e'
    ctx.beginPath()
    ctx.arc(0, -42, 10, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  },
  sprite: (ctx, t) => {
    sky(ctx, '#232838', '#181c26')
    // Pictures in frames, the middle one coming in.
    const frames: [number, number, string, string][] = [[40, 44, '#6fae4f', '#cfe4f7'], [100, 34, '#c4543c', '#f6b26b'], [160, 44, '#5a4d7a', '#8a6fa8']]
    frames.forEach(([x, y, land, air], i) => {
      const lift = i === 1 ? 4 * Math.sin(t * 2) : 0
      ctx.fillStyle = '#e8ecf4'
      ctx.fillRect(x - 2, y - 2 + lift, 44, 56)
      ctx.fillStyle = air
      ctx.fillRect(x, y + lift, 40, 52)
      ctx.fillStyle = land
      ctx.beginPath()
      ctx.moveTo(x, y + 52 + lift)
      ctx.lineTo(x + 14, y + 26 + lift)
      ctx.lineTo(x + 24, y + 38 + lift)
      ctx.lineTo(x + 40, y + 20 + lift)
      ctx.lineTo(x + 40, y + 52 + lift)
      ctx.fill()
    })
  },
  coins: (ctx, t) => {
    sky(ctx, '#20263a', '#161a26')
    ctx.fillStyle = '#2e3a2c'
    ctx.fillRect(0, 112, W, H)
    for (let i = 0; i < 5; i++) {
      const spin = Math.abs(Math.cos(t * 3 + i * 0.8))
      const x = 40 + i * 40
      const y = 84 + Math.sin(t * 2 + i) * 4
      ctx.fillStyle = '#f2c94c'
      ctx.beginPath()
      ctx.ellipse(x, y, 9 * spin + 1.5, 9, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#b8862e'
      ctx.fillRect(x - Math.max(0.5, 2 * spin), y - 4, Math.max(1, 4 * spin), 8)
    }
    ctx.fillStyle = '#f2c94c'
    ctx.beginPath()
    ctx.arc(26, 24, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e8ecf4'
    ctx.font = 'bold 12px sans-serif'
    ctx.fillText(`× ${Math.floor(t * 1.5) % 100}`, 36, 28)
  },
}

// --- small drawing helpers --------------------------------------------------------------------------

function cube(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, turn: number, [top, left, right]: [string, string, string]) {
  const c = Math.cos(turn)
  const sn = Math.sin(turn)
  const p = (x: number, y: number, z: number): [number, number] => [cx + (x * c - z * sn) * s, cy + y * s + (x * sn + z * c) * s * 0.45]
  const face = (pts: [number, number][], color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(...pts[0]!)
    for (const q of pts.slice(1)) ctx.lineTo(...q)
    ctx.closePath()
    ctx.fill()
  }
  const sides: [number, number, number][][] = [
    [[-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1]],
    [[1, 0, -1], [1, 0, 1], [1, 1, 1], [1, 1, -1]],
    [[-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1]],
    [[-1, 0, -1], [1, 0, -1], [1, 1, -1], [-1, 1, -1]],
  ]
  // Back faces first (smaller depth), then the top.
  const depth = (f: [number, number, number][]) => f.reduce((sum, [x, , z]) => sum + (x * sn + z * c), 0)
  sides.sort((a, b) => depth(a) - depth(b)).forEach((f, i) => face(f.map(([x, y, z]) => p(x, y - 0.5, z)), i % 2 ? left : right))
  face([[-1, -0.5, -1], [1, -0.5, -1], [1, -0.5, 1], [-1, -0.5, 1]].map(([x, y, z]) => p(x!, y!, z!)), top)
}

function floorShadow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.fillStyle = 'rgba(0,0,0,.35)'
  ctx.beginPath()
  ctx.ellipse(x, y, r, r * 0.2, 0, 0, Math.PI * 2)
  ctx.fill()
}

function stickFigure(ctx: CanvasRenderingContext2D, x: number, ground: number, t: number, color: string, kind: number) {
  const phase = t * (kind === 2 ? 9 : kind === 1 ? 6 : 2)
  const swing = kind === 0 ? 0.08 * Math.sin(phase) : (kind === 2 ? 0.9 : 0.6) * Math.sin(phase)
  const bob = kind === 0 ? Math.sin(phase) : Math.abs(Math.sin(phase)) * (kind === 2 ? 4 : 2)
  const hip: [number, number] = [x, ground - 30 - bob]
  const neck: [number, number] = [x + (kind === 2 ? 4 : 0), hip[1] - 26]
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  const limb = (from: [number, number], a: number, len: number) => {
    ctx.beginPath()
    ctx.moveTo(...from)
    ctx.lineTo(from[0] + Math.sin(a) * len, from[1] + Math.cos(a) * len)
    ctx.stroke()
  }
  limb(hip, swing, 30)
  limb(hip, -swing, 30)
  ctx.beginPath()
  ctx.moveTo(...hip)
  ctx.lineTo(...neck)
  ctx.stroke()
  limb(neck, -swing * 0.8, 22)
  limb(neck, swing * 0.8, 22)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(neck[0], neck[1] - 9, 7, 0, Math.PI * 2)
  ctx.fill()
}

function pixelBlob(ctx: CanvasRenderingContext2D, x: number, ground: number, squash: number, dir: number, hurt = false) {
  const w = 30 * squash
  const h = 24 / squash
  ctx.fillStyle = hurt ? '#ffd0d0' : '#c95b6a'
  ctx.fillRect(Math.round(x - w / 2), Math.round(ground - h), Math.round(w), Math.round(h))
  ctx.fillRect(Math.round(x - w / 2 + 3), Math.round(ground - h - 3), Math.round(w - 6), 3)
  ctx.fillStyle = '#1b1722'
  ctx.fillRect(Math.round(x + dir * 5 - 2), Math.round(ground - h + 7), 4, 5)
  ctx.fillRect(Math.round(x + dir * 12 - 2), Math.round(ground - h + 7), 4, 5)
}

function crate(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string, ring: boolean) {
  ctx.fillStyle = color
  ctx.fillRect(x - s / 2, y - s, s, s)
  ctx.strokeStyle = 'rgba(0,0,0,.35)'
  ctx.lineWidth = 2
  ctx.strokeRect(x - s / 2 + 1, y - s + 1, s - 2, s - 2)
  ctx.beginPath()
  ctx.moveTo(x - s / 2 + 2, y - s + 2)
  ctx.lineTo(x + s / 2 - 2, y - 2)
  ctx.stroke()
  if (ring) {
    ctx.strokeStyle = 'rgba(209,163,90,.9)'
    ctx.setLineDash([3, 2])
    ctx.strokeRect(x - s / 2 - 4, y - s - 4, s + 8, s + 8)
    ctx.setLineDash([])
  }
}

function card(ctx: CanvasRenderingContext2D, title: string, rows: [string, number][]) {
  sky(ctx, '#1b2030', '#141824')
  ctx.fillStyle = '#232a3a'
  ctx.fillRect(40, 18, 160, 100)
  ctx.fillStyle = '#e8ecf4'
  ctx.font = 'bold 10px sans-serif'
  ctx.fillText(title, 50, 36)
  rows.forEach(([label, v], i) => {
    const y = 58 + i * 22
    ctx.fillStyle = '#9aa4b8'
    ctx.font = '9px sans-serif'
    ctx.fillText(label, 50, y + 3)
    ctx.fillStyle = '#3b4250'
    ctx.fillRect(110, y - 1, 78, 3)
    ctx.fillStyle = '#7aa2ff'
    ctx.fillRect(110, y - 1, 78 * v, 3)
    ctx.fillStyle = '#e8ecf4'
    ctx.beginPath()
    ctx.arc(110 + 78 * v, y + 0.5, 4, 0, Math.PI * 2)
    ctx.fill()
  })
}

function key(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, lit: boolean, w = 26) {
  ctx.fillStyle = lit ? '#6e7bff' : '#2c3344'
  ctx.fillRect(x, y, w, 26)
  ctx.fillStyle = lit ? '#ffffff' : '#9aa4b8'
  ctx.font = 'bold 11px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(label, x + w / 2, y + 17)
  ctx.textAlign = 'start'
}

/** Pictures that are a single symbol on a soft tile (calm, until an area draws its own). */
const ICONS: Record<string, { icon: LucideIcon; tint: string }> = {
  data: { icon: Database, tint: '#d1a35a' },
  layered: { icon: PersonStanding, tint: '#8b7cf6' },
  model: { icon: Cuboid, tint: '#5aa9e6' },
  animations: { icon: Repeat2, tint: '#5aa9e6' },
  enemy: { icon: Skull, tint: '#e0796f' },
  kit: { icon: Boxes, tint: '#d1a35a' },
  reusable: { icon: Puzzle, tint: '#d1a35a' },
  brush: { icon: Brush, tint: '#7fbf5f' },
  light: { icon: Sparkles, tint: '#f2c94c' },
  sound: { icon: Volume2, tint: '#6fcf97' },
  sprite: { icon: ImageIcon, tint: '#8b7cf6' },
  behaviors: { icon: Puzzle, tint: '#7aa2ff' },
  attack: { icon: Swords, tint: '#e0796f' },
  controls: { icon: Gamepad2, tint: '#7aa2ff' },
  plan: { icon: Waypoints, tint: '#bb87fc' },
  path: { icon: Route, tint: '#6e7bff' },
  sequence: { icon: Clapperboard, tint: '#e6a85a' },
  camera: { icon: Camera, tint: '#5aa9e6' },
  physics: { icon: Weight, tint: '#9aa4b2' },
  collision: { icon: BoxSelect, tint: '#9aa4b2' },
  scene: { icon: Clapperboard, tint: '#9aa4b2' },
  transform: { icon: Move3d, tint: '#9aa4b2' },
  assets: { icon: FolderOpen, tint: '#d1a35a' },
  objects: { icon: ListTree, tint: '#9aa4b2' },
  ai: { icon: Bot, tint: '#7aa2ff' },
  shield: { icon: Shield, tint: '#9aa4b2' },
  hand: { icon: Hand, tint: '#9aa4b2' },
  play: { icon: Play, tint: '#6fcf97' },
  pause: { icon: MousePointerClick, tint: '#f2c94c' },
  sliders: { icon: SlidersHorizontal, tint: '#7aa2ff' },
}

// --- moods ------------------------------------------------------------------------------------------

const MOOD_COLORS: Record<string, { top: string; bottom: string; sun: string; land: string; night?: boolean }> = {
  'clear-day': { top: '#5b9be6', bottom: '#cfe6ff', sun: '#fff6d8', land: '#5f8f4e' },
  'golden-hour': { top: '#6b5aa6', bottom: '#f6b26b', sun: '#ffe2a8', land: '#5a4a52' },
  overcast: { top: '#8c96a3', bottom: '#c5ccd4', sun: 'rgba(255,255,255,.25)', land: '#5c6b5a' },
  'foggy-morning': { top: '#a9b6c4', bottom: '#e6e4dc', sun: '#fff7e6', land: '#8d9a8f' },
  night: { top: '#0b1022', bottom: '#24304f', sun: '#e8eefc', land: '#141b2a', night: true },
  stormy: { top: '#2b2f3a', bottom: '#59606e', sun: 'rgba(255,255,255,.1)', land: '#2c332e' },
  stylized: { top: '#ff9a8b', bottom: '#ffd3a5', sun: '#fff1c1', land: '#6a9b7b' },
}

function drawMood(ctx: CanvasRenderingContext2D, id: string) {
  const c = MOOD_COLORS[id] ?? MOOD_COLORS['clear-day']!
  sky(ctx, c.top, c.bottom)
  if (c.night) {
    ctx.fillStyle = 'rgba(255,255,255,.8)'
    for (let i = 0; i < 40; i++) ctx.fillRect((i * 71.3) % W, (i * 37.9) % 70, 1, 1)
  }
  ctx.fillStyle = c.sun
  ctx.beginPath()
  ctx.arc(170, c.night ? 34 : 58, c.night ? 9 : 14, 0, Math.PI * 2)
  ctx.fill()
  hills(ctx, c.land, 104, 14, 0.03, 10)
  ctx.globalAlpha = 0.6
  hills(ctx, c.land, 92, 10, 0.02, 80)
  ctx.globalAlpha = 1
}

// --- terrains ---------------------------------------------------------------------------------------

const terrainCache = new Map<string, string>()

function terrainPicture(start: TerrainStart): string {
  const hit = terrainCache.get(start)
  if (hit) return hit
  const { doc, data } = generateTerrain({ start, seed: 7, size: 512, resolution: 64, scatter: false })
  const map = renderTerrainMap(data, doc, { kind: 'paint', size: 128, layerColors: layerColors({ path: '', doc, data, files: new Set(), encoded: new Map(), problems: [] }) })
  const canvas = document.createElement('canvas')
  canvas.width = map.width
  canvas.height = map.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(map.data), map.width, map.height), 0, 0)
  const url = canvas.toDataURL()
  terrainCache.set(start, url)
  return url
}

// --- demos ------------------------------------------------------------------------------------------

const DEMO_PICTURES = import.meta.glob<string>('../../../demos/*/preview.jpg', { eager: true, import: 'default', query: '?url' })

// --- the component ----------------------------------------------------------------------------------

/** Pictures move only while their card is hovered or focused (and in help cards), so a screen of them stays calm. */
const Playing = createContext(true)

function CanvasPicture({ draw, still, className }: { draw: Draw; still?: boolean; className?: string }) {
  const [ref, on] = useOnScreen<HTMLCanvasElement>()
  const playing = useContext(Playing)
  const paint = (t: number) => {
    const ctx = ref.current?.getContext('2d')
    if (ctx) draw(ctx, t)
  }
  const art = useSyncExternalStore(onArt, () => artVersion, () => artVersion)
  useEffect(() => paint(0.6), [art]) // eslint-disable-line react-hooks/exhaustive-deps
  useTick(still ? null : paint, on && playing)
  // Wide boxes trim the sky, never the ground or feet.
  return <canvas ref={ref} width={W} height={H} className={cn('block size-full object-cover object-bottom', className)} aria-hidden />
}

function SpritePicture({ sheet, animation }: { sheet: string; animation?: string }) {
  const draw = useMemo<Draw>(() => {
    const top = parseKitSprite(sheet)?.view === 'top'
    return (ctx, t) => {
      const s = spriteFrames(sheet, animation)
      const scale = s ? fitScale(s, 78) : 4
      if (top) {
        // Seen from above: a meadow with a few lighter tufts.
        ctx.fillStyle = '#4a7a3e'
        ctx.fillRect(0, 0, W, H)
        ctx.fillStyle = '#5a8c48'
        for (let i = 0; i < 26; i++) ctx.fillRect((i * 53) % W, (i * 31) % H, 4, 2)
        ctx.fillStyle = 'rgba(0,0,0,.25)'
        ctx.beginPath()
        ctx.ellipse(W / 2, 118, 6 * scale, 1.6 * scale, 0, 0, Math.PI * 2)
        ctx.fill()
      } else {
        sky(ctx, '#2a3342', '#1d232d')
        ctx.fillStyle = '#3e5a3a'
        ctx.fillRect(0, 118, W, H - 118)
        ctx.fillStyle = '#4f7247'
        ctx.fillRect(0, 118, W, 3)
      }
      if (s) drawSprite(ctx, s, t, W / 2, 124, scale)
    }
  }, [sheet, animation])
  return <CanvasPicture draw={draw} className="[image-rendering:pixelated]" />
}

/** An entry's picture, filling its box (16:9 works best). */
export const HowToPicture = memo(function HowToPicture({ preview, className, playing = true }: { preview?: HowToPreview; className?: string; playing?: boolean }) {
  return (
    <Playing.Provider value={playing}>
      <div className={cn('contents', !playing && '[&_[data-effect-strip]]:[animation-play-state:paused]')}>
        <Picture preview={preview} className={className} />
      </div>
    </Playing.Provider>
  )
})

function Picture({ preview, className }: { preview?: HowToPreview; className?: string }) {
  const box = cn('relative overflow-hidden bg-raised', className)
  if (!preview) return <div className={box} aria-hidden />
  switch (preview.kind) {
    case 'sprite':
      return (
        <div className={box}>
          <SpritePicture sheet={preview.sheet} animation={preview.animation} />
        </div>
      )
    case 'effect':
      return (
        <div className={box}>
          <EffectThumbnail effect={preview.ref} pixel={!!preview.pixel} className="absolute inset-0 size-full" />
        </div>
      )
    case 'material':
      return (
        <div className={box}>
          <MaterialThumb path={preview.ref} box={160} className="size-full object-cover" />
        </div>
      )
    case 'terrain':
      return (
        <div className={box}>
          <TerrainPicture start={preview.start} />
        </div>
      )
    case 'mood':
      return (
        <div className={box}>
          <CanvasPicture draw={(ctx) => drawMood(ctx, preview.id)} still />
        </div>
      )
    case 'demo': {
      const src = DEMO_PICTURES[`../../../demos/${preview.id}/preview.jpg`]
      return <div className={box}>{src ? <img src={src} alt="" draggable={false} className="size-full object-cover" /> : null}</div>
    }
    case 'drawn': {
      const draw = DRAWN[preview.id] ?? EXTRA_DRAWN.get(preview.id)
      if (draw) {
        return (
          <div className={box}>
            <CanvasPicture draw={draw} />
          </div>
        )
      }
      const icon = ICONS[preview.id] ?? { icon: Sparkles, tint: '#7aa2ff' }
      const Icon = icon.icon
      return (
        <div className={cn(box, 'flex items-center justify-center')} style={{ background: `radial-gradient(circle at 50% 45%, ${icon.tint}38, transparent 65%), var(--color-raised)` }} aria-hidden>
          <Icon size={44} strokeWidth={1.25} style={{ color: icon.tint }} />
        </div>
      )
    }
  }
}

function TerrainPicture({ start }: { start: HowToPreview & { kind: 'terrain' } extends { start: infer S } ? S : never }) {
  const [url, setUrl] = useState(() => terrainCache.get(start) ?? null)
  useEffect(() => {
    if (url) return
    // Generating takes a few milliseconds: after the first paint.
    const id = setTimeout(() => setUrl(terrainPicture(start)), 30)
    return () => clearTimeout(id)
  }, [start, url])
  return url ? <img src={url} alt="" draggable={false} className="size-full object-cover" /> : null
}
