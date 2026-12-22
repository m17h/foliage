/**
 * CSS of one's own in a UI document (`style.css`), for looks the fields have no word for: gradients, painted
 * frames (border-image), glows, clipped shapes, motion. On a node: declarations, and nested rules with "&"
 * ("&:hover { … }"). On the document: a whole stylesheet with @keyframes, where "#buy" means the node "buy".
 * Pictures and fonts are named by their project path: url("assets/frame.png").
 */

type Url = (path: string) => string
export interface OwnCss {
  declarations: { name: string; value: string; important: boolean }[]
  /** Nested rules as written ("&:hover { … }"). */
  rules: string[]
}

/** The pieces of a CSS text at its top level: declarations ("a: b") and whole blocks ("x { … }"), aware of quotes, brackets and comments. */
function pieces(css: string): string[] {
  const out: string[] = []
  let depth = 0
  let round = 0
  let quote = ''
  let piece = ''
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    piece += c
    if (quote) {
      if (c === '\\') piece += text[++i] ?? ''
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(') round++
    else if (c === ')') round = Math.max(0, round - 1)
    else if (c === '{') depth++
    else if (c === '}') {
      depth = Math.max(0, depth - 1)
      if (!depth) { out.push(piece); piece = '' }
    } else if (c === ';' && !depth && !round) { out.push(piece.slice(0, -1)); piece = '' }
  }
  out.push(piece)
  return out.map((p) => p.trim()).filter(Boolean)
}

/** Project paths in url(…) as the addresses the game loads them from. */
export function withUrls(css: string, url: Url): string {
  return css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, _q, path: string) => (/^(?:[a-z-]+:|#|\/)/i.test(path) ? whole : `url("${url(path.trim())}")`))
}

export function parseOwnCss(css: string): OwnCss {
  const out: OwnCss = { declarations: [], rules: [] }
  for (const piece of pieces(css)) {
    if (piece.endsWith('}')) { out.rules.push(piece); continue }
    const colon = piece.indexOf(':')
    if (colon < 1) continue
    const value = piece.slice(colon + 1).trim()
    const important = /!\s*important$/i.test(value)
    out.declarations.push({ name: piece.slice(0, colon).trim(), value: value.replace(/\s*!\s*important$/i, ''), important })
  }
  return out
}

/** Puts a node's own CSS on its element, over everything the look gave it. Returns its nested rules as a stylesheet for `selector` ('' when it has none). */
export function applyOwnCss(e: HTMLElement, css: string, selector: string, url: Url): string {
  const own = parseOwnCss(withUrls(css, url))
  for (const { name, value, important } of own.declarations) {
    if (typeof e.style.setProperty === 'function') e.style.setProperty(name.startsWith('--') ? name : name.toLowerCase(), value, important ? 'important' : '')
    else (e.style as unknown as Record<string, string>)[name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value
  }
  return own.rules.length ? `${selector} {\n${own.rules.join('\n')}\n}` : ''
}

/** A document's stylesheet: its rules stay inside the document; "#buy" is its node "buy". */
export function documentSheet(css: string, path: string, ids: ReadonlySet<string>, url: Url): string {
  const outside: string[] = []
  const inside: string[] = []
  for (const piece of pieces(withUrls(css, url))) {
    if (!piece.endsWith('}')) continue
    if (/^@(?:-webkit-)?(?:keyframes|font-face|property)\b/i.test(piece)) outside.push(piece)
    else inside.push(piece.replace(/#([A-Za-z0-9][\w-]*)(?=[^;{}]*\{)/g, (whole, id: string) => (ids.has(id) ? `[data-ui-node="${id}"]` : whole)))
  }
  return [...outside, ...(inside.length ? [`@scope ([data-ui-doc=${JSON.stringify(path)}]) {\n${inside.join('\n')}\n}`] : [])].join('\n')
}

// --- fonts ----------------------------------------------------------------------------------------

const fonts = new Map<string, Promise<void>>()

/** Loads a project font file under `family` once; the text shows in the look's font until it is in. */
export function loadDocFont(file: string, family: string, url: Url): void {
  if (!file || fonts.has(file) || typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return
  fonts.set(file, new FontFace(family, `url("${url(file)}")`).load().then(
    (loaded) => { document.fonts.add(loaded) },
    () => {
      fonts.delete(file)
      console.warn(`UI document: the font file "${file}" could not be loaded (a .ttf, .otf, .woff or .woff2 in the project).`)
    },
  ))
}
