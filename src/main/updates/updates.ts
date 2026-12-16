/**
 * Keeps track of one update at a time: check, download, install. The work is
 * done by a source (source.ts): electron-updater on Windows, the release list
 * on macOS, a stand-in for tests.
 *
 * Nothing is downloaded or installed unless the user asks. Installing closes
 * Foliage, so `leave` first saves their work, and they can still say no.
 */
import type { UpdateState } from '../../shared/updates'

export interface UpdateSource {
  how: 'install' | 'page'
  /** The newest version when it is newer than this one, else null. */
  check(): Promise<UpdateState['latest']>
  download(progress: (percent: number) => void, signal: AbortSignal): Promise<void>
  /** The downloaded installer is still there (virus scanners take files away). Asked before Foliage closes. */
  intact?(): boolean
  /** Starts the installer and quits. Only after `leave`. */
  install(): void
}

interface Host {
  version: string
  source: UpdateSource | null
  changed(state: UpdateState): void
  /** Why Foliage can't close now (a reply is running, another window is open), or null. */
  blocked(): Promise<string | null>
  /** Saves everything and shuts down, then calls `then`. False: the user chose to stay. */
  leave(then: () => void): Promise<boolean>
}

/** A technical error in words that help. */
export function explain(error: unknown, doing: 'check' | 'download' | 'install'): string {
  const { code = '', message = '' } = (error ?? {}) as { code?: string; message?: string }
  const text = `${code} ${message}`
  if (/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|net::ERR_(?:INTERNET|NAME|CONNECTION|NETWORK|TIMED|PROXY|ADDRESS)|fetch failed|timed? ?out/i.test(text)) return 'GitHub could not be reached. Check your internet connection and try again.'
  if (/ENOSPC/.test(text)) return 'There is not enough free space on the disk.'
  if (/checksum|sha512/i.test(text)) return 'The download was damaged. Try again.'
  if (doing === 'check') return 'The list of releases could not be read. Try again in a few minutes.'
  if (doing === 'download') return 'The update could not be downloaded. Try again, or get it from its page (What’s new).'
  return 'The update could not be installed. Try again, or get it from its page (What’s new).'
}

export class Updates {
  private state: UpdateState
  private automatic = false
  /** The running check fails without a word: nobody asked for it. */
  private silent = false
  private checking: Promise<UpdateState> | null = null
  private download: AbortController | null = null

  constructor(private readonly host: Host) {
    this.state = { version: host.version, how: host.source?.how ?? 'none', phase: 'idle', latest: null, percent: 0, error: null, checkedAt: null }
  }

  current(): UpdateState { return this.state }

  private set(patch: Partial<UpdateState>): UpdateState {
    this.state = { ...this.state, ...patch }
    this.host.changed(this.state)
    return this.state
  }

  /** `automatic`: the check after opening, at most once per start and silent when it fails. */
  check(automatic = false): Promise<UpdateState> {
    const { source } = this.host
    if (!automatic) this.silent = false
    if (this.checking) return this.checking
    if (!source || !['idle', 'current', 'available'].includes(this.state.phase)) return Promise.resolve(this.state)
    if (automatic) {
      if (this.automatic) return Promise.resolve(this.state)
      this.automatic = true
      this.silent = true
    }
    const before = this.state.phase
    this.set({ phase: 'checking', error: null })
    this.checking = source.check().then(
      (latest) => this.set({ phase: latest ? 'available' : 'current', latest, checkedAt: Date.now() }),
      (error: unknown) => this.set({ phase: before, error: this.silent ? null : explain(error, 'check') }),
    ).finally(() => { this.checking = null })
    return this.checking
  }

  async fetch(): Promise<UpdateState> {
    const { source } = this.host
    if (!source || this.state.phase !== 'available') return this.state
    const controller = this.download = new AbortController()
    this.set({ phase: 'downloading', percent: 0, error: null })
    try {
      await source.download((percent) => {
        // Whole percents: each change redraws the window.
        const whole = Math.min(100, Math.max(0, Math.floor(percent)))
        if (this.download === controller && whole !== this.state.percent) this.set({ percent: whole })
      }, controller.signal)
      // With a page to open, there is nothing to install from here.
      return this.set({ phase: source.how === 'page' ? 'available' : 'ready', percent: 100 })
    } catch (error) {
      return this.set({ phase: 'available', percent: 0, error: controller.signal.aborted ? null : explain(error, 'download') })
    } finally { this.download = null }
  }

  cancel(): void { this.download?.abort() }

  async install(): Promise<UpdateState> {
    const { source } = this.host
    if (!source || this.state.phase !== 'ready') return this.state
    this.set({ phase: 'installing', error: null })
    try {
      const why = await this.host.blocked()
      if (why) return this.set({ phase: 'ready', error: why })
      if (source.intact?.() === false) return this.set({ phase: 'available', percent: 0, error: 'The downloaded installer is gone. Antivirus software may have removed it. Download it again, or get it from its page (What’s new).' })
      if (!await this.host.leave(() => source.install())) return this.set({ phase: 'ready' })
      return this.state
    } catch (error) {
      return this.set({ phase: 'ready', error: explain(error, 'install') })
    }
  }
}
