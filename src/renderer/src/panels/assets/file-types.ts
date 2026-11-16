/** File type classification for the assets browser: icon, tint, label. */
import {
  Box,
  Boxes,
  Brush,
  Braces,
  Clapperboard,
  File,
  FileCode,
  FileImage,
  FileText,
  FileVolume,
  Folder,
  GalleryThumbnails,
  PersonStanding,
  Settings2,
  Sparkle,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { SCENE_FILE_SUFFIX } from '@shared/scene'
import { isImagePath, isSpriteSheetPath } from '@shared/sprite'
import { isRigPath } from '@shared/rig/format'

export type FileKind = 'folder' | 'object' | 'scene' | 'sprite' | 'character' | 'pixel' | 'image' | 'model' | 'splat' | 'audio' | 'code' | 'json' | 'config' | 'markdown' | 'other'

export interface FileKindInfo {
  icon: LucideIcon
  /** Icon tint (token class). */
  tone: string
  /** Soft background for the grid tile icon well. */
  well: string
  label: string
}

export const KIND_INFO: Record<FileKind, FileKindInfo> = {
  folder: { icon: Folder, tone: 'text-fg-muted', well: 'bg-raised', label: 'Folder' },
  scene: { icon: Clapperboard, tone: 'text-accent-hover', well: 'bg-accent-soft', label: 'Scene' },
  object: { icon: Boxes, tone: 'text-info', well: 'bg-info-soft', label: 'Reusable object' },
  sprite: { icon: GalleryThumbnails, tone: 'text-success', well: 'bg-success-soft', label: 'Sprite sheet' },
  character: { icon: PersonStanding, tone: 'text-success', well: 'bg-success-soft', label: 'Layered character' },
  pixel: { icon: Brush, tone: 'text-success', well: 'bg-success-soft', label: 'Pixel art' },
  image: { icon: FileImage, tone: 'text-success', well: 'bg-success-soft', label: 'Image' },
  model: { icon: Box, tone: 'text-warning', well: 'bg-warning-soft', label: '3D model' },
  splat: { icon: Sparkle, tone: 'text-warning', well: 'bg-warning-soft', label: 'Splat' },
  audio: { icon: FileVolume, tone: 'text-danger', well: 'bg-danger-soft', label: 'Audio' },
  code: { icon: FileCode, tone: 'text-info', well: 'bg-info-soft', label: 'Script' },
  json: { icon: Braces, tone: 'text-fg-muted', well: 'bg-raised', label: 'JSON' },
  config: { icon: Settings2, tone: 'text-fg-muted', well: 'bg-raised', label: 'Config' },
  markdown: { icon: FileText, tone: 'text-fg-muted', well: 'bg-raised', label: 'Text' },
  other: { icon: File, tone: 'text-fg-subtle', well: 'bg-raised', label: 'File' },
}

const BY_EXT: Record<string, FileKind> = {}
const register = (kind: FileKind, exts: string) => {
  for (const ext of exts.split(' ')) BY_EXT[ext] = kind
}
register('image', 'png jpg jpeg gif webp bmp tga tif tiff hdr exr svg ktx ktx2 dds avif ico psd')
register('model', 'glb gltf fbx obj dae blend stl usd usda usdz 3ds')
// Gaussian splats (runtime/render/splats). A .ply here is a splat: Foliage reads meshes as .glb/.gltf.
register('splat', 'ply spz splat ksplat sog')
register('audio', 'wav mp3 ogg flac m4a aac opus aif aiff')
register('code', 'ts tsx js jsx mjs cjs py lua cs cpp cc c h hpp rs go gd gdscript java kt swift rb php sh ps1 glsl wgsl hlsl frag vert shader html css scss')
register('json', 'json jsonc json5')
register('config', 'yaml yml toml ini cfg conf env xml lock editorconfig gitignore gitattributes')
register('markdown', 'md mdx txt rst')

export function fileKind(node: FileNode): FileKind {
  if (node.kind === 'directory') return 'folder'
  if (node.name.toLowerCase().endsWith(SCENE_FILE_SUFFIX)) return 'scene'
  if (node.path.toLowerCase().endsWith('.object.json')) return 'object'
  if (isSpriteSheetPath(node.name)) return 'sprite'
  if (isRigPath(node.name)) return 'character'
  if (node.name.toLowerCase().endsWith('.pixel.json')) return 'pixel'
  // Sound recipes (shared/sound/format.ts) are sounds, like audio files.
  if (node.name.toLowerCase().endsWith('.sound.json')) return 'audio'
  const ext = node.ext || (node.name.startsWith('.') ? node.name.slice(1).toLowerCase() : '')
  return BY_EXT[ext] ?? 'other'
}

/**
 * Files a sprite can show: images the game can load (PNG, JPEG, WebP, GIF)
 * and sprite sheets. Other image formats (PSD, SVG...) are listed as images
 * but cannot be put on a sprite.
 */
export function isSpriteSource(path: string): boolean {
  return isSpriteSheetPath(path) || isImagePath(path) || isRigPath(path)
}

/** Files that get a picture thumbnail in the browser instead of an icon (layered characters show their rest pose). */
export function hasThumbnail(node: Pick<FileNode, 'kind' | 'path'>): boolean {
  return node.kind === 'file' && isSpriteSource(node.path)
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** Files at the project's root that the app and the AI keep, not art or game content (shown with "Show project files"). */
const ROOT_INTERNALS = new Set(['agents.md', 'claude.md', 'foliage.project.json', 'controls.json', 'tsconfig.json', 'package.json', 'package-lock.json'])

/**
 * Housekeeping files a player of the editor never needs to see: notes for
 * agents, the project file, controls.json (edited on the Controls screen),
 * TypeScript settings and anything starting with a dot. Still one step away.
 */
export function isProjectInternal(node: Pick<FileNode, 'name' | 'path'>): boolean {
  if (node.name.startsWith('.')) return true
  return !node.path.includes('/') && ROOT_INTERNALS.has(node.name.toLowerCase())
}
