/**
 * Shared motion in the Model section: the animation libraries the model
 * uses (its `.motion.json` sidecar), how their clips land on this skeleton
 * (the retargeting report, with plain warnings such as "left arm not
 * mapped"), the bone mapping (editable), and the two retargeting choices
 * people actually need (feet on the ground, two-handed holds).
 */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Library, Plus, TriangleAlert, X } from 'lucide-react'
import { HUMANOID_BODY, sidecarPathFor, type RetargetReport } from '@shared/motion'
import type { ModelTemplate } from '@runtime/render/models'
import { Button, Checkbox, Field, IconButton, Popover, PopoverContent, PopoverTrigger, SearchList, Select, toast, Collapse } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '../assets/file-index'
import { SectionNote } from '../inspector/section-kit'
import { libraryLabel, updateSidecar } from './motion-store'

const SLOT_LABELS: Record<string, string> = {
  root: 'Root',
  pelvis: 'Hips',
  spine_01: 'Spine (low)',
  spine_02: 'Spine (middle)',
  spine_03: 'Chest',
  neck_01: 'Neck',
  Head: 'Head',
  clavicle_l: 'Left shoulder',
  upperarm_l: 'Left upper arm',
  lowerarm_l: 'Left forearm',
  hand_l: 'Left hand',
  clavicle_r: 'Right shoulder',
  upperarm_r: 'Right upper arm',
  lowerarm_r: 'Right forearm',
  hand_r: 'Right hand',
  thigh_l: 'Left thigh',
  calf_l: 'Left shin',
  foot_l: 'Left foot',
  ball_l: 'Left toes',
  thigh_r: 'Right thigh',
  calf_r: 'Right shin',
  foot_r: 'Right foot',
  ball_r: 'Right toes',
}
const UNMAPPED = '\u0000none'
const AUTO = '\u0000auto'

