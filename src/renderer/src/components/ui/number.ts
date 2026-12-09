/** Numeric helpers shared by NumberField, VectorField and Slider. */

export function clamp(value: number, min = -Infinity, max = Infinity): number {
  return Math.min(max, Math.max(min, value))
}

/** Rounds to at most `precision` decimals and normalizes -0 to 0. */
export function roundTo(value: number, precision: number): number {
  if (!Number.isFinite(value)) return value
  const factor = 10 ** precision
  const rounded = Math.round(value * factor) / factor
  return rounded === 0 ? 0 : rounded
}

/** Display string without trailing zeros: 1.5 (not 1.500), 0 (not -0). */
export function formatNumber(value: number, precision = 3): string {
  if (!Number.isFinite(value)) return String(value)
  const rounded = roundTo(value, precision)
  // toFixed avoids exponent notation for small values; then strip trailing zeros.
  const fixed = rounded.toFixed(precision)
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
}

/**
 * Evaluates a tiny arithmetic expression: numbers, + - * / % ^, parentheses,
 * unary minus. Returns NaN for anything else. Never uses `eval`.
 */
export function evaluateExpression(input: string): number {
  const src = input.replace(/,/g, '.').replace(/\s+/g, '')
  if (!src) return NaN
  let pos = 0

  const peek = () => src[pos]

  function parseNumber(): number {
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(pos))
    if (!match) return NaN
    pos += match[0].length
    return Number(match[0])
  }

  function parsePrimary(): number {
    const ch = peek()
    if (ch === '(') {
      pos++
      const value = parseSum()
      if (peek() !== ')') return NaN
      pos++
      return value
    }
    if (ch === '-') {
      pos++
      return -parsePower()
    }
    if (ch === '+') {
      pos++
      return parsePower()
    }
    return parseNumber()
  }

  function parsePower(): number {
    const base = parsePrimary()
    if (peek() === '^') {
      pos++
      return base ** parsePower()
    }
    return base
  }

  function parseProduct(): number {
    let value = parsePower()
    for (;;) {
      const op = peek()
      if (op !== '*' && op !== '/' && op !== '%') return value
      pos++
      const rhs = parsePower()
      value = op === '*' ? value * rhs : op === '/' ? value / rhs : value % rhs
    }
  }

  function parseSum(): number {
    let value = parseProduct()
    for (;;) {
      const op = peek()
      if (op !== '+' && op !== '-') return value
      pos++
      const rhs = parseProduct()
      value = op === '+' ? value + rhs : value - rhs
    }
  }

  const result = parseSum()
  return pos === src.length && Number.isFinite(result) ? result : NaN
}

/** Parses user input for a numeric field, ignoring a trailing unit (e.g. "90°", "2 m"). */
export function parseNumberInput(input: string, unit?: string): number {
  let text = input.trim()
  if (unit) {
    const u = unit.trim()
    if (u && text.endsWith(u)) text = text.slice(0, -u.length)
  }
  return evaluateExpression(text)
}

/** Decimal places implied by a step (0.1 -> 1, 0.25 -> 2, 1 -> 0). */
export function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || Math.floor(step) === step) return 0
  const text = String(step)
  const exp = /e-(\d+)$/.exec(text)
  if (exp?.[1]) return Number(exp[1])
  return text.split('.')[1]?.length ?? 0
}

/** What a NumberField shows (pure, so it is unit tested). */
export interface NumberFieldTextState {
  /** The text being edited (null: not editing). */
  draft: string | null
  /** Whether that text was typed since the field last showed its value. */
  typed: boolean
  /** The value while scrubbing (null: not scrubbing). */
  scrubValue: number | null
  value: number
  mixed: boolean
  precision: number
  unit?: string
}

/**
 * The field's text: what is typed while it is typed; otherwise the value as it is now, so a field
 * still focused after Enter follows a value changed from outside (another object selected, undo).
 */
export function numberFieldText(s: NumberFieldTextState): string {
  if (s.draft !== null) {
    if (s.typed || s.mixed) return s.draft
    return formatNumber(s.value, s.precision)
  }
  if (s.scrubValue !== null) return formatNumber(s.scrubValue, s.precision) + (s.unit ?? '')
  if (s.mixed) return '—'
  return formatNumber(s.value, s.precision) + (s.unit ?? '')
}
