/**
 * Sections for the built-in components (mesh, model, sprite, light, camera, physics
 * body, collider). Fields mirror the zod schemas in `@shared/scene`: ranges
 * come from the schemas, every edit is clamped and re-validated before it is
 * written. Physics wording is for people who have never used an engine:
 * "Moves with physics" rather than "dynamic".
 */
import { memo } from 'react'
import { Plus } from 'lucide-react'
import { CAMERA_PROJECTIONS, COLLIDER_SHAPES, LIGHT_KINDS, MESH_SHAPES } from '@shared/scene'
import type {
  BodyComponent,
  BuiltinComponentKey,
  CameraComponent,
  ColliderComponent,
  Entity,
  LightComponent,
  MeshComponent,
  Vec3,
} from '@shared/scene'
import { Button, Field, FieldRow, More } from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { LIGHT_ICONS, MESH_ICONS } from '../hierarchy/entity-kind'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSelect, BoundSlider, BoundVector } from './bound-fields'
import type { Apply } from './bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from './edit'
import { MaterialField } from './MaterialField'
import { LayersList } from '@/surfaces/LayersList'
import { GroundFields } from '@/surfaces/SurfaceFields'
import { findSunEntity } from '@shared/look/moods'
import { useSceneStore } from '@/store/scene'
import { ComponentSectionShell, RANGE, SectionNote, addComponent, changed, labelFor, resetComponent, setField } from './section-kit'
import { SpriteSection } from './SpriteSection'
import { Light2DFields } from '@/layers2d/inspector'
import { LightShadowsField } from '@/layers2d/ShadowFields'
import { ModelSection } from './ModelSection'

export { BUILTIN_META, builtinDefaults } from './section-kit'

/** Collider sizes have no schema bound, but a zero or negative size is never what anyone means. */
const MIN_COLLIDER_SIZE = 0.001

// --- options -------------------------------------------------------------------

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)


const SHAPE_OPTIONS: SelectOptionEntry<MeshComponent['shape']>[] = MESH_SHAPES.map((shape) => ({
  value: shape,
  label: shape === 'box' ? 'Cube' : cap(shape),
  icon: MESH_ICONS[shape],
}))

const LIGHT_OPTIONS: SelectOptionEntry<LightComponent['kind']>[] = LIGHT_KINDS.map((kind) => ({
  value: kind,
  label: cap(kind),
  icon: LIGHT_ICONS[kind],
}))

const PROJECTION_OPTIONS: SelectOptionEntry<CameraComponent['projection']>[] = CAMERA_PROJECTIONS.map((p) => ({
  value: p,
  label: cap(p),
}))

// --- mesh ----------------------------------------------------------------------------

