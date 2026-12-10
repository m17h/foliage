/**
 * Gear on characters: where a slot's item shows on one character. Stored on
 * the character (`gear` in its `.rig.json`), because a helmet sits
 * differently on a knight and on a goblin:
 *
 *   "gear": {
 *     "head": { "on": "head", "hides": ["hair"] },
 *     "hand": { "on": "armFront", "at": [3, 11], "views": { "up": { "behind": true, "of": "torso" } },
 *               "fits": { "weapons/great-axe": { "y": -1, "rot": -10 } } },
 *     "feet": { "on": ["legFront", "legBack"] },
 *     "ring": { "show": false }
 *   }
 *
 * The slot itself is game data (an inventory's slot; its `shows` says whether
 * and roughly where it shows). The item's art is its row's `worn` field (see
 * look.ts). Composing with gear: wear.ts. Design: docs/design/2026-12-10-gear.md.
 *
 * Reading is lenient like the rest of the rig: bad values are dropped with a
 * warning, so a hand or AI edit with a typo still loads.
 */
import { RIG_VIEWS, type RigView, type Vec2 } from '../rig/format'

/** Placement settings a facing can change. */
export interface GearPlace {
  /** Point in the part's picture where the item's pivot goes (default: the part's pivot). */
  at?: Vec2
  /** Turn in degrees, clockwise. */
  rot?: number
  /** Drawn behind instead of in front. */
  behind?: boolean
  /** Part it is drawn in front of or behind (default: the part it rides on). */
  of?: string
  /** false: not drawn in this facing. */
  show?: boolean
}

/** Nudges of one item on one character (what the try-on view writes). */
export interface GearFit {
  x?: number
  y?: number
  rot?: number
  behind?: boolean
  views?: Partial<Record<RigView, { x?: number; y?: number; rot?: number; behind?: boolean }>>
}

/** Where one slot's item shows on this character. */
export interface GearMount extends GearPlace {
  /** Part(s) it rides on: boots on both legs, armor on the body and both arms. */
  on: string[]
  /** Parts hidden while something is worn (hair under a helmet). */
  hides?: string[]
  views?: Partial<Record<RigView, GearPlace>>
  /** Item ("table/id") -> its nudges on this character. */
  fits?: Record<string, GearFit>
}

/** A character's slots: slot id -> where it shows. */
export type RigGear = Record<string, GearMount>

type Warn = (message: string) => void

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const SLOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function vec(v: unknown, where: string, warn: Warn): Vec2 | undefined {
  if (v === undefined) return undefined
  if (Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1])) return [v[0], v[1]]
  warn(`${where}: expected [x, y], got ${JSON.stringify(v)}`)
  return undefined
}

function number(v: unknown, where: string, warn: Warn, limit: number): number | undefined {
  if (v === undefined) return undefined
  if (!finite(v)) {
    warn(`${where}: expected a number, got ${JSON.stringify(v)}`)
    return undefined
  }
  return Math.max(-limit, Math.min(limit, v))
}

function bool(v: unknown, where: string, warn: Warn): boolean | undefined {
  if (v === undefined) return undefined
  if (typeof v === 'boolean') return v
  warn(`${where}: expected true or false, got ${JSON.stringify(v)}`)
  return undefined
}

function names(v: unknown, where: string, warn: Warn): string[] {
  if (v === undefined) return []
  const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : null
  if (!list) {
    warn(`${where}: expected a part name or a list of them`)
    return []
  }
  const out: string[] = []
  for (const n of list) {
    if (typeof n === 'string' && n.trim()) {
      if (!out.includes(n.trim())) out.push(n.trim())
    } else warn(`${where}: ${JSON.stringify(n)} is not a part name`)
  }
  return out
}

function isView(v: string): v is RigView {
  return (RIG_VIEWS as readonly string[]).includes(v)
}

function readPlace(raw: Record<string, unknown>, where: string, warn: Warn): GearPlace {
  const out: GearPlace = {}
  const at = vec(raw.at, `${where}.at`, warn)
  if (at) out.at = at
  const rot = number(raw.rot, `${where}.rot`, warn, 360)
  if (rot !== undefined && rot !== 0) out.rot = rot
  const behind = bool(raw.behind, `${where}.behind`, warn)
  if (behind) out.behind = true
  if (raw.of !== undefined) {
    if (typeof raw.of === 'string' && raw.of.trim()) out.of = raw.of.trim()
    else warn(`${where}.of: expected a part name`)
  }
  const show = bool(raw.show, `${where}.show`, warn)
  if (show === false) out.show = false
  return out
}

