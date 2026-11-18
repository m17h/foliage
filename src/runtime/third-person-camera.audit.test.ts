/**
 * Benchmark audit for the third-person camera (opt-in, not part of the suite's checks):
 * loads real projects from disk, plays input scripts and counts bad camera frames.
 *
 *   CAMERA_AUDIT=<config.json> [CAMERA_AUDIT_OUT=<report.json>] npx vitest run src/runtime/third-person-camera.audit.test.ts
 *
 * The config is a list of `{ "name", "dir", "scene"?, "script": <steps or a path to a JSON file>, "at"?: [x, y, z] }`;
 * `at` puts the character somewhere first (a corner, a forest) before the script plays.
 */
import { it } from 'vitest'
import { Vector3 } from 'three'
import { validateScene } from '@shared/scene'
import { createTestGame } from './testing'
import { RuntimeObjects } from './objects'
import { CameraWatch, playScript, type ScriptStep } from './testing-camera'

interface NodeFs {
  readFileSync(path: string): Uint8Array
  readdirSync(path: string): string[]
  statSync(path: string): { isDirectory(): boolean }
  writeFileSync(path: string, data: string): void
  existsSync(path: string): boolean
}
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const config = env.CAMERA_AUDIT

interface Entry {
  name: string
  dir: string
  scene?: string
  script: ScriptStep[] | string
  at?: [number, number, number]
  yaw?: number
}

it.skipIf(!config)('third-person camera audit', async () => {
  const fs = (await import(/* @vite-ignore */ 'node:fs' as string)) as NodeFs
  const text = (p: string) => new TextDecoder().decode(fs.readFileSync(p))
  const entries = JSON.parse(text(config!)) as Entry[]
  const results: Record<string, unknown> = {}
  const random = Math.random
  for (const entry of entries) {
    // The same dice for every run of a game (enemies wander at random): old and new cameras play the same game.
    let seed = 12345
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    const files = new Map<string, Uint8Array>()
    const walk = (d: string) => {
      for (const n of fs.readdirSync(d ? `${entry.dir}/${d}` : entry.dir)) {
        const p = d ? `${d}/${n}` : n
        if (n === 'node_modules' || n.startsWith('.')) continue
        if (fs.statSync(`${entry.dir}/${p}`).isDirectory()) walk(p)
        else files.set(p, fs.readFileSync(`${entry.dir}/${p}`))
      }
    }
    walk('')
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (url: string) => {
      const b = files.get(String(url).split('?')[0]!)
      return b ? new Response(new Blob([b as BlobPart])) : new Response('', { status: 404 })
    }) as typeof fetch
    const objects = new RuntimeObjects((p) => p, () => {})
    const scenePath = entry.scene ?? 'scenes/main.scene.json'
    const parsed = validateScene(JSON.parse(new TextDecoder().decode(files.get(scenePath)!)))
    if (!parsed.ok) throw new Error(`${entry.name}: ${parsed.error}`)
    const doc = await objects.expandScene(parsed.doc)
    globalThis.fetch = realFetch
    const modelIO = {
      async fetchBinary(url: string) {
        const b = files.get(url.split('?')[0]!)
        if (!b) throw new Error('file not found')
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
      },
    }
    // CAMERA_AUDIT_BEHAVIOR: another ThirdPersonCamera to compare with (an older copy), as a project behavior.
    const other = env.CAMERA_AUDIT_BEHAVIOR
    const modules = other ? [{ path: 'behaviors/ThirdPersonCamera.ts', exports: (await import(/* @vite-ignore */ other)) as Record<string, unknown> }] : []
    const t = await createTestGame(doc, modules, { modelIO, files })
    // Effects (footstep dust, sparks) are not part of test games: every call does nothing.
    const quiet: object = new Proxy(() => quiet, { get: () => quiet, apply: () => quiet })
    Object.defineProperty(t.game, 'effects', { value: quiet, configurable: true })
    const controls = files.get('controls.json')
    if (controls) t.input.setControlsFrom(JSON.parse(new TextDecoder().decode(controls)))
    const cameraEntity = t.world.cameraEntities.find((e) => e.behaviors.includes('ThirdPersonCamera'))
    const hero = t.game.findByBehavior('ThirdPersonCharacter')[0] ?? t.game.findByTag('player')[0]
    if (!cameraEntity || !hero) {
      results[entry.name] = { error: 'no third-person camera or character' }
      t.dispose()
      continue
    }
    t.step(2)
    if (entry.at) {
      hero.position.set(...entry.at)
      if (entry.yaw !== undefined) hero.rotation.set(0, (entry.yaw * Math.PI) / 180, 0)
    }
    t.step(10)
    const watch = new CameraWatch(t, cameraEntity, hero)
    const script = typeof entry.script === 'string' ? (JSON.parse(text(entry.script)) as ScriptStep[]) : entry.script
    playScript(t, script, () => watch.sample())
    if (t.errors.length) console.log(`${entry.name}: errors ${JSON.stringify(t.errors.slice(0, 3))}`)
    const report = watch.report()
    results[entry.name] = report
    // CAMERA_AUDIT_TRACE=<folder>: every frame of every run, as CSV (time, distance, hidden...).
    if (env.CAMERA_AUDIT_TRACE) {
      const rows = watch.frames.map((f) => [f.t.toFixed(3), f.distance.toFixed(3), f.camera.x.toFixed(2), f.camera.y.toFixed(2), f.camera.z.toFixed(2), f.hero.x.toFixed(2), f.hero.z.toFixed(2), f.inSolid ? 1 : 0, f.inDrawn ?? '', f.hidden ?? ''].join(','))
      fs.writeFileSync(`${env.CAMERA_AUDIT_TRACE}/${entry.name.replace(/[^a-z0-9]+/gi, '-')}.csv`, `t,distance,cx,cy,cz,hx,hz,inSolid,inDrawn,hidden\n${rows.join('\n')}`)
    }
    const end = hero.getWorldPosition(new Vector3())
    console.log(`${entry.name}: ${JSON.stringify({ ...report, notes: undefined })}\n  end hero (${end.x.toFixed(1)}, ${end.y.toFixed(1)}, ${end.z.toFixed(1)})\n  ${report.notes.join('\n  ')}`)
    t.dispose()
  }
  Math.random = random
  if (env.CAMERA_AUDIT_OUT) fs.writeFileSync(env.CAMERA_AUDIT_OUT, JSON.stringify(results, null, 2))
}, 1_800_000)