const MeshSection = memo(function MeshSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.mesh).filter((c): c is MeshComponent => !!c)
  const label = labelFor(ids, 'mesh')
  const pick = <F extends keyof MeshComponent>(f: F) => comps.map((c) => c[f])
  return (
    <ComponentSectionShell componentKey="mesh" ids={ids} onReset={() => resetComponent('mesh', ids, 'shape')}>
      <Field label="Shape">
        <BoundSelect ids={ids} values={pick('shape')} label={label} apply={setField('mesh', 'shape')} options={SHAPE_OPTIONS} aria-label="Shape" />
      </Field>
      <Field label="Material" hint="What the surface is made of: a built-in material, a material file or an image">
        <MaterialField
          value={comps[comps.length - 1]?.material}
          mixed={new Set(comps.map((c) => c.material ?? '')).size > 1}
          color={comps[comps.length - 1]?.color ?? '#b9bec9'}
          plain={comps[comps.length - 1]}
          onChange={(ref) => commitEntities(() => `${ref ? 'Use' : 'Remove'} material on ${describeEntities(ids)}`, ids, (entity) => {
            const mesh = entity.components.mesh
            if (!mesh || mesh.material === ref) return null
            const { material: _material, ...rest } = mesh
            return { components: { mesh: ref ? { ...rest, material: ref } : rest } }
          })}
        />
      </Field>
      {/* Layers of the material, and its own settings under the base (surfaces/LayersList). */}
      {ids.length === 1 && comps[0]?.material ? (
        <LayersList
          material={comps[0].material}
          entityId={ids[0]!}
          retarget={(path) => commitEntities(() => `Use ${path.slice(path.lastIndexOf('/') + 1)} on ${describeEntities(ids)}`, ids, (entity) => {
            const mesh = entity.components.mesh
            return mesh && mesh.material !== path ? { components: { mesh: { ...mesh, material: path } } } : null
          })}
        />
      ) : null}
      {comps.some((c) => !c.material) ? (
        <>
          <Field label="Color">
            <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('mesh', 'color')} aria-label="Mesh color" />
          </Field>
        </>
      ) : null}
      <More id="inspector.mesh">
        {comps.some((c) => !c.material) ? (
          <>
            <Field label="Metalness" hint="0 looks like plastic or stone, 1 like bare metal">
              <BoundSlider ids={ids} values={pick('metalness')} label={label} apply={setField('mesh', 'metalness')} {...RANGE.metalness} aria-label="Metalness" />
            </Field>
            <Field label="Roughness" hint="0 is glossy and mirror-like, 1 is matte">
              <BoundSlider ids={ids} values={pick('roughness')} label={label} apply={setField('mesh', 'roughness')} {...RANGE.roughness} aria-label="Roughness" />
            </Field>
          </>
        ) : null}
        <Field label="Shadows">
          <div className="flex flex-1 items-center gap-4">
            <BoundCheckbox ids={ids} values={pick('castShadow')} label={label} apply={setField('mesh', 'castShadow')} text="Cast" aria-label="Cast shadows" />
            <BoundCheckbox ids={ids} values={pick('receiveShadow')} label={label} apply={setField('mesh', 'receiveShadow')} text="Receive" aria-label="Receive shadows" />
          </div>
        </Field>
        <GroundFields ids={ids} />
      </More>
    </ComponentSectionShell>
  )
})

// --- light ---------------------------------------------------------------------------

const LightSection = memo(function LightSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.light).filter((c): c is LightComponent => !!c)
  const label = labelFor(ids, 'light')
  const pick = <F extends keyof LightComponent>(f: F) => comps.map((c) => c[f])
  const has = (...kinds: LightComponent['kind'][]) => comps.some((c) => kinds.includes(c.kind))
  const sunId = useSceneStore((s) => (s.doc && s.doc.mode === '3d' && s.doc.environment.sky?.kind === 'procedural' ? findSunEntity(s.doc)?.id : undefined))
  const litBySky = ids.length === 1 && ids[0] === sunId
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  return (
    <ComponentSectionShell componentKey="light" ids={ids} onReset={() => resetComponent('light', ids, 'kind')}>
      <Field label="Type">
        <BoundSelect ids={ids} values={pick('kind')} label={label} apply={setField('light', 'kind')} options={LIGHT_OPTIONS} aria-label="Light type" />
      </Field>
      <Field label="Color">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('light', 'color')} aria-label="Light color" />
      </Field>
      <Field label="Intensity">
        <BoundNumber ids={ids} values={pick('intensity')} label={label} apply={setField('light', 'intensity')} {...RANGE.intensity} step={0.1} scrubStep={0.02} aria-label="Intensity" />
      </Field>
      {has('point', 'spot') ? (
        <Field label="Range" hint="Distance at which the light fades out">
          <BoundNumber ids={ids} values={pick('range')} label={label} apply={setField('light', 'range')} {...RANGE.range} step={0.5} scrubStep={0.05} unit=" m" aria-label="Range" />
        </Field>
      ) : null}
      {has('spot') ? (
        <Field label="Angle" hint="Cone angle">
          <BoundNumber ids={ids} values={pick('angle')} label={label} apply={setField('light', 'angle')} {...RANGE.angle} step={1} scrubStep={0.5} precision={1} unit="°" aria-label="Cone angle" />
        </Field>
      ) : null}
      {litBySky ? <SectionNote>This is the sun: the sky warms and dims it near the horizon, and the moon shines instead at night. Set the time of day in the scene’s Look.</SectionNote> : null}
      {has('directional', 'point', 'spot') ? (
        <More id="inspector.light">
          {/* 2D scenes: shadows from things that block 2D light (layers2d/ShadowFields); 3D: shadow maps. */}
          {flat ? (
            <LightShadowsField ids={ids} />
          ) : (
            <Field label="Shadows">
              <BoundCheckbox ids={ids} values={pick('castShadow')} label={label} apply={setField('light', 'castShadow')} text="Cast" aria-label="Cast shadows" />
            </Field>
          )}
          {/* 2D scenes: softness and flicker (layers2d). */}
          <Light2DFields ids={ids} />
        </More>
      ) : null}
    </ComponentSectionShell>
  )
})

