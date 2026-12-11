/**
 * A slim row above the composer while Foliage's 3D tools download: what, how far
 * (size and percent), Cancel. It blocks nothing; whatever waits for the tools
 * goes on by itself when they're ready ("Ready" shows for a moment). A download
 * that stops says why in plain words, with Try again.
 */
import { useEffect, useRef, useState } from 'react'
import { CircleAlert, RotateCw, X } from 'lucide-react'
import type { BuiltInStatus } from '@shared/blender'
import { Button, Collapse, Icon, IconButton } from '@/components/ui'
import { ConnectionGlyph } from './ConnectionGlyph'
import { useBlenderStatus, useConnectionsStore } from './store'
import { ProgressBar, isGettingBuiltIn, progressText } from './three-d-tools'

type Shown = { kind: 'progress'; builtIn: BuiltInStatus } | { kind: 'failed'; error: string } | { kind: 'ready' }

export function ToolsDownloadRow() {
  const builtIn = useBlenderStatus()?.builtIn
  const act = useConnectionsStore((s) => s.programBuiltIn)
  const load = useConnectionsStore((s) => s.load)
  useEffect(() => { if (!useConnectionsStore.getState().state) void load() }, [load])
  // Only what happened while the app was open: a failure from before stays in Settings.
  const sawRunning = useRef(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [justReady, setJustReady] = useState(false)
  const state = builtIn?.state
  useEffect(() => {
    if (state === 'downloading' || state === 'installing') { sawRunning.current = true; setDismissed(null); return }
    if (state === 'ready' && sawRunning.current) {
      sawRunning.current = false
      setJustReady(true)
      const t = setTimeout(() => setJustReady(false), 4000)
      return () => clearTimeout(t)
    }
    if (state === 'absent') sawRunning.current = false
    return undefined
  }, [state])

  let shown: Shown | null = null
  if (builtIn && isGettingBuiltIn(builtIn)) shown = { kind: 'progress', builtIn }
  else if (builtIn?.state === 'failed' && sawRunning.current && builtIn.error && dismissed !== builtIn.error) shown = { kind: 'failed', error: builtIn.error }
  else if (justReady) shown = { kind: 'ready' }

  return (
    <Collapse open={shown !== null}>
      {shown ? (
        <div className="pb-1.5">
          <div
            data-testid="three-d-tools-download"
            data-kind={shown.kind}
            role="status"
            className="relative flex min-h-8 items-center gap-2 overflow-hidden rounded-md border border-line bg-panel py-1 pr-1 pl-2.5 text-xs"
          >
            {shown.kind === 'failed' ? (
              <Icon icon={CircleAlert} size={13} className="shrink-0 self-start pt-1.5 text-warning" />
            ) : (
              <span className={shown.kind === 'ready' ? 'shrink-0 text-success' : 'shrink-0 text-accent'}><ConnectionGlyph id="blender" size={13} /></span>
            )}
            {shown.kind === 'progress' ? (
              <>
                <span className="min-w-0 truncate text-fg">{shown.builtIn.state === 'installing' ? 'Getting Foliage’s 3D tools ready' : 'Downloading Foliage’s 3D tools'}</span>
                <span className="ml-auto shrink-0 text-fg-subtle tabular-nums">{progressText(shown.builtIn)}</span>
                {shown.builtIn.state === 'downloading' ? (
                  <IconButton label="Cancel the download" icon={X} size="sm" onClick={() => void act('blender', 'cancel')} />
                ) : <span className="w-1" />}
                <ProgressBar builtIn={shown.builtIn} className="absolute inset-x-0 bottom-0 h-0.5 rounded-none bg-transparent" />
              </>
            ) : shown.kind === 'failed' ? (
              <>
                <span className="min-w-0 flex-1 py-0.5">
                  <span className="block text-fg">Foliage’s 3D tools didn’t download.</span>
                  <span className="line-clamp-2 text-2xs text-fg-subtle" title={shown.error}>{shown.error}</span>
                </span>
                <Button size="sm" variant="ghost" icon={RotateCw} onClick={() => void act('blender', 'download')}>Try again</Button>
                <IconButton label="Hide" icon={X} size="sm" onClick={() => setDismissed(builtIn?.error ?? null)} />
              </>
            ) : (
              <span className="min-w-0 truncate py-0.5 text-fg">Foliage’s 3D tools are ready.</span>
            )}
          </div>
        </div>
      ) : null}
    </Collapse>
  )
}
