/** A comparison is a pair of pictures. The game is already back to the
 * original when these arrive. Only the explicit save edits the document. */
import { useEffect, useState } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { patchEnvironment } from '@shared/look/patch'
import { DEFAULT_QUALITY } from '@shared/look/schema'
import { compareAdvice, performanceDraft, QUALITY_METHOD, type QualityComparison, type QualitySample } from '@shared/performance-help'
import type { GameStats } from '@shared/play'
import { Button, Dialog, DialogContent, Spinner, toast } from '@/components/ui'
import { compareGameQuality, playRunToken } from '@/play/controller'
import { pauseEditStore, usePauseEdit } from '@/play/edit/store'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { playStore, usePlayStore } from '@/store/play'
import { sceneStore, useSceneStore } from '@/store/scene'

function request(stats: GameStats) {
  return { stats, token: playRunToken(), doc: sceneStore.getState().doc, result: compareGameQuality() }
}

function Picture({ sample, label }: { sample: QualitySample; label: string }) {
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-medium">{label} · {sample.quality}</span>
        <span className="tabular text-fg-muted">{sample.ms.toFixed(1)} ms</span>
      </figcaption>
      <img src={'data:image/jpeg;base64,' + sample.image} alt={label + ' at ' + sample.quality + ' quality'}
        className="h-[min(36vh,19rem)] w-full rounded-md bg-app object-contain" />
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-fg-muted tabular">
        <span>{sample.pixels.join(' × ')} px</span>
        <span>{sample.min.toFixed(1)}–{sample.max.toFixed(1)} ms</span>
      </div>
    </figure>
  )
}

export default function QualityDialog({ stats, close }: { stats: GameStats; close: () => void }) {
  const [sample, setSample] = useState<ReturnType<typeof request> | null>(null)
  const [pair, setPair] = useState<QualityComparison | null>(null)
  const [pending, setPending] = useState(true)
  const doc = useSceneStore((s) => s.doc)
  const gameScene = usePauseEdit((s) => s.gameScene)
  const quality = usePlayStore((s) => s.stats?.breakdown?.quality)
  useEffect(() => {
    // Start once, after mounting. The dev build replays mount effects.
    if (!sample) {
      let here = true
      queueMicrotask(() => { if (here) setSample(request(stats)) })
      return () => { here = false }
    }
    let live = true
    void sample.result.then((value) => {
      if (!live) return
      setPair(value)
      setPending(false)
    })
    return () => { live = false }
  }, [sample, stats])

  const why = () => {
    if (!sample || !pair || !doc || playRunToken() !== sample.token || sceneStore.getState().doc !== sample.doc || doc !== sample.doc ||
      gameScene !== pair.scene || pauseEditStore.getState().gameScene !== pair.scene || sceneStore.getState().path !== pair.scene) {
      return 'The scene changed or another scene is open. Compare again with the playing scene open.'
    }
    if (pair.overridden) return 'Game code controls quality in this scene. Ask AI to check the game settings.'
    if ((doc.environment.quality ?? DEFAULT_QUALITY) !== pair.before.quality || quality !== pair.before.quality ||
        playStore.getState().stats?.breakdown?.quality !== pair.before.quality) {
      return 'The game and editor have different settings. Restart Play before comparing again.'
    }
    return null
  }
  const reason = pair ? why() : null
  const advice = pair && compareAdvice(pair)
  const keep = () => {
    if (!pair || why()) return
    sceneStore.getState().commit('Change picture quality', (d) => patchEnvironment(d, { quality: pair.after.quality }))
    close()
    toast.success('Scene quality saved for the next Play. Undo to restore it.')
  }
  const ask = () => {
    close()
    draftAgentRequest(performanceDraft(sample?.stats ?? stats, pair ?? undefined))
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent data-testid="quality-dialog" size="lg" title="Compare picture quality"
        description="One view at two settings. Your original is still in use."
        footer={<>
          <Button className="mr-auto" icon={Sparkles} onClick={ask}>Ask AI</Button>
          <Button disabled={pending} icon={RefreshCw} onClick={() => {
            setPending(true)
            setPair(null)
            setSample(request(playStore.getState().stats ?? stats))
          }}>Try again</Button>
          <Button data-testid="quality-cancel" onClick={close}>Cancel</Button>
          {pair && <Button data-testid="quality-keep" disabled={!!reason || pending} variant="primary" onClick={keep}>Use {pair.after.quality} next Play</Button>}
        </>}>
        {pending ? <div className="flex h-48 items-center justify-center"><Spinner label="Comparing the same view" /></div>
          : pair && advice ? (
            <div className="ui-swap flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Picture label="Original" sample={pair.before} />
                <Picture label="Preview" sample={pair.after} />
              </div>
              <div className="flex flex-col gap-1 rounded-md border border-line bg-panel p-3">
                <p className="font-medium">{advice.title}</p>
                <p className="text-sm text-fg-muted">{advice.detail}</p>
                <p className="text-xs text-fg-subtle">{QUALITY_METHOD}</p>
              </div>
              {reason && <p role="alert" className="text-sm text-warning">{reason}</p>}
            </div>
          ) : <p role="alert" className="py-4 text-fg-muted">Couldn’t compare this view. Try again with the camera still, outside a Play check and above low quality.</p>}
      </DialogContent>
    </Dialog>
  )
}
