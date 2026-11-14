/**
 * A contact sheet of a character going through its situations, made off
 * screen with the character animator and the shared model renderer: stand,
 * walk, run, sprint, jump, fall, land, an attack while running, a hit while
 * running, stop. Each frame shows the blended pose the game would show (in
 * place: the character does not travel), with what the animator was doing.
 * Used by the agent (`set_up_character` with preview) to check its work.
 */
import { ModelComponentSchema } from '@shared/scene'
import { CharacterAnimator, fitCanvas, ModelBaker, ModelView, resolveModelBuffers } from '@runtime/render/models'
import { editorModelAssets } from '@/lib/model-assets'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export interface SheetStep {
  label: string
  /** Seconds. */
  duration: number
  /** Ground speed as a share of run speed (1 run, ~1.6 sprint). */
  speed?: number
  sprint?: boolean
  jump?: boolean
  action?: string
  hit?: boolean
  /** Frames to show from this step. */
  frames?: number
}

export const DEFAULT_SCRIPT: SheetStep[] = [
  { label: 'stand', duration: 0.6, frames: 1 },
  { label: 'walk', duration: 1, speed: 0.25, frames: 2 },
  { label: 'run', duration: 1, speed: 1, frames: 2 },
  { label: 'sprint', duration: 0.8, speed: 1, sprint: true, frames: 2 },
  { label: 'jump', duration: 1, speed: 1, jump: true, frames: 3 },
  { label: 'attack', duration: 0.6, speed: 1, action: 'attack', frames: 3 },
  { label: 'hit', duration: 0.3, speed: 1, hit: true, frames: 2 },
  { label: 'stop', duration: 0.8, speed: 0, frames: 2 },
]

const FACING = 60
const PITCH = 10
const TILE = 160

export interface SheetFrame {
  label: string
  t: number
  state: string
  action: string
  clips: string
}

/** Renders the sheet; resolves a PNG data URL and what each frame shows. */
export async function characterSheet(model: string, script: readonly SheetStep[] = DEFAULT_SCRIPT, columns = 5, options: { facing?: number } = {}): Promise<{ png: string; frames: SheetFrame[] }> {
  const facing = options.facing ?? FACING
  const assets = editorModelAssets()
  await assets.whenSettled([model])
  const template = assets.get(model).data
  if (!template) throw new Error(assets.get(model).error ?? `"${model}" did not load.`)
  const view = new ModelView(assets)
  view.apply(ModelComponentSchema.parse({ file: model }))
  const anim = new CharacterAnimator(view)
  const baker = new ModelBaker()
  try {
    const run = anim.speedOf('run') || anim.speedOf('walk') || 1
    const sprint = anim.speedOf('sprint') || run * 1.5
    // Framing: the character's rest bounds with room for arms and jumps.
    const box = template.bounds.clone().expandByScalar(Math.max(0.15, (template.bounds.max.y - template.bounds.min.y) * 0.15))
    const center: [number, number, number] = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2]
    const local = { min: [box.min.x - center[0], box.min.y - center[1], box.min.z - center[2]] as [number, number, number], max: [box.max.x - center[0], box.max.y - center[1], box.max.z - center[2]] as [number, number, number] }
    const unit = fitCanvas(local, [facing], PITCH, 100, 0)
    const ppu = (TILE * 0.92 * 100) / Math.max(unit.width, unit.height, 1)
    const frames: { image: ImageData; info: SheetFrame }[] = []
    const dt = 1 / 60
    let t = 0
    let vy = 0
    let y = 0
    for (const step of script) {
      const n = Math.max(1, Math.round(step.duration / dt))
      const shots = new Set<number>()
      const count = step.frames ?? 1
      for (let k = 0; k < count; k++) shots.add(Math.min(n - 1, Math.round(((k + 1) / count) * n) - 1))
      if (step.jump) {
        anim.jump()
        vy = 5
      }
      if (step.action) anim.do(step.action)
      if (step.hit) anim.hit()
      for (let i = 0; i < n; i++) {
        const speed = step.sprint ? sprint : (step.speed ?? 0) * run
        anim.move(speed, 0)
        // A simple jump arc for the animator to see.
        if (vy !== 0 || y > 0) {
          vy -= 15 * dt
          y = Math.max(0, y + vy * dt)
          if (y === 0) vy = 0
        }
        anim.grounded = y <= 0
        anim.verticalSpeed = vy
        view.update(dt)
        t += dt
        if (!shots.has(i)) continue
        const buffers = baker.render(template, {
          pose: (instance) => copyPose(view, instance),
          width: TILE,
          height: TILE,
          samples: 1,
          passes: ['lit'],
          placement: { anchor: 'file' },
          view: { facing, pitch: PITCH, pixelsPerUnit: ppu, pivot: [TILE / 2, TILE / 2 + y * ppu * 0.5], target: center },
        })
        const lit = resolveModelBuffers(buffers, { mode: 'average' }).lit!
        frames.push({
          image: new ImageData(new Uint8ClampedArray(lit.buffer as ArrayBuffer), TILE, TILE),
          info: { label: step.label, t: Math.round(t * 100) / 100, state: anim.state, action: anim.currentAction, clips: anim.weights(3).map((w) => `${w.clip} ${w.weight}`).join(', ') },
        })
      }
    }
    return { png: compose(frames, columns), frames: frames.map((f) => f.info) }
  } finally {
    anim.dispose()
    view.dispose()
    baker.dispose()
  }
}

/** Copies the bone transforms of the view's copy onto the baker's copy (same hierarchy, same names). */
function copyPose(view: ModelView, target: import('three').Object3D): void {
  const source = view.instance
  if (!source) return
  const byName = new Map<string, import('three').Object3D>()
  source.traverse((o) => o.name && byName.set(o.name, o))
  target.traverse((o) => {
    const s = o.name ? byName.get(o.name) : undefined
    if (!s || s === source) return
    o.position.copy(s.position)
    o.quaternion.copy(s.quaternion)
    o.scale.copy(s.scale)
  })
}

function compose(frames: { image: ImageData; info: SheetFrame }[], columns: number): string {
  const cols = Math.min(columns, frames.length)
  const rows = Math.ceil(frames.length / cols)
  const label = 18
  const canvas = document.createElement('canvas')
  canvas.width = cols * TILE
  canvas.height = rows * (TILE + label)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#1b1d22'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const tile = document.createElement('canvas')
  tile.width = TILE
  tile.height = TILE
  const tctx = tile.getContext('2d')!
  frames.forEach((f, i) => {
    const x = (i % cols) * TILE
    const y = Math.floor(i / cols) * (TILE + label)
    tctx.putImageData(f.image, 0, 0)
    ctx.drawImage(tile, x, y)
    ctx.fillStyle = '#c9ccd3'
    ctx.font = '11px sans-serif'
    ctx.fillText(`${i + 1} ${f.info.label}${f.info.state !== f.info.label ? ` · ${f.info.state}` : ''}${f.info.action && f.info.action !== f.info.label ? ` + ${f.info.action}` : ''}`, x + 4, y + TILE + 13)
  })
  return canvas.toDataURL('image/png')
}


// Scripted checks (scripts/shot.mjs): sequences of a character at any facing.
if (DEV_HOOKS) (window as unknown as { __foliageCharacterSheet?: typeof characterSheet }).__foliageCharacterSheet = characterSheet
