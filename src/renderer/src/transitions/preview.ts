/**
 * The small moving pictures of the transition picker: two tiny scenes (a day
 * meadow and a night one, each with a little player) and a transition
 * between them, drawn with the game's own transition code (runtime/transition).
 * In a pixel-art scene they are drawn in art pixels, like the game will.
 *
 * `cardTransition` works out the transition a card stands for, from the
 * scene's Game rules settings (what Try it plays and the pictures show).
 */
import type { BehaviorInfo } from '@shared/behavior'
import { resolveParams } from '@shared/behavior'
import type { SceneDoc } from '@shared/scene'
import { DEFAULT_TRANSITION, transitionLook, type TransitionSpec } from '@shared/transition/format'
import { coverAt, type TransitionPhase } from '@shared/transition/math'
import { drawTransition } from '@runtime/transition/draw'
import { sceneChangeTransition } from '@runtime/transition/rules'
import { TransitionMasks } from '@runtime/transition/masks'
import { projectFileUrl } from '@/lib/project-files'

/** The project's pictures used as transitions, for the tiles and "Try it". */
export const editorMasks = new TransitionMasks((path) => projectFileUrl(path), (message) => console.warn(message))

/** Art size of the little scenes. */
export const MINI_W = 48
export const MINI_H = 30
/** Where each little scene's player stands (fractions of the view). */
const PLAYERS = { a: { x: 0.3, y: 0.66 }, b: { x: 0.66, y: 0.6 } } as const

const scenes = new Map<string, HTMLCanvasElement>()

/** A little scene as a picture: art pixels (`pixel`) or a smooth one `scale` times larger. */
function miniScene(which: 'a' | 'b', pixel: boolean): HTMLCanvasElement {
  const key = `${which}${pixel ? 'p' : 's'}`
  const cached = scenes.get(key)
  if (cached) return cached
  const k = pixel ? 1 : 6
  const canvas = document.createElement('canvas')
  canvas.width = MINI_W * k
  canvas.height = MINI_H * k
  const c = canvas.getContext('2d')!
  c.imageSmoothingEnabled = !pixel
  c.scale(k, k)
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const disc = (x: number, y: number, r: number, color: string) => {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fill()
  }
  if (which === 'a') {
    const sky = c.createLinearGradient(0, 0, 0, MINI_H)
    sky.addColorStop(0, '#6fc3f2')
    sky.addColorStop(1, '#d6f0ff')
    c.fillStyle = sky
    c.fillRect(0, 0, MINI_W, MINI_H)
    disc(38, 7, 3.5, '#ffe27a')
    disc(10, 24, 11, '#86c96f')
    disc(34, 26, 13, '#73bb62')
    rect(0, 22, MINI_W, 8, '#5aa04a')
    rect(0, 25, MINI_W, 5, '#8a6440')
    rect(4, 21, 5, 1, '#3f8a39')
    rect(26, 21, 7, 1, '#3f8a39')
  } else {
    const sky = c.createLinearGradient(0, 0, 0, MINI_H)
    sky.addColorStop(0, '#1d1840')
    sky.addColorStop(1, '#4a3b7c')
    c.fillStyle = sky
    c.fillRect(0, 0, MINI_W, MINI_H)
    disc(11, 7, 3, '#f3efcf')
    for (const [x, y] of [[20, 4], [28, 9], [40, 5], [34, 13], [6, 14], [44, 11]] as const) rect(x, y, 1, 1, '#d9d4ff')
    rect(0, 22, MINI_W, 8, '#3b3166')
    rect(0, 23, MINI_W, 7, '#2a2350')
    rect(24, 15, 14, 2, '#5b4a99')
    rect(6, 18, 8, 2, '#5b4a99')
  }
  // The little player: a body, a head, a scarf.
  const p = PLAYERS[which]
  const px = Math.round(p.x * MINI_W)
  const py = Math.round(p.y * MINI_H)
  rect(px - 1, py - 4, 3, 4, which === 'a' ? '#e4574f' : '#f08a3c')
  rect(px - 1, py - 6, 3, 2, '#ffd8b0')
  rect(px - 1, py - 2, 1, 2, '#3a2a40')
  rect(px + 1, py - 2, 1, 2, '#3a2a40')
  scenes.set(key, canvas)
  return canvas
}

/** One frame of the loop: which scene shows, how covered, going out or in. */
export interface LoopMoment {
  scene: 'a' | 'b'
  phase: TransitionPhase
  p: number
}

/** The still picture of each kind (not pointed at): the moment that shows best what it does. */
const STILL: Record<string, number> = { fade: 0.5, dissolve: 0.5, iris: 0.75, wipe: 0.5, pixelate: 0.7, shutter: 0.5 }
export function stillMoment(spec: TransitionSpec | null): LoopMoment {
  return { scene: 'a', phase: 'out', p: spec ? (STILL[spec.kind] ?? 0.5) : 0 }
}

