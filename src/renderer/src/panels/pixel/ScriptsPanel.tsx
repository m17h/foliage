/**
 * Paint scripts the AI saved with the document, as a quiet list: which
 * layers they drew, run again, or ask the AI to change one. The code stays
 * out of sight unless asked for.
 */
import { useState } from 'react'
import { Code, Play, WandSparkles } from 'lucide-react'
import { Button, Section, Tooltip, toast } from '@/components/ui'
import { handOff as draftAgentRequest } from './handoff'
import { runPixelScript } from '@/store/pixel-script'
import { friendlyError } from './actions'
import { useDocField } from './hooks'

export function ScriptsPanel({ path }: { path: string }) {
  const scripts = useDocField(path, (d) => d.scripts) ?? []
  const layers = useDocField(path, (d) => d.layers) ?? []
  const [showing, setShowing] = useState<string | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  if (!scripts.length) return null
  return (
    <Section title="Made by the AI" icon={Code} storageKey="pixel.scripts" defaultOpen={false} contentClassName="flex flex-col gap-1.5 px-3 pb-3">
      <p className="text-2xs text-fg-subtle">Layers the AI drew from a script. Running it again redraws them (one undo step).</p>
      {scripts.map((s) => {
        const names = s.layers.map((id) => layers.find((l) => l.id === id)?.name).filter(Boolean)
        return (
          <div key={s.id} className="flex flex-col gap-1 rounded-md border border-line bg-raised p-2">
            <p className="truncate text-xs text-fg">{s.name}</p>
            <p className="text-2xs text-fg-subtle">Drawn by the AI from a script{names.length ? ` · ${names.join(', ')}` : ''}</p>
            <div className="flex gap-1">
              <Tooltip content="Runs the script again on this document">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Play}
                  loading={running === s.id}
                  onClick={async () => {
                    setRunning(s.id)
                    try {
                      await runPixelScript(path, { script: s.id, source_: 'user' })
                    } catch (err) {
                      toast.error('The script didn’t run', { description: friendlyError(err) })
                    } finally {
                      setRunning(null)
                    }
                  }}
                >
                  Re-run
                </Button>
              </Tooltip>
              <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => draftAgentRequest(`In ${path}, change the paint script “${s.name}” (${s.id}) that drew ${names.length ? names.map((n) => `“${n}”`).join(', ') : 'part of the picture'}: `)}>
                Ask AI to change
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowing(showing === s.id ? null : s.id)}>
                {showing === s.id ? 'Hide code' : 'Code'}
              </Button>
            </div>
            {showing === s.id ? <pre className="selectable max-h-48 overflow-auto rounded-sm bg-app p-1.5 font-mono text-2xs text-fg-muted">{s.source}</pre> : null}
          </div>
        )
      })}
    </Section>
  )
}
