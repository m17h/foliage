/**
 * Under an object's name in the inspector: the asset it is linked to, and
 * whether anything else in the scene uses it. Two trees can look the same;
 * here it shows that one uses "Pine" and the other "Pine 2", and that
 * changing one leaves the other alone. With several objects selected it says
 * whether they share an asset.
 *
 * A placed reusable object is linked to its original (with the copy's own
 * tools, CopyMarks.tsx); other objects to the art they are made of
 * (shared/duplicate/used.ts). Plain shapes and built-in art show nothing.
 */
import { useMemo, useState } from 'react'
import { ChevronRight, FolderSearch, Link2, Unlink2 } from 'lucide-react'
import { isKitPath } from '@shared/objects/kit'
import { isKit2dPath } from '@shared/kit2d/catalog'
import { isObjectPath } from '@shared/objects/format'
import { isModelPath } from '@shared/scene'
import { isMaterialPath } from '@shared/material'
import { descendantsOf, findEntity } from '@shared/scene-ops'
import { assetsUsed, usersOf, type UsedAsset } from '@shared/duplicate/used'
import type { FileNode } from '@shared/project'
import { Collapse, IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { assetsStore } from '@/panels/assets/assets-store'
import { KIND_INFO, fileKind, hasThumbnail } from '@/panels/assets/file-types'
import { getFileIndex, parentFolder } from '@/panels/assets/file-index'
import { ModelThumb } from '@/panels/assets/ModelThumb'
import { AssetThumb } from '@/panels/sprites/AssetThumb'
import { editorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { MaterialThumb } from '@/surfaces/MaterialThumb'
import { copiesOf, copyInfo } from '../actions'
import { useObjectLibrary } from '../library'
import { CopyBar, CopyTools, useCopyChanges } from './CopyMarks'
import { ObjectThumb } from './ObjectThumb'

const THUMB = 28

interface Linked extends UsedAsset {
  /** Other objects of the scene that use it. */
  others: string[]
  /** Part of Foliage: no file of the project's. */
  builtIn: boolean
}

/** The assets an object is linked to: its original, or the art it (with what is inside it) is made of. */
function linkedAssets(id: string, files: ReadonlyMap<string, FileNode>): Linked[] {
  const { doc } = sceneStore.getState()
  if (!doc || !findEntity(doc, id)) return []
  const info = copyInfo(doc, id)
  if (info) {
    if (info.rootId !== id || !info.template) return []
    return [{ path: info.file, key: info.file, name: info.name, kind: 'object', others: copiesOf(doc, info.file).filter((o) => o !== id), builtIn: isKitPath(info.file) || isKit2dPath(info.file) }]
  }
  const exists = (path: string) => files.get(path)?.kind === 'file'
  const own = new Set([id, ...descendantsOf(doc, id)])
  // What is placed inside it is linked to originals of its own.
  const parts = [...own].filter((x) => x === id || !copyInfo(doc, x)).map((x) => findEntity(doc, x)!)
  return assetsUsed(parts, exists).map((asset) => ({ ...asset, builtIn: false, others: usersOf(doc.entities, asset.key, exists).filter((o) => !own.has(o)) }))
}

function useLinkedAssets(ids: readonly string[]): Linked[][] {
  const entities = useSceneStore((s) => s.doc?.entities)
  const files = useProjectStore((s) => s.files)
  const version = useObjectLibrary((s) => s.version)
  return useMemo(() => {
    const index = getFileIndex(files).byPath
    return ids.map((id) => linkedAssets(id, index))
    // `entities`, `version`: the scene or an original changed.
  }, [ids, entities, files, version]) // eslint-disable-line react-hooks/exhaustive-deps
}

function Thumb({ path }: { path: string }) {
  const node = useProjectStore((s) => getFileIndex(s.files).byPath.get(path))
  if (isObjectPath(path)) return <ObjectThumb path={path} box={THUMB} className="bg-raised" />
  if (isModelPath(path)) return <ModelThumb path={path} box={THUMB} className="rounded-sm bg-raised" />
  if (isMaterialPath(path)) return <MaterialThumb path={path} box={THUMB} className="rounded-sm" />
  if (node && hasThumbnail(node)) return <AssetThumb path={path} box={THUMB} badge={false} className="rounded-sm bg-raised" />
  const info = node ? KIND_INFO[fileKind(node)] : null
  const Icon = info?.icon ?? Link2
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-sm bg-raised', info?.well)} style={{ width: THUMB, height: THUMB }}>
      <Icon size={14} strokeWidth={1.75} aria-hidden className={info?.tone ?? 'text-fg-subtle'} />
    </span>
  )
}

/** Who else uses it, in one plain line. */
function Sharing({ others }: { others: readonly string[] }) {
  if (!others.length) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-fg-subtle" data-testid="asset-sharing">
        <Unlink2 size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
        Nothing else in this scene uses it
      </p>
    )
  }
  return (
    <p className="flex items-center gap-1.5 text-xs text-fg-subtle" data-testid="asset-sharing">
      <Link2 size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-info" />
      <span className="min-w-0">
        Shared with{' '}
        <button type="button" title="Select them too" onClick={() => sceneStore.getState().select([...others, ...sceneStore.getState().selection])} className="rounded-sm font-medium text-fg hover:underline">
          {others.length} {others.length === 1 ? 'other' : 'others'}
        </button>
        : edit it and all change
      </span>
    </p>
  )
}

