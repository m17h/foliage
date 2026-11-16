/**
 * The AI's splat tools (the whole area's allotment is 2,500 characters):
 * - `make_splat`: from the project's own content (one call, done), from photos
 *   or a video (trains on this computer: a job) or from a prompt (World Labs,
 *   the user's credits, asks first: a job); `job` follows or stops a job.
 * - `view_splat`: pictures from chosen sides plus size, floor, a top-down map
 *   and a clear place to stand, so the player and props are placed knowingly.
 * - `splat_world`: the Splat worlds operations (make_level, collision, edit,
 *   view_collision), forwarded to their engine method.
 * Placing and changing splats otherwise goes through create_entity /
 * update_entity with the `splat` component; details in engine_reference("splats").
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { SplatJobStatus } from '../../shared/splat/jobs'
import type { EngineInvoker } from './types'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
const vec3 = z.tuple([z.number(), z.number(), z.number()])

const fail = (error: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] })

function jobText(s: SplatJobStatus): Content[] {
  const pct = s.progress !== null ? ` ${Math.round(s.progress * 100)}%` : ''
  const left = s.secondsLeft ? `, about ${Math.max(1, Math.round(s.secondsLeft / 60))} min left` : ''
  const lines = [`Job ${s.id} (${s.kind}, "${s.name}", ${s.by}): ${s.state}${pct}${left}. ${s.step}.`]
  if (s.result) lines.push(`Result: ${s.result.file}${s.result.collider ? ` with collider ${s.result.collider}` : ''}${s.result.entity ? `, placed as object "${s.result.entity}"` : ''}${s.result.count ? `, ${s.result.count.toLocaleString('en-US')} splats` : ''}. Look at it with view_splat.`)
  else if (!['failed', 'cancelled'].includes(s.state)) lines.push('Call make_splat({job}) again in a few minutes to follow it; meanwhile carry on with other work.')
  const q = s.result?.quality
  if (s.kind === 'photos' && s.state === 'done') lines.push('Experimental: right near the photo spots, smeared elsewhere; tell the user, and that importing a splat from a capture app looks better.')
  if (q?.poor) lines.push(`The capture came out POOR (${Math.round(q.needleShare * 100)}% needle splats, ${Math.round(q.fewViewShare * 100)}% seen by fewer than 3 photos): tell the user plainly and suggest more photos with more overlap, sharp and steady, before building on it.`)
  else if (q) lines.push(`Capture check: ${Math.round(q.needleShare * 100)}% needles, ${Math.round(q.fewViewShare * 100)}% seen by fewer than 3 photos; ${q.removed.toLocaleString('en-US')} floaters removed.`)
  if (s.error) lines.push(`Error: ${s.error}`)
  const out: Content[] = [{ type: 'text', text: lines.join('\n') }]
  const m = s.preview ? /^data:(image\/\w+);base64,(.+)$/.exec(s.preview) : null
  if (m) out.push({ type: 'image', mimeType: m[1]!, data: m[2]! })
  return out
}

/** "path@90" -> a picture with a direction. */
function image(spec: string): { path: string; azimuth?: number } {
  const m = /^(.*)@(\d+(?:\.\d+)?)$/.exec(spec)
  return m ? { path: m[1]!, azimuth: Number(m[2]) % 360 } : { path: spec }
}

