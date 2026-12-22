import { describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, type Material, type Object3D, type WebGLRenderer } from 'three'
import { compileObjects, ProgramGate, programSignature } from './warmup'

/** A renderer as three draws: a program per material (and shadow), made on first use, which waits when it is not ready. */
function fake() {
  const drawn: string[] = []
  const waited: string[] = []
  const ready = new Set<string>()
  const programs: { name: string; getUniforms(): unknown; isReady(): boolean }[] = []
  const program = (name: string) => {
    let p = programs.find((x) => x.name === name)
    if (!p) {
      p = {
        name,
        getUniforms: () => { if (!ready.has(name)) waited.push(name); return {} },
        isReady: () => ready.has(name),
      }
      programs.push(p)
    }
    return p
  }
  const renderer = {
    info: { programs },
    clear: vi.fn(),
    renderBufferDirect(_camera: unknown, scene: Object3D | null, _geometry: unknown, material: Material, object: Object3D) {
      const name = (scene ? '' : 'shadow ') + material.name
      program(name).getUniforms()
      drawn.push(name + ' of ' + object.name)
    },
    compile(scene: Object3D) { scene.traverse((o) => { program(((o as Mesh).material as Material).name) }) },
  }
  const gate = ProgramGate.of(renderer as unknown as WebGLRenderer)
  const scene = new Scene()
  const camera = new PerspectiveCamera()
  const mesh = (name: string, material = new MeshStandardMaterial({ name })) => {
    const m = new Mesh(new BoxGeometry(), material)
    m.name = name
    scene.add(m)
    return m
  }
  const draw = (m: Mesh, material = m.material as Material, into: Object3D | null = scene) => (renderer.renderBufferDirect as (...a: unknown[]) => void)(camera, into, m.geometry, material, m, null)
  return { renderer: renderer as unknown as WebGLRenderer & typeof renderer, gate, scene, camera, mesh, draw, drawn, waited, ready, programs }
}

describe('asking for shaders without drawing', () => {
  it('runs a frame that draws nothing and waits for nothing, then waits in the background', async () => {
    const f = fake()
    const a = f.mesh('a')
    const clear = f.renderer.clear
    const made = f.gate.dryRun(() => {
      f.renderer.clear()
      f.draw(a, a.material as Material, null)
      f.draw(a)
    })
    expect(made).toBe(2)
    expect(f.drawn).toEqual([])
    expect(f.waited).toEqual([])
    expect(clear).not.toHaveBeenCalled()
    expect(f.renderer.clear).toBe(clear)
    let done = false
    const ready = f.gate.whenReady(5000).then((all) => { done = all })
    await new Promise((r) => setTimeout(r, 30))
    expect(done).toBe(false)
    f.ready.add('a').add('shadow a')
    await ready
    expect(done).toBe(true)
    f.draw(a)
    expect(f.drawn).toEqual(['a of a'])
    expect(f.waited).toEqual([])
    // Programs in use already do not draw in a dry run either.
    expect(f.gate.dryRun(() => f.draw(a))).toBe(0)
    expect(f.drawn).toHaveLength(1)
  })

  it('does not ask for the shader of a material whose pictures are still loading', () => {
    const f = fake()
    const a = f.mesh('a')
    a.material.userData.loading = true
    expect(f.gate.dryRun(() => { f.draw(a); compileObjects(f.renderer, [a], f.camera, f.scene) })).toBe(0)
    a.material.userData.loading = false
    expect(f.gate.dryRun(() => compileObjects(f.renderer, [a], f.camera, f.scene))).toBe(1)
  })

  it('asks for a few at a time, so the loading screen keeps moving', () => {
    const f = fake()
    const all = ['a', 'b', 'c'].map((n) => f.mesh(n))
    const frame = () => all.forEach((m) => f.draw(m))
    expect(f.gate.dryRun(frame, 2)).toBe(2)
    expect(f.gate.more).toBe(true)
    expect(f.gate.dryRun(frame, 2)).toBe(1)
    expect(f.gate.more).toBe(false)
  })

  it('gives up waiting after a while, and when stopped', async () => {
    const f = fake()
    const a = f.mesh('a')
    f.gate.dryRun(() => f.draw(a))
    expect(await f.gate.whenReady(20)).toBe(false)
    expect(await f.gate.whenReady(5000, () => true)).toBe(false)
  })
})

describe('something new while the game runs', () => {
  it('is left out until its shader and pictures are ready, instead of freezing the picture', () => {
    const f = fake()
    const a = f.mesh('a')
    f.gate.holding = f.scene
    a.material.userData.loading = true
    f.draw(a)
    expect(f.programs).toHaveLength(0)
    a.material.userData.loading = false
    f.draw(a, a.material, null)
    f.draw(a)
    expect(f.gate.held).toBe(3)
    expect(f.drawn).toEqual([])
    expect(f.waited).toEqual([])
    f.ready.add('a')
    f.draw(a)
    expect(f.drawn).toEqual(['a of a'])
    // Its shadow still waits by itself.
    f.draw(a, a.material, null)
    expect(f.waited).toEqual([])
  })

  it('never takes away what is on screen, and never leaves out a pass over the picture', () => {
    const f = fake()
    const a = f.mesh('a')
    f.ready.add('a')
    f.gate.holding = f.scene
    f.draw(a)
    // A lamp was added: its material needs another program.
    a.material.name = 'a lit'
    f.draw(a)
    expect(f.drawn).toEqual(['a of a', 'a lit of a'])
    const quad = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'grade' }))
    f.draw(quad, quad.material, quad)
    // The scene drawn with another material (the indoor cover) needs all of it.
    f.draw(f.mesh('b'), new MeshStandardMaterial({ name: 'cover' }))
    expect(f.drawn).toHaveLength(4)
  })

  it('is drawn anyway when its shader takes too long', () => {
    const f = fake()
    const a = f.mesh('a')
    f.gate.holding = f.scene
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(1000)
    f.draw(a)
    expect(f.drawn).toEqual([])
    now.mockReturnValue(12_000)
    f.draw(a)
    now.mockRestore()
    expect(f.drawn).toEqual(['a of a'])
  })
})

it('knows when what is drawn may need other shaders', () => {
  const material = new MeshStandardMaterial()
  const scan = { signature: 5, meshes: [new Mesh(new BoxGeometry(), material)] }
  const first = programSignature(scan)
  expect(programSignature(scan)).toBe(first)
  material.needsUpdate = true
  expect(programSignature(scan)).not.toBe(first)
  expect(programSignature({ ...scan, signature: 6 })).not.toBe(programSignature(scan))
})
