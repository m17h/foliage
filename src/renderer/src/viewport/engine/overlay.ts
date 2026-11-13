/**
 * DOM overlay for transient 2D feedback over the canvas: the marquee
 * rectangle, the value label shown while dragging a gizmo, short toasts
 * (fly speed), and the 2D view's alignment guides (thin SVG lines snapped
 * to device pixels). Styled with the theme's CSS variables; never
 * intercepts input.
 */
const SVG_NS = 'http://www.w3.org/2000/svg'
/** Alignment guides: a vivid magenta that reads on art of any color (the selection uses the accent). */
const GUIDE_COLOR = '#ff3d9a'

/** A guide in CSS pixels relative to the viewport. */
export interface ScreenGuide {
  x0: number
  y0: number
  x1: number
  y1: number
}

function element(container: HTMLElement, css: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const el = document.createElement('div')
  Object.assign(el.style, {
    position: 'absolute',
    pointerEvents: 'none',
    display: 'none',
    zIndex: '3',
    ...css,
  })
  container.appendChild(el)
  return el
}

const CHIP: Partial<CSSStyleDeclaration> = {
  background: 'var(--color-overlay)',
  border: '1px solid var(--color-line-strong)',
  borderRadius: 'var(--radius-sm)',
  color: 'var(--color-fg)',
  fontFamily: 'var(--font-mono)',
  fontSize: '11px',
  lineHeight: '16px',
  padding: '2px 6px',
  whiteSpace: 'nowrap',
  boxShadow: 'var(--shadow-popover)',
  fontVariantNumeric: 'tabular-nums',
}

export class Overlay {
  private readonly marquee: HTMLDivElement
  private readonly label: HTMLDivElement
  private readonly toast: HTMLDivElement
  private toastTimer = 0
  private readonly badge: HTMLDivElement
  private readonly guides: SVGSVGElement
  private readonly guideLines: SVGLineElement[] = []

  constructor(private readonly container: HTMLElement) {
    this.marquee = element(container, {
      border: '1px solid var(--color-accent)',
      background: 'var(--color-accent-soft)',
      borderRadius: '1px',
    })
    this.label = element(container, CHIP)
    this.toast = element(container, {
      ...CHIP,
      left: '50%',
      bottom: '14px',
      transform: 'translateX(-50%)',
      fontFamily: 'var(--font-sans)',
      transition: 'opacity 160ms var(--ease-out)',
    })
    this.badge = element(container, {
      ...CHIP,
      left: '8px',
      bottom: '8px',
      color: 'var(--color-fg-muted)',
      background: 'color-mix(in srgb, var(--color-overlay) 82%, transparent)',
      boxShadow: 'none',
      fontSize: '10.5px',
      zIndex: '2',
    })
    this.guides = document.createElementNS(SVG_NS, 'svg')
    Object.assign(this.guides.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '2',
      display: 'none',
      overflow: 'visible',
    })
    container.appendChild(this.guides)
  }

  /** Shows alignment guides (replaces the previous set). */
  showGuides(guides: readonly ScreenGuide[]): void {
    if (guides.length === 0) return this.hideGuides()
    const dpr = window.devicePixelRatio || 1
    // Centered on a device pixel so a 1 px line stays crisp.
    const crisp = (v: number) => (Math.round(v * dpr - 0.5) + 0.5) / dpr
    while (this.guideLines.length < guides.length) {
      const line = document.createElementNS(SVG_NS, 'line')
      line.style.stroke = GUIDE_COLOR
      line.setAttribute('stroke-width', String(1 / dpr))
      line.setAttribute('shape-rendering', 'crispEdges')
      this.guides.appendChild(line)
      this.guideLines.push(line)
    }
    this.guideLines.forEach((line, i) => {
      const g = guides[i]
      if (!g) {
        line.style.display = 'none'
        return
      }
      line.style.display = ''
      const vertical = Math.abs(g.x0 - g.x1) < 0.01
      line.setAttribute('x1', String(vertical ? crisp(g.x0) : g.x0))
      line.setAttribute('x2', String(vertical ? crisp(g.x1) : g.x1))
      line.setAttribute('y1', String(vertical ? g.y0 : crisp(g.y0)))
      line.setAttribute('y2', String(vertical ? g.y1 : crisp(g.y1)))
      line.setAttribute('stroke-width', String(1 / dpr))
    })
    this.guides.style.display = 'block'
  }

  /** Small status chip in the bottom-left corner (2D zoom and grid). */
  showBadge(text: string): void {
    if (this.badge.textContent !== text) this.badge.textContent = text
    this.badge.style.display = 'block'
  }

  hideBadge(): void {
    this.badge.style.display = 'none'
  }

  hideGuides(): void {
    this.guides.style.display = 'none'
  }

  showMarquee(x0: number, y0: number, x1: number, y1: number): void {
    const s = this.marquee.style
    s.display = 'block'
    s.left = `${Math.min(x0, x1)}px`
    s.top = `${Math.min(y0, y1)}px`
    s.width = `${Math.abs(x1 - x0)}px`
    s.height = `${Math.abs(y1 - y0)}px`
  }

  hideMarquee(): void {
    this.marquee.style.display = 'none'
  }

  showLabel(text: string, x: number, y: number): void {
    const s = this.label.style
    if (this.label.textContent !== text) this.label.textContent = text
    s.display = 'block'
    const maxX = this.container.clientWidth - this.label.offsetWidth - 4
    const maxY = this.container.clientHeight - this.label.offsetHeight - 4
    s.left = `${Math.max(4, Math.min(maxX, x + 18))}px`
    s.top = `${Math.max(4, Math.min(maxY, y + 18))}px`
  }

  hideLabel(): void {
    this.label.style.display = 'none'
  }

  showToast(text: string): void {
    this.toast.textContent = text
    this.toast.style.display = 'block'
    this.toast.style.opacity = '1'
    window.clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => {
      this.toast.style.opacity = '0'
      this.toastTimer = window.setTimeout(() => (this.toast.style.display = 'none'), 200)
    }, 1100)
  }

  dispose(): void {
    window.clearTimeout(this.toastTimer)
    this.marquee.remove()
    this.label.remove()
    this.toast.remove()
    this.guides.remove()
    this.badge.remove()
  }
}
