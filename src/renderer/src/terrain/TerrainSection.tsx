/**
 * The inspector's Terrain section: the brushes live in the viewport; here
 * is what a terrain is made of, one step away: water, the paint layers, the
 * things to scatter (each a folded list), and in the section's "More" row
 * starting over, heightmaps, detail, collision and shadows.
 */
import { SliderSource } from '@/sliders/MakeSlider'
import { HelpButton } from '@/learn/HelpButton'
import { useMemo, useRef, useState } from 'react'
import { Download, Mountain, Paintbrush, Plus, RotateCcw, Trash2, Trees, Upload } from 'lucide-react'
import { BUILTIN_COVERS, BUILTIN_GROUND_MATERIALS, BUILTIN_OBJECTS, MAX_LAYERS, ScatterTypeSchema, TerrainLayerSchema, type BuiltinGroundMaterial, type TerrainComponent } from '@shared/terrain/format'
import { START_INFO, TERRAIN_STARTS, type TerrainStart } from '@shared/terrain/generate'
import { updateEntity } from '@shared/scene-ops'
import { Button, Checkbox, Field, IconButton, InlineText, More, NumberField, Section, Select, Slider, Switch, toast } from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { isModelPath } from '@shared/scene'
import { isImagePath } from '@shared/sprite'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { layerSwatch } from '@runtime/terrain/layer-materials'
import { BUILTIN_INFO, BUILTIN_MATERIALS } from '@shared/material'
import { sceneStore, useSceneStore } from '@/store/scene'
import { exportHeightmap, importHeightmap, regenerateTerrain } from './actions'
import { getTerrain, updateTerrainDoc, useTerrainStore, type OpenTerrain } from './store'
import { terrainTools, useTerrainTools, type TerrainMode } from './tools'
import { bridge } from '@/lib/bridge'
import { bytesToBase64 } from '@shared/pixel/base64'
import { PRESET_INFO } from '@shared/surface/presets'

/** The engine's shared materials that make sense on the ground. */
const ENGINE_MATERIALS = BUILTIN_MATERIALS.filter((m) => m !== 'water' && m !== 'glass' && m !== 'cracks')
/** Ready-made layered materials that suit the ground (baked flat; the terrain paints by slope and height itself). */
const GROUND_PRESETS = ['forest-floor', 'muddy-path', 'sandy-ground', 'wet-cobbles', 'frosted-grass', 'mossy-stone', 'snowy-rock'] as const
const MATERIAL_CHOICES = new Set<string>([...BUILTIN_GROUND_MATERIALS, ...ENGINE_MATERIALS.map((m) => `builtin:${m}`), ...GROUND_PRESETS.map((m) => `builtin:${m}`)])

const MATERIAL_LABELS: Record<BuiltinGroundMaterial, string> = {
  grass: 'Grass', meadow: 'Meadow', 'forest-floor': 'Forest floor', dirt: 'Dirt', mud: 'Mud', sand: 'Sand', gravel: 'Gravel', rock: 'Rock', cliff: 'Cliff', snow: 'Snow',
}

export function TerrainSection({ id }: { id: string }) {
  const component = useSceneStore((s) => s.doc?.entities.find((e) => e.id === id)?.components.terrain as TerrainComponent | undefined)
  const y = useSceneStore((s) => s.doc?.entities.find((e) => e.id === id)?.transform.position[1] ?? 0)
  useTerrainStore((s) => s.docVersion)
  const terrain = useTerrainStore((s) => (component?.file ? s.terrains[component.file] : undefined))
  const error = useTerrainStore((s) => (component?.file ? s.errors[component.file] : undefined))
  if (!component) return null
  return (
    <Section title="Terrain" icon={Mountain} storageKey="inspector.terrain" help={<HelpButton topic="place.terrain" />}>
      <div className="flex flex-col gap-2 px-3 py-2">
        {error ? <p className="text-xs text-danger">{error}</p> : null}
        {!terrain && !error ? <p className="text-xs text-fg-subtle">Loading {component.file}…</p> : null}
        <ModeButtons id={id} />
        {terrain ? <Water terrain={terrain} y={y} /> : null}
      </div>
      {terrain ? (
        <>
          <Layers terrain={terrain} />
          <Scatter terrain={terrain} />
        </>
      ) : null}
      {terrain ? (
        <div className="px-3 pb-2">
          <MoreRow id={id} terrain={terrain} component={component} />
        </div>
      ) : null}
    </Section>
  )
}

