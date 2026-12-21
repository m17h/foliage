/**
 * Model section: a rendered picture of the 3D model, the file it shows,
 * which animation plays and how, its size and where it stands on the
 * object, its tint and shadows. The preview button plays the animation in
 * the viewport without changing the scene.
 */
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { Check, ChevronDown, CircleSlash, Cuboid, Pause, Play, Sparkles, SquareSplitHorizontal, TriangleAlert, X } from 'lucide-react'
import { isModelPath, MODEL_ANCHORS, type ModelAnchor, type ModelComponent } from '@shared/scene'
import { isConvertibleModelPath } from '@shared/model-convert'
import { modelPathsForPlacing } from '@/lib/model-conversions'
import { countParts, describeClips, gltfSummary, modelFit, modelParts, partLabel } from '@runtime/render/models'
import { Button, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, SearchInput, Select, Spinner, buttonFieldSurface, toast } from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { useModelAsset } from '@/lib/model-assets'
import { useProjectStore } from '@/store/project'
import { useModelPreview } from '@/viewport/model-preview'
import { getFileIndex, parentFolder } from '../assets/file-index'
import { AnimationPicker } from '../motion/AnimationPicker'
import { MotionField } from '../motion/MotionField'
import { AnimatorArea } from '../animator/AnimatorArea'
import { useMotionBrowser } from '../motion/motion-store'
import { ModelThumb } from '../assets/ModelThumb'
import { openBakeScreen } from '../bake/session'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSelect, useBoundGesture } from './bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from './edit'
import { ComponentSectionShell, RANGES, SectionNote, changed, labelFor, resetComponent, setField } from './section-kit'
import { GroundFields, ModelMaterials } from '@/surfaces/SurfaceFields'
import { splitModelByHand, splitProblem } from '@/world/split-model'
import { useSceneStore } from '@/store/scene'
import { HeroLook, HeroMore, isHeroModel } from './HeroFields'

const R = RANGES.model
const NONE = '\u0000none'

const ANCHOR_LABELS: Record<ModelAnchor, string> = {
  file: 'As in the file',
  bottom: 'Feet (bottom center)',
  center: 'Center',
}
const ANCHOR_OPTIONS: SelectOptionEntry<ModelAnchor>[] = MODEL_ANCHORS.map((value) => ({ value, label: ANCHOR_LABELS[value] }))
const ANCHOR_HELP: Record<ModelAnchor, string> = {
  file: 'The object’s position is the model’s own origin, as its artist made it.',
  bottom: 'The object’s position is the middle of the model’s base, so it stands on what it is placed on.',
  center: 'The object’s position is the middle of the model, handy for things that spin or float.',
}

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

function assignModel(ids: readonly string[], path: string) {
  commitEntities(
    () => `Set model of ${describeEntities(ids)}`,
    ids,
    (e) => {
      const model = e.components.model
      if (!model || model.file === path) return null
      // A different file has other animations: keep the animation only if it is shared by name (checked on load).
      // Its parts are others too: the new file shows whole.
      return { components: { model: { ...model, file: path, animation: '', part: undefined } } }
    },
  )
}

// --- drop ----------------------------------------------------------------------------------

type DropState = 'none' | 'ok' | 'bad'

function useModelDrop(onDrop: (path: string) => void) {
  const [state, setState] = useState<DropState>('none')
  const depth = useRef(0)
  const judge = (event: DragEvent): DropState => {
    if (!hasAssetDrag(event.dataTransfer)) return 'none'
    const peek = peekAssetDrag()
    return !peek || isModelPath(peek.path) || isConvertibleModelPath(peek.path) ? 'ok' : 'bad'
  }
  return {
    state,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        const next = judge(event)
        if (next === 'none') return
        depth.current++
        setState(next)
      },
      onDragOver: (event: DragEvent) => {
        const next = judge(event)
        if (next === 'none') return
        event.preventDefault()
        event.dataTransfer.dropEffect = next === 'ok' ? 'copy' : 'none'
      },
      onDragLeave: () => {
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setState('none')
      },
      onDrop: (event: DragEvent) => {
        depth.current = 0
        setState('none')
        const payload = getAssetDrag(event.dataTransfer)
        if (!payload) return
        event.preventDefault()
        if (isConvertibleModelPath(payload.path)) {
          // FBX / OBJ / Collada: its converted .glb (waits for the conversion, or says why not).
          void modelPathsForPlacing([payload.path]).then(([glb]) => { if (glb) onDrop(glb) })
          return
        }
        if (!isModelPath(payload.path)) {
          toast.warning('That file isn’t a 3D model', { description: 'Use a glTF model: a .glb file (or a .gltf with its files).' })
          return
        }
        onDrop(payload.path)
      },
    },
  }
}