// --- camera --------------------------------------------------------------------------

const CameraSection = memo(function CameraSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.camera).filter((c): c is CameraComponent => !!c)
  const label = labelFor(ids, 'camera')
  const pick = <F extends keyof CameraComponent>(f: F) => comps.map((c) => c[f])
  const has = (p: CameraComponent['projection']) => comps.some((c) => c.projection === p)
  const minFar = Math.max(...comps.map((c) => c.near))
  const maxNear = Math.min(...comps.map((c) => c.far))
  const orthoOnly = comps.length > 0 && comps.every((c) => c.projection === 'orthographic')
  const pixelPerfect = orthoOnly && comps.every((c) => c.pixelPerfect)
  return (
    <ComponentSectionShell componentKey="camera" ids={ids} onReset={() => resetComponent('camera', ids, 'projection')}>
      <Field label="Projection">
        <BoundSelect ids={ids} values={pick('projection')} label={label} apply={setField('camera', 'projection')} options={PROJECTION_OPTIONS} aria-label="Projection" />
      </Field>
      {has('perspective') ? (
        <Field label="FOV" hint="Vertical field of view">
          <BoundNumber ids={ids} values={pick('fov')} label={label} apply={setField('camera', 'fov')} {...RANGE.fov} step={1} scrubStep={0.25} precision={1} unit="°" aria-label="Field of view" />
        </Field>
      ) : null}
      {has('orthographic') ? (
        <Field label="Size" hint="Half of the vertical view height in world units">
          <BoundNumber ids={ids} values={pick('orthoSize')} label={label} apply={setField('camera', 'orthoSize')} {...RANGE.orthoSize} step={0.5} scrubStep={0.02} unit=" m" aria-label="Orthographic size" />
        </Field>
      ) : null}
      {orthoOnly ? (
        <>
          <Field label="Pixel art" hint="Pixel-perfect: scales the view by whole screen pixels per art pixel and snaps it to the pixel grid">
            <BoundCheckbox ids={ids} values={pick('pixelPerfect')} label={label} apply={setField('camera', 'pixelPerfect')} text="Pixel-perfect" aria-label="Pixel-perfect" />
          </Field>
          <SectionNote>For pixel art: keeps every pixel sharp and steady while the camera moves.</SectionNote>
          {pixelPerfect ? (
            <Field label="Pixels / unit" hint="Art pixels per meter. Use the same number as your sprite sheets.">
              <BoundNumber ids={ids} values={pick('pixelsPerUnit')} label={label} apply={setField('camera', 'pixelsPerUnit')} {...RANGE.pixelsPerUnit} step={1} scrubStep={0.25} precision={2} aria-label="Pixels per unit" />
            </Field>
          ) : null}
          {pixelPerfect ? <SectionNote>Use the same number as your sprite sheets.</SectionNote> : null}
        </>
      ) : null}
      <More id="inspector.camera" changed={changed('camera', comps, ['near', 'far']) || comps.some((c) => c.pixelArtMotion === true)}>
      {pixelPerfect ? (
        <>
          <Field label="Motion" hint="Pixel-art motion: sprites move in whole art pixels, never between the pixels of the world behind them (a retro style). Off: they move in screen pixels, smoother.">
            <BoundCheckbox
              ids={ids}
              values={comps.map((c) => c.pixelArtMotion === true)}
              label={label}
              apply={setField('camera', 'pixelArtMotion')}
              text="Pixel-art motion"
              aria-label="Pixel-art motion"
            />
          </Field>
          <SectionNote>Sprites step one art pixel at a time, like old consoles.</SectionNote>
        </>
      ) : null}
      <Field label="Clip planes" hint="The camera sees nothing nearer than N or farther than F (near and far clipping)">
        <FieldRow>
          <BoundNumber
            ids={ids}
            values={pick('near')}
            label={label}
            apply={setField('camera', 'near')}
            min={RANGE.near.min}
            max={Number.isFinite(maxNear) ? maxNear * 0.999 : undefined}
            step={0.01}
            scrubStep={0.005}
            prefix="N"
            aria-label="Near clip plane"
          />
          <BoundNumber
            ids={ids}
            values={pick('far')}
            label={label}
            apply={setField('camera', 'far')}
            min={Number.isFinite(minFar) ? minFar * 1.001 : RANGE.far.min}
            step={10}
            scrubStep={1}
            prefix="F"
            aria-label="Far clip plane"
          />
        </FieldRow>
      </Field>
      </More>
    </ComponentSectionShell>
  )
})