function AssetRow({ asset, copyId }: { asset: Linked; copyId?: string }) {
  const changes = useCopyChanges(copyId ?? null)
  const inProject = !asset.builtIn
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="asset-row" data-asset={asset.path}>
      <div className="flex min-w-0 items-center gap-2">
        <Thumb path={asset.path} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-fg" title={asset.path}>{asset.name}</span>
          <span className="truncate text-2xs text-fg-subtle" title={asset.path}>{inProject ? (parentFolder(asset.path) || 'Project folder') : 'Built into Foliage'}</span>
        </div>
        <div className="flex shrink-0 items-center">
          {copyId ? <CopyTools id={copyId} /> : null}
          {inProject ? (
            <IconButton
              label="Show in Assets"
              icon={FolderSearch}
              onClick={() => {
                editorStore.getState().showBottomTab('assets')
                assetsStore.getState().revealFiles(parentFolder(asset.path), [asset.path])
              }}
            />
          ) : null}
        </div>
      </div>
      <Sharing others={asset.others} />
      {changes ? <p className="pl-4.5 text-xs text-fg-subtle">{changes} {changes === 1 ? 'setting differs' : 'settings differ'} on this one only</p> : null}
    </div>
  )
}

/** Several objects: do they use the same asset? */
function Compared({ assets }: { assets: readonly Linked[][] }) {
  const main = assets.map((list) => list[0])
  if (main.some((a) => !a)) return null
  const names = [...new Map(main.map((a) => [a!.key, a!.name])).values()]
  const same = names.length === 1
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
  return (
    <div className="flex shrink-0 items-start gap-1.5 border-b border-line px-3 py-2 text-xs text-fg-subtle" data-testid="asset-compared">
      {same ? <Link2 size={12} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-info" /> : <Unlink2 size={12} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />}
      <span>
        {same ? 'Same asset: ' : 'Different assets: '}
        <span className="font-medium text-fg">{shown}</span>
        {same ? '. Edit it and all of these change.' : '. Editing one leaves the others alone.'}
      </span>
    </div>
  )
}

export function AssetBar({ ids }: { ids: readonly string[] }) {
  const assets = useLinkedAssets(ids)
  const [more, setMore] = useState(false)
  const doc = useSceneStore((s) => s.doc)
  if (ids.length > 1) return <Compared assets={assets} />
  const id = ids[0]
  const list = assets[0] ?? []
  if (!id) return null
  // A part of a placed object, or one whose original is missing: what it belongs to.
  if (!list.length) return <CopyBar ids={ids} />
  const isCopy = copyInfo(doc, id)?.rootId === id
  const rest = list.slice(1)
  return (
    <section aria-label="Asset" className="flex shrink-0 flex-col gap-2 border-b border-line px-3 py-2" data-testid="asset-bar">
      <AssetRow asset={list[0]!} copyId={isCopy ? id : undefined} />
      {rest.length ? (
        <>
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex w-fit items-center gap-1 rounded-sm text-xs text-fg-subtle hover:text-fg">
            <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('transition-transform duration-150', more && 'rotate-90')} />
            {rest.length} more {rest.length === 1 ? 'asset' : 'assets'}
          </button>
          <Collapse open={more} gap={8} contentClassName="flex flex-col gap-2">
            {rest.map((asset) => <AssetRow key={asset.key} asset={asset} />)}
          </Collapse>
        </>
      ) : null}
    </section>
  )
}