// --- picker ----------------------------------------------------------------------------------

function ModelPicker({ value, onPick }: { value: string | null; onPick: (path: string | null) => void }) {
  const files = useProjectStore((s) => s.files)
  const [query, setQuery] = useState('')
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const all = useMemo(
    () =>
      getFileIndex(files)
        .all.filter((n) => n.kind === 'file' && isModelPath(n.path))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [files],
  )
  const needle = query.trim().toLowerCase()
  const rows = useMemo(() => {
    const matching = all.filter((n) => !needle || n.path.toLowerCase().includes(needle)).map((n) => n.path)
    return needle ? matching : [NONE, ...matching]
  }, [all, needle])
  const [active, setActive] = useState(() => Math.max(0, rows.indexOf(value || NONE)))
  useEffect(() => setActive(0), [needle])
  useEffect(() => inputRef.current?.focus(), [])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length) setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      if (row !== undefined) onPick(row === NONE ? null : row)
    }
  }
  const optionId = (i: number) => `${listId}-${i}`
  return (
    <div className="flex min-w-0 flex-col">
      <div className="p-1.5 pb-1">
        <SearchInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder="Search 3D models"
          aria-label="3D models"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label="3D models" className="max-h-80 overflow-y-auto px-1 pb-1">
        {all.length === 0 && !needle ? (
          <div role="presentation" className="px-2 pt-1 pb-3 text-center text-xs text-fg-subtle">
            This project has no 3D models yet. Import a .glb file (Assets › Import…), or drag one onto Assets.
          </div>
        ) : null}
        {rows.length === 0 ? (
          <div role="presentation" className="px-2 py-4 text-center text-xs text-fg-subtle">
            No model matches.
          </div>
        ) : (
          rows.map((path, i) => {
            const none = path === NONE
            const selected = none ? !value : value === path
            const folder = none ? '' : parentFolder(path)
            return (
              <div
                key={path}
                id={optionId(i)}
                data-index={i}
                role="option"
                aria-selected={i === active}
                data-highlighted={i === active ? '' : undefined}
                onPointerMove={() => i !== active && setActive(i)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => onPick(none ? null : path)}
                className="flex h-10 cursor-default items-center gap-2 rounded-sm px-1.5 select-none data-highlighted:bg-active"
              >
                {none ? (
                  <span className="flex size-8 shrink-0 items-center justify-center text-fg-subtle">
                    <CircleSlash size={14} strokeWidth={1.75} aria-hidden />
                  </span>
                ) : (
                  <ModelThumb path={path} box={32} className="bg-raised" />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-fg">{none ? 'None' : basename(path)}</span>
                  {none ? null : <span className="truncate text-xs text-fg-subtle">3D model{folder ? ` · ${folder}` : ''}</span>}
                </span>
                {selected ? <Check size={14} strokeWidth={2} aria-hidden className="shrink-0 text-fg-muted" /> : null}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

// --- split ----------------------------------------------------------------------------------

/** A model of several things (a level, a room with furniture) becomes objects to grab one by one. */
function SplitField({ id, version }: { id: string; version: number }) {
  const doc = useSceneStore((s) => s.doc)
  const [busy, setBusy] = useState(false)
  const model = doc?.entities.find((e) => e.id === id)?.components.model
  const root = useModelAsset(model?.file ?? null).asset?.data?.scene
  const count = useMemo(() => (root ? countParts(modelParts(root, model?.part)) : 0), [root, model?.part, version])
  if (!root || splitProblem(doc, id) || count < 2) return null
  return (
    <Field label="Pieces" hint="Makes each part of this model an object of its own, so you can move, turn, resize or remove it. Everything stays where it is, and undo puts it back together.">
      <Button
        size="sm"
        icon={SquareSplitHorizontal}
        loading={busy}
        onClick={() => {
          setBusy(true)
          void splitModelByHand(id).finally(() => setBusy(false))
        }}
        className="flex-1"
      >
        Split into {count} pieces
      </Button>
    </Field>
  )
}

// --- section ----------------------------------------------------------------------------------

const PREVIEW_H = 128

export const ModelSection = memo(function ModelSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.model).filter((c): c is ModelComponent => !!c)
  const label = labelFor(ids, 'model')
  const pick = <F extends keyof ModelComponent>(f: F) => comps.map((c) => c[f])
  const primary = comps[comps.length - 1] ?? null
  const files = pick('file')
  const file = primary?.file ?? ''
  const sameFile = files.every((f) => f === file)
  // The built-in hero (every selected object shows it, whatever its colors).
  const hero = files.length > 0 && files.every(isHeroModel)
  const { asset, state, version } = useModelAsset(sameFile && file ? file : null)
  const whole = asset?.data ?? null
  const part = primary?.part ?? ''
  const samePart = comps.every((c) => (c.part ?? '') === part)
  const template = samePart ? (whole?.part(part) ?? null) : whole
  const [pickerOpen, setPickerOpen] = useState(false)
  const drop = useModelDrop((path) => assignModel(ids, path))
  const previewIds = useModelPreview((s) => s.ids)
  const previewing = ids.some((id) => previewIds.includes(id))

  const clips = template?.clipInfo ?? []
  const animations = pick('animation')
  const animation = primary?.animation ?? ''
  const sameAnimation = animations.every((a) => a === animation)
  const animationGesture = useBoundGesture<string>(ids, label, setField('model', 'animation'))
  const missing = template && animation && sameAnimation && !template.hasClip(animation)
  const clip = clips.find((c) => c.name === animation)
  const heights = pick('height')
  const anchors = pick('anchor')
  const anchor = anchors[anchors.length - 1]

  // Size in the world at scale 1.
  let sizeText: string | null = null
  if (template && primary && !template.bounds.isEmpty()) {
    const fit = modelFit(template.bounds, primary.height, primary.anchor)
    const tall = (template.bounds.max.y - template.bounds.min.y) * fit.scale
    sizeText = `${tall < 10 ? tall.toFixed(2) : Math.round(tall)} m tall`
  }

  const browse = () => useMotionBrowser.getState().show({ ids, model: file })
  const togglePreview = () => {
    const store = useModelPreview.getState()
    for (const id of ids) store.set(id, !previewing)
  }
  const choose = (path: string | null) => {
    setPickerOpen(false)
    if (path === null) {
      commitEntities(() => `Clear model of ${describeEntities(ids)}`, ids, (e) => (e.components.model?.file ? { components: { model: { ...e.components.model, file: '', animation: '', part: undefined } } } : null))
    } else assignModel(ids, path)
  }

  return (
    <ComponentSectionShell componentKey="model" ids={ids} onReset={() => resetComponent('model', ids, 'file')}>
      <div {...drop.handlers} className="flex flex-col gap-1">
        {sameFile ? (
          <div
            className={cn(
              'relative mb-1 flex items-center justify-center overflow-hidden rounded-md border bg-raised',
              !file ? 'border-dashed border-line-strong' : 'border-line',
              drop.state === 'ok' && 'border-accent ring-1 ring-accent-line',
              drop.state === 'bad' && 'border-danger',
            )}
            style={{ height: PREVIEW_H }}
          >
            {!file ? (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-md text-fg-subtle hover:text-fg-muted"
              >
                <Cuboid size={20} strokeWidth={1.5} aria-hidden />
                <span className="text-xs">Drop a 3D model here, or choose one</span>
              </button>
            ) : state === 'loading' ? (
              <Spinner size={14} label="Loading model" />
            ) : state === 'error' ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-warning">
                <TriangleAlert size={18} strokeWidth={1.75} aria-hidden />
                <span className="text-xs">This model can’t be shown</span>
              </div>
            ) : (
              <>
                <ModelThumb path={file} part={samePart ? part : undefined} box={PREVIEW_H - 8} icon={false} />
                <div className="pointer-events-none absolute inset-x-1.5 bottom-1 flex items-end justify-between gap-2 text-2xs text-fg-muted tabular">
                  <span className="truncate rounded-sm bg-black/55 px-1 leading-4">
                    {clip ? `${clip.name} · ${clip.duration.toFixed(2)} s` : clips.length ? 'Rest pose' : 'No animations'}
                  </span>
                  {sizeText ? (
                    <span className="shrink-0 rounded-sm bg-black/55 px-1 leading-4" title="Height in the world at scale 1">
                      {sizeText}
                    </span>
                  ) : null}
                </div>
                <div className="absolute top-1 left-1">
                  <IconButton label="Turn into pixel art…" icon={Sparkles} variant="subtle" onClick={() => void openBakeScreen({ modelPath: file, entityIds: [...ids] })} />
                </div>
                {clip ? (
                  <div className="absolute top-1 right-1">
                    <IconButton
                      label={previewing ? 'Stop the preview' : 'Play in the viewport (does not change the scene)'}
                      icon={previewing ? Pause : Play}
                      variant="subtle"
                      onClick={togglePreview}
                    />
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
        <Field label="Model" hint="The 3D model file this object shows: a .glb file, or a .gltf with its files">
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={!sameFile ? 'Model: mixed' : file ? `Model: ${basename(file)}` : 'Model: none'}
                className={cn(
                  buttonFieldSurface,
                  'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-0.5 text-left text-sm',
                  drop.state === 'ok' && 'border-accent',
                  drop.state === 'bad' && 'border-danger',
                )}
              >
                {file && sameFile ? <ModelThumb path={file} part={samePart ? part : undefined} box={20} className="bg-raised" /> : <span className="size-5 shrink-0" />}
                <span className={cn('min-w-0 flex-1 truncate', !sameFile || !file ? 'text-fg-subtle' : 'text-fg')}>
                  {!sameFile ? (hero ? 'Built-in hero' : 'Mixed') : file ? (hero ? 'Built-in hero' : basename(file)) : 'Choose a model…'}
                </span>
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
              </button>
            </PopoverTrigger>
            <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
              {pickerOpen ? <ModelPicker value={sameFile ? file : null} onPick={choose} /> : null}
            </PopoverContent>
          </Popover>
          {file && sameFile ? <IconButton label="Clear model" icon={X} onClick={() => choose(null)} /> : null}
        </Field>
      </div>
      {!sameFile ? <SectionNote>These objects show different models. Animations are set per model.</SectionNote> : null}
      {hero ? <HeroLook ids={ids} files={files} label={label} onUseOwn={() => setPickerOpen(true)} /> : null}
      {sameFile && template && asset?.info ? <SectionNote>{part && samePart ? `One part of this model: ${partLabel(part.replace(/\/$/, ''))}` : gltfSummary(asset.info)}</SectionNote> : null}
      {sameFile && whole && part && samePart && !template ? <SectionNote tone="warning">The model no longer has the part “{partLabel(part.replace(/\/$/, ''))}”. Choose the model again to show all of it.</SectionNote> : null}
      {ids.length === 1 && template ? <SplitField id={ids[0]!} version={version} /> : null}
      {sameFile && state === 'error' && asset?.error ? <SectionNote tone="warning">{asset.error}</SectionNote> : null}
      {sameFile && template && asset?.info?.notes.length ? <SectionNote>Note: {asset.info.notes.join('; ')}.</SectionNote> : null}

      {sameFile && template && (clips.length > 0 || animation) ? (
        <Field label="Animation" hint="Which animation of the model plays. The editor shows its first frame.">
          <AnimationPicker
            template={template}
            value={sameAnimation ? animation : undefined}
            missing={!!missing}
            onPick={(next) => animationGesture.commit(next)}
            onBrowse={template.skinned ? browse : undefined}
          />
        </Field>
      ) : null}
      {missing ? <SectionNote tone="warning">The model has no animation called “{animation}”, so it shows its rest pose. It has: {describeClips(clips.slice(0, 12))}{clips.length > 12 ? `, and ${clips.length - 12} more` : ''}.</SectionNote> : null}
      <Field label="Height" hint="Scale the model so it is this many meters tall. 0 keeps the size it has in the file.">
        <BoundNumber ids={ids} values={heights} label={label} apply={setField('model', 'height')} {...R.height} step={0.1} scrubStep={0.01} precision={2} unit=" m" aria-label="Model height" />
      </Field>
      {sameFile && template?.skinned ? <AnimatorArea ids={ids} model={file} template={template} version={version} /> : null}
      <More id="inspector.model" changed={changed('model', comps, ['anchor', 'color', 'speed', 'loop', 'autoplay', 'inPlace'])}>
      {hero ? <HeroMore ids={ids} files={files} label={label} /> : null}
      {/* Materials by part and sitting in the ground (surfaces/SurfaceFields). */}
      {ids.length === 1 ? <ModelMaterials id={ids[0]!} /> : null}
      <GroundFields ids={ids} />
      {animation && sameAnimation && !missing ? (
        <>
          <Field label="Autoplay" hint="Start this animation as soon as the game starts">
            <BoundCheckbox ids={ids} values={pick('autoplay')} label={label} apply={setField('model', 'autoplay')} text="Play when the game starts" aria-label="Autoplay" />
          </Field>
          <Field label="Repeat" hint="Play the animation again and again; off plays it once and stops on its last frame">
            <BoundCheckbox ids={ids} values={pick('loop')} label={label} apply={setField('model', 'loop')} text="Loop" aria-label="Loop animation" />
          </Field>
          <Field label="Speed" hint="Playback speed: 1 is as the animation was made, 2 is twice as fast, 0 is stopped">
            <BoundNumber ids={ids} values={pick('speed')} label={label} apply={setField('model', 'speed')} {...R.speed} step={0.1} scrubStep={0.01} precision={2} unit="×" aria-label="Animation speed" />
          </Field>
        </>
      ) : null}

      <Field label="Origin" hint="Which point of the model sits at the object’s position">
        <BoundSelect ids={ids} values={anchors} label={label} apply={setField('model', 'anchor')} options={ANCHOR_OPTIONS} aria-label="Model origin" />
      </Field>
      {anchor && anchors.every((a) => a === anchor) ? <SectionNote>{ANCHOR_HELP[anchor]}</SectionNote> : null}
      <Field label="Tint" hint="Color multiplied with the model’s colors. White shows it unchanged.">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('model', 'color')} aria-label="Tint" />
      </Field>
      <Field label="Shadows">
        <div className="flex flex-1 items-center gap-4">
          <BoundCheckbox ids={ids} values={pick('castShadow')} label={label} apply={setField('model', 'castShadow')} text="Cast" aria-label="Cast shadows" />
          <BoundCheckbox ids={ids} values={pick('receiveShadow')} label={label} apply={setField('model', 'receiveShadow')} text="Receive" aria-label="Receive shadows" />
        </div>
      </Field>
      {template && !template.skinned ? (
        <Field label="Detail" hint="Heavy models draw simpler versions far away, where the difference is under a pixel. Turn off to always draw every triangle.">
          <BoundCheckbox ids={ids} values={pick('lod').map((v) => v !== false)} label={label} apply={setField('model', 'lod')} text="Simpler when far away" aria-label="Simpler when far away" />
        </Field>
      ) : null}
      {sameFile && template?.skinned ? <MotionField model={file} template={template} onBrowse={browse} /> : null}
      {template?.skinned && clips.length ? (
        <>
          <Field label="In place" hint="Walk and run animations often move the character forward. In place keeps it over the object, which your game moves.">
            <BoundCheckbox ids={ids} values={pick('inPlace')} label={label} apply={setField('model', 'inPlace')} text="Keep animations in place" aria-label="Keep animations in place" />
          </Field>
          {pick('inPlace').every((v) => !v) ? <SectionNote>The model walks away from the object as animated; the object itself does not move.</SectionNote> : null}
        </>
      ) : null}
      </More>
    </ComponentSectionShell>
  )
})