function ModeButtons({ id }: { id: string }) {
  const mode = useTerrainTools((s) => (s.terrainId === id ? s.mode : null))
  const set = (m: TerrainMode) => {
    sceneStore.getState().select(id)
    terrainTools.getState().setMode(id, mode === m ? null : m)
  }
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" variant={mode === 'sculpt' ? 'secondary' : 'ghost'} icon={Mountain} onClick={() => set('sculpt')}>Sculpt</Button>
      <Button size="sm" variant={mode === 'paint' ? 'secondary' : 'ghost'} icon={Paintbrush} onClick={() => set('paint')}>Paint</Button>
      <Button size="sm" variant={mode === 'scatter' ? 'secondary' : 'ghost'} icon={Trees} onClick={() => set('scatter')}>Scatter</Button>
    </div>
  )
}

function Water({ terrain, y }: { terrain: OpenTerrain; y: number }) {
  const water = terrain.doc.water
  const set = (patch: Partial<typeof water>, label = 'Change water') => updateTerrainDoc(terrain.path, label, (d) => ({ ...d, water: { ...d.water, ...patch } }))
  return (
    <div className="flex flex-col gap-1.5 [--field-label-width:64px]">
      <div className="flex items-center justify-between text-sm text-fg-muted">
        <span>Water</span>
        <Switch checked={water.enabled} onCheckedChange={(on) => set({ enabled: on }, on ? 'Add water' : 'Remove water')} aria-label="Water" />
      </div>
      {water.enabled ? (
        <Field label="Level">
          <SliderSource address={{ on: [`terrain:${terrain.path}`], field: 'water.level', label: 'Water level', unit: 'm' }}>
          <NumberField aria-label="Water level" value={Math.round((water.level + y) * 100) / 100} step={0.25} precision={2} unit=" m" onChange={(v) => set({ level: v - y })} className="flex-1" />
          </SliderSource>
        </Field>
      ) : null}
    </div>
  )
}

const fileName = (path: string) => path.split('/').pop() ?? path

/** Project files of a kind (for the pickers: models and images to scatter, materials and images to paint). */
function useProjectFiles(test: (path: string) => boolean): string[] {
  const files = useProjectStore((s) => s.files)
  return useMemo(
    () => getFileIndex(files).all.filter((n) => n.kind === 'file' && test(n.path)).map((n) => n.path).sort((a, b) => a.localeCompare(b)),
    [files, test],
  )
}

const isMaterialFile = (path: string) => path.endsWith('.material.json')

function Layers({ terrain }: { terrain: OpenTerrain }) {
  const layers = terrain.doc.layers
  const projectMaterials = useProjectFiles(isMaterialFile)
  const projectImages = useProjectFiles(isImagePath)
  const setLayer = (index: number, patch: Partial<(typeof layers)[number]>) =>
    updateTerrainDoc(terrain.path, 'Change layer', (d) => ({ ...d, layers: d.layers.map((l, i) => (i === index ? TerrainLayerSchema.parse({ ...l, ...patch }) : l)) }))
  const add = () =>
    updateTerrainDoc(terrain.path, 'Add layer', (d) => {
      const used = new Set(d.layers.map((l) => l.id))
      const material = BUILTIN_GROUND_MATERIALS.find((m) => !used.has(m)) ?? 'grass'
      let id: string = material
      for (let i = 2; used.has(id); i++) id = `${material}-${i}`
      return { ...d, layers: [...d.layers, TerrainLayerSchema.parse({ id, name: MATERIAL_LABELS[material], material })] }
    })
  return (
    <Section title="Layers" storageKey="inspector.terrain.layers" defaultOpen={false} actions={layers.length < MAX_LAYERS ? <IconButton label="Add a layer" icon={Plus} onClick={add} /> : null}>
      <div className="flex flex-col gap-1 px-3 py-2">
        {layers.map((layer, i) => (
          <div key={layer.id} className="flex items-center gap-1.5">
            <span aria-hidden className="size-4 shrink-0 rounded-sm border border-line-strong" style={{ background: layerSwatch(layer.material) }} />
            <InlineText aria-label="Layer name" value={layer.name} required onCommit={(name) => setLayer(i, { name })} className="min-w-0 flex-1 text-sm" />
            <Select
              size="sm"
              aria-label="Material"
              className="w-24 shrink-0"
              value={layer.material}
              onValueChange={(v) => setLayer(i, { material: v })}
              options={[
                { group: 'Ground', options: BUILTIN_GROUND_MATERIALS.map((m) => ({ value: m, label: MATERIAL_LABELS[m] })) },
                { group: 'Ready-made', options: GROUND_PRESETS.map((m) => ({ value: `builtin:${m}`, label: PRESET_INFO[m].label })) },
                { group: 'Engine materials', options: ENGINE_MATERIALS.map((m) => ({ value: `builtin:${m}`, label: BUILTIN_INFO[m].label })) },
                ...(projectMaterials.length ? [{ group: 'Materials in this project', options: projectMaterials.map((m) => ({ value: m, label: fileName(m).replace(/\.material\.json$/, '') })) }] : []),
                ...(projectImages.length ? [{ group: 'Images in this project', options: projectImages.map((m) => ({ value: m, label: fileName(m) })) }] : []),
                ...(MATERIAL_CHOICES.has(layer.material) || projectMaterials.includes(layer.material) || projectImages.includes(layer.material) ? [] : [{ value: layer.material, label: fileName(layer.material) }]),
              ]}
            />
            <NumberField aria-label="Texture size in meters" value={layer.tiling} min={0.25} max={200} step={0.5} precision={1} unit=" m" onChange={(v) => setLayer(i, { tiling: v })} className="w-16" />
          </div>
        ))}
        <p className="text-xs leading-4 text-fg-subtle">The number is how many meters one repeat of the texture covers.</p>
      </div>
    </Section>
  )
}

