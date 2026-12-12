/**
 * The kit's drawing, shared by the built-in HUD and screens (ui.ts) and by UI
 * documents (ui-doc/render.ts): key caps, hearts, a health bar, counter and
 * readout pills, the boss bar, the panels' frames, the title and menu cards'
 * frame, title and buttons. Each returns markup or CSS for a theme (a look
 * with ScreenStyle over it) and the pixel unit `u` of the part it is in, so
 * the same thing looks the same wherever it is drawn.
 *
 * Pure (strings in, strings out): the golden test of the built-in screens
 * (ui-golden.test.ts) keeps what they draw exactly as it was.
 */
import { iconSvg, isBuiltinIcon } from './icons'
import { fadeColor, inkOn, pixelFrame, rgba, type Theme } from './ui-style'
import type { HelpControl, HudLook } from './ui'

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** A key or button name as a key cap ("Space", "A"). */
export function keyCapHtml(t: Theme, look: HudLook, label: string, u: number): string {
  const style = t.pixel
    ? `display:inline-block;min-width:1em;padding:0 0.3em;background:${t.text};color:${t.ink || t.panel};text-shadow:none;box-shadow:0 ${u}px 0 ${t.sub}`
    : `display:inline-block;min-width:1em;padding:0.05em 0.45em;border-radius:${t.set.radius ? t.radius : '0.35em'};background:${t.text};color:${t.ink || (look === 'clean' ? '#151821' : '#f7ecd2')};text-shadow:none;font-size:0.85em;text-align:center`
  return `<span style="${style}">${escapeHtml(label)}</span>`
}

/** The controls as key caps with what they do ("[Space] Jump"), wrapping as one row; or a line written by hand. */
export function controlsRowHtml(t: Theme, look: HudLook, controls: readonly HelpControl[], text: string | undefined, u: number): string {
  if (text) return `<div style="max-width:40em">${escapeHtml(text)}</div>`
  const gap = t.pixel ? `${u * 2}px ${u * 5}px` : '0.35em 1.1em'
  const items = controls.map((c) => `<span style="display:inline-flex;align-items:center;gap:0.4em;white-space:nowrap">${keyCapHtml(t, look, c.keys, u)}<span>${escapeHtml(c.label)}</span></span>`).join('')
  return `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:${gap}">${items}</div>`
}

/** The panel behind the HUD's pills (counters, lives, time): none in the pixel look. */
export function pillPanelCss(t: Theme, look: HudLook): string {
  if (look === 'pixel') return ''
  const border = t.set.border ? (t.line === '0' ? 'none' : `${t.line} solid ${t.border}`) : `0.08em solid ${t.border}`
  const shadow = t.set.shadow && t.shadow !== 'none' ? `;box-shadow:${t.shadow}` : ''
  return `background:${t.panel};border-radius:${look === 'clean' && !t.set.radius ? '99px' : t.radius};border:${border}${shadow}`
}

/** Hearts for health (`perHeart` health each; a half heart for a part), and the gap between them. */
export function heartsHtml(t: Theme, look: HudLook, health: { amount: number; max: number }, perHeart: number, u: number): { html: string; gap: string } {
  const per = Math.max(0.01, perHeart)
  const hearts = Math.max(1, Math.ceil(health.max / per - 1e-6))
  const size = t.pixel ? `${u * 9}px` : '1.5em'
  let html = ''
  for (let i = 0; i < hearts; i++) {
    const fill = Math.max(0, Math.min(1, (health.amount - i * per) / per))
    const shadow = t.pixel ? '' : `filter:drop-shadow(0 0.08em 0.12em rgba(0,0,0,${look === 'clean' ? 0.45 : 0.25}))`
    html += `<div style="width:${size};height:${size};${shadow}">${iconSvg('heart', { fill: fill >= 1 ? 1 : fill <= 0 ? 0 : 0.5, smooth: !t.pixel })}</div>`
  }
  return { html, gap: t.pixel ? `${u}px` : '0.15em' }
}

/** A health bar filled `fraction` (0..1); `width`: its CSS width (default the HUD's). */
export function healthBarHtml(t: Theme, fraction: number, u: number, width?: string): string {
  const w = width ?? (t.pixel ? `${u * 60}px` : '11em')
  const hgt = t.pixel ? `${u * 5}px` : '0.75em'
  const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
  return `<div style="position:relative;width:${w};height:${hgt};background:${t.barBack};${border};overflow:hidden"><div style="position:absolute;inset:0;width:${(fraction * 100).toFixed(1)}%;background:${t.bar};transition:width 0.2s"></div></div>`
}

/** A counter's picture: a built-in icon, or a project image (through `url`). */
export function iconArtHtml(t: Theme, icon: string, url: (path: string) => string): string {
  if (isBuiltinIcon(icon)) return iconSvg(icon, { smooth: !t.pixel })
  const src = escapeHtml(url(icon).replaceAll("'", '%27'))
  return `<div style="width:100%;height:100%;background:url('${src}') center/contain no-repeat"></div>`
}