function readFit(raw: unknown, where: string, warn: Warn): GearFit | null {
  if (!isObject(raw)) {
    warn(`${where}: expected { "x", "y", "rot", "behind", "views" }`)
    return null
  }
  const nudge = (r: Record<string, unknown>, w: string) => {
    const o: { x?: number; y?: number; rot?: number; behind?: boolean } = {}
    const x = number(r.x, `${w}.x`, warn, 512)
    const y = number(r.y, `${w}.y`, warn, 512)
    const rot = number(r.rot, `${w}.rot`, warn, 360)
    const behind = bool(r.behind, `${w}.behind`, warn)
    if (x) o.x = x
    if (y) o.y = y
    if (rot) o.rot = rot
    if (behind !== undefined) o.behind = behind
    return o
  }
  const fit: GearFit = nudge(raw, where)
  if (isObject(raw.views)) {
    const views: NonNullable<GearFit['views']> = {}
    for (const [view, v] of Object.entries(raw.views)) {
      if (!isView(view)) warn(`${where}.views: "${view}" is not a facing`)
      else if (isObject(v)) {
        const n = nudge(v, `${where}.views.${view}`)
        if (Object.keys(n).length) views[view] = n
      }
    }
    if (Object.keys(views).length) fit.views = views
  }
  return fit
}

/** Reads a character's `gear` (lenient); undefined when there is none. */
export function readGear(raw: unknown, warn: Warn = () => {}): RigGear | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isObject(raw)) {
    warn('gear: expected { "<slot>": { "on": "<part>", ... } }')
    return undefined
  }
  const out: RigGear = {}
  for (const [slot, value] of Object.entries(raw)) {
    const where = `gear.${slot}`
    if (!SLOT_ID.test(slot)) {
      warn(`${where}: "${slot}" is not a slot id (letters, digits, _ and -)`)
      continue
    }
    if (!isObject(value)) {
      warn(`${where}: expected { "on": "<part>", ... }`)
      continue
    }
    const mount: GearMount = { on: names(value.on, `${where}.on`, warn), ...readPlace(value, where, warn) }
    const hides = names(value.hides, `${where}.hides`, warn)
    if (hides.length) mount.hides = hides
    if (isObject(value.views)) {
      const views: NonNullable<GearMount['views']> = {}
      for (const [view, v] of Object.entries(value.views)) {
        if (!isView(view)) warn(`${where}.views: "${view}" is not a facing (use ${RIG_VIEWS.join(', ')})`)
        else if (isObject(v)) {
          const p = readPlace(v, `${where}.views.${view}`, warn)
          if (Object.keys(p).length) views[view] = p
        }
      }
      if (Object.keys(views).length) mount.views = views
    }
    if (isObject(value.fits)) {
      const fits: Record<string, GearFit> = {}
      for (const [item, f] of Object.entries(value.fits)) {
        const fit = readFit(f, `${where}.fits.${item}`, warn)
        if (fit && Object.keys(fit).length) fits[item] = fit
      }
      if (Object.keys(fits).length) mount.fits = fits
    }
    if (!mount.on.length && mount.show !== false) warn(`${where}: "on" names no part, so it does not show`)
    out[slot] = mount
  }
  return Object.keys(out).length ? out : undefined
}

/** The canonical, diff-friendly form of a character's gear (keys in a fixed order, defaults left out). */
export function writeGear(gear: RigGear | undefined): Record<string, unknown> | undefined {
  if (!gear || !Object.keys(gear).length) return undefined
  const place = (p: GearPlace) => ({
    at: p.at,
    rot: p.rot || undefined,
    behind: p.behind || undefined,
    of: p.of,
    show: p.show === false ? false : undefined,
  })
  const out: Record<string, unknown> = {}
  for (const [slot, m] of Object.entries(gear)) {
    out[slot] = {
      on: m.on.length === 1 ? m.on[0] : m.on,
      ...place(m),
      hides: m.hides?.length ? m.hides : undefined,
      views: m.views && Object.keys(m.views).length ? Object.fromEntries(Object.entries(m.views).map(([v, p]) => [v, place(p)])) : undefined,
      fits: m.fits && Object.keys(m.fits).length ? m.fits : undefined,
    }
  }
  return out
}

/** A fit with nothing in it (dropped when written). */
export function emptyFit(fit: GearFit | undefined): boolean {
  if (!fit) return true
  return !fit.x && !fit.y && !fit.rot && fit.behind === undefined && !(fit.views && Object.values(fit.views).some((v) => v && Object.keys(v).length))
}
