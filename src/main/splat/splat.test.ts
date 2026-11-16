import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeZip, encodePng } from '../connections/fake/encode'
import { readSplat } from '../../shared/splat/io'
import { BRUSH } from './trainers/brush'
import { colmapArgs, parseColmapLine, parseColmapProbe } from './trainers/colmap'
import { MANAGED_TOOLS, installManaged, managedState, removeManaged, type Fetcher } from './managed'
import { SplatJobs, inspectSource, type SplatJobDeps } from './jobs'
import { fakeSpawn } from './fake/fake-tools'
import { createFakeMarble } from './fake/marble-fake'
import { errorFor, generateBody, marbleGenerator, spzForQuality, worldPrompt } from './worlds/marble'
import { splatVerdict } from './consent'
import type { SplatJobStatus } from '../../shared/splat/jobs'

const HELP_030 = `Brush - universal splats
Usage: brush_app.exe [OPTIONS] [PATH_OR_URL]
      --total-steps <TOTAL_STEPS>
      --max-splats <MAX_SPLATS>
      --sh-degree <SH_DEGREE>
      --max-resolution <MAX_RESOLUTION>
      --eval-split-every <EVAL_SPLIT_EVERY>
      --eval-save-to-disk
      --export-every <EXPORT_EVERY>
      --export-path <EXPORT_PATH>
      --export-name <EXPORT_NAME>`

describe('Brush adapter', () => {
  it('reads its help and version (0.3.0 as measured)', () => {
    const p = BRUSH.parseProbe(`brush-cli 0.3.0\n${HELP_030}`, '')!
    expect(p.version).toBe('0.3.0')
    expect(p.flags.steps).toBe('--total-steps')
    expect(p.flags.exportEvery && p.flags.maxSplats && p.flags.shDegree).toBe(true)
    expect(BRUSH.parseProbe(HELP_030.replace('--total-steps', '--total-train-iters'), '')!.flags.steps).toBe('--total-train-iters')
    expect(BRUSH.parseProbe('Blender 4.5.3', '')).toBeNull()
  })

  it('builds its command line', () => {
    const flags = BRUSH.parseProbe(HELP_030, '')!.flags
    const args = BRUSH.buildArgs({ dataset: 'D:/ds', outputDir: 'D:/out', steps: 20000, maxSplats: 3_000_000, shDegree: 3, maxResolution: 1600, previews: 4 }, flags)
    expect(args).toEqual(['D:/ds', '--total-steps', '20000', '--max-splats', '3000000', '--sh-degree', '3', '--max-resolution', '1600', '--export-every', '5000', '--export-path', 'D:/out', '--export-name', 'export_{iter}.ply'])
  })

  it('reads progress from its log lines', () => {
    expect(BRUSH.parseLine('[2026-11-16T03:17:07Z INFO  brush_train::train] Refine iter 2801, 50081 splats', 3000)).toEqual({ step: 2801, splats: 50081 })
    expect(BRUSH.parseLine('Eval iter 1000: PSNR 25.3, ssim 0.81', 3000)).toEqual({ step: 1000, psnr: 25.3, ssim: 0.81 })
    expect(BRUSH.parseLine('\x1b[32m 1200/3000 Steps\x1b[0m', 3000)).toEqual({ step: 1200 })
    expect(BRUSH.parseLine('Error: Failed to load format.', 3000)).toEqual({ problem: 'Error: Failed to load format.' })
    expect(BRUSH.parseLine('naga::front resolving', 3000)).toBeNull()
    expect(BRUSH.exportStep('export_7000.ply')).toBe(7000)
    expect(BRUSH.exportStep('init.ply')).toBeNull()
  })
})