function Scatter({ terrain }: { terrain: OpenTerrain }) {
  const types = terrain.doc.scatter
  const [adding, setAdding] = useState('')
  const projectModels = useProjectFiles(isModelPath)
  const projectImages = useProjectFiles(isImagePath)
  const choices: SelectOptionEntry[] = [
    { group: 'Built-in objects', options: BUILTIN_OBJECTS.map((o) => ({ value: o, label: o[0]!.toUpperCase() + o.slice(1) })) },
    { group: 'Ground cover', options: BUILTIN_COVERS.map((o) => ({ value: o, label: (o[0]!.toUpperCase() + o.slice(1)).replace('-', ' ') })) },
    ...(projectModels.length ? [{ group: '3D models in this project', options: projectModels.map((m) => ({ value: m, label: fileName(m) })) }] : []),
    ...(projectImages.length ? [{ group: 'Images in this project (shown as cut-outs)', options: projectImages.map((m) => ({ value: m, label: fileName(m) })) }] : []),
  ]
  const setType = (index: number, patch: Record<string, unknown>) =>
    updateTerrainDoc(terrain.path, 'Change scatter type', (d) => ({ ...d, scatter: d.scatter.map((t, i) => (i === index ? ScatterTypeSchema.parse({ ...t, ...patch }) : t)) }))
  const remove = (index: number) => updateTerrainDoc(terrain.path, 'Remove scatter type', (d) => ({ ...d, scatter: d.scatter.filter((_, i) => i !== index) }))
  const add = (source: string) => {
    if (!source) return
    updateTerrainDoc(terrain.path, 'Add scatter type', (d) => {
      const used = new Set(d.scatter.map((t) => t.id))
      const baseId = (source.split('/').pop() ?? source).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'thing'
      let id = baseId
      for (let i = 2; used.has(id); i++) id = `${baseId}-${i}`
      const cover = (BUILTIN_COVERS as readonly string[]).includes(source)
      return { ...d, scatter: [...d.scatter, ScatterTypeSchema.parse({ id, name: id, source, kind: cover ? 'cover' : 'object', spacing: cover ? 0 : 3, wind: cover ? 1 : 0.2, fadeDistance: cover ? 60 : 500 })] }
    })
    setAdding('')
  }
  return (
    <Section title="Things to scatter" storageKey="inspector.terrain.scatter" defaultOpen={false}>
      <div className="flex flex-col gap-1 px-3 py-2">
        {types.map((type, i) => (
          <SliderSource
            key={type.id}
            className="items-center gap-1.5"
            menuLabel={`Make a slider for ${type.name.toLowerCase()} density`}
            address={{ on: [`terrain:${terrain.path}`], field: `scatter.${type.id}.density`, label: `${type.name} density`, min: 0, max: type.kind === 'cover' ? 3 : 1, step: 0.05, unit: '×' }}
          >
            <span className="flex min-w-0 flex-1" title={type.source === type.name ? undefined : `From ${fileName(type.source)}`}>
              <InlineText aria-label="Name" value={type.name} required onCommit={(name) => setType(i, { name })} className="min-w-0 flex-1 text-sm" />
            </span>
            {type.kind === 'object' ? <Checkbox checked={type.collider} onCheckedChange={(v) => setType(i, { collider: v === true })} label="Collision" /> : <span className="w-[86px] text-xs whitespace-nowrap text-fg-subtle">ground cover</span>}
            <IconButton label={`Remove ${type.name}`} icon={Trash2} onClick={() => remove(i)} />
          </SliderSource>
        ))}
        <div className="flex items-center gap-1.5 pt-1">
          <Select size="sm" aria-label="Add something to scatter" placeholder="Add something to scatter…" value={adding} onValueChange={(v) => add(v)} options={choices} className="min-w-0 flex-1" />
        </div>
        <p className="text-xs leading-4 text-fg-subtle">Built-in trees, rocks and grass, or any 3D model or image in this project.</p>
      </div>
    </Section>
  )
}

