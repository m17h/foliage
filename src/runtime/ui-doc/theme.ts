/**
 * The look a UI document draws in: the kit's theme for its look (pixel,
 * clean, storybook) with the project's ScreenStyle over it, then the
 * document's own style, then each node's (field by field: a node that only
 * sets its text color keeps everything else as the look has it).
 */
import { fadeColor, fontFamilyOf, RADII, rgba, styledTheme, THEMES, UI_FONT_FAMILIES, type Theme, type UiStyle as ScreenStyle } from '../gameplay/ui-style'
import type { HudLook } from '../gameplay/ui'
import type { UiStyle } from '@shared/ui-doc/format'

/** The family name a document's font file is loaded under. */
export function docFontFace(file: string): string {
  return `Foliage UI ${file.replace(/[^A-Za-z0-9]+/g, ' ').trim()}`
}

/** `t` with a style over it (field by field). */
export function overlayTheme(t: Theme, look: HudLook, s: UiStyle | undefined): Theme {
  if (!s) return t
  const keys = Object.keys(s).filter((k) => (s as Record<string, unknown>)[k] !== undefined && k !== 'align' && k !== 'background' && k !== 'textSize' && k !== 'css')
  if (!keys.length) return t
  const out: Theme = { ...t, set: { ...t.set } }
  if (s.font || s.fontFile) {
    const base = THEMES[look].font
    const family = !s.font || s.font === 'look' ? fontFamilyOf(t.font) : UI_FONT_FAMILIES[s.font]
    const head = base.slice(0, base.length - fontFamilyOf(base).length)
    out.font = `${head}${s.fontFile ? `"${docFontFace(s.fontFile)}", ` : ''}${family}`
  }
  if (s.textColor) {
    out.text = s.textColor
    out.sub = rgba(s.textColor, 0.72)
    out.border = t.pixel ? s.textColor : rgba(s.textColor, 0.3)
    out.barBorder = t.pixel ? s.textColor : rgba(s.textColor, 0.35)
    out.set.colors = true
  }
  if (s.panelColor) {
    out.panel = s.panelColor
    out.ink = s.panelColor
    out.set.colors = true
  }
  if (s.accentColor) out.accent = s.accentColor
  if (s.panelOpacity !== undefined && s.panelOpacity !== 1) {
    out.panel = fadeColor(out.panel, s.panelOpacity)
    out.set.opacity = s.panelOpacity
  }
  if (s.rounding && s.rounding !== 'look') {
    out.radius = RADII[s.rounding]
    out.set.radius = true
  }
  if (s.border && s.border !== 'look') {
    out.ring = s.border === 'none' ? 0 : s.border === 'thick' ? 2 : 1
    out.line = s.border === 'none' ? '0' : s.border === 'thick' ? '0.18em' : '0.08em'
    out.set.border = true
  }
  if (s.shadow && s.shadow !== 'look') {
    out.shadow = s.shadow === 'none' ? 'none' : s.shadow === 'soft' ? '0 0.4em 1.6em rgba(0, 0, 0, 0.35)' : '0 0.25em 0 rgba(0, 0, 0, 0.5)'
    out.set.shadow = true
  }
  return out
}

/** A document's theme: its look, the project's ScreenStyle, then the document's style. */
export function docTheme(look: HudLook, project: ScreenStyle, own: UiStyle | undefined): Theme {
  return overlayTheme(styledTheme(look, project), look, own)
}
