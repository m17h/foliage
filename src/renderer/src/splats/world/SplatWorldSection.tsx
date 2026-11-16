/**
 * The splat's "Play in it" section (under the Splat section): one click makes
 * the capture a place to walk around in ("Make this a level"), the collision's
 * state and its overlay; under More the collision's detail, what to leave
 * out, footsteps, light for objects, and the single steps (straighten,
 * which way is up, real size, recentre) and the shaping tools.
 */
import { memo, useEffect, useState } from 'react'
import { Box, Combine, FileOutput, Footprints, LocateFixed, MoveVertical, Ruler, Scissors, Sparkles, SunMedium, X } from 'lucide-react'
import { normalizeSplat, type SplatComponent } from '@shared/splat/component'
import type { CollisionFile, CollisionSettingsFile } from '@shared/splat/collision/format'
import { Button, Field, IconButton, More, Section, Select, Slider, Switch } from '@/components/ui'
import { SectionNote } from '@/panels/inspector/section-kit'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { buildSplatCollision, cancelSplatCollision, readCollisionFile, setCollisionOverlay, setCollisionSettings, splatWorldStore } from './actions'
import { makeSplatLevelByHand, recentreSplatOnFloor, straightenSplat } from './level'
import { startSplatPick } from './pick'
import { openSplatShaping } from '../edit/shaping-store'
import { mergeSplats, saveSplatAsNewFile } from '../edit/bake'

const SURFACES = ['stone', 'wood', 'grass', 'dirt', 'sand', 'snow', 'metal', 'carpet', 'tile', 'gravel', 'water'] as const

function useCollisionFile(file: string | undefined): { data: CollisionFile | null; error: string | null } {
  const version = splatWorldStore((s) => s.version)
  const [state, setState] = useState<{ data: CollisionFile | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    if (!file) return
    let live = true
    readCollisionFile(file)
      .then((data) => live && setState({ data, error: null }))
      .catch((e: Error) => live && setState({ data: null, error: e.message }))
    return () => {
      live = false
    }
  }, [file, version])
  return state
}