/** Preserve the original lives icon for an empty, unknown or invalid setting. */
export function livesArtHtml(t: Theme, picture: string, url: (path: string) => string): string {
  if (isBuiltinIcon(picture)) return iconSvg(picture, { smooth: !t.pixel })
  if (/\.(?:png|webp|jpe?g|gif)$/i.test(picture)) {
    try {
      return iconArtHtml(t, picture, url)
    } catch { /* outside the project */ }
  }
  return iconSvg('life', { smooth: !t.pixel })
}

/** The box of a HUD pill (a counter; a UI document's panel with frame "pill"): its padding, its panel (none in the pixel look) and the pixel look's text shadow (CSS). */
export function pillBoxCss(t: Theme, look: HudLook, u: number): string {
  const pad = t.pixel ? `${u}px ${u * 3}px ${u}px ${u * 2}px` : '0.15em 0.6em 0.15em 0.35em'
  const shadow = t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814` : ''
  return `padding:${pad};${pillPanelCss(t, look)};${shadow}`
}

/** One counter of the HUD: its icon, the count and (when known) how many in all. */
export function counterPillHtml(t: Theme, look: HudLook, art: string, count: number, total: number | null, u: number, name = ''): string {
  const words = name.trim().replace(/_+/g, ' ')
  const label = words ? `<span style="max-width:14em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(words[0]!.toUpperCase() + words.slice(1))}</span>` : ''
  const size = t.pixel ? `${u * 9}px` : '1.35em'
  return `<div style="display:flex;align-items:center;gap:0.4em;${pillBoxCss(t, look, u)}"><div style="width:${size};height:${size}">${art}</div>${label}<span>${count}${total !== null ? `<span style="opacity:0.75"> / ${total}</span>` : ''}</span></div>`
}

/** A pill of the game rules' readout: its icon, what it counts in a quieter color ("Defeated"), and the value. */
export function statusPillHtml(t: Theme, look: HudLook, icon: string, text: string, u: number, color = '', label = '', art?: string): string {
  const size = t.pixel ? `${u * 9}px` : '1.35em'
  const pad = t.pixel ? `${u}px ${u * 3}px ${u}px ${u * 2}px` : '0.15em 0.65em 0.15em 0.4em'
  const panel = pillPanelCss(t, look)
  const shadow = t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814` : ''
  return `<div style="display:flex;align-items:center;gap:0.4em;padding:${pad};${panel};${shadow}"><div style="width:${size};height:${size}">${art ?? iconSvg(icon, { smooth: !t.pixel })}</div>${label ? `<span style="${t.pixel ? `color:${t.text}` : `color:${t.sub};font-size:0.8em`}">${escapeHtml(label)}</span>` : ''}<span${color ? ` style="color:${color}"` : ''}>${escapeHtml(text)}</span></div>`
}

/** The boss bar: its name over a bar filled `fraction`. */
export function bossBarHtml(t: Theme, look: HudLook, name: string, fraction: number, u: number): string {
  const border = t.pixel ? `box-shadow:0 0 0 ${u}px ${t.barBorder},0 0 0 ${u * 2}px #0b0814` : `border:0.08em solid ${t.barBorder};border-radius:99px`
  const label = `<div style="${t.pixel ? `text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814;color:${t.text}` : `color:${look === 'storybook' && !t.set.colors ? '#f7ecd2' : t.text};text-shadow:0 1px 3px rgba(0,0,0,0.6)`}">${escapeHtml(name)}</div>`
  return `${label}<div style="position:relative;width:100%;height:${t.pixel ? `${u * 4}px` : '0.6em'};background:${t.barBack};${border};overflow:hidden"><div style="position:absolute;inset:0;width:${(fraction * 100).toFixed(1)}%;background:${t.bar}"></div></div>`
}

/** A panel's style (prompts, messages, the dialog box): its background, frame, font and text shadow. */
export function panelBoxStyle(t: Theme, look: HudLook, u: number): Partial<CSSStyleDeclaration> {
  return {
    background: t.panel,
    color: t.text,
    font: t.font,
    borderRadius: t.radius,
    boxShadow: t.pixel ? (t.set.border || t.set.shadow ? pixelFrame(t, u, 2) : `0 0 0 ${u}px ${t.border}, 0 0 0 ${u * 2}px #0b0814, 0 ${u * 2}px 0 ${u * 2}px #0b0814`) : t.shadow,
    border: t.pixel ? 'none' : t.line === '0' ? 'none' : `${t.line} solid ${t.border}`,
    backdropFilter: look === 'clean' ? 'blur(8px)' : '',
    textShadow: t.pixel ? `${u * 0.5}px ${u * 0.5}px 0 #0b0814` : look === 'clean' ? '0 1px 2px rgba(0,0,0,0.4)' : 'none',
  }
}

