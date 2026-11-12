/**
 * DOM overlay for transient 2D feedback over the canvas: the marquee
 * rectangle, the value label shown while dragging a gizmo, and short toasts
 * (fly speed). Styled with the theme's CSS variables; never intercepts input.
 */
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
  }
}
