import { useState } from 'react'
import { Braces, Plus } from 'lucide-react'
import { BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import type { BuiltinComponentKey } from '@shared/scene'
import {
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from '@/components/ui'
import { BUILTIN_META, builtinDefaults } from './BuiltinSection'
import { commitEntities, describeEntities, entityById, useEntitySlice } from './edit'
import { sceneStore } from '@/store/scene'

const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])

function validateKey(key: string, ids: readonly string[]): string | null {
  const trimmed = key.trim()
  if (!trimmed) return 'Enter a key.'
  if ((BUILTIN_COMPONENT_KEYS as readonly string[]).includes(trimmed)) return `"${trimmed}" is a built-in component.`
  if (RESERVED.has(trimmed)) return `"${trimmed}" is not allowed.`
  const doc = sceneStore.getState().doc
  if (ids.some((id) => Object.hasOwn(entityById(doc, id)?.components ?? {}, trimmed))) {
    return ids.length > 1 ? `Some selected entities already have "${trimmed}".` : `This entity already has "${trimmed}".`
  }
  return null
}

/** "Add component" menu at the bottom of the inspector. */
export function AddComponent({ ids }: { ids: readonly string[] }) {
  const components = useEntitySlice(ids, (e) => e.components)
  const [customOpen, setCustomOpen] = useState(false)
  const [key, setKey] = useState('')
  const [touched, setTouched] = useState(false)

  // Built-ins missing from at least one selected entity.
  const missing = BUILTIN_COMPONENT_KEYS.filter((k) => components.some((c) => !c[k]))

  const addBuiltin = (k: BuiltinComponentKey) =>
    commitEntities(
      () => `Add ${BUILTIN_META[k].noun} to ${describeEntities(ids)}`,
      ids,
      (e) => (e.components[k] ? null : { components: { [k]: builtinDefaults(k) } }),
    )

  const error = validateKey(key, ids)
  const addCustom = () => {
    setTouched(true)
    if (error) return
    const k = key.trim()
    commitEntities(() => `Add ${k} to ${describeEntities(ids)}`, ids, () => ({ components: { [k]: {} } }))
    setCustomOpen(false)
  }

  return (
    <div className="px-3 py-3">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" icon={Plus} fullWidth>
            Add component
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-(--radix-dropdown-menu-trigger-width) min-w-48">
          <DropdownMenuLabel>Built-in</DropdownMenuLabel>
          {BUILTIN_COMPONENT_KEYS.map((k) => (
            <DropdownMenuItem key={k} icon={BUILTIN_META[k].icon} disabled={!missing.includes(k)} onSelect={() => addBuiltin(k)}>
              {BUILTIN_META[k].title}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            icon={Braces}
            onSelect={() => {
              setKey('')
              setTouched(false)
              setCustomOpen(true)
            }}
          >
            Custom…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent
          title="Add custom component"
          description="Custom components hold any JSON data for your game code and agents. The value starts as {}."
          size="sm"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setCustomOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" disabled={touched && !!error} onClick={addCustom}>
                Add component
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-1.5">
            <Input
              size="md"
              mono
              autoFocus
              value={key}
              placeholder="health"
              aria-label="Component key"
              invalid={touched && !!error}
              onChange={(event) => setKey(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addCustom()
                }
              }}
            />
            <p className="min-h-4 text-xs text-danger">{touched && error ? error : ''}</p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