/** The title and menu cards' frame in this look, with what was set by hand over it (CSS). */
export function cardFrameCss(t: Theme, look: HudLook, u: number): string {
  const set = t.set
  if (t.pixel) {
    const frame = set.border || set.shadow ? pixelFrame(t, u, 3, ',') : `0 0 0 ${u}px ${t.border},0 0 0 ${u * 2}px #0b0814,0 ${u * 3}px 0 ${u * 2}px #0b0814`
    return `background:${t.panel};color:${t.text};box-shadow:${frame};padding:${u * 7}px ${u * 11}px ${u * 6}px;text-shadow:${u * 0.5}px ${u * 0.5}px 0 #0b0814${set.radius ? `;border-radius:${t.radius}` : ''}`
  }
  const line = (width: string, color: string) => (set.border ? (t.line === '0' ? 'none' : `${t.line} solid ${t.border}`) : `${width} solid ${color}`)
  if (look === 'clean') {
    if (!set.colors && !set.radius && !set.border && !set.shadow && set.opacity === 1)
      return `background:rgba(16,18,26,0.8);color:${t.text};border:0.08em solid rgba(255,255,255,0.16);border-radius:1.1em;box-shadow:0 1.2em 3em rgba(0,0,0,0.45);backdrop-filter:blur(10px);padding:1.5em 2.8em 1.3em;text-shadow:0 1px 2px rgba(0,0,0,0.4)`
    const panel = set.colors ? t.panel : fadeColor('rgba(16, 18, 26, 0.8)', set.opacity)
    return `background:${panel};color:${t.text};border:${line('0.08em', set.colors ? t.border : 'rgba(255,255,255,0.16)')};border-radius:${set.radius ? t.radius : '1.1em'};box-shadow:${set.shadow ? t.shadow : '0 1.2em 3em rgba(0,0,0,0.45)'};backdrop-filter:blur(10px);padding:1.5em 2.8em 1.3em;text-shadow:0 1px 2px rgba(0,0,0,0.4)`
  }
  return `background:${t.panel};color:${t.text};border:${line('0.12em', t.border)};border-radius:${t.radius};box-shadow:${t.shadow};padding:1.4em 2.6em 1.2em`
}

/** A card's title (CSS) in its color. */
export function cardTitleCss(t: Theme, look: HudLook, accent: string, u: number): string {
  return t.pixel
    ? `font-size:2.6em;line-height:1.15;white-space:nowrap;color:${accent};letter-spacing:0.04em;text-shadow:${u}px ${u}px 0 #0b0814`
    : look === 'clean'
      ? `font-size:2.4em;line-height:1.1;white-space:nowrap;font-weight:800;letter-spacing:-0.01em;color:${accent};text-shadow:0 0.06em 0.5em ${rgba(accent, 0.35)}`
      : `font-size:2.3em;line-height:1.1;white-space:nowrap;color:${accent}`
}

/** A card's button (CSS without its padding): picked (`on`: the accent behind it) or not (an outline). */
export function cardChoiceCss(t: Theme, look: HudLook, accent: string, on: boolean, u: number): string {
  const pill = t.set.radius ? t.radius : '99px'
  return t.pixel
    ? on
      ? `background:${accent};color:${inkOn(t, accent) || t.panel};text-shadow:none;box-shadow:0 ${u}px 0 #0b0814${t.set.radius ? `;border-radius:${t.radius}` : ''}`
      : `color:${t.text};box-shadow:inset 0 0 0 ${Math.max(1, Math.round(u * 0.5))}px ${t.sub}${t.set.radius ? `;border-radius:${t.radius}` : ''}`
    : look === 'clean'
      ? on
        ? `background:${accent};color:${inkOn(t, accent) || '#10131c'};text-shadow:none;border-radius:${pill};box-shadow:0 0.3em 1em ${rgba(accent, 0.35)}`
        : `color:${t.text};border-radius:${pill};box-shadow:inset 0 0 0 0.08em ${t.set.colors ? rgba(t.text, 0.3) : 'rgba(255,255,255,0.25)'}`
      : on
        ? `background:${accent};color:${inkOn(t, accent) || '#fff6e6'};border-radius:${t.radius}`
        : `color:${t.text};border-radius:${t.radius};box-shadow:inset 0 0 0 0.08em ${t.border}`
}

/** A card button's padding: a plain button, or a settings row (wider, label and value apart). */
export function cardChoicePadding(t: Theme, u: number, row = false): string {
  if (row) return t.pixel ? `${u * 1.5}px ${u * 4}px` : '0.4em 1.1em'
  return t.pixel ? `${u * 1.5}px ${u * 6}px` : '0.45em 1.6em'
}

/** A settings row's bar (0..1) between ◀ ▶ (data attributes for clicks: `adjust`, `bar`). */
export function rowBarHtml(t: Theme, fraction: number, adjust: (by: number) => string, bar: string): string {
  const f = Math.max(0, Math.min(1, fraction))
  const arrow = (by: number) => `<span ${adjust(by)} style="cursor:pointer;padding:0 0.25em;opacity:0.85">${by < 0 ? '◀' : '▶'}</span>`
  return `${arrow(-1)}<span ${bar} style="cursor:pointer;position:relative;display:inline-block;width:6em;height:0.55em;box-shadow:inset 0 0 0 0.09em currentColor;border-radius:${t.pixel ? '0' : '99px'};overflow:hidden"><span style="position:absolute;left:0;top:0;bottom:0;width:${(f * 100).toFixed(1)}%;background:currentColor"></span></span>${arrow(1)}`
}
