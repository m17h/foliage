/**
 * The loading box: over the window's content while a project comes in
 * (store/opening.ts), so it is first seen whole, not piece by piece.
 */
import { Appear } from '@/components/ui'
import { openingProgress, useOpening, type Opening } from '@/store/opening'
import { FoliageMark } from './logo/FoliageLogo'

const WORDS: Record<Opening['step'], string> = {
  making: 'Making your project',
  copying: 'Making your own copy',
  opening: 'Opening the project',
  scene: 'Reading the scene',
  objects: 'Loading pictures and models',
  view: 'Getting the view ready',
  done: 'Ready',
}

export function ProjectLoading() {
  const opening = useOpening((s) => s.opening)
  if (!opening) return null
  const progress = openingProgress(opening)
  const counted = opening.step === 'objects' && opening.total > 0
  return (
    <Appear motion="fade" data-testid="project-loading" className="absolute inset-0 z-40 flex items-center justify-center bg-app">
      <div className="flex w-80 flex-col items-center gap-5 rounded-xl border border-line bg-panel px-8 pt-8 pb-7 shadow-dialog" role="status" aria-label={`Opening ${opening.name}`}>
        <FoliageMark size={72} motion="idle" />
        <h2 className="max-w-full truncate text-lg font-semibold text-fg">{opening.name}</h2>
        <div className="flex w-full flex-col gap-2">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            aria-label="Loading"
            className="h-1.5 w-full overflow-hidden rounded-full bg-active"
          >
            {/* Scaled, not sized: it keeps moving while the scene is being built. */}
            <div className="loading-bar h-full w-full origin-left rounded-full bg-accent" style={{ transform: `scaleX(${progress})` }} />
          </div>
          <div className="flex items-baseline justify-between gap-2 text-xs text-fg-subtle">
            <span className="truncate">{WORDS[opening.step]}</span>
            {counted ? <span className="shrink-0 tabular">{opening.done} of {opening.total}</span> : null}
          </div>
        </div>
      </div>
    </Appear>
  )
}
