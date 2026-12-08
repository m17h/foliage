/**
 * Tuning controls in plain words for people: what a target drives ("Sun ·
 * light color"), how the value reads ("1.4×", "35°"), and the Tuning panel's
 * open state.
 */
import { create } from 'zustand'
import { parseOn } from '@shared/sliders/address'
import { sliderRange, type Slider, type SliderTarget } from '@shared/sliders/format'
import type { SceneDoc } from '@shared/scene'
import type { TuningView } from '@shared/sliders/views'
import { planSlider, type SliderContext } from '@shared/sliders/apply'
import { COVER_DENSITY_CAP } from '@shared/terrain/density'
import { filterDoc } from '@/filters/store'
import { plainWords } from '@shared/naming'
import { liveNumber } from '@/live-numbers/store'

const WORDS: Record<string, string> = {
  timeOfDay: 'time of day',
  ambientColor: 'ambient light color',
  ambientIntensity: 'ambient light',
  background: 'background color',
  ao: 'contact shadows',
  emissiveIntensity: 'glow strength',
  emissive: 'glow color',
  gravityScale: 'gravity',
  linearDamping: 'air resistance',
  angularDamping: 'spin slowing',
  normalScale: 'bump strength',
  orthoSize: 'zoom',
  fov: 'field of view',
  cloudShade: 'cloud shade',
  cloudSpeed: 'cloud speed',
  look: 'look',
  sky: 'sky',
  fog: 'fog',
  mesh: 'shape',
  body: 'physics',
  collider: 'collision',
}

/** "fog.amount" -> "fog amount", "behaviors.Jumper.height" -> "height". */
export function fieldWords(target: Pick<SliderTarget, 'on' | 'field'>): string {
  const parts = target.field.split('.').filter(Boolean)
  if (target.on.startsWith('code:')) {
    const n = liveNumber(target.on.slice('code:'.length).trim(), target.field)
    return n ? `${n.label.toLowerCase()} (line ${n.line})` : 'a value in the code'
  }
  if (target.on.startsWith('filter:')) {
    const name = parts[0] === 'uniforms' ? parts[1] : parts[0]
    const u = name ? filterDoc(target.on.slice(7).trim())?.uniforms[name] : undefined
    return (u?.label ?? name ?? '').toLowerCase()
  }
  if (parts[0] === 'transform') return [parts[1] === 'scale' && parts.length === 2 ? 'size' : parts[1], parts[2]?.toUpperCase()].filter(Boolean).join(' ')
  const shown = parts[0] === 'behaviors' ? parts.slice(2) : parts[0] === 'scatter' || parts[0] === 'layers' ? [parts[1] ?? '', ...parts.slice(2)] : parts
  return shown
    .map((p) => WORDS[p] ?? p.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())
    .join(' ')
    .replace(/^light (color|intensity|range)$/, 'light $1')
    .trim()
}

/** What a target is on, in words: "Scene look", "Sun", "Objects tagged player", "All lights". */
export function onWords(target: Pick<SliderTarget, 'on'>, doc: SceneDoc | null): string {
  const parsed = parseOn(target.on)
  if (!parsed.ok) return target.on
  const on = parsed.on
  switch (on.type) {
    case 'environment':
      return 'Scene look'
    case 'object':
      return doc?.entities.find((e) => e.id === on.id)?.name ?? on.id
    case 'tag':
      return `Objects tagged ${on.tag}`
    case 'behavior':
      return `Objects with ${on.name}`
    case 'copies':
      return `Every ${objectFileName(on.file)}`
    case 'all':
      return `All ${WORDS[on.component] ?? on.component}${on.component.endsWith('s') ? '' : 's'}`
    case 'terrain':
      return on.path ? `Terrain ${fileName(on.path)}` : 'Terrain'
    case 'material':
      return `Material ${fileName(on.path)}`
    case 'layer':
      return `Layer ${doc?.layers?.find((l) => l.id === on.id)?.name ?? on.id}`
    case 'filter':
      return `Filter ${filterDoc(on.id)?.label ?? on.id}`
    case 'code':
      return `Code ${on.file.split('/').pop() ?? on.file}`
  }
}

