/**
 * Reusable objects in the Assets panel: the built-in starter kit shown as a
 * folder (its files are copied into the project only when used), and the
 * right-click rows of object files and models (place, paint, edit original).
 */
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui'
import { MapPin, PaintbrushVertical, PencilRuler, SquareStack } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { isModelPath } from '@shared/scene'
import { isObjectPath } from '@shared/objects/format'
import { KIT_ITEMS, KIT_PREFIX, isKitPath } from '@shared/objects/kit'
import { sceneStore, useSceneStore } from '@/store/scene'
import { copiesOf, editOriginal, placeObject } from '../actions'
import { placingStore } from '../placing-store'

const KIT_FOLDER = KIT_PREFIX.slice(0, -1)

const kitNode: FileNode = {
  name: 'Starter kit',
  path: KIT_FOLDER,
  kind: 'directory',
  ext: '',
  size: 0,
  children: KIT_ITEMS.map((k) => ({ name: k.name, path: k.path, kind: 'file', ext: 'json', size: 0 }) as FileNode),
} as FileNode

const memo = new WeakMap<FileNode[], FileNode[]>()

/** The starter kit is made of 3D Shapes: offered while a 3D scene (or a reusable object) is open, not in 2D. */
export function useStarterKitShown(): boolean {
  return useSceneStore((s) => s.doc?.mode !== '2d')
}

/** The project's file tree with the starter kit folder at the end (same identity while the tree is the same); unchanged when `show` is false. */
export function withStarterKit(files: FileNode[], show = true): FileNode[] {
  if (!show) return files
  let out = memo.get(files)
  if (!out) {
    out = [...files, kitNode]
    memo.set(files, out)
  }
  return out
}

export function isStarterKitFolder(path: string): boolean {
  return path === KIT_FOLDER
}

/** Right-click rows for a reusable object file (or kit piece) or a model. */
export function AssetObjectMenuItems({ node }: { node: FileNode }) {
  if (node.kind !== 'file') return null
  const object = isObjectPath(node.path)
  if (!object && !isModelPath(node.path)) return null
  const doc = sceneStore.getState().doc
  const copies = object && doc && !isKitPath(node.path) ? copiesOf(doc, node.path).length : 0
  return (
    <>
      {object ? (
        <ContextMenuItem icon={MapPin} onSelect={() => void placeObject(node.path)} disabled={!doc}>
          Place in the world
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem
        icon={PaintbrushVertical}
        disabled={!doc || doc.mode === '2d'}
        onSelect={() => {
          sceneStore.getState().clearSelection()
          placingStore.getState().openBrush([node.path])
        }}
      >
        Paint with the place brush
      </ContextMenuItem>
      {object ? (
        <ContextMenuItem icon={PencilRuler} onSelect={() => void editOriginal(node.path)}>
          {isKitPath(node.path) ? 'Copy into the project and edit' : 'Edit original'}
        </ContextMenuItem>
      ) : null}
      {copies ? (
        <ContextMenuItem icon={SquareStack} onSelect={() => sceneStore.getState().select(copiesOf(sceneStore.getState().doc!, node.path))}>
          Select its {copies} {copies === 1 ? 'copy' : 'copies'} in this scene
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
    </>
  )
}
