/**
 * Commands for Codex and its sub-agents, run by Foliage in the game's folder.
 * Codex's own shell stays off: it would run in its read-only sandbox, unseen by
 * the permission mode, locks and Undo. This one is asked about and recorded as
 * Claude Code's shell is (same names, so the same cards and rules), and what it
 * changes in the game is found and undone the same way (shell-file-check.ts).
 */
import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { childEnvironment } from './discovery'

const windows = process.platform === 'win32'
/** Claude Code's name for this computer's shell. */
export const SHELL_NAME = windows ? 'PowerShell' : 'Bash'

const DEFAULT_SECONDS = 120
const MAX_SECONDS = 600
/** Start and end of a long output; the middle is left out. */
const KEPT = 15_000
/** Windows takes about 32,000 characters, and base64 nearly triples them. */
const MAX_COMMAND = 8000
/** After the command ended: how long something it left running may hold its output. */
const DRAIN_MS = 500
const KILL_MS = 5000

class Output {
  private head = ''
  private tail = ''
  private cut = 0
  add(text: string): void {
    const room = KEPT - this.head.length
    this.head += text.slice(0, room)
    this.tail += text.slice(room)
    if (this.tail.length > 2 * KEPT) {
      this.cut += this.tail.length - KEPT
      this.tail = this.tail.slice(-KEPT)
    }
  }
  text(): string {
    const cut = this.cut + Math.max(0, this.tail.length - KEPT)
    const all = this.head + (cut ? `\n[… ${cut} characters left out …]\n` : '') + this.tail.slice(-KEPT)
    // Colors and cursor movements.
    return all.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n').trim()
  }
}

/**
 * Windows has no process groups: a job object ends whatever the command left running, also when
 * its parent is gone, as soon as this PowerShell ends in any way. Set up by reflection (compiling
 * C# takes a second); where that is not allowed, `taskkill` still ends the running tree.
 */
const JOB = `try { & {
  $type = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'FoliageJob'), 'Run').DefineDynamicModule('m').DefineType('Job', 'Public')
  foreach ($f in @(@('CreateJobObjectW', [IntPtr], @([IntPtr], [IntPtr])), @('SetInformationJobObject', [bool], @([IntPtr], [int], [byte[]], [int])), @('AssignProcessToJobObject', [bool], @([IntPtr], [IntPtr])), @('GetCurrentProcess', [IntPtr], @()))) {
    $type.DefinePInvokeMethod($f[0], 'kernel32.dll', 'Public, Static, PinvokeImpl', 'Standard', $f[1], [Type[]]$f[2], 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig')
  }
  $job = $type.CreateType()
  $limits = New-Object byte[] $(if ([IntPtr]::Size -eq 8) { 144 } else { 112 })
  $limits[17] = 0x20
  $handle = $job::CreateJobObjectW([IntPtr]::Zero, [IntPtr]::Zero)
  if ($job::SetInformationJobObject($handle, 9, $limits, $limits.Length)) { [void]$job::AssignProcessToJobObject($handle, $job::GetCurrentProcess()) }
} } catch { }`

/** The program and arguments that run `command`, with its exit code. */
function shell(command: string): [string, string[]] {
  if (!windows) {
    // The login shell: an app opened from the Finder has almost nothing on its PATH.
    const own = process.env.SHELL
    return [own && /\/(?:ba|z)sh$/.test(own) ? own : '/bin/sh', ['-lc', command]]
  }
  const script = [
    JOB,
    '$Error.Clear(); $global:LASTEXITCODE = $null',
    '$ProgressPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = $OutputEncoding = New-Object System.Text.UTF8Encoding $false',
    command,
    // With "2>&1", a program that only printed to its error output counts as failed in $?, though its exit code is 0.
    'if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } elseif ($LASTEXITCODE -eq 0 -and $Error.Count -and "$($Error[0].FullyQualifiedErrorId)" -like "NativeCommandError*") { exit 0 } else { exit 1 }',
  ].join('\n')
  // Not -EncodedCommand: that makes PowerShell write its errors as XML.
  const load = `. ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(script, 'utf16le').toString('base64')}'))))`
  return [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-Command', load]]
}

export interface CommandResult {
  /** null: it was ended before it finished. */
  code: number | null
  ended: 'done' | 'timeout' | 'stopped' | 'failed'
  output: string
}

export function runCommand(command: string, cwd: string, signal: AbortSignal, ms: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ code: null, ended: 'stopped', output: '' })
    const [file, args] = shell(command)
    const env = Object.fromEntries(Object.entries(childEnvironment()).filter(([key]) => !key.toUpperCase().startsWith('FOLIAGE_')))
    const child = spawn(file, args, {
      cwd, env: { ...env, NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !windows,
    })
    const output = new Output()
    let ended: CommandResult['ended'] = 'done'
    let over = false
    let drain: ReturnType<typeof setTimeout> | undefined
    const finish = (code: number | null) => {
      if (over) return
      over = true
      clearTimeout(timer)
      clearTimeout(drain)
      signal.removeEventListener('abort', stop)
      // Nothing it left behind may keep the reply, or go on after it.
      if (!windows) killGroup()
      child.stdout.destroy()
      child.stderr.destroy()
      resolve({ code: ended === 'done' ? code : null, ended, output: output.text() })
    }
    const killGroup = () => { try { process.kill(-child.pid!, 'SIGKILL') } catch { /* gone */ } }
    const kill = (why: 'timeout' | 'stopped') => {
      if (over || ended !== 'done') return
      ended = why
      if (windows && child.pid) execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: KILL_MS }, () => { child.kill() })
      else if (child.pid) killGroup()
      drain = setTimeout(() => finish(null), KILL_MS)
    }
    const stop = () => kill('stopped')
    const timer = setTimeout(() => kill('timeout'), ms)
    signal.addEventListener('abort', stop, { once: true })
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder('utf8')
      stream.on('data', (chunk: Buffer) => output.add(decoder.write(chunk)))
      stream.on('error', () => undefined)
    }
    child.once('error', () => { ended = 'failed'; finish(null) })
    child.once('exit', (code) => {
      clearTimeout(drain)
      drain = setTimeout(() => finish(code), DRAIN_MS)
    })
    child.once('close', finish)
  })
}

const schema = {
  command: z.string().trim().min(1).max(MAX_COMMAND).describe('Runs in the game\'s folder. Longer than this: write a script file and run it'),
  description: z.string().max(200).optional().describe('What it does, in a few plain words for the user'),
  timeout_seconds: z.number().int().min(1).max(MAX_SECONDS).optional().describe(`Default ${DEFAULT_SECONDS}`),
}

export function commandTool(cwd: string, signal: AbortSignal) {
  return tool('run_command',
    `Run a ${windows ? 'Windows PowerShell 5.1 command (no "&&": use ";")' : 'shell command'} on the user's computer and get its output. The user may be asked first. For what your other tools can't do: download a file, convert a batch of files, run a program. Not for reading or changing single files, and not for anything that keeps running (a server, a watcher) or asks questions: it is ended when its time is up.`,
    schema, async ({ command, timeout_seconds = DEFAULT_SECONDS }) => {
      const { code, ended, output } = await runCommand(command, cwd, signal, timeout_seconds * 1000)
      const how = ended === 'timeout' ? `Ended after ${timeout_seconds} seconds without finishing.` : ended === 'stopped' ? 'Stopped.' : ended === 'failed' ? 'The command could not be started.' : code ? `Exit code ${code}.` : null
      return { isError: how !== null, content: [{ type: 'text' as const, text: [output, how].filter(Boolean).join('\n\n') || 'Done. It printed nothing.' }] }
    })
}