describe('COLMAP', () => {
  it('builds the one-command reconstruction', () => {
    expect(colmapArgs({ workspace: 'W', images: 'W/images', video: true, quality: 'medium', gpu: false })).toEqual([
      'automatic_reconstructor', '--workspace_path', 'W', '--image_path', 'W/images', '--data_type', 'video', '--quality', 'medium', '--sparse', '1', '--dense', '0', '--single_camera', '1', '--use_gpu', '0',
    ])
  })
  it('reads its 4.2.1 progress lines', () => {
    expect(parseColmapLine('I20261115 22:19:27.921036 19012 feature_extraction.cc:270] Processed file [12/41]', 41)?.fraction).toBeCloseTo((0.3 * 12) / 41)
    expect(parseColmapLine('I20261115 incremental_pipeline.cc:620] Registering image #9 (num_reg_frames=20)', 40)?.step).toBe('Placing cameras: 20 of 40 photos')
    expect(parseColmapLine('Registering image #9 (20)', 40)?.fraction).toBeCloseTo(0.8)
    expect(parseColmapProbe('COLMAP 4.2.1 -- Structure-from-Motion and Multi-View Stereo', '')?.version).toBe('4.2.1')
  })
})

describe('managed tools', () => {
  let root: string
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'foliage-managed-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  const zipWith = () => encodeZip([{ path: 'brush-app/brush_app.exe', data: Buffer.from('not really a program') }, { path: 'brush-app/LICENSE', data: Buffer.from('Apache License 2.0') }])
  const fetcherFor = (bytes: Buffer): Fetcher => async () => ({ ok: true, status: 200, headers: { get: () => null }, body: null, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer })
  const pin = (bytes: Buffer) => {
    const tool = MANAGED_TOOLS.brush
    const key = `${process.platform}-${process.arch}` as keyof typeof tool.releases
    const saved = tool.releases[key]
    tool.releases[key] = { url: 'https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/test.zip', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, archive: 'zip', executable: 'brush_app.exe' }
    return () => { tool.releases[key] = saved }
  }

  it('installs only what matches the recorded checksum, into its own folder', async () => {
    const zip = zipWith()
    const restore = pin(zip)
    try {
      const steps: string[] = []
      const state = await installManaged(root, 'brush', fetcherFor(zip), (s) => steps.push(s))
      expect(state.installed).toBe(true)
      expect(state.path).toBe(join(root, 'tools', 'brush', MANAGED_TOOLS.brush.version, 'brush_app.exe'))
      expect(await readFile(join(root, 'tools', 'brush', MANAGED_TOOLS.brush.version, 'LICENSE'), 'utf8')).toContain('Apache')
      expect(steps[steps.length - 1]).toBe('Ready')
      await removeManaged(root, 'brush')
      expect((await managedState(root, 'brush')).installed).toBe(false)
    } finally { restore() }
  })

  it('refuses a download that does not match, and leaves nothing behind', async () => {
    const restore = pin(zipWith())
    try {
      const tampered = zipWith()
      const at = tampered.length - 30
      tampered[at] = tampered[at]! ^ 0xff
      await expect(installManaged(root, 'brush', fetcherFor(tampered), () => undefined)).rejects.toThrow(/did not match its recorded checksum/)
      expect(await readdir(join(root, 'tools', 'brush')).catch(() => [])).toEqual([])
      expect((await managedState(root, 'brush')).installed).toBe(false)
    } finally { restore() }
  })

  it('pins official HTTPS release URLs with SHA-256 for every platform', () => {
    for (const tool of Object.values(MANAGED_TOOLS)) {
      for (const r of Object.values(tool.releases)) {
        expect(r!.url).toMatch(/^https:\/\/github\.com\/(ArthurBrussee\/brush|colmap\/colmap)\/releases\/download\//)
        expect(r!.sha256).toMatch(/^[0-9a-f]{64}$/)
      }
    }
  })
})

describe('splat jobs (with the fakes)', () => {
  let root: string, project: string
  const statuses: SplatJobStatus[] = []
  const placed: unknown[] = []
  const deps = (over: Partial<SplatJobDeps> = {}): SplatJobDeps => ({
    root, projectDir: () => project,
    brush: async () => ({ path: 'fake-brush', version: '0.3.0' }),
    colmap: async () => ({ path: 'fake-colmap', version: '4.2.1' }),
    worlds: async () => null,
    quality: async () => 'medium',
    place: async (p) => { placed.push(p); return 'e_splat' },
    frames: async () => ({ frames: [], width: 0, height: 0, seconds: 0 }),
    emit: (s) => statuses.push(s),
    spawnFn: fakeSpawn({ tick: 1 }),
    ...over,
  })
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'foliage-jobs-'))
    project = join(root, 'project')
    await mkdir(join(project, 'photos'), { recursive: true })
    statuses.length = 0
    placed.length = 0
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  const until = async (jobs: SplatJobs, id: string) => {
    for (let i = 0; i < 500; i++) {
      const s = jobs.get(id)!
      if (['done', 'failed', 'cancelled'].includes(s.state)) return s
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('job did not finish')
  }

  it('photos: COLMAP, then Brush, then the splat saved and placed', async () => {
    for (let i = 0; i < 24; i++) await writeFile(join(project, 'photos', `p${i}.png`), encodePng(4, 4, () => [i * 10, 80, 120, 255]))
    expect((await inspectSource(join(project, 'photos'))).photos).toBe(24)
    const jobs = new SplatJobs(deps())
    const started = await jobs.start({ kind: 'photos', source: 'photos', quality: 'quick' })
    const done = await until(jobs, started.id)
    expect(done.error).toBeNull()
    expect(done.state).toBe('done')
    expect(done.result?.file).toBe('assets/splats/photos.spz')
    expect(readSplat(new Uint8Array(await readFile(join(project, 'assets/splats/photos.spz'))), 'photos.spz').count).toBeGreaterThan(100)
    expect(placed).toEqual([expect.objectContaining({ file: 'assets/splats/photos.spz', up: '-y' })])
    expect(statuses.some((s) => s.state === 'finding-cameras')).toBe(true)
    expect(statuses.some((s) => s.state === 'training' && (s.progress ?? 0) > 0.3)).toBe(true)
    // The job folder is cleaned up (just after the job says done).
    let gone = false
    for (let i = 0; i < 100 && !gone; i++) { gone = !(await stat(join(root, 'splat-jobs', started.id)).catch(() => null)); await new Promise((r) => setTimeout(r, 10)) }
    expect(gone).toBe(true)
  })

  it('says plainly what is missing', async () => {
    for (let i = 0; i < 24; i++) await writeFile(join(project, 'photos', `p${i}.png`), Buffer.from('x'))
    await expect(new SplatJobs(deps({ brush: async () => null })).start({ kind: 'photos', source: 'photos' })).rejects.toThrow(/Brush/)
    await expect(new SplatJobs(deps({ colmap: async () => null })).start({ kind: 'photos', source: 'photos' })).rejects.toThrow(/COLMAP/)
    await expect(new SplatJobs(deps()).start({ kind: 'prompt', prompt: 'a castle' })).rejects.toThrow(/connect it in Settings/)
  })

  it('a trainer failure ends the job with its message', async () => {
    for (let i = 0; i < 24; i++) await writeFile(join(project, 'photos', `p${i}.png`), Buffer.from('x'))
    await mkdir(join(project, 'photos', 'sparse', '0'), { recursive: true })
    await writeFile(join(project, 'photos', 'sparse', '0', 'images.bin'), 'x')
    const jobs = new SplatJobs(deps({ spawnFn: fakeSpawn({ tick: 1, failWith: 'Failed to load format.' }) }))
    const s = await until(jobs, (await jobs.start({ kind: 'photos', source: 'photos' })).id)
    expect(s.state).toBe('failed')
    expect(s.error).toMatch(/Failed to load format/)
  })

  it('prompt: World Labs (fake) world saved with its collider and placed y-down', async () => {
    const fake = createFakeMarble({ pollsUntilDone: 2 })
    const jobs = new SplatJobs(deps({ worlds: async () => ({ generator: marbleGenerator(fake.fetch), key: 'fake-wl-test' }) }))
    jobs.pollMs = 5
    const s = await until(jobs, (await jobs.start({ kind: 'prompt', prompt: 'rolling green hills', name: 'Hills' })).id)
    expect(s.error).toBeNull()
    expect(s.result?.file).toBe('assets/splats/hills.spz')
    expect(s.result?.collider).toBe('assets/splats/hills.collider.glb')
    expect((await stat(join(project, 'assets/splats/hills.collider.glb'))).size).toBeGreaterThan(100)
    expect(placed[0]).toEqual(expect.objectContaining({ up: '-y', followMood: true }))
    const generate = fake.requests.find((r) => r.url.endsWith(':generate'))!
    expect(generate.body).toEqual({ display_name: 'Hills', model: 'marble-1.1', world_prompt: { type: 'text', text_prompt: 'rolling green hills' } })
    // The key never leaves except in the header, masked in the fake's log.
    expect(JSON.stringify(fake.requests)).not.toContain('fake-wl-test')
  })
})

