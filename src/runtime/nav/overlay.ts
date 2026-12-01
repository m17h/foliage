/**
 * The navmesh drawn over the game (Play menu › Show walkable area, and
 * Claude's "navmesh" pictures): bright green where walkable ground ends,
 * faint green between its pieces, orange where each walker is headed. Asking
 * for it bakes the navmesh if nothing has yet (3D scenes; 2D has none).
 */
import type { Camera, WebGLRenderer } from 'three'
import type { Game } from '../api'
import { OutlineOverlay } from '../render/outline-overlay'
import { navWorldOf, type NavWorld } from '.'

/** The mesh lines of a big navmesh are made again at most this often while it changes (s). */
const REFRESH = 0.5

export class NavOverlay {
  private readonly overlay = new OutlineOverlay()
  private world: NavWorld | null = null
  private version = -1
  private madeAt = -Infinity

  constructor(private readonly game: Game) {}

  render(renderer: WebGLRenderer, camera: Camera): void {
    const world = navWorldOf(this.game)
    if (!world) {
      this.overlay.clear()
      return
    }
    const now = performance.now() / 1000
    if (world !== this.world || (world.version !== this.version && now - this.madeAt > REFRESH)) {
      this.world = world
      this.version = world.version
      this.madeAt = now
      const lines = world.meshLines()
      this.overlay.set('navEdge', lines.edges)
      this.overlay.set('navInner', lines.inner)
    }
    this.overlay.set('navPath', world.pathLines())
    this.overlay.render(renderer, camera)
  }

  dispose(): void {
    this.overlay.dispose()
  }
}
