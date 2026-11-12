/**
 * View-orientation gizmo in the viewport's top-right corner: axis-colored
 * bubbles for ±X/±Y/±Z drawn on a small 2D canvas. Clicking a bubble snaps
 * the view to look along that axis (clicking the axis you already look down
 * flips to the opposite side); dragging orbits the camera.
 */
import { Quaternion, Vector3 } from 'three'
import { AXIS_COLORS, THEME } from './constants'

export interface OrientationCallbacks {
  /** View along an axis: yaw/pitch in radians for the editor camera. */
  snap(axis: AxisDirection): void
  orbit(dx: number, dy: number): void
  /** Called on hover changes so the host can redraw. */
  changed(): void
}

export type AxisDirection = '+x' | '-x' | '+y' | '-y' | '+z' | '-z'

const SIZE = 96
const MARGIN = 8
const AXIS_LENGTH = 30
const BUBBLE = 9.5
const BUBBLE_NEG = 7.5

interface Bubble {
  dir: AxisDirection
  axis: number
  positive: boolean
  x: number
  y: number
  z: number
}

const DIRS: Array<{ dir: AxisDirection; axis: number; positive: boolean; v: Vector3 }> = [
  { dir: '+x', axis: 0, positive: true, v: new Vector3(1, 0, 0) },
  { dir: '-x', axis: 0, positive: false, v: new Vector3(-1, 0, 0) },
  { dir: '+y', axis: 1, positive: true, v: new Vector3(0, 1, 0) },
  { dir: '-y', axis: 1, positive: false, v: new Vector3(0, -1, 0) },
  { dir: '+z', axis: 2, positive: true, v: new Vector3(0, 0, 1) },
  { dir: '-z', axis: 2, positive: false, v: new Vector3(0, 0, -1) },
]

const _inv = new Quaternion()
const _v = new Vector3()

export class OrientationGizmo {
  readonly element: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly bubbles: Bubble[] = DIRS.map((d) => ({ dir: d.dir, axis: d.axis, positive: d.positive, x: 0, y: 0, z: 0 }))
  private hovered: AxisDirection | null = null
  private inside = false
  private dpr = 1
  private readonly lastQuaternion = new Quaternion(NaN, NaN, NaN, NaN)
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null

  constructor(private readonly callbacks: OrientationCallbacks) {
    const canvas = document.createElement('canvas')
    canvas.style.position = 'absolute'
    canvas.style.top = `${MARGIN}px`
    canvas.style.right = `${MARGIN}px`
    canvas.style.width = `${SIZE}px`
    canvas.style.height = `${SIZE}px`
    canvas.style.touchAction = 'none'
    canvas.style.zIndex = '2'
    this.element = canvas
    this.ctx = canvas.getContext('2d')!
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    canvas.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
  }

  /** Redraws for a camera orientation (no-op if nothing changed). */
  draw(cameraQuaternion: Quaternion, force = false): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (dpr !== this.dpr || this.element.width !== Math.round(SIZE * dpr)) {
      this.dpr = dpr
      this.element.width = Math.round(SIZE * dpr)
      this.element.height = Math.round(SIZE * dpr)
      force = true
    }
    if (!force && this.lastQuaternion.equals(cameraQuaternion)) return
    this.lastQuaternion.copy(cameraQuaternion)

