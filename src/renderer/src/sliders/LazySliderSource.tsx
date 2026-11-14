/**
 * `SliderSource` for modules that are also imported where there is no editor
 * (unit tests of the inspector's helpers): the sliders store (and with it the
 * IPC bridge) loads on first render instead of at import. Until then the
 * setting shows as it is.
 */
import { lazy, Suspense, type ComponentProps } from 'react'
import { cn } from '@/lib/cn'

const Source = lazy(() => import('./MakeSlider').then((m) => ({ default: m.SliderSource })))

export function LazySliderSource(props: ComponentProps<typeof Source>) {
  return (
    <Suspense fallback={<div className={cn('flex min-w-0 flex-1', props.className)}>{props.children}</div>}>
      <Source {...props} />
    </Suspense>
  )
}
