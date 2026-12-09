/**
 * A tile map's living water (the map file's `water`, shared/water/format.ts),
 * in the inspector under the Tilemap section when the map has water: a
 * switch, then the water controls (./WaterFields.tsx). Changes are saved with
 * the map; each is one undo step (a drag is one step).
 */
import { useMemo } from 'react'
import { Droplets } from 'lucide-react'
import { resolveWater, WaterSettingsSchema, type ResolvedWater, type WaterSettings } from '@shared/water/format'
import type { TilemapComponent, TilemapDoc } from '@shared/tilemap/format'
import { builtinTerrain } from '@shared/tilemap/terrains'
import { Section, Switch } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { HelpButton } from '@/learn/HelpButton'
import type { Gesture } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { getTilemap, tilemapDocChanged, useTilemapStore } from '@/tilemap/store'
import { pushWorldStep } from '@/terrain/store'
import { WaterFields, type WaterBinding } from './WaterFields'

/** Does a map paint any water terrain? */
export function mapHasWater(doc: TilemapDoc): boolean {
  return doc.terrains.some((t) => t.water ?? builtinTerrain(t.source ?? t.id)?.water ?? false)
}

function writeWater(file: string, water: WaterSettings | undefined): void {
  const map = getTilemap(file)
  if (!map) return
  const { water: _old, ...rest } = map.doc
  map.doc = water === undefined ? rest : { ...rest, water }
  tilemapDocChanged(file)
}

/** Sets a map's water (undefined: plain water tiles again). One undo step. */
export function setTilemapWater(file: string, water: WaterSettings | undefined, label: string): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc.water
  if (JSON.stringify(before) === JSON.stringify(water)) return
  writeWater(file, water)
  pushWorldStep(file, label, { undo: () => writeWater(file, before), redo: () => writeWater(file, water) })
}

/** One setting of a map's water, as a gesture: drags change it live and leave one undo step. */
function waterGesture<K extends keyof ResolvedWater>(file: string, key: K, label: string): Gesture<ResolvedWater[K]> {
  let base: WaterSettings | undefined | null = null
  const withValue = (value: ResolvedWater[K]): WaterSettings | undefined => {
    const current = getTilemap(file)?.doc.water
    if (!current) return current
    const next = { ...current, [key]: value }
    const parsed = WaterSettingsSchema.safeParse(next)
    return parsed.success ? parsed.data : current
  }
  return {
    begin() {
      base = getTilemap(file)?.doc.water
    },
    live(value) {
      if (base === null) {
        this.commit(value)
        return
      }
      writeWater(file, withValue(value))
    },
    end(value) {
      if (base === null) return
      const before = base
      base = null
      const after = withValue(value)
      writeWater(file, after)
      if (JSON.stringify(before) !== JSON.stringify(after)) pushWorldStep(file, label, { undo: () => writeWater(file, before), redo: () => writeWater(file, after) })
    },
    commit(value) {
      setTilemapWater(file, withValue(value), label)
    },
  }
}

export function TileWaterSection({ id }: { id: string }) {
  const component = useSceneStore((s) => s.doc?.entities.find((e) => e.id === id)?.components.tilemap as TilemapComponent | undefined)
  useTilemapStore((s) => s.version)
  const file = component?.file ?? ''
  const map = useTilemapStore((s) => (file ? s.maps[file] : undefined))
  const gestures = useMemo(() => new Map<string, Gesture<unknown>>(), [file])
  if (!map || !file) return null
  const water = map.doc.water
  if (!water && !mapHasWater(map.doc)) return null
  const view = map.doc.view === 'side' ? 'side' : 'top'
  const binding: WaterBinding = {
    values: resolveWater(water),
    raw: water ?? {},
    gesture<K extends keyof ResolvedWater>(key: K): Gesture<ResolvedWater[K]> {
      let g = gestures.get(key)
      if (!g) {
        g = waterGesture(file, key, 'Change water') as Gesture<unknown>
        gestures.set(key, g)
      }
      return g as Gesture<ResolvedWater[K]>
    },
  }
  return (
    <Section title="Water" icon={Droplets} storageKey="inspector.tile-water" help={<HelpButton topic="world.tile-painter" />}>
      <Switch
        checked={!!water}
        label="Living water"
        data-testid="tilemap-living-water"
        onCheckedChange={(on) => setTilemapWater(file, on ? (water ?? {}) : undefined, on ? 'Living water' : 'Plain water')}
      />
      {water ? (
        <WaterFields binding={binding} view={view} moreId="inspector.tile-water" />
      ) : (
        <SectionNote>{view === 'side' ? 'Turn on for reflections, waves when things fall in, and a wobble under the surface.' : 'Turn on for reflections of what stands at the shore, ripples and a wobble.'}</SectionNote>
      )}
    </Section>
  )
}
