/**
 * Imperative access to the live viewport for code outside the React tree
 * (keyboard shortcuts, menus, Engine RPC). The Viewport component registers
 * itself here while mounted.
 */
import type { ArrangeDirection } from './arrange'
export interface ViewportCapture {
  mimeType: 'image/png' | 'image/jpeg'
  base64: string
  width: number
  height: number
}

/** Where a picture is taken from: looking at `at` from `from`, or at `distance`. */
export interface CaptureFrom {
  at: [number, number, number]
  from?: [number, number, number]
  distance?: number
}

export interface ViewportHandle {
  /** Renders the current view to an image, scaled so its longest side is <= maxSize; `colliders`: physics outlines over it. */
  capture(maxSize?: number, options?: { colliders?: import('@shared/engine-rpc').CaptureColliders; size?: import('@shared/player-view').ViewSize }): Promise<ViewportCapture>
  /** Waits until a picture (from `view`, at `size`) can be drawn without freezing the window: `capture` does it for the view as it is. */
  prepareCapture?(options?: { view?: CaptureFrom; size?: import('@shared/player-view').ViewSize }): Promise<void>
  /** Frames the current selection (or the whole scene when nothing is selected). */
  focusSelection(): void
  /** 3D view: looks at a place in the world so a sphere of `radius` meters around it fills the view. */
  frameAround(center: [number, number, number], radius: number): void
  /** Looks at a place and marks it for a moment (the way-out notice's "Show me"); nothing in the scene changes. */
  showSpot?(at: [number, number, number], radius?: number): void
  /** Objects of the scene that need a picture or model, and how many have it (the loading box). */
  loading?(): { done: number; total: number }
  /** Returns the camera to the default overview of the scene. */
  resetView(): void
  /** Puts the editor camera at once: looking at \`at\` from \`from\`, or keeping its direction at \`distance\` meters (2D: centered, \`distance\` half the height shown). */
  viewFrom?(at: [number, number, number], from?: [number, number, number], distance?: number): void
  /** The editor camera as it is now, to put back with `restoreCamera` (the AI's pictures from elsewhere leave the user's view alone). */
  saveCamera?(): unknown
  /** Puts the camera back where `saveCamera` found it, without animating. */
  restoreCamera?(saved: unknown): void
  /** Brings the selected sprites forward / backward within their layer (their `order`). */
  arrange(direction: ArrangeDirection): void
  /** Flat 2D view: zooms so one image pixel covers one screen pixel (100%), keeping the center. */
  zoomToActualSize(): void
  /**
   * Adds images or sprite sheets of the project to the world as sprites,
   * placed exactly like a drop from Assets at `at` (viewport pixels; default
   * the middle of the view; or `{world}`: standing on that point of the world,
   * as drops on the paused game), side by side when there are several. One
   * undo step. Resolves the new entities' ids.
   */
  placeAssets(paths: string[], at?: { x: number; y: number } | { world: [number, number, number] }): Promise<string[]>
  /** The 2D grid cell in world units (Tool options' grid size at the scene's pixels per unit). */
  gridCell2d?(): number
  /** Where something placed "at the view centre" goes: the surface (ground, terrain, objects) under the middle of the view. */
  groundAtViewCenter(): [number, number, number]
  /** CSS-pixel position of a world point in the viewport (scene transitions' "Try it" closes an iris there). */
  worldToScreen?(x: number, y: number, z?: number): [number, number]
  /** An object's world bounds as drawn (with its children), or null when it is not in the view. */
  objectBounds?(id: string): { min: [number, number, number]; max: [number, number, number] } | null
  /** What a point of the view shows (view pixels), without selecting it: the object a click there would pick, and the place in the world (null: nothing but sky). */
  pointAt?(x: number, y: number): { id: string | null; at: [number, number, number] | null }
  /** The box an object covers on the view (view pixels), or null when it is not in the view. */
  screenBox?(id: string): { x: number; y: number; width: number; height: number } | null
  /** Where a world point is on the view (view pixels); null when it is behind the camera. */
  screenPoint?(at: readonly [number, number, number]): { x: number; y: number } | null
  /** Small JPEG data URLs of the scene from the current view with each mood ("none" = plain) applied. */
  renderMoodPreviews(ids: string[], width: number, height: number): Promise<(string | null)[]>
  /** Shows the scene as `preview` makes it (a sequence's moment) without touching the document; null shows the document again. */
  setDocPreview?(preview: ((doc: import('@shared/scene').SceneDoc) => import('@shared/scene').SceneDoc) | null): void
  /** Opacity of drawn meshes and models for a preview; objects left out get theirs back exactly. */
  setPreviewOpacity?(values: readonly { id: string; opacity: number }[]): void
}

let current: ViewportHandle | null = null

export function registerViewportHandle(handle: ViewportHandle): () => void {
  current = handle
  return () => {
    if (current === handle) current = null
  }
}

export function getViewportHandle(): ViewportHandle | null {
  return current
}