export const SplatWorldSection = memo(function SplatWorldSection({ ids }: { ids: readonly string[] }) {
  const raw = useEntitySlice(ids, (e) => e.components.splat)
  const id = ids[ids.length - 1]!
  const component = normalizeSplat(raw[raw.length - 1]) as SplatComponent | null
  const build = splatWorldStore((s) => s.builds[id])
  const error = splatWorldStore((s) => s.errors[id])
  const overlay = splatWorldStore((s) => s.overlay.includes(id))
  const { data, error: fileError } = useCollisionFile(component?.file)
  if (ids.length > 1) {
    const all = raw.every((c) => !!normalizeSplat(c))
    return all ? (
      <Section title="Play in it" icon={Footprints} storageKey="inspector.splat-world">
        <Field label="Splats" hint="One file with all of them, placed as the first">
          <Button size="sm" variant="secondary" icon={Combine} onClick={() => void mergeSplats(ids)}>
            Merge into one file
          </Button>
        </Field>
      </Section>
    ) : null
  }
  if (!component) return null
  const settings = data?.settings
  const has = !!data?.mesh || data?.built?.from === 'collider'
  const off = component.collision === false
  const stats = (data?.stats ?? {}) as { triangles?: number; ms?: number; floaters?: number; voxel?: number }
  const set = (patch: Partial<CollisionSettingsFile>, label: string) => void setCollisionSettings(id, patch, label)
  const setField = (field: 'collision' | 'lightObjects' | 'surface', value: unknown, label: string) =>
    commitEntities(() => `${label} on ${describeEntities(ids)}`, ids, (e) => {
      const c = normalizeSplat(e.components.splat)
      return c ? { components: { splat: { ...((e.components as { splat: object }).splat), [field]: value } } } : null
    })
  const changedMore = !!settings && (settings.detail !== 0.5 || settings.ignoreAbove !== null || settings.removed.length > 0 || settings.blockers.length > 0) || component.lightObjects === false || (component.surface ?? 'stone') !== 'stone'
  return (
    <Section title={<span title="Walking, bumping and placing things on the splat, and light for objects in it">Play in it</span>} icon={Footprints} storageKey="inspector.splat-world">
      {build ? (
        <>
          <Field label="Collision">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={Math.round(build.fraction * 100)} aria-label={build.stage}>
                <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.max(4, build.fraction * 100)}%` }} />
              </div>
              <IconButton label="Cancel" icon={X} onClick={() => cancelSplatCollision(id)} />
            </div>
          </Field>
          <SectionNote>{build.stage}…</SectionNote>
        </>
      ) : (
        <>
          <div className="flex gap-2">
            <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
            <Button size="sm" variant={has ? 'secondary' : 'primary'} icon={Sparkles} className="min-w-0 flex-1" onClick={() => void makeSplatLevelByHand(id)}>
              Make this a level
            </Button>
          </div>
          <Field label="Collision" hint="What characters walk on and bump into, made from the splat">
            {has && !off ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">
                  {data?.built?.from === 'collider' ? 'From its collider file' : `${Number(stats.triangles ?? 0).toLocaleString()} triangles`}
                </span>
                <Switch checked={overlay} onCheckedChange={(on) => setCollisionOverlay(id, on)} label="Show" />
              </div>
            ) : off ? (
              <span className="text-sm text-fg-subtle">Off</span>
            ) : (
              <Button size="sm" variant="secondary" icon={Box} onClick={() => void buildSplatCollision(id).catch(() => {})}>
                Make collision
              </Button>
            )}
          </Field>
        </>
      )}
      {error ? <SectionNote tone="warning">{error}</SectionNote> : null}
      {fileError ? <SectionNote tone="warning">{fileError}</SectionNote> : null}
      <More id="inspector.splat-world" changed={changedMore}>
        <Field label="Solid" hint="Off: things pass through the splat (it is only seen)">
          <Switch checked={!off} onCheckedChange={(on) => setField('collision', on ? undefined : false, on ? 'Turn collision on' : 'Turn collision off')} />
        </Field>
        <Field label="Detail" hint="Finer follows small steps and furniture; coarser is quicker">
          <Slider
            value={settings?.detail ?? 0.5}
            min={0}
            max={1}
            step={0.05}
            onChange={() => {}}
            onCommit={(v) => set({ detail: v }, 'Change collision detail')}
          />
        </Field>
        <Field label="Leave out above" hint="Ceilings, tree tops: nothing to stand on more than this above the floor">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Switch checked={settings?.ignoreAbove != null} onCheckedChange={(on) => set({ ignoreAbove: on ? Math.max(1, Math.round(((data?.floor?.top ?? 3) - 0.2) * 10) / 10) : null }, on ? 'Leave out the top' : 'Keep the top')} />
            {settings?.ignoreAbove != null ? (
              <Slider className="min-w-0 flex-1" value={settings.ignoreAbove} min={0.5} max={Math.max(6, Math.ceil(data?.floor?.top ?? 6))} step={0.1} withInput unit="m" onChange={() => {}} onCommit={(v) => set({ ignoreAbove: v }, 'Change what is left out')} />
            ) : null}
          </div>
        </Field>
        <Field label="Footsteps" hint="What steps on it sound like">
          <Select
            value={component.surface ?? 'stone'}
            onValueChange={(v) => setField('surface', v === 'stone' ? undefined : v, 'Change footsteps')}
            options={SURFACES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) }))}
          />
        </Field>
        <Field label="Lit by it" hint="Objects inside take their light from the splat's own colours">
          <Switch checked={component.lightObjects !== false} onCheckedChange={(on) => setField('lightObjects', on ? undefined : false, on ? 'Light objects from the splat' : 'Stop lighting objects from the splat')} />
        </Field>
        <Field label="Fix it" alignTop>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
            <Button size="sm" variant="secondary" icon={MoveVertical} onClick={() => void straightenSplat(id)}>
              Straighten
            </Button>
            <Button size="sm" variant="secondary" icon={SunMedium} onClick={() => startSplatPick(id, 'up')}>
              This is the floor
            </Button>
            <Button size="sm" variant="secondary" icon={Ruler} onClick={() => startSplatPick(id, 'size')}>
              Real size…
            </Button>
            <Button size="sm" variant="secondary" icon={LocateFixed} onClick={() => void recentreSplatOnFloor(id)}>
              Pivot on floor
            </Button>
          </div>
        </Field>
        <Field label="Shape it" hint="Crop, clean up, erase, split off, paint away collision, add blockers">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" icon={Scissors} onClick={() => openSplatShaping(id)}>
              Shape the splat
            </Button>
            <Button size="sm" variant="ghost" icon={FileOutput} onClick={() => void saveSplatAsNewFile(id)}>
              Save as new file
            </Button>
          </div>
        </Field>
        {has && !build ? (
          <SectionNote>
            {stats.voxel ? `Made at ${Math.round(Number(stats.voxel) * 100)} cm detail` : 'Made'}
            {stats.floaters ? `, ${Number(stats.floaters).toLocaleString()} floating splats left out` : ''}
            {data?.floor ? `, floor ${data.floor.tilt < 0.5 ? 'level' : `tilted ${data.floor.tilt.toFixed(1)}°`}` : ''}.{' '}
            <button type="button" className="underline decoration-dotted hover:text-fg" onClick={() => void buildSplatCollision(id).catch(() => {})}>
              Make again
            </button>
          </SectionNote>
        ) : null}
      </More>
    </Section>
  )
})
