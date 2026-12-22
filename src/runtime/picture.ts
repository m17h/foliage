/**
 * The game laid out at another size for a moment, for a picture (the editor's "picture" message): the
 * AI judges the game in the player's wide view, not in the shape of the editor's panel.
 *
 * The page is resized like any window, so the HUD, cameras and custom code lay out by themselves. Two
 * things need care, both so that the person sees no change once the panel is back:
 *   - A camera kept inside the level's edges stands elsewhere in a wider view. While the game runs it
 *     moves there and would ease back afterwards; engine cameras therefore keep their own place for the
 *     panel (`homeViewOf`) and only draw from the other one. While the world stands still (paused, a
 *     title card) they get one call (`reframe`), and their object is put back exactly after.
 *   - Reports about the view (where the HUD is, the paused game's camera) are for the panel: none are
 *     sent meanwhile; the answer carries the HUD boxes of the picture.
 */
import { OrthographicCamera, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { UiBox } from '@shared/play'
import type { ViewSize } from '@shared/player-view'

type AnyCamera = PerspectiveCamera | OrthographicCamera

/** How much wider and higher the panel's view is than the picture's (1, 1: the same). */
export type HomeView = readonly [number, number]

/** Set on the camera drawn from while a picture is laid out. */
const HOME = 'homeView'

/** While a picture is laid out: the panel's view as shares of the one drawn now. Else null. For cameras that keep their view inside something. */
export function homeViewOf(camera: { userData?: Record<string, unknown> } | null | undefined): HomeView | null {
  return (camera?.userData?.[HOME] as HomeView | undefined) ?? null
}

/** Half the width and height a camera sees one meter away (orthographic: anywhere). */
export function halfView(camera: AnyCamera): [number, number] {
  if (camera instanceof OrthographicCamera) return [(camera.right - camera.left) / 2 / camera.zoom, (camera.top - camera.bottom) / 2 / camera.zoom]
  const half = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom
  return [half * camera.aspect, half]
}

/** What this needs of the game. */
export interface PictureHost {
  /** The size drawn at now. */
  size(): ViewSize
  camera(): AnyCamera
  /** The camera's object, when it has one, and its behaviors. */
  cameraObject(): { position: Vector3; quaternion: Quaternion; behaviors: Iterable<unknown> } | null
  /** Fits a camera as a view of this size would. */
  fit(size: ViewSize): void
  /** The world stands still: cameras do not follow by themselves. */
  still(): boolean
  loading(): boolean
  /** Frames drawn so far. */
  frames(): number
  /** Asks for a frame (a paused game draws only when asked). */
  draw(): void
  boxes(): UiBox[]
  answer(requestId: number, size: ViewSize, boxes: UiBox[]): void
  /** Everything is as it was: reports may go out again. */
  ended(): void
}

/** A page that never gets its new size (or a game too busy to draw) still answers. */
const LAYOUT_MS = 1500
/** Frames drawn at the new size before the picture: cameras, layers and the HUD follow the first. */
const FRAMES = 2

interface Waiting {
  requestId: number
  size: ViewSize | null
  since: number
  /** Frames drawn when the size had arrived. */
  from: number | null
}

export class PictureLayout {
  private home: ViewSize | null = null
  private kept: { object: { position: Vector3; quaternion: Quaternion }; position: Vector3; quaternion: Quaternion } | null = null
  private waiting: Waiting | null = null
  private marked: AnyCamera | null = null

  constructor(private readonly host: PictureHost, private readonly clock: () => number = () => performance.now()) {}

  /** The game is laid out for a picture (or on its way there or back). */
  get active(): boolean {
    return this.home !== null
  }

  /** Lays the game out for a picture of `size`; null: back to the panel. Answers once it is drawn like that. */
  request(requestId: number, size: ViewSize | null, home: ViewSize): void {
    if (size) this.home ??= { ...home }
    else if (!this.home) return this.host.answer(requestId, this.host.size(), [])
    // One that is still waiting gets no picture, and its asker is not left waiting.
    if (this.waiting) this.host.answer(this.waiting.requestId, this.host.size(), [])
    this.waiting = { requestId, size: size ? { ...size } : null, since: this.clock(), from: null }
    this.resized()
  }

  /** A picture drawn at `size` in this very task (the page itself keeps its size: a window that is not shown), then everything is as it was. */
  instant<T>(size: ViewSize, home: ViewSize, force: (size: ViewSize | null) => void, take: () => T): T {
    if (this.home) return take()
    this.home = { ...home }
    try {
      force(size)
      return take()
    } finally {
      force(null)
      this.home = null
      this.kept = null
      this.host.ended()
    }
  }

  /** The view's size changed (after its camera was fitted to it). */
  resized(): void {
    const { home, host } = this
    if (!home) return
    const camera = host.camera()
    if (this.marked && this.marked !== camera) delete this.marked.userData[HOME]
    this.marked = null
    const here = host.size()
    if (same(here, home)) {
      delete camera.userData[HOME]
      if (this.kept) {
        this.kept.object.position.copy(this.kept.position)
        this.kept.object.quaternion.copy(this.kept.quaternion)
        this.kept = null
      }
    } else {
      const wide = halfView(camera)
      host.fit(home)
      const panel = halfView(camera)
      host.fit(here)
      camera.userData[HOME] = [panel[0] / wide[0], panel[1] / wide[1]] satisfies HomeView
      this.marked = camera
      if (host.still()) this.reframe()
    }
    host.draw()
  }

  private reframe(): void {
    const object = this.host.cameraObject()
    if (!object) return
    this.kept ??= { object, position: object.position.clone(), quaternion: object.quaternion.clone() }
    for (const behavior of object.behaviors) {
      const reframe = (behavior as { reframe?: unknown } | null)?.reframe
      if (typeof reframe !== 'function') continue
      try {
        reframe.call(behavior)
      } catch {
        // The picture is taken from where the camera stands.
      }
    }
  }

  /** Once per turn of the loop, drawn or not. */
  frame(): void {
    const w = this.waiting
    const { host } = this
    if (!w || !this.home) return
    const late = this.clock() - w.since > LAYOUT_MS
    const arrived = same(host.size(), w.size ?? this.home)
    if (arrived) w.from ??= host.frames()
    if (!late && (!arrived || (!host.loading() && host.frames() - w.from! < FRAMES))) {
      host.draw()
      return
    }
    this.waiting = null
    if (!w.size) {
      this.home = null
      if (this.marked) delete this.marked.userData[HOME]
      this.marked = null
      this.kept = null
      host.ended()
      host.answer(w.requestId, host.size(), [])
      return
    }
    host.answer(w.requestId, host.size(), host.boxes())
  }
}

const same = (a: ViewSize, b: ViewSize) => Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1
