/**
 * Behavior parameter of type "object": which reusable object (an enemy, a
 * projectile, a pickup) the behavior spawns. Picked from the project's
 * reusable objects (and, in 3D, the starter kit: picking a kit piece copies
 * it into the project first, so the game can load it), or dropped onto the
 * field from Assets.
 */
import { useState } from 'react'
import { Select } from '@/components/ui'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { isObjectPath, objectNameFromPath } from '@shared/objects/format'
import { cn } from '@/lib/cn'
import { KIT_ITEMS, isKitPath } from '@shared/objects/kit'
import { useObjectLibrary } from '../library'
import { materializeObject } from '../actions'
import { useStarterKitShown } from './AssetBits'

const NONE = '__none'

export function ObjectParamPicker({ value, mixed, onChange, 'aria-label': ariaLabel }: { value: string; mixed: boolean; onChange: (value: string) => void; 'aria-label': string }) {
  const docs = useObjectLibrary((s) => s.docs)
  const [over, setOver] = useState(false)
  const entries = Object.entries(docs).sort((a, b) => (a[1].name || a[0]).localeCompare(b[1].name || b[0]))
  const kit = useStarterKitShown() ? KIT_ITEMS.filter((k) => !entries.some(([, d]) => d.name === k.name)) : []
  const choose = (path: string) => {
    if (!isKitPath(path)) return onChange(path)
    void materializeObject(path).then((file) => file && onChange(file))
  }
  const options = [
    { value: NONE, label: 'None' },
    ...entries.map(([path, doc]) => ({ value: path, label: doc.name || objectNameFromPath(path) })),
    ...kit.map((k) => ({ value: k.path, label: `${k.name} (starter kit)` })),
    ...(value && !docs[value] ? [{ value, label: `${objectNameFromPath(value)} (missing)` }] : []),
  ]
  return (
    <div
      className={cn('min-w-0 flex-1 rounded-md', over && 'ring-1 ring-accent')}
      onDragOver={(event) => {
        if (!hasAssetDrag(event.dataTransfer) || !isObjectPath(peekAssetDrag()?.path ?? '')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const path = getAssetDrag(event.dataTransfer)?.path ?? peekAssetDrag()?.path
        if (path && isObjectPath(path)) {
          event.preventDefault()
          choose(path)
        }
      }}
    >
      <Select<string>
        value={mixed ? undefined : value || NONE}
        mixed={mixed}
        options={options}
        className="w-full"
        aria-label={ariaLabel}
        placeholder={entries.length || kit.length ? 'Choose a reusable object' : 'No reusable objects yet'}
        onValueChange={(next) => (next === NONE ? onChange('') : choose(next))}
      />
    </div>
  )
}