/** The loop of a preview: A, out, held, in on B, B, out, held, in on A; `t` in seconds. */
export function loopMoment(spec: TransitionSpec | null, t: number): LoopMoment {
  const out = spec ? Math.min(1.2, Math.max(0.3, spec.out)) : 0
  const inn = spec ? Math.min(1.2, Math.max(0.3, spec.in)) : 0
  const show = 0.7
  const hold = spec ? 0.15 : 0
  const half = show + out + hold + inn
  const local = ((t % (2 * half)) + 2 * half) % (2 * half)
  const first = local < half
  const u = first ? local : local - half
  const from: 'a' | 'b' = first ? 'a' : 'b'
  const to: 'a' | 'b' = first ? 'b' : 'a'
  if (!spec || u < show) return { scene: !spec && u >= show ? to : from, phase: 'out', p: 0 }
  if (u < show + out) return { scene: from, phase: 'out', p: coverAt(spec.ease, 'out', (u - show) / out) }
  if (u < show + out + hold) return { scene: from, phase: 'out', p: 1 }
  return { scene: to, phase: 'in', p: coverAt(spec.ease, 'in', (u - show - out - hold) / inn) }
}

const overlays = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>()

/** Draws a moment of a transition between the little scenes onto a tile's canvas. */
export function drawPreview(canvas: HTMLCanvasElement, spec: TransitionSpec | null, moment: LoopMoment, pixel: boolean): void {
  const c = canvas.getContext('2d')
  if (!c) return
  const W = canvas.width
  const H = canvas.height
  const picture = miniScene(moment.scene, pixel)
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.imageSmoothingEnabled = !pixel
  c.clearRect(0, 0, W, H)
  c.drawImage(picture, 0, 0, W, H)
  if (!spec || moment.p <= 0) return
  let overlay = overlays.get(canvas)
  if (!overlay) {
    overlay = document.createElement('canvas')
    overlays.set(canvas, overlay)
  }
  if (overlay.width !== W) overlay.width = W
  if (overlay.height !== H) overlay.height = H
  const o = overlay.getContext('2d')
  if (!o) return
  const player = PLAYERS[moment.scene]
  drawTransition(o, {
    spec,
    phase: moment.phase,
    p: moment.p,
    width: W,
    height: H,
    artPixel: pixel ? W / MINI_W : 0,
    scale: Math.max(1, W / 120),
    point: { x: player.x * W, y: (player.y - 0.1) * H },
    picture,
    mask: spec.kind === 'picture' && spec.picture ? editorMasks.get(spec.picture) : null,
    // A tiny picture: blocks as big, for its size, as a game's on a big screen look.
    blockHeight: H * 3,
  })
  c.drawImage(overlay, 0, 0)
}

/** Stored settings of a behavior on an object, with its defaults. */
function settingsOf(info: BehaviorInfo | undefined, stored: unknown): Record<string, unknown> | null {
  if (!info) return null
  return resolveParams(info, stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : undefined)
}

/**
 * The transition a card's choice stands for: `value` a kind (with the scene's
 * Game rules color and times), "auto" (Game rules' own), "none" (null). The
 * Game rules card passes its own object.
 */
export function cardTransition(doc: Pick<SceneDoc, 'entities'> | null, behaviors: readonly BehaviorInfo[], value: string, rulesId?: string): TransitionSpec | null {
  if (value === 'none') return null
  const holder = doc?.entities.find((e) => (rulesId ? e.id === rulesId : !!(e.components.behaviors as Record<string, unknown> | undefined)?.GameRules))
  const stored = (holder?.components.behaviors as Record<string, unknown> | undefined)?.GameRules
  const params = settingsOf(behaviors.find((b) => b.name === 'GameRules'), stored)
  let base: TransitionSpec | null = DEFAULT_TRANSITION
  if (params) {
    base = sceneChangeTransition({
      transition: String(params.transition ?? 'fade'),
      transitionTime: Number(params.transitionTime ?? 0.5),
      transitionColor: String(params.transitionColor ?? '#000000'),
      transitionOut: Number(params.transitionOut ?? 0),
      transitionIn: Number(params.transitionIn ?? 0),
      transitionEase: String(params.transitionEase ?? 'smooth'),
      transitionEdge: String(params.transitionEdge ?? 'soft'),
      transitionDirection: String(params.transitionDirection ?? 'right'),
    })
    const at = params.transitionAt
    if (base && typeof at === 'string' && at) base = { ...base, at: { object: at } }
  }
  if (value === 'auto') return base
  const { picture: _picture, own: _own, ...rest } = base ?? DEFAULT_TRANSITION
  // A name the editor doesn't know is one the game's code draws (it shows as a fade here).
  return { ...rest, ...(transitionLook(value) ?? { kind: 'own' as const, own: value }) }
}