function MoreRow({ id, terrain, component }: { id: string; terrain: OpenTerrain; component: TerrainComponent }) {
  const [start, setStart] = useState<TerrainStart>('hills')
  const [low, setLow] = useState(0)
  const [high, setHigh] = useState(60)
  const fileInput = useRef<HTMLInputElement>(null)
  const setComponent = (patch: Partial<TerrainComponent>, label: string) =>
    sceneStore.getState().commit(label, (doc) => {
      const entity = doc.entities.find((e) => e.id === id)
      return entity ? updateEntity(doc, id, { components: { ...entity.components, terrain: { ...component, ...patch } } }) : doc
    })
  const exportPng = async () => {
    const t = getTerrain(terrain.path)
    if (!t) return
    const path = terrain.path.replace(/\.terrain\.json$/, '-heightmap.png')
    const result = await bridge.invoke('project:writeBytes', path, bytesToBase64(exportHeightmap(t)))
    if (result.ok) toast.success(`Saved ${path}`)
    else toast.error('Could not save the heightmap', { description: result.error })
  }
  const importPng = async (file: File) => {
    try {
      importHeightmap(terrain.path, new Uint8Array(await file.arrayBuffer()), low, high)
    } catch (error) {
      toast.error('Could not read that image', { description: error instanceof Error ? error.message : String(error) })
    }
  }
  const changedFromDefault = !component.collider || !component.castShadow || terrain.doc.detail !== 1 || !terrain.doc.horizon
  return (
    <More id="inspector.terrain" changed={changedFromDefault}>
      <div className="flex flex-col gap-2 pt-1 [--field-label-width:72px]">
        <p className="text-xs text-fg-subtle">
          {terrain.doc.size} m across, a sample every {Math.round((terrain.doc.size / terrain.doc.resolution) * 100) / 100} m · {terrain.data.objectCount()} things scattered · {terrain.path}
        </p>
        <Field label="Start over">
          <div className="flex flex-1 items-center gap-1.5">
            <Select size="sm" aria-label="Starting point" value={start} onValueChange={(v) => setStart(v as TerrainStart)} options={TERRAIN_STARTS.map((s) => ({ value: s, label: START_INFO[s].label }))} className="flex-1" />
            <IconButton label="Start the terrain over from this (undoable)" icon={RotateCcw} onClick={() => void regenerateTerrain(terrain.path, { start, seed: 1 + Math.floor(Math.random() * 99999) }).catch(() => undefined)} />
          </div>
        </Field>
        <Field label="Detail">
          <Slider aria-label="Detail at a distance" min={0.5} max={4} step={0.1} value={terrain.doc.detail} onChange={(v) => updateTerrainDoc(terrain.path, 'Change terrain detail', (d) => ({ ...d, detail: v }))} className="flex-1" />
        </Field>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <Checkbox checked={component.collider} onCheckedChange={(v) => setComponent({ collider: v === true }, 'Terrain collision')} label="Collision" />
          <Checkbox checked={component.castShadow} onCheckedChange={(v) => setComponent({ castShadow: v === true }, 'Terrain shadows')} label="Casts shadows" />
          <Checkbox checked={terrain.doc.horizon} onCheckedChange={(v) => updateTerrainDoc(terrain.path, v === true ? 'Show land beyond the edge' : 'Hide land beyond the edge', (d) => ({ ...d, horizon: v === true }))} label="Land beyond the edge" />
        </div>
        <Field label="Heightmap">
          <div className="flex flex-1 items-center gap-1">
            <Button size="sm" variant="ghost" icon={Download} onClick={() => void exportPng()}>Export</Button>
            <Button size="sm" variant="ghost" icon={Upload} onClick={() => fileInput.current?.click()}>Import…</Button>
            <input ref={fileInput} type="file" accept="image/png" hidden onChange={(e) => e.target.files?.[0] && void importPng(e.target.files[0])} />
          </div>
        </Field>
        <Field label="Import as">
          <div className="flex flex-1 items-center gap-1 text-xs text-fg-subtle">
            <NumberField aria-label="Height of black" value={low} step={1} precision={0} unit=" m" onChange={setLow} className="w-20" />
            to
            <NumberField aria-label="Height of white" value={high} step={1} precision={0} unit=" m" onChange={setHigh} className="w-20" />
          </div>
        </Field>
      </div>
    </More>
  )
}
