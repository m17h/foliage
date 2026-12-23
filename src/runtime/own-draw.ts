/**
 * Drawing the frame yourself (`game.onDraw`): split screen, a rear mirror or minimap, portals, a render
 * pass before or after the engine's picture, or a renderer that is all your own. The engine stops drawing by itself
 * while something is registered; `frame.view()` draws its picture (look, shadows, effects, filters) as often as
 * wanted, each from its own camera into its own part of the screen.
 */
import { OrthographicCamera, PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { Entity } from './api'
import { currentOwner, runAs, type Owner } from './scope'

/** A part of the screen in fractions, from the top left: the right half is { x: 0.5, y: 0, width: 0.5, height: 1 }. */
export interface DrawRect { x: number; y: number; width: number; height: number }

export interface DrawFrame {
  readonly renderer: WebGLRenderer
  readonly scene: Scene
  /** The game's camera (`game.camera`). */
  readonly camera: PerspectiveCamera | OrthographicCamera
  /** The screen in CSS pixels (`renderer.setViewport` counts in these, from the bottom left). */
  readonly width: number
  readonly height: number
  /** The engine's picture of the scene, from `camera` (default the game's; an object with a camera, or any three.js camera) into `rect` (default the whole screen). */
  view(camera?: Entity | PerspectiveCamera | OrthographicCamera | null, rect?: DrawRect): void
}

export type DrawFunction = (frame: DrawFrame) => void

interface Host {
  renderer(): WebGLRenderer
  scene(): Scene
  camera(): PerspectiveCamera | OrthographicCamera
  size(): { width: number; height: number }
  /** Draws the scene as the engine does; `first`: the first time this frame. */
  draw(camera: PerspectiveCamera | OrthographicCamera, first: boolean): void
  persistent: Owner
  changed(): void
}

export class OwnDrawing {
  private readonly list: { fn: DrawFunction; owner: Owner }[] = []
  constructor(private readonly host: Host) {}

  add(fn: DrawFunction): () => void {
    if (typeof fn !== 'function') throw new TypeError('game.onDraw(fn) needs a function: game.onDraw((frame) => { frame.view() })')
    const entry = { fn, owner: currentOwner() ?? this.host.persistent }
    this.list.push(entry)
    this.host.changed()
    const remove = () => {
      const at = this.list.indexOf(entry)
      if (at >= 0) this.list.splice(at, 1)
      this.host.changed()
    }
    entry.owner.own(remove)
    return remove
  }

  clear(): void {
    this.list.length = 0
  }

  /** Runs the project's drawing. False: there is none (or its code failed), so the engine draws. */
  run(): boolean {
    let ran = false
    for (const entry of [...this.list]) {
      if (!entry.owner.live) continue
      let first = !ran
      const { renderer, scene, camera, size } = { renderer: this.host.renderer(), scene: this.host.scene(), camera: this.host.camera(), size: this.host.size() }
      const frame: DrawFrame = {
        renderer, scene, camera, ...size,
        view: (from, rect) => {
          this.view(renderer, cameraOf(from) ?? camera, rect, size, first)
          first = false
        },
      }
      const ok = runAs(entry.owner, 'draw', () => entry.fn(frame))
      // What the engine's own drawing expects to find.
      renderer.setRenderTarget(null)
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, size.width, size.height)
      if (ok) ran = true
      else this.list.splice(this.list.indexOf(entry), 1)
    }
    return ran
  }

  private view(renderer: WebGLRenderer, camera: PerspectiveCamera | OrthographicCamera, rect: DrawRect | undefined, size: { width: number; height: number }, first: boolean): void {
    if (!rect) return this.host.draw(camera, first)
    const width = Math.max(1, Math.round(rect.width * size.width))
    const height = Math.max(1, Math.round(rect.height * size.height))
    const x = Math.round(rect.x * size.width)
    const y = size.height - Math.round(rect.y * size.height) - height
    const back = fitTo(camera, width / height)
    renderer.setRenderTarget(null)
    renderer.setViewport(x, y, width, height)
    renderer.setScissor(x, y, width, height)
    renderer.setScissorTest(true)
    try {
      this.host.draw(camera, first)
    } finally {
      renderer.setRenderTarget(null)
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, size.width, size.height)
      back()
    }
  }
}

function cameraOf(from: Entity | PerspectiveCamera | OrthographicCamera | null | undefined): PerspectiveCamera | OrthographicCamera | null {
  if (!from) return null
  if (from instanceof PerspectiveCamera || from instanceof OrthographicCamera) return from
  const camera = from.camera
  if (!camera) throw new Error(`frame.view: "${from.name}" has no camera component.`)
  return camera
}

/** Gives a camera the shape of the part it draws into; returns what puts it back. */
function fitTo(camera: PerspectiveCamera | OrthographicCamera, aspect: number): () => void {
  if (camera instanceof PerspectiveCamera) {
    const was = camera.aspect
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    return () => {
      camera.aspect = was
      camera.updateProjectionMatrix()
    }
  }
  const { left, right } = camera
  const middle = (left + right) / 2
  const half = ((camera.top - camera.bottom) / 2) * aspect
  camera.left = middle - half
  camera.right = middle + half
  camera.updateProjectionMatrix()
  return () => {
    camera.left = left
    camera.right = right
    camera.updateProjectionMatrix()
  }
}