// --- physics body --------------------------------------------------------------------

const BODY_KIND_OPTIONS: SelectOptionEntry<BodyComponent['kind']>[] = [
  { value: 'dynamic', label: 'Moves with physics' },
  { value: 'static', label: 'Never moves' },
  { value: 'kinematic', label: 'Moved by behaviors' },
]

const BODY_KIND_HELP: Record<BodyComponent['kind'], string> = {
  dynamic: 'Falls, bounces and gets pushed around by other things.',
  static: 'Stays where it is. Other things bump into it, like floors and walls.',
  kinematic: 'Your behaviors move it. It pushes physics objects aside but is never pushed back.',
}

const BodySection = memo(function BodySection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.body).filter((c): c is BodyComponent => !!c)
  const colliders = useEntitySlice(ids, (e) => e.components.collider !== undefined)
  const label = labelFor(ids, 'physics body')
  const pick = <F extends keyof BodyComponent>(f: F) => comps.map((c) => c[f])
  const kinds = pick('kind')
  const kind = kinds[kinds.length - 1]
  const mixedKind = kinds.some((k) => k !== kind)
  const moves = comps.some((c) => c.kind === 'dynamic')
  const missingCollider = colliders.some((has) => !has)
  return (
    <ComponentSectionShell componentKey="body" ids={ids} onReset={() => resetComponent('body', ids, 'kind')}>
      <Field label="Motion" hint="How this object moves while the game plays">
        <BoundSelect ids={ids} values={kinds} label={label} apply={setField('body', 'kind')} options={BODY_KIND_OPTIONS} aria-label="Motion" />
      </Field>
      {kind && !mixedKind ? <SectionNote>{BODY_KIND_HELP[kind]}</SectionNote> : null}
      {moves ? (
        <>
          <Field label="Upright" hint="Physics never rotates it, so it can't tip over (useful for characters)">
            <BoundCheckbox ids={ids} values={pick('lockRotation')} label={label} apply={setField('body', 'lockRotation')} text="Never tip over" aria-label="Keep upright" />
          </Field>
          <More id="inspector.body" changed={changed('body', comps, ['mass', 'gravityScale', 'linearDamping', 'angularDamping'])}>
          <Field label="Mass" hint="How heavy it is. Heavier things push lighter things around.">
            <BoundNumber ids={ids} values={pick('mass')} label={label} apply={setField('body', 'mass')} {...RANGE.mass} step={0.1} scrubStep={0.02} unit=" kg" aria-label="Mass" />
          </Field>
          <Field label="Gravity" hint="How strongly gravity pulls it: 1 is normal, 0 floats, below 0 rises">
            <BoundNumber ids={ids} values={pick('gravityScale')} label={label} apply={setField('body', 'gravityScale')} {...RANGE.gravityScale} step={0.1} scrubStep={0.01} unit="×" aria-label="Gravity strength" />
          </Field>
          <Field label="Air drag" hint="Slows it down over time, like air resistance. 0 never slows down.">
            <BoundNumber ids={ids} values={pick('linearDamping')} label={label} apply={setField('body', 'linearDamping')} {...RANGE.linearDamping} step={0.05} scrubStep={0.005} aria-label="Air drag" />
          </Field>
          <Field label="Spin drag" hint="Slows down spinning over time">
            <BoundNumber ids={ids} values={pick('angularDamping')} label={label} apply={setField('body', 'angularDamping')} {...RANGE.angularDamping} step={0.05} scrubStep={0.005} aria-label="Spin drag" />
          </Field>
          </More>
        </>
      ) : null}
      {missingCollider ? (
        <div className="flex gap-2 pt-1">
          <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <p className="text-xs text-fg-subtle">
              {ids.length > 1 ? 'Some of these have no collision shape, so they' : 'It has no collision shape, so it'} can’t touch anything yet.
            </p>
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => addComponent('collider', ids)}>
              Add collision
            </Button>
          </div>
        </div>
      ) : null}
    </ComponentSectionShell>
  )
})