/** A reusable object's name from its file: "assets/objects/crate.object.json" -> "Crate". */
export function objectFileName(path: string): string {
  const stem = (path.split('/').pop() ?? path).replace(/\.object\.json$/i, '')
  return plainWords(stem) || stem
}

function fileName(path: string): string {
  const name = path.split('/').pop() ?? path
  return name.replace(/\.(terrain|material)\.json$/i, '')
}

const MAP_WORDS: Record<string, string> = {
  multiply: 'times',
  add: 'plus',
  hue: 'hue',
  hueShift: 'hue turn',
  saturation: 'saturation',
  brightness: 'brightness',
  blend: 'from–to',
  set: '',
}

/** "Sun · light color · hue" */
export function targetWords(target: SliderTarget, doc: SceneDoc | null): string {
  const map = MAP_WORDS[target.map] ?? ''
  return [onWords(target, doc), fieldWords(target), map].filter(Boolean).join(' · ')
}

/** The value as the row shows it. */
export function valueText(slider: Slider): string {
  const v = slider.value
  if (slider.kind === 'button') return ''
  if (slider.kind === 'switch') return v ? 'On' : 'Off'
  if (slider.kind === 'text') return String(v)
  if (slider.kind === 'number' && slider.toggle && !slider.toggle.on) return 'Off'
  if (slider.kind !== 'number' || typeof v !== 'number') return String(v)
  const [min, max] = sliderRange(slider)
  const span = Math.abs(max - min)
  const decimals = slider.step ? Math.min(4, (String(slider.step).split('.')[1] ?? '').length) : span >= 100 ? 0 : span >= 10 ? 1 : 2
  const text = v.toFixed(decimals)
  const unit = slider.unit ?? ''
  if (!unit) return text
  return unit === '°' || unit === '%' || unit === '×' ? `${text}${unit}` : `${text} ${unit}`
}

/** Whether the track paints the colors it moves through (hue sliders, color blends). */
export function trackGradient(slider: Slider): string | null {
  if (slider.kind !== 'number') return null
  const hue = slider.targets.find((t) => t.map === 'hue' || t.map === 'hueShift')
  if (hue) {
    const [min, max] = sliderRange(slider)
    const stops = Array.from({ length: 7 }, (_, i) => {
      const deg = min + ((max - min) * i) / 6
      return `hsl(${hue.map === 'hue' ? deg : deg + 30} 70% 60%)`
    })
    return `linear-gradient(90deg, ${stops.join(', ')})`
  }
  const blend = slider.targets.find((t) => Array.isArray(t.to) && typeof t.to[0] === 'string' && typeof t.to[1] === 'string' && String(t.to[0]).startsWith('#'))
  if (blend && Array.isArray(blend.to)) return `linear-gradient(90deg, ${blend.to[0]}, ${blend.to[1]})`
  return null
}

// --- the panel's open state ----------------------------------------------------------------

const KEY = 'foliage.sliders.panel'

interface PanelState {
  open: boolean
  /** Shown with no sliders (opened from Find or the View menu: the empty panel says how to get one). */
  emptyPinned: boolean
  collapsed: boolean
  setOpen(open: boolean): void
  toggle(): void
  setCollapsed(collapsed: boolean): void
  /** Opens the panel even without sliders. */
  show(): void
  /** Which corner of the world the panel sits in (dragged there; remembered for every project). */
  corner: PanelCorner
  setCorner(corner: PanelCorner): void
  /** The control whose Edit popover is open (kept here so it stays open when its row moves to another group). */
  editing: string | null
  setEditing(id: string | null): void
  /** The corner was dragged there by the user (respected over the game's HUD unless that covers it heavily). */
  cornerChosen: boolean
  /** Which view shows: Game (game-wide controls) or Here (what is selected, this scene). Remembered; never switched by selecting. */
  view: TuningView
  setView(view: TuningView): void
  /** The control whose "Use across the game for…" question is open. */
  widening: string | null
  setWidening(id: string | null): void
  /** A row is being dragged over Game or Here (it moves there when let go). */
  dropTarget: TuningView | null
  setDropTarget(view: TuningView | null): void
}

