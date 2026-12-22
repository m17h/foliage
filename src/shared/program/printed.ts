/** What a program prints with console.log: kept up to a fair length, and said when something is left out. */
export const PRINTED_MOST = 8000

const said = (x: unknown): string => {
  if (typeof x === 'string') return x
  if (x instanceof Error) return x.message
  if (ArrayBuffer.isView(x)) {
    const list = Array.from((x as unknown as ArrayLike<number>).length <= 64 ? (x as unknown as ArrayLike<number>) : [], (v) => Number(v.toPrecision(5)))
    const { length } = x as unknown as { length: number }
    return `${x.constructor.name}(${length})${list.length ? ` [${list.join(', ')}]` : ''}`
  }
  try {
    return JSON.stringify(x) ?? String(x)
  } catch {
    return String(x)
  }
}

/** Lines up to PRINTED_MOST characters together. */
export function printer(): { lines: string[]; print: (...all: unknown[]) => void } {
  const lines: string[] = []
  let room = PRINTED_MOST
  return {
    lines,
    print: (...all) => {
      if (room <= 0) return
      const line = all.map(said).join(' ')
      lines.push(line.slice(0, room))
      room -= line.length + 1
      if (room <= 0) lines.push(`(The rest of what it printed is left out: ${PRINTED_MOST} characters is the most.)`)
    },
  }
}

/** The same limit over lines that are already text. */
export function printedLines(list: unknown): string[] {
  const { lines, print } = printer()
  for (const line of Array.isArray(list) ? list : []) print(String(line))
  return lines
}