    _inv.copy(cameraQuaternion).invert()
    const c = SIZE / 2
    for (let i = 0; i < DIRS.length; i++) {
      _v.copy(DIRS[i]!.v).applyQuaternion(_inv) // camera space: +x right, +y up, +z toward viewer
      const b = this.bubbles[i]!
      b.x = c + _v.x * AXIS_LENGTH
      b.y = c - _v.y * AXIS_LENGTH
      b.z = _v.z
    }
    this.paint()
  }

  private paint(): void {
    const ctx = this.ctx
    const dpr = this.dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, SIZE, SIZE)
    const c = SIZE / 2

    // Backdrop
    ctx.beginPath()
    ctx.arc(c, c, SIZE / 2 - 1, 0, Math.PI * 2)
    ctx.fillStyle = this.inside || this.drag ? 'rgba(255,255,255,0.075)' : 'rgba(12,13,16,0.28)'
    ctx.fill()

    const order = [...this.bubbles].sort((a, b) => a.z - b.z)
    for (const b of order) {
      const color = AXIS_COLORS[b.axis]!
      const hovered = this.hovered === b.dir
      // Fade bubbles pointing away from the viewer a little.
      const depthAlpha = 0.72 + 0.28 * (b.z * 0.5 + 0.5)
      ctx.globalAlpha = depthAlpha
      if (b.positive) {
        ctx.beginPath()
        ctx.moveTo(c, c)
        ctx.lineTo(b.x, b.y)
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.lineCap = 'round'
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(b.x, b.y, BUBBLE, 0, Math.PI * 2)
        ctx.fillStyle = color
        ctx.fill()
        if (hovered) {
          ctx.lineWidth = 2
          ctx.strokeStyle = '#ffffff'
          ctx.stroke()
        }
        ctx.globalAlpha = 1
        ctx.fillStyle = hovered ? '#ffffff' : THEME.app
        ctx.font = '700 10.5px "Inter Variable", Inter, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('XYZ'[b.axis]!, b.x, b.y + 0.5)
      } else {
        ctx.beginPath()
        ctx.arc(b.x, b.y, BUBBLE_NEG, 0, Math.PI * 2)
        ctx.fillStyle = hovered ? color : hexAlpha(color, 0.3)
        ctx.fill()
        ctx.lineWidth = 1.25
        ctx.strokeStyle = hovered ? '#ffffff' : hexAlpha(color, 0.85)
        ctx.stroke()
        if (hovered) {
          ctx.globalAlpha = 1
          ctx.fillStyle = '#ffffff'
          ctx.font = '700 8.5px "Inter Variable", Inter, system-ui, sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(`-${'XYZ'[b.axis]}`, b.x - 0.5, b.y + 0.5)
        }
      }
      ctx.globalAlpha = 1
    }
  }

  private hit(x: number, y: number): AxisDirection | null {
    // Front-most bubble wins.
    const order = [...this.bubbles].sort((a, b) => b.z - a.z)
    for (const b of order) {
      const r = (b.positive ? BUBBLE : BUBBLE_NEG) + 2
      if ((b.x - x) ** 2 + (b.y - y) ** 2 <= r * r) return b.dir
    }
    return null
  }

  private local(e: PointerEvent): [number, number] {
    const rect = this.element.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  private setHovered(dir: AxisDirection | null, inside: boolean): void {
    if (dir === this.hovered && inside === this.inside) return
    this.hovered = dir
    this.inside = inside
    this.element.style.cursor = dir ? 'pointer' : 'default'
    this.paint()
    this.callbacks.changed()
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return
    e.preventDefault()
    e.stopPropagation()
    try {
      this.element.setPointerCapture(e.pointerId)
    } catch {
      // ignore (synthetic pointer)
    }
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
  }

  private onPointerMove = (e: PointerEvent) => {
    const [x, y] = this.local(e)
    if (this.drag && e.pointerId === this.drag.id) {
      const dx = e.clientX - this.drag.x
      const dy = e.clientY - this.drag.y
      if (!this.drag.moved && dx * dx + dy * dy > 9) {
        this.drag.moved = true
        this.element.style.cursor = 'grabbing'
        this.setHovered(null, true)
      }
      if (this.drag.moved) {
        this.callbacks.orbit(dx, dy)
        this.drag.x = e.clientX
        this.drag.y = e.clientY
      }
      return
    }
    const c = SIZE / 2
    const inside = (x - c) ** 2 + (y - c) ** 2 <= (SIZE / 2) ** 2
    this.setHovered(inside ? this.hit(x, y) : null, inside)
  }

  private onPointerUp = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return
    const moved = this.drag.moved
    this.drag = null
    if (this.element.hasPointerCapture(e.pointerId)) this.element.releasePointerCapture(e.pointerId)
    const [x, y] = this.local(e)
    if (!moved && e.button === 0) {
      const dir = this.hit(x, y)
      if (dir) this.callbacks.snap(dir)
    }
    this.element.style.cursor = 'default'
    this.onPointerMove(e)
  }

  private onPointerCancel = () => {
    this.drag = null
    this.setHovered(null, false)
  }

  private onPointerLeave = () => {
    if (!this.drag) this.setHovered(null, false)
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.onPointerDown)
    this.element.removeEventListener('pointermove', this.onPointerMove)
    this.element.removeEventListener('pointerup', this.onPointerUp)
    this.element.removeEventListener('pointercancel', this.onPointerCancel)
    this.element.removeEventListener('pointerleave', this.onPointerLeave)
    this.element.remove()
  }
}

function hexAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}