export type PanelCorner = 'tl' | 'tr' | 'bl' | 'br'
const CORNER_KEY = 'foliage.sliders.corner'
const VIEW_KEY = 'foliage.tuning.view'
const CORNERS: readonly PanelCorner[] = ['tl', 'tr', 'bl', 'br']

export const useSlidersPanel = create<PanelState>((set, get) => ({
  open: (() => {
    try {
      return localStorage.getItem(KEY) !== 'closed'
    } catch {
      return true
    }
  })(),
  emptyPinned: false,
  collapsed: false,
  corner: (() => {
    try {
      const saved = localStorage.getItem(CORNER_KEY) as PanelCorner | null
      return saved && CORNERS.includes(saved) ? saved : 'br'
    } catch {
      return 'br'
    }
  })(),
  cornerChosen: (() => {
    try {
      return CORNERS.includes(localStorage.getItem(CORNER_KEY) as PanelCorner)
    } catch {
      return false
    }
  })(),
  view: (() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'here' ? 'here' : 'game'
    } catch {
      return 'game'
    }
  })(),
  setView(view) {
    set({ view })
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      // Remembering is a nicety.
    }
  },
  widening: null,
  setWidening(widening) {
    set({ widening })
  },
  dropTarget: null,
  setDropTarget(dropTarget) {
    if (get().dropTarget !== dropTarget) set({ dropTarget })
  },
  setCorner(corner) {
    set({ corner, cornerChosen: true })
    try {
      localStorage.setItem(CORNER_KEY, corner)
    } catch {
      // Remembering is a nicety.
    }
  },
  setCollapsed(collapsed) {
    set({ collapsed })
  },
  editing: null,
  setEditing(editing) {
    set({ editing })
  },
  show() {
    set({ emptyPinned: true, collapsed: false })
    get().setOpen(true)
  },
  setOpen(open) {
    set(open ? { open } : { open, emptyPinned: false })
    try {
      localStorage.setItem(KEY, open ? 'open' : 'closed')
    } catch {
      // Remembering is a nicety.
    }
  },
  toggle() {
    get().setOpen(!get().open)
  },
}))

/** Find's "Tuning", the toolbar button, Mod+7 and the View menu: shows the panel (with how to get controls when there are none) or hides it. */
export function toggleSlidersPanel(): void {
  const panel = useSlidersPanel.getState()
  if (panel.open && (panel.emptyPinned || document.querySelector('[data-testid="sliders-panel"]'))) panel.setOpen(false)
  else panel.show()
}

// --- Quality limits --------------------------------------------------------------------------

const QUALITY_WORDS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High' }

/**
 * When a slider drives ground cover density past what the scene's Quality
 * draws (shared/terrain/density.ts), the note saying so: "Grass is drawn at
 * most 2× at Medium quality". Null when nothing is limited.
 */
export function qualityLimitNote(slider: Slider, ctx: SliderContext): string | null {
  const doc = ctx.doc
  if (!doc || slider.kind !== 'number' || typeof slider.value !== 'number') return null
  if (!slider.targets.some((t) => t.on.startsWith('terrain') && t.field.endsWith('.density'))) return null
  const quality = doc.environment.quality ?? 'medium'
  const cap = COVER_DENSITY_CAP[quality]
  const plan = planSlider(slider, slider.value, ctx)
  const limited: string[] = []
  for (const w of plan.writes) {
    if (w.kind !== 'terrain' || w.segs.length !== 3 || w.segs[0] !== 'scatter' || w.segs[2] !== 'density') continue
    const type = ctx.terrain(w.key)?.scatter.find((t) => t.id === w.segs[1])
    if (type?.kind === 'cover' && typeof w.value === 'number' && w.value > cap + 1e-6) limited.push(type.name.toLowerCase())
  }
  if (!limited.length) return null
  return `${[...new Set(limited)].join(' and ')} drawn at most ${cap}× at ${QUALITY_WORDS[quality]} quality`.replace(/^./, (c) => c.toUpperCase())
}
