/**
 * Reusable objects in the Assets panel: the built-in starter kit shown as a
 * folder (its files are copied into the project only when used), and the
 * right-click rows of object files and models (place, paint, edit original).
 */
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui'
import { Brush, MapPin, PaintbrushVertical, PencilRuler, SquareStack } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { isModelPath } from '@shared/scene'
import { isObjectPath } from '@shared/objects/format'
import { KIT_ITEMS, KIT_PREFIX, isKitPath } from '@shared/objects/kit'
import { KIT2D_PREFIX, itemsForView, kitObjectPath, parseKitObjectPath, type KitLookId, type KitView } from '@shared/kit2d/catalog'
import { makeOwnFromKit } from '@/kit2d/actions'
import { KIT_CATEGORIES, KIT_CATEGORY_LABELS } from '@shared/kit2d/item'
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

/** The 2D kit as a folder of category folders, in a look and view ("2D kit/Nature/Oak"). */
const kit2dNodes = new Map<string, FileNode>()
function kit2dFolder(kit: { look: KitLookId; view: KitView }): FileNode {
  const key = `${kit.look}/${kit.view}`
  let node = kit2dNodes.get(key)
  if (!node) {
    const items = itemsForView(kit.view)
    node = {
      name: '2D kit',
      path: KIT2D_PREFIX.slice(0, -1),
      kind: 'directory',
      ext: '',
      size: 0,
      children: KIT_CATEGORIES.filter((c) => items.some((d) => d.category === c)).map((c) => ({
        name: KIT_CATEGORY_LABELS[c],
        path: `${KIT2D_PREFIX}${c}`,
        kind: 'directory',
        ext: '',
        size: 0,
        children: items.filter((d) => d.category === c).map((d) => ({ name: d.name, path: kitObjectPath({ ...kit, id: d.id }), kind: 'file', ext: 'json', size: 0 }) as FileNode),
      }) as FileNode),
    } as FileNode
    kit2dNodes.set(key, node)
  }
  return node
}

const memo2d = new WeakMap<FileNode[], Map<string, FileNode[]>>()

/** The project's file tree with the starter kit folder at the end (same identity while the tree is the same); in 2D scenes the 2D kit folder instead. */
export function withStarterKit(files: FileNode[], show = true, kit2d?: { look: KitLookId; view: KitView }): FileNode[] {
  if (!show) {
    if (!kit2d) return files
    let byKit = memo2d.get(files)
    if (!byKit) memo2d.set(files, (byKit = new Map()))
    const key = `${kit2d.look}/${kit2d.view}`
    let out2d = byKit.get(key)
    if (!out2d) byKit.set(key, (out2d = [...files, kit2dFolder(kit2d)]))
    return out2d
  }
  let out = memo.get(files)
  if (!out) {
    out = [...files, kitNode]
    memo.set(files, out)
  }
  return out
}

export function isStarterKitFolder(path: string): boolean {
  return path === KIT_FOLDER || path === KIT2D_PREFIX.slice(0, -1) || path.startsWith(KIT2D_PREFIX)
}

/** Right-click rows for a reusable object file (or kit piece) or a model. */
export function AssetObjectMenuItems({ node }: { node: FileNode }) {
  if (node.kind !== 'file') return null
  const object = isObjectPath(node.path)
  if (!object && !isModelPath(node.path)) return null
  const doc = sceneStore.getState().doc
  const copies = object && doc && !isKitPath(node.path) ? copiesOf(doc, node.path).length : 0
  const kitRef = parseKitObjectPath(node.path)
  return (
    <>
      {object ? (
        <ContextMenuItem icon={MapPin} onSelect={() => void placeObject(node.path)} disabled={!doc}>
          Place in the world
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem
        icon={PaintbrushVertical}
        disabled={!doc || (doc.mode === '2d' && isModelPath(node.path))}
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
      {kitRef ? (
        <ContextMenuItem icon={Brush} onSelect={() => void makeOwnFromKit(kitRef)}>
          Make my own from this…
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
