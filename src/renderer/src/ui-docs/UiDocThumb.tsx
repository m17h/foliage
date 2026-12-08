/**
 * A UI document's picture in Assets: the screen drawn small by the game's own
 * renderer (sample values, the project's look), so a menu, a shop or a HUD
 * panel is known at a glance. Drawn once at 480 × 270 and scaled down; it
 * follows the document when it changes.
 */
import { useEffect, useRef } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { styleFromParams } from '@runtime/gameplay/ui-style'
import { UiDocView, type RenderHost } from '@runtime/ui-doc/render'
import { sampleKeys, sampleReader } from '@runtime/ui-doc/read'
import { projectFileUrl } from '@/lib/project-files'
import { loadUiDoc, useUiDocs } from './store'
import { docLook, sceneInputs } from './ui-edit'

const W = 480
const H = 270
const CONTROLS = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
]

export function UiDocThumb({ path, box }: { path: string; box: number }) {
  const host = useRef<HTMLDivElement>(null)
  const doc = useUiDocs((s) => s.docs[path]?.doc ?? null)
  const loaded = useUiDocs((s) => !!s.docs[path]?.loaded)
  useEffect(() => {
    if (!loaded) void loadUiDoc(path)
  }, [path, loaded])
  useEffect(() => {
    const el = host.current
    if (!el || !doc) return
    const inputs = sceneInputs()
    const render: RenderHost = {
      look: docLook(doc, inputs) as RenderHost['look'],
      style: styleFromParams(inputs.style ?? {}),
      read: sampleReader(doc.sample ?? {}, inputs.projectName),
      url: (p) => projectFileUrl(p),
      run: () => {},
      keys: sampleKeys,
      howToPlay: () => ({ controls: CONTROLS }),
      widget: () => null,
    }
    const view = new UiDocView(el, path, doc, render, { animate: false, preview: true, size: { width: W, height: H } })
    return () => view.dispose()
  }, [doc, path])
  const scale = box / W
  if (!doc) {
    return (
      <span className="flex items-center justify-center rounded-md bg-raised" style={{ width: box, height: box }}>
        <LayoutTemplate size={Math.max(12, Math.round(box * 0.3))} strokeWidth={1.5} aria-hidden className="text-fg-subtle" />
      </span>
    )
  }
  return (
    <span className="relative flex items-center justify-center overflow-hidden rounded-md bg-[#2a2440]" style={{ width: box, height: box }} data-testid="ui-doc-thumb">
      <span className="pointer-events-none relative shrink-0 overflow-hidden" style={{ width: W * scale, height: H * scale }}>
        <span ref={host} aria-hidden className="absolute top-0 left-0 isolate block origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }} />
      </span>
    </span>
  )
}