describe('World Labs requests', () => {
  it('builds every kind of world prompt', () => {
    expect(worldPrompt({ name: 'a', text: 'hi' }, [])).toEqual({ type: 'text', text_prompt: 'hi' })
    expect(worldPrompt({ name: 'a', images: [{ bytes: new Uint8Array(), name: 'p.jpg' }], panorama: true }, ['m1'])).toEqual({ type: 'image', image_prompt: { source: 'media_asset', media_asset_id: 'm1' }, is_pano: true })
    expect(worldPrompt({ name: 'a', text: 'x', images: [{ bytes: new Uint8Array(), name: 'a.jpg', azimuth: 0 }, { bytes: new Uint8Array(), name: 'b.jpg', azimuth: 180 }] }, ['m1', 'm2'])).toEqual({
      type: 'multi-image', text_prompt: 'x',
      multi_image_prompt: [{ azimuth: 0, content: { source: 'media_asset', media_asset_id: 'm1' } }, { azimuth: 180, content: { source: 'media_asset', media_asset_id: 'm2' } }],
    })
    expect(generateBody({ name: 'w', text: 't', plus: true }, []).model).toBe('marble-1.1-plus')
    expect(() => worldPrompt({ name: 'a' }, [])).toThrow()
  })

  it('turns service errors into plain messages', async () => {
    const res = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) })
    expect((await errorFor(res(401, { detail: 'bad key' }), 'x')).rejected).toBe(true)
    expect((await errorFor(res(402, {}), 'x')).message).toMatch(/no credits/)
    expect((await errorFor(res(429, {}), 'x')).message).toMatch(/busy/)
    expect((await errorFor(res(503, {}), 'x')).message).toMatch(/its side/)
    expect((await errorFor(res(400, { detail: 'world_prompt is required' }), 'start the world')).message).toContain('world_prompt is required')
  })

  it('checks keys without spending, and picks the splat size by Quality', async () => {
    const fake = createFakeMarble()
    expect(await marbleGenerator(fake.fetch).check('fake-wl-ok')).toEqual({ ok: true })
    expect(await marbleGenerator(fake.fetch).check('wrong')).toEqual(expect.objectContaining({ ok: false, rejected: true }))
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true)
    const spz = { '100k': 'a', '500k': 'b', full_res: 'c' }
    expect([spzForQuality(spz, 'low'), spzForQuality(spz, 'medium'), spzForQuality(spz, 'high')]).toEqual(['a', 'b', 'c'])
  })

  it('refuses downloads from untrusted links', async () => {
    await expect(marbleGenerator(createFakeMarble().fetch).download('http://evil.example/x.spz')).rejects.toThrow(/does not trust/)
  })

  it('asks before spending credits', () => {
    const ask = { askBeforeSpending: true }, dont = { askBeforeSpending: false }
    expect(splatVerdict('mcp__engine__make_splat', { from: 'prompt', prompt: 'a' }, 'auto', ask)?.action).toBe('ask')
    expect(splatVerdict('mcp__engine__make_splat', { from: 'prompt' }, 'auto', dont)?.action).toBe('allow')
    expect(splatVerdict('mcp__engine__make_splat', { from: 'prompt' }, 'ask', dont)?.action).toBe('ask')
    expect(splatVerdict('mcp__engine__make_splat', { from: 'photos' }, 'ask', ask)).toBeNull()
    expect(splatVerdict('mcp__engine__view_splat', {}, 'ask', ask)).toBeNull()
  })
})