// --- collider ---------------------------------------------------------------------------

const COLLIDER_SHAPE_LABELS: Record<ColliderComponent['shape'], string> = {
  auto: 'Match the shape',
  box: 'Box',
  sphere: 'Sphere',
  capsule: 'Capsule',
  cylinder: 'Cylinder',
  mesh: 'Exact visible shape',
}

/** What the `auto` shape fits: the mesh, or the sprite's frame for flat images without a mesh. */
type AutoFit = 'mesh' | 'image' | 'either'

const AUTO_LABELS: Record<AutoFit, string> = { mesh: 'Match the shape', image: 'Match the image', either: 'Match the shape or image' }

const AUTO_NOTES: Record<AutoFit, string> = {
  mesh: 'Follows the object’s visible shape (a box when it has none).',
  image: 'Uses the size of this object’s image (its current frame).',
  either: 'Follows each object’s visible shape, or its image when it has none (a box when it has neither).',
}

const colliderShapeOptions = (fit: AutoFit): SelectOptionEntry<ColliderComponent['shape']>[] => [
  { value: 'auto', label: AUTO_LABELS[fit] },
  'separator',
  ...COLLIDER_SHAPES.filter((s) => s !== 'auto' && s !== 'mesh').map((shape) => ({
    value: shape,
    label: COLLIDER_SHAPE_LABELS[shape],
    icon: MESH_ICONS[shape as keyof typeof MESH_ICONS],
  })),
  'separator',
  { value: 'mesh', label: COLLIDER_SHAPE_LABELS.mesh },
]

const readSize = (e: Entity) => e.components.collider?.size
const readOffset = (e: Entity) => e.components.collider?.offset

function writeColliderVector(field: 'size' | 'offset') {
  return (entity: Entity, value: Vec3) => {
    const current = entity.components.collider
    if (!current) return null
    const next: Vec3 = field === 'size' ? [Math.max(MIN_COLLIDER_SIZE, value[0]), Math.max(MIN_COLLIDER_SIZE, value[1]), Math.max(MIN_COLLIDER_SIZE, value[2])] : value
    if (next.every((v, i) => v === current[field][i])) return null
    return { components: { collider: { ...current, [field]: next } } }
  }
}

/** Sets the collider's diameter (X and Z) or height (Y) for round shapes. */
function setSizeAxis(axis: 'diameter' | 'height'): Apply<number> {
  return (entity, value) => {
    const current = entity.components.collider
    if (!current || !Number.isFinite(value)) return null
    const v = Math.max(MIN_COLLIDER_SIZE, value)
    const [x, y, z] = current.size
    const size: Vec3 = axis === 'diameter' ? [v, y, v] : [x, v, z]
    if (size.every((n, i) => n === current.size[i])) return null
    return { components: { collider: { ...current, size } } }
  }
}

