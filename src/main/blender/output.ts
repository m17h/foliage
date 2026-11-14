/** Turning Blender's console output and Python errors into something short and readable. Pure. */

export const SCRIPT_START = '\x1eFOLIAGE-SCRIPT-START'
export const SCRIPT_END = '\x1eFOLIAGE-SCRIPT-END'

/** Blender and exporter chatter that says nothing about the script. */
const NOISE = [
  /^Blender \d+\.\d+.*\(hash /,
  /^Read (prefs|blend|new prefs):/i,
  /^Blender quit$/,
  /^\d{2}:\d{2}:\d{2} \| INFO: /,
  /^INFO: /,
  /^\s*\|\s+(Extracting|Exporting|Gather|Primitive|Animation|Skins?|Mesh|Material|Images?)\b/i,
  /^(INFO )?Draco mesh compression is (available|not available)/i,
  /^Info: (Saved|Total files|Deleted)/i,
  /^Fra:\d+ /,
  /^Saved: '/,
  /^\s*Time: \d/,
  /^Warning: Unable to (open|find) ['"].*(startup|userpref)\.blend/i,
  /^Color management: /,
  /^(I|W)\d{4} \d{2}:\d{2}:\d{2}\.\d+ .*\] /, // glog lines from libraries
]

export function isNoise(line: string): boolean {
  return NOISE.some((re) => re.test(line))
}

/** Keeps the head and tail of long text, marking what was left out. */
export function headTail(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max * 0.4)
  const tail = max - head
  const omitted = text.length - head - tail
  return `${text.slice(0, head)}\n… ${omitted} characters left out …\n${text.slice(text.length - tail)}`
}

/**
 * The script's own printed output: what it printed between the markers, without
 * Blender's noise; Blender's warnings and errors outside the markers are kept.
 */
export function scriptLog(stdout: string, stderr: string, max = 3500): string {
  const kept: string[] = []
  let inside = false
  for (const raw of stdout.replace(/\r\n?/g, '\n').split('\n')) {
    if (raw.startsWith(SCRIPT_START)) { inside = true; continue }
    if (raw.startsWith(SCRIPT_END)) { inside = false; continue }
    const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    if (!line.trim() || isNoise(line)) continue
    if (inside || /\b(error|warning|exception|traceback)\b/i.test(line)) kept.push(line)
  }
  const err = stderr.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() && !isNoise(l))
  // Collapse repeats ("x5") so a print in a loop can't flood the reply.
  const lines: string[] = []
  let last = ''
  let count = 0
  for (const line of [...kept, ...err.map((l) => `[stderr] ${l}`)]) {
    if (line === last) { count++; continue }
    if (count > 1) lines[lines.length - 1] += `  (×${count})`
    lines.push(line)
    last = line
    count = 1
  }
  if (count > 1) lines[lines.length - 1] += `  (×${count})`
  return headTail(lines.join('\n'), max)
}

export interface ScriptError {
  type: string
  message: string
  line: number | null
  code: string | null
  column?: number | null
  frames: { file: string; line: number | null; func: string; code: string }[]
  /** Engine/Blender frames when the error happened outside the script. */
  internal?: string
}

/** "Line 12 of sword.blender.py: NameError: name 'x' is not defined" plus the call chain in the script. */
export function formatScriptError(error: ScriptError, scriptName: string): string {
  const where = error.line ? `Line ${error.line} of ${scriptName}` : `In ${scriptName}`
  const parts = [`${where}: ${error.type}: ${error.message.trim()}`]
  if (error.code) {
    parts.push(`  ${error.line ?? ''} | ${error.code}`)
    if (error.column && error.column > 0) parts.push(`  ${' '.repeat(String(error.line ?? '').length)} | ${' '.repeat(error.column - 1)}^`)
  }
  // The script's own frames (the failing line is already shown), then the helper function it called.
  const own = error.frames.filter((f) => f.file !== 'foliage helper')
  const lastOwn = error.frames.lastIndexOf(own[own.length - 1]!)
  const helper = error.frames.slice(lastOwn + 1).find((f) => f.file === 'foliage helper')
  const chain = own.filter((f, i) => !(i === own.length - 1 && f.line === error.line))
  if (chain.length || helper) {
    parts.push('Called from:')
    for (const f of chain) parts.push(`  ${scriptName} line ${f.line}${f.func === '<module>' ? '' : ` in ${f.func}`}: ${f.code.trim()}`)
    if (helper) parts.push(`  inside foliage.${helper.func}`)
  }
  if (error.internal) parts.push(`Inside Blender:\n${headTail(error.internal.trim(), 1200)}`)
  return headTail(parts.join('\n'), 2500)
}