export function splatTools(invoke: EngineInvoker) {
  const call = invoke as unknown as (method: string, params: unknown) => Promise<unknown>
  return [
    tool('make_splat',
      'Make a Gaussian splat and place it. from: content (objects or the whole scene; one call, with collider), photos (experimental; source: folder or video in the project; trains here, a long job), prompt (World Labs; user\'s credits; prompt and/or images "path@azimuth"). Jobs return an id: make_splat({job}) follows, cancel stops. engine_reference("splats")',
      {
        from: z.enum(['content', 'photos', 'prompt']).optional(),
        objects: z.array(z.string()).optional(),
        source: z.string().optional(),
        prompt: z.string().optional(),
        images: z.array(z.string()).max(8).optional(),
        quality: z.enum(['quick', 'good', 'best']).optional(),
        name: z.string().optional(),
        job: z.string().optional(),
        cancel: z.boolean().optional(),
      },
      async (p) => {
        try {
          if (p.job) {
            if (p.cancel) return { content: jobText(await call('splat.job.cancel', { job: p.job }) as SplatJobStatus) }
            const r = await call('splat.job.status', { job: p.job }) as { jobs: SplatJobStatus[] }
            return { content: jobText(r.jobs[0]!) }
          }
          if (!p.from) return fail('Say from: "content", "photos" or "prompt" (or give a job id).')
          if (p.from === 'content') {
            const r = await call('splat.make', { objects: p.objects, quality: p.quality, name: p.name }) as Record<string, unknown>
            const view = await call('splat.view', { entity: r.entity, views: ['corner', 'top'] }).catch(() => null) as { summary: string; sheet: { base64: string; mimeType: string } } | null
            const text = `Made ${r.file} (${Number(r.count).toLocaleString('en-US')} splats, ${r.views} views, ${r.seconds} s)${r.collider ? ` and ${r.collider}` : ''}; placed as "${r.entity}"${(r.turnedOff as string[]).length ? `; the originals (${(r.turnedOff as string[]).join(', ')}) are turned off` : ''}.`
            return { content: [{ type: 'text' as const, text: view ? `${text}\n${view.summary}` : text }, ...(view ? [{ type: 'image' as const, data: view.sheet.base64, mimeType: view.sheet.mimeType }] : [])] }
          }
          const s = await call('splat.job.start', { kind: p.from, source: p.source, prompt: p.prompt, images: p.images?.map(image), quality: p.quality, name: p.name }) as SplatJobStatus
          return { content: jobText(s) }
        } catch (error) { return fail(error) }
      }),
    tool('view_splat',
      'See a splat: pictures from chosen sides plus size, floor height, a top-down map and a clear place to stand. Use before placing a player or props.',
      {
        entity: z.string().optional(),
        file: z.string().optional(),
        views: z.array(z.union([z.enum(['front', 'back', 'left', 'right', 'top', 'corner']), z.object({ from: vec3, at: vec3.optional() })])).max(6).optional(),
      },
      async (p) => {
        try {
          const r = await call('splat.view', p) as { summary: string; sheet: { base64: string; mimeType: string } }
          return { content: [{ type: 'text' as const, text: r.summary }, { type: 'image' as const, data: r.sheet.base64, mimeType: r.sheet.mimeType }] }
        } catch (error) { return fail(error) }
      }),
    tool('splat_world',
      'Make a splat playable: make_level (clean, straighten, size, collision, player start, light in one call), collision, edit, info, view (collision picture), straighten, size. options: engine_reference("splats")',
      {
        entity: z.string(),
        action: z.enum(['make_level', 'collision', 'edit', 'info', 'view', 'straighten', 'size']),
        options: z.record(z.string(), z.unknown()).optional(),
      },
      async (p) => {
        try {
          // An object's name works too (the id is in make_splat's answer, but people say names).
          const d = await call('scene.describe', {}).catch(() => null) as { entities?: { id: string; name: string }[] } | null
          const entity = d?.entities?.some((e) => e.id === p.entity) ? p.entity : d?.entities?.find((e) => e.name === p.entity)?.id ?? p.entity
          const r = await call('splat.world', { ...(p.options ?? {}), entity, action: p.action }) as { summary: string; picture?: { base64: string; mimeType: string } }
          const content: Content[] = [{ type: 'text', text: r.summary }]
          if (r.picture) content.push({ type: 'image', data: r.picture.base64, mimeType: r.picture.mimeType })
          return { content }
        } catch (error) { return fail(error) }
      }),
  ]
}

export function splatToolLabels(p: Record<string, unknown>): Record<string, string> {
  const from = typeof p.from === 'string' ? p.from : ''
  return {
    make_splat: p.job ? `${p.cancel ? 'Stop' : 'Follow'} splat job ${String(p.job).slice(0, 20)}` : from === 'content' ? 'Turn into a splat' : from === 'photos' ? 'Splat from photos' : from === 'prompt' ? 'World from a prompt (World Labs)' : 'Make a splat',
    view_splat: `Look at splat ${JSON.stringify(typeof p.entity === 'string' ? p.entity : typeof p.file === 'string' ? p.file : '')}`,
    splat_world: `Splat world: ${typeof p.action === 'string' ? p.action.replace('_', ' ') : ''}`,
  }
}