const ColliderSection = memo(function ColliderSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.collider).filter((c): c is ColliderComponent => !!c)
  const bodyKinds = useEntitySlice(ids, (e) => e.components.body?.kind ?? null)
  const fits = useEntitySlice(ids, (e) => (e.components.sprite && !e.components.mesh ? 'image' : 'mesh'))
  const fit: AutoFit = fits.every((f) => f === 'image') ? 'image' : fits.some((f) => f === 'image') ? 'either' : 'mesh'
  const label = labelFor(ids, 'collider')
  const pick = <F extends keyof ColliderComponent>(f: F) => comps.map((c) => c[f])
  const shapes = pick('shape')
  const shape = shapes[shapes.length - 1]
  const sameShape = shapes.every((s) => s === shape)
  const sizes = pick('size')
  const exactOnMoving = comps.some((c, i) => c.shape === 'mesh' && (bodyKinds[i] === 'dynamic' || bodyKinds[i] === 'kinematic'))
  return (
    <ComponentSectionShell componentKey="collider" ids={ids} onReset={() => resetComponent('collider', ids, 'shape')}>
      <Field label="Shape" hint="The shape other things bump into. It doesn't have to match what you see.">
        <BoundSelect ids={ids} values={shapes} label={label} apply={setField('collider', 'shape')} options={colliderShapeOptions(fit)} aria-label="Collision shape" />
      </Field>
      {sameShape && shape === 'auto' ? <SectionNote>{AUTO_NOTES[fit]}</SectionNote> : null}
      {exactOnMoving ? (
        <SectionNote tone="warning">An exact visible shape only works on things that never move. Pick a simpler shape for moving objects.</SectionNote>
      ) : null}
      {sameShape && shape === 'box' ? (
        <Field label="Size" hint="Width, height and depth of the box">
          <BoundVector ids={ids} values={sizes} label={label} read={readSize} write={writeColliderVector('size')} step={0.1} scrubStep={0.01} aria-label="Collision size" />
        </Field>
      ) : null}
      {sameShape && (shape === 'sphere' || shape === 'capsule' || shape === 'cylinder') ? (
        <Field label="Diameter" hint="How wide the shape is">
          <BoundNumber ids={ids} values={sizes.map((v) => v[0])} label={label} apply={setSizeAxis('diameter')} min={MIN_COLLIDER_SIZE} step={0.1} scrubStep={0.01} unit=" m" aria-label="Collision diameter" />
        </Field>
      ) : null}
      {sameShape && (shape === 'capsule' || shape === 'cylinder') ? (
        <Field label="Height" hint="How tall the shape is, end to end">
          <BoundNumber ids={ids} values={sizes.map((v) => v[1])} label={label} apply={setSizeAxis('height')} min={MIN_COLLIDER_SIZE} step={0.1} scrubStep={0.01} unit=" m" aria-label="Collision height" />
        </Field>
      ) : null}
      <Field label="Trigger" hint="Nothing bumps into a trigger; behaviors are told when something enters it (a finish line, a pickup)">
        <BoundCheckbox ids={ids} values={pick('trigger')} label={label} apply={setField('collider', 'trigger')} text="Detect only" aria-label="Trigger zone" />
      </Field>
      <More id="inspector.collider" changed={changed('collider', comps, ['offset', 'friction', 'bounciness'])}>
      <Field label="Offset" hint="Moves the shape away from the object's center">
        <BoundVector ids={ids} values={pick('offset')} label={label} read={readOffset} write={writeColliderVector('offset')} step={0.1} scrubStep={0.01} aria-label="Collision offset" />
      </Field>
      <Field label="Friction" hint="How much it grips surfaces it slides on. 0 is like ice.">
        <BoundNumber ids={ids} values={pick('friction')} label={label} apply={setField('collider', 'friction')} {...RANGE.friction} step={0.05} scrubStep={0.005} aria-label="Friction" />
      </Field>
      <Field label="Bounciness" hint="0 doesn't bounce at all, 1 bounces back with all its speed">
        <BoundSlider ids={ids} values={pick('bounciness')} label={label} apply={setField('collider', 'bounciness')} {...RANGE.bounciness} aria-label="Bounciness" />
      </Field>
      </More>
    </ComponentSectionShell>
  )
})

export function BuiltinSection({ componentKey, ids }: { componentKey: BuiltinComponentKey; ids: readonly string[] }) {
  if (componentKey === 'mesh') return <MeshSection ids={ids} />
  if (componentKey === 'sprite') return <SpriteSection ids={ids} />
  if (componentKey === 'model') return <ModelSection ids={ids} />
  if (componentKey === 'light') return <LightSection ids={ids} />
  if (componentKey === 'body') return <BodySection ids={ids} />
  if (componentKey === 'collider') return <ColliderSection ids={ids} />
  return <CameraSection ids={ids} />
}