export function MotionField({ model, template, onBrowse }: { model: string; template: ModelTemplate; onBrowse(): void }) {
  const motion = template.motion
  const files = useProjectStore((s) => s.files)
  const [adding, setAdding] = useState(false)
  const [showMap, setShowMap] = useState(false)
  const libraries = motion?.sidecar?.libraries ?? []
  const loaded = motion?.libraries ?? []
  const candidates = useMemo(
    () =>
      getFileIndex(files)
        .all.filter((n) => n.kind === 'file' && /\.(glb|gltf)$/i.test(n.path) && n.path !== model && !libraries.includes(n.path))
        .sort((a, b) => Number(!a.path.startsWith('assets/motion/')) - Number(!b.path.startsWith('assets/motion/')) || a.path.localeCompare(b.path)),
    [files, model, libraries],
  )
  const report: RetargetReport | null = motion?.report() ?? null
  const write = async (change: Parameters<typeof updateSidecar>[1], what: string) => {
    const result = await updateSidecar(model, change)
    if (!result.ok) toast.error(`Couldn’t ${what}`, { description: result.error })
  }
  const addLibrary = (path: string) => {
    setAdding(false)
    void write((s) => ({ ...s, libraries: s.libraries.includes(path) ? s.libraries : [...s.libraries, path] }), 'add the animations')
  }
  const removeLibrary = (path: string) => void write((s) => ({ ...s, libraries: s.libraries.filter((l) => l !== path) }), 'remove the animations')
  const retarget = motion?.sidecar?.retarget ?? {}

  return (
    <>
      <Field label="Animation packs" hint={`Animation files this model also plays, like the ones copied from animation packs (any character on the same kind of skeleton). Saved in ${sidecarPathFor(model).split('/').pop()}.`} alignTop>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {libraries.map((path) => {
            const lib = loaded.find((l) => l.path === path)
            const count = lib?.clips.length ?? 0
            return (
              <div key={path} className="flex h-6 min-w-0 items-center gap-1.5 rounded-sm border border-line bg-raised pr-0.5 pl-1.5 text-sm" title={path}>
                <Library size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
                <span className="min-w-0 flex-1 truncate text-fg">{libraryLabel(path)}</span>
                <span className={lib ? 'shrink-0 text-xs text-fg-subtle tabular' : 'shrink-0 text-xs text-warning'}>{lib ? `${count} animation${count === 1 ? '' : 's'}` : 'missing'}</span>
                <IconButton label={`Stop using ${libraryLabel(path)}`} icon={X} onClick={() => removeLibrary(path)} />
              </div>
            )
          })}
          <div className="flex flex-wrap gap-1">
            <Popover open={adding} onOpenChange={setAdding}>
              <PopoverTrigger asChild>
                <Button size="sm" variant="secondary" icon={Plus}>
                  Add file
                </Button>
              </PopoverTrigger>
              <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
                {adding ? (
                  <div className="p-1.5">
                    <SearchList
                      aria-label="Animation files"
                      placeholder="Search .glb files"
                      items={candidates.map((n) => ({ value: n.path, label: n.path.split('/').pop() ?? n.path, description: n.path }))}
                      onSelect={addLibrary}
                      empty="No other .glb or .gltf files in the project. Use “Browse animations” to bring some in from an animation pack."
                    />
                  </div>
                ) : null}
              </PopoverContent>
            </Popover>
            <Button size="sm" variant="secondary" icon={Library} onClick={onBrowse}>
              Browse
            </Button>
          </div>
        </div>
      </Field>
      {motion?.problems.length ? <SectionNote tone="warning">{motion.problems.join('. ')}.</SectionNote> : null}
      {report && libraries.length ? (
        <>
          <SectionNote tone={report.warnings.length ? 'warning' : undefined}>
            {report.summary}
            {report.warnings.length ? ` ${report.warnings.join(' ')}` : ''}
          </SectionNote>
          {report.mode === 'retarget' ? (
            <>
              <Field label="Feet" hint="Feet follow the library’s foot path, scaled to this character’s legs, so they don’t slide or float">
                <Checkbox
                  checked={retarget.feet !== 'fk'}
                  onCheckedChange={(on) => void write((s) => ({ ...s, retarget: { ...s.retarget, feet: on ? undefined : 'fk' } }), 'change the setting')}
                  label="Keep feet on the ground"
                />
              </Field>
              <Field label="Hands" hint="Hands reach where the library’s hands are (two-handed weapons, carrying). Off: arms copy the library’s arm angles.">
                <Checkbox
                  checked={retarget.hands === 'ik'}
                  onCheckedChange={(on) => void write((s) => ({ ...s, retarget: { ...s.retarget, hands: on ? 'ik' : undefined } }), 'change the setting')}
                  label="Reach the library’s hand positions"
                />
              </Field>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => setShowMap((v) => !v)}
            className="flex h-6 items-center gap-1 self-start rounded-sm px-1 text-xs text-fg-muted hover:text-fg"
            aria-expanded={showMap}
          >
            <ChevronRight size={13} strokeWidth={1.75} aria-hidden className={cn('transition-transform duration-200 ease-out', showMap && 'rotate-90')} />
            Bone mapping · {report.targetScheme}
          </button>
          <Collapse open={showMap} gap={4}>
            <BoneMap model={model} template={template} report={report} write={write} />
          </Collapse>
        </>
      ) : null}
    </>
  )
}

function BoneMap({ model, template, report, write }: { model: string; template: ModelTemplate; report: RetargetReport; write: (change: Parameters<typeof updateSidecar>[1], what: string) => Promise<void> }) {
  void model
  const motion = template.motion!
  const mapping = motion.mapping
  const bones = template.bones
  const user = motion.sidecar?.map ?? {}
  const options = useMemo(() => [{ value: AUTO, label: 'Automatic' }, { value: UNMAPPED, label: 'Not mapped' }, 'separator' as const, ...bones.map((b) => ({ value: b, label: b }))], [bones])
  return (
    <div className="flex flex-col gap-0.5 pb-1">
      {HUMANOID_BODY.map((slot) => {
        const bone = mapping.slots[slot]
        const how = mapping.how[slot]
        const own = user[slot]
        const required = !['root', 'clavicle_l', 'clavicle_r', 'ball_l', 'ball_r', 'spine_02', 'neck_01'].includes(slot)
        const value = own === undefined ? AUTO : own === '' ? UNMAPPED : own
        return (
          <Field key={slot} label={SLOT_LABELS[slot] ?? slot} hint={`Engine bone “${slot}”${bone ? ` → ${bone} (${how === 'user' ? 'chosen' : how === 'shape' ? 'found by the skeleton’s shape' : 'found by name'})` : ''}`}>
            <Select<string>
              value={value}
              options={options.map((o) => (typeof o === 'object' && o.value === AUTO ? { ...o, label: bone && own === undefined ? `${bone} (automatic)` : 'Automatic: not found' } : o))}
              className="flex-1"
              aria-label={SLOT_LABELS[slot] ?? slot}
              onValueChange={(next) =>
                void write((s) => {
                  const map = { ...s.map }
                  if (next === AUTO) delete map[slot]
                  else map[slot] = next === UNMAPPED ? '' : next
                  return { ...s, map }
                }, 'change the bone mapping')
              }
            />
            {!bone && required ? <TriangleAlert size={14} strokeWidth={1.75} aria-label="Not mapped" className="shrink-0 text-warning" /> : null}
          </Field>
        )
      })}
      {report.corrected.length ? <SectionNote>Rest pose corrected: {report.corrected.slice(0, 6).map((c) => `${c.bone} ${c.degrees}°`).join(', ')}{report.corrected.length > 6 ? ', …' : ''}.</SectionNote> : null}
    </div>
  )
}
