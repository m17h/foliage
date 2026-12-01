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

export interface ViewportHandle {
  /** Renders the current view to an image, scaled so its longest side is <= maxSize; `colliders`: physics outlines over it. */
  capture(maxSize?: number, options?: { colliders?: import('@shared/engine-rpc').CaptureColliders }): Promise<ViewportCapture>
  /** Frames the current selection (or the whole scene when nothing is selected). */
  focusSelection(): void
  /** 3D view: looks at a place in the world so a sphere of `radius` meters around it fills the view. */
  frameAround(center: [number, number, number], radius: number): void
  /** 3D view: looks at a place and marks it for a moment (the way-out notice's "Show me"); nothing in the scene changes. */
  showSpot?(at: [number, number, number], radius?: number): void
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
   * the middle of the view), side by side when there are several. One undo
   * step. Resolves the new entities' ids.
   */
  placeAssets(paths: string[], at?: { x: number; y: number }): Promise<string[]>
  /** Where something placed "at the view centre" goes: the surface (ground, terrain, objects) under the middle of the view. */
  groundAtViewCenter(): [number, number, number]
  /** Small JPEG data URLs of the scene from the current view with each mood ("none" = plain) applied. */
  renderMoodPreviews(ids: string[], width: number, height: number): Promise<(string | null)[]>
  /** Colour (no fog) and depth pictures of the scene, or of some objects, for making a splat (splats/make/capture.ts). */
  captureForSplat?(request: import('@/splats/make/capture').SplatCaptureRequest): Promise<import('@shared/splat/from-mesh').CaptureView[]>
  /** World-space box of objects (with their children), or of everything drawn; null when empty. */
  boundsOf?(ids: string[] | null): { min: [number, number, number]; max: [number, number, number] } | null
  /** The visible meshes of an object and its children (world matrices current). */
  meshesOf?(id: string): import('three').Mesh[]
  /** Shows the scene as `preview` makes it (a sequence's moment) without touching the document; null shows the document again. */
  setDocPreview?(preview: ((doc: import('@shared/scene').SceneDoc) => import('@shared/scene').SceneDoc) | null): void
  /** Opacity of drawn meshes and models for a preview; objects left out get theirs back exactly. */
  setPreviewOpacity?(values: readonly { id: string; opacity: number }[]): void
  /** A terrain object's ground as world-space triangles (for a splat's collider); null when it has none loaded. */
  terrainHeights?(id: string): { positions: Float32Array; indices: number[] } | null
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
